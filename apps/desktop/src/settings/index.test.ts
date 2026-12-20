import { beforeEach, describe, expect, it } from "vitest";
import {
  CONSUMER_PROVIDERS,
  DEFAULT_SETTINGS,
  DEVELOPER_PROVIDERS,
  MAX_MODEL_ID_LENGTH,
  PROVIDERS,
  SETTINGS_STORAGE_KEY,
  WATCH_INTERVALS,
  aiUsable,
  effectiveExplainer,
  isDeveloperProvider,
  loadSettings,
  parseSettings,
  pickModelId,
  pickNumber,
  saveSettings,
  type AppSettings,
} from "./index";

beforeEach(() => {
  localStorage.clear();
});

describe("settings defaults", () => {
  it("matches the contract", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      explainer: { provider: "apple", aiEnabled: true, claudeModel: "claude-opus-5", ollamaModel: "llama3.1", chatgptModel: "" },
      profile: { role: "individual", technical: "low", handlesClientData: false, laptopLeavesHome: true },
      onboarded: false,
      developer: { enabled: false, showPlanExpanded: true },
      watch: { enabled: true, everyMinutes: 60, notify: true },
      assistant: { automaticBriefings: true, automaticEmailReview: false },
    });
    expect(WATCH_INTERVALS).toEqual([15, 60, 240]);
  });

  it("loads the defaults when nothing is stored", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("lists the six providers in order and splits them by who may choose them", () => {
    expect(PROVIDERS).toEqual(["apple", "chatgpt", "claude_plan", "claude", "ollama", "local", "local_admin", "local_server"]);
    expect(CONSUMER_PROVIDERS).toEqual(["apple", "chatgpt", "claude_plan", "local_admin", "local_server"]);
    expect(DEVELOPER_PROVIDERS).toEqual(["claude", "ollama"]);
    for (const p of CONSUMER_PROVIDERS) expect(isDeveloperProvider(p)).toBe(false);
    for (const p of DEVELOPER_PROVIDERS) expect(isDeveloperProvider(p)).toBe(true);
  });
});

describe("settings round trip", () => {
  it("saves and loads the same value", () => {
    const next: AppSettings = {
      explainer: { provider: "claude", aiEnabled: false, claudeModel: "claude-sonnet-5", ollamaModel: "mistral", chatgptModel: "gpt-5" },
      profile: { role: "small_business", technical: "high", handlesClientData: true, laptopLeavesHome: false },
      onboarded: true,
      developer: { enabled: true, showPlanExpanded: false },
      watch: { enabled: false, everyMinutes: 15, notify: false },
      assistant: { automaticBriefings: false, automaticEmailReview: false },
    };
    saveSettings(next);
    expect(loadSettings()).toEqual(next);
  });

  it("stores only the supported top-level keys as JSON", () => {
    saveSettings(DEFAULT_SETTINGS);
    const raw = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? "null") as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(["assistant", "developer", "explainer", "onboarded", "profile", "watch"]);
    expect(JSON.stringify(raw)).not.toContain("apiKey");
  });
});

