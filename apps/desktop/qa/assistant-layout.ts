import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { webkit } from "playwright-core";
import { ensureServer, launchChrome, parseArgs, setDemoTheme } from "./harness";

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve("axe-core/axe.min.js");
const SIZES = [
  { width: 860, height: 720 },
  { width: 1100, height: 760 },
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
] as const;
type Scheme = "light" | "dark";
interface Layout { readonly selector: string; readonly client: number; readonly scroll: number }

async function axeViolations(page: import("playwright-core").Page) {
  const loaded = await page.evaluate(() => typeof (window as unknown as { axe?: unknown }).axe !== "undefined");
  if (!loaded) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(root: Document, options: object): Promise<{ violations: { id: string; impact?: string | null; help: string; nodes: { target: readonly string[]; failureSummary?: string | null; any?: { data: unknown }[] }[] }[] }> } }).axe;
    return (await axe.run(document, { resultTypes: ["violations"] })).violations.map(item => ({ id: item.id, impact: item.impact ?? null, help: item.help, target: item.nodes[0]?.target ?? [], failureSummary: item.nodes[0]?.failureSummary ?? null, contrast: item.nodes[0]?.any?.map(check => check.data) ?? [] }));
  });
}

async function layout(page: import("playwright-core").Page): Promise<Layout[]> {
  return page.evaluate(() => ["document", ".guided-strip", ".app-navigation", ".workspace-panel", ".workspace-body"].flatMap(selector => {
    const node = selector === "document" ? document.documentElement : document.querySelector<HTMLElement>(selector);
    if (node === null) return [];
    const client = selector === "document" ? innerWidth : node.clientWidth;
    const scroll = selector === "document" ? document.documentElement.scrollWidth : node.scrollWidth;
    return scroll > client + 1 ? [{ selector, client, scroll }] : [];
  }));
}

async function navigationBounds(page: import("playwright-core").Page) {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".app-navigation button")].filter(node => {
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
  }).map(node => {
    const rect = node.getBoundingClientRect();
    return { label: node.getAttribute("aria-label") ?? node.textContent?.trim() ?? "", disabled: (node as HTMLButtonElement).disabled, x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
  }));
}

async function headerBounds(page: import("playwright-core").Page) {
  return page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".title-strip button, .app-navigation button, .workspace-status-bar > .workspace-indicator")].filter(node => {
    const style = getComputedStyle(node);
    return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
  }).map(node => {
    const rect = node.getBoundingClientRect();
    return { label: node.getAttribute("aria-label") ?? node.textContent?.trim() ?? node.className, selector: node.className, x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
  }));
}

function assertHeaderFits(items: Awaited<ReturnType<typeof headerBounds>>, width: number, height: number, prefix: string) {
  for (const item of items) {
    assert.ok(item.width > 0 && item.height > 0, `${prefix}: ${item.label} has no clickable or visible bounds`);
    assert.ok(item.x >= -1 && item.right <= width + 1 && item.y >= -1 && item.bottom <= height + 1, `${prefix}: ${item.label} lies outside the viewport: ${JSON.stringify(item)}`);
  }
  for (let first = 0; first < items.length; first += 1) for (let second = first + 1; second < items.length; second += 1) {
    const a = items[first]!;
    const b = items[second]!;
    const overlapX = Math.min(a.right, b.right) - Math.max(a.x, b.x);
    const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
    assert.ok(overlapX <= 1 || overlapY <= 1, `${prefix}: header controls or status badges overlap: ${JSON.stringify({ a, b })}`);
  }
}

function assertNavigationFits(items: Awaited<ReturnType<typeof navigationBounds>>, width: number, height: number, prefix: string) {
  for (const item of items) {
    assert.ok(item.width > 0 && item.height > 0, `${prefix}: ${item.label} has no clickable bounds`);
    assert.ok(item.x >= -1 && item.right <= width + 1 && item.y >= -1 && item.bottom <= height + 1, `${prefix}: ${item.label} lies outside the viewport: ${JSON.stringify(item)}`);
  }
}

