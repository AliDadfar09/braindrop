// Opt-in live checks. Only the temporary sample below is sent to the provider.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const cli = resolve(process.env.BRAINDROP_CLI || "src/index.js");
const [mode, ...args] = process.argv.slice(2);
const root = mkdtempSync(join(tmpdir(), "braindrop-example-"));
const write = (path, contents) => writeFileSync(join(root, path), contents);
const runJSON = (...flags) => JSON.parse(execFileSync(process.execPath, [cli, ...flags, "--json"],
  { cwd: root, encoding: "utf8", timeout: 105_000 }));
const scan = (...flags) => runJSON(root, ...flags);

async function checkExplanations(model, report) {
  assert.ok(model, "LM Studio did not identify a model");
  const flags = args.some(a => a === "--model" || a.startsWith("--model=")) ? args : ["--model", model, ...args];
  const original = report();
  const check = result => {
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.provider, "lmstudio");
    assert.equal(result.model, model);
    assert.ok(typeof result.text === "string" && result.text.trim(), "Missing explanation");
    assert.equal(report(), original, "Explaining a file changed PROJECT.md");
  };
  check(runJSON("explain", root, "--file", "convert.js", ...flags));

  const server = spawn(process.execPath, [cli, "serve", root, "--port", "0", "--llm", ...flags], {
    cwd: root, stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = once(server, "close");
  const lines = createInterface({ input: server.stdout });
  try {
    const [origin] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(15_000) }),
      closed.then(() => { throw Error("Dashboard exited before reporting its URL"); }),
    ]);
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const response = await fetch(origin + "/api/report", { redirect: "error", signal: AbortSignal.timeout(15_000) });
    assert.equal(response.status, 200);
    assert.ok((await response.json()).architecture.nodes.some(node => node.path === "convert.js"));
    const explanation = await fetch(origin + "/api/explain?file=convert.js", {
      method: "POST", headers: { Origin: origin, "x-braindrop": "explain" },
      redirect: "error", signal: AbortSignal.timeout(105_000),
    });
    assert.equal(explanation.status, 200);
    check(await explanation.json());
  } finally {
    lines.close();
    server.kill();
    await closed;
  }
  console.log("LM Studio explained convert.js through the CLI and dashboard without changing PROJECT.md");
}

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
    if (mode === "lmstudio") await checkExplanations(narrative.model, report);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