describe("tolerant parsing", () => {
  it("keeps the automatic briefing opt-out across saves and repairs malformed values", () => {
    expect(parseSettings({ assistant: { automaticBriefings: false } }).assistant.automaticBriefings).toBe(false);
    expect(parseSettings({ assistant: { automaticBriefings: "false" } }).assistant.automaticBriefings).toBe(true);
    expect(parseSettings({ assistant: null }).assistant.automaticBriefings).toBe(true);
    saveSettings({ ...DEFAULT_SETTINGS, assistant: { automaticBriefings: false, automaticEmailReview: false } });
    expect(loadSettings().assistant.automaticBriefings).toBe(false);
  });
  it("keeps automatic inbox review off by default and persists only its enabled preference", () => {
    expect(parseSettings({ assistant: { automaticEmailReview: true } }).assistant).toEqual({ automaticBriefings: true, automaticEmailReview: true });
    expect(parseSettings({ assistant: { automaticEmailReview: "true" } }).assistant.automaticEmailReview).toBe(false);
    saveSettings({ ...DEFAULT_SETTINGS, assistant: { ...DEFAULT_SETTINGS.assistant, automaticEmailReview: true } });
    const raw = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? "null") as { assistant: Record<string, unknown> };
    expect(raw.assistant).toEqual({ automaticBriefings: true, automaticEmailReview: true });
    expect(JSON.stringify(raw)).not.toMatch(/subject|sender|message|email body/i);
  });
  it("falls back to defaults on malformed JSON", () => {
    localStorage.setItem(SETTINGS_STORAGE_KEY, "{not json");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("falls back per field on an old or partial value", () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({
        explainer: { provider: "openai", assistant: "gemini", claudeModel: "" },
        profile: { role: "ceo" },
        onboarded: "yes",
        developerMode: "on",
      }),
    );
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("migrates a stored browser provider to apple", () => {
    expect(parseSettings({ explainer: { provider: "browser", assistant: "chatgpt" } }).explainer).toEqual(DEFAULT_SETTINGS.explainer);
  });

  it("migrates a stored none provider to apple with AI off", () => {
    const parsed = parseSettings({ explainer: { provider: "none" }, onboarded: true });
    expect(parsed.explainer.provider).toBe("apple");
    expect(parsed.explainer.aiEnabled).toBe(false);
    expect(parsed.onboarded).toBe(true);
  });

  it("migrates a stored developerMode boolean into developer.enabled", () => {
    expect(parseSettings({ developerMode: true }).developer).toEqual({ enabled: true, showPlanExpanded: true });
    expect(parseSettings({ developerMode: false }).developer.enabled).toBe(false);
    expect(parseSettings({ developerMode: true, developer: { enabled: false } }).developer.enabled).toBe(false);
  });

  it("falls back to apple when a Developer provider is stored without developer mode", () => {
    expect(parseSettings({ explainer: { provider: "claude" } }).explainer.provider).toBe("apple");
    expect(parseSettings({ explainer: { provider: "ollama" }, developer: { enabled: false } }).explainer.provider).toBe("apple");
    expect(parseSettings({ explainer: { provider: "ollama" }, developer: { enabled: true } }).explainer.provider).toBe("ollama");
    expect(parseSettings({ explainer: { provider: "claude" }, developerMode: true }).explainer.provider).toBe("claude");
  });

  it("keeps chatgpt and claude_plan with Developer mode off", () => {
    expect(parseSettings({ explainer: { provider: "chatgpt" } }).explainer.provider).toBe("chatgpt");
    expect(parseSettings({ explainer: { provider: "claude_plan" }, developer: { enabled: false } }).explainer.provider).toBe("claude_plan");
    expect(parseSettings({ explainer: { provider: "chatgpt" }, developer: { enabled: true } }).explainer.provider).toBe("chatgpt");
  });

  it("keeps valid fields while repairing the rest", () => {
    localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ explainer: { provider: "ollama" }, profile: { technical: "medium", laptopLeavesHome: false }, onboarded: true, developer: { enabled: true, showCommands: false } }),
    );
    expect(loadSettings()).toEqual({
      explainer: { provider: "ollama", aiEnabled: true, claudeModel: "claude-opus-5", ollamaModel: "llama3.1", chatgptModel: "" },
      profile: { role: "individual", technical: "medium", handlesClientData: false, laptopLeavesHome: false },
      onboarded: true,
      developer: { enabled: true, showPlanExpanded: true },
      watch: { enabled: true, everyMinutes: 60, notify: true },
      assistant: { automaticBriefings: true, automaticEmailReview: false },
    });
  });

  it("fills the watch block for a v0.3 value, repairs it field by field, and drops an old startAtLogin key", () => {
    expect(parseSettings({ onboarded: true }).watch).toEqual({ enabled: true, everyMinutes: 60, notify: true });
    expect(parseSettings({ watch: { enabled: false, everyMinutes: 15 } }).watch).toEqual({ enabled: false, everyMinutes: 15, notify: true });
    expect(parseSettings({ watch: { everyMinutes: 30, notify: "no" } }).watch).toEqual({ enabled: true, everyMinutes: 60, notify: true });
    expect(parseSettings({ watch: { everyMinutes: "60" } }).watch.everyMinutes).toBe(60);
    expect(parseSettings({ watch: { everyMinutes: 240 } }).watch.everyMinutes).toBe(240);
    expect(parseSettings({ watch: "on" }).watch).toEqual(DEFAULT_SETTINGS.watch);
    // The login item follows the watch switch (DESIGN-SIMPLE section 5); a stored startAtLogin is dropped whatever its value.
    for (const stored of [true, false, "yes"]) {
      const old = parseSettings({ watch: { enabled: true, startAtLogin: stored, everyMinutes: 15, notify: false } });
      expect(old.watch).toEqual({ enabled: true, everyMinutes: 15, notify: false });
      expect("startAtLogin" in old.watch).toBe(false);
    }
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ watch: { enabled: false, startAtLogin: true, everyMinutes: 60, notify: true } }));
    const loaded = loadSettings();
    expect(loaded.watch).toEqual({ enabled: false, everyMinutes: 60, notify: true });
    saveSettings(loaded);
    expect(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? "null")).not.toHaveProperty("watch.startAtLogin");
  });

  it("pickNumber keeps only a number from the list", () => {
    expect(pickNumber(15, WATCH_INTERVALS, 60)).toBe(15);
    expect(pickNumber(16, WATCH_INTERVALS, 60)).toBe(60);
    expect(pickNumber("15", WATCH_INTERVALS, 60)).toBe(60);
    expect(pickNumber(null, [1, 2], 2)).toBe(2);
  });

  it("ignores a stored guided block (DESIGN-SIMPLE section 1: the chat is the home for everyone)", () => {
    const parsed = parseSettings({ guided: { home: false, autoScan: false, chatHome: false }, onboarded: true });
    expect("guided" in parsed).toBe(false);
    expect(parsed).toEqual({ ...DEFAULT_SETTINGS, onboarded: true });
  });

  it("drops unknown keys and non-object shapes", () => {
    expect(parseSettings("string")).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings([1, 2])).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ explainer: "claude", extra: true })).toEqual(DEFAULT_SETTINGS);
  });

  it("trims model ids", () => {
    expect(parseSettings({ explainer: { claudeModel: "  claude-sonnet-5  " } }).explainer.claudeModel).toBe("claude-sonnet-5");
  });

  it("falls back to the default model when a stored id is longer than the cap", () => {
    const long = "claude-" + "a".repeat(MAX_MODEL_ID_LENGTH);
    const parsed = parseSettings({ explainer: { claudeModel: long, ollamaModel: "b".repeat(MAX_MODEL_ID_LENGTH + 1) } });
    expect(parsed.explainer.claudeModel).toBe(DEFAULT_SETTINGS.explainer.claudeModel);
    expect(parsed.explainer.ollamaModel).toBe(DEFAULT_SETTINGS.explainer.ollamaModel);
    expect(parseSettings({ explainer: { ollamaModel: "b".repeat(MAX_MODEL_ID_LENGTH) } }).explainer.ollamaModel).toHaveLength(MAX_MODEL_ID_LENGTH);
  });

  it("accepts an empty chatgptModel and rejects one outside the pattern", () => {
    expect(parseSettings({ explainer: { chatgptModel: "" } }).explainer.chatgptModel).toBe("");
    expect(parseSettings({ explainer: { chatgptModel: "  " } }).explainer.chatgptModel).toBe("");
    expect(parseSettings({ explainer: { chatgptModel: " gpt-5.1 " } }).explainer.chatgptModel).toBe("gpt-5.1");
    expect(parseSettings({ explainer: { chatgptModel: "GPT 5" } }).explainer.chatgptModel).toBe("");
    expect(parseSettings({ explainer: { chatgptModel: 7 } }).explainer.chatgptModel).toBe("");
    expect(parseSettings({ explainer: { chatgptModel: "a".repeat(MAX_MODEL_ID_LENGTH + 1) } }).explainer.chatgptModel).toBe("");
  });

  it("pickModelId checks the length and, for a non-empty value, the pattern", () => {
    expect(pickModelId("x", "d")).toBe("x");
    expect(pickModelId("", "d")).toBe("d");
    expect(pickModelId("", "")).toBe("");
    expect(pickModelId("ab", "", /^a$/)).toBe("");
    expect(pickModelId("a", "", /^a$/)).toBe("a");
    expect(pickModelId(null, "d", /^a$/)).toBe("d");
  });
});

