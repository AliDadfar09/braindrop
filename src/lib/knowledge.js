// Human-approved knowledge survives report regeneration. Imported notes sit in a
// separate review queue and never enter the active context until explicitly approved.
import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { redactSecrets } from "./llm.js";

const MAX_STORE = 8_000_000;
const validKind = (kind) => kind === "decision" || kind === "lesson";
const digest = (kind, content) => createHash("sha256").update(kind + "\n" + content).digest("hex").slice(0, 16);

function currentCommit(root) {
  if (!lstatSync(join(root, ".git"), { throwIfNoEntry: false })) return null;
  try {
    return execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }).trim();
  } catch { return null; }
}

function readText(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > MAX_STORE) throw new Error("Expected a regular knowledge file below 8 MB.");
  return readFileSync(path, "utf8");
}

function directory(root, create = false) {
  const dir = join(root, ".braindrop");
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error("Unsafe .braindrop path.");
  if (!stat && create) mkdirSync(dir, { mode: 0o700 });
  return dir;
}

function load(dir) {
  const raw = readText(join(dir, "knowledge.json"));
  if (raw == null) return [];
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.records) || data.records.some((r) =>
    !validKind(r?.kind) || typeof r.id !== "string" || typeof r.content !== "string" ||
    typeof r.source !== "string" || !["pending", "approved", "rejected"].includes(r.status)
  )) throw new Error("Invalid .braindrop/knowledge.json. Repair it before writing.");
  return data.records;
}

function update(root, edit) {
  const dir = directory(root, true);
  const lock = join(dir, ".knowledge.lock");
  const temp = join(dir, ".knowledge-" + randomUUID() + ".tmp");
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    const records = load(dir);
    const result = edit(records);
    const next = JSON.stringify({ version: 1, records }, null, 2) + "\n";
    if (Buffer.byteLength(next) > MAX_STORE) throw new Error("Knowledge store exceeds 8 MB.");
    writeFileSync(temp, next, { flag: "wx", mode: 0o600 });
    renameSync(temp, join(dir, "knowledge.json"));
    return result;
  } finally {
    rmSync(temp, { force: true });
    rmSync(lock, { force: true });
  }
}

