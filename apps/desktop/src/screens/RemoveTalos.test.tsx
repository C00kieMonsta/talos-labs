import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { GUIDED_BANNED_WORDS } from "@talos/core";
import type { Capabilities, LicenseState, QuarantinedItem } from "@talos/core";
import type { Adapters } from "../adapters";
import type { RemovalSummary } from "../adapters/removal";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, fakeFixPort, fakePlan, fakeRemovalPort } from "../app/testing";
import { REMOVAL_LABELS, REMOVE_TALOS, keptLine, movedAsideNote, removedLine } from "./RemoveTalos";
import { Settings } from "./Settings";

afterEach(cleanup);

const NONE: LicenseState = { status: "none" };
const VALID: LicenseState = {
  status: "valid",
  payload: { v: 1, lid: "01HXYZ", product: "talos-desktop", plan: "business", seats: 5, issuedAt: "2026-01-01", updatesUntil: "2027-01-01", tag: "cafebabe" },
};
const caps: Capabilities = { fullDiskAccess: true, automation: "granted", bundled: true };
const gate = (licensed: boolean) => ({ licensed, freeFixes: [], has: () => licensed, fixLocked: () => !licensed, explainLocked: () => false, watchLocked: !licensed });

const PLIST: QuarantinedItem = { path: "/Users/a/Library/LaunchAgents/com.old.helper.plist", name: "com.old.helper.plist", scope: "user_agent", movedAt: "2026-10-18T09:00:00.000Z" };

function mount(adapters: Adapters = fakeAdapters(), license: LicenseState = NONE) {
  const value = fakeContextValue({ adapters, license, gate: gate(license.status === "valid"), scanState: { kind: "idle", report: null, last: null } });
  render(createElement(AppContext.Provider, { value }, createElement(Settings, { aiAvailability: "available", onAiAction: vi.fn(), capabilities: caps, onPermission: vi.fn(), onBuy: vi.fn() })));
  return adapters;
}

async function openSheet() {
  fireEvent.click(screen.getByRole("button", { name: REMOVE_TALOS.open }));
  return screen.findByRole("dialog", { name: REMOVE_TALOS.title });
}