describe("aiUsable", () => {
  it("is false when the switch is off, whatever the availability", () => {
    const off = parseSettings({ explainer: { aiEnabled: false } });
    expect(aiUsable(off, "available")).toBe(false);
  });

  it("needs an available on-device model for the apple provider", () => {
    expect(aiUsable(DEFAULT_SETTINGS, "available")).toBe(true);
    expect(aiUsable(DEFAULT_SETTINGS, "model_not_ready")).toBe(false);
    expect(aiUsable(DEFAULT_SETTINGS, null)).toBe(false);
  });

  it("requires the local model to be available even in Developer mode", () => {
    const dev = parseSettings({ explainer: { provider: "ollama" }, developer: { enabled: true } });
    expect(aiUsable(dev, null)).toBe(false);
    expect(aiUsable(dev, "provider_unavailable")).toBe(false);
    expect(aiUsable(dev, "available")).toBe(true);
  });

  it("needs an available probe for chatgpt and claude_plan, even in Developer mode", () => {
    for (const provider of ["chatgpt", "claude_plan"] as const) {
      const plain = parseSettings({ explainer: { provider } });
      const dev = parseSettings({ explainer: { provider }, developer: { enabled: true } });
      expect(aiUsable(plain, "available")).toBe(true);
      expect(aiUsable(plain, "not_connected")).toBe(false);
      expect(aiUsable(plain, null)).toBe(false);
      expect(aiUsable(dev, null)).toBe(false);
      expect(aiUsable(dev, "needs_sign_in")).toBe(false);
      expect(aiUsable(dev, "available")).toBe(true);
    }
  });
});

/* DESIGN-TIERS 2.7: the explainer the app uses. */
describe("effectiveExplainer", () => {
  it("reads On this Mac for every remote or developer provider unlicensed, and keeps the rest of the explainer", () => {
    for (const provider of PROVIDERS) {
      const stored = { ...DEFAULT_SETTINGS.explainer, provider, aiEnabled: false };
      const free = effectiveExplainer(stored, false);
      expect(free.provider, provider).toBe(provider === "local_admin" || provider === "local_server" ? provider : "apple");
      expect(free.aiEnabled).toBe(false);
      expect(free.claudeModel).toBe(stored.claudeModel);
      expect(stored.provider).toBe(provider);
    }
  });

  it("keeps the same object licensed, and for On this Mac unlicensed", () => {
    for (const provider of PROVIDERS) {
      const stored = { ...DEFAULT_SETTINGS.explainer, provider };
      expect(effectiveExplainer(stored, true)).toBe(stored);
    }
    const apple = { ...DEFAULT_SETTINGS.explainer, provider: "apple" as const };
    expect(effectiveExplainer(apple, false)).toBe(apple);
  });
});
