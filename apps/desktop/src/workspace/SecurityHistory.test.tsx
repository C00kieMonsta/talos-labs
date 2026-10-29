import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { buildSecurityTimeline, createSecurityMemoryIndex, querySecurityMemory, type JournalEntry, type JournalPage } from "@talos/core";
import { AppContext } from "../app/context";
import type { Route } from "../app/router";
import { fakeAdapters, fakeContextValue, fakeJournalPort } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DemoJournal } from "../adapters/journal";
import { notifyJournalChanged } from "../journal/record";
import { SecurityHistory } from "./SecurityHistory";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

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
  fireEvent.click(screen.getAllByRole("button", { name: "Related activity" })[0]!);
  expect(container.querySelectorAll(".history-event")).toHaveLength(2);
  expect(screen.getByText("Showing events linked to the same file record, within the search and source filters.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Clear related filter" }));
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
  expect(screen.getByText("No readable saved activity matches these filters.")).toBeTruthy();
  expect(screen.queryByText("No security history yet.")).toBeNull();
});

it("composes text, source and time filters, and clears a search with Escape", async () => {
  const journal = new DemoJournal({ seed: "history" });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByRole("list", { name: "Saved security events" });
  fireEvent.change(screen.getByRole("combobox", { name: "History source" }), { target: { value: "files" } });
  fireEvent.change(screen.getByRole("combobox", { name: "History time window" }), { target: { value: "week" } });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search security history" }), { target: { value: "test file" } });
  expect(screen.getByText("Test file detected")).toBeTruthy();
  expect(screen.queryByText("SSH key rotation recorded")).toBeNull();
  const search = screen.getByRole("searchbox", { name: "Search security history" });
  fireEvent.keyDown(search, { key: "Escape" });
  expect((search as HTMLInputElement).value).toBe("");
  expect(screen.getByRole("combobox", { name: "History source" })).toHaveProperty("value", "files");
  expect(screen.getByRole("combobox", { name: "History time window" })).toHaveProperty("value", "week");
});

it("opens a history citation query and focuses the matching saved event", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = [{ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), detections: 1, testFile: true }];
  const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: 1, bytes: 100 })) });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const eventId = buildSecurityTimeline(entries)[0]?.id;
  expect(eventId).toBeDefined();
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: { text: "test file", source: "files", window: "all" }, ...(eventId === undefined ? {} : { eventId }) } };
  const { container } = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  const event = await screen.findByText("Test file detected");
  expect(screen.getByRole("searchbox", { name: "Search security history" })).toHaveProperty("value", "test file");
  await waitFor(() => expect(event.closest("li")).toBe(document.activeElement));
  expect(container.querySelector("[data-event-id]" )).not.toBeNull();
  expect(screen.getByText("Opened a saved event from a citation.")).toBeTruthy();
});

it("reapplies the same citation route after local filters change", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = [{ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), detections: 1, testFile: true }];
  const eventId = buildSecurityTimeline(entries)[0]!.id;
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: 1, bytes: 100 })) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const route: Route = { name: "home", panel: "history", history: { query: { text: "test file", source: "files" }, eventId } };
  (value.router as { route: Route }).route = route;
  const view = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("Test file detected");
  const search = screen.getByRole("searchbox", { name: "Search security history" });
  fireEvent.change(search, { target: { value: "no match" } });
  expect((search as HTMLInputElement).value).toBe("no match");
  (value.router as { route: Route }).route = { ...route, history: { ...route.history! } };
  view.rerender(<AppContext.Provider value={{ ...value }}><SecurityHistory /></AppContext.Provider>);
  await waitFor(() => expect(screen.getByRole("searchbox", { name: "Search security history" })).toHaveProperty("value", "test file"));
  await waitFor(() => expect(screen.getByText("Test file detected").closest("li")).toBe(document.activeElement));
});

