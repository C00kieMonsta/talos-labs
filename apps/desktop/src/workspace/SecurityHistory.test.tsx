import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { JournalEntry } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeJournalPort } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoJournal } from "../adapters/journal";
import { SecurityHistory } from "./SecurityHistory";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function draw(journal = new DemoJournal({ seed: "history" })) {
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const rendered = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  return { ...rendered, value };
}

it("filters saved history and opens current evidence without starting new work", async () => {
  const journal = new DemoJournal({ seed: "history" });
  const read = vi.spyOn(journal, "read");
  const { container, value } = draw(journal);
  const scan = vi.spyOn(value.adapters.protection, "scan");
  const research = vi.spyOn(value.adapters.advisories, "research");
  await screen.findByRole("list", { name: "Saved security events" });
  const allCount = container.querySelectorAll(".history-event").length;
  fireEvent.change(screen.getByRole("combobox", { name: "History source" }), { target: { value: "files" } });
  expect(container.querySelectorAll(".history-event").length).toBeLessThan(allCount);
  expect(container.querySelectorAll(".history-event").length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Refresh history" }));
  await act(async () => {});
  expect((screen.getByRole("combobox", { name: "History source" }) as HTMLSelectElement).value).toBe("files");
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getAllByRole("button", { name: "View current files" })[0]!);
  expect(value.router.navigate).toHaveBeenCalledWith({ name: "home", panel: "files" });
  expect(scan).not.toHaveBeenCalled(); expect(research).not.toHaveBeenCalled();
  expect(value.adapters.createExplainer).not.toHaveBeenCalled();
});

it("links file events only through their shared saved incident reference", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = [
    { v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), detections: 1, testFile: true },
    { v: 1, at: stamp, kind: "security_activity", activity: "item_moved_aside", source: "file_scan", outcome: "succeeded", subjectId: "a".repeat(32) },
    { v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "b".repeat(32), detections: 1, testFile: false },
  ];
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: entries.length, bytes: 500 })) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const { container } = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("Test file detected");
  fireEvent.click(screen.getAllByRole("button", { name: "Related activity (2)" })[0]!);
  expect(container.querySelectorAll(".history-event")).toHaveLength(2);
  expect(screen.getByText("These entries refer to the same file record.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show all activity" }));
  expect(container.querySelectorAll(".history-event")).toHaveLength(3);
});

it("shows an empty history after clearing the activity log", async () => {
  const journal = new DemoJournal({ seed: "history" });
  draw(journal);
  await screen.findByRole("list", { name: "Saved security events" });
  await act(async () => { await journal.clear(); });
  await screen.findByText("No security history yet.");
  expect(screen.queryByRole("list", { name: "Saved security events" })).toBeNull();
});

it("reports an unavailable history without presenting it as an empty record", async () => {
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => { throw new Error("storage_unavailable"); }) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("Security history could not be read.");
  expect(screen.queryByText("No security history yet.")).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh history" })).toBeTruthy();
});

it.each(["unreadable", "future"] as const)("keeps %s evidence distinct from an empty history", async problem => {
  const entries: JournalEntry[] = problem === "future" ? [{ v: 1, at: new Date(Date.now() + 86_400_000).toISOString(), kind: "checkup_finished", durationMs: 1, cancelled: false, sections: [] }] : [];
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: 1, bytes: 100 })) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("Some saved activity could not be shown.");
  expect(screen.getByText("No readable security history in this view.")).toBeTruthy();
  expect(screen.queryByText("No security history yet.")).toBeNull();
});
