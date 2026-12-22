import { registryError } from "./npmfetch.js";

export function normalizeCrateLicense(lic) {
  if (!lic) return null;
  const parts = String(lic).split(/[\/,]/).map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts.join(" OR ") : null;
}

export async function fetchCrate(name, version, fetchImpl = fetch) {
  const opts = {
    headers: { "user-agent": "braindrop (license audit)", accept: "application/json" },
    signal: AbortSignal.timeout(25000),
  };
  const base = `https://crates.io/api/v1/crates/${encodeURIComponent(name)}`;
  const r = await fetchImpl(version ? base + "/" + encodeURIComponent(version) : base, opts);
  if (!r.ok) return registryError(r.status);
  const data = await r.json();
  const target = version || data.crate?.max_stable_version;
  if (!target) return { status: "unresolved" };
  let pick = version ? data.version : data.versions?.find(v => v.num === target);
  if (!pick && !version) {
    const detail = await fetchImpl(base + "/" + encodeURIComponent(target), opts);
    if (!detail.ok) return registryError(detail.status);
    pick = (await detail.json()).version;
  }
  if (!pick || pick.num !== target) return { status: "unresolved" };
  return { status: "ok", name, version: target, licenseRaw: normalizeCrateLicense(pick.license) };
}
