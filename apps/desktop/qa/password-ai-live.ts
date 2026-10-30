import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { PASSWORD_AI_INSTRUCTIONS, passwordReviewTurns, responsesRequestBody, validatePasswordAiPlan } from "@talos/core";

assert(process.argv.includes("--run"), "Use --run for one live synthetic review through the existing native ChatGPT connection.");
const input = { totalAccounts: 500, sites: Array.from({ length: 500 }, (_, index) => ({ id: `s${index + 1}`, host: index === 0 ? "accounts.google.com" : index === 1 ? "appleid.apple.com" : `service${index}.example.test`, accounts: 1, weak: Number(index % 2 === 0), reused: Number(index % 3 === 0), exposed: Number(index % 7 === 0), conflicts: Number(index % 11 === 0), checked: 1 })) };
const body = responsesRequestBody("password_review", "selected-native-model", `${PASSWORD_AI_INSTRUCTIONS} These are synthetic QA facts, not a real user's accounts.`, passwordReviewTurns(input)!);
const folder = await mkdtemp(join(tmpdir(), "talos-password-ai-live-"));
const provider = process.argv.includes("--claude") ? "Claude" : "ChatGPT";
const started = performance.now();
try {
  const request = join(folder, "request.json"); const response = join(folder, "response.json");
  await writeFile(request, JSON.stringify(body), { mode: 0o600 });
  await promisify(execFile)(resolve("src-tauri/target/debug/examples/talos-password-tools"), [provider === "Claude" ? "--claude" : "--ai", request, response], { timeout: 120_000, maxBuffer: 16 * 1024 });
  const raw: unknown = JSON.parse(await readFile(response, "utf8"));
  await mkdir("/tmp/talos-password-assistant", { recursive: true });
  await writeFile("/tmp/talos-password-assistant/ai-synthetic-response.json", JSON.stringify(raw, null, 2));
  const result = validatePasswordAiPlan(raw, input);
  assert(result.ok, "live response passes the production password validator");
  const metrics = { liveProvider: provider, syntheticAccounts: 500, reviewedServices: 500, productionValidation: true, priorities: result.ok ? result.value.priorities.length : 0, seconds: Number(((performance.now() - started) / 1000).toFixed(2)) };
  await mkdir("/tmp/talos-password-assistant", { recursive: true });
  await writeFile(`/tmp/talos-password-assistant/ai-${provider.toLowerCase()}-results.json`, JSON.stringify(metrics, null, 2));
  console.log(JSON.stringify(metrics));
} finally { await rm(folder, { recursive: true, force: true }); }
