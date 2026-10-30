import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const args = parseArgs(process.argv.slice(2), { port: 1630, out: "/tmp/talos-storage" });
await mkdir(args.out, { recursive: true });
const server = await ensureServer(args.port);
const browser = await launchChrome();
const errors: string[] = [];
const external: string[] = [];
const results: object[] = [];

async function audit(page: Page, name: string): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(overflow, false, `${name}: horizontal overflow`);
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[]; failureSummary?: string }[] }[] }> } }).axe;
    const result = await axe.run();
    return result.violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
  assert.deepEqual(violations, [], `${name}: accessibility failures`);
  await page.screenshot({ path: join(args.out, `${name}.png`), fullPage: true });
}

try {
  for (const theme of ["light", "dark"] as const) {
    for (const size of [{ width: 900, height: 600 }, { width: 1100, height: 760 }, { width: 1512, height: 900 }]) {
      const page = await browser.newPage({ viewport: size });
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => {
        const url = new URL(request.url());
        if (/^https?:$/.test(url.protocol) && url.origin !== new URL(server.baseUrl).origin) external.push(url.href);
      });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=0&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready`);
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await nav.getByRole("button", { name: "Storage", exact: true }).waitFor();
      await setDemoTheme(page, theme);
      assert.equal(await page.locator(".storage-workspace").count(), 0, "storage waits for first visit");
      await nav.getByRole("button", { name: "Storage", exact: true }).click();
      await page.getByRole("heading", { name: "Room for what’s next." }).waitFor();
      await page.getByText("Preview · sample data", { exact: true }).waitFor();
      const label = `${theme}-${size.width}x${size.height}`;
      await audit(page, `${label}-overview`);

      await page.getByRole("button", { name: "Select recommended", exact: true }).click();
      const selected = await page.locator(".selection-summary strong").innerText();
      await page.getByRole("button", { name: "Review cleanup", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Review your cleanup" });
      assert.equal(await dialog.getByRole("button", { name: "Move to Trash", exact: true }).isDisabled(), true);
      await audit(page, `${label}-review`);
      await dialog.getByRole("button", { name: "Keep files", exact: true }).click();

      await nav.getByRole("button", { name: "Security", exact: true }).click();
      await nav.getByRole("button", { name: "Storage", exact: true }).click();
      assert.equal(await page.locator(".selection-summary strong").innerText(), selected, "selection survives route changes");

      const sections = page.getByRole("navigation", { name: "Storage sections" });
      await sections.getByRole("button", { name: /Agent sessions/ }).click();
      assert.equal(await page.getByRole("checkbox", { name: "Select Recent Codex session", exact: true }).isDisabled(), true);
      await page.getByRole("textbox", { name: "Search files" }).fill("nothing-matches-this-search");
      await page.getByRole("heading", { name: "No matching files" }).waitFor();
      await page.getByRole("textbox", { name: "Search files" }).fill("");
      await audit(page, `${label}-agents`);

      await sections.getByRole("button", { name: "System insights", exact: true }).click();
      await page.getByRole("heading", { name: "System diagnostics", exact: true }).waitFor();
      await page.getByRole("heading", { name: /Docker storage/ }).waitFor();
      await audit(page, `${label}-insights`);
      results.push({ theme, ...size, reviewGated: true, protectedItems: true, persistentSelection: true, search: true, systemInsights: true });
      await page.close();
    }
  }
  assert.deepEqual(errors, [], "runtime errors");
  assert.deepEqual(external, [], "unexpected network requests");
  await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2));
  console.log(`Storage QA passed: ${results.length} theme/size combinations, review gating, protected selection, persistent state, system insights and accessibility.`);
} finally {
  await browser.close();
  await server.stop();
}
