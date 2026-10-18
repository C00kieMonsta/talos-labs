import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EMPTY_WATCH_MEMORY, GUIDED_BANNED_WORDS, WATCH_INTERVALS } from "@talos/core";
import type { WatchPort } from "@talos/core";
import { StatefulProvider, fakeAdapters, fakeContextValue, fakeWatchPort } from "../app/testing";
import { COVERAGE, NOT_ANTIVIRUS, WATCH_SETTINGS } from "../guided/copy";
import { DEFAULT_SETTINGS } from "../settings";
import type { AppSettings } from "../settings";
import { useWatch } from "../watch/useWatch";
import type { WatchController } from "../watch/watch-controller";
import { INERT_WATCH, WatchControllerContext } from "../watch/watch-controller";
import { INTERVAL_LABELS, WatchSection } from "./WatchSection";

afterEach(cleanup);

const gate = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

function fakeWatch(overrides: Partial<WatchController> = {}): WatchController {
  return {
    ...INERT_WATCH,
    setEnabled: vi.fn(async () => undefined),
    setInterval: vi.fn(async () => undefined),
    setNotify: vi.fn(async () => undefined),
    requestNotifyPermission: vi.fn(async () => undefined),
    ...overrides,
  };
}

function appSettings(watchSettings: Partial<AppSettings["watch"]> = {}): AppSettings {
  return { ...DEFAULT_SETTINGS, onboarded: true, watch: { ...DEFAULT_SETTINGS.watch, ...watchSettings } };
}

function renderSection(watchSettings: Partial<AppSettings["watch"]> = {}, watch: WatchController = fakeWatch()) {
  const settings = appSettings(watchSettings);
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate, scanState: { kind: "idle", last: null }, settings });
  render(createElement(StatefulProvider, { value }, createElement(WatchControllerContext.Provider, { value: watch }, createElement(WatchSection))));
  return { value, watch };
}

/** The real controller over a fake port, so the switch's port calls are seen in order. */
function LiveWatch({ port, settings, children }: { port: WatchPort; settings: AppSettings["watch"]; children?: ReactNode }) {
  const controller = useWatch({ port, settings, profile: DEFAULT_SETTINGS.profile, licensed: true, updateSettings: () => undefined, memory: EMPTY_WATCH_MEMORY, saveMemory: () => undefined });
  return createElement(WatchControllerContext.Provider, { value: controller }, children);
}

function renderLive(watchSettings: Partial<AppSettings["watch"]>, port: WatchPort) {
  const settings = appSettings(watchSettings);
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate, scanState: { kind: "idle", last: null }, settings });
  render(createElement(StatefulProvider, { value }, createElement(LiveWatch, { port, settings: settings.watch }, createElement(WatchSection))));
}

/** The fixed counter from DESIGN-V03.md section 6, as in guided/copy.test.ts. Errs long on purpose. */
function syllablesPerWord(text: string): number {
  const words = text
    .split(/\s+/)
    .filter((token) => /[a-z]/i.test(token))
    .map((token) => token.toLowerCase().replace(/[^a-z]/g, ""))
    .filter((word) => word.length > 0);
  if (words.length === 0) return 0;
  let total = 0;
  for (const word of words) {
    const runs = word.match(/[aeiouy]+/g)?.length ?? 0;
    let count = runs;
    if (runs > 1 && word.endsWith("e") && !word.endsWith("le")) count -= 1;
    total += Math.max(1, count);
  }
  return total / words.length;
}

