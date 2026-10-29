// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEV_MACHINE, EMPTY_GUIDED_MEMORY, MACOS_CATALOG, WATCH_REPORT_ID, buildGuidedPlan, evaluate, nextAction } from "@talos/core";
import type { LicenseState, WatchItem, WatchOpenScreen, WatchState } from "@talos/core";
import type { FixingPhase, ScanState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import { fakeAdapters, fakePlan, fakeWatchPort, fakeWatchState, noExplainer } from "./testing";
import { scriptedExplainer } from "../chat/testing";
import { DEFAULT_SETTINGS } from "../settings";
import { FISHY, WATCH_SETTINGS } from "../guided/copy";
import { resetLaunchGuard } from "../guided/timing";
import type { LaunchLicence } from "./launch-licence";

// The provider the settings mock reads; the not-connected test swaps in ChatGPT with developer mode off. onboarded false draws the first run.
const providerFlags = vi.hoisted(() => ({ provider: "claude" as "claude" | "chatgpt", developer: true, onboarded: true }));
// The recovery test makes the finding screen throw; every other test gets the real one.
const throwFlags = vi.hoisted(() => ({ finding: false }));
const trayTaskState = vi.hoisted(() => ({ listener: null as ((task: "search_security_history" | "check_email") => void) | null }));

const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
const ACT_ITEM: WatchItem = {
  signalId: "sig.persistence_new",
  kind: "persistence",
  severity: "high",
  points: 6,
  change: "appeared",
  changedAt: "2026-10-17T13:32:00.000Z",
  gated: false,
  snoozedUntil: null,
  hasStartupEntry: true,
  isListener: false,
  actionIds: ["act.disconnect_network"],
  modelSentence: null,
  modelProvider: null,
};
// What status() answers; tests swap it before rendering. The watch:open and main:shown listeners are captured so a test can emit.
let watchState: WatchState = fakeWatchState();
let openListener: ((event: { screen: WatchOpenScreen; question?: string }) => void) | null = null;
let shownListener: ((event: { screen: WatchOpenScreen }) => void) | null = null;
const watch = fakeWatchPort({
  status: vi.fn(async () => watchState),
  onOpen: vi.fn((listener: (event: { screen: WatchOpenScreen; question?: string }) => void) => {
    openListener = listener;
    return () => {
      openListener = null;
    };
  }),
  onShown: vi.fn((listener: (event: { screen: WatchOpenScreen }) => void) => {
    shownListener = listener;
    return () => {
      shownListener = null;
    };
  }),
});
const adapters = fakeAdapters({
  reports: { saveLast: vi.fn(async () => undefined), loadLast: vi.fn(async () => report) },
  watch,
});

vi.mock("../adapters", () => ({ createAdapters: () => adapters }));
vi.mock("../adapters/tauri-tray-task", () => ({
  TauriTrayTaskAdapter: class {
    onTask(listener: (task: "search_security_history" | "check_email") => void) {
      trayTaskState.listener = listener;
      return () => { trayTaskState.listener = null; };
    }
  },
}));
// The finding screen stands in for any expert screen that throws while rendering, behind a flag.
vi.mock("../screens/FindingDetail", async (importOriginal) => {
  const original = await importOriginal<typeof import("../screens/FindingDetail")>();
  return {
    ...original,
    FindingDetail: (props: Parameters<typeof original.FindingDetail>[0]) => {
      if (throwFlags.finding) throw new Error("boom");
      return createElement(original.FindingDetail, props);
    },
  };
});
vi.mock("../settings", async (importOriginal) => {
  const original = await importOriginal<typeof import("../settings")>();
  return {
    ...original,
    // Developer mode with Claude makes the Chat row show without an on-device probe.
    loadSettings: () => ({
      ...original.DEFAULT_SETTINGS,
      onboarded: providerFlags.onboarded,
      explainer: { ...original.DEFAULT_SETTINGS.explainer, provider: providerFlags.provider },
      developer: { ...original.DEFAULT_SETTINGS.developer, enabled: providerFlags.developer },
    }),
    saveSettings: vi.fn(),
  };
});

const VALID: LicenseState = {
  status: "valid",
  payload: { v: 1, lid: "L", product: "talos-desktop", plan: "personal", seats: 1, issuedAt: "2026-01-01", updatesUntil: "2027-01-01", tag: "abcd1234" },
};
const GOOD_KEY = `TL1.${"a".repeat(24)}.${"b".repeat(64)}`;

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.mocked(watch.setProfile).mockClear();
  vi.mocked(watch.requestNotifyPermission).mockClear();
  vi.mocked(adapters.license.current).mockReset().mockResolvedValue({ status: "none" });
  vi.mocked(adapters.license.install).mockReset().mockResolvedValue({ status: "invalid", reason: "format" });
  watchState = fakeWatchState();
  vi.mocked(adapters.createExplainer).mockReset().mockResolvedValue(noExplainer);
  providerFlags.provider = "claude";
  providerFlags.developer = true;
  providerFlags.onboarded = true;
  throwFlags.finding = false;
  trayTaskState.listener = null;
  delete window.__talosDemoPace;
});

// P0 (DESIGN-SIMPLE section 1): the home is the chat column for everyone and the launch check-up runs on every open; pace 0 collapses the reveal.
beforeEach(() => {
  window.__talosDemoPace = 0;
  armLaunchScan();
});

/** The 60 s launch guard cleared and the collect count at zero. */
function armLaunchScan(): void {
  resetLaunchGuard();
  vi.mocked(adapters.systemState.collect).mockClear();
}

