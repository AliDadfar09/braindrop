// braindrop · crates.io license resolution. Zero deps.
export function normalizeCrateLicense(lic) { // "MIT/Apache-2.0", "MIT, Apache-2.0" → SPDX-style OR chain (split/join kills stray double spaces)
  if (!lic) return null;
  const parts = String(lic).split(/[\/,]/).map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts.join(" OR ") : null;
}

export async function fetchCrate(name) {
  const hdrs = { "user-agent": "braindrop (license-audit)", accept: "application/json" };
  try {
    const r = await fetch(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}`, { headers: hdrs, signal: AbortSignal.timeout(25000) });
    if (r.status === 404) return { name, status: "notfound" };
    if (!r.ok) return { name, status: "error", httpStatus: r.status };
    const c = ((await r.json()).crate) || {};
    let licenseRaw = normalizeCrateLicense(c.license);
    // API drift observed 2026-12: the crate object no longer carries `license` — it lives on version entries now.
    if (!licenseRaw) {
      const rv = await fetch(`https://crates.io/api/v1/crates/${encodeURIComponent(name)}/versions`, { headers: hdrs, signal: AbortSignal.timeout(25000) });
      if (rv.ok) {
        const vs = ((await rv.json()).versions) || [];
        const pick = vs.find((v) => v.num === c.max_stable_version && !v.yanked) || vs.find((v) => !v.yanked);
        licenseRaw = normalizeCrateLicense(pick?.license ?? null);
      }
    }
    return { name, status: "ok", version: c.max_stable_version ?? null, licenseRaw };
  } catch (err) {
    return { name, status: "error", error: err.name === "TimeoutError" ? "timeout" : String(err.message || err).slice(0, 80) };
  }
}
