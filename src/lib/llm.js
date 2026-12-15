// braindrop · optional LLM narrative pass (--llm). buildPrompt is pure (testable without network);
// callLLM uses built-in fetch. No key → graceful skip, never a crash. Zero deps.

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

export function pickProvider(env = process.env) {
  if (env.ANTHROPIC_API_KEY) return { provider: "anthropic", key: env.ANTHROPIC_API_KEY, model: env.BRAINDROP_LLM_MODEL || "claude-sonnet-4-5" };
  if (env.OPENAI_API_KEY) return { provider: "openai", key: env.OPENAI_API_KEY, model: env.BRAINDROP_LLM_MODEL || "gpt-5-mini" };
  return null;
}

export async function callLLM(prompt, env = process.env) {
  const p = pickProvider(env);
  if (!p) return { ok: false, reason: "no-key", hint: "set ANTHROPIC_API_KEY or OPENAI_API_KEY (model override: BRAINDROP_LLM_MODEL)" };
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
    return { ok: false, reason: "api-error", error: String(err.message || err).slice(0, 200), hint: "override the model with BRAINDROP_LLM_MODEL" };
  }
}