describe("WatchSection", () => {
  it("renders the section with its anchor, the three controls from the settings cache, no login switch, and the not-antivirus sentence", () => {
    renderSection({ enabled: true, everyMinutes: 240, notify: false });
    const section = document.querySelector(".settings-section");
    expect(section?.getAttribute("aria-labelledby")).toBe("watch-heading");
    expect(screen.getByRole("heading", { level: 2, name: WATCH_SETTINGS.title }).id).toBe("watch-heading");
    expect((screen.getByRole("switch", { name: WATCH_SETTINGS.enabled }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("switch", { name: WATCH_SETTINGS.notify }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getAllByRole("switch").length).toBe(2);
    expect(screen.queryByRole("switch", { name: "Start when I log in" })).toBeNull();
    expect(screen.queryByText(/Allow in the Background/)).toBeNull();
    expect(screen.getByText(WATCH_SETTINGS.sentence)).toBeTruthy();
    expect(screen.getByText(WATCH_SETTINGS.notifyDescription)).toBeTruthy();
    // "How often" is the kit's segmented control, the one the profile questions use.
    const group = screen.getByRole("group", { name: WATCH_SETTINGS.howOften });
    expect(group.className).toBe("segmented");
    const radios = Array.from(group.querySelectorAll(".segmented-options > label.segment > input[type='radio'][name='watch-interval']")) as HTMLInputElement[];
    expect(radios.map((r) => Number(r.value))).toEqual([...WATCH_INTERVALS]);
    expect(radios.map((r) => r.checked)).toEqual([false, false, true]);
    expect(Array.from(group.querySelectorAll("label.segment")).map((l) => l.classList.contains("segment-on"))).toEqual([false, false, true]);
    for (const minutes of WATCH_INTERVALS) expect(screen.getByLabelText(INTERVAL_LABELS[minutes])).toBeTruthy();
    expect(screen.getByText(NOT_ANTIVIRUS).className).toBe("muted");
    expect(document.querySelectorAll(".button-primary").length).toBe(0);
  });

  it("writes the three keys through the controller and never on mount", async () => {
    const { watch } = renderSection();
    for (const fn of [watch.setEnabled, watch.setInterval, watch.setNotify, watch.requestNotifyPermission]) expect(fn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.enabled }));
    await waitFor(() => expect(watch.setEnabled).toHaveBeenCalledWith(false));
    fireEvent.click(screen.getByLabelText(INTERVAL_LABELS[15]));
    await waitFor(() => expect(watch.setInterval).toHaveBeenCalledWith(15));
    expect(watch.setInterval).toHaveBeenCalledTimes(1);
    expect(watch.requestNotifyPermission).not.toHaveBeenCalled();
  });

  it("the watch switch carries the login item: on records watch_set_enabled(true) then autostart_enable, off records watch_set_enabled(false) only", async () => {
    const calls: string[] = [];
    const port = fakeWatchPort({
      setEnabled: vi.fn(async (v: boolean) => {
        calls.push(`watch_set_enabled:${v}`);
      }),
      autostartEnable: vi.fn(async () => {
        calls.push("autostart_enable");
      }),
      autostartDisable: vi.fn(async () => {
        calls.push("autostart_disable");
      }),
    });
    renderLive({ enabled: false }, port);
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.enabled }));
    await waitFor(() => expect(calls).toEqual(["watch_set_enabled:true", "autostart_enable"]));
    cleanup();
    calls.length = 0;
    renderLive({ enabled: true }, port);
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.enabled }));
    await waitFor(() => expect(calls).toEqual(["watch_set_enabled:false"]));
    expect(port.autostartDisable).not.toHaveBeenCalled();
    expect(port.autostartIsEnabled).not.toHaveBeenCalled();
  });

  it("asks for the notification permission exactly once when the notify switch turns on, then records the flag; turning off records only", async () => {
    const calls: string[] = [];
    const watch = fakeWatch({
      requestNotifyPermission: vi.fn(async () => {
        calls.push("permission");
      }),
      setNotify: vi.fn(async (next: boolean) => {
        calls.push(`notify:${next}`);
      }),
    });
    renderSection({ notify: false }, watch);
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.notify }));
    await waitFor(() => expect(calls).toEqual(["permission", "notify:true"]));
    expect(watch.requestNotifyPermission).toHaveBeenCalledTimes(1);
    cleanup();
    const off = fakeWatch();
    renderSection({ notify: true }, off);
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.notify }));
    await waitFor(() => expect(off.setNotify).toHaveBeenCalledWith(false));
    expect(off.requestNotifyPermission).not.toHaveBeenCalled();
  });

  it("draws the What I watch link after the not-antivirus line, which opens the coverage route returning to Settings", () => {
    const { value } = renderSection();
    const link = screen.getByRole("button", { name: COVERAGE.title });
    expect(link.className).toContain("guided-link");
    expect(document.querySelectorAll(".guided-link").length).toBe(1);
    const sentence = screen.getByText(NOT_ANTIVIRUS);
    expect(sentence.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(link);
    expect(value.router.navigate).toHaveBeenCalledWith({ name: "coverage", returnTo: { name: "settings" } });
    expect(document.querySelectorAll(".button-primary").length).toBe(0);
  });

  it("keeps the flag write when the permission call rejects", async () => {
    const watch = fakeWatch({
      requestNotifyPermission: vi.fn(async () => {
        throw "command_failed";
      }),
    });
    renderSection({ notify: false }, watch);
    fireEvent.click(screen.getByRole("switch", { name: WATCH_SETTINGS.notify }));
    await waitFor(() => expect(watch.setNotify).toHaveBeenCalledWith(true));
  });

  it("the notify switch is named for both grades, and the three reworded strings live in WATCH_SETTINGS, are the spec's and pass the copy rules", () => {
    expect(WATCH_SETTINGS).toMatchObject({
      sentence: "It starts when you log in. With this off, I only check when you open me.",
      notify: "Tell me when something needs a look",
      notifyDescription: "One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI.",
    });
    expect("startAtLogin" in WATCH_SETTINGS).toBe(false);
    expect("startAtLoginDescription" in WATCH_SETTINGS).toBe(false);
    const banned = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");
    const never = /\b(safe|protected|secure|clean|fine)\b/i;
    for (const text of [WATCH_SETTINGS.sentence, WATCH_SETTINGS.notify, WATCH_SETTINGS.notifyDescription]) {
      expect(text, text).not.toMatch(banned);
      expect(text, text).not.toMatch(never);
      expect(text, text).not.toContain(String.fromCodePoint(0x2014));
      expect(syllablesPerWord(text), text).toBeLessThanOrEqual(1.6);
    }
  });
});
