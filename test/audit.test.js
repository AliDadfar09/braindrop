import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { auditProject } from "../src/lib/audit.js";
import { classifyLicense } from "../src/lib/licenses.js";
import { parseRequirements, parsePyprojectToml } from "../src/lib/manifests.js";

function fixture(t, files) {
  const root = mkdtempSync(join(tmpdir(), "bd-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, contents] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof contents === "string" ? contents : JSON.stringify(contents));
  }
  return root;
}

const pkg = dependencies => ({ dependencies });
const lock = packages => ({ lockfileVersion: 3, packages: { "": {}, ...packages } });

test("locked installs stay distinct, merge direct/deep work and account for every failure", async t => {
  const root = fixture(t, {
    "package.json": pkg({ parent: "1.0.0" }),
    "package-lock.json": lock({
      "node_modules/parent": { version: "1.0.0" },
      "node_modules/child": { version: "2.0.0" },
      "node_modules/parent/node_modules/child": { version: "1.0.0", dev: true },
      "node_modules/missing": { version: "1.0.0" },
    }),
  });
  const calls = [];
  const fetchImpl = async url => {
    calls.push(new URL(url).pathname);
    if (url.includes("missing")) return new Response(null, { status: 404 });
    const version = url.endsWith("2.0.0") ? "2.0.0" : "1.0.0";
    return Response.json({ version, license: version === "2.0.0" ? "GPL-3.0-only" : "ISC" });
  };
  const { deps, lockStats, risks, coverage } = await auditProject(root, { deep: true, fetchImpl });
  assert.deepEqual(calls.sort(), ["/child/1.0.0", "/child/2.0.0", "/missing/1.0.0", "/parent/1.0.0"]);
  assert.equal(deps[0].resolution, "locked");
  assert.equal(deps[0].version, "1.0.0");
  assert.equal(lockStats.total, 4);
  assert.equal(lockStats.devCount, 1);
  assert.equal(lockStats.deep.ok, 2);
  assert.equal(lockStats.deep.risk, 1);
  assert.equal(lockStats.deep.unknown, 1);
  assert.equal(coverage.unknown, 1);
  assert.deepEqual(coverage.summary, { total: 4, ok: 2, risk: 1, watch: 0, unknown: 1 });
  assert.equal(coverage.complete, false);
  assert.equal(risks.length, 1);
  assert.equal(risks[0].version, "2.0.0");
});

test("offline workspace resolution prefers nested installs and uses lockfile license metadata", async t => {
  const root = fixture(t, {
    "package.json": { workspaces: ["packages/*"], ...pkg({ lib: "^1" }) },
    "packages/api/package.json": pkg({ lib: "^2" }),
    "packages/web/package.json": pkg({ lib: "^1" }),
    "test/fixtures/package.json": pkg({ bogus: "^1" }),
    "package-lock.json": lock({
      "node_modules/lib": { version: "1.1.0", license: "MIT" },
      "packages/api/node_modules/lib": { version: "2.1.0", license: "AGPL-3.0" },
      "node_modules/something/node_modules/lib": { version: "2.1.0", license: "AGPL-3.0" },
    }),
  });
  let calls = 0;
  const audit = await auditProject(root, { deep: true, offline: true, fetchImpl: () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(audit.deps.length, 2);
  assert.equal(audit.lockStats.deep.rows.length, 2);
  assert.deepEqual(audit.deps[0].sources, ["package.json", "packages/web/package.json"]);
  assert.equal(audit.risks.length, 1);
  assert.equal(audit.risks[0].name, "lib");
  assert.equal(audit.risks[0].source, "packages/api/package.json");
  assert.equal(audit.coverage.complete, true);
});

test("range fallback is an estimate, version mismatch does not use latest", async t => {
  const root = fixture(t, { "package.json": pkg({ fixed: "1.0.0", range: "^1" }) });
  const audit = await auditProject(root, { fetchImpl: async () => Response.json({version:"3.0.0", license:"MIT"}) });
  const [fixed, range] = audit.deps;
  assert.equal(fixed.level, "unknown");
  assert.equal(fixed.version, "1.0.0");
  assert.equal(fixed.resolution, "pinned");
  assert.equal(range.resolution, "latest");
  assert.equal(range.version, "3.0.0");
  assert.equal(audit.coverage.complete, false);
});

test("pnpm importers and scoped packages resolve across nested workspaces", async t => {
  const root = fixture(t, {
    "apps/site/package.json": pkg({ "@scope/pkg": "^4" }),
    "pnpm-lock.yaml": `lockfileVersion: '9.0'
importers:
  apps/site:
    dependencies:
      '@scope/pkg':
        specifier: ^4
        version: 4.0.1(peer@1.0.0)
packages:
  '@scope/pkg@4.0.1':
    resolution: {integrity: abc}
  '@scope/pkg@5.0.1': {}
snapshots:
  '@scope/pkg@4.0.1(peer@1.0.0)': {}
`,
  });
  const audit = await auditProject(root, { offline: true, deep: true });
  assert.equal(audit.lockStats.total, 2);
  assert.equal(audit.deps[0].version, "4.0.1");
  assert.equal(audit.lockStats.deep.unknown, 2);
});

test("Classic and Berry descriptors select the matching Yarn version", async t => {
  const root = fixture(t, {
    "a/package.json": pkg({ a: "^2" }), "a/yarn.lock": 'a@^1:\n  version "1.0.0"\n"a@^2", "a@^2.0.1":\n  version "2.1.0"\n',
    "b/package.json": pkg({ b: "^1" }), "b/yarn.lock": '__metadata:\n  version: 8\n"b@npm:^1":\n  version: 1.2.3\n',
  });
  const { deps, lockStats } = await auditProject(root, { offline: true });
  assert.deepEqual(deps.map(d => d.version), ["2.1.0", "1.2.3"]);
  assert.equal(lockStats.total, 3);
});

test("Python markers keep the complete name, including extra groups and conditional pins", () => {
  const deps = parseRequirements('rich; python_version >= "3.10"\nfoo[extra]==2.3; sys_platform == "darwin"');
  assert.deepEqual(deps.map(d => [d.name, d.range]), [["rich", ""], ["foo", "==2.3"]]);
  const py = parsePyprojectToml(`[project]
dependencies = ["flask[async]>=2.2", "requests; python_version >= '3'"]
[project.optional-dependencies]
test = ["pytest>=7"]
[dependency-groups]
dev = ["ruff"]
`);
  assert.deepEqual(py.map(d => d.name), ["flask", "requests", "pytest", "ruff"]);
});

test("PyPI and Cargo query exact versions and evaluate actual license text", async t => {
  const root = fixture(t, {
    "requirements.txt": "Demo_Name==1.2.0",
    "Cargo.toml": '[dependencies]\nfoo = { package = "renamed", version = "1" }',
    "Cargo.lock": '[[package]]\nname = "renamed"\nversion = "1.3.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
  });
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    return url.includes("pypi")
      ? Response.json({ info: { version: "1.2.0", license_expression: "MIT", license: "Model-as-a-service requires review" } })
      : Response.json({ version: { num: "1.3.0", license: "MIT/Apache-2.0" } });
  };
  const { deps } = await auditProject(root, { deep: true, fetchImpl });
  assert.deepEqual(urls.sort(), ["https://crates.io/api/v1/crates/renamed/1.3.0", "https://pypi.org/pypi/demo-name/1.2.0/json"]);
  assert.equal(deps[0].level, "ok");
  assert.equal(deps[1].level, "watch");
  assert.equal(deps[1].flags[0].code, "MAAS_CLAUSE");
});

test("uv, poetry and Go inventories are visible even when registry data is unavailable", async t => {
  const root = fixture(t, {
    "python/requirements.txt": "requests>=2",
    "python/uv.lock": '[[package]]\nname = "requests"\nversion = "2.9.0"\nsource = { registry = "https://pypi.org/simple" }',
    "other/poetry.lock": '[[package]]\nname = "rich"\nversion = "1.0.0"',
    "service/go.mod": "module example.org/foo\nrequire (\n example.org/a v1.2.0\n example.org/b v1.3.0 // indirect\n)\n",
  });
  const { deps, lockStats, coverage } = await auditProject(root, { offline: true, deep: true });
  assert.equal(deps.find(d => d.name === "requests").version, "2.9.0");
  assert.equal(deps.find(d => d.name === "example.org/b").type, "indirect");
  assert.equal(lockStats.total, 2);
  assert.equal(coverage.unknown, 4);
  assert.ok(coverage.issues.some(i => i.file === "service/go.mod"));
});

test("grouping prevents permissive branches bypassing mandatory conditions", () => {
  assert.equal(classifyLicense("(MIT OR Apache-2.0) AND GPL-3.0-only").level, "risk");
  assert.equal(classifyLicense("GPL-2.0-only AND (MIT OR BSD-3-Clause)").level, "risk");
  assert.equal(classifyLicense("(GPL-2.0-only AND BSD-3-Clause) OR MIT").level, "ok");
  assert.equal(classifyLicense("(MIT OR Apache-2.0").level, "watch");
  assert.equal(classifyLicense("GPL-2.0 WITH Classpath-exception-2.0").level, "watch");
});

test("registry cache is opt-in, reusable offline and never follows symlinks", async t => {
  const root = fixture(t, { "package.json": pkg({ foo: "1.0.0" }) });
  const cacheFile = join(root, "licenses.json");
  const fetchImpl = async () => Response.json({ version: "1.0.0", license: "MIT" });
  await auditProject(root, { fetchImpl, cacheFile });
  assert.ok(existsSync(cacheFile));
  const cached = await auditProject(root, { offline: true, cacheFile });
  assert.equal(cached.deps[0].level, "ok");
  assert.equal(cached.deps[0].fetch.origin, "cache");
  const outside = fixture(t, { "data": "old" });
  symlinkSync(outside, join(root, "linked"), "dir");
  await auditProject(root, { fetchImpl, cacheFile: join(root, "linked/data") });
  assert.equal(readFileSync(join(outside, "data"), "utf8"), "old");
});

test("malformed inputs are reported and unsupported sources stay local", async t => {
  const root = fixture(t, {
    "a/package.json": "{broken", "package-lock.json": '{"lockfileVersion":1}',
    "package.json": pkg({ private: "git+https://secret@example.org/project" }),
    "requirements.txt": "-r included.txt",
  });
  let calls = 0;
  const result = await auditProject(root, { deep: true, fetchImpl: () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(result.deps[0].level, "unknown");
  assert.equal(result.coverage.complete, false);
  assert.ok(result.coverage.issues.length >= 3);
  assert.ok(!JSON.stringify(result).includes("secret"));
});

test("npm aliases retain their installation name and resolve the real package version", async t => {
  const root = fixture(t, {
    "package.json": pkg({ alias: "npm:@org/lib@^2" }),
    "package-lock.json": lock({
      "node_modules/alias": { name: "@org/lib", version: "2.2.3", license: "GPL-3.0-only" },
    }),
  });
  const audit = await auditProject(root, { deep: true, offline: true });
  assert.equal(audit.deps[0].name, "@org/lib");
  assert.equal(audit.deps[0].alias, "alias");
  assert.equal(audit.deps[0].version, "2.2.3");
  assert.equal(audit.risks.length, 1);
});

test("inherited Cargo workspace dependencies carry all source paths", async t => {
  const root = fixture(t, {
    "Cargo.toml": '[workspace.dependencies]\nserde = "1"',
    "api/Cargo.toml": '[dependencies]\nserde.workspace = true',
    "Cargo.lock": '[[package]]\nname = "serde"\nversion = "1.0.2"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
  });
  const fetchImpl = async () => Response.json({ version: { num: "1.0.2", license: "AGPL-3.0" } });
  const audit = await auditProject(root, { deep: true, fetchImpl });
  assert.equal(audit.deps.length, 1);
  assert.equal(audit.risks.length, 1);
  assert.deepEqual(audit.risks[0].sources, ["Cargo.toml", "api/Cargo.toml", "Cargo.lock"]);
});

test("explicit local npm workspace metadata requires no public lookup", async t => {
  const root = fixture(t, {
    "apps/api/package.json": pkg({ "@private/service": "workspace:*" }),
    "packages/service/package.json": { name: "@private/service", version: "1.0.0", license: "MIT" },
  });
  let calls = 0;
  const audit = await auditProject(root, { fetchImpl: () => { calls++; } });
  assert.equal(calls, 0);
  assert.equal(audit.deps[0].resolution, "workspace");
  assert.equal(audit.deps[0].workspace, "packages/service/package.json");
  assert.equal(audit.deps[0].level, "ok");
});

test("explicit workspace references prefer declared members over stale registry installs", async t => {
  const root = fixture(t, {
    "package.json": { workspaces: ["packages/*"], ...pkg({ lib: "workspace:^3.0.0" }) },
    "packages/lib/package.json": { name: "lib", version: "3.0.0", license: "GPL-3.0-only" },
    "package-lock.json": lock({ "node_modules/lib": { version: "1.0.0", license: "MIT" } }),
  });
  for (const deep of [false, true]) {
    const audit = await auditProject(root, { deep, offline: true });
    assert.equal(audit.deps[0].workspace, "packages/lib/package.json");
    assert.deepEqual(audit.risks.map(r => r.version), ["3.0.0"]);
    if (deep) assert.equal(audit.lockStats.deep.rows[0].version, "1.0.0");
  }
});

test("explicit workspace references cannot use unrelated manifests outside a declared workspace", async t => {
  const root = fixture(t, {
    "package.json": { workspaces: { packages: ["packages/*"] } },
    "packages/app/package.json": pkg({ lib: "workspace:*" }),
    "external/lib/package.json": { name: "lib", version: "3.0.0", license: "MIT" },
  });
  const audit = await auditProject(root, { offline: true });
  assert.equal(audit.deps[0].resolution, "unresolved");
  assert.equal(audit.coverage.complete, false);
});

test("stale npm ranges cannot validate direct dependencies against an incompatible lock", async t => {
  const root = fixture(t, {
    "package.json": pkg({ lib: "^3.0.0", tiny: "^0.2.0", patch: "~1.2.0", broad: ">=2.0.0 <3.0.0" }),
    "package-lock.json": lock({
      "node_modules/lib": { version: "1.0.0", license: "MIT" },
      "node_modules/tiny": { version: "0.3.0", license: "MIT" },
      "node_modules/patch": { version: "1.2.3", license: "MIT" },
      "node_modules/broad": { version: "2.2.3", license: "GPL-3.0-only" },
    }),
  });
  const audit = await auditProject(root, { deep: true, offline: true });
  assert.equal(audit.coverage.complete, false);
  assert.deepEqual(audit.deps.filter(r => r.level === "unknown").map(r => r.name), ["lib", "tiny"]);
  assert.equal(audit.deps.find(r => r.name === "patch").level, "ok");
  assert.equal(audit.risks[0].name, "broad");
  assert.equal(audit.lockStats.total, 4);
});

test("only declared, compatible workspace packages can supply local license metadata", async t => {
  const root = fixture(t, {
    "package.json": { workspaces: ["packages/*"], ...pkg({ foo: "^3.0.0", bar: "^1.0.0", baz: "^1.0.0" }) },
    "packages/foo/package.json": { name: "foo", version: "1.0.0", license: "MIT" },
    "subproject/bar/package.json": { name: "bar", version: "1.0.0", license: "MIT" },
    "packages/baz/package.json": { name: "baz", version: "1.0.0", license: "MIT" },
  });
  const audit = await auditProject(root, { offline: true });
  assert.equal(audit.coverage.complete, false);
  assert.deepEqual(audit.deps.filter(r => r.level === "unknown").map(r => r.name), ["bar", "foo"]);
  assert.equal(audit.deps.find(r => r.name === "baz").resolution, "workspace");
});

test("conflicting metadata for the same version preserves both findings and fails coverage", async t => {
  const root = fixture(t, {
    "a/package.json": pkg({ lib: "1.0.0" }),
    "b/package.json": pkg({ lib: "1.0.0" }),
    "a/package-lock.json": lock({ "node_modules/lib": { version: "1.0.0", license: "MIT" } }),
    "b/package-lock.json": lock({ "node_modules/lib": { version: "1.0.0", license: "GPL-3.0-only" } }),
  });
  for (const deep of [false, true]) {
    const audit = await auditProject(root, { deep, offline: true });
    assert.equal(audit.coverage.complete, false);
    assert.ok(audit.coverage.issues.some(i => /conflicting license/i.test(i.reason)));
    assert.deepEqual(audit.deps.map(r => r.licenseId), ["MIT", "GPL-3.0-only"]);
    assert.equal(audit.risks.length, 1);
    assert.equal(audit.risks[0].source, "b/package.json");
    if (deep) assert.deepEqual(audit.lockStats.deep.rows.map(r => r.source), ["a/package-lock.json","b/package-lock.json"]);
  }
});
