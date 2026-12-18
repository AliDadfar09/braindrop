// braindrop · stack fingerprinting. Pure: deps+dirs → honest "Stack (detected)" line parts. Zero deps.
export function fingerprintStack({ depNames = [], topLevelNames = [] } = {}) {
  const deps = new Set(depNames.map((d) => String(d).toLowerCase()));
  const dirs = new Set(topLevelNames);
  const parts = [];

  if (deps.has("next")) parts.push(`Next.js${dirs.has("app/") ? " (App Router)" : ""}`);
  else if (deps.has("nuxt")) parts.push("Nuxt");
  else if (deps.has("react") || deps.has("vue") || deps.has("svelte")) {
    for (const [d, label] of [["react", "React"], ["vue", "Vue"], ["svelte", "Svelte"]]) if (deps.has(d)) parts.push(label);
  }

  let server = null;
  for (const [d, label] of [["express", "Express"], ["fastify", "Fastify"], ["hono", "Hono"], ["koa", "Koa"]]) { if (deps.has(d)) { server = label; break; } }
  if (server) parts.push(server);

  const dataLabels = [];
  for (const [d, label] of [["better-sqlite3", "SQLite"], ["sqlite3", "SQLite"], ["pg", "PostgreSQL"], ["mysql2", "MySQL"], ["mongoose", "MongoDB"]]) if (deps.has(d)) dataLabels.push(label);
  const orms = [];
  for (const [d, label] of [["prisma", "Prisma"], ["drizzle-orm", "Drizzle ORM"], ["@aws-sdk/client-dynamodb", "DynamoDB (AWS SDK)"]]) if (deps.has(d)) orms.push(label);
  const data = [...new Set([...dataLabels, ...orms])];
  if (data.length) parts.push(`data: ${data.join(" + ")}`);

  // python side
  for (const [d, label] of [["fastapi", "FastAPI"], ["django", "Django"], ["flask", "Flask"]]) { if (deps.has(d)) { parts.push(label); break; } }

  return parts.slice(0, 4).join(" · ") || null;
}
