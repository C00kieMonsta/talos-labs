import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { FileScan } from "./port";
import { FileScanReport } from "./FileScanReport";

afterEach(cleanup);
const scan: FileScan = {
  id: "saved-scan", scope: "applications", target: { kind: "scope" }, status: "completed",
  startedAt: "2026-10-24T09:30:00Z", finishedAt: "2026-10-24T09:32:00Z",
  filesSeen: 12, filesScanned: 12, detections: 1, skipped: 0, limited: false,
  engineVersion: "1.5.3", databaseAt: "2026-10-23T12:00:00Z",
};

describe("saved file check report", () => {
  it("exposes the scoped, dated outcome before opening technical details", () => {
    render(<FileScanReport scan={scan} />);
    const report = screen.getByRole("region", { name: "Last file check" });
    expect(within(report).getByRole("status").textContent).toBe("File check finished. 12 files checked. 1 match. 0 skipped.");
    expect(within(report).getByText(/Folder: Applications in your home folder/).querySelector("time")?.dateTime).toBe(scan.finishedAt);
    const details = report.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain("ClamAV 1.5.3");
    expect(details.querySelector("time")?.dateTime).toBe(scan.startedAt);
    expect(details.querySelectorAll("time")[1]?.dateTime).toBe(scan.databaseAt);
  });

  it.each([
    { status: "cancelled", skipped: 0, limited: false, outcome: "File check stopped." },
    { status: "failed", skipped: 0, limited: false, outcome: "File check failed." },
    { status: "partial", skipped: 0, limited: false, outcome: "File check is incomplete." },
    { status: "completed", skipped: 2, limited: false, outcome: "File check finished." },
    { status: "completed", skipped: 0, limited: true, outcome: "File check finished." },
  ] as const)("keeps gaps visible for $status with skipped=$skipped and limited=$limited", ({ outcome, ...result }) => {
    render(<FileScanReport scan={{ ...scan, ...result, detections: 0 }} />);
    expect(screen.getByText(new RegExp(outcome.replaceAll(".", "\\."))).textContent).toContain("0 matches.");
    expect(screen.getByText(/Some files could not be checked\. Coverage is incomplete\./).closest("details")).toBeNull();
    expect(screen.queryByText(/Mac is clean|malware.free/i)).toBeNull();
    expect(screen.queryByText("Limited") !== null).toBe(result.limited);
    expect(screen.queryByText(/scan limit was reached/)).toBeNull();
  });

  it.each([
    ["monitored_folder", "Monitored folder only."],
    ["changed_files", "Changed files only. This was not a full folder check."],
  ] as const)("records a Downloads subfolder for a %s check", (kind, coverage) => {
    render(<FileScanReport scan={{ ...scan, scope: "downloads", target: { kind, relativeFolder: "Incoming/Invoices" } }} />);
    expect(screen.getByText(/Folder: Downloads\/Incoming\/Invoices\./)).toBeTruthy();
    expect(screen.getByText(coverage).closest("details")).toBeNull();
    expect(screen.queryByText(/^Folder: Downloads\. Finished:/)).toBeNull();
  });

  it("distinguishes a focused batch in Downloads from a whole-folder check", () => {
    render(<FileScanReport scan={{ ...scan, scope: "downloads", target: { kind: "changed_files", relativeFolder: null } }} />);
    expect(screen.getByText(/Folder: Downloads\. Finished:/)).toBeTruthy();
    expect(screen.getByText("Changed files only. This was not a full folder check.")).toBeTruthy();
  });

  it.each([undefined, null])("does not invent exact coverage for a legacy report with target=%s", target => {
    render(<FileScanReport scan={{ ...scan, target }} />);
    expect(screen.getByText(/Area: Applications in your home folder\./)).toBeTruthy();
    expect(screen.getByText("Exact target not recorded.").closest("details")).toBeNull();
    expect(screen.queryByText(/^Folder:/)).toBeNull();
  });
});
