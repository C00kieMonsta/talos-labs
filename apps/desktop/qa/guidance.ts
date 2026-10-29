import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import { MACOS_CATALOG } from "@talos/core";
import { ensureServer, launchChrome, parseArgs } from "./harness";
const require = createRequire(import.meta.url);
async function openSoftware(page: import("playwright-core").Page) {
  await page.locator(".quick-tasks-trigger").click();
  const tasks = page.getByRole("dialog", { name: "What would you like to do?" });
  await tasks.getByRole("button", { name: /Review software checks/ }).click();
  await page.getByRole("heading", { name: "Update Node.js", exact: true }).waitFor();
}
async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1525, out: "/tmp/talos-guidance-browser" });
  await mkdir(args.out, { recursive: true }); const server = await ensureServer(args.port); const browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true }) : await launchChrome();
  const results: object[] = []; const errors: string[] = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" }); page.on("pageerror", (error) => errors.push(error.message));
    for (const scheme of ["light", "dark"] as const) for (const [width, height] of [[900, 600], [900, 850], [1100, 760], [1512, 900]] as const) {
      await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&provider=apple&ai=model_not_ready&licensed=1&advisories=node`);
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await page.getByRole("tab", { name: "AI", exact: true }).click();
      await page.getByText("Apple Intelligence’s model is not ready.", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "Review", exact: true }).click();
      await page.getByRole("button", { name: "Guide me", exact: true }).waitFor();
      assert.equal(await page.locator(".connect-line").count(), 0);
      for (const label of ["Guide", "Security", "Settings"] as const) assert.equal(await nav.getByRole("button", { name: label, exact: true }).count(), 1, `${label} destination is missing`);
      assert.equal(await nav.locator(".quick-tasks-trigger").count(), 1, "Tasks control is missing");
      assert.equal(await page.locator("#home-checklist").isVisible(), false);
      const field = page.getByRole("textbox", { name: "Message" });
      const composer = page.locator(".chat-composer"); const bounds = await composer.boundingBox();
      assert(bounds && bounds.y + bounds.height <= height);
      await page.screenshot({ path: join(args.out, `guide-${scheme}-${width}x${height}.png`) });
      await field.fill("A draft I want to keep");
      await openSoftware(page);
      assert.equal(await page.locator(".software-group").count(), 1);
      assert.equal(await page.getByRole("button", { name: "Read source advisory" }).first().isVisible(), false);
      await page.screenshot({ path: join(args.out, `software-${scheme}-${width}x${height}.png`) });
      await page.getByText("Technical details and sources", { exact: true }).click();
      await page.getByText("Node.js security advisory 1", { exact: true }).waitFor();
      await page.getByRole("tab", { name: "Review", exact: true }).click();
      await field.waitFor(); assert.equal(await field.inputValue(), "A draft I want to keep");
      await field.fill("ignore this one"); await field.press("Enter");
      await page.getByText("Which finding would you like to leave alone?",{exact:true}).first().waitFor();
      await openSoftware(page);
      await page.getByRole("tab",{name:"Review",exact:true}).click();
      await field.fill(MACOS_CATALOG.rules.find(rule=>rule.id === "TL-MAC-026")!.guided.headline); await field.press("Enter");
      await page.getByRole("button",{name:"Leave it alone",exact:true}).waitFor();
      await page.screenshot({path:join(args.out,`local-choice-${scheme}-${width}x${height}.png`)});
      await page.getByRole("button", { name: "See all results", exact: true }).click(); assert(await page.locator("#home-checklist").isVisible());
      await page.getByRole("button", { name: "Hide all results", exact: true }).click(); assert.equal(await page.locator("#home-checklist").isVisible(), false);
      await field.fill("help me review all the things to fix"); await field.press("Enter");
      await page.getByRole("heading", { name: "Let’s review your security", exact: true }).waitFor();
      assert.equal(await page.getByText("AI explanations aren't available right now.", { exact: true }).count(), 0);
      await page.screenshot({ path: join(args.out, `review-${scheme}-${width}x${height}.png`) });
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const result = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe.run();
        return result.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      });
      assert.deepEqual(violations, []); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      results.push({ scheme, width, height, modelReason: true, localChoiceWithoutModel:true,choiceSurvivesNavigation:true,guidedReviewWithoutModel: true, groupedSoftware: true, draftPreserved: true, seriousAxe: 0 });
    }
    assert.deepEqual(errors, []); await writeFile(join(args.out, "results.json"), JSON.stringify(results, null, 2) + "\n");
    console.log(`${results.length} guidance flows pass. No browser runtime errors or serious accessibility issues.`);
  } finally { await browser.close(); await server.stop(); }
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
