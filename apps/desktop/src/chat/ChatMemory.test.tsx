import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatMemory } from "./ChatMemory";
import type { ChatMemory as Memory } from "./state";

afterEach(cleanup);
const value: Memory = {
  version: 1, query: { source: "files", window: "today" }, total: 1, gaps: ["History may have gaps."],
  items: [{ id: "journal:saved:fixture", at: "2026-10-28T10:00:00.000Z", source: "files", title: "File scan incomplete", summary: "3 items checked.", coverage: "partial", severity: "warning", evidenceRefs: [] }],
};

it("links dated evidence and current review through separate read-only destinations", () => {
  const navigate = vi.fn();
  render(<ChatMemory value={value} onNavigate={navigate} />);
  expect(screen.getByText("Coverage was incomplete.")).toBeTruthy();
  expect(screen.getByRole("list", { name: "Evidence from saved security activity" }).querySelector("time")?.dateTime).toBe(value.items[0]!.at);
  fireEvent.click(screen.getByRole("button", { name: "View saved evidence 1" }));
  expect(navigate).toHaveBeenLastCalledWith({ name: "home", panel: "history", history: { query: value.query, eventId: value.items[0]!.id } });
  fireEvent.click(screen.getByRole("button", { name: "Open current files" }));
  expect(navigate).toHaveBeenLastCalledWith({ name: "home", panel: "files" });
});

it("names the Monday boundary for an explicit this-week query", () => {
  render(<ChatMemory value={{ ...value, query: { window: "this_week" } }} onNavigate={vi.fn()} />);
  expect(screen.getByText("This week, from Monday. All sources.")).toBeTruthy();
});
