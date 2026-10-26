import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

const BASE_QUERY = "reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&licensed=0&provider=apple&ai=model_not_ready";
type CaseResult = { name: string; checks: string[]; screenshots?: string[]; issues?: string[] };
type RecordedCall = { kind: string; arg?: unknown };

function engine(): Promise<Browser> {
  return process.argv.includes("--webkit") ? webkit.launch({ headless: true }) : launchChrome();
}

async function ready(page: Page, url: string) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
  await page.getByRole("button", { name: "Set up FileVault", exact: true }).waitFor({ timeout: 30_000 });
}

async function calls(page: Page) {
  return page.evaluate(() => ((window as unknown as { __talosDemoCalls?: RecordedCall[] }).__talosDemoCalls ?? []).map(call => ({ kind: call.kind, arg: call.arg })));
}

async function assertNoSideEffects(page: Page, label: string) {
  const observed = await calls(page);
  assert.equal(observed.filter(call => call.kind === "chat").length, 0, `${label}: unexpectedly called an AI provider`);
  assert.equal(observed.filter(call => call.kind === "openSettingsPane").length, 0, `${label}: opened settings before explicit action`);
  assert.equal(observed.some(call => /fixApply|settings_write|encrypt/i.test(call.kind)), false, `${label}: changed a system setting`);
}

async function openGuidance(page: Page) {
  const action = page.getByRole("button", { name: "Set up FileVault", exact: true });
  await action.focus();
  assert.equal(await action.evaluate(node => document.activeElement === node), true, "setup action did not receive keyboard focus");
  await page.keyboard.press("Enter");
  await page.getByRole("tab", { name: "Review", exact: true }).waitFor();
  await page.getByRole("tab", { name: "Review", exact: true }).click();
  await page.locator("#home-checklist").waitFor({ state: "visible" });
  const card = page.locator("#home-checklist .panel.panel-guidance .walk[data-kind=show]");
  await card.waitFor({ state: "visible" });
  await card.getByText("FileVault is off", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await page.locator("#home-checklist .panel.panel-guidance .walk[data-kind=show]").count(), 1, "focused view should show one FileVault guidance card");
  assert.equal(await page.locator("#home-checklist .rows, #home-checklist [data-rule-id]").count(), 0, "focused view should not show Review result rows");
  assert.equal(await page.locator("#home-checklist .panel-foot").count(), 0, "focused view should not show the Review footer");
  const primary = card.getByRole("button", { name: "Open FileVault settings", exact: true });
  await primary.waitFor({ state: "visible" });
  assert.equal(await primary.isVisible(), true, "Open FileVault settings should be visible on entry");
  assert.equal(await primary.evaluate(node => document.activeElement === node), false, "opening guidance should not activate the settings action");
  return primary;
}