/** Renders App; a launchLicence stands in for main.tsx's read before the first render. */
async function boot(launchLicence?: LaunchLicence): Promise<void> {
  const { default: App } = await import("../App");
  render(launchLicence === undefined ? createElement(App) : createElement(App, { launchLicence }));
}

/** The panel foot's "Full check-up" link is the way into the Overview (DESIGN-HOME-V2 section 2); the panel lands once the launch check-up has. */
function detailsLink(): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>(".panel button.guided-link")].find((b) => b.textContent === "Full check-up") ?? null;
}

async function openOverview(): Promise<void> {
  await waitFor(() => expect(detailsLink()).toBeTruthy(), { timeout: 5000 });
  fireEvent.click(detailsLink() as HTMLButtonElement);
  await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
}

/** Persistent Settings destination. Disabled while a check runs. */
function settingsNav(): HTMLButtonElement | null {
  return document.querySelector('header.title-strip nav.app-navigation button[aria-label="Settings"]');
}

async function openSettings(): Promise<void> {
  // Wait for the home or a security screen before opening Settings.
  await waitFor(() => expect(document.querySelector(".chat-composer, main.screen-host")).toBeTruthy(), { timeout: 5000 });
  await waitFor(() => expect(settingsNav()).toBeTruthy());
  fireEvent.click(settingsNav() as HTMLButtonElement);
  await waitFor(() => expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy());
}

async function openAiControls(): Promise<void> {
  const button = document.querySelector("header .workspace-status-bar button") as HTMLButtonElement;
  expect(button).toBeTruthy(); fireEvent.click(button);
  await screen.findByRole("switch", { name: "Explain things with my AI" });
}

/** The Overview's own way into the list: the permanent "All checks" link under the score card. */
async function openList(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "All checks" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "All checks" })).toBeTruthy());
}

/** The last profile pushed to the watch: [profile, ai, licensed, accepted, next]. */
function lastProfile(): readonly unknown[] {
  return vi.mocked(watch.setProfile).mock.lastCall ?? [];
}

