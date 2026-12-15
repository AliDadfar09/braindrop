// braindrop · license knowledge + risk classification. Zero deps, pure functions.
// v1 classifies SPDX ids from registries; flagAIera() scans full license TEXT
// (v2 model/dataset scanning will feed it real texts — that's where the
// Mistral-style revenue caps and Qwen/Llama MaaS clauses live).

const SAFE = new Set([
  "mit", "apache-2.0", "isc", "bsd-2-clause", "bsd-3-clause", "unlicense", "0bsd",
  "cc0-1.0", "mit-0", "blueoak-1.0.0", "python-2.0", "wtfpl", "zlib", "artistic-2.0", "ms-pl",
]);

const LEVEL_RANK = { ok: 0, watch: 1, risk: 2 };

export function normalizeLicenseField(field) {
  if (field == null) return null;
  if (typeof field === "object") {
    // legacy npm shape: { type: "ISC", url: ... }
    const t = typeof field.type === "string" ? field.type.trim() : "";
    return t ? { id: t, text: "" } : null;
  }
  const s = String(field).trim();
  return s ? { id: s, text: "" } : null;
}

// AI-era traps — fired against full license TEXT when available.
export function flagAIera(text) {
  if (!text) return [];
  const flags = [];
  if (/(revenue|US?\$\s?[\d,.]+\s?(million|m\b))/i.test(text))
    flags.push({ code: "REVENUE_THRESHOLD", note: "no rights above a revenue threshold — Mistral-style Modified MIT trap" });
  if (/model[-\s]as[-\s]a[-\s]service|\bMaaS\b/i.test(text))
    flags.push({ code: "MAAS_CLAUSE", note: "third-party inference/fine-tuning access needs a separate commercial license" });
  if (/(commons\s+clause|non-?commercial)/i.test(text))
    flags.push({ code: "COMMERCIAL_RESTRICTION", note: "restricts selling the software itself — check wording" });
  if (/acceptable[-\s]use[-\s]policy/i.test(text))
    flags.push({ code: "AUP", note: "incorporates an acceptable/prohibited use policy — read it" });
  return flags;
}

function classifySingle(id) {
  const key = id.toLowerCase();
  if (/^agpl/.test(key))
    return { level: "risk", label: "strong copyleft + network clause", flags: [{ code: "COPYLEFT_STRONG", note: "serving it over a network must offer source — the AGPL trap" }] };
  if (/^(l?gpl)\b/.test(key) || /^gnu\s+gpl/i.test(key)) {
    return key.startsWith("lgpl")
      ? { level: "watch", label: "weak copyleft (library linking)", flags: [{ code: "WEAK_COPYLEFT", note: "fine for most uses; modifications to the library itself stay open" }] }
      : { level: "risk", label: "strong copyleft", flags: [{ code: "COPYLEFT", note: "matters when you distribute or link — fine if nothing ships it" }] };
  }
  if (/commons\s+clause/i.test(key))
    return { level: "risk", label: "commercial restriction addendum", flags: [{ code: "COMMERCIAL_RESTRICTION", note: "no-sell clause on top of the base license" }] };
  if (key === "unlicensed" || /see\s+license\s+in/i.test(key))
    return { level: "watch", label: "declared by file reference, not SPDX", flags: [{ code: "NO_LICENSE_DECLARED", note: "'SEE LICENSE IN …' — open the repo's actual LICENSE file" }] };
  if (SAFE.has(key))
    return { level: "ok", label: key.toUpperCase(), flags: [] };
  return { level: "watch", label: "custom / unrecognized license", flags: [{ code: "CUSTOM_LICENSE", note: "not a standard SPDX id — read the actual license" }] };
}

// One branch of an expression: handles "A AND B" compounds (comply with ALL parts → worst wins;
// all-permissive stays clean) before delegating to single-id classification.
function classifyBranch(id) {
  if (/\s+AND\s+/i.test(id)) {
    const subs = id.split(/\s+AND\s+/i).map((x) => classifySingle(x.trim()));
    const worst = subs.reduce((a, b) => (LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a), subs[0]);
    if (worst.level === "ok") return { level: "ok", label: `compound expression — all parts permissive (${subs.map((x) => x.label).join(" + ")})`, flags: [] };
    return { level: worst.level, label: `compound expression incl. ${worst.label.toLowerCase()}`, flags: [...worst.flags] };
  }
  return classifySingle(id);
}

export function classifyLicense(field) {
  const norm = normalizeLicenseField(field);
  if (!norm)
    return { id: null, level: "watch", label: "no license declared", flags: [{ code: "NO_LICENSE", note: "no license field — technically all rights reserved; common in npm, check the repo" }] };

  // dual licenses: "(MIT OR CC0-1.0)", "MIT OR Apache-2.0"
  const parts = norm.id.split(/\s+OR\s+/i).map((s) => s.replace(/[()]/g, "").trim()).filter(Boolean);
  if (parts.length > 1) {
    const subs = parts.map(classifyBranch);
    // dual-licensed = the licensee picks which grant to follow; if ANY option is permissive, pick it.
    const permissive = subs.filter((x) => x.level === "ok");
    if (permissive.length)
      return { id: norm.id, level: "ok", label: `dual-licensed (${parts.join(" OR ")}) — pick the permissive side`,
               flags: [{ code: "DUAL_LICENSE", note: `comply with either grant; ${permissive.map((x) => x.label).join(", ")} carries no obligations beyond notice` }] };
    const worst = subs.reduce((a, b) => (LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a), subs[0]);
    return { id: norm.id, level: worst.level, label: `dual-licensed (${parts.join(" OR ")})`, flags: [...worst.flags] };
  }

  const single = classifyBranch(norm.id);
  const textFlags = flagAIera(norm.text || "");
  return { id: norm.id, ...single, flags: [...single.flags, ...textFlags] };
}

export function summarize(results) {
  const counts = { ok: 0, watch: 0, risk: 0 };
  for (const r of results) counts[r.level] = (counts[r.level] || 0) + 1;
  return counts;
}

export const ICONS = { ok: "✅", watch: "🟡", risk: "🔴" };
