import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePackageLock, readLockDeps } from "../src/lib/lockfile.js";
import { fingerprintStack } from "../src/lib/stack.js";

test("parsePackageLock: v3 packages map → unique name@version entries", () => {
  const lock = { lockfileVersion: 3, packages: {
    "": { name: "root", version: "1.0.0" },
    "node_modules/express": { version: "4.21.0" },
    "node_modules/@types/node": { version: "26.0.0", dev: true },
    "node_modules/express/node_modules/debug": { version: "4.3.4", dev: false },
  } };
  const out = parsePackageLock(lock);
  assert.equal(out.length, 3, "root entry skipped"); // "" has no node_modules prefix
  const names = out.map((d) => d.name).sort();
  assert.deepEqual(names, ["@types/node", "debug", "express"]);
  assert.ok(out.find((d) => d.name === "@types/node").dev);
});

test("parsePackageLock: junk lockfile → [] not a crash", () => {
  assert.deepEqual(parsePackageLock({}), []);
  assert.deepEqual(parsePackageLock(null), []);
});

test("readLockDeps: missing dir → null; real repo → array (or null, no throw)", () => {
  assert.equal(readLockDeps("/definitely/not/a/repo"), null);
  const r = readLockDeps(new URL("..", import.meta.url).pathname); // braindrop itself has no lockfile
  assert.ok(r === null || Array.isArray(r));
});

test("fingerprintStack: Next.js App Router + data layer", () => {
  const s = fingerprintStack({ depNames: ["next", "react", "better-sqlite3", "drizzle-orm"], topLevelNames: ["app/", "lib/"] });
  assert.match(s, /Next\.js \(App Router\)/);
  assert.match(s, /data: SQLite \+ Drizzle ORM/);
});

test("fingerprintStack: python side + server framework", () => {
  const s = fingerprintStack({ depNames: ["fastapi"], topLevelNames: [] });
  assert.equal(s, "FastAPI");
});

test("fingerprintStack: nothing recognizable → null; cap at 4 parts", () => {
  assert.equal(fingerprintStack({ depNames: [], topLevelNames: [] }), null);
  const many = fingerprintStack({ depNames: ["next", "express", "pg", "prisma", "mongoose"], topLevelNames: ["app/"] });
  assert.ok(many.split(" · ").length <= 4, `expected ≤4 parts, got ${many}`);
});