describe("Remove Talos from this Mac", () => {
  it("is the last row of Privacy, with no sheet until it is pressed", () => {
    mount();
    const privacy = document.querySelector("section[aria-labelledby='privacy-heading']") as HTMLElement;
    const row = within(privacy).getByText(REMOVE_TALOS.row).closest(".setting-row") as HTMLElement;
    expect(row.querySelector("small")?.textContent).toBe(REMOVE_TALOS.rowHint);
    expect(within(row).getByRole("button", { name: REMOVE_TALOS.open })).toBeTruthy();
    const rows = privacy.querySelectorAll(".setting-row");
    expect(rows[rows.length - 1]).toBe(row);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens one sheet with one sentence of what goes and Cancel focused first; Cancel closes it and removes nothing", async () => {
    const adapters = mount();
    const dialog = await openSheet();
    const cancel = within(dialog).getByRole("button", { name: REMOVE_TALOS.cancel });
    expect(document.activeElement).toBe(cancel);
    expect(Array.from(dialog.querySelectorAll(".sheet-body p")).map((p) => p.textContent)).toEqual([REMOVE_TALOS.body]);
    const remove = within(dialog).getByRole("button", { name: REMOVE_TALOS.remove });
    expect(remove.className).toContain("button-danger");
    // Cancel comes before Remove in the action row.
    expect(cancel.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(cancel);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(adapters.removal.remove).not.toHaveBeenCalled();
    await openSheet();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(adapters.removal.remove).not.toHaveBeenCalled();
  });

  it("says the moved-aside files stay when the quarantine holds any", async () => {
    const listQuarantined = vi.fn(async () => [PLIST, { ...PLIST, movedAt: "2026-10-17T09:00:00.000Z" }]);
    mount(fakeAdapters({ fixes: fakeFixPort(fakePlan(), { listQuarantined }) }));
    const dialog = await openSheet();
    expect(within(dialog).getByText(movedAsideNote(2))).toBeTruthy();
    expect(dialog.textContent).not.toContain("com.old.helper");
    expect(dialog.textContent).not.toContain("/Users/");
    cleanup();
    mount(fakeAdapters({ fixes: fakeFixPort(fakePlan(), { listQuarantined: vi.fn(async () => Promise.reject(new Error("x"))) }) }));
    const plain = await openSheet();
    expect(plain.querySelectorAll(".sheet-body p")).toHaveLength(1);
  });

  it("Remove runs once, locks the sheet, then says Talos is removed with Quit focused; the final sheet cannot be closed and Quit quits", async () => {
    const release: { done: (() => void) | null } = { done: null };
    const removal = fakeRemovalPort({
      remove: vi.fn(
        () =>
          new Promise<RemovalSummary>((resolve) => {
            release.done = () => resolve({ removed: ["login_item", "keychain", "app_data", "webview_data"], failed: [], kept: null, keptFiles: 0 });
          }),
      ),
    });
    const adapters = mount(fakeAdapters({ removal }), VALID);
    const dialog = await openSheet();
    const remove = within(dialog).getByRole("button", { name: REMOVE_TALOS.remove });
    fireEvent.click(remove);
    await waitFor(() => expect(within(dialog).getByRole("button", { name: REMOVE_TALOS.removing }).getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(within(dialog).getByRole("button", { name: REMOVE_TALOS.removing }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: REMOVE_TALOS.title })).toBe(dialog);
    expect((within(dialog).getByRole("button", { name: REMOVE_TALOS.cancel }) as HTMLButtonElement).disabled).toBe(true);
    expect(adapters.removal.remove).toHaveBeenCalledTimes(1);
    release.done?.();
    const done = await screen.findByRole("dialog", { name: REMOVE_TALOS.doneTitle });
    expect(within(done).getByRole("status").textContent).toBe("Talos is removed. Drag Talos Labs from Applications to the Bin.");
    const quit = within(done).getByRole("button", { name: REMOVE_TALOS.quit });
    expect(document.activeElement).toBe(quit);
    expect(within(done).queryByRole("button", { name: REMOVE_TALOS.cancel })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.mouseDown(document.querySelector(".scrim") as HTMLElement);
    fireEvent.click(within(done).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: REMOVE_TALOS.doneTitle })).toBe(done);
    expect(adapters.license.remove).not.toHaveBeenCalled();
    fireEvent.click(quit);
    await waitFor(() => expect(adapters.removal.quit).toHaveBeenCalledTimes(1));
  });

  it("the final sheet names the kept folder and what could not be removed", async () => {
    const removal = fakeRemovalPort({
      remove: vi.fn(async () => ({ removed: ["app_data"], failed: ["login_item", "keychain"], kept: "~/Library/Application Support/si.taloslabs.desktop/quarantine", keptFiles: 2 }) as RemovalSummary),
    });
    mount(fakeAdapters({ removal }));
    const dialog = await openSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: REMOVE_TALOS.remove }));
    const done = await screen.findByRole("dialog", { name: REMOVE_TALOS.doneTitle });
    expect(within(done).getByRole("status").textContent).toBe(`Talos is removed, except for the watch's login item and the saved keys and sign-ins. ${REMOVE_TALOS.drag}`);
    expect(within(done).getByText(keptLine(2))).toBeTruthy();
    expect(done.querySelector("code")?.textContent).toBe("~/Library/Application Support/si.taloslabs.desktop/quarantine");
  });

  it("a refusal keeps the sheet open with its reason and Remove again", async () => {
    const remove = vi.fn<() => Promise<RemovalSummary>>(async () => Promise.reject("busy"));
    const adapters = mount(fakeAdapters({ removal: fakeRemovalPort({ remove }) }));
    const dialog = await openSheet();
    fireEvent.click(within(dialog).getByRole("button", { name: REMOVE_TALOS.remove }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(REMOVE_TALOS.busy));
    expect(screen.queryByRole("dialog", { name: REMOVE_TALOS.doneTitle })).toBeNull();
    remove.mockImplementationOnce(async () => Promise.reject(new Error("command_failed")));
    fireEvent.click(within(dialog).getByRole("button", { name: REMOVE_TALOS.remove }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toBe(REMOVE_TALOS.failed));
    expect(adapters.removal.remove).toHaveBeenCalledTimes(2);
  });

  it("the copy is plain: no banned or never-word, no em-dash, and every list reads in plain English", () => {
    const banned = new RegExp(`\\b(${GUIDED_BANNED_WORDS.join("|")})\\b`, "i");
    const never = /\b(safe|fine|points|clean|secure|protected)\b/i;
    const texts = [...Object.values(REMOVE_TALOS), ...Object.values(REMOVAL_LABELS), movedAsideNote(1), movedAsideNote(3), keptLine(1), keptLine(3), removedLine(["caches"]), removedLine(["caches", "logs", "keychain"])];
    for (const text of texts) {
      expect(text, text).not.toMatch(banned);
      expect(text, text).not.toMatch(never);
      expect(text, text).not.toContain("—");
    }
    expect(removedLine([])).toBe("Talos is removed.");
    expect(removedLine(["caches", "logs", "keychain"])).toBe("Talos is removed, except for its caches, its logs and the saved keys and sign-ins.");
    expect(movedAsideNote(1)).toBe("Talos moved one start-up file aside. Removing Talos keeps it. The next screen shows where.");
  });
});
