import { registryError } from "./npmfetch.js";
// braindrop · PyPI license resolution. Prefer the explicit
// PEP 639 `license_expression` field, classifiers, then short free-text / keyword scan of boilerplate. Zero deps.

const CLASSIFIER_RULES = [ // order matters: AGPL before GPL, Lesser before GPL
  [/gnu affero|affero gnu/i, "AGPL"],
  [/lesser general|gnu lesser/i, "LGPL"],
  [/gnu general public license|\bgpl\b/i, "GPL"],
  [/new bsd/i, "BSD-3-Clause"],
  [/original bsd/i, "Original-BSD"],
  [/\bbsd\b/i, "BSD License (generic)"], // classifier without clause count — honest watch-flag, read the package
  [/apache software/i, "Apache-2.0"],
  [/mit license/i, "MIT"],
  [/isc license/i, "ISC"],
  [/mozilla public/i, "MPL"],
];

// Phrases that appear in actual license PROSE (not classifier strings). Order: specific first.
const TEXT_RULES = [
  [/permission is hereby granted/i, "MIT"],
  [/apache license,? version 2/i, "Apache-2.0"],
  [/gnu affero|affero gnu/i, "AGPL"],
  [/lesser general|gnu lesser/i, "LGPL"],
];

export function extractPypiLicense(info = {}) {
  const expr = typeof info.license_expression === "string" ? info.license_expression.trim() : "";
  if (expr && expr.length <= 2048 && /^[A-Za-z0-9 .+()-]+$/.test(expr)) return expr; // PEP 639 SPDX expression — pass through verbatim
  const cls = (info.classifiers || []).find((c) => /^license\s*::/i.test(c));
  if (cls) {
    for (const [re, base] of CLASSIFIER_RULES) {
      if (!re.test(cls)) continue;
      // classifier text often carries the version ("…version 2.1") — keep it when we can
      const ver = /version\s+(\d+(?:\.\d+)?)/i.exec(cls)?.[1];
      if (/^(L?GPL|AGPL)$/.test(base) && ver) return `${base}-${ver}+`; // e.g. LGPL-2.1+, GPL-3.0+ (level-correct, minor-version approximation)
      return base;
    }
  }
  const lic = typeof info.license === "string" ? info.license.trim() : "";
  if (lic) {
    if (!lic.includes("\n") && lic.length <= 40) return lic;               // short id-ish free text ("MIT", "BSD License")
    const head = lic.slice(0, 800);                                          // long boilerplate → prose keywords first…
    for (const [re, base] of TEXT_RULES) if (re.test(head)) return base;     // …then classifier-style phrases
    for (const [re, base] of CLASSIFIER_RULES) if (re.test(head)) return base;
  }
  return null;
}

export async function fetchPyPi(name, version, fetchImpl = fetch) {
  const normalized = name.toLowerCase().replace(/[-_.]+/g, "-");
  const suffix = version ? "/" + encodeURIComponent(version) : "";
  const r = await fetchImpl(`https://pypi.org/pypi/${encodeURIComponent(normalized)}${suffix}/json`,
    { headers: { accept: "application/json" }, signal: AbortSignal.timeout(25000) });
  if (!r.ok) return registryError(r.status);
  const info = (await r.json()).info || {};
  if (!info.version || (version && version !== info.version)) return { status: "unresolved" };
  return { status: "ok", name, version: info.version, licenseRaw: extractPypiLicense(info), licenseText: info.license };
}
