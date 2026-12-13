import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { webkit } from "playwright-core";
import type { Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const require = createRequire(import.meta.url);
const BASE = "reset=1&onboarded=1&licensed=1&provider=apple&ai=model_not_ready&fixture=dev-machine&delay=0&pace=0";

async function home(page: Page, baseUrl: string, query: string): Promise<void> {
  await page.goto(`${baseUrl}/?${query}`);
  await page.getByRole("complementary", { name: "Security workspace", exact: true }).waitFor();
}

async function panel(page: Page, name: "Review" | "Watch" | "AI"): Promise<void> {
  await page.getByRole("tab", { name, exact: true }).click();
  await page.getByRole("tabpanel", { name }).waitFor();
}

async function fileView(page: Page): Promise<void> {
  const current = page.locator("#file-protection");
  if (await current.count() && await current.isVisible()) return;
  await panel(page, "Review");
  const entry = page.getByRole("button", { name: "Review file detections", exact: true });
  if (await entry.count()) await entry.click();
  else await page.getByRole("button", { name: "File checks", exact: true }).click();
  await page.locator("#file-protection").waitFor();
}

async function softwareView(page: Page): Promise<void> {
  await panel(page, "Review");
  await page.getByRole("button", { name: "Software checks and updates", exact: true }).click();
  await page.getByRole("heading", { name: "Software security", exact: true }).waitFor();
}

async function coverage(page: Page, baseUrl: string): Promise<void> {
  for (const [fixture, line] of [
    ["off", "Off"],
    ["running", "Watching"],
    ["paused", "Paused"],
    ["gap", "Coverage incomplete"],
  ] as const) {
    await home(page, baseUrl, `${BASE}&file_monitor=${fixture}`);
    await panel(page, "Watch");
    const card = page.locator('[aria-labelledby="downloads-watch-heading"]');
    await card.getByText(line, { exact: true }).waitFor();
    assert.equal(await card.getByRole("switch", { name: "Watch Downloads for file changes", exact: true }).isChecked(), fixture !== "off");
  }
}

async function research(page: Page, baseUrl: string): Promise<void> {
  for (const [fixture, hasReport] of [
    ["off", false],
    ["never-run", false],
    ["current", true],
    ["stale", true],
    ["failed", true],
    ["failed-empty", false],
  ] as const) {
    await home(page, baseUrl, `${BASE}&threat_watch=${fixture}`);
    await panel(page, "Watch");
    const region = page.locator("#threat-watch");
    await region.getByText(fixture === "off" ? "Off" : "On · every six hours", { exact: true }).waitFor();
    await region.getByRole("switch", { name: "Internet threat watch", exact: true }).waitFor();
    if (fixture === "off") assert.equal(await region.getByRole("alert").count(), 0);
    if (fixture === "failed" || fixture === "failed-empty") await region.getByRole("alert").waitFor();
    if (hasReport) {
      await panel(page, "Review");
      const results = page.getByRole("region", { name: "Threat research results", exact: true });
      await results.waitFor();
      assert.equal(await results.locator("time").count(), 1);
      assert(await results.locator("time").getAttribute("datetime"));
    } else if (fixture === "failed-empty") {
      await panel(page, "Review");
      await page.getByText("No saved threat research yet.", { exact: true }).waitFor();
      await panel(page, "Watch");
      await page.locator("#threat-watch").getByRole("alert").waitFor();
    }
  }
}

async function localRecovery(page: Page, baseUrl: string): Promise<void> {
  for (const provider of ["chatgpt", "claude_plan"]) {
    await home(page, baseUrl, BASE.replace("provider=apple&ai=model_not_ready", `provider=${provider}&ai=provider_unavailable`));
    await panel(page, "AI");
    const connection = page.getByRole("tabpanel", { name: "AI" }).locator(".ai-connection-status");
    await connection.waitFor();
    await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
    await connection.getByRole("button", { name: "Review local AI", exact: true }).waitFor();
    await connection.getByRole("button", { name: "Review local AI", exact: true }).click();
    await page.locator("#local-model").waitFor();
    await page.waitForFunction(() => (document.querySelector("#advanced-settings") as HTMLDetailsElement | null)?.open === true && (document.querySelector("#local-model") as HTMLDetailsElement | null)?.open === true);
    const selected = await page.evaluate(() => JSON.parse(localStorage.getItem("talos.settings") ?? "{}").explainer?.provider);
    assert.equal(selected, provider, "reviewing local AI must not change the selected provider");
    assert.equal(await page.getByRole("button", { name: "Download 1.28 GB", exact: true }).count(), 0);
  }
}

async function responseRecovery(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&file_scan=response-failure`);
  await fileView(page);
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
  await home(page, baseUrl, `${BASE}&technical=high&file_monitor=gap&file_scan=detected&threat_watch=stale&advisories=partial`);
  await page.locator(".guide-overview").getByText(/^\d+ settings to review$/).waitFor();
  const callsBefore = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls?.length ?? 0);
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
  const calls = await page.evaluate(start => ((window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls ?? []).slice(start), callsBefore);
  assert.equal(calls.some(call => call.kind === "chat" || /scan/i.test(call.kind) || call.kind.startsWith("ai") || call.kind.startsWith("watch_action")), false, `reading saved status must not start work: ${JSON.stringify(calls)}`);
  await home(page, baseUrl, `${BASE}&technical=high&file_monitor=off&file_scan=missing&threat_watch=off`);
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
  await page.getByText(/File checks: setup needed/).waitFor();
  await page.getByText(/Downloads monitoring: off/).waitFor();
  await page.getByText(/Internet research: off\. No successful report yet/).waitFor();
}

async function staleProtectionStatus(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&technical=high&file_monitor=running&file_scan=stale`);
  await page.locator(".guide-overview").waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
  const scope = page.locator('.chat-app[data-label="scope"]');
  await scope.getByText(/File checks: update needed/).waitFor();
  await scope.getByText(/Signatures need an update/).waitFor();
  await scope.getByText(/Downloads monitoring: paused/).waitFor();
  await scope.getByText(/No scan or AI request was started/).waitFor();
  await panel(page, "Review");
  await fileView(page);
  assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isDisabled(), true, "stale signatures must not permit a scan");
  assert.equal(await page.getByRole("button", { name: "Update detection rules", exact: true }).isDisabled(), false, "stale signatures should offer an update");
  await panel(page, "Watch");
  const monitor = page.locator('[aria-labelledby="downloads-watch-heading"]');
  await monitor.getByText("Paused", { exact: true }).waitFor();
  assert.equal(await monitor.getByRole("switch", { name: "Watch Downloads for file changes", exact: true }).isChecked(), true, "stale rules should preserve the enabled monitor preference");
}

