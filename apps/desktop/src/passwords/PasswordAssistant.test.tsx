import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { localPasswordPlan, type ExplainerPort } from "@talos/core";
import { AppContext } from "../app/context";
import { fakeAdapters, fakeContextValue, noExplainer } from "../app/testing";
import { stubGate } from "../app/gate.testing";
import { DEFAULT_SETTINGS } from "../settings";
import type { PasswordReviewReport } from "./types";
const native = vi.hoisted(() => ({ check: vi.fn(), prefer: vi.fn(), progress: vi.fn(), generate: vi.fn(), pair: vi.fn(), prepare: vi.fn(), open: vi.fn() }));
vi.mock("./bridge", async original => ({ ...await original<typeof import("./bridge")>(), passwordReviewAvailable: true, passwordReviewPreview: false, checkPasswordBreaches: native.check, preferPasswordSource: native.prefer, setPasswordProgress: native.progress, generatePasswordReplacement: native.generate, pairPasswordBrowser: native.pair, preparePasswordBrowser: native.prepare, openPasswordChange: native.open }));
import { PasswordAssistant } from "./PasswordAssistant";
const report: PasswordReviewReport = { revision: 1, sources: [{ source: "apple", count: 500, skipped: 0 }], accounts: Array.from({ length: 500 }, (_, index) => ({ id: `a${index}`, title: "PRIVATE_TITLE", username: "PRIVATE_USERNAME", url: `https://site${index % 5}.example.test/private-path`, selectedVariantId: `v${index}`, variants: [{ id: `v${index}`, sources: ["apple"], weak: true, reuseCount: 1 }] })), summary: { accounts: 500, entries: 500, duplicates: 0, conflicts: 0, weak: 500, reused: 500 } };
beforeEach(() => { native.check.mockResolvedValue({ ...report, revision: 2 }); native.prefer.mockResolvedValue({ ...report, revision: 2 }); native.progress.mockResolvedValue({ ...report, revision: 2 }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });
function draw(initial = report) {
  const reviewPasswords = vi.fn<NonNullable<ExplainerPort["reviewPasswords"]>>(async input => ({ ok: true, value: localPasswordPlan(input) }));
  const port = { ...noExplainer, id: "chatgpt" as const, reviewPasswords };
  const adapters = fakeAdapters({ createExplainer: vi.fn(async () => port) });
  const value = fakeContextValue({ adapters, gate: stubGate(true), license: { status: "none" }, scanState: { kind: "idle", last: null }, settings: { ...DEFAULT_SETTINGS, explainer: { ...DEFAULT_SETTINGS.explainer, provider: "chatgpt", aiEnabled: true } } });
  function Harness() { const [current, setCurrent] = useState(initial); return <AppContext.Provider value={value}><PasswordAssistant report={current} target="apple" busy={false} onRun={async action => { const next = await action(); setCurrent(next); return next; }}/></AppContext.Provider>; }
  render(<Harness/>); return { reviewPasswords, adapters };
}
it("reviews all 500 accounts only after site-sharing consent and projects out private fields", async () => {
  const { reviewPasswords, adapters } = draw();
  const button = screen.getByRole("button", { name: "Review all with ChatGPT" });
  expect((button as HTMLButtonElement).disabled).toBe(true); expect(adapters.createExplainer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Share site names/ })); fireEvent.click(button);
  await waitFor(() => expect(reviewPasswords).toHaveBeenCalledOnce());
  const input = reviewPasswords.mock.calls[0]![0];
  expect(input.totalAccounts).toBe(500); expect(input.sites).toHaveLength(5);
  expect(JSON.stringify(input)).not.toMatch(/PRIVATE_TITLE|PRIVATE_USERNAME|private-path/);
  expect(native.check).not.toHaveBeenCalled();
  await screen.findByText("ChatGPT recommendations");
});
it("performs optional breach screening before planning without AI", async () => {
  const { reviewPasswords } = draw();
  fireEvent.click(screen.getByRole("checkbox", { name: /Check Pwned Passwords/ }));
  fireEvent.click(screen.getByRole("button", { name: "Build plan without AI" }));
  await screen.findByText("Local plan"); expect(native.check).toHaveBeenCalledWith(1); expect(reviewPasswords).not.toHaveBeenCalled();
});
it("makes one bulk source choice after an explicit review step", async () => {
  draw({ ...report, accounts: report.accounts.map(account => ({ ...account, selectedVariantId: null })), summary: { ...report.summary, conflicts: 500 } });
  fireEvent.click(screen.getByRole("button", { name: "Resolve conflicts using Apple Passwords" }));
  expect(native.prefer).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use Apple Passwords versions where unambiguous" }));
  await waitFor(() => expect(native.prefer).toHaveBeenCalledWith(1, "apple"));
});
it("requires the person to confirm the website and manager result", async () => {
  draw();
  const confirm = screen.getByRole("button", { name: "Confirm my change" });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: /The website accepted my change/ }));
  fireEvent.click(confirm);
  await waitFor(() => expect(native.progress).toHaveBeenCalledWith(1, "a0", "self_confirmed", true, false));
});
it("prepares and opens an assisted change with the updated native revision", async () => {
  native.pair.mockResolvedValue({ running: true, connected: true, preparedOrigin: null, fills: 0, extensionId: "fixture" });
  native.prepare.mockResolvedValue({ ...report, revision: 2, accounts: report.accounts.map(account => account.id === "a0" ? { ...account, hasReplacement: true, workflow: "prepared" } : account) });
  native.open.mockResolvedValue({ ...report, revision: 3 });
  draw();
  fireEvent.click(screen.getByText("Set up Chrome form filling"));
  fireEvent.click(screen.getByRole("button", { name: "Copy pairing code" }));
  await screen.findByText("Chrome companion connected.");
  fireEvent.click(screen.getByRole("button", { name: "Start assisted change" }));
  await waitFor(() => expect(native.prepare).toHaveBeenCalledWith(1, "a0"));
  await waitFor(() => expect(native.open).toHaveBeenCalledWith(2, "a0"));
  expect(native.generate).not.toHaveBeenCalled();
  expect(native.progress).not.toHaveBeenCalled();
});
