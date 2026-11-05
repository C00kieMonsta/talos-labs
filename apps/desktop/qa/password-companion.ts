import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const folder = await mkdtemp(join(tmpdir(), "talos-password-companion-"));
const extension = join(folder, "extension");
const pairFile = join(folder, "pair.txt");
const executable = resolve("src-tauri/target/debug/examples/talos-password-tools");
await cp(resolve("password-companion"), extension, { recursive: true });
const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf8")) as { host_permissions: string[] };
assert.deepEqual(manifest.host_permissions, ["http://127.0.0.1/*"], "production extension has no background website access");
// Only the isolated QA copy gets fixture-origin permissions, so a background popup tab can test fill without a physical toolbar click.
manifest.host_permissions.push("https://*.password-rehearsal.test/*");
await writeFile(join(extension, "manifest.json"), JSON.stringify(manifest));
let child = spawn(executable, ["--browser", pairFile], { stdio: "ignore" });
let context;
const started = performance.now();
try {
  let code = "";
  for (let attempt = 0; attempt < 100 && !code; ++attempt) {
    try { code = await readFile(pairFile, "utf8"); } catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  assert(code, "synthetic native bridge started");
  context = await chromium.launchPersistentContext(join(folder, "profile"), { channel: "chromium", headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] });
  const errors: string[] = [];
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  await context.route("https://*.password-rehearsal.test/**", route => {
    const path = new URL(route.request().url()).pathname;
    const inputs = path === "/login" ? '<input autocomplete="username"><input type="password" autocomplete="current-password">' : '<input type="password" autocomplete="current-password"><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password">';
    const challenge = path === "/challenge" ? '<input autocomplete="one-time-code">' : "";
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Synthetic account</title><h1>Change password</h1><form method="post" action="/submit"><h2>Change password</h2>${inputs}${challenge}<button>${path === "/login" ? "Sign in" : "Change password"}</button></form><script>document.querySelector('form').onsubmit=e=>{e.preventDefault();document.body.dataset.submitted='yes'}</script>` });
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  const send = async (action: string, extra: Record<string, unknown> = {}) => popup.evaluate(async message => {
    const runtime = (globalThis as unknown as { chrome: { runtime: { sendMessage(message: unknown): Promise<{ ok: boolean; error?: string; value?: { message?: string } }> } } }).chrome.runtime;
    return runtime.sendMessage(message);
  }, { action, ...extra });
  const paired = await send("pair", { code });
  assert(paired.ok, paired.error ?? "companion pairing failed");
  const website = await context.newPage();
  await website.goto("https://accounts.password-rehearsal.test/login"); await website.bringToFront();
  const login = await send("fill_login"); assert(login.ok, login.error ?? "login fill failed");
  assert.equal(await website.locator('input[autocomplete="username"]').inputValue(), "synthetic@example.test");
  assert.equal(await website.locator('input[type="password"]').inputValue(), "SyntheticCurrent55!");
  assert.equal(await website.locator("body").getAttribute("data-submitted"), null);

  await website.goto("https://wrong.password-rehearsal.test/change"); await website.bringToFront();
  const wrong = await send("fill_change"); assert.equal(wrong.ok, false, "wrong origin refused");
  assert.equal(await website.locator('input[type="password"]').first().inputValue(), "");

  await website.goto("https://accounts.password-rehearsal.test/change"); await website.bringToFront();
  const changed = await send("fill_change"); assert(changed.ok, changed.error ?? "password-change fill failed");
  assert.deepEqual(await website.locator('input[type="password"]').evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value)), ["SyntheticCurrent55!", "SyntheticReplacement75!", "SyntheticReplacement75!"]);
  assert.equal(await website.locator("body").getAttribute("data-submitted"), null, "extension never submits");
  await website.getByRole("button", { name: "Change password" }).click();
  assert.equal(await website.locator("body").getAttribute("data-submitted"), "yes", "user can submit the filled change");

  await website.goto("https://accounts.password-rehearsal.test/challenge"); await website.bringToFront();
  const challenge = await send("fill_change"); assert.equal(challenge.ok, false, "MFA challenge stays manual");
  assert.equal(await website.locator('input[type="password"]').first().inputValue(), "");
  child.kill("SIGTERM"); await rm(pairFile, { force: true });
  child = spawn(executable, ["--browser", pairFile], { stdio: "ignore" });
  let nextCode = "";
  for (let attempt = 0; attempt < 100 && !nextCode; ++attempt) { try { nextCode = await readFile(pairFile, "utf8"); } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  assert((await send("pair", { code: nextCode })).ok, "fresh approval paired for explicit submit");
  await website.goto("https://accounts.password-rehearsal.test/change"); await website.bringToFront();
  const submitted = await send("fill_submit"); assert(submitted.ok, submitted.error ?? "approved submission failed");
  assert.equal(await website.locator("body").getAttribute("data-submitted"), "yes", "explicitly approved password submission completed");
  assert.equal((await send("fill_submit")).ok, false, "submission consumes approval and cannot retry blindly");
  const disconnected = await send("disconnect"); assert(disconnected.ok, disconnected.error ?? "companion disconnect failed");
  assert.equal((await send("status")).ok, false, "disconnect revokes the bridge");
  assert.deepEqual(errors, [], "no browser runtime errors");
  const result = { actualExtension: true, actualNativeBridge: true, loginFill: true, changeFill: true, wrongOriginBlocked: true, challengeBlocked: true, defaultDoesNotSubmit: true, approvedSubmit: true, submitCannotRetry: true, disconnectRevoked: true, seconds: Number(((performance.now() - started) / 1000).toFixed(2)) };
  await mkdir("/tmp/talos-password-assistant", { recursive: true });
  await writeFile("/tmp/talos-password-assistant/companion-results.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally { await context?.close(); child.kill("SIGTERM"); await rm(folder, { recursive: true, force: true }); }
