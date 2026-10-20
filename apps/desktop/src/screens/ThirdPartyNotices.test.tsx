import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Capabilities } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue } from "../app/testing";
import { Settings } from "./Settings";
import { NOTICES, NOTICES_PATH, ThirdPartyNotices, fetchNotices } from "./ThirdPartyNotices";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const caps: Capabilities = { fullDiskAccess: true, automation: "granted", bundled: true };
const gate = { licensed: false, freeFixes: [], has: () => false, fixLocked: () => true, explainLocked: () => false, watchLocked: true };

function mountSettings() {
  const value = fakeContextValue({ adapters: fakeAdapters(), license: { status: "none" }, gate, scanState: { kind: "idle", report: null, last: null } });
  render(createElement(AppContext.Provider, { value }, createElement(Settings, { aiAvailability: "available", onAiAction: vi.fn(), capabilities: caps, onPermission: vi.fn(), onBuy: vi.fn() })));
}

describe("Third-party notices", () => {
  it("sits in About and opens the shipped file in a sheet, in a pre the keyboard can scroll; Close closes it", async () => {
    const fetcher = vi.fn(async () => new Response("tauri 2.12.4 (Rust crate)\nMIT License\n", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    mountSettings();
    const about = document.querySelector("section[aria-labelledby='about-heading']") as HTMLElement;
    const link = within(about).getByRole("button", { name: NOTICES.link });
    expect(link.className).toContain("guided-link");
    expect(screen.queryByRole("dialog")).toBeNull();
    // A click focuses the button in a browser; fireEvent does not.
    link.focus();
    fireEvent.click(link);
    const dialog = screen.getByRole("dialog", { name: NOTICES.title });
    expect(within(dialog).getByRole("status").textContent).toBe(NOTICES.loading);
    await waitFor(() => expect(dialog.querySelector("pre")).not.toBeNull());
    const pre = dialog.querySelector("pre") as HTMLElement;
    expect(pre.textContent).toBe("tauri 2.12.4 (Rust crate)\nMIT License\n");
    expect(pre.tabIndex).toBe(0);
    expect(pre.getAttribute("aria-label")).toBe(NOTICES.label);
    expect(fetcher).toHaveBeenCalledWith("/third-party-notices.txt");
    expect(NOTICES_PATH).toBe("/third-party-notices.txt");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it("says so when the file cannot be read", async () => {
    render(createElement(ThirdPartyNotices, { load: async () => Promise.reject(new Error("offline")) }));
    fireEvent.click(screen.getByRole("button", { name: NOTICES.link }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(NOTICES.failed));
    expect(document.querySelector("pre")).toBeNull();
  });

  it("fetchNotices answers the text and rejects a failed answer", async () => {
    await expect(fetchNotices(vi.fn(async () => new Response("text", { status: 200 })))).resolves.toBe("text");
    await expect(fetchNotices(vi.fn(async () => new Response("", { status: 404 })))).rejects.toThrow("notices_unavailable");
  });
});
