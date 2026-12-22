// Opt-in public repository metadata only. No authentication, file downloads or
// guessing a model checkpoint from a family alias. A card declaration is evidence,
// not proof of the terms for a locally installed model revision.
import { classifyLicense } from "./licenses.js";

const MAX_REQUESTS = 16;
const MAX_BYTES = 512 * 1024;
const validPart = value => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,95}$/.test(value) &&
  !/(?:--|\.\.|\.git$|[.-]$)/i.test(value);

async function metadata(response) {
  if (Number(response.headers?.get("content-length")) > MAX_BYTES) {
    await response.body?.cancel();
    throw Error("oversize");
  }
  const chunks = [];
  let size = 0;
  for await (const bytes of response.body) {
    size += bytes.length;
    if (size > MAX_BYTES) throw Error("oversize");
    chunks.push(bytes);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function verifyModelCards(modelRefs, { offline = false, fetchImpl = globalThis.fetch } = {}) {
  const rows = new Map();
  const queue = [];
  for (const { kind, id, scope, confidence } of modelRefs?.references || []) {
    if (!["model", "dataset"].includes(kind) || !["runtime", "config"].includes(scope) ||
        confidence !== "high" || typeof id !== "string") continue;
    const key = kind + ":" + id;
    if (rows.has(key)) continue;
    const row = { kind, id, status: "unverified", license: null, source: null, revision: null, flags: [] };
    rows.set(key, row);
    const parts = id.split("/");
    if (parts.length !== 2 || !parts.every(validPart)) { row.reason = "ambiguous ID"; continue; }
    row.source = "https://huggingface.co/api/" + kind + "s/" + id;
    if (offline) row.reason = "offline";
    else if (queue.length >= MAX_REQUESTS) row.reason = "request limit";
    else queue.push(row);
  }
  const signal = AbortSignal.timeout(10_000);
  async function worker() {
    while (queue.length) {
      const row = queue.shift();
      if (signal.aborted) { row.reason = "timeout"; continue; }
      try {
        const response = await fetchImpl(row.source, {
          signal, redirect: "error", credentials: "omit", headers: { accept: "application/json" },
        });
        if (!response.ok) {
          row.reason = "HTTP " + Number(response.status);
          await response.body?.cancel();
          continue;
        }
        const doc = await metadata(response);
        if (doc.private === true || (doc.id ?? (row.kind === "model" && doc.modelId)) !== row.id) {
          row.reason = "private or mismatched repository";
          continue;
        }
        if (/^[0-9a-f]{40,64}$/i.test(doc.sha)) row.revision = doc.sha;
        const declared = doc.cardData?.license ?? (Array.isArray(doc.tags)
          ? doc.tags.filter(t => typeof t === "string" && t.startsWith("license:")).map(t => t.slice(8)) : []);
        const licenses = [...new Set(Array.isArray(declared) ? declared : [declared])];
        if (licenses.length !== 1 || typeof licenses[0] !== "string" ||
            !/^[a-z0-9 .+()_-]{1,128}$/i.test(licenses[0].trim()) || /^(other|unknown|none)$/i.test(licenses[0].trim())) {
          row.reason = "missing or ambiguous license";
          continue;
        }
        row.license = licenses[0].trim();
        row.flags = classifyLicense(row.license).flags;
        row.status = "verified";
      } catch (error) {
        row.reason = signal.aborted ? "timeout" : error?.message === "oversize" ? "metadata too large" : "metadata unavailable";
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
  return [...rows.values()];
}
