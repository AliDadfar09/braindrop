import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dashboardHandler, githubSourceBase, serveDashboard } from "../src/lib/dashboard.js";
import { buildArchitecture } from "../src/lib/architecture.js";

function sample() {
  const architecture = buildArchitecture(".", [
    { path: "entry.js", text: 'import "./db.js"; app.listen(3000);', scope: "runtime" },
    { path: "db.js", text: 'import "pg";', scope: "runtime" },
    { path: "test.js", text: 'import "./entry.js";', scope: "test" },
  ]);
  return {
    version: "2.0", target: { name: "demo", path: "/private/demo" },
    signals: { branch: "main", commits: 3, description: "<strong>demo</strong>", pkg: { scripts: "hidden" } },
    coverage: { scanned: 3 }, architecture, changes: { baseline: false },
    envInfo: { used: ["DB"], missing: [], provided: { DB: "hidden" }, references: [] },
    deps: [{ name: "example", fetch: { licenseRaw: "hidden" }, level: "unknown" }],
    lockStats: null, modelRefs: { references: [] },
    knowledge: [{ kind: "decision", content: "Look in /private/demo", source: "hidden" }],
  };
}
function request(handler, url, { method = "GET", host = "127.0.0.1:4173", ...headers } = {}) {
  const result = {};
  const res = {
    setHeader(name, value) { result[name] = value; },
    writeHead(status, h) { result.status = status; result.headers = h; },
    end(body) { result.text = body?.toString(); },
  };
  return handler({ url, method, headers: { host, ...headers }, socket: { localPort: 4173 } }, res).then(() => result);
}

test("dashboard allows only local same-origin reads from its asset list", async () => {
  const handler = dashboardHandler(() => { throw Error("No scan expected"); });
  for (const [url, mime] of [["/", "text/html"], ["/dashboard.css", "text/css"], ["/dashboard.js", "text/javascript"], ["/graph.js", "text/javascript"], ["/graph.css", "text/css"]]) {
    const r = await request(handler, url);
    assert.equal(r.status, 200);
    assert.ok(r.headers["Content-Type"].startsWith(mime));
    assert.match(r.headers["Content-Security-Policy"], /default-src 'none'/);
    assert.equal(r.headers["Access-Control-Allow-Origin"], undefined);
  }
  assert.equal((await request(handler, "/favicon.ico")).status, 204);
  for (const url of ["/package.json", "/../../README.md", "/%2e%2e/.env", "/api/report?file=private"])
    assert.equal((await request(handler, url)).status, 404);
  for (const opts of [{ host: "localhost:9999" }, { host: "elsewhere.test:4173" }, { origin: "https://elsewhere.test" }, { "sec-fetch-site": "cross-site" }])
    assert.equal((await request(handler, "/api/report", opts)).status, 403);
  assert.equal((await request(handler, "/", { method: "HEAD" })).text, undefined);
  assert.equal((await request(handler, "/api/report", { method: "POST" })).status, 405);
});

test("coalesces concurrent report reads, omits local paths, raw fetches, scripts and env values", async () => {
  let calls = 0;
  const handler = dashboardHandler(() => { calls++; return sample(); });
  const [r1, r2] = await Promise.all([request(handler, "/api/report"), request(handler, "/api/report")]);
  assert.equal(calls, 1);
  assert.equal(r1.status, 200);
  assert.equal(r1.text, r2.text);
  assert.doesNotMatch(r1.text, /private|hidden/);
  assert.equal(JSON.parse(r1.text).architecture.edges.length, 2);
  await request(handler, "/api/report");
  assert.equal(calls, 2);
  const failed = await request(dashboardHandler(() => { throw Error("/private/demo"); }), "/api/report");
  assert.equal(failed.status, 500);
  assert.doesNotMatch(failed.text, /private/);
});