async function main() {
  const webkitRun = process.argv.includes("--webkit");
  const args = parseArgs(process.argv.slice(2), {
    port: webkitRun ? 1587 : 1586,
    out: webkitRun ? "/tmp/talos-filevault-guidance-webkit" : "/tmp/talos-filevault-guidance",
  });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  let browser: Browser | null = null;
  const results: CaseResult[] = [];
  const errors: string[] = [];
  try {
    browser = await engine();
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY}`);
    const checks = ["free tier offers setup", "keyboard focus reaches setup", "opening setup is non-mutating"];
    await assertNoSideEffects(page, "before setup");
    const cta900 = join(args.out, "filevault-setup-cta-dark-900x600.png");
    await page.screenshot({ path: cta900, animations: "disabled" });
    await page.setViewportSize({ width: 1512, height: 900 });
    const cta1512 = join(args.out, "filevault-setup-cta-dark-1512x900.png");
    await page.screenshot({ path: cta1512, animations: "disabled" });
    await page.setViewportSize({ width: 900, height: 600 });
    await openGuidance(page);
    checks.push("setup replaces Review queue with one focused guidance card");
    await assertNoSideEffects(page, "after opening guidance");
    const guidance900 = join(args.out, "filevault-guidance-open-dark-900x600.png");
    await page.screenshot({ path: guidance900, animations: "disabled" });
    await page.setViewportSize({ width: 1512, height: 900 });
    const guidance1512 = join(args.out, "filevault-guidance-open-dark-1512x900.png");
    await page.screenshot({ path: guidance1512, animations: "disabled" });
    await page.setViewportSize({ width: 900, height: 600 });
    const idleCardId = await page.locator("#home-checklist .panel-guidance .walk").getAttribute("data-card-id");
    await page.getByRole("button", { name: "Back to review", exact: true }).click();
    await page.getByRole("button", { name: "Return to current step", exact: true }).waitFor();
    assert.equal(await page.locator("#home-checklist .panel.panel-guidance").count(), 0, "Back to review left the focused card mounted over the queue");
    await page.getByRole("button", { name: "Return to current step", exact: true }).click();
    await page.locator("#home-checklist .panel.panel-guidance .walk[data-kind=show]").waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('#home-checklist .panel.panel-guidance .walk h2.walk-headline'));
    assert.equal(await page.locator("#home-checklist .panel-guidance .walk").getAttribute("data-card-id"), idleCardId, "idle Return created a different guidance card");
    assert.equal(await page.locator("#home-checklist .panel.panel-guidance .walk[data-kind=show]").getByRole("button", { name: "Open FileVault settings", exact: true }).isVisible(), true, "Return to current step did not preserve the idle FileVault action");
    results.push({ name: "free-guidance-back-return-idle", checks: ["Back returns to the Review queue", "Return restores the same idle FileVault guidance", "the primary remains visible at 900×600"], screenshots: [cta900, cta1512, guidance900, guidance1512] });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY}`);
    await page.getByRole("tab", { name: "Watch", exact: true }).click();
    await page.evaluate(() => {
      const target = window as unknown as { __filevaultFocusTrace?: string[] };
      target.__filevaultFocusTrace = [];
      document.addEventListener("focusin", event => {
        const node = event.target instanceof HTMLElement ? event.target : null;
        target.__filevaultFocusTrace?.push(node === null ? "non-html" : `${node.tagName.toLowerCase()}.${node.className} text=${node.innerText.slice(0, 80)}`);
      }, true);
    });
    await page.getByRole("button", { name: "Set up FileVault", exact: true }).click();
    const focusedHeadline = page.locator('.panel .walk[data-kind="show"] h2.walk-headline');
    await focusedHeadline.waitFor({ state: "visible" });
    const gotFocus = await page.waitForFunction(() => document.activeElement?.matches('.panel .walk[data-kind="show"] h2.walk-headline'), undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
    let focusIssue: string | undefined;
    if (!gotFocus) {
      const diagnostic = await page.evaluate(() => {
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        return {
          active: active === null ? null : { tag: active.tagName, className: active.className, text: active.innerText?.slice(0, 100) },
          selectedTab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim() ?? null,
          sequence: (window as unknown as { __filevaultFocusTrace?: string[] }).__filevaultFocusTrace ?? [],
        };
      });
      focusIssue = `focus handoff: ${JSON.stringify(diagnostic)}`;
    }
    results.push({ name: "watch-to-review-focus", checks: ["opening FileVault guidance from Watch focuses the guidance headline"], ...(focusIssue === undefined ? {} : { issues: [focusIssue] }) });

    await page.getByRole("tab", { name: "Review", exact: true }).click();
    const action = page.locator('#home-checklist .panel.panel-guidance .walk[data-kind="show"]').getByRole("button", { name: "Open FileVault settings", exact: true });
    await action.focus();
    assert.equal(await action.evaluate(node => document.activeElement === node), true, "explicit settings action did not receive keyboard focus");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: RecordedCall[] }).__talosDemoCalls ?? []).some(call => call.kind === "openSettingsPane"));
    const opened = await calls(page);
    assert.deepEqual(opened.filter(call => call.kind === "openSettingsPane"), [{ kind: "openSettingsPane", arg: "filevault" }]);
    const activeWalk = page.locator('#home-checklist .panel.panel-guidance .walk[data-kind="show"][data-state="working"]');
    await activeWalk.waitFor();
    await page.getByRole("button", { name: "Set up FileVault", exact: true }).waitFor({ state: "detached" });
    assert.equal(await page.getByRole("button", { name: "Guide me", exact: true }).count(), 0, "Guide me is visible during the active focused step");
    const genericHintVisible = await page.getByText("Choose Guide me to review the next steps.", { exact: true }).count() > 0;
    const genericHintDiagnostic = genericHintVisible ? await page.evaluate(() => ({
      opening: [...document.querySelectorAll<HTMLElement>('.chat-app[data-label="opening"]')].map(node => ({ text: node.innerText, body: node.querySelector(".chat-app-body")?.textContent ?? null })),
      focusedCard: [...document.querySelectorAll<HTMLElement>("#home-checklist .walk")].map(node => ({ state: node.dataset.state, kind: node.dataset.kind, id: node.dataset.cardId })),
      panelText: document.querySelector("#home-checklist")?.textContent ?? null,
    })) : null;
    const activeDark = join(args.out, "filevault-guidance-active-dark-900x600.png");
    await page.screenshot({ path: activeDark, animations: "disabled" });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    const activeLight = join(args.out, "filevault-guidance-active-light-900x600.png");
    await page.screenshot({ path: activeLight, animations: "disabled" });
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    const activeCardId = await activeWalk.getAttribute("data-card-id");
    await page.getByRole("button", { name: "Back to review", exact: true }).click();
    await page.getByRole("button", { name: "Return to current step", exact: true }).waitFor();
    await page.getByRole("button", { name: "Return to current step", exact: true }).click();
    const restoredActiveWalk = page.locator('#home-checklist .panel.panel-guidance .walk[data-kind="show"][data-state="working"]');
    await restoredActiveWalk.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches('#home-checklist .panel.panel-guidance .walk h2.walk-headline'));
    assert.equal(await restoredActiveWalk.getAttribute("data-card-id"), activeCardId, "active Return replaced the working card");
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "returning to the active card reopened System Settings");
    await restoredActiveWalk.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(await page.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "opening settings must not claim encryption succeeded");
    results.push({ name: "explicit-open-back-return-cancel", checks: ["settings action requires explicit keyboard activation", "opens only FileVault pane", "active watcher removes repeated setup offer", "Back and Return preserve the active watcher", "Guide me is hidden while active", "cancel leaves status unverified"], screenshots: [activeDark, activeLight], ...(genericHintVisible ? { issues: [`generic Guide me hint remains visible during the active focused step: ${JSON.stringify(genericHintDiagnostic)}`] } : {}) });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY.replace("licensed=0", "licensed=1")}`);
    results.push({ name: "paid-offer", checks: ["paid tier retains the setup offer"] });

    await ready(page, `${server.baseUrl}/?reset=1&onboarded=1&fixture=dev-machine&delay=0&pace=0&licensed=1&provider=chatgpt&ai=available&explain_delay=6000`);
    await page.locator("textarea.chat-field").fill("Why is FileVault off?");
    await page.locator("textarea.chat-field").press("Enter");
    const busySetup = page.getByRole("button", { name: "Set up FileVault", exact: true });
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === "Set up FileVault");
      return button instanceof HTMLButtonElement && button.disabled;
    });
    assert.equal(await busySetup.isDisabled(), true, "busy chat must disable the setup action");
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 0, "busy chat opened settings");
    results.push({ name: "busy-chat", checks: ["chat activity disables setup action", "busy chat does not open settings"] });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY}&settings_open=failed`);
    const retryAction = await openGuidance(page);
    await retryAction.click();
    const failedShow = page.locator('.panel .walk[data-kind="show"][data-state="failed"]');
    await failedShow.waitFor();
    await failedShow.getByRole("heading", { name: "I couldn't open System Settings.", exact: true }).waitFor();
    await failedShow.getByText("Open System Settings yourself and follow the steps shown here.", { exact: true }).waitFor();
    const failureFocus = await page.evaluate(() => {
      const active = document.activeElement;
      const headline = document.querySelector('.panel .walk[data-kind="show"][data-state="failed"] h2.walk-headline');
      return { hasFocus: active === headline, active: active instanceof HTMLElement ? `${active.tagName}.${active.className} ${active.innerText?.slice(0, 80)}` : null };
    });
    assert.ok(await failedShow.locator("ol.walk-steps li").count() >= 1, "manual FileVault recovery steps are missing");
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "failed open should have one explicit pane attempt");
    assert.equal((await calls(page)).some(call => /chat|fixPreview|fixApply|encrypt/i.test(call.kind)), false, "failed open triggered AI or a setting-change request");
    assert.equal(await failedShow.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "failed open must not claim success");
    const retry = failedShow.getByRole("button", { name: "Try again", exact: true });
    await retry.waitFor({ state: "visible" });
    await retry.focus();
    assert.equal(await retry.evaluate(node => document.activeElement === node), true, "retry action did not receive keyboard focus");
    await page.waitForTimeout(100);
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "settings open retried without user action");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => ((window as unknown as { __talosDemoCalls?: RecordedCall[] }).__talosDemoCalls ?? []).filter(call => call.kind === "openSettingsPane").length === 2);
    await page.locator('.panel .walk[data-kind="show"][data-state="failed"]').waitFor();
    results.push({ name: "open-failed-manual-recovery", checks: ["failure copy and manual steps appear", "no success or model/fix request", "retry only after explicit click"], ...(!failureFocus.hasFocus ? { issues: [`failed-state focus was ${failureFocus.active}`] } : {}) });

    await page.clock.install();
    const hangingUrl = `${server.baseUrl}/?${BASE_QUERY}&settings_open=hang`;
    await ready(page, hangingUrl);
    const hangingPrimary = await openGuidance(page);
    await hangingPrimary.click();
    const pendingCard = page.locator('.panel .walk[data-kind="show"][data-state="working"]');
    await pendingCard.getByText("Opening System Settings…", { exact: true }).waitFor();
    await pendingCard.getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await page.clock.fastForward(10_001);
    const timedOutCard = page.locator('.panel .walk[data-kind="show"][data-state="failed"]');
    await timedOutCard.getByRole("heading", { name: "I couldn't open System Settings.", exact: true }).waitFor();
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "open timeout retried without user action");
    await page.clock.fastForward(5_000);
    await timedOutCard.waitFor();
    assert.equal(await timedOutCard.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "late open completion after timeout claimed FileVault was enabled");
    assert.equal(await page.locator('.panel .walk[data-kind="show"][data-state="working"]').count(), 0, "late completion after timeout started a watcher");
    results.push({ name: "open-timeout-late-completion", checks: ["10-second deadline offers manual recovery", "pending card offers cancel", "late open cannot start a watcher or claim success"] });

    await ready(page, hangingUrl);
    const cancelPrimary = await openGuidance(page);
    await cancelPrimary.click();
    const cancellable = page.locator('.panel .walk[data-kind="show"][data-state="working"]');
    await cancellable.getByText("Opening System Settings…", { exact: true }).waitFor();
    await cancellable.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.clock.fastForward(15_000);
    const cancelledCard = page.locator('.panel .walk[data-kind="show"][data-state="idle"]');
    await cancelledCard.waitFor();
    assert.equal(await page.locator('.panel .walk[data-kind="show"][data-state="working"]').count(), 0, "late completion after cancellation started a watcher");
    assert.equal(await page.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "late open completion after cancellation claimed success");
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "cancelled open was retried without user action");
    results.push({ name: "cancel-late-completion", checks: ["cancel clears pending watcher", "late open cannot restart watcher or claim success"] });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY}&poll_after=1`);
    const passPrimary = await openGuidance(page);
    await passPrimary.click();
    await page.clock.fastForward(1);
    const passedWatch = page.locator('#home-checklist .panel-guidance .walk[data-kind="show"][data-state="working"]');
    await passedWatch.waitFor();
    await passedWatch.getByText("I've opened the right page.").waitFor();
    const passRecheck = passedWatch.getByRole("button", { name: "See if it worked", exact: true });
    await passRecheck.waitFor({ state: "visible" });
    await passRecheck.click();
    await page.clock.fastForward(10);
    const passSettled = await page.waitForFunction(() => document.body.innerText.includes("1 fixed, 7 still open"), undefined, { timeout: 2_000 }).then(() => true).catch(() => false);
    const passDiagnostic = await page.evaluate(() => ({
      url: window.location.href,
      card: (() => { const node = document.querySelector<HTMLElement>('#home-checklist .panel-guidance .walk[data-kind="show"]'); return node === null ? null : { state: node.dataset.state, text: node.innerText }; })(),
      bodyText: document.body.innerText,
      calls: (window as unknown as { __talosDemoCalls?: RecordedCall[] }).__talosDemoCalls ?? [],
    }));
    await writeFile(join(args.out, "external-pass-diagnostic.json"), JSON.stringify(passDiagnostic, null, 2));
    const passScreenshot = join(args.out, "external-pass-after-recheck.png");
    await page.screenshot({ path: passScreenshot, animations: "disabled" });
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "external pass triggered a second pane launch");
    const passRecordSaved = (await calls(page)).some(call => call.kind === "dailyRecordFix");
    assert.equal(passRecordSaved, true, "verified FileVault pass did not record one completed fix");
    results.push({ name: "external-pass-during-watch", checks: ["opened confirmation exposes See if it worked", "explicit recheck verifies the external pass", "settled answer records one fix and leaves seven findings open", "pane was opened only once"], screenshots: [passScreenshot], ...(!passSettled ? { issues: [`verified external pass did not settle: ${JSON.stringify(passDiagnostic)}`] } : {}) });

    await ready(page, `${server.baseUrl}/?${BASE_QUERY}&poll_unavailable_after=1`);
    const unknownPrimary = await openGuidance(page);
    await unknownPrimary.click();
    await page.clock.fastForward(1);
    const unknownWatch = page.locator('#home-checklist .panel-guidance .walk[data-kind="show"][data-state="working"]');
    await unknownWatch.getByText("I've opened the right page.").waitFor();
    await unknownWatch.getByRole("button", { name: "See if it worked", exact: true }).click();
    await page.clock.fastForward(10);
    await unknownWatch.waitFor();
    assert.equal(await page.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "unreadable recheck claimed FileVault was enabled");
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "unreadable recheck relaunched settings");
    results.push({ name: "unknown-during-watch", checks: ["unreadable recheck keeps the action unverified", "unknown state does not claim success or relaunch settings"] });

    await ready(page, hangingUrl);
    const navPrimary = await openGuidance(page);
    await navPrimary.click();
    await page.locator('.panel .walk[data-kind="show"][data-state="working"]').getByText("Opening System Settings…", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.clock.fastForward(15_000);
    assert.equal((await calls(page)).filter(call => call.kind === "openSettingsPane").length, 1, "navigation retried the pending settings launch");
    await page.getByRole("button", { name: "Guide", exact: true }).click();
    await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Watch", exact: true }).click();
    const retiredWork = await page.locator('.panel .walk[data-kind="show"][data-state="working"]').count();
    assert.equal(retiredWork, 0, "late pending launch started a watcher after navigation");
    assert.equal(await page.getByText("Done. FileVault is on.", { exact: true }).count(), 0, "late pending launch after navigation claimed success");
    results.push({ name: "pending-launch-navigation-retirement", checks: ["navigating away during pending open does not replay it", "late resolution cannot start a retired watcher"] });

    for (const scenario of [
      { name: "already-on", query: "fixture=filevault-on", accepted: "", expected: false },
      { name: "unavailable", query: "fixture=all-unavailable", accepted: "", expected: false },
      { name: "accepted", query: "fixture=dev-machine", accepted: `&memory=${encodeURIComponent(JSON.stringify({ version: 1, accepted: { "TL-MAC-001": "2026-10-26T12:00:00.000Z" } }))}`, expected: false },
      { name: "snoozed", query: "fixture=dev-machine", accepted: `&memory=${encodeURIComponent(JSON.stringify({ version: 1, snoozed: { "TL-MAC-001": "2026-10-30T12:00:00.000Z" } }))}`, expected: false },
    ]) {
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=1&${scenario.query}&delay=0&pace=0&licensed=0&provider=apple&ai=model_not_ready${scenario.accepted}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
      await page.getByRole("tab", { name: "Review", exact: true }).click();
      const checklist = page.getByRole("button", { name: /^(View checklist|See all results)$/ });
      await checklist.click();
      await page.locator('.panel[data-view="result"]').waitFor();
      if (scenario.expected) await page.getByRole("button", { name: "Set up FileVault", exact: true }).waitFor();
      else await page.getByRole("button", { name: "Set up FileVault", exact: true }).waitFor({ state: "detached" });
      results.push({ name: scenario.name, checks: ["setup offer matches current verified FileVault failure state"] });
    }

    assert.deepEqual(errors, [], "browser emitted page or console errors");
    await writeFile(join(args.out, "results.json"), JSON.stringify({ engine: webkitRun ? "webkit" : "chromium", results, errors }, null, 2));
    console.log(JSON.stringify({ engine: webkitRun ? "webkit" : "chromium", results, errors, out: args.out }, null, 2));
    const issues = results.flatMap(result => result.issues ?? []);
    assert.deepEqual(issues, [], "FileVault guidance checks failed");
  } finally {
    await browser?.close();
    await server.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