async function unretainedDetection(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&technical=high&file_scan=incident-capacity`);
  await page.locator(".guide-overview").waitFor();
  await panel(page, "Review");
  await fileView(page);
  const warning = "1 signature match could not be saved because the file alert history is full. Review Downloads with another security tool before opening files there.";
  await page.getByRole("alert").getByText(warning, { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Move file aside", exact: true }).count(), 0, "an unretained detection must not offer a file action");
  assert.equal(await page.getByRole("button", { name: "Put it back", exact: true }).count(), 0, "an unretained detection must not offer a restore action");
  await home(page, baseUrl, `${BASE}&technical=high&file_scan=incident-capacity`);
  await page.locator(".guide-overview").waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  const scope = page.locator('.chat-app[data-label="scope"]');
  await scope.getByText(warning, { exact: true }).waitFor();
}

async function historicalUnretainedDetection(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&technical=high&file_scan=historical-capacity&journal=history`);
  await page.locator(".guide-overview").waitFor();
  await panel(page, "Review");
  await fileView(page);
  await page.getByRole("alert").getByText(/Earlier file check: 1 signature match could not be saved because the file alert history is full/).waitFor();
  await page.getByRole("button", { name: "View file check history", exact: true }).click();
  await page.getByRole("tab", { name: "History", exact: true }).waitFor();
  await page.getByRole("heading", { name: "Security history", exact: true }).waitFor();
  await page.getByRole("button", { name: "Guide", exact: true }).click();
  await panel(page, "Review");
  await fileView(page);
  await page.getByRole("button", { name: "View file check history", exact: true }).waitFor();
}

async function unavailableResearchTimesInProtectionStatus(page: Page, baseUrl: string): Promise<void> {
  for (const fixture of ["invalid-time", "future-time"]) {
    await home(page, baseUrl, `${BASE}&technical=high&threat_watch=${fixture}`);
    await page.locator(".guide-overview").waitFor();
    await page.getByRole("button", { name: "Protection status", exact: true }).click();
    await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
    const scope = page.locator('.chat-app[data-label="scope"]');
    await scope.getByText(/Internet research: on\. Last saved report: time unavailable\. Needs refresh\./).waitFor();
    await scope.getByText(/Mac settings:/).waitFor();
    await scope.getByText(/File checks:/).waitFor();
    await scope.getByText(/Software checks:/).waitFor();
    await scope.getByText(/No scan or AI request was started/).waitFor();
    assert.equal(await scope.locator("time").count(), 0, `${fixture} should not render an invalid research date`);
  }
}

