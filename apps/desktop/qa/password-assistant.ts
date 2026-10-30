import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ensureServer, launchChrome, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const out = "/tmp/talos-password-assistant-ui";
await mkdir(out, { recursive: true });
const server = await ensureServer(1641); const browser = await launchChrome();
const results: object[] = []; const errors: string[] = []; const external: string[] = [];
try {
  for (const provider of ["chatgpt", "claude_plan"] as const) for (const theme of ["light", "dark"] as const) for (const width of [900, 1512]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { const url = new URL(request.url()); if (/^https?:$/.test(url.protocol) && url.origin !== server.baseUrl) external.push(url.href); });
    await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=hardened&delay=0&pace=0&provider=${provider}&ai=available&passwords=500`);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await nav.getByRole("button", { name: "Passwords", exact: true }).waitFor(); await setDemoTheme(page, theme);
    await nav.getByRole("button", { name: "Passwords", exact: true }).click();
    const sources = page.locator(".password-source");
    const started = performance.now();
    await sources.filter({ has: page.getByRole("heading", { name: "Apple Passwords", exact: true }) }).getByRole("button", { name: "View example" }).click();
    await sources.filter({ has: page.getByRole("heading", { name: "Chrome", exact: true }) }).getByRole("button", { name: "View example" }).click();
    await page.getByRole("button", { name: "Resolve conflicts using Apple Passwords" }).click();
    await page.getByRole("button", { name: "Use Apple Passwords versions where unambiguous" }).click();
    const review = page.getByRole("button", { name: provider === "chatgpt" ? "Review all with ChatGPT" : "Review all with Claude", exact: true });
    assert(await review.isDisabled(), "site-sharing consent required");
    await page.getByRole("checkbox", { name: /Check Pwned Passwords/ }).check();
    await page.getByRole("checkbox", { name: /Share site names/ }).check();
    await review.click();
    await page.getByText(/recommendations · example data/).waitFor({ timeout: 5000 }).catch(async error => {
      await writeFile(join(out, "failed-screen.txt"), await page.locator("body").innerText());
      await page.screenshot({ path: join(out, "failed-screen.png"), fullPage: true });
      throw error;
    });
    await page.locator(".password-plan-caption").getByText(/500 of 500 accounts/).waitFor();
    await page.getByRole("combobox", { name: "Filter accounts" }).selectOption("exposed");
    await page.getByText("30 of 500", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Filter accounts" }).selectOption("all");
    await page.getByRole("button", { name: "Generate replacement", exact: true }).click();
    await page.getByRole("checkbox", { name: /The website accepted my change/ }).check();
    assert(await page.getByRole("button", { name: "Confirm my change" }).isDisabled(), "must identify which replacement was saved");
    await page.getByRole("radio", { name: "The Talos replacement", exact: true }).check();
    await page.getByRole("button", { name: "Confirm my change" }).click();
    await page.getByText(/1 confirmed by you/).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "no horizontal overflow");
    await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null }[] }> } }).axe;
      return (await axe.run()).violations.filter(item => item.impact === "serious" || item.impact === "critical");
    });
    assert.deepEqual(violations, [], "no serious or critical accessibility failures");
    const seconds = Number(((performance.now() - started) / 1000).toFixed(2));
    assert(seconds < 300, "the 500-account rehearsal stays inside five minutes");
    await page.getByRole("heading", { name: "Review everything. Start with what matters.", exact: true }).evaluate(element => element.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: join(out, `${provider}-${theme}-${width}.png`), fullPage: true });
    results.push({ provider, theme, width, syntheticAccounts: 500, bulkChoices: true, model: "demo", exposure: "demo", explicitCompletion: true, seconds });
    await page.close();
  }
  assert.deepEqual(errors, [], "runtime errors"); assert.deepEqual(external, [], "demo sends no external requests");
  await writeFile(join(out, "assistant-results.json"), JSON.stringify(results, null, 2));
  console.log(`Password assistant QA passed ${results.length} provider/theme/size flows with 500 synthetic accounts.`);
} finally { await browser.close(); await server.stop(); }
