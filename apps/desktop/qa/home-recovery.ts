import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { webkit, type Page } from "playwright-core";
import { ensureServer, launchChrome, parseArgs } from "./harness";

/** Recover through the visible controls, without reloading or changing adapter state after a failure. */
async function chatCalls(page: Page) {
  return page.evaluate(() => (window as unknown as { __talosDemoCalls?: { kind: string }[] }).__talosDemoCalls?.filter((call) => call.kind === "chat").length ?? 0);
}

async function main() {
  const args = parseArgs(process.argv.slice(2), { port: 1518, out: "/tmp/talos-home-recovery" });
  await mkdir(args.out, { recursive: true });
  const server = await ensureServer(args.port);
  const browser = process.argv.includes("--webkit") ? await webkit.launch({ headless: true }) : await launchChrome();
  const evidence: object[] = [];
  try {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const base = "reset=1&fixture=dev-machine&onboarded=1&pace=0&provider=chatgpt&ai=available&licensed=1";
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [900, 1100]) {
        await page.setViewportSize({ width, height: width === 900 ? 600 : 760 });
        for (const reason of ["collector_crashed", "timeout", "schema_mismatch"]) {
          await page.goto(`${server.baseUrl}/?${base}&delay=0&scan_error=${reason}`);
          await page.getByRole("heading", { name: "I couldn't finish checking.", exact: true }).waitFor();
          await page.getByRole("button", { name: "Try again", exact: true }).click();
          await page.getByRole("button", { name: "Guide me", exact: true }).waitFor();
          evidence.push({ scheme, width, case: `scan-retry-${reason}` });
        }

        await page.goto(`${server.baseUrl}/?${base}&delay=100`);
        await page.getByRole("heading", { name: "Checking your Mac", exact: true }).waitFor();
        await page.locator('.guided-strip-actions button[title="Stop"]').click();
        await page.getByRole("button", { name: "Start again", exact: true }).click();
        await page.getByRole("button", { name: "Guide me", exact: true }).waitFor();
        evidence.push({ scheme, width, case: "scan-stop-restart" });

        for (const reason of ["provider_unavailable", "timeout", "rejected_output"]) {
          await page.goto(`${server.baseUrl}/?${base}&delay=0&chat_fail=${reason}&chat_fail_once=1`);
          await page.getByRole("button", { name: "Guide me", exact: true }).waitFor();
          await page.locator(".chat-field").fill("Why does the backup matter?");
          await page.locator(".chat-field").press("Enter");
          const retry = page.locator(".chat").getByRole("button", { name: reason === "rejected_output" ? "Send again" : "Try again", exact: true });
          await retry.waitFor();
          assert.equal(await chatCalls(page), 1);
          await retry.click();
          await page.locator(".guided-model .model-text").waitFor();
          await page.locator('.chat-composer button[aria-label="Send"]').waitFor();
          assert.equal(await chatCalls(page), 2, "retry must send one request");
          const prompts = await page.evaluate(() => (window as unknown as { __talosDemoCalls: { kind: string; prompt?: string }[] }).__talosDemoCalls.filter((call) => call.kind === "chat").map((call) => call.prompt));
          assert.deepEqual(prompts, ["Why does the backup matter?", "Why does the backup matter?"], "retry must resend the same question");
          // Manual retry starts a new exchange. The original failed exchange stays in the transcript.
          assert.equal(await page.locator(".chat-person").first().textContent(), "Why does the backup matter?");
          assert.equal(await page.locator(".chat-person").last().textContent(), "Why does the backup matter?");
          assert.equal(await page.locator(".chat-field").isEditable(), true);
          evidence.push({ scheme, width, case: `chat-retry-${reason}`, calls: 2 });
        }
        await page.screenshot({ path: join(args.out, `recovered-${scheme}-${width}.png`) });
      }
    }
    assert.deepEqual(errors, [], "browser runtime errors");
    await writeFile(join(args.out, "results.json"), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(`${evidence.length} Home recovery cases pass in both schemes at 900 and 1100 px. No browser runtime errors.`);
  } finally {
    await browser.close();
    await server.stop();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
