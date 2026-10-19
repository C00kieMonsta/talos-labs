import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GUIDED_BANNED_WORDS } from "@talos/core";
import type { FixPort, QuarantinedItem } from "@talos/core";
import { StatefulProvider, fakeAdapters, fakeContextValue, fakeFixPort, fakePlan } from "../app/testing";
import { MOVED_ASIDE, MovedAside, SCOPE_LABELS, newestPerPath } from "./MovedAside";

afterEach(cleanup);

const gate = { licensed: true, freeFixes: [], has: () => true, fixLocked: () => false, explainLocked: () => false, watchLocked: false };

const DAEMON: QuarantinedItem = { path: "/Library/LaunchDaemons/com.gone.daemon.plist", name: "com.gone.daemon.plist", scope: "system_daemon", movedAt: "2026-10-19T09:00:00.000Z" };
const AGENT: QuarantinedItem = { path: "/Users/a/Library/LaunchAgents/com.old.helper.plist", name: "com.old.helper.plist", scope: "user_agent", movedAt: "2026-10-18T09:00:00.000Z" };
const OLDER_DAEMON: QuarantinedItem = { ...DAEMON, movedAt: "2026-10-17T09:00:00.000Z" };

function renderBlock(fixes: FixPort) {
  const value = fakeContextValue({ adapters: fakeAdapters({ fixes }), license: { status: "none" }, gate, scanState: { kind: "idle", last: null } });
  render(createElement(StatefulProvider, { value }, createElement(MovedAside)));
}

describe("MovedAside", () => {
  it("draws nothing on a port with no quarantine", () => {
    renderBlock(fakeFixPort());
    expect(document.querySelector("[data-testid='moved-aside']")).toBeNull();
  });

  it("lists the newest copy of each plist by file name and says when there is none", async () => {
    const listQuarantined = vi.fn(async () => [DAEMON, AGENT, OLDER_DAEMON]);
    renderBlock(fakeFixPort(fakePlan(), { listQuarantined, previewPutBack: vi.fn(), applyPutBack: vi.fn() }));
    await waitFor(() => expect(screen.getByText("com.gone.daemon.plist")).toBeTruthy());
    expect(screen.getAllByRole("button", { name: MOVED_ASIDE.putBack })).toHaveLength(2);
    expect(screen.getByText(new RegExp(SCOPE_LABELS.system_daemon))).toBeTruthy();
    expect(newestPerPath([DAEMON, AGENT, OLDER_DAEMON])).toEqual([DAEMON, AGENT]);
    cleanup();
    renderBlock(fakeFixPort(fakePlan(), { listQuarantined: vi.fn(async () => []), previewPutBack: vi.fn(), applyPutBack: vi.fn() }));
    await waitFor(() => expect(screen.getByText(MOVED_ASIDE.empty)).toBeTruthy());
  });

  it("shows the plan on the first tap and moves nothing until the second", async () => {
    const plan = fakePlan({ planId: "back-1", ruleId: "TL-MAC-024", lines: [{ text: "/bin/mv -n /q/com.gone.daemon.plist /Library/LaunchDaemons", privilege: "admin" }] });
    const previewPutBack = vi.fn(async () => plan);
    const applyPutBack = vi.fn(async () => ({ ok: true as const }));
    const listQuarantined = vi.fn(async () => [DAEMON]);
    renderBlock(fakeFixPort(fakePlan(), { listQuarantined, previewPutBack, applyPutBack }));
    fireEvent.click(await screen.findByRole("button", { name: MOVED_ASIDE.putBack }));
    expect(previewPutBack).toHaveBeenCalledWith(DAEMON.path);
    await waitFor(() => expect(document.querySelector("figure.code-block code.code-line")?.textContent).toBe(plan.lines[0]?.text));
    expect(screen.getByText(MOVED_ASIDE.password)).toBeTruthy();
    expect(applyPutBack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: `${MOVED_ASIDE.putBack}…` }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(MOVED_ASIDE.done));
    expect(applyPutBack).toHaveBeenCalledWith("back-1");
    expect(listQuarantined).toHaveBeenCalledTimes(2);
  });

  it("says so when the copy is gone or the move failed", async () => {
    const previewPutBack = vi.fn(async () => Promise.reject("invalid_choice"));
    renderBlock(fakeFixPort(fakePlan(), { listQuarantined: vi.fn(async () => [AGENT]), previewPutBack, applyPutBack: vi.fn() }));
    fireEvent.click(await screen.findByRole("button", { name: MOVED_ASIDE.putBack }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(MOVED_ASIDE.refused));
    cleanup();
    const plan = fakePlan({ needsPassword: false });
    const applyPutBack = vi.fn(async () => ({ ok: false as const, error: "command_failed" as const, step: 0 }));
    renderBlock(fakeFixPort(fakePlan(), { listQuarantined: vi.fn(async () => [AGENT]), previewPutBack: vi.fn(async () => plan), applyPutBack }));
    fireEvent.click(await screen.findByRole("button", { name: MOVED_ASIDE.putBack }));
    await waitFor(() => expect(document.querySelector(".moved-aside-confirm")).not.toBeNull());
    fireEvent.click(document.querySelector(".moved-aside-confirm .button-primary") as HTMLButtonElement);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(MOVED_ASIDE.failed));
  });

  it("keeps its copy free of the banned and never-words and of em-dashes", () => {
    const banned = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");
    for (const text of [...Object.values(MOVED_ASIDE), ...Object.values(SCOPE_LABELS)]) {
      expect(text, text).not.toMatch(banned);
      expect(text, text).not.toMatch(/\b(safe|protected|secure|clean|fine)\b/i);
      expect(text, text).not.toContain("—");
    }
  });
});
