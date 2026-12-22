// Opt-in browser check. Install Playwright in a temporary CI prefix, outside the package.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const { ARTIFACT_DIR, BRAINDROP_CLI = "src/index.js", PLAYWRIGHT_DIR } = process.env;
assert.ok(PLAYWRIGHT_DIR && ARTIFACT_DIR, "Set PLAYWRIGHT_DIR and ARTIFACT_DIR");
const { chromium } = createRequire(resolve(PLAYWRIGHT_DIR, "package.json"))("playwright");
await mkdir(ARTIFACT_DIR, { recursive: true });

const work = await mkdtemp(resolve(tmpdir(), "bd-dashboard-"));
const fixture = resolve(work, "switch-project");
const marker = "excluded-env-value-for-dashboard-test";

async function createFixture() {
  await mkdir(fixture);
  // Exercise the Add folder button without creating a GUI dialog on the CI runner.
  // Only the spawned test process sees this test double for the desktop picker.
  if (process.platform === "linux") {
    await writeFile(resolve(work, "zenity"), '#!/bin/sh\nprintf "%s\\n" "$PICKED_FOLDER"\n', { mode: 0o700 });
  }
  await writeFile(resolve(fixture, "package.json"), JSON.stringify({ name: "switch-project", main: "start.js" }));
  await writeFile(resolve(fixture, "start.js"), 'import { add } from "./math.js";\nadd(1, 2);\n');
  await writeFile(resolve(fixture, "math.js"), "export const add = (a, b) => a + b;\nexport const unusedValue = 42;\n");
  await writeFile(resolve(fixture, "detached.js"), "export const detached = 1;\n");
  await writeFile(resolve(fixture, ".env"), "DEMO_SECRET=" + marker + "\n");
}

async function checkScore(page) {
  const score = page.locator(".score");
  await score.locator("summary").click();
  const deductions = await score.locator(".deduction .badge").allTextContents();
  assert.ok(deductions.length > 0);
  const formulas = await score.locator(".deduction small").allTextContents();
  assert.equal(formulas.length, deductions.length);
  assert.ok(formulas.every(detail => detail.includes("×")));
  const total = deductions.reduce((sum, text) => {
    assert.match(text, /^(?:−\d+|0)$/);
    return sum + Number(text.replace("−", ""));
  }, 0);
  assert.equal(await score.locator(".score-value").textContent(), 100 - total + "/100");
}

async function checkFilter(page, heading, term) {
  const sheet = page.locator(".sheet").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
  const input = sheet.getByRole("searchbox");
  await input.fill("no-such-module-in-this-test");
  assert.equal(await sheet.locator("tbody tr").count(), 0);
  await input.fill(term);
  const results = await sheet.locator("tbody tr").allTextContents();
  assert.ok(results.length && results.every(text => text.includes(term)), heading + " filter failed");
  await input.fill("");
}