it("refocuses when the same citation is opened again while History is already open", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = [{ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), testFile: true }];
  const eventId = buildSecurityTimeline(entries)[0]!.id;
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: 1, bytes: 100 })) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const route: Route = { name: "home", panel: "history", history: { query: { text: "test file", source: "files" }, eventId } };
  (value.router as { route: Route }).route = route;
  const view = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  const event = await screen.findByText("Test file detected");
  await waitFor(() => expect(event.closest("li")).toBe(document.activeElement));
  const search = screen.getByRole("searchbox", { name: "Search security history" });
  search.focus();
  (value.router as { route: Route }).route = { ...route, history: { ...route.history! } };
  view.rerender(<AppContext.Provider value={{ ...value }}><SecurityHistory /></AppContext.Provider>);
  await waitFor(() => expect(event.closest("li")).toBe(document.activeElement));
});

it("does not steal focus from the person when a journal refresh finishes", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = [{ v: 1, at: stamp, kind: "security_activity", activity: "detection_recorded", source: "file_scan", outcome: "detected", subjectId: "a".repeat(32), testFile: true }];
  const page: JournalPage = { entries, lines: 1, bytes: 100 };
  let releaseRefresh: (value: JournalPage) => void = () => {};
  const read = vi.fn().mockResolvedValueOnce(page).mockImplementationOnce(() => new Promise<JournalPage>(resolve => { releaseRefresh = resolve; }));
  const journal = fakeJournalPort({ read });
  const eventId = buildSecurityTimeline(entries)[0]!.id;
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: { text: "test file", source: "files" }, eventId } };
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  const event = await screen.findByText("Test file detected");
  await waitFor(() => expect(event.closest("li")).toBe(document.activeElement));
  const search = screen.getByRole("searchbox", { name: "Search security history" });
  act(() => notifyJournalChanged(journal));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  search.focus();
  await act(async () => { releaseRefresh(page); });
  await waitFor(() => expect(screen.getByRole("list", { name: "Saved security events" })).toBeTruthy());
  expect(document.activeElement).toBe(search);
});

it("offers a retained citation when its relative time filter no longer matches", async () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const entries: JournalEntry[] = [{ v: 1, at: yesterday.toISOString(), kind: "checkup_finished", durationMs: 1, cancelled: false, sections: [] }];
  const eventId = buildSecurityTimeline(entries)[0]?.id;
  const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: 1, bytes: 100 })) });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: { text: "checkup", window: "today" }, eventId: eventId! } };
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("This saved event is outside the current filters.");
  fireEvent.click(screen.getByRole("button", { name: "Show cited event" }));
  expect(await screen.findByText("Checkup completed")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "History time window" })).toHaveProperty("value", "all");
  expect(screen.getByText("Opened a saved event from a citation.")).toBeTruthy();
});

it("reports invalid search input without showing it as an empty history", async () => {
  const journal = new DemoJournal({ seed: "history" });
  draw(journal);
  await screen.findByRole("list", { name: "Saved security events" });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search security history" }), { target: { value: "one two three four five six seven eight nine" } });
  expect(screen.getByText("Use eight search terms or fewer.")).toBeTruthy();
  expect(screen.queryByText("No security history yet.")).toBeNull();
  expect(screen.queryByRole("list", { name: "Saved security events" })).toBeNull();
});

it("loads later matching rows in bounded pages", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const entries: JournalEntry[] = Array.from({ length: 61 }, () => ({ v: 1, at: stamp, kind: "checkup_finished", durationMs: 1, cancelled: false, sections: [] }));
  const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: entries.length, bytes: 5000 })) });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  const { container } = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByRole("list", { name: "Saved security events" });
  expect(container.querySelectorAll(".history-event")).toHaveLength(50);
  fireEvent.click(screen.getByRole("button", { name: "Show more activity" }));
  expect(container.querySelectorAll(".history-event")).toHaveLength(61);
  expect(screen.getByText((_, element) => element?.textContent === "Showing 1–61 of 61 matching events. Newest first.")).toBeTruthy();
});

