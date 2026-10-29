// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import type { GmailBackgroundReviewSnapshot } from "../email/gmail-background-review";
import { GmailInboxNotice } from "./GmailInboxNotice";

const state = vi.hoisted(() => ({ snapshot: null as GmailBackgroundReviewSnapshot | null }));
vi.mock("../email/GmailAssistantProvider", () => ({ useGmailAssistant: () => ({ snapshot: state.snapshot }) }));
afterEach(cleanup);

function draw(patch: Partial<GmailBackgroundReviewSnapshot> = {}) {
  state.snapshot = {
    enabled: true, phase: "ready", lastAttemptAt: "2026-10-29T09:30:00Z", lastCheckedAt: "2026-10-29T09:30:00Z",
    reviewedCount: 10, totalInboxMessages: 100, truncatedCount: 0, notices: [], error: null, ...patch,
  };
  const value = fakeContextValue({ adapters: fakeAdapters(), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><GmailInboxNotice /></AppContext.Provider>);
  return value;
}

it("shows no inbox card before automatic review is enabled", () => {
  draw({ enabled: false, phase: "off" });
  expect(screen.queryByRole("region")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("keeps email headers out of the Guide and opens the Gmail workspace on request", () => {
  const value = draw({ notices: [{ id: "private-message-id", subject: "Private subject", sender: "private@example.test", dateReceived: "2026-10-29T09:00:00Z", indicators: [{ code: "credential_request", title: "Private detector title" }] }] });
  expect(screen.getByRole("heading", { name: "1 inbox message needs a closer look" })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Private subject|private@example.test|private-message-id|Private detector title/);
  fireEvent.click(screen.getByRole("button", { name: "Review Gmail" }));
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "email" });
});

it("distinguishes an empty inbox from reviewed text without detected warnings", () => {
  draw({ reviewedCount: 0 });
  expect(screen.getByText("No inbox messages were available in this check.")).toBeTruthy();
  expect(screen.queryByText(/No local warning signs/)).toBeNull();
});

it("discloses incomplete coverage and keeps the result limited to the checked text", () => {
  draw({ truncatedCount: 2 });
  expect(screen.getByText("2 messages had missing or shortened text.")).toBeTruthy();
  expect(screen.getByText(/does not establish that the messages are safe/)).toBeTruthy();
  expect(screen.getByText(/Older mail, spam, trash, and attachments are outside this check/)).toBeTruthy();
});

it("keeps progress and reconnect states distinct from completed review", () => {
  draw({ phase: "checking", lastCheckedAt: null });
  expect(screen.getByRole("heading", { name: "Looking over recent inbox mail" })).toBeTruthy();
  expect(screen.getByText(/You can keep using the app/)).toBeTruthy();
  cleanup();
  draw({ phase: "disconnected", lastCheckedAt: null });
  expect(screen.getByRole("heading", { name: "Gmail needs to reconnect" })).toBeTruthy();
  expect(screen.queryByText(/No local warning signs/)).toBeNull();
});
