import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import type { Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const BASE = "reset=1&onboarded=1&licensed=1&provider=apple&ai=model_not_ready&fixture=dev-machine&delay=0&pace=0";

async function coverage(page: Page, baseUrl: string): Promise<void> {
  for (const [fixture, line] of [
    ["off", "Off."],
    ["running", "On."],
    ["paused", "Paused."],
    ["gap", "Missed some files."],
  ] as const) {
    await page.goto(`${baseUrl}/?${BASE}&file_monitor=${fixture}`);
    const region = page.getByRole("region", { name: "Downloads monitoring", exact: true });
    await region.getByText(line, { exact: true }).waitFor();
    await region.getByRole("button", { name: "Review settings", exact: true }).click();
    await page.locator("#file-protection").waitFor();
    assert.equal(await page.locator("#file-protection").evaluate(node => node === document.activeElement), true);
  }
}

async function research(page: Page, baseUrl: string): Promise<void> {
  for (const [fixture, expected, timestamp] of [
    ["off", /Off\./, false],
    ["never-run", /On\. No report yet\./, false],
    ["current", /Last research:/, true],
    ["stale", /Needs refresh\. Last report:/, true],
    ["failed", /Latest research failed\. Showing last report:/, true],
    ["failed-empty", /Latest research failed\. No report is available\./, true],
  ] as const) {
    await page.goto(`${baseUrl}/?${BASE}&threat_watch=${fixture}`);
    const region = page.getByRole("region", { name: "Internet threat watch", exact: true });
    await region.getByText(expected).waitFor();
    assert.equal(await region.locator("time").count(), timestamp ? 1 : 0);
    if (timestamp) assert(await region.locator("time").getAttribute("datetime"));
    if (fixture === "off") assert.equal(await region.getByRole("alert").count(), 0);
    await region.getByRole("button").click();
    await page.locator("#threat-watch").waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "threat-watch");
  }
}

async function localRecovery(page: Page, baseUrl: string): Promise<void> {
  for (const provider of ["chatgpt", "claude_plan"]) {
    await page.goto(`${baseUrl}/?${BASE.replace("provider=apple&ai=model_not_ready", `provider=${provider}&ai=provider_unavailable`)}`);
    const connection = page.locator(".ai-connection-status");
    await connection.getByRole("button", { name: "Review local AI", exact: true }).waitFor();
    await connection.getByText("Your check-up and Guide me still work. Review local AI in Settings.", { exact: true }).waitFor();
    await connection.getByRole("button", { name: "Review local AI", exact: true }).click();
    await page.locator("#local-model").waitFor();
    await page.waitForFunction(() => (document.querySelector("#advanced-settings") as HTMLDetailsElement | null)?.open === true && (document.querySelector("#local-model") as HTMLDetailsElement | null)?.open === true);
    const selected = await page.evaluate(() => JSON.parse(localStorage.getItem("talos.settings") ?? "{}").explainer?.provider);
    assert.equal(selected, provider, "reviewing local AI must not change the selected provider");
    assert.equal(await page.getByRole("button", { name: "Download 1.28 GB", exact: true }).count(), 0);
  }
  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "Guide", exact: true }).click();
  await page.getByRole("button", { name: "Review local AI", exact: true }).waitFor();
}

async function responseRecovery(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_scan=response-failure`);
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  await page.getByRole("button", { name: "Move file aside", exact: true }).click();
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await page.getByRole("alert").getByText("A file is already there. I left both files where they were.", { exact: true }).waitFor();
  assert.equal(await page.getByRole("group", { name: "Confirm file move", exact: true }).count(), 1);
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.textContent === "Moved aside. The file is no longer at its original location.");
  assert.equal(await page.getByRole("group", { name: "Confirm file move", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Put it back", exact: true }).click();
  await page.getByRole("button", { name: "Confirm put back", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.textContent === "The file was put back. Its detection record is kept.");

  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.getByRole("alert").getByText(/The running-program check could not be verified/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent === "Check running programs");
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("1 of 1 matched programs no longer running") === true);
}

async function protectionStatus(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_monitor=gap&file_scan=detected&threat_watch=stale&advisories=partial`);
  await page.getByRole("complementary", { name: "Security overview" }).getByText(/^\d+ settings to review$/).waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
  await page.getByText(/Some files could not be checked; coverage is incomplete/).waitFor();
  await page.getByText(/Internet research: on\. Last saved report:.*Needs refresh/).waitFor();
  await page.getByText(/No scan or AI request was started/).waitFor();
  await page.getByText(/Mac settings: \d+ failing/).waitFor().catch(async error => {
    throw new Error(`Expected saved settings in status: ${await page.locator('.chat-app[data-label="scope"]').innerText()}`, { cause: error });
  });
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("am I protected?");
  await field.press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll("h1,h2,h3,h4")].filter(node => node.textContent === "Protection status").length === 2);
  await page.goto(`${baseUrl}/?${BASE}&file_monitor=off&file_scan=missing&threat_watch=off`);
  await page.getByRole("complementary", { name: "Security overview" }).getByText(/^\d+ settings to review$/).waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
  await page.getByText(/File checks: setup needed/).waitFor();
  await page.getByText(/Downloads monitoring: off/).waitFor();
  await page.getByText(/Internet research: off\. No successful report yet/).waitFor();
}

