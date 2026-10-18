// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { ScanReport } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import type { ExplainState, ReadyState } from "../scan/machine";
import { EMPTY_BRIEF } from "../scan/machine";
import type { AppContextValue } from "../app/context";
import { GuidedNavContext, GuidedShell, useGuidedHero } from "./GuidedShell";
import type { GuidedNav } from "./GuidedShell";

afterEach(cleanup);

const REPORT: ScanReport = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-16T10:00:00.000Z", os: "macos" });
const RUNNING: ExplainState = { kind: "running", target: "TL-MAC-001", partial: null, from: { byRule: {}, order: null, priority: null } };

function ready(explain: ExplainState): ReadyState {
  return { kind: "ready", report: REPORT, state: DEV_MACHINE, explain, lastRecheck: null, fixing: null, watching: null, brief: EMPTY_BRIEF };
}

function WantsSpiral({ writing = false }: { writing?: boolean }) {
  useGuidedHero(true, false, writing);
  return createElement("p", null, "step");
}

function WantsNothing() {
  useGuidedHero(false, false);
  return createElement("p", null, "step");
}

const NAV: GuidedNav = { items: [{ name: "checkup", label: "Check-up" }, { name: "overview", label: "Overview" }, { name: "findings", label: "All checks" }], current: "checkup", dimmed: false, homeLabel: "Check-up", onSelect: vi.fn() };

function tree(explain: ExplainState, child: React.ReactNode, input: { nav?: GuidedNav | null; router?: Partial<AppContextValue["router"]> } = {}) {
  const base = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: { licensed: false, freeFixes: [], has: () => false, fixLocked: () => true, explainLocked: () => false, watchLocked: true },
    scanState: ready(explain),
  });
  const value: AppContextValue = { ...base, router: { ...base.router, ...input.router } };
  const shell = createElement(GuidedShell, { inactive: false, children: child });
  return createElement(AppContext.Provider, { value }, createElement(GuidedNavContext.Provider, { value: input.nav === undefined ? null : input.nav }, shell));
}

describe("GuidedShell", () => {
  it("ignores the explain slot; only the screen's own writing flag breathes", () => {
    // An explain request left over from a step has no Stop on the spiral screens, so it must not drive the band.
    const { container, rerender } = render(tree(RUNNING, createElement(WantsSpiral)));
    const band = container.querySelector("[data-testid='hero-spiral']") as HTMLElement;
    expect(band).not.toBeNull();
    expect(band.hasAttribute("data-writing")).toBe(false);
    rerender(tree({ kind: "off" }, createElement(WantsSpiral)));
    expect(container.querySelector("[data-testid='hero-spiral']")?.hasAttribute("data-writing")).toBe(false);
  });

  it("takes the screen's own writing flag", () => {
    const { container } = render(tree({ kind: "off" }, createElement(WantsSpiral, { writing: true })));
    expect(container.querySelector("[data-testid='hero-spiral'][data-writing='true']")).not.toBeNull();
  });

  it("draws the sidebar from the nav context once onboarded, and no strip link or icon button", () => {
    const { container, rerender } = render(tree({ kind: "off" }, createElement(WantsNothing)));
    expect(container.querySelector("aside.sidebar")).toBeNull();
    expect(container.querySelector(".shell-bare")).not.toBeNull();
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { nav: NAV }));
    const aside = container.querySelector("aside.sidebar");
    expect(aside?.querySelector("nav[aria-label='Main']")).not.toBeNull();
    expect([...container.querySelectorAll("button.nav-row")].map((b) => b.textContent)).toEqual(["Check-up", "Overview", "All checks", "Settings"]);
    expect(container.querySelector(".shell-bare")).toBeNull();
    expect(container.querySelector(".shell-body > aside.sidebar + .content")).not.toBeNull();
    expect(container.querySelectorAll(".guided-strip-link").length).toBe(0);
    expect(container.querySelector(".guided-strip .icon-button")).toBeNull();
    expect(container.querySelector(".licence-pill")).toBeNull();
    fireEvent.click(container.querySelector("button.nav-row") as HTMLButtonElement);
    expect(NAV.onSelect).toHaveBeenCalledWith("checkup");
  });

  it("dims the sidebar and makes it inert while a scan runs", () => {
    const { container } = render(tree({ kind: "off" }, createElement(WantsNothing), { nav: { ...NAV, dimmed: true } }));
    const aside = container.querySelector("aside.sidebar.sidebar-dimmed");
    expect(aside).not.toBeNull();
    expect(aside?.hasAttribute("inert")).toBe(true);
  });

  it("draws Back only when a route sits under this one, named after it, and pops the router", () => {
    const { container, rerender } = render(tree({ kind: "off" }, createElement(WantsNothing), { nav: NAV }));
    expect(container.querySelector("button.toolbar-back")).toBeNull();
    const back = vi.fn();
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { nav: NAV, router: { canGoBack: true, previous: { name: "overview" }, back } }));
    const button = container.querySelector("header.guided-strip button.toolbar-back") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Back to Overview");
    expect(button.textContent).toBe("Back");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(button);
    expect(back).toHaveBeenCalledTimes(1);
    // The chat home sits on the guided route: Back from a detour names the chat while the chat phase is on.
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { nav: { ...NAV, homeLabel: "Chat" }, router: { canGoBack: true, previous: { name: "guided" }, back } }));
    expect(container.querySelector("header.guided-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Chat");
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { nav: NAV, router: { canGoBack: true, previous: { name: "guided" }, back } }));
    expect(container.querySelector("header.guided-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Check-up");
  });

  it("the writing flip is an attribute on the mounted band and its svg, never a new band", () => {
    // The send must change no layer tree: the band and the svg that breathes are the same nodes before and after.
    const { container, rerender } = render(tree({ kind: "off" }, createElement(WantsSpiral, { writing: false })));
    const band = container.querySelector("[data-testid='hero-spiral']");
    const svg = band?.querySelector("svg") ?? null;
    expect(band).not.toBeNull();
    expect(svg).not.toBeNull();
    rerender(tree({ kind: "off" }, createElement(WantsSpiral, { writing: true })));
    const after = container.querySelector("[data-testid='hero-spiral'][data-writing='true']");
    expect(after).toBe(band);
    expect(after?.querySelector("svg")).toBe(svg);
    rerender(tree({ kind: "off" }, createElement(WantsSpiral, { writing: false })));
    expect(container.querySelector("[data-testid='hero-spiral']")).toBe(band);
    expect(band?.hasAttribute("data-writing")).toBe(false);
  });

  it("renders no band when the screen asks for none", () => {
    const { container } = render(tree(RUNNING, createElement(WantsNothing)));
    expect(container.querySelector("[data-testid='hero-spiral']")).toBeNull();
    expect(container.querySelector("[data-testid='hero-horizon']")).toBeNull();
  });
});
