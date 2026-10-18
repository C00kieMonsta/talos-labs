// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AppContext } from "../app/context";
import { buildGate } from "../app/gate";
import { SCAN_ERROR_LABELS } from "../app/labels";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { FAILED, FIRST_RUN, STOPPED } from "../guided/copy";
import { DEFAULT_SETTINGS } from "../settings";
import { ChatStart } from "./ChatStart";
import type { ChatStartVariant } from "./ChatStart";

afterEach(cleanup);

function draw(variant: ChatStartVariant, options: { developer?: boolean } = {}) {
  const onStart = vi.fn();
  const settings = { ...DEFAULT_SETTINGS, onboarded: variant !== "first_run", developer: { ...DEFAULT_SETTINGS.developer, enabled: options.developer === true } };
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate: buildGate(null, { status: "none" }), scanState: { kind: "idle", report: null, last: null }, settings });
  const { container } = render(createElement(AppContext.Provider, { value }, createElement(ChatStart, { variant, error: variant === "failed" ? "timeout" : undefined, onStart })));
  return { container, onStart };
}

/* P0 (DESIGN-SIMPLE section 1): the first run, the stopped and the failed lines are one sentence and one primary in the chat column. */
describe("ChatStart", () => {
  it("draws one primary, no foot, no link and the one status element", () => {
    const { container, onStart } = draw("first_run");
    expect(container.querySelectorAll(".button-primary").length).toBe(1);
    expect(container.querySelector("button.chat-start")).not.toBeNull();
    expect(container.querySelector(".chat-foot")).toBeNull();
    expect(container.querySelector(".chat-composer")).toBeNull();
    expect(container.querySelector(".guided-link")).toBeNull();
    expect(container.querySelectorAll("[role='status']").length).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: FIRST_RUN.button }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("reads the welcome sentence and Check my Mac on the first run", () => {
    const { container } = draw("first_run");
    expect(container.querySelector(".chat-app-body")?.textContent).toBe(FIRST_RUN.body);
    expect(screen.getByRole("button", { name: "Check my Mac" })).toBeTruthy();
  });

  it("reads the stopped line with Check again, and the failed line with Try again", () => {
    const stopped = draw("stopped");
    expect(stopped.container.querySelector(".chat-app-body")?.textContent).toBe(STOPPED.title);
    expect(screen.getByRole("button", { name: STOPPED.button })).toBeTruthy();
    cleanup();
    const failed = draw("failed");
    expect(failed.container.querySelector(".chat-app-body")?.textContent).toBe(`${FAILED.title} ${FAILED.body}`);
    expect(screen.getByRole("button", { name: FAILED.button })).toBeTruthy();
    expect(failed.container.querySelector(".chat-meta")).toBeNull();
  });

  it("adds the error line on the failed variant in Developer mode only", () => {
    const { container } = draw("failed", { developer: true });
    expect(container.querySelector(".chat-meta")?.textContent).toBe(SCAN_ERROR_LABELS.timeout);
    cleanup();
    const stopped = draw("stopped", { developer: true });
    expect(stopped.container.querySelector(".chat-meta")).toBeNull();
  });
});