async function accessible(page: Page): Promise<void> {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const violations = await page.evaluate(async () => {
    const result = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string | null; nodes: { html: string; failureSummary?: string }[] }[] }> } }).axe.run();
    return result.violations.filter(item => item.impact === "serious" || item.impact === "critical").map(item => ({ id: item.id, nodes: item.nodes }));
  });
  assert.deepEqual(violations, []);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "horizontal overflow");
}

async function savedEvidence(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_scan=busy&file_monitor=gap`);
  await page.getByRole("complementary", { name: "Security overview" }).getByText(/^\d+ settings to review$/).waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByText(/A file protection task is running/).waitFor();
  await page.getByText(/Last saved downloads check: completed/).waitFor();
  await page.getByText(/Some files could not be checked; coverage is incomplete/).waitFor();
  await page.getByRole("region", { name: "Downloads monitoring" }).getByRole("button", { name: "Review settings" }).click();
  await page.locator("#file-protection").waitFor();
  assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
}

async function partialResponse(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_scan=partial-response`);
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.getByRole("alert").getByText(/Some programs may already have stopped/).waitFor();
  await page.getByText(/1 of 2 matched programs no longer running/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("1 of 2 matched programs no longer running") === true);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("button", { name: "Guide", exact: true }).click();
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  await page.getByText(/1 of 2 matched programs no longer running/).waitFor();
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.getByText(/1 of 1 matched programs no longer running/).waitFor();
}

async function retryOwnership(page: Page, baseUrl: string): Promise<void> {
  for (const provider of ["chatgpt", "claude_plan"]) {
    await page.goto(`${baseUrl}/?${BASE.replace("provider=apple&ai=model_not_ready", `provider=${provider}&ai=provider_unavailable`)}`);
    const connection = page.locator(".ai-connection-status");
    await connection.getByRole("button", { name: "Check connection", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('.ai-connection-status .toolbar-button') as HTMLButtonElement | null)?.disabled === false);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("talos.settings") ?? "{}").explainer?.provider), provider);
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await nav.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("switch", { name: "Explain things with my AI", exact: true }).uncheck();
    await nav.getByRole("button", { name: "Guide", exact: true }).click();
    await connection.getByText("AI is off. Guided review is available.", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Protection status", exact: true }).click();
    await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => ((window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls ?? []).filter(call => call.kind === "chat").length), 0);
  }
}