test("dashboard starts, traces a module, filters and switches views in a minimal DOM", async () => {
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.classList = { add() {} };
      this.textContent = "";
    }
    append(...elements) { this.children.push(...elements); }
    replaceChildren(...elements) { this.children = elements; }
    addEventListener(type, fn) { this[type] = fn; }
    setAttribute(key, value) { this[key] = value; }
    all() { return [this, ...this.children.flatMap(n => n.all())]; }
    querySelector(tag) { return this.all().find(e => e.tag === tag); }
    focus() {}
    scrollIntoView() {}
  }
  const prompts = [];
  const handler = dashboardHandler(sample, {
    explain: (_report, file) => {
      prompts.push(file);
      return { ok: true, model: "fixture", text: "<b>" + (file ?? "overview") + "</b>" };
    },
    sourceBase: () => "https://github.com/owner/demo/blob/" + "a".repeat(40) + "/",
  });
  const html = (await request(handler, "/")).text;
  const ids = Object.fromEntries([...html.matchAll(/id="([a-z]+)"/g)].map(m => [m[1], new Element("div")]));
  const document = { getElementById: id => ids[id], createElement: tag => new Element(tag) };
  async function fetch(url, options = {}) {
    const r = await request(handler, url, {
      method: options.method, origin: "http://127.0.0.1:4173", "x-braindrop": options.headers?.["X-Braindrop"],
    });
    return { ok: r.status === 200, json: () => JSON.parse(r.text) };
  }
  const source = (await request(handler, "/dashboard.js")).text;
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
  await runInNewContext(source, { document, fetch });
  assert.equal(ids.report.hidden, false);
  assert.equal(ids.description.textContent, "<strong>demo</strong>");
  assert.equal(ids.view.querySelector("h2").textContent, "Repository health");
  assert.deepEqual(prompts, []);
  const explain = () => ids.view.all().find(e => e.className === "explain").click();
  const answer = () => ids.view.all().find(e => e.className === "answer").textContent;
  await explain();
  assert.match(answer(), /<b>overview<\/b>/);
  ids.nav.children.find(tab => tab.textContent === "Architecture").click();
  assert.ok(ids.view.all().some(e => e.tag === "a" && e.href.endsWith("/entry.js#L1") && e.rel === "noopener noreferrer"));
  const input = ids.view.querySelector("input");
  input.value = "db";
  input.input();
  ids.view.all().find(n => n.textContent === "db.js" && n.click).click();
  assert.ok(ids.view.all().some(n => n.textContent === "Related tests · 1"));
  await explain();
  assert.match(answer(), /<b>db\.js<\/b>/);
  assert.deepEqual(prompts, [undefined, "db.js"]);
  for (const tab of ids.nav.children) {
    if (["Overview", "Graph"].includes(tab.textContent)) continue;
    tab.click();
    assert.ok(ids.view.querySelector("input"));
  }
  ids.nav.children.find(tab => tab.textContent === "Overview").click();
  assert.match(answer(), /<b>overview<\/b>/);
  await ids.reload.click();
  assert.doesNotMatch(answer(), /<b>/);
  assert.equal(ids.error.hidden, true);
});

test("real dashboard server binds to the loopback interface only", async t => {
  let server;
  try { server = await serveDashboard({ port: 0, scan: sample }); }
  catch (e) {
    if (["EPERM", "EACCES"].includes(e.code)) return t.skip("Loopback sockets denied by host");
    throw e;
  }
  t.after(() => server.close());
  const { port, address } = server.address();
  assert.equal(address, "127.0.0.1");
  const response = await fetch("http://127.0.0.1:" + port + "/api/report");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).target.name, "demo");
});