function legacyLessons(md) {
  const lessons = md?.match(/<!-- braindrop:start:lessons -->([\s\S]*?)<!-- braindrop:end:lessons -->/)?.[1];
  if (!lessons) return [];
  const rows = [];
  for (const line of lessons.split(/\r?\n/)) {
    const content = line.trim().replace(/^[-*]\s+/, "");
    if (!content || /^(?:>|<!--|#)/.test(content)) continue;
    const date = content.match(/^\d{4}-\d{2}-\d{2}\b/)?.[0] || null;
    rows.push({ id: digest("lesson", content), kind: "lesson", content, source: "PROJECT.md", date, commit: null, status: "approved" });
  }
  return rows;
}

// PROJECT.md is the portable copy of approved notes. Keep only a stable ID
// beside the visible, redacted text. Never hide raw private content in metadata.
const inline = text => redactSecrets(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replace(/[\\`*\[\]!|]/g, "\\$&");
const unescapeInline = text => text.replace(/\\([\\`*\[\]!|])/g, "$1")
  .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

export function renderKnowledge(records = []) {
  const lines = [];
  for (const row of records) {
    if (row.status !== "approved" || row.source === "PROJECT.md" || !validKind(row.kind)) continue;
    const id = /^[a-f0-9]{16}$/.test(row.id) ? row.id : digest(row.kind, row.content);
    const date = /^\d{4}-\d{2}-\d{2}/.exec(row.date)?.[0] || "—";
    const commit = /^[0-9a-f]{7,64}$/i.test(row.commit) ? " · `" + row.commit.slice(0, 10) + "`" : "";
    const source = redactSecrets(row.source).replace(/[`<>]/g, "_").slice(0, 256);
    lines.push("- **" + row.kind + "** · `" + date + "` · `" + source + "`" + commit +
      " — " + inline(row.content) + " <!-- knowledge-id:" + id + " -->");
  }
  return lines.join("\n") || "No approved records. Use `braindrop lesson add` or append a note in Lessons.";
}

function publishedKnowledge(md) {
  const block = md?.match(/<!-- braindrop:start:knowledge -->([\s\S]*?)<!-- braindrop:end:knowledge -->/)?.[1];
  if (!block) return [];
  const rows = [];
  for (const line of block.split(/\r?\n/)) {
    // Also read the original report format, which had no identity marker.
    const m = /^- \*\*(lesson|decision)\*\* · `(\d{4}-\d{2}-\d{2}|—)` · `([^`<>]{1,256})`(?: · `([0-9a-f]{7,64})`)? — (.+?)(?: <!-- knowledge-id:([0-9a-f]{16}) -->)?$/i.exec(line);
    if (!m) continue;
    const [, kind, date, source, commit, text, marker] = m;
    const content = marker ? unescapeInline(text) : text;
    if (!validKind(kind) || !content.trim() || content.length > 4000 || /<!--\s*braindrop:|\x00/i.test(content)) continue;
    rows.push({ id: marker || digest(kind, content), kind, content, source, date: date === "—" ? null : date,
      commit: commit || null, status: "approved" });
  }
  return rows;
}

export function listKnowledge(root, { pending = false } = {}) {
  const local = load(directory(root));
  if (pending) return local.filter(r => r.status === "pending");
  const md = readText(join(root, "PROJECT.md"));
  const all = [...legacyLessons(md), ...publishedKnowledge(md), ...local];
  // A local review decision takes precedence over the shared copy.
  return [...new Map(all.map(r => [r.id, r])).values()].filter(r => r.status === "approved");
}

function validateContent(content) {
  if (typeof content !== "string" || !content.trim() || content.length > 4000 || /<!--\s*braindrop:|\x00/i.test(content)) {
    throw new Error("Provide 1–4000 characters without reserved Markdown markers.");
  }
  return content.trim();
}

export function addKnowledge(root, { kind = "lesson", content, source = "cli", pending = false, commit } = {}) {
  if (!validKind(kind)) throw new Error("Expected a lesson or decision.");
  if (typeof source !== "string" || !source.trim() || source.length > 256 || /[\r\n<>]/.test(source)) throw new Error("Invalid source.");
  if (commit !== undefined && commit !== null && !/^[0-9a-f]{7,64}$/i.test(commit)) throw new Error("Invalid commit.");
  content = validateContent(content);
  const id = digest(kind, content);
  return update(root, (records) => {
    const previous = records.find((item) => item.id === id) ||
      publishedKnowledge(readText(join(root, "PROJECT.md"))).find(item => item.id === id);
    if (previous?.status === "approved" || previous && pending) return previous;
    const row = { id, kind, content, source, date: new Date().toISOString(), commit: commit ?? currentCommit(root), status: pending ? "pending" : "approved" };
    if (previous) Object.assign(previous, row);
    else records.push(row);
    return row;
  });
}

export function reviewKnowledge(root, id, approve = true) {
  return update(root, (records) => {
    const row = records.find((item) => item.id === id && item.status === "pending");
    if (!row) throw new Error("No pending knowledge record with that ID.");
    row.status = approve ? "approved" : "rejected";
    row.reviewedAt = new Date().toISOString();
    if (!approve) row.content = ""; // Keep the ID to avoid re-importing rejected content.
    return row;
  });
}

function checkProject(project) {
  if (typeof project !== "string" || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(project)) throw new Error("Supply a stable AgentMemory project ID, e.g. --project braindrop.");
}

// AgentMemory memory_export shape. Never import sessions, observations, deleted,
// superseded or expired rows, or memories from a different project or private agent.
export function importAgentMemory(root, json, { project } = {}) {
  checkProject(project);
  if (!Array.isArray(json?.memories) && !Array.isArray(json?.lessons)) throw new Error("Expected AgentMemory export JSON with memories or lessons.");
  const rows = [json.memories, json.lessons].filter(Array.isArray).flat();
  return update(root, (records) => {
    const published = publishedKnowledge(readText(join(root, "PROJECT.md")));
    const ids = new Set([...records, ...published].map((r) => r.id));
    let imported = 0;
    for (const row of rows) {
      if (row?.project !== project || row.agentId || row.deleted || row.isLatest === false ||
          row.forgetAfter && !(Date.parse(row.forgetAfter) > Date.now())) continue;
      let content;
      try { content = validateContent(row.content); } catch { continue; }
      const kind = row.type === "architecture" ? "decision" : "lesson";
      const id = digest(kind, content);
      if (ids.has(id)) continue;
      const origin = typeof row.id === "string" && /^[\w.-]{1,100}$/.test(row.id) ? row.id : id;
      const date = Number.isFinite(Date.parse(row.createdAt)) ? new Date(row.createdAt).toISOString() : new Date().toISOString();
      records.push({ id, kind, content, source: "agentmemory:" + project + ":" + origin, date, commit: null, status: "pending" });
      imported++;
      ids.add(id);
    }
    return { imported, skipped: rows.length - imported };
  });
}

// Return MCP tools/call params for manual transfer. No remote write is implicit.
export function exportAgentMemory(root, { project } = {}) {
  checkProject(project);
  return listKnowledge(root).filter((r) => !r.source.startsWith("agentmemory:")).map((r) => ({
    name: "memory_save",
    arguments: { project, type: r.kind === "decision" ? "architecture" : "workflow", content: r.content },
  }));
}