async function degradedEvidence(page: Page, baseUrl: string): Promise<void> {
  for (const fixture of ["invalid-time", "future-time"]) {
    await page.goto(`${baseUrl}/?${BASE}&threat_watch=${fixture}`);
    const research = page.getByRole("region", { name: "Internet threat watch", exact: true });
    await research.getByText(/Needs refresh\. Last report time unavailable/).waitFor();
    assert.equal(await research.locator("time").count(), 0);
    await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
  }
  await page.goto(`${baseUrl}/?${BASE}&file_scan=status-failure`);
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  await page.getByRole("button", { name: "Move file aside", exact: true }).click();
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await page.getByRole("alert").getByText(/The displayed file status may be out of date/).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent === "Moved aside. The file is no longer at its original location.");
  assert.equal(await page.getByRole("group", { name: "Confirm file move", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Put it back", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "Reload file status", exact: true }).click();
  await page.getByRole("button", { name: "Put it back", exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Put it back", exact: true }).isDisabled(), false);
  assert.equal(await page.getByRole("alert").count(), 0);
}

async function uncertainControls(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_scan=status-failure&file_monitor=running`);
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  await page.getByRole("button", { name: "Move file aside", exact: true }).click();
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await page.getByRole("alert").getByText(/The displayed file status may be out of date/).waitFor();
  await page.getByText("File check options", { exact: true }).click();
  for (const name of ["Check files", "Update detection rules", "Choose folder inside Downloads"]) {
    assert.equal(await page.getByRole("button", { name, exact: true }).isDisabled(), true);
  }
  const monitoring = page.getByRole("switch", { name: "Watch Downloads for file changes", exact: true });
  assert.equal(await monitoring.isDisabled(), false);
  await monitoring.uncheck();
  await page.waitForFunction(() => !document.querySelector('.file-status-recovery'));
  assert.equal(await monitoring.isChecked(), false);
  assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isDisabled(), false);
}

async function stalledReadiness(page: Page, baseUrl: string, screenshotPath: string): Promise<void> {
  await page.clock.install();
  await page.goto(`${baseUrl}/?${BASE.replace("provider=apple&ai=model_not_ready", "provider=chatgpt&ai=provider_unavailable")}&ai_probe=hang`);
  await page.getByRole("complementary", { name: "Security overview" }).getByText(/^\d+ settings to review$/).waitFor();
  const connection = page.locator(".ai-connection-status");
  await connection.getByRole("button", { name: "Check connection", exact: true }).click();
  await connection.getByText("Checking connection…", { exact: true }).waitFor();
  await page.clock.fastForward(10_001);
  await connection.getByRole("alert").getByText("The AI connection check timed out. Change AI to choose another route.", { exact: true }).waitFor();
  assert.equal(await connection.getByRole("button", { name: "Check connection", exact: true }).isDisabled(), true);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("talos.settings") ?? "{}").explainer?.provider), "chatgpt");
  await accessible(page);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await connection.getByRole("button", { name: "Change AI", exact: true }).click();
  await page.getByRole("radio").first().waitFor();
  assert.equal(await page.evaluate(() => ((window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls ?? []).filter(call => call.kind === "chat" || call.kind === "aiConnectStart").length), 0);
}

async function revokeApproval(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&advisories=approval-failure`);
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("button", { name: "Software", exact: true }).click();
  const approval = page.getByText(/Automatic updates approved for 1 Homebrew package/);
  await approval.waitFor();
  await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
  await page.getByRole("alert").getByText("Automatic updates could not be turned off. Check the approval status again.", { exact: true }).waitFor();
  assert.equal(await approval.isVisible(), true);
  await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
  await approval.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("alert").count(), 0);
  await nav.getByRole("button", { name: "Guide", exact: true }).click();
  await nav.getByRole("button", { name: "Software", exact: true }).click();
  await page.getByRole("heading", { name: "Software", exact: true }).waitFor();
  assert.equal(await approval.count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByText(/Update verified/).count(), 0);
}

async function historicalResponse(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/?${BASE}&file_scan=saved-response`);
  await page.getByRole("button", { name: "Review file detections", exact: true }).click();
  const history = page.getByText(/Saved stop result is incomplete.*1 of 2 matched programs no longer running/);
  await history.waitFor();
  const time = history.locator("time");
  const checkedAt = await time.getAttribute("datetime");
  assert(checkedAt !== null && Date.now() - Date.parse(checkedAt) > 2 * 86_400_000);
  await page.getByText(/Check running programs for a current result/).waitFor();
  await page.getByText("File check options", { exact: true }).click();
  await page.getByRole("button", { name: "Check files", exact: true }).click();
  await page.getByText("Last file check", { exact: true }).click();
  await page.getByText(/3 files checked\. 1 matches\. 0 skipped\./).waitFor();
  assert.equal(await time.getAttribute("datetime"), checkedAt);
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirm stop matched programs", exact: true });
  await confirm.waitFor();
  assert.equal(await time.getAttribute("datetime"), checkedAt);
  await confirm.click();
  await page.getByText(/Saved stop result from.*1 of 1 matched programs no longer running/).waitFor();
  assert.equal(await confirm.count(), 0);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2), { port: 1548, out: "/tmp/talos-five-iterations" });
  const iteration = Number(process.argv.find(value => value.startsWith("--iteration="))?.split("=")[1] ?? "1");
  assert([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].includes(iteration), "Supported iterations: 1 through 13");
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const engine = process.argv.includes("--webkit") ? "webkit" : "chrome";
  const browser = engine === "webkit" ? await webkit.launch({ headless: true }) : await launchChrome();
  const results: object[] = [];
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const scheme of ["light", "dark"] as const) for (const width of [900, 1100, 1512]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: width === 900 ? 600 : 850 });
      if (iteration === 1) await coverage(page, server.baseUrl);
      else if (iteration === 2) await research(page, server.baseUrl);
      else if (iteration === 3) await localRecovery(page, server.baseUrl);
      else if (iteration === 4) await responseRecovery(page, server.baseUrl);
      else if (iteration === 5) await protectionStatus(page, server.baseUrl);
      else if (iteration === 6) await savedEvidence(page, server.baseUrl);
      else if (iteration === 7) await partialResponse(page, server.baseUrl);
      else if (iteration === 8) await retryOwnership(page, server.baseUrl);
      else if (iteration === 9) await degradedEvidence(page, server.baseUrl);
      else if (iteration === 10) await uncertainControls(page, server.baseUrl);
      else if (iteration === 11) await stalledReadiness(page, server.baseUrl, join(args.out, `iteration-11-${engine}-${scheme}-${width}-timeout.png`));
      else if (iteration === 12) await revokeApproval(page, server.baseUrl);
      else await historicalResponse(page, server.baseUrl);
      await accessible(page);
      await page.screenshot({ path: join(args.out, `iteration-${iteration}-${engine}-${scheme}-${width}.png`), fullPage: true });
      results.push({ iteration, engine, scheme, width, states: ({ 1: 4, 2: 6, 3: 2, 4: 3, 5: 2, 6: 1, 7: 2, 8: 2, 9: 3, 10: 2, 11: 2, 12: 3, 13: 3 } as Record<number, number>)[iteration], seriousAxe: 0 });
    }
    assert.deepEqual(errors, []);
    await writeFile(join(args.out, `iteration-${iteration}-${engine}.json`), `${JSON.stringify(results, null, 2)}\n`);
    console.log(`Iteration ${iteration}: ${results.length} ${engine} review flows pass.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
