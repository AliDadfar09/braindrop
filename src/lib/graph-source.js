// Static hints only. Never evaluate a module, load a project plugin or retain source text.
// A small token stream lets multiline imports work without treating comments, docstrings
// and code examples in string literals as live imports or endpoints.
export function tokens(text, language) {
  const python = language === "Python";
  const js = language === "JavaScript" || language === "TypeScript";
  const items = [];
  let line = 1, i = 0;
  const take = () => {
    if (text[i] === "\n") line++;
    return text[i++];
  };
  const id = /[a-zA-Z_$][\w$]*/y;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { take(); continue; }
    if ((python && c === "#") || (!python && text.startsWith("//", i)) || (i === 0 && text.startsWith("#!"))) {
      while (i < text.length && take() !== "\n") { /* line comment */ }
      continue;
    }
    if (!python && text.startsWith("/*", i)) {
      i += 2;
      while (i < text.length && !text.startsWith("*/", i)) take();
      i += 2;
      continue;
    }
    // Skip likely JS regular expression literals, including escaped slashes and brackets.
    if (js && c === "/" && /^(?:=|:|\(|,|return|=>|\[|!|\||&|\?|;)$/.test(items.at(-1)?.value ?? ";")) {
      i++;
      let bracket = false;
      while (i < text.length && text[i] !== "\n") {
        const ch = take();
        if (ch === "\\" && i < text.length) take();
        else if (ch === "[") bracket = true;
        else if (ch === "]") bracket = false;
        else if (ch === "/" && !bracket) break;
      }
      continue;
    }
    const start = i, startLine = line;
    const rustLifetime = language === "Rust" && c === "'" && text[i + 2] !== "'";
    if (!rustLifetime && (c === "'" || c === '"' || c === "`")) {
      const quote = python && text.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      i += quote.length;
      while (i < text.length && !text.startsWith(quote, i)) {
        if (take() === "\\" && i < text.length) take();
      }
      const body = text.slice(start + quote.length, i);
      const literal = i < text.length && quote.length === 1 && !body.includes("\n") &&
        !(c === "`" && body.includes("${"));
      items.push({ value: "", literal: literal ? body : null, line: startLine });
      i += quote.length;
    } else {
      id.lastIndex = i;
      const word = id.exec(text)?.[0];
      const topLevel = python && (word === "def" || word === "class") &&
        (i === 0 || text[i - 1] === "\n" || (text.slice(Math.max(0, i - 6), i) === "async " && (i === 6 || text[i - 7] === "\n")));
      items.push({ value: word || c, word, line, topLevel });
      i += word?.length || 1;
    }
  }
  return items;
}

const METHODS = new Set(["get", "post", "put", "patch", "delete", "options", "head", "all", "route"]);
function routeAt(t, i) {
  const method = t[i].value.toLowerCase();
  if (!METHODS.has(method) || t[i + 1]?.value !== "(") return;
  const receiver = t[i - 2]?.value;
  if (t[i - 1]?.value !== "." || !(/^(app|api|server|router|fastify|bp|mux|r|http|.*Router|.*_router)$/.test(receiver) ||
      t[i - 3]?.value === "@")) return;
  const route = t[i + 2]?.literal;
  if (!route?.startsWith("/") || route.length > 512 || /[?#\n\r]/.test(route)) return;
  // Only record literal paths. Mounted prefixes and method overrides are unknown here.
  if (![")", ","].includes(t[i + 3]?.value)) return;
  return { route, method: method === "route" || method === "all" ? "*" : method.toUpperCase(), line: t[i].line };
}

function jsSymbols(t, add, names) {
  for (let i = 0; i < t.length; i++) {
    const { value: v, line } = t[i], n = t[i + 1];
    if (t[i - 1]?.value === "." || !n) continue;
    if (v === "require" || (v === "import" && n.value === "(")) {
      if (n.value === "(" && [")", ","].includes(t[i + 3]?.value))
        add(t[i + 2]?.literal, line, v === "import" ? "dynamic" : "require");
    } else if (v === "import" && n.literal) {
      add(n.literal, line, "import");
    } else if (v === "export" || v === "import") {
      let j = i + 1;
      if (v === "export") {
        if (t[j]?.value === "type" && t[j + 1]?.value === "{") j++;
        if (t[j]?.value === "async") j++;
        if (t[j]?.value === "default") names.add("default");
        if (["const", "let", "var", "function", "class", "type", "interface", "enum"].includes(t[j]?.value) && t[j + 1]?.word)
          names.add(t[j + 1].word);
        if (!["*", "{"].includes(t[j]?.value)) continue;
        if (t[j].value === "{") {
          for (j++; j < t.length && j - i < 1024 && t[j].value !== "}"; j++) {
            if (t[j].word && [",", "}"].includes(t[j + 1]?.value)) names.add(t[j].word);
          }
        }
      }
      for (; j < t.length && j - i < 1024; j++) {
        if (t[j].value === "from" && t[j + 1]?.literal) {
          add(t[j + 1].literal, line, v === "export" ? "re-export" : "import");
          break;
        }
        if ([";", "import", "export"].includes(t[j].value)) break;
      }
    } else if (v === "exports" || (v === "module" && n.value === "." && t[i + 2]?.value === "exports")) {
      const j = v === "module" ? i + 3 : i + 1;
      if (t[j]?.value === "=") names.add("default");
      else if (t[j]?.value === "." && t[j + 1]?.word && t[j + 2]?.value === "=") names.add(t[j + 1].word);
    }
  }
}

function pythonSymbols(t, add, names, entry) {
  for (let i = 0; i < t.length; i++) {
    const { value: v, line } = t[i];
    if (t[i].topLevel && t[i + 1]?.word && !t[i + 1].word.startsWith("_")) names.add(t[i + 1].word);
    if (v === "if" && t[i + 1]?.value === "__name__" && t[i + 2]?.value === "=" &&
        t[i + 3]?.value === "=" && t[i + 4]?.literal === "__main__") entry(line, "Python main guard");
    if (!["from", "import"].includes(v)) continue;
    let j = i + 1;
    const moduleName = () => {
      const start = j;
      while (t[j]?.value === ".") j++;
      if (t[j]?.word && t[j].word !== "import") j++;
      while (t[j]?.value === "." && t[j + 1]?.word) j += 2;
      return t.slice(start, j).map(w => w.value).join("");
    };
    const base = v === "from" ? moduleName() : "";
    if (base && t[j++]?.value !== "import") continue;
    const group = t[j]?.value === "(";
    if (group) j++;
    const members = [];
    while (j < t.length && (group || t[j].line === line)) {
      const name = moduleName();
      if (!name) break;
      if (base) members.push(name);
      else add(name, line, "import");
      if (t[j]?.value === "as") j += 2;
      if (t[j]?.value !== ",") break;
      j++;
    }
    if (base) add(base, line, "from", members);
    i = j - 1;
  }
}

export function analyzeSource(text, language) {
  const t = tokens(text, language);
  const refs = [], routes = [], starts = [], names = new Set();
  const add = (specifier, line, kind, members = []) => {
    if (specifier && specifier.length <= 512 && !/[\x00-\x1f]/.test(specifier)) refs.push({ specifier, line, kind, members });
  };
  const entry = (line, kind) => starts.push({ line, kind });
  if (language === "Python") pythonSymbols(t, add, names, entry);
  if (language === "JavaScript" || language === "TypeScript") jsSymbols(t, add, names);
  for (let i = 0; i < t.length; i++) {
    const { value: v, line } = t[i], next = t[i + 1];
    if (!next) continue;
    if (language === "Rust") {
      if (v === "fn" && next.value === "main") entry(line, "Rust main");
      if (v === "mod" && next.word && t[i + 2]?.value === ";") add(next.word, line, "mod");
      if (v === "pub" && ["fn", "struct", "trait", "enum"].includes(next.value) && t[i + 2]?.word) names.add(t[i + 2].word);
    } else if (language === "Go") {
      if (v === "func" && next.value === "main") entry(line, "Go main");
      if (v === "func" && /^[A-Z]/.test(next.word || "")) names.add(next.word);
      if (v === "import") {
        if (next.value === "(") {
          for (i += 2; i < t.length && t[i].value !== ")"; i++) add(t[i].literal, t[i].line, "import");
        } else add(next.literal || t[i + 2]?.literal, line, "import");
      }
    }
    if ((v === "app" || v === "server" || v === "fastify") && next.value === "." &&
        t[i + 2]?.value === "listen" && t[i + 3]?.value === "(") entry(line, "listen");
    const route = routeAt(t, i);
    if (route) routes.push(route);
  }
  return { refs, routes, starts, exports: [...names].sort() };
}
