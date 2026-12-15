// braindrop · optional LLM narrative pass (--llm). buildPrompt is pure (testable without network);
// callLLM uses built-in fetch. No key → graceful skip, never a crash. Zero deps.

const KEY_RE = /^\s*(?:export\s+)?(ANTHROPIC_API_KEY|OPENAI_API_KEY|BRAINDROP_API_KEY)\s*=/;

// Real-world catch: repos ship .env files with ANTHROPIC_API_KEY=*** placeholders.
// Detect them and fall through to the next source instead of burning an API call on a fake key.
export function looksLikePlaceholder(v) {
  const t = String(v ?? "").trim();
  if (!t) return true; // empty is the ultimate placeholder — resolveKey's `key &&` guard agrees, this makes the unit total
  return /^\*+$/.test(t) || /^(x{5,}|\.\.\.?)$/.test(t) || /(your[-_]?key|changeme|(\.{3}|…)$)/i.test(t);
}

export function parseEnvLines(text) { // pure: "K=V" lines (comments/# ignored); returns flat map
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    if (!KEY_RE.test(line.trim())) continue;
    const i = line.indexOf("=");
    let v = line.slice(i + 1).trim();
    if (/^["'].*["']$/.test(v)) v = v.slice(1, -1); // strip surrounding quotes
    out[line.trim().slice(0, i)] = v;
  }
  return out;
}

// Key resolution order: BRAINDROP_API_KEY (explicit) → ANTHROPIC/OPENAI from env or the target repo's .env files.
export function resolveKey(rootDir, env = process.env) {
  const cand = [];
  const add = (key, source, provider) => key && !looksLikePlaceholder(key) && cand.push({ key, source, provider });
  if (env.BRAINDROP_API_KEY) add(env.BRAINDROP_API_KEY, "BRAINDROP_API_KEY", env.BRAINDROP_API_KEY.startsWith("sk-ant") ? "anthropic" : "openai");
  for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) if (env[k]) add(env[k], `env ${k}`, k === "ANTHROPIC_API_KEY" ? "anthropic" : "openai");
  const files = [".env.local", ".env.production", ".env"];
  try {
    const fsMod = globalThis.process?.getBuiltinModule ? process.getBuiltinModule("node:fs") : null; // never throws in node:test
    if (fsMod) for (const f of files) {
      const p = `${rootDir}/${f}`.replace(/\/+$/, "");
      try {
        if (!fsMod.existsSync(p)) continue;
        const parsed = parseEnvLines(fsMod.readFileSync(p, "utf8"));
        for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) if (parsed[k]) add(parsed[k], `${p.split("/").pop()} ${k}`, k === "ANTHROPIC_API_KEY" ? "anthropic" : "openai");
      } catch {}
    }
  } catch {}
  return cand[0] || null; // first non-placeholder candidate, or nothing usable anywhere
}

export function buildPrompt(data = {}) {
  const s = data.signals || {};
  const lines = [];
  lines.push("You are a senior engineer onboarding onto an unfamiliar repository.");
  const desc = s.description || data.description;
  lines.push(`Repo: ${s.name}${desc ? ` — "${String(desc).slice(0, 300)}"` : ""}`);
  const langs = (s.languages || []).map((l) => `${l.lang} (${l.files})`).join(", ");
  if (langs) lines.push(`Languages: ${langs}`);
  if (s.topLevel?.length) lines.push("Top-level layout:\n" + s.topLevel.slice(0, 45).map((e) => `- ${e.name}${e.purpose ? ` — ${e.purpose}` : ""}`).join("\n"));
  const scripts = Object.entries(s.pkg?.scripts || {}).slice(0, 25);
  if (scripts.length) lines.push("Scripts:\n" + scripts.map(([k, v]) => `- ${k}: ${String(v).slice(0, 120)}`).join("\n"));
  const c = data.conventions;
  if (c && c.commitTotal) lines.push(`Commit style: ${c.conventionalPct}% conventional over last ${c.commitTotal} commits${c.topTypes?.length ? `; top types: ${c.topTypes.join(", ")}` : ""}${c.testFramework ? `; tests via ${c.testFramework}` : ""}`);
  const rows = data.auditRows || [];
  if (rows.length) {
    const bad = rows.filter((r) => r.level && r.level !== "ok");
    lines.push(`Dependency audit: ${rows.length} deps, ${bad.length} flagged${bad.length ? ` (${bad.map((r) => `${r.name}: ${(r.flags || []).map((f) => f.code).join("/") || r.label}`).join("; ")})` : ""}`);
  }
  if (data.hints?.length) lines.push("Notes: " + data.hints.join("; "));
  lines.push(`Write the PROJECT.md "Analysis" section in markdown, at most ~25 lines:\n1. **What this is** — best inference from the signals above\n2. **Architecture read** — how it appears to be organized and why (cite specific dirs/files)\n3. **How to work here** — commands, conventions and test approach an agent should follow\n4. **Watch-outs** — risks, gaps or oddities worth knowing\nRules: use ONLY the signals above; no invented file names; flag uncertainty honestly ("appears", "likely"); mention notable AI models/datasets implied by dependencies if any.`);
  return lines.join("\n\n");
}

export function pickProvider(env = process.env) { // legacy/simple path (env only) — kept for tests + direct use
  if (env.ANTHROPIC_API_KEY) return { provider: "anthropic", key: env.ANTHROPIC_API_KEY, model: env.BRAINDROP_LLM_MODEL || "claude-sonnet-4-5" };
  if (env.OPENAI_API_KEY) return { provider: "openai", key: env.OPENAI_API_KEY, model: env.BRAINDROP_LLM_MODEL || "gpt-5-mini" };
  return null;
}

export async function callLLM(prompt, env = process.env, opts = {}) { // opts.rootDir enables .env discovery; opts.model overrides
  const resolved = resolveKey(opts.rootDir || ".", env);
  if (!resolved) return { ok: false, reason: "no-key", hint: "no usable key found — set BRAINDROP_API_KEY / ANTHROPIC_API_KEY / OPENAI_API_KEY, or put a real one in the repo's .env.local (placeholders like *** are skipped)" };
  const isAnthropic = resolved.provider === "anthropic" || (resolved.provider == null && resolved.key.startsWith("sk-ant"));
  const p = { provider: isAnthropic ? "anthropic" : "openai", key: resolved.key, source: resolved.source, model: opts.model || env.BRAINDROP_LLM_MODEL || (isAnthropic ? "claude-sonnet-4-5" : "gpt-5-mini") };
  try {
    let text;
    if (p.provider === "anthropic") {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": p.key, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: p.model, max_tokens: 1500, messages: [{ role: "user", content: prompt }] }), signal: AbortSignal.timeout(90_000) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error?.message || `HTTP ${r.status}`);
      text = (d.content || []).map((b) => b.text || "").join("");
    } else {
      const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${p.key}` }, body: JSON.stringify({ model: p.model, messages: [{ role: "user", content: prompt }] }), signal: AbortSignal.timeout(90_000) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error?.message || `HTTP ${r.status}`);
      text = d.choices?.[0]?.message?.content || "";
    }
    return { ok: true, provider: p.provider, model: p.model, text: String(text).trim() };
  } catch (err) {
    const msg = String(err.message || err);
    return { ok: false, reason: "api-error", error: msg.slice(0, 200), hint: /invalid x-api-key|unauthorized|401/i.test(msg) ? "the provider rejected the key — it may be a placeholder or lack API access (check .env.local)" : "override the model with BRAINDROP_LLM_MODEL" };
  }
}
