// Syntax-based estimates for review. Static decision counts approximate branching.
import { tokens } from "./graph-source.js";

const thresholds = Object.freeze({ file: 500, function: 10 });
const cached = new WeakMap();
const decisions = {
  JavaScript: new Set(["if", "while", "for", "case", "catch"]),
  Python: new Set(["if", "elif", "while", "for", "case", "except", "and", "or"]),
  Go: new Set(["if", "for", "case"]),
  Rust: new Set(["if", "while", "for", "loop"]),
};
decisions.TypeScript = decisions.JavaScript;

function isDecision(t, i, language) {
  const token = t[i].value, before = t[i - 1]?.value, after = t[i + 1]?.value;
  if (decisions[language].has(token)) {
    if (before === ".") return false;
    if (language === "Python") return token !== "case" || (after !== "_" && after !== "=");
    return after !== ":";
  }
  if (language === "Python") return false;
  if (token === "&" || token === "|") return after === token;
  if (language === "Rust") return token === "=" && after === ">" && before !== "_";
  // Skip JS optional chaining, TypeScript optional annotations and the second '?' of '??'.
  return language !== "Go" && token === "?" && before !== "?" && ![".", ":", ",", ")"].includes(after);
}

const opens = new Set(["(", "[", "{"]);
const closes = new Set([")", "]", "}"]);

function pythonFunctions(textLines, t, start) {
  let depth = 0, pending;
  const stack = [];
  for (let i = 0; i < t.length; i++) {
    const { value, line } = t[i];
    if (!depth && t[i - 1]?.line !== line && t[i - 1]?.value !== "\\") {
      const indent = textLines[line - 1].search(/\S/);
      while (stack.length && stack.at(-1).indent >= indent) stack.pop();
      if (value === "def" || (value === "async" && t[i + 1]?.value === "def")) {
        const name = t[i + (value === "async" ? 2 : 1)]?.word;
        if (name) pending = { name, line, indent };
      }
    }
    if (opens.has(value)) depth++;
    if (closes.has(value) && depth) depth--;
    if (!depth && pending && value === ":") {
      stack.push({ indent: pending.indent, fn: start(pending) });
      pending = undefined;
    } else if (stack.length && isDecision(t, i, "Python")) stack.at(-1).fn.score++;
  }
}

// Pair delimiters in one pass. Bounded signature lookaround also handles malformed input.
function pairs(t) {
  const stacks = new Map([["(", []], ["{", []], ["[", []]]);
  const matching = { ")": "(", "}": "{", "]": "[" };
  const mate = new Int32Array(t.length).fill(-1);
  for (let i = 0; i < t.length; i++) {
    const value = t[i].value;
    if (opens.has(value)) stacks.get(value).push(i);
    if (closes.has(value)) {
      const j = stacks.get(matching[value]).pop();
      if (j === undefined) continue;
      mate[i] = j;
      mate[j] = i;
    }
  }
  return mate;
}

function skipGeneric(t, i, step) {
  const open = step > 0 ? "<" : ">", close = step > 0 ? ">" : "<";
  if (t[i]?.value !== open) return i;
  let depth = 0;
  for (let n = 0; n < 96 && t[i]; n++, i += step) {
    if (t[i].value === open) depth++;
    if (t[i].value === close && --depth === 0) return i + step;
  }
  return -1;
}

// Skip return types, including object types followed by the actual body.
function bodyAfter(t, cursor, mate, name, line) {
  for (let n = 0; n < 96 && t[cursor]; n++, cursor++) {
    const v = t[cursor].value;
    if (v === "{" && !["{", ">", "|", "&"].includes(t[mate[cursor] + 1]?.value)) {
      if (mate[cursor] > cursor) return { body: cursor, name, line };
      return;
    }
    if (opens.has(v) && mate[cursor] > cursor) cursor = mate[cursor];
    else if (closes.has(v) || [";", "=", "func", "function", "fn"].includes(v)) return;
  }
}

const statements = new Set(["if", "for", "while", "switch", "catch", "with", "await"]);
function signature(t, i, mate, language) {
  if (language === "Go" || language === "Rust") {
    if (t[i].value !== (language === "Go" ? "func" : "fn")) return;
    let cursor = i + 1;
    // Go methods may declare a receiver before the name.
    if (t[cursor]?.value === "(" && t[mate[cursor] + 1]?.word && t[mate[cursor] + 2]?.value === "(")
      cursor = mate[cursor] + 1;
    const name = t[cursor]?.word;
    if (name) cursor++;
    if (t[cursor]?.value === "[") cursor = mate[cursor] + 1;
    cursor = skipGeneric(t, cursor, 1);
    if (t[cursor]?.value !== "(" || mate[cursor] < 0) return;
    return bodyAfter(t, mate[cursor] + 1, mate, name, t[i].line);
  }
  if (t[i].value !== ")" || mate[i] < 0) return;
  const id = skipGeneric(t, mate[i] - 1, -1);
  let name = t[id]?.word;
  if (!name || statements.has(name)) return;
  if (name === "function") name = t[id - 1]?.value === "=" ? t[id - 2]?.word : undefined;
  if (t[i + 1]?.value === "{" && mate[i + 1] > i + 1) return { body: i + 1, name, line: t[id].line };
  if (language === "TypeScript" && t[i + 1]?.value === ":")
    return bodyAfter(t, i + 2, mate, name, t[id].line);
}

