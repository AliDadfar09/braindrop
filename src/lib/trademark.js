// braindrop · name clearance across registries & domains (+ USPTO pointer). Zero deps.
const UA = { "user-agent": "braindrop (name check)" };
const TLDs = ["com", "io", "dev"];

export function usptoSearchUrl(name) {
  return `https://trademarks.justia.com/search?q=${encodeURIComponent(name)}`;
}

async function timed(url, opts = {}) {
  try {
    const r = await fetch(url, {
      ...opts,
      headers: { ...(opts.headers || {}), ...UA },
      signal: AbortSignal.timeout(15000),
    });
    return r;
  } catch {
    return null;
  }
}

export async function checkNpm(name) {
  const enc = (n) => (n.startsWith("@") ? "@" + encodeURIComponent(n.slice(1)) : encodeURIComponent(n));
  const r = await timed(`https://registry.npmjs.org/${enc(name)}`);
  if (!r || (!r.ok && r.status !== 404)) return { surface: "npm", status: "error" };
  if (r.status !== 404) return { surface: "npm", status: "taken", httpStatus: r.status };
  // npm reserves names case-insensitively at publish time, but URL routing can differ —
  // a differently-cased existing package still blocks you. Retry lowercased.
  const lower = name.toLowerCase();
  if (lower !== name) {
    const r2 = await timed(`https://registry.npmjs.org/${enc(lower)}`);
    if (!r2 || (!r2.ok && r2.status !== 404)) return { surface: "npm", status: "error" };
    if (r2.status !== 404)
      return { surface: "npm", status: "taken", httpStatus: r2.status, caseInsensitiveMatch: true };
  }
  return { surface: "npm", status: "free" };
}

export async function checkGithubOrg(name) {
  const r = await timed(`https://api.github.com/orgs/${encodeURIComponent(name)}`, {
    headers: { accept: "application/vnd.github+json" },
  });
  if (!r || (!r.ok && r.status !== 404)) return { surface: "github-org", status: "error" };
  return r.status === 404
    ? { surface: "github-org", status: "free" }
    : { surface: "github-org", status: "taken", httpStatus: r.status };
}

export async function checkDomains(name) {
  const out = [];
  for (const tld of TLDs) {
    const r = await timed(`https://rdap.org/domain/${encodeURIComponent(name)}.${tld}`);
    if (!r || (!r.ok && r.status !== 404)) {
      out.push({ surface: `domain:${tld}`, status: "error" });
      continue;
    }
    if (r.status === 404) {
      out.push({ surface: `domain:${tld}`, status: "free" });
      continue;
    }
    let registered = null;
    try {
      const d = await r.json();
      const ev = (d.events || []).find((e) => e.eventAction === "registration");
      if (ev?.eventDate) registered = ev.eventDate.slice(0, 10);
    } catch {}
    out.push({ surface: `domain:${tld}`, status: "taken", registered });
  }
  return out;
}

export async function checkName(name) {
  const [npm, githubOrg, domains] = await Promise.all([checkNpm(name), checkGithubOrg(name), checkDomains(name)]);
  return assessName({ npm, githubOrg, domains }, name);
}

// Pure verdict logic — testable without network. npm availability gates the overall verdict;
// a taken org or domain is an issue to know about, not a blocker.
export function assessName({ npm, githubOrg, domains = [] }, name) {
  const lines = [];
  const issues = [];
  const mark = (r) => (r.status === "free" ? "free ✓" : r.status === "taken" ? "taken ⚠" : "check failed ❓");
  const ciNote = npm.caseInsensitiveMatch
    ? " (case-insensitive match — npm blocks the same name in any casing)"
    : "";
  lines.push(`**npm**: \`${name}\` — ${mark(npm)}${ciNote}`);
  if (npm.status === "error") issues.push("npm status unknown");
  if (githubOrg.status === "error") issues.push("GitHub organization status unknown");
  if (npm.status === "taken")
    issues.push(
      `npm name "${name}" is taken${npm.caseInsensitiveMatch ? " under a different casing" : ""} — scope it (@you/${name}) or rename`,
    );
  lines.push(`**GitHub org**: \`${name}\` — ${mark(githubOrg)}`);
  if (githubOrg.status === "taken") issues.push("GitHub organization already exists. Verify ownership.");
  for (const d of domains) {
    const tld = d.surface.split(":")[1];
    lines.push(`**${name}.${tld}**: ${mark(d)}${d.registered ? ` (since ${d.registered})` : ""}`);
  }
  lines.push(`**USPTO** (manual): [Justia search](${usptoSearchUrl(name)}) — scan classes 9/35/42 for live marks`);
  const overall = npm.status === "free" && githubOrg.status !== "error";
  return { name, checkedAt: new Date().toISOString(), overall, issues, lines };
}
