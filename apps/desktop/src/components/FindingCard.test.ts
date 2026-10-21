// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Finding } from "@talos/core";
import { DEV_MACHINE, MACOS_CATALOG, evaluate } from "@talos/core";
import { FIX_COST_LABELS, FindingCard, costKeyFor } from "./FindingCard";

afterEach(cleanup);

const report = evaluate(DEV_MACHINE, MACOS_CATALOG, { now: "2026-10-15T10:00:00.000Z", os: "macos" });
const fail = report.findings.find((f) => f.status === "fail" && f.points > 0) as Finding;
const unknown: Finding = { ...fail, status: "unknown", unknownReason: "needs_full_disk_access", points: 0 };

describe("FindingCard", () => {
  it("opens from the headline link and shows the fix-cost word and no points", () => {
    const onOpen = vi.fn();
    render(createElement(FindingCard, { finding: fail, onOpen }));
    const article = document.querySelector("article.finding-card") as HTMLElement;
    expect(article.getAttribute("data-rule-id")).toBe(fail.ruleId);
    fireEvent.click(screen.getByRole("link", { name: fail.headline }));
    expect(onOpen).toHaveBeenCalledWith(fail.ruleId);
    expect(article.textContent).not.toMatch(/points/);
    expect(screen.getByText(FIX_COST_LABELS[fail.fix.apply.kind])).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names a deep-link fix by where it goes", () => {
    const deepLink = report.findings.find((f) => f.fix.apply.kind === "deep_link") as Finding;
    render(createElement(FindingCard, { finding: deepLink, onOpen: vi.fn() }));
    expect(document.querySelector(".finding-card-cost")?.textContent).toBe("Open System Settings");
  });

  it("carries no control besides the headline link, and a text-only severity tag", () => {
    render(createElement(FindingCard, { finding: fail, onOpen: vi.fn() }));
    const article = document.querySelector("article.finding-card") as HTMLElement;
    expect(article.querySelectorAll("a, button").length).toBe(1);
    const tag = article.querySelector(".finding-row-trail .badge") as HTMLElement;
    expect(tag.classList.contains("row-tag")).toBe(true);
    expect(tag.querySelector("svg")).toBeNull();
    expect(article.querySelector(".finding-mark svg")).not.toBeNull();
  });

  it("names its severity on the row so the cue bar can follow it", () => {
    render(createElement(FindingCard, { finding: fail, onOpen: vi.fn() }));
    const article = document.querySelector("article.finding-card") as HTMLElement;
    expect(article.classList.contains(`finding-sev-${fail.severity}`)).toBe(true);
  });

  it("names an in-app fix by its pane, else as steps, while inApp is false; other kinds are unchanged", () => {
    const byId = (id: string) => report.findings.find((f) => f.ruleId === id) as Finding;
    // 032 is in-app with the AirDrop pane, 029 in-app with none, 001 and 002 deep links.
    expect(costKeyFor(byId("TL-MAC-032"), true)).toBe("in_app");
    expect(costKeyFor(byId("TL-MAC-032"), false)).toBe("deep_link");
    expect(costKeyFor(byId("TL-MAC-029"), false)).toBe("manual");
    expect(costKeyFor(byId("TL-MAC-001"), false)).toBe("deep_link");
    expect(costKeyFor(byId("TL-MAC-002"), true)).toBe("deep_link");
    render(createElement(FindingCard, { finding: byId("TL-MAC-032"), inApp: false, onOpen: vi.fn() }));
    expect(document.querySelector(".finding-card-cost")?.textContent).toBe("Open System Settings");
    cleanup();
    render(createElement(FindingCard, { finding: byId("TL-MAC-029"), inApp: false, onOpen: vi.fn() }));
    expect(document.querySelector(".finding-card-cost")?.textContent).toBe("Steps");
    cleanup();
    render(createElement(FindingCard, { finding: byId("TL-MAC-032"), onOpen: vi.fn() }));
    expect(document.querySelector(".finding-card-cost")?.textContent).toBe("Fix in app");
    cleanup();
    render(createElement(FindingCard, { finding: byId("TL-MAC-002"), onOpen: vi.fn() }));
    expect(document.querySelector(".finding-card-cost")?.textContent).toBe("Open System Settings");
  });

  it("shows the unknown reason and no button for an unknown finding", () => {
    render(createElement(FindingCard, { finding: unknown, onOpen: vi.fn() }));
    expect(screen.getByText("Needs Full Disk Access")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
