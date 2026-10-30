import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

import {
  choosePasswordVariant,
  clearPasswordReview,
  exportPasswordReview,
  importPasswordSource,
  passwordReviewStatus,
} from "./bridge";

beforeEach(async () => {
  await clearPasswordReview();
});

describe("password review preview bridge", () => {
  it("shows made-up metadata after an example import and carries no passwords", async () => {
    const empty = await passwordReviewStatus();
    expect(empty.sources).toEqual([]);
    const imported = await importPasswordSource("apple");
    expect(imported?.sources).toEqual([{ source: "apple", count: 3, skipped: 0 }]);
    expect(imported?.accounts.map(account => account.url)).toContain("https://accounts.example.test/");
    expect(JSON.stringify(imported)).not.toContain("password");
    expect(JSON.stringify(imported)).not.toContain("secret");
  });

  it("lets the example workflow resolve a conflict, but never saves an export", async () => {
    await importPasswordSource("apple");
    const imported = await importPasswordSource("chrome");
    const conflict = imported?.accounts.find(account => account.id === "preview-example-1");
    expect(conflict?.selectedVariantId).toBeNull();
    const selected = await choosePasswordVariant(imported!.revision, conflict!.id, "preview-example-1-chrome");
    expect(selected.accounts.find(account => account.id === conflict!.id)?.selectedVariantId).toBe("preview-example-1-chrome");
    await expect(exportPasswordReview(selected.revision, "apple", true)).rejects.toThrow("CSV export is available in the Talos Mac app");
  });

  it("clears the example import from the preview state", async () => {
    await importPasswordSource("chrome");
    const cleared = await clearPasswordReview();
    expect(cleared.sources).toEqual([]);
    expect(cleared.accounts).toEqual([]);
  });
});
