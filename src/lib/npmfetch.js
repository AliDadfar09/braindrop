// Read a single npm version. A failed pinned lookup must never fall back to latest.
export function registryUrl(name) {
  const slug = name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
  return `https://registry.npmjs.org/${slug}`;
}

export async function fetchLicense(name, signal, version, fetchImpl = fetch) {
  const url = registryUrl(name) + "/" + encodeURIComponent(version || "latest");
  const res = await fetchImpl(url, { headers: { accept: "application/json" }, signal });
  if (!res.ok) return registryError(res.status);
  const doc = await res.json();
  // Also accept full metadata documents returned by registry mirrors.
  const found = doc.versions ? doc.versions[version || doc["dist-tags"]?.latest] : doc;
  const actual = found?.version || (found && doc.versions && (version || doc["dist-tags"]?.latest));
  if (!actual || (version && version !== actual)) return { status: "unresolved" };
  return { status: "ok", name, version: actual, licenseRaw: found.license ?? null, licenseText: found.licenseText };
}

export function registryError(httpStatus) {
  return { status: httpStatus === 404 ? "notfound" : "error", httpStatus };
}

// Preserve order for both strings and structured lookup keys.
export async function fetchAllWith(fetchOne, inputs, { concurrency = 4, onProgress } = {}) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < inputs.length) {
      const index = i++;
      onProgress?.(inputs[index]);
      try { results[index] = await fetchOne(inputs[index]); }
      catch (err) { results[index] = { status: "error", error: err.name === "TimeoutError" ? "timeout" : "registry request failed" }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, inputs.length) }, worker));
  return results;
}

export function fetchAll(names, opts) {
  return fetchAllWith((n) => fetchLicense(n, AbortSignal.timeout(25_000)), names, opts);
}
