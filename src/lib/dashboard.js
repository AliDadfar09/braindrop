// Only scan metadata is exposed. Optional inference operates on the last successful scan.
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

function publicReport(report, { explain, sourceBase }) {
  const {
    version, target, signals, stack, gitFacts, coverage, architecture, modelRefs, envInfo,
    deps, lockStats, knowledge, changes, auditCoverage,
  } = report;
  const dependency = ({ name, version, ecosystem, type, resolution, licenseId, level, label, source, variants }) =>
    ({ name, version, ecosystem, type, resolution, licenseId, level, label, source, variants });
  const deep = lockStats?.deep;
  const data = {
    canExplain: Boolean(explain), sourceBase: sourceBase?.() ?? null,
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

export function dashboardHandler(scan, options = {}) {
  let pending, latest, busy = false;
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
    if (options.explain && req.method === "POST" && /^\/api\/explain(?:\?|$)/.test(req.url)) {
      if (origin !== "http://" + host || req.headers["x-braindrop"] !== "explain") return send(403, "Forbidden");
      if (busy) return send(429, "An explanation is already running.");
      if (!latest) return send(409, "Load a report first.");
      const params = new URL(req.url, "http://" + host).searchParams;
      const file = params.has("file") ? params.get("file") : undefined;
      if (params.size !== (file === undefined ? 0 : 1) ||
          (file !== undefined && !latest.architecture.nodes.some(node => node.path === file)))
        return send(400, "Choose an existing module.");
      busy = true;
      try {
        const { ok, provider, model, text, error, hint } = await options.explain(latest, file);
        return send(ok ? 200 : 502, JSON.stringify({ ok, provider, model, text, error, hint }), "application/json");
      } catch {
        return send(500, "Explanation failed.");
      } finally {
        busy = false;
      }
    }
    if (!["GET", "HEAD"].includes(req.method)) return send(405, "Read-only dashboard");
    if (req.url === "/favicon.ico") return send(204, "");
    try {
      if (req.url === "/api/report") {
        pending ??= Promise.resolve().then(scan).then(report => {
          const json = publicReport(report, options);
          if (options.explain) latest = report;
          return json;
        }).finally(() => { pending = null; });
        return send(200, await pending, "application/json");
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
