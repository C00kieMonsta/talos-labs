import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1533, out: "/tmp/talos-updates-browser" });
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
      await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Software", exact: true }).click();
      await page.getByRole("button", { name: "Review update", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Update Node.js", exact: true });
      await dialog.waitFor();
      const automatic = dialog.getByRole("checkbox", { name: "Keep these installations updated for 30 days", exact: true });
      assert.equal(await automatic.isChecked(), false);
      await dialog.getByText("1 installation needs a different action", { exact: true }).click();
      await dialog.getByText("App or project · 22.18.0", { exact: true }).waitFor();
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
      assert.equal(await automatic.isChecked(), false);
      await automatic.check();
      await dialog.getByRole("button", { name: "Update with Homebrew", exact: true }).click();
      await page.getByText("Update verified. Restart apps that use Node.js.", { exact: true }).waitFor();
      await page.getByText(/Automatic updates approved for 1 Homebrew package/).waitFor();
      await page.screenshot({ path: join(args.out, `approved-${scheme}-${width}.png`) });
      await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
      await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).waitFor({ state: "detached" });
      results.push({ scheme, width, height, consentDefaultOff: true, cancel: true, previewApply: true, revoke: true, seriousAxe: violations.length });
    }
    assert.deepEqual(errors, []);
    await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(`${results.length} update flows pass. No serious accessibility violations or runtime errors.`);
  } finally { await browser.close(); await server.stop(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
