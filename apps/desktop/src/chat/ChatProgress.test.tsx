// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { SECTION_KEYS } from "@talos/core";
import { AppContext } from "../app/context";
import { buildGate } from "../app/gate";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { CHAT } from "../guided/copy";
import type { PacerView, RowState } from "../scan/useScanPacer";
import { ChatProgress } from "./ChatProgress";

const pacerFlags = vi.hoisted(() => ({ view: null as unknown }));
vi.mock("../scan/useScanPacer", () => ({ useScanPacer: () => pacerFlags.view }));

afterEach(() => {
  cleanup();
  delete window.__talosDemoPace;
});

function view(overrides: Partial<PacerView> = {}, rows: Partial<Record<string, RowState>> = {}): PacerView {
  const all = {} as Record<string, RowState>;
  for (const key of SECTION_KEYS) all[key] = rows[key] ?? "pending";
  return { rows: all as PacerView["rows"], found: { attention: 0, review: 0 }, phase: "areas", progress: 0, revealed: 0, ...overrides };
}

function draw(pacer: PacerView) {
  pacerFlags.view = pacer;
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: buildGate(null, { status: "none" }), scanState: { kind: "idle", report: null, last: null } });
  const { container } = render(createElement(AppContext.Provider, { value }, createElement(ChatProgress)));
  return container;
}

/* P0 (DESIGN-SIMPLE section 1): the 17-row scanning screen is one line in the chat column. */
describe("ChatProgress", () => {
  it("counts the areas as the pacer reveals them, on the one status element", () => {
    const zero = draw(view());
    expect(zero.querySelector("p.chat-progress[role='status']")?.textContent).toBe("Checking your Mac. 0 of 17 areas.");
    expect(zero.querySelectorAll("[role='status']").length).toBe(1);
    cleanup();
    const six = draw(view({ revealed: 6, progress: 6 / 17 }));
    expect(six.querySelector("p.chat-progress")?.textContent).toBe("Checking your Mac. 6 of 17 areas.");
  });

  it("reads Nearly done in the preparing phase, and the Automation line while the login items row prompts", () => {
    const preparing = draw(view({ revealed: 17, phase: "preparing", progress: 1 }));
    expect(preparing.querySelector("p.chat-progress")?.textContent).toBe(CHAT.progressPreparing);
    cleanup();
    const prompting = draw(view({ revealed: 4 }, { loginItems: "prompting" }));
    expect(prompting.querySelector("p.chat-progress")?.textContent).toBe(CHAT.progressPrompting);
  });

  it("spins the icon, and holds it still under reduced motion", () => {
    const moving = draw(view());
    expect(moving.querySelector("p.chat-progress svg")?.classList.contains("spin")).toBe(true);
    cleanup();
    window.__talosDemoPace = 0;
    const still = draw(view());
    expect(still.querySelector("p.chat-progress svg")?.classList.contains("spin")).toBe(false);
    expect(still.querySelector(".chat-foot")).toBeNull();
    expect(still.querySelector(".button-primary")).toBeNull();
  });
});
