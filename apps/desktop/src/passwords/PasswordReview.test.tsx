import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { PasswordReviewReport, PasswordSource } from "./types";

const bridge = vi.hoisted(() => ({
  passwordReviewStatus: vi.fn(),
  importPasswordSource: vi.fn(),
  choosePasswordVariant: vi.fn(),
  exportPasswordReview: vi.fn(),
  openPasswordAccount: vi.fn(),
  openPasswordHelp: vi.fn(),
  clearPasswordReview: vi.fn(),
  passwordReviewAvailable: true,
  passwordReviewPreview: false,
}));

vi.mock("./bridge", () => bridge);

import PasswordReview from "./PasswordReview";

const empty: PasswordReviewReport = {
  revision: 1,
  sources: [],
  accounts: [],
  summary: { accounts: 0, entries: 0, duplicates: 0, conflicts: 0, weak: 0, reused: 0, unsupported: 0 },
};

function source(source: PasswordSource) {
  return { source, count: 1, skipped: 0, unsupportedRows: 0, importedAt: "2026-10-30T10:00:00Z" } as const;
}

const conflict: PasswordReviewReport = {
  revision: 2,
  sources: [source("apple"), source("chrome")],
  accounts: [{
    id: "opaque-account-1",
    title: "Example account",
    url: "https://accounts.example.test/",
    username: "avery@example.test",
    variants: [
      { id: "opaque-variant-a", sources: ["apple"], weak: true, reuseCount: 1, unsupportedFields: [] },
      { id: "opaque-variant-c", sources: ["chrome"], weak: false, reuseCount: 0, unsupportedFields: [] },
    ],
    selectedVariantId: null,
  }],
  summary: { accounts: 1, entries: 2, duplicates: 0, conflicts: 1, weak: 1, reused: 1, unsupported: 0 },
};

const chosen: PasswordReviewReport = {
  ...conflict,
  revision: 3,
  accounts: [{ ...conflict.accounts[0]!, selectedVariantId: "opaque-variant-c" }],
};

