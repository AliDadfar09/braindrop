// Only scan metadata is exposed. Optional inference operates on the last successful scan.
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { groupLicenseFindings } from "./licenses.js";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { redactSecrets } from "./llm.js";

const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
};
const assets = new Map([
  ["/", ["index.html", "text/html"]],
  ["/dashboard.css", ["dashboard.css", "text/css"]],
  ["/graph.js", ["graph.js", "text/javascript"]],
  ["/graph.css", ["graph.css", "text/css"]],
  ["/dashboard.js", ["dashboard.js", "text/javascript"]],
]);

export function githubSourceBase(root) {
  const git = (...args) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000,
  }).trim();
  try {
    const remote = git("config", "--local", "--get", "remote.origin.url");
    const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+)\/([\w.-]+?)\/?$/.exec(remote);
    const repo = match?.[2].replace(/\.git$/, "");
    if (!repo || /^\.+$/.test(repo)) return null;
    const sha = git("rev-parse", "--verify", "HEAD");
    if (!/^[a-f0-9]{40,64}$/.test(sha)) return null;
    const prefix = git("rev-parse", "--show-prefix");
    const suffix = prefix ? prefix.split("/").map(encodeURIComponent).join("/") : "";
    return "https://github.com/" + match[1] + "/" + repo + "/blob/" + sha + "/" + suffix;
  } catch {
    return null;
  }
}

function publicReport(report, { explain, sourceBase, projects, repo, chooseFolder }) {
  const {
    version, target, signals, stack, gitFacts, coverage, architecture, modelRefs, envInfo,
    deps, lockStats, knowledge, changes, auditCoverage,
  } = report;
  const dependency = ({ name, version, ecosystem, type, resolution, licenseId, level, label, source, variants }) =>
    ({ name, version, ecosystem, type, resolution, licenseId, level, label, source, variants });
  const deep = lockStats?.deep;
  const data = {
    canExplain: Boolean(explain), sourceBase: sourceBase?.() ?? null,
    projects, repo, canPick: Boolean(chooseFolder),
    guide: report.guide, health: report.health, complexity: report.complexity, unused: report.unused,
    lockSummary: deep && { total: deep.rows.length, ok: deep.ok, watch: deep.watch, risk: deep.risk, unknown: deep.unknown },
    version, target: { name: target.name },
    signals: { commits: signals.commits, branch: signals.branch, languages: signals.languages, description: signals.description },
    stack, gitFacts, coverage, architecture, changes, auditCoverage, modelRefs,
    envInfo: { used: envInfo.used.map(e => e.name ?? e), missing: envInfo.missing, references: envInfo.references },
    deps: deps.map(dependency), locked: groupLicenseFindings(deep?.rows ?? []).map(dependency),
    knowledge: knowledge.map(({ kind, date, content }) => ({ kind, date, content: redactSecrets(content) })),
  };
  // Never include the scan root, full registry responses, scripts or environment values.
  return JSON.stringify(data, (key, value) => {
    if (typeof value !== "string") return value;
    if (["path", "source", "from", "to", "file"].includes(key) && /^(?:\/|[a-z]:[/\\])/i.test(value)) return undefined;
    return target.path && target.path.length > 1 ? value.replaceAll(target.path, ".") : value;
  });
}

function asset(name) {
  return readFileSync(new URL("../ui/" + name, import.meta.url), "utf8");
}

// A portable snapshot embeds only the selected report. CSP prevents network calls.
// Use replacement functions so strings like "$&" in a filename stay literal.
function standalone(data) {
  const nonce = randomBytes(18).toString("base64");
  const snapshot = { ...data, canExplain: false, canPick: false, knowledge: [], projects: undefined, repo: undefined };
  const payload = JSON.stringify(snapshot).replaceAll("<", "\\u003c");
  const policy = "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'nonce-" + nonce +
    "'; connect-src 'none'; base-uri 'none'; form-action 'none'";
  const html = asset("index.html")
    .replace("<!doctype html>", "<!doctype html>\n<!-- braindrop:offline-report -->")
    .replace('<meta charset="utf-8">', () => '<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="' + policy + '">')
    .replace(/<link rel="stylesheet" href="\/(dashboard|graph)\.css">/g, (_, name) =>
      '<style nonce="' + nonce + '">' + asset(name + ".css") + '</style>')
    .replace(/<script src="(?:graph|dashboard)\.js" defer><\/script>/g, "")
    .replace("Read-only local dashboard", "Offline snapshot · Project notes excluded");
  const scripts = ["graph.js", "dashboard.js"].map(file =>
    '<script nonce="' + nonce + '">' + asset(file) + "</script>").join("\n");
  return html.replace("</body>", () => '<script type="application/json" id="snapshot">' +
    payload + "</script>\n" + scripts + "\n</body>");
}

