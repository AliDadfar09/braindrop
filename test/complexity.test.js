import { test } from "node:test";
import assert from "node:assert/strict";
import { buildArchitecture } from "../src/lib/architecture.js";
import { analyzeComplexity } from "../src/lib/complexity.js";

const file = (path, text, scope = "runtime") => ({ path, scope, text });
const analyze = (...files) => analyzeComplexity(files, buildArchitecture(".", files));
const row = (path, text) => analyze(file(path, text)).files[0];

test("thresholds are exclusive and file lines are distinct from function scores", () => {
  const files = [
    file("a.js", "// filler\r\n".repeat(500)),
    file("b.js", "\n".repeat(500) + "// final line"),
    file("c.js", "function border() {" + "if (x) next();".repeat(9) + "}"),
    file("d.js", "\nfunction high() {\n" + "if (x) next();\n".repeat(10) + "}"),
  ];
  const result = analyze(...files);
  assert.deepEqual(result.thresholds, { file: 500, function: 10 });
  assert.deepEqual(result.files.map(r => [r.lines, r.functions, r.maxComplexity]),
    [[500, 0, 0], [501, 0, 0], [1, 1, 10], [13, 1, 11]]);
  assert.deepEqual(result.findings, [
    { path: "d.js", line: 2, name: "high", kind: "function", score: 11, threshold: 10 },
    { path: "b.js", line: 1, name: "b.js", kind: "file", score: 501, threshold: 500 },
  ]);
});

test("JavaScript skips comments, patterns, strings, object keys and optional chaining", () => {
  const result = analyze(file("index.js", [
    "/* function fake() { if (for) {} } */",
    "function read(obj) {",
    "  const skipped = 'hidden-source if for case while catch ? && ||'; // if fail",
    "  const pattern = /[if?]while|for/;",
    "  const object = {if: 0, while: 0};",
    "  api.catch(fn);",
    "  if (obj?.value && obj.ok || other) return obj?.value ?? 0;",
    "  return other ? 1 : 0;",
    "}",
  ].join("\n")));
  assert.equal(result.files[0].functions, 1);
  assert.equal(result.files[0].maxComplexity, 6);
  assert.doesNotMatch(JSON.stringify(result), /hidden-source|skipped|pattern/);
});

test("nested functions and concise arrows keep their own decision counts", () => {
  const result = row("index.js", [
    "function read(input) {",
    "  function check(x) { if (x && x.ok) return true; }",
    "  const mapped = input.map(x => x && x.test ? x : 0);",
    "  const nested = x => { for (let i = 0; i < x; i++) if (i) check(i); };",
    "  if (input.length) return mapped;",
    "}",
  ].join("\n"));
  assert.equal(result.functions, 4);
  assert.equal(result.maxComplexity, 3);
});

test("TypeScript generic methods, typed arrows and short-circuit conditions use declaration lines", () => {
  const report = analyze(file("api.ts", [
    "type Filter = (x: number) => boolean;",
    "class C {",
    "  check<T>(x?: T): boolean { return x ? true : false; }",
    "}",
    "const select = async (x?: string): Promise<boolean> => {",
    "   if (x?.length) return true;",
    "   return " + "x || ".repeat(9) + "false;",
    "};",
  ].join("\n")));
  assert.equal(report.files[0].functions, 2);
  assert.deepEqual(report.findings, [
    { path: "api.ts", line: 5, name: "select", kind: "function", score: 11, threshold: 10 },
  ]);
});

test("Python respects indentation, multiline signatures, docstrings and nested declarations", () => {
  const result = row("worker.py", [
    "async def compute(",
    "    data: list[int],",
    "):",
    '    """ignore if and',
    '    for case while"""',
    "    if data and data[0]:",
    "        def test(val):",
    "            if val: return 1",
    "    # if and or for",
    "    elif data: return 2",
    "    return 0",
    "if flag or other: work()",
    "def once(): return True",
  ].join("\n"));
  assert.equal(result.functions, 3);
  assert.equal(result.maxComplexity, 4);
});

test("Go methods and Rust functions count loops and case or match alternatives", () => {
  const go = row("store.go", [
    "func (s *Store) Read(x int) (int, error) {",
    "  // if for",
    "  for x > 0 { if x == 2 || x == 3 { break } }",
    "  switch x { case 1: return 42, nil; default: return 0, nil }",
    "}",
  ].join("\n"));
  assert.equal(go.functions, 1);
  assert.equal(go.maxComplexity, 5);
  const rust = row("store.rs", [
    "pub fn read<T>(x: T) -> i32 {",
    "  let s = \"if while for\";",
    "  if ready && valid { return 0; }",
    "  match x { One => 1, Two => 2, _ => 3 }",
    "}",
  ].join("\n"));
  assert.equal(rust.functions, 1);
  assert.equal(rust.maxComplexity, 5);
});

test("only supported runtime graph nodes contribute and cached results are isolated", () => {
  const subject = { ...file("app.js", 'require("./data.json");\nfunction start() { if (ok) go(); }'), stamp: "x" };
  const files = [subject, file("data.json", "{}\n".repeat(501)), file("test.js", "\n".repeat(600), "test"),
    file("demo.ts", "function demo() {}", "example"), file("types.d.ts", "type Entry = number;")];
  const first = analyze(...files);
  assert.deepEqual(first.files, [{ path: "app.js", lines: 2, functions: 1, maxComplexity: 2 }]);
  assert.deepEqual(first.findings, []);
  first.files[0].functions = 99;
  assert.equal(analyze(...files).files[0].functions, 1);
});

test("long chains of nested functions use an iterative walk", () => {
  const result = row("deep.js", "function next(){".repeat(3000) + "if (x) go();" + "}".repeat(3000));
  assert.equal(result.functions, 3000);
  assert.equal(result.maxComplexity, 2);
});
