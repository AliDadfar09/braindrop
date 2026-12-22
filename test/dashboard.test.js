import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { dashboardHandler, serveDashboard } from "../src/lib/dashboard.js";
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
    writeHead(status, h) { result.status = status; result.headers = h; },
    end(body) { result.text = body?.toString(); },
  };
  return handler({ url, method, headers: { host, ...headers }, socket: { localPort: 4173 } }, res).then(() => result);
}

test("dashboard allows only local same-origin reads from its asset list", async () => {
  const handler = dashboardHandler(() => { throw Error("No scan expected"); });
  for (const [url, mime] of [["/", "text/html"], ["/dashboard.css", "text/css"], ["/dashboard.js", "text/javascript"]]) {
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
  const handler = dashboardHandler(sample);
  const html = (await request(handler, "/")).text;
  const ids = Object.fromEntries([...html.matchAll(/id="([a-z]+)"/g)].map(m => [m[1], new Element("div")]));
  const document = { getElementById: id => ids[id], createElement: tag => new Element(tag) };
  async function fetch(url) {
    const r = await request(handler, url);
    return { ok: r.status === 200, json: () => JSON.parse(r.text) };
  }
  const source = (await request(handler, "/dashboard.js")).text;
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
  await runInNewContext(source, { document, fetch });
  assert.equal(ids.report.hidden, false);
  assert.equal(ids.description.textContent, "<strong>demo</strong>");
  const input = ids.view.querySelector("input");
  input.value = "db";
  input.input();
  ids.view.all().find(n => n.textContent === "db.js" && n.click).click();
  assert.ok(ids.view.all().some(n => n.textContent === "Related tests · 1"));
  for (const tab of ids.nav.children) {
    tab.click();
    assert.ok(ids.view.querySelector("input"));
  }
  await ids.reload.click();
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
