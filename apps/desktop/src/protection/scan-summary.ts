import type { FileProtection, FileScan, FileScope } from "./port";

export const FILE_SCOPE_LABELS: Readonly<Record<FileScope, string>> = {
  downloads: "Downloads",
  applications: "Applications in your home folder",
  startup: "Your start-up files",
};

/** Coverage wording also appears in local chat, so it contains no folder or file names. */
export function fileScanCoverage(scan: FileScan): string {
  switch (scan.target?.kind) {
    case "scope": return "Selected area only.";
    case "monitored_folder": return "Monitored folder only.";
    case "changed_files": return "Changed files only. This was not a full folder check.";
    default: return "Exact target not recorded.";
  }
}

export function fileScanLocation(scan: FileScan): string {
  const target = scan.target;
  if (target == null) return `Area: ${FILE_SCOPE_LABELS[scan.scope]}.`;
  if (target.kind === "scope") return `Folder: ${FILE_SCOPE_LABELS[scan.scope]}.`;
  return `Folder: Downloads${target.relativeFolder === null ? "" : `/${target.relativeFolder}`}.`;
}

/** A scan can find a match even when the bounded incident history cannot retain it. */
export function unretainedFileWarning(value: FileProtection | null | undefined): string | null {
  const scan = (value?.lastScan?.unretainedDetections ?? 0) > 0 ? value?.lastScan : value?.lastUnretainedScan;
  const count = scan?.unretainedDetections ?? 0;
  if (scan == null || count <= 0) return null;
  const location = { downloads: "Downloads", applications: "Applications", startup: "startup locations" }[scan.scope];
  const earlier = scan.id !== value?.lastScan?.id ? "Earlier file check: " : "";
  return `${earlier}${count} signature ${count === 1 ? "match" : "matches"} could not be saved because the file alert history is full. Review ${location} with another security tool before opening files there.`;
}