export function exportHtml(report, sourceBase) {
  return standalone(JSON.parse(publicReport(report, { sourceBase })));
}

export function dashboardHandler(scan, options = {}) {
  const projects = options.projects ?? [{ scan, sourceBase: options.sourceBase }];
  let busy = false, picking = false;
  return async (req, res) => {
    const send = (status, body, type = "text/plain") => {
      res.writeHead(status, { ...headers, "Content-Type": type + "; charset=utf-8" });
      res.end(req.method === "HEAD" ? undefined : body);
    };
    const { host, origin } = req.headers;
    const suffix = req.socket.localPort === 80 ? "" : ":" + req.socket.localPort;
    if (!["127.0.0.1" + suffix, "localhost" + suffix].includes(host) ||
        (origin && origin !== "http://" + host) ||
        ![undefined, "none", "same-origin"].includes(req.headers["sec-fetch-site"])) return send(403, "Forbidden");
    const post = name => origin === "http://" + host && req.headers["x-braindrop"] === name;
    if (req.method === "POST" && req.url === "/api/folder" && options.chooseFolder) {
      if (!post("choose-folder") || req.headers["transfer-encoding"] || Number(req.headers["content-length"] || 0))
        return send(403, "Forbidden");
      if (picking) return send(409, "A chooser is already open.");
      picking = true;
      try {
        const picked = await options.chooseFolder();
        if (!picked) return send(204, "");
        let id = projects.findIndex(p => p.root === picked.root);
        if (id === -1) {
          if (projects.length >= 8) return send(409, "Start a new session to open more than eight folders.");
          id = projects.push(picked) - 1;
        }
        return send(200, JSON.stringify({ repo: id }), "application/json");
      } catch {
        return send(503, "Folder picker unavailable. Pass folders to braindrop serve in your terminal.");
      } finally { picking = false; }
    }
    const api = /^\/api\/(explain|report|export)(?:\?(.*))?$/.exec(req.url);
    const params = new URLSearchParams(api?.[2]);
    const id = params.get("repo") ?? "0";
    const project = /^\d$/.test(id) ? projects[Number(id)] : null;
    if (!project || params.getAll("repo").length > 1) return send(404, "Unknown project");
    params.delete("repo");
    if (options.explain && req.method === "POST" && api?.[1] === "explain") {
      if (!post("explain")) return send(403, "Forbidden");
      if (busy) return send(429, "An explanation is already running.");
      if (!project.latest) return send(409, "Load a report first.");
      const file = params.has("file") ? params.get("file") : undefined;
      if (params.size !== (file === undefined ? 0 : 1) ||
          (file !== undefined && !project.latest.architecture.nodes.some(node => node.path === file)))
        return send(400, "Choose an existing module.");
      busy = true;
      try {
        const { ok, provider, model, text, error, hint } = await options.explain(project.latest, file);
        return send(ok ? 200 : 502, JSON.stringify({ ok, provider, model, text, error, hint }), "application/json");
      } catch {
        return send(500, "Explanation failed.");
      } finally { busy = false; }
    }
    if (!["GET", "HEAD"].includes(req.method)) return send(405, "Read-only dashboard");
    if (req.url === "/favicon.ico") return send(204, "");
    try {
      if (api && params.size) return send(404, "Not found");
      if (api?.[1] === "report") {
        project.pending ??= Promise.resolve().then(project.scan).then(report => {
          const json = publicReport(report, {
            explain: options.explain, sourceBase: project.sourceBase, chooseFolder: options.chooseFolder,
            projects: projects.map(p => p.name ?? report.target.name), repo: Number(id),
          });
          project.latest = JSON.parse(json);
          return json;
        }).finally(() => { project.pending = null; });
        return send(200, await project.pending, "application/json");
      }
      if (api?.[1] === "export") {
        if (!project.latest) return send(409, "Load a report first.");
        const filename = project.latest.target.name.replace(/[^a-z0-9._-]/gi, "_").slice(0, 100);
        res.setHeader("Content-Disposition", 'attachment; filename="braindrop-' + filename + '.html"');
        return send(200, standalone(project.latest), "text/html");
      }
      const asset = assets.get(req.url);
      if (!asset) return send(404, "Not found");
      return send(200, readFileSync(new URL("../ui/" + asset[0], import.meta.url)), asset[1]);
    } catch {
      return send(500, "The report could not be loaded. Run a scan in the terminal to check the error.");
    }
  };
}

export async function serveDashboard({ port = 4173, scan, ...options }) {
  const server = createServer(dashboardHandler(scan, options));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
