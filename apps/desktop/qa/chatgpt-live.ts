import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { MACOS_CATALOG, buildChatInstructions, responsesRequestBody } from "@talos/core";
import { TEST_CHAT_CALL, TEST_REPORT } from "../src/adapters/test-fixtures";
import { chatEitherValidator, chatTurns } from "../src/adapters/explainer-shared";

/** Explicit opt-in. Uses the saved native sign-in and synthetic report only. No credentials enter JavaScript. */
async function main() {
  if (!process.argv.includes("--run")) throw new Error("Use --run for one live synthetic ChatGPT request.");
  const host = JSON.parse(await readFile(join(homedir(), "Library/Application Support/si.taloslabs.desktop/chatgpt.json"), "utf8")) as { model?: string };
  assert(host.model, "Connect ChatGPT in Talos first.");
  const call = { ...TEST_CHAT_CALL, input: { ...TEST_CHAT_CALL.input, question: "How does FileVault protect a lost Mac? Explain briefly. Do not propose actions." } };
  const body = responsesRequestBody("chat", host.model, buildChatInstructions(MACOS_CATALOG), chatTurns(call.input, "chat"));
  const folder = await mkdtemp(join(tmpdir(), "talos-live-chat-"));
  try {
    const input = join(folder, "request.json"); const output = join(folder, "response.json");
    await writeFile(input, JSON.stringify(body), { mode: 0o600 });
    const { stdout, stderr } = await promisify(execFile)("cargo", ["run", "--example", "talos-provider-smoke", "--", "--request", input, "--response", output], { cwd: resolve("src-tauri"), timeout: 240_000, maxBuffer: 128 * 1024 });
    process.stdout.write(stderr); process.stdout.write(stdout);
    const raw: unknown = JSON.parse(await readFile(output, "utf8"));
    const result = chatEitherValidator(call)(raw, TEST_REPORT);
    assert(result.ok, "Live response failed the production chat validator.");
    if (result.ok) {
      assert(result.value.reply.length > 0);
      console.log(JSON.stringify({ nativeTransport: true, completed: true, productionValidation: true, replyCharacters: result.value.reply.length, intents: result.value.intents.length }));
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Live ChatGPT check failed."); process.exitCode = 1; });
