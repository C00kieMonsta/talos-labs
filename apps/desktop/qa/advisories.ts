import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1522, out: "/tmp/talos-advisory-browser" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true }) : await launchChrome();
  const results: object[] = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const scheme of ["light", "dark"] as const) for (const width of [900, 1512]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 850 });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=hardened&delay=0&pace=0&advisories=affected&provider=chatgpt&ai=available`);
      await page.getByRole("button", { name: "Review software", exact: true }).click();
      const section = page.locator("#software-security");
      await section.getByRole("heading", { name: "Software security" }).waitFor();
      await section.getByText("Review LiteLLM before using it", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Move file aside", exact: true }).count(), 0);
      await section.getByRole("button", { name: "Refresh alerts", exact: true }).click();
      await section.getByText(/Technical details: coverage and checked software/).click();
      await section.getByText(/Advisories downloaded/).waitFor();
      assert.equal(await section.getByText(/Upstream advisories have not been downloaded/).count(), 0);
      await section.getByText("Technical details and sources", { exact: true }).click();
      await section.getByRole("button", { name: "Read source advisory", exact: true }).click();
      await page.screenshot({ path: join(args.out, `software-${scheme}-${width}.png`), fullPage: true });
      await page.getByRole("button", { name: "Back to review", exact: true }).click();
      await page.getByRole("tab", { name: "Watch", exact: true }).click();
      const watch = page.locator("#threat-watch");
      const toggle = watch.getByRole("switch", { name: "Internet threat watch", exact: true });
      await toggle.waitFor();
      if (await toggle.getAttribute("aria-checked") !== "true") await toggle.click();
      await watch.getByText("Research settings", { exact: true }).click();
      await watch.getByText("Follow a product or cloud service (optional)", { exact: true }).click();
      await watch.getByLabel("Public products or services, one per line (up to 20)").fill("CloudDatabase\nNewPackage");
      await watch.getByRole("button", { name: "Save research settings", exact: true }).click();
      await watch.getByRole("button", { name: "Save research settings", exact: true }).waitFor({ state: "detached" });
      await watch.getByRole("button", { name: "Research now", exact: true }).click();
      await watch.getByRole("button", { name: "Review research results", exact: true }).waitFor();
      await page.screenshot({ path: join(args.out, `threat-settings-${scheme}-${width}.png`) });
      await watch.getByRole("button", { name: "Review research results", exact: true }).click();
      const research = page.locator(".research-results");
      await research.getByText("Research details (1 report)", { exact: true }).click();
      await research.getByText("ExamplePackage maintainer reports a malicious release", { exact: true }).waitFor();
      await research.getByText("ExamplePackage maintainer reports a malicious release", { exact: true }).click();
      await research.getByText(/Version and exposure need verification/).waitFor();
      await research.getByRole("button", { name: "Read source 1", exact: true }).click();
      await research.getByText("ExamplePackage maintainer reports a malicious release", { exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(args.out, `threat-incident-${scheme}-${width}.png`) });
      await page.getByRole("tab", { name: "Watch", exact: true }).click();
      if (await toggle.getAttribute("aria-checked") === "true") await toggle.click();
      await watch.getByText("Off", { exact: true }).waitFor();
      await watch.scrollIntoViewIfNeeded();
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe.run();
        return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      });
      assert.deepEqual(violations, []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: join(args.out, `threat-watch-${scheme}-${width}.png`), fullPage: true });
      results.push({ scheme, width, staleRefresh: true, threatResearch: true, nameMatchOnly: true, evidence: true, seriousAxe: violations.length });
    }
    await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=hardened&delay=0&pace=0&advisories=partial`);
    await page.getByRole("button", { name: "Review software", exact: true }).click();
    await page.getByText("Some software could not be checked. Review the coverage below.", { exact: true }).waitFor();
    await page.getByText("Some matches are from an earlier check. Recheck to confirm them.", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(`${results.length} software advisory flows pass. Partial recheck stays visible. No browser runtime errors.`);
  } finally { await browser.close(); await server.stop(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
