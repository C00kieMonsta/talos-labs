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
import { ICONS } from "../app/icons";
import { GuidedShell, useGuidedHero } from "./GuidedShell";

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

function tree(explain: ExplainState, child: React.ReactNode, input: { router?: Partial<AppContextValue["router"]>; gear?: boolean; home?: boolean; actions?: readonly { label: string; icon: typeof ICONS.close; onClick(): void }[] } = {}) {
  const base = fakeContextValue({
    adapters: fakeAdapters(),
    license: { status: "none" },
    gate: { licensed: false, freeFixes: [], has: () => false, fixLocked: () => true, explainLocked: () => false, watchLocked: true },
    scanState: ready(explain),
  });
  const value: AppContextValue = { ...base, router: { ...base.router, ...input.router } };
  const shell = createElement(GuidedShell, { inactive: false, gear: input.gear, actions: input.actions, home: input.home, children: child });
  return createElement(AppContext.Provider, { value }, shell);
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

  it("never draws a sidebar, is always the bare shell, and holds no strip link", () => {
    const { container } = render(tree({ kind: "off" }, createElement(WantsNothing)));
    expect(container.querySelector("aside.sidebar")).toBeNull();
    expect(container.querySelector(".shell-bare")).not.toBeNull();
    expect(container.querySelector(".shell-body > .content")).not.toBeNull();
    expect(container.querySelectorAll(".guided-strip-link").length).toBe(0);
    expect(container.querySelector(".licence-pill")).toBeNull();
  });

  it("draws the gear when asked, named Settings, and it navigates to Settings", () => {
    const navigate = vi.fn();
    const { container } = render(tree({ kind: "off" }, createElement(WantsNothing), { gear: true, router: { navigate } }));
    const gears = container.querySelectorAll("header.guided-strip button.strip-gear");
    expect(gears.length).toBe(1);
    const gear = gears[0] as HTMLButtonElement;
    expect(gear.classList.contains("icon-button")).toBe(true);
    expect(gear.getAttribute("aria-label")).toBe("Settings");
    expect(gear.getAttribute("title")).toBe("Settings");
    fireEvent.click(gear);
    expect(navigate).toHaveBeenCalledWith({ name: "settings" });
  });

  it("draws no gear by default, and no icon control at all", () => {
    const { container } = render(tree({ kind: "off" }, createElement(WantsNothing)));
    expect(container.querySelector("button.strip-gear")).toBeNull();
    expect(container.querySelector(".guided-strip .icon-button")).toBeNull();
  });

  it("an action (the scan's Cancel) takes the gear's place", () => {
    const onClick = vi.fn();
    const { container } = render(tree({ kind: "off" }, createElement(WantsNothing), { gear: true, actions: [{ label: "Cancel", icon: ICONS.close, onClick }] }));
    expect(container.querySelector("button.strip-gear")).toBeNull();
    const cancel = container.querySelector(".guided-strip-actions button.icon-button") as HTMLButtonElement;
    expect(cancel.getAttribute("title")).toBe("Cancel");
    fireEvent.click(cancel);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(container.querySelector("button.toolbar-back")).toBeNull();
  });

  it("draws Back only when a route sits under this one, named after it, and pops the router", () => {
    const { container, rerender } = render(tree({ kind: "off" }, createElement(WantsNothing)));
    expect(container.querySelector("button.toolbar-back")).toBeNull();
    const back = vi.fn();
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { router: { canGoBack: true, previous: { name: "overview" }, back } }));
    const button = container.querySelector("header.guided-strip button.toolbar-back") as HTMLButtonElement;
    expect(button.getAttribute("aria-label")).toBe("Back to Full check-up");
    // The chevron is followed by where Back leads, not a bare "Back".
    expect(button.textContent).toBe("Full check-up");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(button);
    expect(back).toHaveBeenCalledTimes(1);
    // Back from a detour names the home.
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { router: { canGoBack: true, previous: { name: "home" }, back } }));
    expect(container.querySelector("header.guided-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to Home");
    expect(container.querySelector("header.guided-strip button.toolbar-back")?.textContent).toBe("Home");
    // A finding is named for what it is.
    rerender(tree({ kind: "off" }, createElement(WantsNothing), { router: { canGoBack: true, previous: { name: "finding", ruleId: "TL-MAC-001" }, back } }));
    expect(container.querySelector("header.guided-strip button.toolbar-back")?.getAttribute("aria-label")).toBe("Back to The issue");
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

  it("the home drops the column and never draws the shell's own spiral; the panel's band is the only place for one", () => {
    // DESIGN-HOME-V2 section 1: main.guided.guided-home, no 560 px column; a screen's spiral request is ignored there.
    const { container } = render(tree({ kind: "off" }, createElement(WantsSpiral), { home: true }));
    expect(container.querySelector("main.guided.guided-home")).not.toBeNull();
    expect(container.querySelector(".guided-content > [data-testid='hero-spiral']")).toBeNull();
    const spirals = Array.from(container.querySelectorAll("[data-testid='hero-spiral']"));
    expect(spirals.every((el) => el.closest(".panel-head") !== null)).toBe(true);
  });

  it("renders no band when the screen asks for none", () => {
    const { container } = render(tree(RUNNING, createElement(WantsNothing)));
    expect(container.querySelector("[data-testid='hero-spiral']")).toBeNull();
    expect(container.querySelector("[data-testid='hero-horizon']")).toBeNull();
  });
});
