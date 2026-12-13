// braindrop · name clearance across registries & domains (+ USPTO pointer). Zero deps.
const UA = { "user-agent": "braindrop/0.4 (name-clearance)" };
const TLDs = ["com", "io", "dev"];

export function usptoSearchUrl(name) {
  return `https://trademarks.justia.com/search?q=${encodeURIComponent(name)}`;
}

async function timed(url, opts = {}) {
  try {
    const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), ...UA }, signal: AbortSignal.timeout(15000) });
    return r;
  } catch { return null; }
}

export async function checkNpm(name) {
  const enc = name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
  const r = await timed(`https://registry.npmjs.org/${enc}`);
  if (!r) return { surface: "npm", status: "error" };
  return r.status === 404 ? { surface: "npm", status: "free" } : { surface: "npm", status: "taken", httpStatus: r.status };
}

export async function checkGithubOrg(name) {
  const r = await timed(`https://api.github.com/orgs/${encodeURIComponent(name)}`, { headers: { accept: "application/vnd.github+json" } });
  if (!r) return { surface: "github-org", status: "error" };
  return r.status === 404 ? { surface: "github-org", status: "free" } : { surface: "github-org", status: "taken", httpStatus: r.status };
}

export async function checkDomains(name) {
  const out = [];
  for (const tld of TLDs) {
    const r = await timed(`https://rdap.org/domain/${name}.${tld}`);
    if (!r) { out.push({ surface: `domain:${tld}`, status: "error" }); continue; }
    if (r.status === 404) { out.push({ surface: `domain:${tld}`, status: "free" }); continue; }
    let registered = null;
    try { const d = await r.json(); const ev = (d.events || []).find((e) => e.eventAction === "registration"); if (ev?.eventDate) registered = ev.eventDate.slice(0, 10); } catch {}
    out.push({ surface: `domain:${tld}`, status: "taken", registered });
  }
  return out;
}

export async function checkName(name) {
  const [npm, githubOrg] = await Promise.all([checkNpm(name), checkGithubOrg(name)]);
  const domains = await checkDomains(name);
  return assessName({ npm, githubOrg, domains }, name);
}

// Pure verdict logic — testable without network. npm availability gates the overall verdict;
// a taken org or domain is an issue to know about, not a blocker.
export function assessName({ npm, githubOrg, domains = [] }, name) {
  const lines = []; const issues = [];
  const mark = (r) => r.status === "free" ? "free ✓" : r.status === "taken" ? "taken ⚠" : "check failed ❓";
  lines.push(`**npm**: \`${name}\` — ${mark(npm)}`);
  if (npm.status !== "free") issues.push(`npm name "${name}" is taken${npm.status === "error" ? " (status unknown)" : ""} — scope it (@you/${name}) or rename`);
  lines.push(`**GitHub org**: \`${name}\` — ${mark(githubOrg)}`);
  if (githubOrg.status === "taken") issues.push("GitHub org taken — fine for a personal repo, but claim an org when you grow");
  for (const d of domains) {
    const tld = d.surface.split(":")[1];
    lines.push(`**${name}.${tld}**: ${mark(d)}${d.registered ? ` (since ${d.registered})` : ""}`);
  }
  lines.push(`**USPTO** (manual): [Justia search](${usptoSearchUrl(name)}) — scan classes 9/35/42 for live marks`);
  const overall = npm.status === "free" && githubOrg.status !== "error";
  return { name, checkedAt: new Date().toISOString(), overall, issues, lines };
}