async function savedWatchResultsWhileOff(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&watch=act&coverage=off&technical=high`);
  await page.locator(".guide-overview").waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByRole("heading", { name: "Protection status", exact: true }).waitFor();
  const scope = page.locator('.chat-app[data-label="scope"]');
  await scope.getByText(/Settings watch: off\. Saved results: [1-9]\d* changes to review, \d+ probes unavailable\./).waitFor();
  await scope.getByText(/No scan or AI request was started/).waitFor();
  assert.equal(await scope.getByText(/Settings watch: on|checking|paused/).count(), 0, "saved results must not imply that Watch is enabled");
  const calls = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls ?? []);
  assert.equal(calls.some(call => call.kind === "chat" || /scan/i.test(call.kind) || call.kind.startsWith("ai") || call.kind.startsWith("watch_action")), false, `reading status must not start an action or model request: ${JSON.stringify(calls)}`);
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
  await home(page, baseUrl, `${BASE}&file_scan=busy&file_monitor=gap`);
  await page.locator(".guide-overview").getByText(/^\d+ settings to review$/).waitFor();
  await page.getByRole("button", { name: "Protection status", exact: true }).click();
  await page.getByText(/A file protection task is running/).waitFor().catch(async error => {
    const answer = await page.locator('.chat-app[data-label="scope"]').innerText();
    const calls = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: readonly { kind: string; [key: string]: unknown }[] }).__talosDemoCalls ?? []);
    throw new Error(`Protection status active evidence missing. Answer: ${answer}\nDemo calls: ${JSON.stringify(calls)}`, { cause: error });
  });
  await page.getByText(/Last saved downloads check: completed/).waitFor();
  await page.getByText(/Some files could not be checked; coverage is incomplete/).waitFor();
  await fileView(page);
  assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isDisabled(), true);
  await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await panel(page, "Watch");
  const downloads = page.locator('[aria-labelledby="downloads-watch-heading"]');
  await downloads.getByText("Coverage incomplete", { exact: true }).waitFor();
}

async function partialResponse(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&file_scan=partial-response`);
  await fileView(page);
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.getByRole("alert").getByText(/Some programs may already have stopped/).waitFor();
  await page.getByText(/1 of 2 matched programs no longer running/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).count(), 0);
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("1 of 2 matched programs no longer running") === true);
  await panel(page, "Review");
  await fileView(page);
  await page.getByText(/1 of 2 matched programs no longer running/).waitFor();
  await page.getByRole("button", { name: "Check running programs", exact: true }).click();
  await page.getByRole("button", { name: "Confirm stop matched programs", exact: true }).click();
  await page.getByText(/1 of 1 matched programs no longer running/).waitFor();
}

async function retryOwnership(page: Page, baseUrl: string): Promise<void> {
  for (const provider of ["chatgpt", "claude_plan"]) {
    await home(page, baseUrl, BASE.replace("provider=apple&ai=model_not_ready", `provider=${provider}&ai=provider_unavailable`));
    await panel(page, "AI");
    const aiPanel = page.getByRole("tabpanel", { name: "AI" });
    const connection = aiPanel.locator(".ai-connection-status");
    await connection.getByRole("button", { name: "Check connection", exact: true }).click();
    await page.waitForFunction(() => (document.querySelector('.ai-connection-status .toolbar-button') as HTMLButtonElement | null)?.disabled === false);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("talos.settings") ?? "{}").explainer?.provider), provider);
    await aiPanel.getByRole("switch", { name: "Explain things with my AI", exact: true }).uncheck();
    await page.getByRole("button", { name: "AI off. Open AI controls", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => ((window as unknown as { __talosDemoCalls?: readonly { kind: string }[] }).__talosDemoCalls ?? []).filter(call => call.kind === "chat").length), 0);
  }
}

