// Opt-in browser check. Install Playwright in a temporary CI prefix, outside the package.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const { ARTIFACT_DIR, BRAINDROP_CLI = "src/index.js", PLAYWRIGHT_DIR } = process.env;
assert.ok(PLAYWRIGHT_DIR && ARTIFACT_DIR, "Set PLAYWRIGHT_DIR and ARTIFACT_DIR");
const { chromium } = createRequire(resolve(PLAYWRIGHT_DIR, "package.json"))("playwright");
await mkdir(ARTIFACT_DIR, { recursive: true });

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
    await checkLayout();
    await shot("overview-" + name);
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
    assert.deepEqual(errors, []);
    console.log(name + " dashboard passed at " + width + "x" + height);
  } catch (error) {
    await shot("failure-" + name).catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}

const server = spawn(process.execPath, [resolve(BRAINDROP_CLI), "serve", "--deep", "--port", "0"], {
  stdio: ["ignore", "pipe", "inherit"],
});
const lines = createInterface({ input: server.stdout });
let browser;
try {
  const [url] = await once(lines, "line", { signal: AbortSignal.timeout(15_000) });
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  browser = await chromium.launch();
  await exercise(browser, url, "desktop", 1440, 960);
  await exercise(browser, url, "mobile", 390, 844);
} finally {
  lines.close();
  server.kill();
  await browser?.close();
}
