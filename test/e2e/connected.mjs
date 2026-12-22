// Opt-in live checks. Only the temporary sample below is sent to the provider.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve(process.env.BRAINDROP_CLI || "src/index.js");
const [mode, ...args] = process.argv.slice(2);
const root = mkdtempSync(join(tmpdir(), "braindrop-example-"));
const write = (path, contents) => writeFileSync(join(root, path), contents);
const scan = (...flags) => JSON.parse(execFileSync(process.execPath, [cli, root, "--json", ...flags],
  { cwd: root, encoding: "utf8", timeout: 105_000 }));

try {
  if (mode === "metadata") {
    write("package.json", JSON.stringify({ name: "example", dependencies: { "is-number": "7.0.0" } }));
    write("requirements.txt", "requests==2.32.3\n");
    write("Cargo.toml", '[package]\nname = "demo"\nversion = "1.0.0"\n[dependencies]\nserde = "=1.0.210"\n');
    write("sample.py", 'model = AutoModel.from_pretrained("openai-community/gpt2")\ndata = load_dataset("HuggingFaceH4/ultrachat_200k")\n');
    const { deps, modelRefs } = scan("--verify-models");
    const expected = new Map([["is-number", "7.0.0"], ["requests", "2.32.3"], ["serde", "1.0.210"]]);
    for (const { name, version, fetch, licenseId, resolution } of deps) {
      console.log(name, version, fetch.status, licenseId);
      assert.equal(version, expected.get(name));
      assert.equal(resolution, "pinned");
      assert.equal(fetch.status, "ok");
      assert.ok(licenseId);
      expected.delete(name);
    }
    assert.equal(expected.size, 0);
    const cards = modelRefs.cards;
    console.log(cards.map(({ id, status, reason, license }) => ({ id, status, reason, license })));
    assert.deepEqual(cards.map(c => c.kind).sort(), ["dataset", "model"]);
    assert.ok(cards.every(c => c.status === "verified" && c.license && c.revision));
  } else {
    assert.ok(["lmstudio", "ollama", "custom", "openai", "anthropic"].includes(mode), "Choose metadata or a provider");
    write("package.json", JSON.stringify({
      name: "temperature-converter", description: "Convert Celsius to Fahrenheit.",
      main: "index.js", scripts: { test: "node --test" }
    }));
    write("index.js", 'module.exports = require("./convert.js");\n');
    write("convert.js", "module.exports = degrees => degrees * 1.8 + 32;\n");
    const local = ["lmstudio", "ollama"].includes(mode);
    const { narrative } = scan("--write", "--llm", "--no-trademark", "--provider", mode, ...(local ? ["--offline"] : []), ...args);
    assert.equal(narrative?.ok, true, JSON.stringify(narrative));
    assert.equal(narrative.provider, mode);
    const report = () => readFileSync(join(root, "PROJECT.md"), "utf8");
    const analysis = report().match(/<!-- braindrop:start:analysis -->([\s\S]*?)<!-- braindrop:end:analysis -->/)?.[1].trim();
    assert.ok(analysis?.length > 30, "Missing or truncated analysis");
    assert.match(analysis, /temperature|celsius|fahrenheit|convert\.js/i);
    scan("--write", "--offline");
    assert.ok(report().includes(analysis), "Ordinary refresh dropped the analysis");
    console.log(mode, narrative.model, "generated and preserved", analysis.length, "characters");
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
