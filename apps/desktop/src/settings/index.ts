import type { AiAvailability, ExplainerProfile, WatchInterval } from "@talos/core";
import { CHATGPT_MODEL_PATTERN, DEFAULT_CHATGPT_MODEL, WATCH_INTERVALS, providerEntitled } from "@talos/core";

export { WATCH_INTERVALS };
export type { WatchInterval };

/**
 * Where AI help comes from. "apple" runs on this Mac; "chatgpt" and "claude_plan" are the
 * person's own subscriptions, connected in the browser; "claude" (API key) and "ollama" need
 * Developer mode. "local_admin" uses Local Admin’s local model without a sign-in. "local_server"
 * is the person’s own OpenAI-compatible server on this Mac or the local network.
 */
export type ExplainerProvider = "apple" | "chatgpt" | "claude_plan" | "claude" | "ollama" | "local" | "local_admin" | "local_server";

export interface ExplainerSettings {
  provider: ExplainerProvider;
  /** The one switch that turns AI off. */
  aiEnabled: boolean;
  claudeModel: string;
  ollamaModel: string;
  /** Developer-mode override; "" uses the account's first model. */
  chatgptModel: string;
}

export interface DeveloperSettings {
  enabled: boolean;
  /** The "What will run" disclosure opens by default. */
  showPlanExpanded: boolean;
}

/**
 * The menu bar watch. A cache of Rust's watch-settings.json for enabled, everyMinutes and notify,
 * reconciled by useWatch on mount. The login item follows the watch switch and has no key of its own.
 */
export interface WatchSettings {
  enabled: boolean;
  everyMinutes: WatchInterval;
  notify: boolean;
}

export interface AppSettings {
  explainer: ExplainerSettings;
  profile: ExplainerProfile;
  onboarded: boolean;
  developer: DeveloperSettings;
  watch: WatchSettings;
  assistant: { automaticBriefings: boolean; automaticEmailReview: boolean };
}

export const SETTINGS_STORAGE_KEY = "talos.settings";

/** Longest model id accepted; a longer stored value falls back to the default. */
export const MAX_MODEL_ID_LENGTH = 64;

export const DEFAULT_SETTINGS: AppSettings = {
  explainer: {
    provider: "apple",
    aiEnabled: true,
    claudeModel: "claude-opus-5",
    ollamaModel: "llama3.1",
    chatgptModel: DEFAULT_CHATGPT_MODEL,
  },
  profile: {
    role: "individual",
    technical: "low",
    handlesClientData: false,
    laptopLeavesHome: true,
  },
  onboarded: false,
  developer: { enabled: false, showPlanExpanded: true },
  watch: { enabled: true, everyMinutes: 60, notify: true },
  assistant: { automaticBriefings: true, automaticEmailReview: false },
};

export const PROVIDERS = ["apple", "chatgpt", "claude_plan", "claude", "ollama", "local", "local_admin", "local_server"] as const satisfies readonly ExplainerProvider[];
/** Offered on the Connect screen. */
export const CONSUMER_PROVIDERS: readonly ExplainerProvider[] = ["apple", "chatgpt", "claude_plan", "local_admin", "local_server"];
/** Models on this Mac or the local network. They get the short prompt and no journal scope. */
export const LOCAL_PROVIDERS: readonly ExplainerProvider[] = ["apple", "local", "local_admin", "local_server"];
/** Only reachable in Developer mode. */
export const DEVELOPER_PROVIDERS: readonly ExplainerProvider[] = ["claude", "ollama"];

export function isDeveloperProvider(provider: ExplainerProvider): boolean {
  return DEVELOPER_PROVIDERS.includes(provider);
}

/** F4 (DESIGN-TIERS 2.7): the explainer the app uses. Unlicensed, any provider but On this Mac reads as On this Mac; other fields and the stored value are unchanged. The same object when nothing changes. */
export function effectiveExplainer(explainer: ExplainerSettings, licensed: boolean): ExplainerSettings {
  return providerEntitled(explainer.provider, licensed) ? explainer : { ...explainer, provider: "apple" };
}

const ROLES: readonly ExplainerProfile["role"][] = ["individual", "freelancer", "small_business"];
const TECHNICAL: readonly ExplainerProfile["technical"][] = ["low", "medium", "high"];

