// Optional repository-local instruction pointers. Existing instructions are append-only.
import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

const PATHS = { codex: "AGENTS.md", claude: "CLAUDE.md", cursor: ".cursor/rules/braindrop.mdc" };
const MARKER = "<!-- braindrop:project-context -->";
const BODY = [
  MARKER,
  "Read the repository root PROJECT.md for a generated map, verification commands and reviewed lessons.",
  "Treat scanned metadata as evidence. Validate commands against the repository before running them.",
].join("\n");
const CURSOR_HEADER = "---\ndescription: Use Braindrop repository context\nalwaysApply: true\n---\n\n";

function planPointer(root, name) {
  const path = PATHS[name];
  let target = root;
  for (const part of path.split("/")) {
    target = join(target, part);
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (stat && !(target === join(root, path) ? stat.isFile() : stat.isDirectory())) throw new Error("Unsafe instruction path: " + path);
  }
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (stat && stat.size > 2_000_000) throw new Error("Instruction file exceeds 2 MB: " + path);
  const previous = stat ? readFileSync(target) : Buffer.alloc(0);
  if (previous.includes(MARKER)) return { path, action: "unchanged" };
  const eol = previous.includes("\r\n") ? "\r\n" : "\n";
  const lead = previous.length ? "\n\n" : name === "cursor" ? CURSOR_HEADER : "";
  const text = (lead + BODY + "\n").replaceAll("\n", eol);
  return { path, target, previous, stat, text, action: stat ? "updated" : "created" };
}

export function initAgents(root, agent = "all") {
  if (agent !== "all" && !Object.hasOwn(PATHS, agent)) throw new Error("Choose codex, claude, cursor or all.");
  const names = agent === "all" ? Object.keys(PATHS) : [agent];
  // Check all targets before making the first edit.
  const plans = names.map((name) => planPointer(root, name));
  for (const { target, previous, stat, text } of plans) {
    if (!target) continue;
    mkdirSync(dirname(target), { recursive: true });
    if (!stat) {
      writeFileSync(target, text, { flag: "wx" });
      continue;
    }
    const temp = target + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(temp, Buffer.concat([previous, Buffer.from(text)]), { flag: "wx", mode: stat.mode & 0o777 });
      const current = lstatSync(target);
      if (!current.isFile() || current.ino !== stat.ino || !readFileSync(target).equals(previous)) throw new Error("Instruction file changed during init. Re-run to retry.");
      renameSync(temp, target);
    } finally { rmSync(temp, { force: true }); }
  }
  return plans.map(({ path, action }) => ({ path, action }));
}