it("pages only the exact related reference and reports its filtered total", async () => {
  const stamp = new Date(Date.now() - 1000).toISOString();
  const relatedId = "a".repeat(32);
  const entries: JournalEntry[] = [
    ...Array.from({ length: 61 }, () => ({ v: 1 as const, at: stamp, kind: "security_activity" as const, activity: "detection_recorded" as const, source: "file_scan" as const, outcome: "detected" as const, subjectId: relatedId, detections: 1, testFile: true })),
    ...Array.from({ length: 60 }, (_, index) => ({ v: 1 as const, at: new Date(Date.now() - 2000 - index).toISOString(), kind: "checkup_finished" as const, durationMs: 1, cancelled: false, sections: [] as [] })),
  ];
  expect(querySecurityMemory(entries, { evidenceRef: `subject:${relatedId}` }, { limit: 50 }).total).toBe(61);
  const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: entries.length, bytes: 10_000 })) });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: { evidenceRef: `subject:${relatedId}` } } };
  const { container } = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByRole("list", { name: "Saved security events" });
  expect(container.querySelectorAll(".history-event")).toHaveLength(50);
  expect(screen.getByText((_, element) => element?.textContent === "Showing 1–50 of 61 matching events. Newest first.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show more activity" }));
  expect(container.querySelectorAll(".history-event")).toHaveLength(61);
  expect(screen.getByText((_, element) => element?.textContent === "Showing 1–61 of 61 matching events. Newest first.")).toBeTruthy();
});

it("jumps to a citation in a 2,000-row journal without rendering the preceding rows", async () => {
  const now = new Date();
  const entries: JournalEntry[] = Array.from({ length: 2_000 }, (_, index) => ({
    v: 1,
    at: new Date(now.getTime() - index * 1_000).toISOString(),
    kind: "checkup_finished",
    durationMs: 1,
    cancelled: false,
    sections: [],
  }));
  const eventId = createSecurityMemoryIndex(entries, { now }).query({ text: "checkup" }, { limit: 50, offset: 1_950 }).items[49]?.id;
  expect(eventId).toBeDefined();
  const journal = fakeJournalPort({ read: vi.fn(async () => ({ entries, lines: entries.length, bytes: 200_000 })) });
  const value = fakeContextValue({ adapters: fakeAdapters({ journal }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: { text: "checkup" }, eventId: eventId! } };
  const { container } = render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByRole("list", { name: "Saved security events" });
  await waitFor(() => expect(document.activeElement?.getAttribute("data-event-id")).toBe(eventId));
  expect(container.querySelectorAll(".history-event")).toHaveLength(50);
  expect(screen.getByText((_, element) => element?.textContent === "Showing 1951–2000 of 2000 matching events. Newest first.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Show first 50 events" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Previous 50 events" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show more activity" })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox", { name: "Search security history" }), { target: { value: "no-match" } });
  expect(container.querySelectorAll(".history-event")).toHaveLength(0);
  expect(screen.queryByText("Opened a saved event from a citation.")).toBeNull();
  expect(screen.queryByText(/not in the current history view/)).toBeNull();
});

it("reports an unreadable citation instead of leaving it in a looking state", async () => {
  const value = fakeContextValue({ adapters: fakeAdapters({ journal: fakeJournalPort({ read: vi.fn(async () => { throw new Error("storage_unavailable"); }) }) }), gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null } });
  (value.router as { route: Route }).route = { name: "home", panel: "history", history: { query: {}, eventId: "journal:v2:missing" } };
  render(<AppContext.Provider value={value}><SecurityHistory /></AppContext.Provider>);
  await screen.findByText("Security history could not be read.");
  expect(screen.getByText("Could not check this citation because saved history could not be read.")).toBeTruthy();
  expect(screen.queryByText("Looking for the cited saved event…")).toBeNull();
});
