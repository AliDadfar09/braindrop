import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { checkoutGithub, isRemote } from "../src/lib/github.js";

test("local paths stay local and unsupported remote forms fail before Git runs", async () => {
  for (const path of [undefined, ".", "./my@repo", "../repo", "/tmp/repo", "C:\\code\\demo", "D:/repo"])
    assert.equal(isRemote(path), false);
  let calls = 0;
  for (const path of [
    "https://other.example/team/repo", "https://user:secret@github.com/team/repo",
    "https://github.com.example/team/repo", "http://github.com/team/repo", "file:///tmp/repo",
    "git@github.com:team/repo.git", "git://github.com/team/repo", "github.com/team/repo",
    "https://github.com/team/repo/tree/main", "https://github.com/team/repo?token=secret",
    "https://github.com/team/repo#main", "https://github.com/team/%2e%2e", "https://github.com/team/..",
    "https://github.com/team/.git", "https://github.com/team/..//repo", "https://github.com/-team/repo",
    "https://github.com/team/repo\n", "https://github.com/team/repo;cmd", "https://github.com:443/team/repo",
  ]) {
    assert.equal(isRemote(path), true, path);
    await assert.rejects(checkoutGithub(path, () => { calls++; }), /^Error: Use a public repository URL/);
  }
  assert.equal(calls, 0);
});

test("a disposable GitHub checkout uses a single isolated commit and removes it on cleanup", async t => {
  // Exercise real Git locally. Substitute only the network transport with a throwaway fixture.
  const fixture = mkdtempSync(join(tmpdir(), "bd-source-"));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: fixture, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(fixture, "init", "-q", "--template=");
  for (const version of ["before", "after"]) {
    writeFileSync(join(fixture, "entry.js"), version);
    writeFileSync(join(fixture, "package.json"), '{"scripts":{"install":"exit 1"}}');
    git(fixture, "add", "entry.js", "package.json");
    git(fixture, "-c", "user.name=Test", "-c", "user.email=t@example.test", "commit", "-qm", version);
  }
  const run = promisify(execFile);
  const commands = [];
  const checkout = await checkoutGithub("https://github.com/Example-Org/Sample.Repo.git/", (bin, args, options) => {
    const { env } = options;
    assert.equal(bin, "git");
    assert.equal(env.GIT_ALLOW_PROTOCOL, "https");
    assert.equal(env.GIT_TERMINAL_PROMPT, "0");
    assert.equal(env.GIT_LFS_SKIP_SMUDGE, "1");
    assert.equal(env.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(env.GIT_ASKPASS, undefined);
    assert.equal(env.GIT_DIR, undefined);
    assert.equal(env.GIT_CONFIG_COUNT, undefined);
    assert.ok(options.timeout > 0 && options.timeout <= 60000);
    assert.ok(args.includes("credential.helper=") && args.includes("core.hooksPath=" + env.HOME));
    assert.ok(args.includes("http.followRedirects=false"));
    commands.push(args);
    if (args.includes("clone")) {
      assert.equal(args.at(-2), "https://github.com/Example-Org/Sample.Repo.git");
      for (const flag of ["--depth=1", "--single-branch", "--no-tags", "--no-recurse-submodules", "--no-checkout", "--template="])
        assert.ok(args.includes(flag));
      args[args.length - 2] = pathToFileURL(fixture).href;
      return run(bin, args, { ...options, env: { ...env, GIT_ALLOW_PROTOCOL: "file" } });
    }
    return run(bin, args, options);
  });
  t.after(checkout.cleanup);
  assert.equal(checkout.name, "Sample.Repo");
  assert.equal(checkout.url, "https://github.com/Example-Org/Sample.Repo");
  assert.equal(readFileSync(join(checkout.root, "entry.js"), "utf8"), "after");
  assert.equal(git(checkout.root, "rev-list", "--count", "HEAD").trim(), "1");
  assert.equal(commands.length, 3);
  assert.ok(commands[1].includes("ls-tree"));
  assert.ok(commands[2].includes("checkout"));
  checkout.cleanup();
  checkout.cleanup();
  assert.equal(existsSync(checkout.root), false);
  assert.equal(readFileSync(join(fixture, "entry.js"), "utf8"), "after");
});

test("Git failures clean up partial clones and keep subprocess errors private", async () => {
  for (const [flags, message] of [[{}, /Could not check out/], [{ code: "ENOENT" }, /Install Git/], [{ killed: true }, /timed out/]]) {
    let temp;
    await assert.rejects(checkoutGithub("https://github.com/team/demo", (_bin, _args, opts) => {
      temp = opts.cwd;
      writeFileSync(join(temp, "partial"), "partial");
      throw Object.assign(Error("remote sent secret " + temp), flags);
    }), err => message.test(err.message) && !err.message.includes(temp) && !err.message.includes("secret"));
    assert.equal(existsSync(temp), false);
  }
});

test("working tree limits apply before materializing oversized or repeated blobs", async () => {
  for (const stdout of ["100644 blob abcd 268435457\tbig\0", "100644 blob abcd 1\tf\0".repeat(25001)]) {
    let temp;
    const commands = [];
    await assert.rejects(checkoutGithub("https://github.com/team/demo", (_bin, args, opts) => {
      temp = opts.cwd;
      commands.push(args);
      return { stdout };
    }), /remote scan limits/);
    assert.equal(commands.length, 2);
    assert.equal(existsSync(temp), false);
  }
});