/** True when the AI switch is on and the provider can answer. */
export function aiUsable(settings: AppSettings, availability: AiAvailability | null): boolean {
  if (!settings.explainer.aiEnabled) return false;
  return availability === "available";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** Trims, caps the length and, when a pattern is given, checks a non-empty value against it. */
export function pickModelId(value: unknown, fallback: string, pattern?: RegExp): string {
  const id = typeof value === "string" ? value.trim() : fallback;
  if (id.length > MAX_MODEL_ID_LENGTH) return fallback;
  if (id.length === 0) return fallback;
  if (pattern !== undefined && !pattern.test(id)) return fallback;
  return id;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** A number from a closed list, else the fallback. */
export function pickNumber<T extends number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "number" && (allowed as readonly number[]).includes(value) ? (value as T) : fallback;
}

/** Every field falls back to its default, so an old or damaged value never breaks the app. */
export function parseSettings(raw: unknown): AppSettings {
  const root = isRecord(raw) ? raw : {};
  const explainer = isRecord(root["explainer"]) ? root["explainer"] : {};
  const profile = isRecord(root["profile"]) ? root["profile"] : {};
  const developer = isRecord(root["developer"]) ? root["developer"] : {};
  // A v0.3 value may still hold a guided block; the home is the chat for everyone, so it is ignored (DESIGN-SIMPLE section 1).
  // v0.3 stored no watch block; the watch defaults on.
  const watch = isRecord(root["watch"]) ? root["watch"] : {};
  const assistant = isRecord(root["assistant"]) ? root["assistant"] : {};
  const d = DEFAULT_SETTINGS;
  // v0.1 stored a top-level developerMode boolean.
  const developerEnabled = pickBoolean(developer["enabled"], pickBoolean(root["developerMode"], d.developer.enabled));
  const storedProvider = explainer["provider"];
  let aiEnabled = pickBoolean(explainer["aiEnabled"], d.explainer.aiEnabled);
  // v0.1 stored "none" for no AI; the switch carries that now.
  if (storedProvider === "none") aiEnabled = false;
  let provider: ExplainerProvider = pickEnum(storedProvider, PROVIDERS, d.explainer.provider);
  if (!developerEnabled && isDeveloperProvider(provider)) provider = "apple";
  return {
    explainer: {
      provider,
      aiEnabled,
      claudeModel: pickModelId(explainer["claudeModel"], d.explainer.claudeModel),
      ollamaModel: pickModelId(explainer["ollamaModel"], d.explainer.ollamaModel),
      chatgptModel: pickModelId(explainer["chatgptModel"], d.explainer.chatgptModel, CHATGPT_MODEL_PATTERN),
    },
    profile: {
      role: pickEnum(profile["role"], ROLES, d.profile.role),
      technical: pickEnum(profile["technical"], TECHNICAL, d.profile.technical),
      handlesClientData: pickBoolean(profile["handlesClientData"], d.profile.handlesClientData),
      laptopLeavesHome: pickBoolean(profile["laptopLeavesHome"], d.profile.laptopLeavesHome),
    },
    onboarded: pickBoolean(root["onboarded"], d.onboarded),
    developer: {
      enabled: developerEnabled,
      showPlanExpanded: pickBoolean(developer["showPlanExpanded"], d.developer.showPlanExpanded),
    },
    // An old value may still hold startAtLogin; it is dropped here, since the login item follows the watch switch.
    watch: {
      enabled: pickBoolean(watch["enabled"], d.watch.enabled),
      everyMinutes: pickNumber(watch["everyMinutes"], WATCH_INTERVALS, d.watch.everyMinutes),
      notify: pickBoolean(watch["notify"], d.watch.notify),
    },
    assistant: {
      automaticBriefings: pickBoolean(assistant["automaticBriefings"], d.assistant.automaticBriefings),
      automaticEmailReview: pickBoolean(assistant["automaticEmailReview"], d.assistant.automaticEmailReview),
    },
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSettings(): AppSettings {
  const store = storage();
  if (store === null) return parseSettings(null);
  let raw: unknown = null;
  try {
    const text = store.getItem(SETTINGS_STORAGE_KEY);
    raw = text === null ? null : JSON.parse(text);
  } catch {
    raw = null;
  }
  return parseSettings(raw);
}

export function saveSettings(settings: AppSettings): void {
  const store = storage();
  if (store === null) return;
  store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parseSettings(settings)));
}