const oneSource: PasswordReviewReport = {
  revision: 4,
  sources: [source("apple")],
  accounts: [{
    id: "opaque-account-2",
    title: "Example portal",
    url: "https://portal.example.test/",
    username: "user@example.test",
    variants: [{ id: "opaque-variant-b", sources: ["apple"], weak: false, reuseCount: 0, unsupportedFields: [] }],
    selectedVariantId: "opaque-variant-b",
  }],
  summary: { accounts: 1, entries: 1, duplicates: 0, conflicts: 0, weak: 0, reused: 0, unsupported: 0 },
};

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute("open"); };
  Element.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  bridge.passwordReviewStatus.mockResolvedValue(empty);
  bridge.importPasswordSource.mockResolvedValue(null);
  bridge.choosePasswordVariant.mockResolvedValue(chosen);
  bridge.exportPasswordReview.mockResolvedValue({ saved: true, count: 1 });
  bridge.openPasswordAccount.mockResolvedValue(undefined);
  bridge.openPasswordHelp.mockResolvedValue(undefined);
  bridge.clearPasswordReview.mockResolvedValue(empty);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Password Review", () => {
  it("keeps password fields out of the rendered review and shows imported metadata only", async () => {
    bridge.passwordReviewStatus.mockResolvedValue({
      ...conflict,
      accounts: [{ ...conflict.accounts[0]!, password: "UI_SECRET_SENTINEL" } as PasswordReviewReport["accounts"][number]],
    });
    const { container } = render(<PasswordReview/>);
    await screen.findByText("Example account");
    expect(container.textContent).toContain("avery@example.test");
    expect(container.textContent).not.toContain("UI_SECRET_SENTINEL");
  });

  it("does not replace the visible inventory when native import returns cancel", async () => {
    bridge.passwordReviewStatus.mockResolvedValue(oneSource);
    bridge.importPasswordSource.mockResolvedValue(null);
    render(<PasswordReview/>);
    await screen.findByText("Example portal");
    fireEvent.click(screen.getByRole("button", { name: "Replace import" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose new export" }));
    await waitFor(() => expect(bridge.importPasswordSource).toHaveBeenCalledWith("apple"));
    expect(screen.getByText("Example portal")).toBeInTheDocument();
  });

  it("adds shortcuts to the account list and merge setup after import", async () => {
    bridge.passwordReviewStatus.mockResolvedValue(oneSource);
    render(<PasswordReview/>);
    await screen.findByText("Example portal");
    fireEvent.click(screen.getByRole("button", { name: "Review accounts" }));
    const heading = screen.getByRole("heading", { name: "Work through accounts" });
    expect(heading).toHaveFocus();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(screen.getByRole("button", { name: "Prepare merged export" })).toBeInTheDocument();
  });

  it("requires conflict resolution and plaintext acknowledgement before export", async () => {
    bridge.passwordReviewStatus.mockResolvedValue(conflict);
    render(<PasswordReview/>);
    const exportButton = await screen.findByRole("button", { name: /Save merged export for Apple Passwords/ });
    expect(exportButton).toBeDisabled();
    const variants = screen.getByRole("group", { name: "Saved versions for Example account" });
    fireEvent.click(within(variants).getByRole("radio", { name: /Chrome/ }));
    await waitFor(() => expect(bridge.choosePasswordVariant).toHaveBeenCalledWith(2, "opaque-account-1", "opaque-variant-c"));
    await waitFor(() => expect(exportButton).toBeDisabled());
    fireEvent.click(screen.getByRole("checkbox", { name: /I understand the export/ }));
    expect(exportButton).toBeEnabled();
    fireEvent.click(exportButton);
    await waitFor(() => expect(bridge.exportPasswordReview).toHaveBeenCalledWith(3, "apple", true));
    expect(await screen.findByText(/unencrypted CSV/)).toBeInTheDocument();
    expect(screen.getByText(/This does not change a website password/)).toBeInTheDocument();
  });

  it("blocks exports that would drop credential fields and describes the limit", async () => {
    bridge.passwordReviewStatus.mockResolvedValue({
      ...oneSource,
      summary: { ...oneSource.summary, unsupported: 1 },
      accounts: [{ ...oneSource.accounts[0]!, variants: [{ ...oneSource.accounts[0]!.variants[0]!, unsupportedFields: ["verification_code"] }] }],
    });
    render(<PasswordReview/>);
    expect(await screen.findByText(/Export paused/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save merged export/ })).toBeDisabled();
    expect(screen.getByText(/extra fields that this export cannot preserve/)).toBeInTheDocument();
  });

  it("warns when skipped rows make the merged export incomplete", async () => {
    bridge.passwordReviewStatus.mockResolvedValue({
      ...oneSource,
      sources: [{ ...source("apple"), skipped: 2 }],
    });
    render(<PasswordReview/>);
    expect(await screen.findByText(/2 rows were skipped because a login was incomplete or unsupported/)).toBeInTheDocument();
    expect(screen.getByText(/Keep the original managers until you have reviewed the missing entries/)).toBeInTheDocument();
  });

  it("ignores an import response that arrives after the person clears the review", async () => {
    bridge.passwordReviewStatus.mockResolvedValue(oneSource);
    let finishImport!: (report: PasswordReviewReport | null) => void;
    bridge.importPasswordSource.mockImplementation(() => new Promise(resolve => { finishImport = resolve; }));
    render(<PasswordReview/>);
    await screen.findByText("Example portal");
    fireEvent.click(screen.getByRole("button", { name: "Replace import" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose new export" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear review" }));
    const dialog = screen.getByRole("dialog", { name: "Clear imported passwords?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear review" }));
    await waitFor(() => expect(bridge.clearPasswordReview).toHaveBeenCalled());
    await screen.findByRole("heading", { name: "Start with a password export" });
    finishImport(oneSource);
    await waitFor(() => expect(screen.queryByText("Example portal")).not.toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: "Import CSV" })).toHaveLength(2);
  });

  it("maps native error codes to authored copy", async () => {
    bridge.passwordReviewStatus.mockRejectedValue("stale_review");
    render(<PasswordReview/>);
    expect(await screen.findByRole("alert")).toHaveTextContent("This review changed while the action was open");
    expect(screen.queryByText("stale_review")).not.toBeInTheDocument();
  });
});