describe("App", () => {
  it("boots onto the home, runs the launch check-up and lands the chat; the opening's Details opens the Overview with the free fixes; no sidebar on either", async () => {
    await boot();
    expect(document.querySelector(".guided-shell")).toBeTruthy();
    expect(document.querySelector("aside.sidebar")).toBeNull();
    expect(document.querySelector(".panel[data-view='ready']")).toBeNull();
    await waitFor(() => expect(document.querySelector(".panel[data-view='result']")).toBeTruthy(), { timeout: 5000 });
    expect(document.querySelector(".guided-chat")).toBeTruthy();
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
    const panelIds = Array.from(document.querySelectorAll(".panel .rows li[data-rule-id]")).map((n) => n.getAttribute("data-rule-id"));
    await openOverview();
    expect(adapters.reports.loadLast).toHaveBeenCalled();
    expect(adapters.license.current).toHaveBeenCalled();
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(document.querySelector("aside.sidebar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rescan" })).toBeNull();
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Home");
    // The Overview's To fix draws the panel's rows: free, the disk alone, the rest as one count line on both (DESIGN-TIERS 1.1, 1.4).
    const toFixIds = Array.from(document.querySelectorAll('section[aria-labelledby="to-fix"] .finding-card')).map((n) => n.getAttribute("data-rule-id"));
    expect(panelIds).toEqual(["TL-MAC-001"]);
    expect(toFixIds).toEqual(panelIds);
  });

  /* DESIGN-HOME-V2 section 1: the first run, the diagnosing and the stopped panels are the home's own phases; the chat sits beside them from the start. */
  it("a fresh install draws Check my Mac and no gear; the press saves onboarded and starts the check", async () => {
    providerFlags.onboarded = false;
    const { saveSettings } = await import("../settings");
    await boot();
    await act(async () => undefined);
    expect(document.querySelector(".panel[data-view='ready']")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Check my Mac" })).toBeTruthy();
    expect(settingsNav()).toBeNull();
    expect(document.querySelector("button.toolbar-back")).toBeNull();
    expect(document.querySelector(".pane-chat .guided-chat")).toBeTruthy();
    expect(adapters.systemState.collect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check my Mac" }));
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ onboarded: true }));
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector(".panel[data-view='result']")).toBeTruthy(), { timeout: 5000 });
  });

  it("announces measured collection once and keeps Stop and navigation available", async () => {
    vi.mocked(adapters.systemState.collect).mockImplementationOnce(() => new Promise(() => undefined));
    await boot();
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector(".panel[data-view='diagnosing']")).toBeTruthy());
    // The chat's diagnosing turn is not read out; the panel's progress line is the one status while the check runs (the trailing space is the status toggle).
    await waitFor(() => expect(document.querySelector(".startup-check-progress > p:first-child")?.textContent?.trim()).toBe("Checking your Mac settings. 0 of 17 areas complete."));
    expect(document.querySelectorAll(".startup-check-progress[role='status']")).toHaveLength(1);
    expect(document.querySelector(".chat-status")?.textContent).not.toMatch(/Checking your Mac\. \d+ of/);
    expect(document.querySelector(".guided-strip-actions button[title='Stop']")).toBeTruthy();
    expect(settingsNav()?.disabled).toBe(false);
    expect(document.querySelector(".panel .button-primary")).toBeNull();
  });

  it("Stop returns to a check action and enables navigation", async () => {
    vi.mocked(adapters.systemState.collect).mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("cancelled"), { kind: "cancelled" })), 400)));
    await boot();
    await waitFor(() => expect(document.querySelector(".guided-strip-actions button[title='Stop']")).toBeTruthy());
    fireEvent.click(document.querySelector(".guided-strip-actions button[title='Stop']") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".panel[data-view='ready']")).toBeTruthy(), { timeout: 5000 });
    expect(document.querySelector("h1.panel-title")?.textContent).toBe("I stopped before the end.");
    expect(screen.getByRole("button", { name: "Start again" })).toBeTruthy();
    expect(settingsNav()).toBeTruthy();
  });

  it("leaves focus alone on launch, so nothing is drawn with a focus ring; a screen reached from the home focuses its heading", async () => {
    await boot();
    expect(document.activeElement).toBe(document.body);
    await openOverview();
    await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  });

  it("moves focus to the new screen's heading when opening a finding, and back to the card on Back", async () => {
    await boot();
    await openOverview();
    const card = document.querySelector(".finding-card") as HTMLElement;
    const ruleId = card.getAttribute("data-rule-id");
    const link = card.querySelector("a.finding-card-title") as HTMLAnchorElement;
    const title = link.textContent;
    link.focus();
    fireEvent.click(link);
    await waitFor(() => expect(document.querySelector("button.toolbar-back")).toBeTruthy());
    // The strip's Back names where it leads; the page head draws none of its own.
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Full check-up");
    expect(document.querySelector("main .toolbar-back")).toBeNull();
    expect(document.activeElement?.tagName).toBe("H1");
    expect(document.activeElement?.textContent).toBe(title);
    fireEvent.click(document.querySelector("button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    expect(document.activeElement?.classList.contains("finding-card-title")).toBe(true);
    expect(document.activeElement?.closest(".finding-card")?.getAttribute("data-rule-id")).toBe(ruleId);
  });

  it("keeps labelled Settings navigation across Guide, security checks and settings, with contextual Back", async () => {
    await boot();
    await waitFor(() => expect(detailsLink()).toBeTruthy(), { timeout: 5000 });
    expect(settingsNav()).toBeTruthy();
    expect(settingsNav()?.getAttribute("aria-label")).toBe("Settings");
    expect(settingsNav()?.getAttribute("title")).toBe("Settings");
    await openOverview();
    expect(settingsNav()).toBeTruthy();
    fireEvent.click(document.querySelector("a.finding-card-title") as HTMLAnchorElement);
    await waitFor(() => expect(document.querySelector("button.toolbar-back")).toBeTruthy());
    expect(settingsNav()).toBeTruthy();
    expect(document.querySelector("aside.sidebar")).toBeNull();
    await openSettings();
    expect(settingsNav()?.getAttribute("aria-current")).toBe("page");
    expect(document.querySelector("aside.sidebar")).toBeNull();
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to The issue");
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(settingsNav()).toBeTruthy());
  });

  it("Settings offers a Full Disk Access restart even when no native focus event returns", async () => {
    const caps = vi.spyOn(adapters.systemState, "capabilities").mockResolvedValue({ fullDiskAccess: false, automation: "granted", bundled: true });
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const restart = vi.spyOn(adapters, "restart").mockResolvedValue();
    try {
      await boot();
      await openSettings();
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole("button", { name: "Open Full Disk Access" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      expect(screen.getByText("Not granted")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Quit and reopen" }));
      expect(restart).toHaveBeenCalledOnce();
    } finally {
      cleanup();
      vi.useRealTimers();
      caps.mockRestore();
      focus.mockRestore();
      restart.mockRestore();
    }
  });

  it("Settings refreshes the access status after opening System Settings and receiving a grant", async () => {
    const caps = vi.spyOn(adapters.systemState, "capabilities").mockResolvedValue({ fullDiskAccess: false, automation: "granted", bundled: true });
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      await boot();
      await openSettings();
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole("button", { name: "Open Full Disk Access" }));
      caps.mockResolvedValue({ fullDiskAccess: true, automation: "granted", bundled: true });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      const row = screen.getByText("Full Disk Access").closest(".setting-row") as HTMLElement;
      expect(within(row).getByText("Granted")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Open Full Disk Access" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Quit and reopen" })).toBeNull();
    } finally {
      cleanup();
      vi.useRealTimers();
      caps.mockRestore();
      focus.mockRestore();
    }
  });

  it("keeps navigation and Stop available while the launch check-up collects", async () => {
    vi.mocked(adapters.systemState.collect).mockImplementationOnce(() => new Promise(() => undefined));
    await boot();
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector(".guided-strip-actions button[title='Stop']")).toBeTruthy());
    expect(settingsNav()?.disabled).toBe(false);
    expect(document.querySelector("aside.sidebar")).toBeNull();
    fireEvent.click(settingsNav()!);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Stop check" })).toBeTruthy();
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
  });

  it("names the home in Back from a finding opened off a chat card, and returns focus to the chat's heading", async () => {
    // 014 is drawn by name in the free version; a hidden rule such as 026 would land no card.
    const scripted = scriptedExplainer({ result: { ok: true, value: { reply: "The disk matters.", relatedRuleIds: ["TL-MAC-014"], outsideScope: false, intents: [], locked: [] } } });
    vi.mocked(adapters.createExplainer).mockResolvedValue(scripted.port);
    await boot();
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy(), { timeout: 4000 });
    // One typed turn: the scripted reply names a related rule, which lands as a Details card.
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Why does the disk matter?" } });
    fireEvent.submit(document.querySelector(".chat-composer form, form.chat-composer") as HTMLFormElement);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Details: / })).toBeTruthy(), { timeout: 4000 });
    // The related row promotes to a card; the card's Details opens the finding.
    fireEvent.click(screen.getByRole("button", { name: /^Details: / }));
    await waitFor(() => expect(document.querySelector(".chat-card[data-kind='details']")).toBeTruthy());
    fireEvent.click(within(document.querySelector(".chat-card[data-kind='details']") as HTMLElement).getByRole("button", { name: "Details" }));
    await waitFor(() => expect(document.querySelector("header.title-strip button.toolbar-back")).toBeTruthy());
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Home");
    expect(document.querySelector("main .toolbar-back")).toBeNull();
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    expect(document.querySelector("button.toolbar-back")).toBeNull();
    // The chat's hidden heading is an h2 (the band's title is the home's one h1) and reads the pane's name.
    expect(document.activeElement?.tagName).toBe("H2");
    expect(document.activeElement?.textContent).toBe("Ask Talos");
  });

  /* CHAT region (C1): the chat lives above the routes, so a turn in flight outlives a visit to Settings. */
  it("a chat turn streams on while Settings is open, and the whole reply is there on return with no stopped line", async () => {
    const scripted = scriptedExplainer({ hold: true, result: { ok: true, value: { reply: "The disk matters while you are away.", relatedRuleIds: [], outsideScope: false, intents: [], locked: [] } } });
    vi.mocked(adapters.createExplainer).mockResolvedValue(scripted.port);
    await boot();
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy(), { timeout: 4000 });
    await waitFor(() => expect(document.querySelector(".panel[data-view='result']")).toBeTruthy(), { timeout: 5000 });
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "Why does the disk matter?" } });
    fireEvent.submit(document.querySelector(".chat-composer form, form.chat-composer") as HTMLFormElement);
    await waitFor(() => expect(scripted.calls).toHaveLength(1));
    await openSettings();
    await act(async () => {
      scripted.settle();
      await Promise.resolve();
    });
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    await waitFor(() => expect(document.querySelector(".guided-chat")?.textContent).toContain("The disk matters while you are away."));
    expect(document.querySelector(".chat-person-meta")).toBeNull();
    expect(scripted.calls).toHaveLength(1);
  });

  /* AI presence region (C7): the readings and the resident chat process go with the connection. */
  it("workspace Disconnect clears the readings once and ends the provider's chat process", async () => {
    // Licensed, as main.tsx reads it before the first render: unlicensed the stored ChatGPT is not in use and Your AI shows On this Mac (DESIGN-TIERS 1.6).
    vi.mocked(adapters.license.current).mockResolvedValue(VALID);
    providerFlags.provider = "chatgpt";
    const off = vi.fn(async () => undefined);
    const scripted = scriptedExplainer();
    vi.mocked(adapters.createExplainer).mockResolvedValue({ ...scripted.port, off });
    vi.mocked(adapters.briefs.clear).mockClear();
    await boot({ state: VALID, read: true });
    await openAiControls();
    const disconnect = await waitFor(() => screen.getByRole("button", { name: "Disconnect" }));
    off.mockClear();
    fireEvent.click(disconnect);
    await waitFor(() => expect(adapters.briefs.clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(off).toHaveBeenCalledTimes(1));
  });

  it("turning the AI switch off clears the readings once and ends the chat process; so does choosing another provider", async () => {
    // Licensed, as main.tsx reads it before the first render: unlicensed the Claude API key and ChatGPT both read as On this Mac, so choosing changes nothing in use (DESIGN-TIERS 2.7).
    vi.mocked(adapters.license.current).mockResolvedValue(VALID);
    const off = vi.fn(async () => undefined);
    const scripted = scriptedExplainer();
    vi.mocked(adapters.createExplainer).mockResolvedValue({ ...scripted.port, off });
    vi.mocked(adapters.briefs.clear).mockClear();
    await boot({ state: VALID, read: true });
    await openSettings();
    const advanced = document.getElementById("advanced-settings") as HTMLDetailsElement;
    advanced.open = true;
    fireEvent(advanced, new Event("toggle"));
    off.mockClear();
    fireEvent.click(screen.getByRole("radio", { name: "ChatGPT" }));
    await waitFor(() => expect(adapters.briefs.clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(off).toHaveBeenCalledTimes(1));
    vi.mocked(adapters.briefs.clear).mockClear();
    off.mockClear();
    await openAiControls();
    fireEvent.click(screen.getByRole("switch", { name: "Explain things with my AI" }));
    await waitFor(() => expect(adapters.briefs.clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(off).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(adapters.briefs.clear).toHaveBeenCalledTimes(1);
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("focuses the card on Back, but the heading when the list is reached afresh from the Overview", async () => {
    // Licensed, so the high filter draws cards; free draws them as a count (DESIGN-TIERS 1.4).
    vi.mocked(adapters.license.current).mockResolvedValue(VALID);
    await boot();
    await openOverview();
    await openList();
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "high" } });
    fireEvent.click(document.querySelector("a.finding-card-title") as HTMLAnchorElement);
    await waitFor(() => expect(document.querySelector("button.toolbar-back")).toBeTruthy());
    fireEvent.click(document.querySelector("button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(screen.getByRole("heading", { name: "All checks" })).toBeTruthy());
    expect(document.activeElement?.classList.contains("finding-card-title")).toBe(true);
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "critical" } });
    fireEvent.click(document.querySelector("a.finding-card-title") as HTMLAnchorElement);
    await waitFor(() => expect(document.querySelector("button.toolbar-back")).toBeTruthy());
    fireEvent.click(document.querySelector("button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(screen.getByRole("heading", { name: "All checks" })).toBeTruthy());
    fireEvent.click(document.querySelector("button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    await openList();
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("the expert screens sit over the home: Back from the Overview lands on the home with its transcript, and no Rescan is offered", async () => {
    await boot();
    await openOverview();
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Home");
    expect(document.querySelector(".top-actions")).toBeNull();
    expect(screen.queryByRole("button", { name: "Rescan" })).toBeNull();
    await openList();
    expect(screen.queryByRole("button", { name: "Rescan" })).toBeNull();
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    expect(detailsLink()).toBeTruthy();
    expect(document.querySelector("button.toolbar-back")).toBeNull();
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
  });

  it("keeps the Findings filters when a finding is opened and closed, and clears them on a fresh visit", async () => {
    vi.mocked(adapters.license.current).mockResolvedValue(VALID);
    await boot();
    await openOverview();
    await openList();
    const all = document.querySelectorAll(".finding-card").length;
    fireEvent.change(screen.getByLabelText("Severity"), { target: { value: "high" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "network" } });
    const filtered = document.querySelectorAll(".finding-card").length;
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThan(all);
    fireEvent.click(document.querySelector("a.finding-card-title") as HTMLAnchorElement);
    await waitFor(() => expect(document.querySelector("button.toolbar-back")).toBeTruthy());
    fireEvent.click(document.querySelector("button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(screen.getByRole("heading", { name: "All checks" })).toBeTruthy());
    expect((screen.getByLabelText("Severity") as HTMLSelectElement).value).toBe("high");
    expect((screen.getByLabelText("Category") as HTMLSelectElement).value).toBe("network");
    expect(document.querySelectorAll(".finding-card").length).toBe(filtered);
    fireEvent.click(document.querySelector("header.title-strip button.toolbar-back") as HTMLButtonElement);
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    await openList();
    expect((screen.getByLabelText("Severity") as HTMLSelectElement).value).toBe("all");
    expect(document.querySelectorAll(".finding-card").length).toBe(all);
  });

  it("shows a recovery card instead of a blank window when a screen throws, and recovers on the next route", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await boot();
      await openOverview();
      throwFlags.finding = true;
      fireEvent.click(document.querySelector("a.finding-card-title") as HTMLAnchorElement);
      const heading = await screen.findByRole("heading", { name: "This screen could not be shown" });
      expect(document.activeElement).toBe(heading);
      expect(screen.getByText(/Something went wrong while drawing this screen/)).toBeTruthy();
      expect(document.querySelector("aside.sidebar")).toBeNull();
      expect(screen.getByRole("button", { name: "Rescan" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
      await waitFor(() => expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy());
      expect(screen.queryByText("This screen could not be shown")).toBeNull();
    } finally {
      quiet.mockRestore();
    }
  });

  it("mounts the watch controller: status() once, the profile pushed with the AI choice, and no setter on its own", async () => {
    await boot();
    await waitFor(() => expect(watch.setProfile).toHaveBeenCalled());
    expect(watch.status).toHaveBeenCalled();
    // Developer mode with the Claude API provider stored: without a licence the provider in use is On this Mac, so the watch's AI is Apple's (DESIGN-TIERS 2.7). No licence: false.
    // The fifth argument is null until the launch check-up lands a plan (the case below covers the row).
    expect(watch.setProfile).toHaveBeenCalledWith(expect.objectContaining({ role: "individual" }), { enabled: true, provider: "apple" }, false, [], null);
    expect(watch.setEnabled).not.toHaveBeenCalled();
    expect(watch.setInterval).not.toHaveBeenCalled();
    expect(watch.setNotify).not.toHaveBeenCalled();
    expect(watch.requestNotifyPermission).not.toHaveBeenCalled();
    expect(openListener).not.toBeNull();
  });

  it("pushes the gate only once the licence is read: true for a valid licence, nothing while the read is pending, nothing when it rejects", async () => {
    let resolve: (state: LicenseState) => void = () => undefined;
    vi.mocked(adapters.license.current).mockImplementationOnce(() => new Promise<LicenseState>((r) => (resolve = r)));
    await boot();
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await act(async () => undefined);
    expect(watch.setProfile).not.toHaveBeenCalled();
    await act(async () => resolve(VALID));
    await waitFor(() => expect(watch.setProfile).toHaveBeenCalledTimes(1));
    expect(lastProfile()[0]).toEqual(expect.objectContaining({ role: "individual" }));
    expect(lastProfile()[1]).toEqual({ enabled: false, provider: null });
    expect(lastProfile()[2]).toBe(true);
    expect(lastProfile()[3]).toEqual([]);
    expect(watch.requestNotifyPermission).not.toHaveBeenCalled();
    cleanup();
    vi.mocked(watch.setProfile).mockClear();
    vi.mocked(adapters.license.current).mockRejectedValueOnce("command_failed");
    armLaunchScan();
    await boot();
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await act(async () => undefined);
    expect(watch.setProfile).not.toHaveBeenCalled();
  });

  it("the paste that licenses asks for notification permission once, a second paste does not, and a boot with a licence never does", async () => {
    vi.mocked(adapters.license.install).mockResolvedValue(VALID);
    await boot();
    await waitFor(() => expect(watch.setProfile).toHaveBeenCalledWith(expect.anything(), expect.anything(), false, [], null));
    expect(watch.requestNotifyPermission).not.toHaveBeenCalled();
    await openSettings();
    expect(document.getElementById("watch-heading")).toBeNull();
    const paste = async () => {
      const input = screen.getByLabelText("Licence key") as HTMLInputElement;
      fireEvent.change(input, { target: { value: GOOD_KEY } });
      fireEvent.click(screen.getByRole("button", { name: "Activate" }));
      await waitFor(() => expect(screen.queryByLabelText("Licence key")).toBeNull());
    };
    await paste();
    await waitFor(() => expect(watch.requestNotifyPermission).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(lastProfile()[2]).toBe(true));
    expect(JSON.parse(localStorage.getItem("talos.watch") ?? "{}").notifyAskedAt).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.getByLabelText("Licence key")).toBeTruthy());
    await waitFor(() => expect(lastProfile()[2]).toBe(false));
    await paste();
    await act(async () => undefined);
    expect(watch.requestNotifyPermission).toHaveBeenCalledTimes(1);
  });

  /* DESIGN-TIERS 2.7: the explainer in use follows the licence; the stored choice is kept. */
  it("boots unlicensed with ChatGPT stored on the Apple port and keeps ChatGPT stored", async () => {
    providerFlags.provider = "chatgpt";
    providerFlags.developer = false;
    const { saveSettings } = await import("../settings");
    vi.mocked(saveSettings).mockClear();
    await boot();
    await waitFor(() => expect(adapters.createExplainer).toHaveBeenCalled());
    for (const [explainer] of vi.mocked(adapters.createExplainer).mock.calls) expect(explainer.provider).toBe("apple");
    // Nothing writes On this Mac over the stored choice.
    for (const [saved] of vi.mocked(saveSettings).mock.calls) expect(saved.explainer.provider).toBe("chatgpt");
  });

  it("a licensed launch with ChatGPT stored does not clear the readings", async () => {
    providerFlags.provider = "chatgpt";
    providerFlags.developer = false;
    vi.mocked(adapters.briefs.clear).mockClear();
    await boot({ state: VALID, read: true });
    await waitFor(() => expect(adapters.createExplainer).toHaveBeenCalled());
    await act(async () => undefined);
    expect(adapters.briefs.clear).not.toHaveBeenCalled();
    for (const [explainer] of vi.mocked(adapters.createExplainer).mock.calls) expect(explainer.provider).toBe("chatgpt");
  });

  it("a launch read that failed mounts free and never pushes licensed false to the watch", async () => {
    const { default: App } = await import("../App");
    render(createElement(App, { launchLicence: { state: { status: "none" }, read: false } }));
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await waitFor(() => expect(adapters.license.current).toHaveBeenCalled());
    await act(async () => undefined);
    // The read after mount answers none here; only that resolved read may push, and it says false.
    for (const call of vi.mocked(watch.setProfile).mock.calls) expect(call[2]).toBe(false);
    cleanup();
    vi.mocked(watch.setProfile).mockClear();
    vi.mocked(adapters.license.current).mockReset().mockRejectedValue("command_failed");
    armLaunchScan();
    render(createElement(App, { launchLicence: { state: { status: "none" }, read: false } }));
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await act(async () => undefined);
    expect(watch.setProfile).not.toHaveBeenCalled();
  });

  it("canChangeAi offers Change while the Connect screen has a row: unlicensed, the locked rows count (DESIGN-TIERS 1.7)", async () => {
    const { canChangeAi } = await import("../scan/ai-connect");
    const noMac = { chatgpt: true, claude_plan: true, apple: false };
    expect(canChangeAi({ offered: null, connectable: false, locked: true })).toBe(true);
    expect(canChangeAi({ offered: noMac, connectable: false, locked: true })).toBe(true);
    expect(canChangeAi({ offered: noMac, connectable: true, locked: false })).toBe(true);
    expect(canChangeAi({ offered: { chatgpt: false, claude_plan: false, apple: false }, connectable: false, locked: true })).toBe(false);
    expect(canChangeAi({ offered: { chatgpt: false, claude_plan: false, apple: true }, connectable: false, locked: true })).toBe(true);
  });

  it("readLaunchLicence answers the read, or none unread once it runs past its limit", async () => {
    const { readLaunchLicence } = await import("./launch-licence");
    vi.mocked(adapters.license.current).mockResolvedValueOnce(VALID);
    await expect(readLaunchLicence(50)).resolves.toEqual({ state: VALID, read: true });
    vi.mocked(adapters.license.current).mockImplementationOnce(() => new Promise<LicenseState>(() => undefined));
    await expect(readLaunchLicence(50)).resolves.toEqual({ state: { status: "none" }, read: false });
    vi.mocked(adapters.license.current).mockRejectedValueOnce("command_failed");
    await expect(readLaunchLicence(50)).resolves.toEqual({ state: { status: "none" }, read: false });
  });

  it("a boot with a licence pushes true and never asks for notification permission", async () => {
    vi.mocked(adapters.license.current).mockResolvedValueOnce(VALID);
    await boot();
    await waitFor(() => expect(watch.setProfile).toHaveBeenCalled());
    expect(lastProfile()[2]).toBe(true);
    expect(lastProfile()[3]).toEqual([]);
    await act(async () => undefined);
    expect(watch.requestNotifyPermission).not.toHaveBeenCalled();
  });

  it("pushes the plan's next action as the fifth argument once the launch check-up lands, and null while there is no plan", async () => {
    await boot();
    await waitFor(() => expect(watch.setProfile).toHaveBeenCalled());
    expect(watch.setProfile).toHaveBeenCalledWith(expect.anything(), expect.anything(), false, [], null);
    // The same plan the guide builds for an unlicensed dev machine; the paywall kind reads as the finding on the wire.
    const plan = buildGuidedPlan(report, { licensed: false }, DEFAULT_SETTINGS.profile, EMPTY_GUIDED_MEMORY, report.scannedAt);
    const next = nextAction(plan, report);
    expect(next).not.toBeNull();
    const row = { reportId: expect.stringMatching(WATCH_REPORT_ID), ruleId: next?.ruleId, kind: next?.kind === "unlock" ? "details" : next?.kind };
    await waitFor(() => expect(watch.setProfile).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), false, [], row), { timeout: 5000 });
    expect(vi.mocked(watch.setProfile).mock.calls.at(-1)).toHaveLength(5);
  });

  it("opens the fishy flow on watch:open noticed when the watch has an item, and the link leads back", async () => {
    watchState = fakeWatchState({ rating: "act_now", items: [ACT_ITEM] });
    await boot();
    await openOverview();
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await waitFor(() => expect(openListener).not.toBeNull());
    // The controller holds the state only after status() resolved; give it a turn.
    await act(async () => undefined);
    act(() => openListener?.({ screen: "noticed" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: FISHY.noticed.headline.persistence })).toBeTruthy());
    expect(document.querySelectorAll(".button-primary").length).toBe(1);
    // The guided task keeps navigation and contextual Back to the Overview.
    expect(document.querySelector("aside.sidebar")).toBeNull();
    expect(settingsNav()?.getAttribute("aria-current")).toBeNull();
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Full check-up");
    // A second noticed while the flow is on screen (the window's button pressed again, a tap on the banner) adds no second entry.
    act(() => openListener?.({ screen: "noticed" }));
    await act(async () => undefined);
    expect(screen.getByRole("heading", { name: FISHY.noticed.headline.persistence })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: FISHY.noticed.link }));
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    expect(screen.queryByRole("heading", { name: FISHY.noticed.headline.persistence })).toBeNull();
    expect(watch.acknowledge).toHaveBeenCalledWith("sig.persistence_new");
  });

  it("leaves the screen alone on watch:open noticed when the state reports licensed false, whatever it carries", async () => {
    watchState = fakeWatchState({ licensed: false, rating: "act_now", items: [ACT_ITEM] });
    await boot();
    await openOverview();
    await waitFor(() => expect(openListener).not.toBeNull());
    await act(async () => undefined);
    act(() => openListener?.({ screen: "noticed" }));
    await act(async () => undefined);
    expect(document.querySelector(".screen.overview")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: FISHY.noticed.headline.persistence })).toBeNull();
  });

  it("leaves the screen alone on watch:open noticed with no item; watch:open home lands the home with no Back", async () => {
    await boot();
    await openOverview();
    await waitFor(() => expect(openListener).not.toBeNull());
    await act(async () => undefined);
    act(() => openListener?.({ screen: "noticed" }));
    await act(async () => undefined);
    expect(document.querySelector(".screen.overview")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: FISHY.noticed.headline.persistence })).toBeNull();
    act(() => openListener?.({ screen: "home" }));
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    expect(document.querySelector(".screen.overview")).toBeNull();
    expect(document.querySelector("header.title-strip button.toolbar-back")).toBeNull();
  });

  it("a notification tap (watch:open watch) from the Full check-up lands the home as a root: no stale Back", async () => {
    await boot();
    await openOverview();
    await waitFor(() => expect(openListener).not.toBeNull());
    act(() => openListener?.({ screen: "watch" }));
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    expect(document.querySelector(".screen.overview")).toBeNull();
    expect(document.querySelector("header.title-strip button.toolbar-back")).toBeNull();
  });

  it("holds the launch check-up on a hidden --watch launch until the window is shown on home", async () => {
    watchState = fakeWatchState({ hiddenLaunch: true });
    await boot();
    await waitFor(() => expect(watch.status).toHaveBeenCalled());
    await waitFor(() => expect(shownListener).not.toBeNull());
    await act(async () => undefined);
    expect(adapters.systemState.collect).not.toHaveBeenCalled();
    // A notification tap lands on the fishy flow or the end screen, not on a fresh check-up.
    act(() => shownListener?.({ screen: "noticed" }));
    await act(async () => undefined);
    expect(adapters.systemState.collect).not.toHaveBeenCalled();
    act(() => shownListener?.({ screen: "home" }));
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
  });

  it("a chat open from the menu bar window on a hidden launch counts as home: the launch check-up runs", async () => {
    watchState = fakeWatchState({ hiddenLaunch: true });
    await boot();
    await waitFor(() => expect(shownListener).not.toBeNull());
    await act(async () => undefined);
    expect(adapters.systemState.collect).not.toHaveBeenCalled();
    act(() => shownListener?.({ screen: "chat" }));
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
  });

  it("runs the launch check-up again when the hidden window is shown, as closing it no longer ends the process", async () => {
    // The launch scan ends at once so the second start is not refused as a scan in flight.
    vi.mocked(adapters.systemState.collect).mockRejectedValueOnce("cancelled");
    await boot();
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(shownListener).not.toBeNull());
    await act(async () => undefined);
    // The same show within 60 s of the launch is not a second scan.
    act(() => shownListener?.({ screen: "home" }));
    await act(async () => undefined);
    expect(adapters.systemState.collect).toHaveBeenCalledTimes(1);
    resetLaunchGuard();
    act(() => shownListener?.({ screen: "home" }));
    await waitFor(() => expect(adapters.systemState.collect).toHaveBeenCalledTimes(2));
  });

  it("lands the home on watch:open chat from the Overview as a root, with no Back; connect opens the Connect screen", async () => {
    await boot();
    await openOverview();
    await waitFor(() => expect(openListener).not.toBeNull());
    act(() => openListener?.({ screen: "chat", question: "why does the firewall matter" }));
    await waitFor(() => expect(document.querySelector(".guided-shell .guided-chat")).toBeTruthy());
    expect(document.querySelector("aside.sidebar")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Guide" }).getAttribute("aria-current")).toBe("page");
    expect(document.querySelector("header.title-strip button.toolbar-back")).toBeNull();
    expect(document.querySelector(".chat-composer")).toBeTruthy();
    act(() => openListener?.({ screen: "connect" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Which AI do you use?" })).toBeTruthy());
    // A second connect while the screen is up adds no second entry.
    act(() => openListener?.({ screen: "connect" }));
    await act(async () => undefined);
    expect(screen.getAllByRole("heading", { name: "Which AI do you use?" }).length).toBe(1);
  });

  it("opens Your week on watch:open week with Back to where the person was, and a second open is a no-op", async () => {
    await boot();
    await openOverview();
    await waitFor(() => expect(openListener).not.toBeNull());
    act(() => openListener?.({ screen: "week" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Your week" })).toBeTruthy());
    expect(document.querySelector("header.title-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Full check-up");
    act(() => openListener?.({ screen: "week" }));
    await act(async () => undefined);
    expect(screen.getAllByRole("heading", { name: "Your week" }).length).toBe(1);
    // The detour pushed once, so one Back lands on the Overview.
    fireEvent.click(screen.getByRole("button", { name: "Back to Full check-up" }));
    await waitFor(() => expect(document.querySelector(".screen.overview")).toBeTruthy());
    expect(screen.queryByRole("heading", { name: "Your week" })).toBeNull();
  });

  /* JOURNAL region: the Developer Reset clears the journal beside daily.json and last-brief.json (DESIGN-JOURNAL section 7). */
  it("the Developer Reset calls journal.clear() once, with the daily and brief clears", async () => {
    vi.mocked(adapters.journal.clear).mockClear();
    vi.mocked(adapters.daily.clear).mockClear();
    vi.mocked(adapters.briefs.clear).mockClear();
    await boot();
    await openSettings();
    const advanced = document.getElementById("advanced-settings") as HTMLDetailsElement;
    advanced.open = true;
    fireEvent(advanced, new Event("toggle"));
    fireEvent.click(within(screen.getByTestId("guided-dev")).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(adapters.journal.clear).toHaveBeenCalledTimes(1));
    expect(adapters.daily.clear).toHaveBeenCalledTimes(1);
    expect(adapters.briefs.clear).toHaveBeenCalledTimes(1);
    expect(adapters.journal.append).not.toHaveBeenCalled();
  });

  it("opens canonical workspace Watch controls on watch:open settings_watch", async () => {
    // The tray exists only while licensed, so the anchor is reached on a licensed Mac.
    vi.mocked(adapters.license.current).mockResolvedValueOnce(VALID);
    await boot();
    await waitFor(() => expect(openListener).not.toBeNull());
    act(() => openListener?.({ screen: "settings_watch" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "Watch", selected: true })).toBeTruthy());
    expect(screen.getByRole("heading", { level: 2, name: WATCH_SETTINGS.title })).toBeTruthy();
    expect(document.getElementById("watch-heading")).toBeTruthy();
    expect(screen.getByRole("switch", { name: WATCH_SETTINGS.enabled }).closest(".workspace-panel")).toBeTruthy();
  });

  it("routes tray tasks to saved history and email review without starting a check-up", async () => {
    watchState = fakeWatchState({ hiddenLaunch: true });
    await boot();
    await waitFor(() => expect(trayTaskState.listener).not.toBeNull());
    await act(async () => undefined);
    expect(adapters.systemState.collect).not.toHaveBeenCalled();

    act(() => trayTaskState.listener?.("search_security_history"));
    await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search security history" })).toBeTruthy());
    expect(adapters.systemState.collect).not.toHaveBeenCalled();

    act(() => trayTaskState.listener?.("check_email"));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Review recent inbox messages" })).toBeTruthy());
    expect(adapters.systemState.collect).not.toHaveBeenCalled();
  });
});

describe("fixInFlight", () => {
  const ready = (over: Partial<Extract<ScanState, { kind: "ready" }>> = {}): ScanState => ({ kind: "ready", report, state: DEV_MACHINE, explain: { kind: "off" }, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF, ...over });
  const fixing = (phase: FixingPhase): Extract<ScanState, { kind: "ready" }>["fixing"] => ({ kind: "single", plan: fakePlan({ ruleId: "TL-MAC-002" }), phase, step: 0, of: 0, error: null, result: null });

  it("is true while a fix is confirmed, runs or rechecks, while a watcher waits, and during a recheck; false otherwise", async () => {
    const { fixInFlight } = await import("../scan/machine");
    expect(fixInFlight({ kind: "idle", last: null })).toBe(false);
    expect(fixInFlight(ready())).toBe(false);
    for (const phase of ["confirm", "running", "rechecking"] as const) expect(fixInFlight(ready({ fixing: fixing(phase) })), phase).toBe(true);
    for (const phase of ["done", "failed"] as const) expect(fixInFlight(ready({ fixing: fixing(phase) })), phase).toBe(false);
    expect(fixInFlight(ready({ watching: { ruleId: "TL-MAC-026", since: "2026-10-17T12:00:00.000Z", stale: false, passedAt: null } as never }))).toBe(true);
    // A watcher that already passed is finished; the reopen launch scan may run.
    expect(fixInFlight(ready({ watching: { ruleId: "TL-MAC-026", since: "2026-10-17T12:00:00.000Z", stale: false, passedAt: "2026-10-17T12:05:00.000Z" } as never }))).toBe(false);
    expect(fixInFlight({ kind: "rechecking", report, state: DEV_MACHINE, key: "security", explain: { kind: "off" }, watching: null } as never)).toBe(true);
  });
});
