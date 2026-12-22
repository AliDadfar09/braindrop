const SAFE = new Set([
  "mit", "apache-2.0", "isc", "bsd-2-clause", "bsd-3-clause", "unlicense", "0bsd",
  "cc0-1.0", "mit-0", "blueoak-1.0.0", "python-2.0", "wtfpl", "zlib", "artistic-2.0", "ms-pl",
]);

const LEVEL_RANK = { ok: 0, watch: 1, risk: 2 };

export function normalizeLicenseField(field) {
  if (field == null) return null;
  if (typeof field === "object") {
    // legacy npm shape: { type: "ISC", url: ... }
    const t = String(field.type || field.id || "").trim();
    return t ? { id: t, text: typeof field.text === "string" ? field.text : "" } : null;
  }
  const s = String(field).trim();
  return s ? { id: s, text: "" } : null;
}

// AI-era traps — fired against full license TEXT when available.
export function flagAIera(text) {
  if (!text) return [];
  const flags = [];
  if (/(revenue|US?\$\s?[\d,.]+\s?(million|m\b))/i.test(text))
    flags.push({ code: "REVENUE_THRESHOLD", note: "potential revenue condition. Review the license text" });
  if (/model[-\s]as[-\s]a[-\s]service|\bMaaS\b/i.test(text))
    flags.push({ code: "MAAS_CLAUSE", note: "review model service conditions in the license text" });
  if (/(commons\s+clause|non-?commercial)/i.test(text))
    flags.push({ code: "COMMERCIAL_RESTRICTION", note: "review commercial usage conditions" });
  if (/acceptable[-\s]use[-\s]policy/i.test(text))
    flags.push({ code: "AUP", note: "review the referenced acceptable use policy" });
  return flags;
}

function classifySingle(id) {
  const key = id.toLowerCase();
  if (/^agpl/.test(key))
    return { level: "risk", label: "strong copyleft + network clause", flags: [{ code: "COPYLEFT_STRONG", note: "check network use conditions" }] };
  if (/^(l?gpl)\b/.test(key) || /^gnu\s+gpl/i.test(key)) {
    return key.startsWith("lgpl")
      ? { level: "watch", label: "weak copyleft (library linking)", flags: [{ code: "WEAK_COPYLEFT", note: "review modification and linking conditions" }] }
      : { level: "risk", label: "strong copyleft", flags: [{ code: "COPYLEFT", note: "review distribution and linking conditions" }] };
  }
  if (key === "mpl-2.0" || /^mozilla public license (?:version )?2\.0$/.test(key))
    return { level: "watch", label: "file-level copyleft",
      flags: [{ code: "FILE_COPYLEFT", note: "review source availability for MPL-covered files and changes when distributing" }] };
  if (/commons\s+clause/i.test(key))
    return { level: "risk", label: "commercial restriction addendum", flags: [{ code: "COMMERCIAL_RESTRICTION", note: "no-sell clause on top of the base license" }] };
  if (key === "unlicensed" || /see\s+license\s+in/i.test(key))
    return { level: "watch", label: "declared by file reference, not SPDX", flags: [{ code: "NO_LICENSE_DECLARED", note: "'SEE LICENSE IN …' — open the repo's actual LICENSE file" }] };
  if (SAFE.has(key))
    return { level: "ok", label: key.toUpperCase(), flags: [] };
  return { level: "watch", label: "custom / unrecognized license", flags: [{ code: "CUSTOM_LICENSE", note: "not a standard SPDX id — read the actual license" }] };
}

// Parse nested expressions with AND binding more tightly than OR. Retain the
// conservative policy for dual licenses without a recognized permissive option.
function expression(id) {
  const tokens = id.replace(/[()]/g, " $& ").trim().split(/\s+/);
  if (tokens.length > 512) return null;
  let i = 0;
  const take = (s) => tokens[i]?.toUpperCase() === s && ++i;
  function atom() {
    if (take("(")) {
      const child = or();
      return take(")") ? child : null;
    }
    const start = i;
    while (i < tokens.length && !/^(?:AND|OR|[()])$/i.test(tokens[i])) i++;
    if (i === start) return null;
    const part = tokens.slice(start, i).join(" ");
    if (/\sWITH\s/i.test(part)) return { level: "watch", label: "license with exception",
      flags: [{ code: "LICENSE_EXCEPTION", note: "review the named exception" }] };
    return classifySingle(part);
  }
  function group(next, operator) {
    const values = [next()];
    while (take(operator)) values.push(next());
    if (values.includes(null)) return null;
    if (values.length === 1) return values[0];
    if (operator === "OR" && values.some(v => v.level === "ok")) {
      return { level: "ok", label: "dual-licensed with a permissive option",
        flags: [{ code: "DUAL_LICENSE", note: "review the available alternatives and document your selection" }] };
    }
    const worst = values.reduce((a, b) => LEVEL_RANK[a.level] >= LEVEL_RANK[b.level] ? a : b);
    const label = operator === "OR" ? "dual-licensed" : "compound expression";
    return { level: worst.level, label: label + " (" + worst.label + ")", flags: values.flatMap(v => v.flags) };
  }
  function and() { return group(atom, "AND"); }
  function or() { return group(and, "OR"); }
  const result = or();
  return i === tokens.length ? result : null;
}

export function classifyLicense(field, licenseText = "") {
  const norm = normalizeLicenseField(field);
  const id = norm?.id || null;
  const result = !id
    ? { level: "watch", label: "no license declared", flags: [{ code: "NO_LICENSE", note: "review the package license" }] }
    : expression(id) || { level: "watch", label: "invalid or unsupported license expression",
      flags: [{ code: "INVALID_LICENSE", note: "review the original license expression" }] };
  const extra = flagAIera(licenseText || norm?.text || id);
  if (extra.length && result.level === "ok") {
    result.level = "watch";
    result.label = "review license conditions";
  }
  return { id, ...result, flags: [...new Map([...result.flags, ...extra].map(f => [f.code, f])).values()] };
}

export function summarize(results) {
  const counts = { ok: 0, watch: 0, risk: 0, unknown: 0 };
  for (const r of results) counts[r.level]++;
  return counts;
}

// Group only for display. Policy checks, coverage counts and JSON use the original rows.
export function groupLicenseFindings(rows) {
  const eligible = r => r.level === "watch" && r.ecosystem === "npm" && r.resolution === "locked" &&
    r.version && r.licenseId && r.source;
  const key = (r, name) => JSON.stringify([name, r.version, r.type, r.source, r.sources,
    r.licenseId, r.label, r.flags, r.fetch?.origin]);
  const parents = new Map();
  for (const row of rows) {
    if (eligible(row) && !row.platformFor) parents.set(key(row, row.name), row);
  }
  const grouped = new Map();
  const visible = rows.filter(row => {
    if (!row.platformFor || !eligible(row)) return true;
    const parent = parents.get(key(row, row.platformFor));
    if (!parent) return true;
    if (!grouped.has(parent)) grouped.set(parent, [parent.name]);
    grouped.get(parent).push(row.name);
    return false;
  });
  return visible.map(row => grouped.has(row) ? { ...row, variants: grouped.get(row) } : row);
}

export function platformSummary(row) {
  const count = (row.variants?.length ?? 1) - 1;
  return count > 0 ? " + " + count + " platform variant" + (count === 1 ? "" : "s") : "";
}

export function reviewFindings(flagged) {
  return groupLicenseFindings(flagged).sort((a, b) => Number(b.level === "risk") - Number(a.level === "risk"));
}

export const ICONS = { ok: "✅", watch: "🟡", risk: "🔴", unknown: "❓" };
