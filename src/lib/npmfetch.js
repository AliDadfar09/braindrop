// braindrop · npm registry license fetcher. Built-in fetch only.
const REGISTRY = "https://registry.npmjs.org";

export function registryUrl(name) {
  // scoped: "@scope/pkg" → keep the slash raw, encode the rest (both forms work)
  return `${REGISTRY}/${name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name)}`;
}

export async function fetchLicense(name, signal) {
  const res = await fetch(registryUrl(name), { headers: { accept: "application/json" }, signal });
  if (res.status === 404) return { name, status: "notfound" };
  if (!res.ok) return { name, status: "error", httpStatus: res.status };
  const doc = await res.json();
  const version = doc?.["dist-tags"]?.latest;
  const ver = version ? doc.versions?.[version] : undefined;
  return { name, status: "ok", version: version || null, licenseRaw: ver?.license ?? null };
}

// Generic bounded-concurrency worker — shared by every registry (npm/pypi/crates).
export async function fetchAllWith(fetchOne, names, { concurrency = 4, onProgress } = {}) {
  const results = new Map();
  let i = 0;
  async function worker() {
    while (i < names.length) {
      const name = names[i++];
      onProgress?.(name);
      try { results.set(name, await fetchOne(name)); }
      catch (err) { results.set(name, { name, status: "error", error: err.name === "TimeoutError" ? "timeout" : String(err.message || err).slice(0, 80) }); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
  return names.map((n) => results.get(n));
}

export async function fetchAll(names, { concurrency = 4, onProgress } = {}) {
  const fetchOne = (n) => fetchLicense(n, AbortSignal.timeout(25_000));
  return fetchAllWith(fetchOne, names, { concurrency, onProgress });
}
