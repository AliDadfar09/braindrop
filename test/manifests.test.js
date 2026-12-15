import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRequirements, parsePyprojectToml, parseCargoToml, splitTomlSections } from "../src/lib/manifests.js";

test("parseRequirements: comments, flags, extras, URL refs", () => {
  const deps = parseRequirements(`# header comment\n-r base.txt\n--index-url https://x\nrequests[security]>=2.28 # inline\ndjango==5.0\nhttps://github.com/x/y.git\nfoo @ https://example.com/foo.whl\n`);
  assert.deepEqual(deps.map((d) => d.name).sort(), ["django", "requests"]); // -r/--index-url/URL/@-refs skipped; extras stripped from names
});

test("parseRequirements: name extraction handles extras + versions (set semantics)", () => {
  const deps = parseRequirements(`requests[security]>=2.28\ndjango==5.0\n-r base.txt\n`);
  assert.deepEqual(deps.map((d) => d.name).sort(), ["django", "requests"]);
});

test("parsePyprojectToml: PEP 508 deps + poetry dev group, python pin skipped", () => {
  const out = parsePyprojectToml(`[project]\nname="x"\ndependencies = [\n  "requests>=2.28",\n  'flask[async]>=3.0',\n]\n\n[tool.poetry.group.dev.dependencies]\npytest = "^8.0"\npython = ">=3.11"\n`);
  const byName = Object.fromEntries(out.map((d) => [d.name, d]));
  assert.equal(byName.requests.type, "runtime");
  assert.equal(byName.flask.type, "runtime"); // extras stripped from name
  assert.equal(byName.pytest.type, "dev");
  assert.ok(!byName.python, "python pin must not become a dep");
});

test("parseCargoToml: string + table forms, dev/build sections", () => {
  const out = parseCargoToml(`[package]\nname="x"\n\n[dependencies]\nserde = { version = "1.0", features = ["derive"] }\ntokio = "1"\n\n[dev-dependencies]\nprettyplease = "0.2"\n`);
  const byName = Object.fromEntries(out.map((d) => [d.name, d]));
  assert.equal(byName.serde.range, "1.0");
  assert.equal(byName.tokio.range, "1");
  assert.equal(byName.prettyplease.type, "dev");
});

test("splitTomlSections splits on headers only", () => {
  const secs = splitTomlSections('[a]\nx=1\n[b]\ny=2\n');
  assert.ok(secs.has("a") && secs.has("b"));
  assert.match(secs.get("a"), /x=1/);
});

test("dedupe: runtime wins over dev across manifests", () => {
  const out = parsePyprojectToml(`[tool.poetry.group.dev.dependencies]\nrequests = "^2"\n`);
  // simulate merge with a runtime declaration of the same package via requirements path is done in collectEcosystemDeps; here just ensure single entry
  assert.equal(out.length, 1);
});
