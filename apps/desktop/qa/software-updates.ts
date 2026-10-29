import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
async function openSoftware(page: import("playwright-core").Page) {
  await page.locator(".quick-tasks-trigger").click();
  const tasks = page.getByRole("dialog", { name: "What would you like to do?" });
  await tasks.getByRole("button", { name: /Review software checks/ }).click();
  await page.getByRole("button", { name: "Review update", exact: true }).waitFor();
}
async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1585 : 1584, out: webkitRun ? "/tmp/talos-workspace-updates-webkit" : "/tmp/talos-workspace-updates-chrome" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true }) : await launchChrome();
  const results: object[] = []; const errors: string[] = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    page.on("pageerror", (error) => errors.push(error.message));
    for (const scheme of ["light", "dark"] as const) for (const [width, height] of [[900, 600], [1512, 900]] as const) {
      await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=hardened&delay=0&pace=0&advisories=node`);
      await openSoftware(page);
      await page.getByRole("button", { name: "Review update", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Update Node.js", exact: true });
      await dialog.waitFor();
      const automatic = dialog.getByRole("checkbox", { name: "Keep these installations updated for 30 days", exact: true });
      assert.equal(await automatic.isVisible(), false);
      await dialog.getByText("Automatic updates", {exact:true}).click();
      assert.equal(await automatic.isChecked(), false);
      assert.equal(await dialog.getByText("App or project · 22.18.0", { exact: true }).isVisible(), false);
      await dialog.getByRole("heading", {name:"Other copies need help"}).waitFor();
      await automatic.check();
      await dialog.getByText(/Major-version changes need another review/).waitFor();
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe.run();
        return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      });
      assert.deepEqual(violations, []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: join(args.out, `review-${scheme}-${width}.png`) });
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(await page.getByText(/Automatic updates approved for/).count(), 0);
      await page.getByRole("button", { name: "Review update", exact: true }).click();
      await dialog.getByText("Automatic updates", {exact:true}).click();
      assert.equal(await automatic.isChecked(), false);
      await automatic.check();
      await dialog.getByRole("button", { name: "Update Node.js", exact: true }).click();
      await page.getByText("Update verified. Restart apps that use Node.js.", { exact: true }).waitFor();
      await page.getByText(/Automatic updates approved for 1 Homebrew package/).waitFor();
      await page.screenshot({ path: join(args.out, `approved-${scheme}-${width}.png`) });
      await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
      await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).waitFor({ state: "detached" });
      results.push({ scheme, width, height, consentDefaultOff: true, cancel: true, previewApply: true, revoke: true, seriousAxe: violations.length });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=hardened&delay=0&pace=0&advisories=node-manual`);
      await openSoftware(page);
      await page.getByRole("button", {name:"Review update",exact:true}).click();
      await dialog.getByRole("heading", {name:"Get help updating this software"}).waitFor();
      await dialog.getByRole("button", {name:"Copy update instructions",exact:true}).waitFor();
      assert.equal(await dialog.getByRole("button", {name:"Update Node.js",exact:true}).count(),0);
      const technical=dialog.getByText("Technical details (8 copies)",{exact:true});
      assert.equal(await technical.evaluate(node=>(node.parentElement as HTMLDetailsElement).open),false);
      assert.equal(await dialog.getByText("nvm · 20.16.0",{exact:true}).isVisible(),false);
      assert.equal(await dialog.getByText(/Talos cannot update these Node.js copies directly/).isVisible(),true);
      await page.screenshot({path:join(args.out,`manual-guidance-${scheme}-${width}.png`)});
      await technical.click();
      await dialog.getByText("nvm · 20.16.0",{exact:true}).waitFor();
      await dialog.getByRole("button", {name:"Done",exact:true}).click();
      results.push({scheme,width,height,manualCopies:8,clearHandoff:true,technicalDetailsClosed:true});
    }
    assert.deepEqual(errors, []);
    await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(`${results.length} update flows pass. No serious accessibility violations or runtime errors.`);
  } finally { await browser.close(); await server.stop(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