async function main(): Promise<void> {
  const webkitRun = process.argv.includes("--webkit");
  const engine = webkitRun ? "webkit" : "chromium";
  const args = parseArgs(process.argv.slice(2), { port: webkitRun ? 1665 : 1664, out: `/tmp/talos-assistant-layout-${engine}` });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser: Browser = webkitRun ? await webkit.launch({ headless: true }) : await launchChrome();
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(12_000);
  const pageErrors: string[] = [];
  const externalRequests: string[] = [];
  const findings: object[] = [];
  const violations: object[] = [];
  const origin = new URL(server.baseUrl).origin;
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("request", request => {
    try { const url = new URL(request.url()); if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) externalRequests.push(url.href); }
    catch { /* Ignore non-HTTP browser internals. */ }
  });
  try {
    for (const scheme of ["light", "dark"] as const satisfies readonly Scheme[]) {
      for (const size of SIZES) {
        const prefix = `${scheme}-${size.width}x${size.height}`;
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
        const url = `${server.baseUrl}/?reset=1&onboarded=1&licensed=1&fixture=dev-machine&delay=0&pace=0&provider=chatgpt&ai=not_connected&technical=high&watch=paused&coverage=unsigned&file_scan=clean&file_monitor=gap&threat_watch=fresh`;
        await page.goto(url, { waitUntil: "domcontentloaded" });
        await setDemoTheme(page, scheme);
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        const briefing = page.locator(".assistant-briefing");
        await briefing.waitFor({ state: "visible" });
        const briefingOverflow = await layout(page);
        const briefingAxe = await axeViolations(page);
        const briefingCopy = await briefing.innerText();
        findings.push({ screen: "proactive briefing", scheme, size, copy: briefingCopy, overflow: briefingOverflow, axe: briefingAxe });
        violations.push(...briefingAxe.map(item => ({ screen: `briefing ${prefix}`, ...item })));
        await page.screenshot({ path: join(args.out, `briefing-${prefix}.png`), fullPage: true, animations: "disabled" });
        const nav = page.getByRole("navigation", { name: "Main navigation" });
        for (const label of ["Guide", "Security", "Settings", "Tasks"]) await nav.getByRole("button", { name: label, exact: true }).waitFor({ state: "visible" });
        if (size.width === 390) assertNavigationFits(await navigationBounds(page), size.width, size.height, `${prefix} Guide`);

        const homeOverflow = await layout(page);
        assertHeaderFits(await headerBounds(page), size.width, size.height, `${prefix} Guide idle`);
        const homeAxe = await axeViolations(page);
        const progressStyles = await page.evaluate(() => {
          const node = document.querySelector<HTMLElement>(".startup-check-progress > p:nth-child(1)");
          if (node === null) return null;
          const rows: object[] = [];
          for (let item: HTMLElement | null = node; item !== null; item = item.parentElement) {
            const style = getComputedStyle(item);
            const rect = item.getBoundingClientRect();
            rows.push({ tag: item.tagName, className: item.className, text: item.textContent?.slice(0, 80), color: style.color, backgroundColor: style.backgroundColor, opacity: style.opacity, visibility: style.visibility, display: style.display, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } });
            if (item === document.body) break;
          }
          return rows;
        });
        findings.push({ screen: "guide", scheme, size, overflow: homeOverflow, axe: homeAxe, progressStyles });
        violations.push(...homeAxe.map(item => ({ screen: `guide ${prefix}`, ...item })));
        await page.screenshot({ path: join(args.out, `guide-${prefix}.png`), fullPage: true, animations: "disabled" });

        await nav.getByRole("button", { name: "Security", exact: true }).click();
        await page.locator("main.screen-host").waitFor({ state: "visible" });
        const overviewCopy = await page.locator("main.screen-host").innerText();
        const overviewOverflow = await layout(page);
        const overviewAxe = await axeViolations(page);
        findings.push({ screen: "security overview", scheme, size, copy: overviewCopy, overflow: overviewOverflow, axe: overviewAxe });
        violations.push(...overviewAxe.map(item => ({ screen: `security overview ${prefix}`, ...item })));
        await page.screenshot({ path: join(args.out, `overview-${prefix}.png`), fullPage: true, animations: "disabled" });

        await nav.getByRole("button", { name: "Settings", exact: true }).click();
        await page.getByRole("heading", { name: "Settings", level: 1 }).waitFor();
        if (size.width === 390) assertNavigationFits(await navigationBounds(page), size.width, size.height, `${prefix} Settings`);
        const settingsOverflow = await layout(page);
        const settingsAxe = await axeViolations(page);
        const settingsNavState = await page.evaluate(() => {
          const button = document.querySelector<HTMLButtonElement>('.app-navigation button[aria-label="Settings"]');
          if (button === null) return null;
          const style = getComputedStyle(button);
          return { html: button.outerHTML, color: style.color, background: style.backgroundColor, transition: style.transition, disabled: button.disabled, current: button.getAttribute("aria-current"), rect: (() => { const r = button.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })() };
        });
        findings.push({ screen: "settings", scheme, size, overflow: settingsOverflow, axe: settingsAxe, settingsNavState });
        violations.push(...settingsAxe.map(item => ({ screen: `settings ${prefix}`, ...item })));
        await page.screenshot({ path: join(args.out, `settings-${prefix}.png`), fullPage: true, animations: "disabled" });

        await nav.getByRole("button", { name: "Guide", exact: true }).click();
        await page.getByRole("heading", { name: "Your security workspace", exact: true }).waitFor();
        await page.getByRole("tab", { name: "AI", exact: true }).click();
        await page.getByRole("heading", { name: "Your AI", exact: true }).waitFor();
        if (size.width === 390) assertNavigationFits(await navigationBounds(page), size.width, size.height, `${prefix} AI`);
        const status = page.locator(".workspace-ai-controls .ai-connection-status");
        await status.waitFor({ state: "visible" });
        const aiBox = await page.evaluate(() => {
          const statusNode = document.querySelector<HTMLElement>(".workspace-ai-controls .ai-connection-status")!;
          const group = statusNode.closest<HTMLElement>(".settings-group")!;
          const statusStyle = getComputedStyle(statusNode);
          const dot = statusNode.querySelector<HTMLElement>(".ai-status-dot")!;
          const groupRect = group.getBoundingClientRect();
          const statusRect = statusNode.getBoundingClientRect();
          const dotRect = dot.getBoundingClientRect();
          const recovery = statusNode.querySelector<HTMLElement>(".ai-local-recovery")!;
          const recoveryRect = recovery.getBoundingClientRect();
          return {
            group: { x: groupRect.x, width: groupRect.width },
            status: { x: statusRect.x, width: statusRect.width, paddingLeft: statusStyle.paddingLeft, paddingRight: statusStyle.paddingRight },
            dot: { x: dotRect.x, width: dotRect.width },
            recovery: { x: recoveryRect.x, width: recoveryRect.width, paddingLeft: getComputedStyle(recovery).paddingLeft },
          };
        });
        const aiOverflow = await layout(page);
        assertHeaderFits(await headerBounds(page), size.width, size.height, `${prefix} AI idle`);
        const aiAxe = await axeViolations(page);
        findings.push({ screen: "ai", scheme, size, box: aiBox, overflow: aiOverflow, axe: aiAxe });
        violations.push(...aiAxe.map(item => ({ screen: `ai ${prefix}`, ...item })));
        assert.ok(Number.parseFloat(aiBox.status.paddingLeft) >= 12, `${prefix}: AI recovery row has less than 12px left padding`);
        assert.ok(aiBox.dot.x - aiBox.group.x >= 12, `${prefix}: AI status dot sits too close to its card edge: ${JSON.stringify(aiBox)}`);
        assert.ok(aiBox.recovery.x - aiBox.group.x >= 12, `${prefix}: AI recovery copy sits too close to its card edge: ${JSON.stringify(aiBox)}`);
        await page.screenshot({ path: join(args.out, `ai-${prefix}.png`), fullPage: true, animations: "disabled" });

        const beforeEmail = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls?.length ?? 0);
        await page.getByRole("tab", { name: "Review", exact: true }).click();
        const emailAction = page.getByRole("button", { name: "Review Gmail", exact: true });
        await emailAction.waitFor({ state: "visible" });
        await emailAction.click();
        await page.getByRole("heading", { name: "Review recent inbox messages", exact: true }).waitFor();
        await page.getByText("Gmail is connected for read-only inbox review.", { exact: true }).waitFor();
        if (size.width === 390) assertNavigationFits(await navigationBounds(page), size.width, size.height, `${prefix} email`);
        assert.equal(await page.getByRole("button", { name: "Choose a recent message" }).isEnabled(), true, `${prefix}: connected Gmail list action is unavailable`);
        assert.equal(await page.getByRole("button", { name: "Review up to 10 recent messages" }).isEnabled(), true, `${prefix}: connected Gmail review action is unavailable`);
        const emailOverflow = await layout(page);
        assertHeaderFits(await headerBounds(page), size.width, size.height, `${prefix} email idle`);
        const emailAxe = await axeViolations(page);
        const afterEmail = await page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls?.length ?? 0);
        assert.equal(afterEmail, await beforeEmail, `${prefix}: opening email review called an adapter`);
        findings.push({ screen: "email", scheme, size, overflow: emailOverflow, axe: emailAxe, state: "connected, before explicit mail action" });
        violations.push(...emailAxe.map(item => ({ screen: `email ${prefix}`, ...item })));
        await page.screenshot({ path: join(args.out, `email-${prefix}.png`), fullPage: true, animations: "disabled" });

        await page.getByRole("button", { name: "Choose a recent message" }).click();
        await page.getByRole("region", { name: "Recent inbox messages", exact: true }).waitFor();
        await page.getByRole("button", { name: /Your account will be suspended today/ }).waitFor();
        const emailListAxe = await axeViolations(page);
        violations.push(...emailListAxe.map(item => ({ screen: `email list ${prefix}`, ...item })));
        findings.push({ screen: "email list", scheme, size, overflow: await layout(page), axe: emailListAxe });
        await page.getByRole("button", { name: "Review up to 10 recent messages" }).click();
        await page.getByRole("heading", { name: "Recent inbox review", exact: true }).waitFor();
        await page.getByText(/does not inspect older mail, spam, trash/).waitFor();
        const emailResultsAxe = await axeViolations(page);
        violations.push(...emailResultsAxe.map(item => ({ screen: `email batch ${prefix}`, ...item })));
        findings.push({ screen: "email batch", scheme, size, overflow: await layout(page), axe: emailResultsAxe });
        await page.screenshot({ path: join(args.out, `email-results-${prefix}.png`), fullPage: true, animations: "disabled" });

        console.error(`[assistant-layout] checked ${prefix}`);
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await page.goto(`${server.baseUrl}/?reset=1&onboarded=0&fixture=dev-machine&delay=60&pace=0&provider=chatgpt&ai=not_connected`);
    await setDemoTheme(page, "light");
    await page.getByRole("button", { name: "Check my Mac", exact: true }).waitFor();
    await page.getByRole("button", { name: "Check my Mac", exact: true }).click();
    const liveNav = page.getByRole("navigation", { name: "Main navigation" });
    await liveNav.getByRole("button", { name: "Settings", exact: true }).click();
    const stopCheck = liveNav.getByRole("button", { name: "Stop check", exact: true });
    await stopCheck.waitFor({ state: "visible" });
    assertNavigationFits(await navigationBounds(page), 390, 844, "light-390x844 scan in progress on Settings");
    await page.screenshot({ path: join(args.out, "settings-scan-in-progress-light-390x844.png"), fullPage: true, animations: "disabled" });
    await stopCheck.click();
    await stopCheck.waitFor({ state: "detached" });
    findings.push({ screen: "settings scan in progress", scheme: "light", size: { width: 390, height: 844 }, navigation: await navigationBounds(page), overflow: await layout(page), axe: await axeViolations(page) });

    for (const width of [860, 1100] as const) {
      const height = width === 860 ? 720 : 760;
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await page.goto(`${server.baseUrl}/?reset=1&onboarded=0&fixture=dev-machine&delay=2000&pace=0&provider=chatgpt&ai=not_connected`, { waitUntil: "domcontentloaded" });
      await setDemoTheme(page, "light");
      await page.getByRole("button", { name: "Check my Mac", exact: true }).click();
      const liveNav = page.getByRole("navigation", { name: "Main navigation" });
      await liveNav.getByRole("button", { name: "Settings", exact: true }).click();
      const stop = liveNav.getByRole("button", { name: "Stop check", exact: true });
      await stop.waitFor({ state: "visible" });
      for (const label of ["Guide", "Security", "Settings", "Tasks"]) await liveNav.getByRole("button", { name: label, exact: true }).waitFor({ state: "visible" });
      const bounds = await navigationBounds(page);
      assertNavigationFits(bounds, width, height, `light-${width}x${height} scan in progress on Settings`);
      const allHeaderBounds = await headerBounds(page);
      assertHeaderFits(allHeaderBounds, width, height, `light-${width}x${height} scan in progress on Settings`);
      const redundantStatus = await page.locator(".title-strip > .workspace-status-bar").evaluate(node => getComputedStyle(node).display);
      assert.equal(redundantStatus, "none", `light-${width}x${height}: AI and watch pills stay hidden while the Stop action is present`);
      const overflow = await layout(page);
      const scanAxe = await axeViolations(page);
      findings.push({ screen: "settings scan in progress", scheme: "light", size: { width, height }, navigation: bounds, header: allHeaderBounds, redundantStatus, overflow, axe: scanAxe });
      violations.push(...scanAxe.map(item => ({ screen: `in-flight-${width}`, ...item })));
      await page.screenshot({ path: join(args.out, `settings-scan-in-progress-light-${width}x${height}.png`), fullPage: true, animations: "disabled" });
      await stop.click();
      await stop.waitFor({ state: "detached" });
    }
  } finally {
    await browser.close();
    await server.stop();
    await writeFile(join(args.out, "results.json"), JSON.stringify({ engine, findings, violations, pageErrors, externalRequests }, null, 2));
  }
  assert.deepEqual(pageErrors, [], "browser runtime errors");
  assert.deepEqual(externalRequests, [], "unexpected external requests");
  assert.deepEqual(violations.filter(item => (item as { impact?: string | null }).impact === "serious" || (item as { impact?: string | null }).impact === "critical"), [], "serious or critical axe findings");
  assert.deepEqual(findings.flatMap(item => (item as { overflow?: Layout[] }).overflow ?? []), [], "horizontal overflow");
  console.log(`${engine}: ${findings.length} screen checks; ${violations.length} axe findings; no external requests or runtime errors.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
