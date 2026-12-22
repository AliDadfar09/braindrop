// Public GitHub input only. Keep both the checkout and Git's empty home private.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const runGit = promisify(execFile);
const help = "Use a public repository URL like https://github.com/owner/repo.";

export function isRemote(input) {
  if (typeof input !== "string" || /^[a-z]:[/\\]/i.test(input)) return false;
  return /^(?:[a-z][a-z\d+.-]*:|\/\/|[^/\s]+@[^/\s]+:|github\.com\/)/i.test(input);
}

function github(input) {
  // Check the literal string before any URL normalization of dot segments or escapes.
  const match = /^https:\/\/github\.com\/([a-z\d-]{1,39})\/([a-z\d_.-]{1,104})\/?$/i.exec(input);
  if (!match || /^-|-$|--/.test(match[1])) throw Error(help);
  const name = match[2].replace(/\.git$/i, "");
  if (!name || name.length > 100 || /^\.+$|\.git$/i.test(name)) throw Error(help);
  return { name, url: "https://github.com/" + match[1] + "/" + name };
}

// Bound working-tree expansion even when many paths refer to one compressed blob.
function checkTree(output) {
  let bytes = 0, count = 0;
  for (const record of output.split("\0")) {
    if (!record) continue;
    const size = /^\d+ (?:blob|commit) [a-f0-9]+ +(\d+|-)\t/.exec(record)?.[1];
    if (!size) throw Error("Unexpected Git tree listing.");
    if (size !== "-") bytes += Number(size);
    if (++count > 25000 || bytes > 256 * 1024 * 1024) return false;
  }
  return true;
}

export async function checkoutGithub(input, run = runGit) {
  const { name, url } = github(input);
  const temp = mkdtempSync(join(realpathSync(tmpdir()), "braindrop-github-"));
  const root = join(temp, "work", name);
  const home = join(temp, "home");
  let active = true;
  function cleanup() {
    if (!active) return;
    rmSync(temp, { recursive: true, force: true, maxRetries: 2 });
    active = false;
    process.removeListener("exit", cleanup);
  }
  process.once("exit", cleanup);
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home,
    XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_ALLOW_PROTOCOL: "https",
  };
  const git = (args, timeout = 20000) => run("git", [
    "-c", "credential.helper=", "-c", "credential.interactive=false", "-c", "http.followRedirects=false",
    "-c", "core.hooksPath=" + home, ...args,
  ], { cwd: temp, env, timeout, killSignal: "SIGKILL", maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const tooLarge = Error("GitHub checkout exceeds the remote scan limits. Scan a local copy instead.");
  try {
    mkdirSync(home);
    mkdirSync(join(temp, "work"));
    await git(["clone", "--quiet", "--depth=1", "--single-branch", "--no-tags", "--no-checkout",
      "--no-recurse-submodules", "--template=", "--", url + ".git", root], 60000);
    const { stdout } = await git(["-C", root, "ls-tree", "-rlz", "HEAD"]);
    if (!checkTree(stdout)) throw tooLarge;
    if (stdout) await git(["-C", root, "checkout", "--quiet", "HEAD", "--", "."]);
    return { root, name, url, cleanup };
  } catch (err) {
    cleanup();
    // Git failures can contain credentials, local paths, or remote-controlled text.
    if (err === tooLarge || err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") throw tooLarge;
    if (err.code === "ENOENT") throw Error("Install Git to scan a GitHub URL.");
    if (err.killed) throw Error("GitHub checkout timed out. Scan a local copy instead.");
    throw Error("Could not check out the public GitHub repository. Check its URL and network access.");
  }
}
