// Only static dashboard assets and a read-only projection of the current scan are served.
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
  ["/dashboard.js", ["dashboard.js", "text/javascript"]],
]);

function publicReport(report) {
  const {
    version, target, signals, stack, gitFacts, coverage, architecture, modelRefs, envInfo,
    deps, lockStats, knowledge, changes, auditCoverage,
  } = report;
  const dependency = ({ name, version, ecosystem, type, resolution, licenseId, level, label, source }) =>
    ({ name, version, ecosystem, type, resolution, licenseId, level, label, source });
  const data = {
    version, target: { name: target.name },
    signals: { commits: signals.commits, branch: signals.branch, languages: signals.languages, description: signals.description },
    stack, gitFacts, coverage, architecture, changes, auditCoverage, modelRefs,
    envInfo: { used: envInfo.used.map(e => e.name ?? e), missing: envInfo.missing, references: envInfo.references },
    deps: deps.map(dependency), locked: lockStats?.deep?.rows?.map(dependency) ?? [],
    knowledge: knowledge.map(({ kind, date, content }) => ({ kind, date, content: redactSecrets(content) })),
  };
  // Never include the scan root, full registry responses, scripts or environment values.
  return JSON.stringify(data, (key, value) => {
    if (typeof value !== "string") return value;
    if (["path", "source", "from", "to", "file"].includes(key) && /^(?:\/|[a-z]:[/\\])/i.test(value)) return undefined;
    return target.path && target.path.length > 1 ? value.replaceAll(target.path, ".") : value;
  });
}

export function dashboardHandler(scan) {
  let pending;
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
    if (!["GET", "HEAD"].includes(req.method)) return send(405, "Read-only dashboard");
    if (req.url === "/favicon.ico") return send(204, "");
    try {
      if (req.url === "/api/report") {
        pending ??= Promise.resolve().then(scan).then(publicReport).finally(() => { pending = null; });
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

export async function serveDashboard({ port = 4173, scan }) {
  const server = createServer(dashboardHandler(scan));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