test("source links are pinned to a credential-free GitHub origin and handle repository subfolders", t => {
  const root = mkdtempSync(join(tmpdir(), "bd-links-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("remote", "add", "origin", "git@github.com:owner/repo.git");
  assert.equal(githubSourceBase(root), null);
  git("-c", "user.name=Test", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", "commit", "--allow-empty", "-m", "fixture");
  const sub = join(root, "sub folder");
  mkdirSync(sub);
  assert.match(githubSourceBase(sub), /^https:\/\/github\.com\/owner\/repo\/blob\/[a-f0-9]{40,64}\/sub%20folder\/$/);
  for (const remote of ["https://user:secret@github.com/owner/repo", "https://github.com.evil.test/owner/repo",
    "https://github.com/owner/..", "file:///tmp/demo", "https://github.com/owner/repo?token=x"]) {
    git("remote", "set-url", "origin", remote);
    assert.equal(githubSourceBase(root), null);
  }
});

test("only an explicit same-origin explanation can run against an existing scan", async () => {
  const url = "/api/explain?file=db.js";
  const headers = { method: "POST", origin: "http://127.0.0.1:4173", "x-braindrop": "explain" };
  assert.equal((await request(dashboardHandler(sample), url, headers)).status, 405);
  const calls = [];
  let resolve;
  const handler = dashboardHandler(sample, { explain: (report, file) => {
    calls.push([report.target.name, file]);
    return new Promise(done => { resolve = done; });
  } });
  assert.equal((await request(handler, url, headers)).status, 409);
  const report = JSON.parse((await request(handler, "/api/report")).text);
  assert.equal(report.canExplain, true);
  assert.equal((await request(handler, url)).status, 404);
  for (const opts of [{ origin: undefined }, { origin: "http://elsewhere.test" }, { "x-braindrop": "" }])
    assert.equal((await request(handler, url, { ...headers, ...opts })).status, 403);
  for (const query of ["file=../x", "file=db.js&file=test.js", "prompt=custom", "file=", "model=x"])
    assert.equal((await request(handler, "/api/explain?" + query, headers)).status, 400);
  const first = request(handler, url, headers);
  assert.equal((await request(handler, url, headers)).status, 429);
  resolve({ ok: true, provider: "lmstudio", model: "local", text: "OK", source: "secret" });
  const output = JSON.parse((await first).text);
  assert.equal(output.text, "OK");
  assert.equal(output.source, undefined);
  const second = request(handler, "/api/explain", headers);
  resolve({ ok: false, error: "No model", hint: "Select a model." });
  assert.equal((await second).status, 502);
  assert.deepEqual(calls, [["demo", "db.js"], ["demo", undefined]]);
});

test("expanding license reviews retains all audited versions and hides raw flags", async () => {
  const shared = { version: "1.0.0", ecosystem: "npm", resolution: "locked", source: "package-lock.json",
    level: "watch", label: "file-level copyleft", licenseId: "MPL-2.0", flags: ["private"] };
  const rows = [{ ...shared, name: "demo" }, { ...shared, name: "demo-linux", platformFor: "demo" }];
  const handler = dashboardHandler(() => ({ ...sample(), lockStats: { deep: { rows, watch: 2 } } }));
  const data = JSON.parse((await request(handler, "/api/report")).text);
  assert.deepEqual(data.lockSummary, { total: 2, watch: 2 });
  assert.equal(data.locked.length, 1);
  assert.deepEqual(data.locked[0].variants, ["demo", "demo-linux"]);
  assert.equal(data.locked[0].flags, undefined);
});

test("folder selection requires an explicit same-origin action, deduplicates and accepts no client path", async () => {
  const headers = { method: "POST", origin: "http://127.0.0.1:4173", "x-braindrop": "choose-folder" };
  let calls = 0, pick;
  const projects = [{ name: "primary", root: "/private/demo", scan: sample }];
  const handler = dashboardHandler(sample, { projects, chooseFolder: () => {
    calls++;
    return new Promise(done => { pick = done; });
  } });
  const choose = (options = {}) => request(handler, "/api/folder", { ...headers, ...options });
  assert.equal((await choose({ origin: undefined })).status, 403);
  assert.equal((await choose({ "x-braindrop": "" })).status, 403);
  assert.equal((await choose({ "content-length": "5" })).status, 403);
  assert.equal((await request(handler, "/api/folder?path=/tmp", headers)).status, 405);
  assert.equal(calls, 0);
  const cancel = choose();
  assert.equal((await choose()).status, 409);
  pick(null);
  assert.equal((await cancel).status, 204);
  const next = { name: "new", root: "/private/new", scan: sample };
  for (let i = 0; i < 2; i++) {
    const selected = choose();
    pick(next);
    assert.deepEqual(JSON.parse((await selected).text), { repo: 1 });
  }
  const response = await request(handler, "/api/report?repo=1");
  assert.deepEqual(JSON.parse(response.text).projects, ["primary", "new"]);
  assert.doesNotMatch(response.text, /\/private/);
});

test("repositories isolate simultaneous scans, explanations and standalone downloads", async () => {
  const projects = ["first", "second"].map(name => ({
    name, scan: () => ({ ...sample(), target: { name }, knowledge: [{ kind: "lesson", content: "project-notes" }] }),
  }));
  const handler = dashboardHandler(null, { projects, explain: async r => ({ ok: true, text: r.target.name }) });
  assert.equal((await request(handler, "/api/export")).status, 409);
  for (const q of ["?repo=2", "?repo=0&repo=1", "?repo=../", "?repo=00", "?path=.", "?repo=/private"])
    assert.equal((await request(handler, "/api/report" + q)).status, 404);
  const both = await Promise.all([request(handler, "/api/report"), request(handler, "/api/report?repo=1")]);
  assert.deepEqual(both.map(r => JSON.parse(r.text).target.name), ["first", "second"]);
  const headers = { method: "POST", origin: "http://127.0.0.1:4173", "x-braindrop": "explain" };
  const generated = await request(handler, "/api/explain?repo=1&file=db.js", headers);
  assert.equal(JSON.parse(generated.text).text, "second");
  const result = await request(handler, "/api/export?repo=1");
  assert.match(result["Content-Disposition"], /attachment.*braindrop-second\.html/);
  assert.match(result.text, /braindrop:offline-report/);
  assert.doesNotMatch(result.text, /project-notes/);
  const data = JSON.parse(result.text.match(/id="snapshot">([^<]+)<\/script>/)[1]);
  assert.equal(data.target.name, "second");
  assert.ok(!JSON.stringify(data).includes("first"));
  assert.equal(data.canExplain, false);
});
