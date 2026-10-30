import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const args = parseArgs(process.argv.slice(2), { port: 1640, out: "/tmp/talos-password-review" });
await mkdir(args.out, { recursive: true });
const server = await ensureServer(args.port);
const browser = await launchChrome();
const errors: string[] = [];
const external: string[] = [];
const results: object[] = [];

async function audit(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => {
    const host = document.querySelector("main.screen-host");
    return host !== null && getComputedStyle(host).opacity === "1";
  });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: page overflow`);
  assert.equal(await page.locator(".password-review").evaluate(element => element.scrollWidth > element.clientWidth), false, `${name}: review overflow`);
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[]; failureSummary?: string }[] }[] }> } }).axe;
    const result = await axe.run();
    return result.violations.filter(item => item.impact === "serious" || item.impact === "critical");
  });
  assert.deepEqual(violations, [], `${name}: accessibility`);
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
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=0&fixture=hardened&delay=0&pace=0&provider=apple&ai=model_not_ready`);
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await nav.getByRole("button", { name: "Passwords", exact: true }).waitFor();
      await setDemoTheme(page, theme);
      await nav.getByRole("button", { name: "Passwords", exact: true }).click();
      await page.getByRole("heading", { name: "Password review", exact: true }).waitFor();
      const label = `${theme}-${size.width}x${size.height}`;
      await audit(page, `${label}-empty`);

      const sources = page.locator(".password-source");
      await sources.filter({ has: page.getByRole("heading", { name: "Apple Passwords", exact: true }) }).getByRole("button", { name: "View example", exact: true }).click();
      await sources.filter({ has: page.getByRole("heading", { name: "Chrome", exact: true }) }).getByRole("button", { name: "View example", exact: true }).click();
      const rows = page.locator(".password-account-row");
      assert.equal(await rows.count(), 3);
      const conflict = rows.filter({ has: page.getByRole("heading", { name: "Example account", exact: true }) });
      await conflict.getByText("Needs selection", { exact: true }).waitFor();
      assert.equal(await page.getByRole("checkbox", { name: /I understand the export/ }).isDisabled(), true);
      await audit(page, `${label}-conflict`);

      await conflict.getByRole("radio", { name: /Chrome/ }).check();
      await conflict.getByText("Included in merged export", { exact: true }).waitFor();
      assert.equal(await page.getByRole("checkbox", { name: /I understand the export/ }).isEnabled(), true);
      await page.getByRole("checkbox", { name: /I understand the export/ }).check();
      assert.equal(await page.getByRole("button", { name: /Save merged export for/ }).isDisabled(), true, "preview cannot save credentials");

      await nav.getByRole("button", { name: "Security", exact: true }).click();
      await nav.getByRole("button", { name: "Passwords", exact: true }).click();
      await rows.filter({ has: page.getByRole("heading", { name: "Example account", exact: true }) }).getByText("Included in merged export", { exact: true }).waitFor();
      await page.getByRole("searchbox", { name: "Search accounts" }).fill("does-not-match");
      await page.getByText("No accounts match these filters.", { exact: true }).waitFor();
      await page.getByRole("searchbox", { name: "Search accounts" }).fill("");
      await audit(page, `${label}-resolved`);

      await page.getByRole("button", { name: "Clear review", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Clear review", exact: true }).click();
      await page.getByText("No export imported", { exact: true }).first().waitFor();
      assert.equal(await rows.count(), 0);
      results.push({ theme, ...size, conflictGated: true, selectionRetained: true, previewCannotExport: true, clear: true });
      await page.close();
    }
  }
  assert.deepEqual(errors, [], "runtime errors");
  assert.deepEqual(external, [], "unexpected network requests");
  await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2));
  console.log(`Password review QA passed: ${results.length} theme/size combinations, conflict review, navigation, export gating, clear and accessibility.`);
} finally {
  await browser.close();
  await server.stop();
}