async function degradedEvidence(page: Page, baseUrl: string): Promise<void> {
  for (const fixture of ["invalid-time", "future-time"]) {
    await home(page, baseUrl, `${BASE}&threat_watch=${fixture}`);
    await panel(page, "Watch");
    const research = page.locator("#threat-watch");
    await research.waitFor();
    await panel(page, "Review");
    await page.getByRole("region", { name: "Threat research results", exact: true }).waitFor();
    const results = page.getByRole("region", { name: "Threat research results", exact: true });
    await results.getByText(/Report time unavailable/).waitFor().catch(async error => {
      throw new Error(`Expected unavailable research timestamp in Review: ${await page.getByRole("tabpanel", { name: "Review" }).innerText()}`, { cause: error });
    });
    assert.equal(await results.locator("time").count(), 0);
  }
  await home(page, baseUrl, `${BASE}&file_scan=status-failure`);
  await fileView(page);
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
  await home(page, baseUrl, `${BASE}&file_scan=status-failure&file_monitor=running`);
  await fileView(page);
  await page.getByRole("button", { name: "Move file aside", exact: true }).click();
  await page.getByRole("button", { name: "Confirm move", exact: true }).click();
  await page.getByRole("alert").getByText(/The displayed file status may be out of date/).waitFor();
  await page.getByText("File check options", { exact: true }).click();
  for (const name of ["Check files", "Update detection rules", "Choose folder inside Downloads"]) {
    assert.equal(await page.getByRole("button", { name, exact: true }).isDisabled(), true);
  }
  await panel(page, "Watch");
  const monitoring = page.getByRole("switch", { name: "Watch Downloads for file changes", exact: true });
  assert.equal(await monitoring.isDisabled(), false);
  await monitoring.uncheck();
  await page.waitForFunction(() => !document.querySelector('.file-status-recovery'));
  assert.equal(await monitoring.isChecked(), false);
  await fileView(page);
  assert.equal(await page.getByRole("button", { name: "Check files", exact: true }).isDisabled(), false);
}

async function stalledReadiness(page: Page, baseUrl: string, screenshotPath: string): Promise<void> {
  await page.clock.install();
  await home(page, baseUrl, `${BASE.replace("provider=apple&ai=model_not_ready", "provider=chatgpt&ai=provider_unavailable")}&ai_probe=hang`);
  await page.locator(".guide-overview").getByRole("heading", { name: "Check-up status", exact: true }).waitFor();
  await page.locator(".guide-overview").getByText(/^\d+ settings to review$/).waitFor();
  await panel(page, "AI");
  const connection = page.getByRole("tabpanel", { name: "AI" }).locator(".ai-connection-status");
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
  await home(page, baseUrl, `${BASE}&advisories=approval-failure`);
  await softwareView(page);
  const approval = page.getByText(/Automatic updates approved for 1 Homebrew package/);
  await approval.waitFor();
  await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
  await page.getByRole("alert").getByText("Automatic updates could not be turned off. Check the approval status again.", { exact: true }).waitFor();
  assert.equal(await approval.isVisible(), true);
  await page.getByRole("button", { name: "Turn off automatic updates", exact: true }).click();
  await approval.waitFor({ state: "detached" });
  assert.equal(await page.getByRole("alert").count(), 0);
  await panel(page, "Review");
  await softwareView(page);
  await page.getByRole("heading", { name: "Software security", exact: true }).waitFor();
  assert.equal(await approval.count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.equal(await page.getByText(/Update verified/).count(), 0);
}

async function historicalResponse(page: Page, baseUrl: string): Promise<void> {
  await home(page, baseUrl, `${BASE}&file_scan=saved-response`);
  await fileView(page);
  const history = page.getByText(/Saved stop result is incomplete.*1 of 2 matched programs no longer running/);
  await history.waitFor();
  const time = history.locator("time");
  const checkedAt = await time.getAttribute("datetime");
  assert(checkedAt !== null && Date.now() - Date.parse(checkedAt) > 2 * 86_400_000);
  await page.getByText(/Check running programs for a current result/).waitFor();
  await page.getByText("File check options", { exact: true }).click();
  await page.getByRole("button", { name: "Check files", exact: true }).click();
  await page.getByRole("region", { name: "Last file check" }).waitFor();
  await page.getByText(/3 files checked\. 1 match\. 0 skipped\./).waitFor();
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
  assert([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18].includes(iteration), "Supported iterations: 1 through 18");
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
      else if (iteration === 13) await historicalResponse(page, server.baseUrl);
      else if (iteration === 14) await staleProtectionStatus(page, server.baseUrl);
      else if (iteration === 15) await unretainedDetection(page, server.baseUrl);
      else if (iteration === 16) await historicalUnretainedDetection(page, server.baseUrl);
      else if (iteration === 17) await unavailableResearchTimesInProtectionStatus(page, server.baseUrl);
      else await savedWatchResultsWhileOff(page, server.baseUrl);
      await accessible(page);
      await page.screenshot({ path: join(args.out, `iteration-${iteration}-${engine}-${scheme}-${width}.png`), fullPage: true });
      results.push({ iteration, engine, scheme, width, states: ({ 1: 4, 2: 6, 3: 2, 4: 3, 5: 2, 6: 1, 7: 2, 8: 2, 9: 3, 10: 2, 11: 2, 12: 3, 13: 3, 14: 1, 15: 1, 16: 1, 17: 2, 18: 1 } as Record<number, number>)[iteration], seriousAxe: 0 });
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
