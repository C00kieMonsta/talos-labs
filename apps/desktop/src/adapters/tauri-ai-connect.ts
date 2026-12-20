import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { AiConnectPort, ConnectOffered, ConnectOutcome, ConnectPoll, ConnectProvider, FoundServer, LocalServerFailure, LocalServerRequest, LocalServerResult, LocalServerStatus } from "../scan/ai-connect";
import { LOCAL_SERVER_FAILURES } from "../scan/ai-connect";
import type { InvokeFn } from "./apple-explainer";

const OUTCOMES: readonly ConnectOutcome[] = ["closed", "plan_not_eligible", "provider_unavailable", "timeout", "fetch_failed"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A malformed poll reads as failed/provider_unavailable rather than as a sign-in that never ends. */
export function toConnectPoll(value: unknown): ConnectPoll {
  if (!isRecord(value)) return { stage: "failed", outcome: "provider_unavailable" };
  const stage = value["stage"];
  if (stage === "idle" || stage === "fetching" || stage === "signing_in" || stage === "done") return { stage };
  if (stage === "failed") {
    const outcome = value["outcome"];
    return { stage, outcome: typeof outcome === "string" && (OUTCOMES as readonly string[]).includes(outcome) ? (outcome as ConnectOutcome) : "provider_unavailable" };
  }
  return { stage: "failed", outcome: "provider_unavailable" };
}

export function toConnectOffered(value: unknown): ConnectOffered {
  if (!isRecord(value)) return { chatgpt: false, claude_plan: false, apple: true };
  return { chatgpt: value["chatgpt"] === true, claude_plan: value["claude_plan"] === true, apple: value["apple"] !== false, ...(value["local_admin"] === true ? { local_admin: true } : {}), ...(value["local_server"] === true ? { local_server: true } : {}) };
}

/** Longest address, model name and list Rust returns; anything past these is malformed. */
const MAX_URL_CHARS = 400;
const MAX_MODEL_CHARS = 200;
const MAX_MODELS = 200;

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : null;
}

export function toLocalServerStatus(value: unknown): LocalServerStatus {
  if (!isRecord(value) || value["configured"] !== true) return { configured: false, hasKey: false };
  const baseUrl = text(value["baseUrl"], MAX_URL_CHARS);
  const model = text(value["model"], MAX_MODEL_CHARS);
  if (baseUrl === null || model === null) return { configured: false, hasKey: false };
  return { configured: true, baseUrl, model, hasKey: value["hasKey"] === true };
}

export function toFoundServers(value: unknown): readonly FoundServer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row): FoundServer[] => {
    if (!isRecord(row)) return [];
    const name = text(row["name"], 40);
    const baseUrl = text(row["baseUrl"], MAX_URL_CHARS);
    return name === null || baseUrl === null ? [] : [{ name, baseUrl }];
  });
}

/** A malformed answer reads as a failure, never as connected. Unknown codes read as "failed". */
export function toLocalServerResult(value: unknown): LocalServerResult {
  if (!isRecord(value)) return { state: "failed", code: "failed" };
  const baseUrl = text(value["baseUrl"], MAX_URL_CHARS);
  if (value["state"] === "connected") {
    const model = text(value["model"], MAX_MODEL_CHARS);
    if (baseUrl !== null && model !== null) return { state: "connected", baseUrl, model };
  }
  if (value["state"] === "choose_model" && baseUrl !== null && Array.isArray(value["models"])) {
    const models = value["models"].slice(0, MAX_MODELS).flatMap((model) => (text(model, MAX_MODEL_CHARS) === null ? [] : [model as string]));
    if (models.length > 0) return { state: "choose_model", baseUrl, models };
  }
  const code = value["code"];
  const known = typeof code === "string" && (LOCAL_SERVER_FAILURES as readonly string[]).includes(code);
  return { state: "failed", code: known ? (code as LocalServerFailure) : "failed" };
}

/** The six connect commands. Rust opens the browser and owns the tokens; the webview only names the provider. */
export class TauriAiConnect implements AiConnectPort {
  private readonly invoke: InvokeFn;

  constructor(invoke?: InvokeFn) {
    this.invoke = invoke ?? ((cmd, args) => tauriInvoke<unknown>(cmd, args));
  }

  async offered(): Promise<ConnectOffered> {
    try {
      return toConnectOffered(await this.invoke("ai_connect_offered", {}));
    } catch {
      return { chatgpt: false, claude_plan: false, apple: true };
    }
  }

  async connectLocalAdmin(): Promise<boolean> {
    return await this.invoke("local_admin_connect", {}).catch(() => false) === true;
  }

  async localServerStatus(): Promise<LocalServerStatus> {
    return toLocalServerStatus(await this.invoke("local_server_status", {}).catch(() => null));
  }

  async detectLocalServers(): Promise<readonly FoundServer[]> {
    return toFoundServers(await this.invoke("local_server_detect", {}).catch(() => null));
  }

  async connectLocalServer(request: LocalServerRequest): Promise<LocalServerResult> {
    const args = { address: request.address, apiKey: request.apiKey === undefined || request.apiKey === "" ? null : request.apiKey, model: request.model ?? null };
    return toLocalServerResult(await this.invoke("local_server_connect", args).catch(() => null));
  }

  async forgetLocalServer(): Promise<void> {
    try {
      await this.invoke("local_server_forget", {});
    } catch (error) {
      throw new Error(typeof error === "string" ? error : "storage_unavailable");
    }
  }

  async start(provider: ConnectProvider): Promise<ConnectPoll> {
    let seeded: unknown;
    try {
      seeded = await this.invoke("ai_connect_start", { provider });
    } catch (error) {
      throw new Error(typeof error === "string" ? error : "provider_unavailable");
    }
    return toConnectPoll(seeded);
  }

  async poll(provider: ConnectProvider): Promise<ConnectPoll> {
    try {
      return toConnectPoll(await this.invoke("ai_connect_poll", { provider }));
    } catch {
      return { stage: "failed", outcome: "provider_unavailable" };
    }
  }

  async cancel(provider: ConnectProvider): Promise<void> {
    await this.invoke("ai_connect_cancel", { provider }).catch(() => undefined);
  }

  async disconnect(provider: ConnectProvider): Promise<void> {
    try {
      await this.invoke("ai_disconnect", { provider });
    } catch (error) {
      throw new Error(typeof error === "string" ? error : "provider_unavailable");
    }
  }
}