function arrowAt(t, i, mate, language) {
  let param = i - 2;
  // TypeScript permits a return type between the parameter list and arrow.
  if (language === "TypeScript" && t[param - 1]?.value !== "=" && t[param]?.value !== ")") {
    for (let n = 0; n < 48 && t[param - n]; n++) {
      const v = t[param - n].value;
      if (v === ":" && t[param - n - 1]?.value === ")") { param -= n + 1; break; }
      if (["=", ";", ",", "(", "{"].includes(v)) break;
    }
  }
  if (t[param]?.value === ")") param = mate[param];
  let prefix = skipGeneric(t, param - 1, -1);
  if (t[prefix]?.value === "async") prefix--;
  if (language === "TypeScript" && t[prefix - 2]?.value === "type") return;
  const named = ["=", ":"].includes(t[prefix]?.value);
  return { name: named ? t[prefix - 1]?.word : undefined, line: t[param]?.line ?? t[i].line };
}

// A concise arrow stops at its enclosing delimiter or an uncontinued new line.
function contains(top, t, i, depth) {
  if (top.end !== undefined) return top.end > i;
  if (depth > top.depth) return true;
  const { value, line } = t[i];
  if (closes.has(value) || value === ";" || value === ",") return false;
  return line === t[i - 1]?.line || /^[.?:&|+*/-]$/.test(value) || /^[.?:&|+*/>-]$/.test(t[i - 1]?.value);
}

function bracedFunctions(t, language, start) {
  const js = language === "JavaScript" || language === "TypeScript";
  const mate = pairs(t), bodies = new Map(), stack = [];
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const value = t[i].value, prev = t[i - 1]?.value;
    while (stack.length && !contains(stack.at(-1), t, i, depth)) stack.pop();
    if (opens.has(value)) depth++;
    if (closes.has(value) && depth) depth--;
    const decl = signature(t, i, mate, language);
    if (decl) bodies.set(decl.body, decl);
    if (js && value === ">" && prev === "=") {
      const arrow = arrowAt(t, i, mate, language);
      if (!arrow) continue;
      if (t[i + 1]?.value === "{") bodies.set(i + 1, arrow);
      else if (t[i + 1]) stack.push({ depth, fn: start(arrow) });
    }
    if (bodies.has(i)) stack.push({ end: mate[i], fn: start(bodies.get(i)) });
    if (stack.length && isDecision(t, i, language)) stack.at(-1).fn.score++;
  }
}

function measure(file, language) {
  const textLines = file.text.split("\n");
  const lines = textLines.length - Number(textLines.at(-1) === "");
  const functions = [], findings = [];
  function start({ name = "anonymous", line }) {
    const fn = { name, line, score: 1 };
    functions.push(fn);
    return fn;
  }
  const t = tokens(file.text, language);
  if (language === "Python") pythonFunctions(textLines, t, start);
  else bracedFunctions(t, language, start);
  const { path } = file;
  if (lines > thresholds.file)
    findings.push({ path, line: 1, name: path.split("/").pop(), kind: "file", score: lines, threshold: thresholds.file });
  let maxComplexity = 0;
  for (const fn of functions) {
    maxComplexity = Math.max(maxComplexity, fn.score);
    if (fn.score > thresholds.function) findings.push({ path, ...fn, kind: "function", threshold: thresholds.function });
  }
  return { row: { path, lines, functions: functions.length, maxComplexity }, findings };
}

export function analyzeComplexity(files, graph) {
  const source = new Map(files.map(file => [file.path, file]));
  const rows = [], findings = [];
  for (const { path, scope, language } of graph.nodes) {
    const file = source.get(path);
    if (scope !== "runtime" || !Object.hasOwn(decisions, language) || typeof file?.text !== "string") continue;
    let result = cached.get(file);
    if (!result) {
      result = measure(file, language);
      if (file.stamp) cached.set(file, result);
    }
    rows.push({ ...result.row });
    for (const finding of result.findings) findings.push({ ...finding });
  }
  findings.sort((a, b) => b.score / b.threshold - a.score / a.threshold ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line));
  return { files: rows, findings, thresholds };
}