async function exercise(browser, url, name, width, height) {
  const mobile = name === "mobile";
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text() + " " + message.location().url);
  });
  const shot = label => page.screenshot({ path: resolve(ARTIFACT_DIR, label + ".png"), fullPage: true });
  async function checkPending(path, action) {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route(url + path, async route => {
      await pending;
      await route.continue();
    }, { times: 1 });
    try {
      await Promise.all([page.waitForRequest(url + path), action()]);
      assert.ok(await page.locator("#download").isHidden(), "Export still points to the previous repository");
      for (const id of ["reload", "repository", "choose"]) assert.ok(await page.locator("#" + id).isDisabled(), id);
    } finally {
      release();
    }
  }
  async function checkLayout() {
    // Tables and the mobile tab strip scroll internally. The whole page should fit.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, name + " page overflows by " + overflow + "px");
    assert.equal(await page.locator("#error").isVisible(), false);
  }
  try {
    assert.ok((await page.goto(url)).ok());
    await page.getByRole("heading", { name: "Repository health" }).waitFor();
    assert.equal(await page.locator(".health-item").count(), 4);
    assert.ok(await page.locator(".explanation .reading").count() > 0);
    assert.equal(await page.locator(".explain").count(), 0);
    const repository = page.getByRole("combobox", { name: "Switch repository" });
    assert.equal(await repository.locator("option").count(), 2);
    assert.ok(await page.getByRole("button", { name: "Add folder" }).isVisible());
    const original = await page.locator("#name").textContent();
    await checkLayout();
    await shot("overview-" + name);
    await checkScore(page);
    await checkLayout();
    await page.locator(".score").getByRole("button", { name: /complexity/i }).click();
    await page.getByRole("heading", { name: "Size and complexity" }).waitFor();
    await checkFilter(page, "Size and complexity", "src/index.js");
    await checkFilter(page, "Measured files", "src/lib/project.js");
    await checkLayout();
    await page.locator("#nav").getByRole("button", { name: "Overview" }).click();
    await page.getByRole("button", { name: "Explore graph" }).click();
    const graph = page.locator(".repo-viewport");
    await graph.waitFor();
    assert.ok(await graph.locator(".repo-node").count() > 10);
    assert.ok(await graph.locator(".repo-edge").count() > 10);
    await checkLayout();
    await shot("graph-" + name);
    const start = await graph.getAttribute("viewBox");
    await page.getByRole("button", { name: "Zoom in" }).click();
    assert.notEqual(await graph.getAttribute("viewBox"), start);
    await page.getByRole("button", { name: "Fit graph" }).click();
    assert.equal(await graph.getAttribute("viewBox"), start);
    await page.getByRole("searchbox", { name: "Find a module" }).fill("src/lib/project.js");
    assert.equal(await page.locator(".repo-current").textContent(), "src/lib/project.js");
    await page.getByRole("button", { name: "Inspect module", exact: true }).click();
    await page.locator(".map .focus").waitFor();
    assert.equal(await page.locator(".panel h2").textContent(), "src/lib/project.js");
    if (process.env.GITHUB_ACTIONS) {
      const source = page.locator(".locations a.source").first();
      assert.match(await source.getAttribute("href"), /^https:\/\/github\.com\/[^/]+\/[^/]+\/blob\/[a-f0-9]{40}\/.*#L\d+$/);
    }
    await checkLayout();
    const side = await page.locator("aside").boundingBox();
    const panel = await page.locator(".panel").boundingBox();
    assert.ok(side.width > 0 && panel.width > 0);
    assert.ok(mobile ? side.y + side.height <= panel.y + 1 : side.x + side.width <= panel.x + 1,
      name + " module list and panel overlap or use the wrong layout");
    await shot("dashboard-" + name);

    const search = page.getByRole("searchbox", { name: "Search modules" });
    await search.fill("src/lib/project.js");
    const scope = page.getByRole("combobox", { name: "Module type" });
    await scope.selectOption("Tests");
    assert.equal(await page.locator("aside .file").count(), 0);
    await scope.selectOption("Source");
    await page.locator("aside .file").click();
    assert.equal(await page.locator(".panel h2").textContent(), "src/lib/project.js");
    const neighbor = page.locator(".map .right button.file").first();
    const target = await neighbor.getAttribute("title");
    await neighbor.click();
    assert.ok(target && target !== "src/lib/project.js");
    assert.equal(await page.locator(".panel h2").textContent(), target);
    await checkLayout();

    const views = {
      "Code review": "Potentially unused code",
      Licenses: "Dependency licenses", "AI references": "AI references", Environment: "Environment variables",
      Knowledge: "Project knowledge", Changes: "Changes since the last write", Architecture: "Architecture evidence",
    };
    for (const [tab, heading] of Object.entries(views)) {
      const button = page.locator("#nav").getByRole("button", { name: tab, exact: true });
      await button.click();
      assert.equal(await button.getAttribute("aria-current"), "true");
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      await checkLayout();
      if (tab === "Environment") {
        await page.getByRole("searchbox", { name: "Filter environment variables" }).fill("BRAINDROP_LLM_MODEL");
        const rows = await page.locator("tbody tr").allTextContents();
        assert.ok(rows.length && rows.every(text => text.includes("BRAINDROP_LLM_MODEL")));
      }
    }
    const report = page.waitForResponse(url + "/api/report");
    await page.getByRole("button", { name: "Rescan" }).click();
    assert.ok((await report).ok());
    await page.locator("#reload:enabled").waitFor();
    await checkLayout();

    if (process.platform === "linux") {
      await checkPending("/api/folder", () => page.getByRole("button", { name: "Add folder" }).click());
    } else {
      await repository.selectOption("1");
    }
    await page.getByRole("heading", { name: "switch-project", exact: true }).waitFor();
    assert.equal(await page.locator("#nav [aria-current=true]").textContent(), "Overview");
    assert.match(await page.locator(".explanation").textContent(), /start\.js/);
    await checkScore(page);
    await page.locator("#nav").getByRole("button", { name: "Code review" }).click();
    await checkFilter(page, "Potentially unused code", "detached.js");
    await checkFilter(page, "Potentially unused code", "unusedValue");
    await checkLayout();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /Export HTML/ }).click(),
    ]);
    const path = resolve(work, name + ".html");
    await download.saveAs(path);
    const html = await readFile(path, "utf8");
    assert.ok(html.includes("switch-project") && !html.includes(marker) && !html.includes(fixture));
    assert.ok(!html.includes("src/lib/project.js"), "Snapshot included the first repository");
    await repository.selectOption("0");
    await page.getByRole("heading", { name: original, exact: true }).waitFor();
    assert.equal(await page.locator("#nav [aria-current=true]").textContent(), "Overview");
    await checkLayout();

    await checkPending("/api/report?repo=1", () => repository.selectOption("1"));
    await page.getByRole("heading", { name: "switch-project", exact: true }).waitFor();
    assert.equal(await repository.locator("option").count(), 2);
    assert.equal(await page.locator("#download").getAttribute("href"), "/api/export?repo=1");
    const requests = [];
    page.on("request", req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path).href);
    await page.getByRole("heading", { name: "switch-project", exact: true }).waitFor();
    assert.equal(await page.locator("#status").textContent(), "Offline snapshot");
    assert.equal(await page.locator("#reload, #projects").filter({ visible: true }).count(), 0);
    await page.getByRole("button", { name: "Explore graph" }).click();
    assert.equal(await page.locator(".repo-node").count(), 3);
    await page.getByRole("button", { name: "Inspect module", exact: true }).click();
    assert.equal(await page.locator(".panel h2").textContent(), "start.js");
    await checkLayout();
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log(name + " dashboard passed at " + width + "x" + height);
  } catch (error) {
    await shot("failure-" + name).catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}

let browser, server, lines;
try {
  await createFixture();
  server = spawn(process.execPath, [resolve(BRAINDROP_CLI), "serve", ".", fixture, "--deep", "--port", "0"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: process.platform === "linux" ? { ...process.env, PATH: work + ":" + process.env.PATH, PICKED_FOLDER: fixture } : process.env,
  });
  lines = createInterface({ input: server.stdout });
  const [url] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) });
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  browser = await chromium.launch();
  await exercise(browser, url, "desktop", 1440, 960);
  await exercise(browser, url, "mobile", 390, 844);
} finally {
  lines?.close();
  server?.kill();
  await browser?.close();
  await rm(work, { recursive: true, force: true });
}
