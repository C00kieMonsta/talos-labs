import type { FileProtection } from "./port";

/** A scan can find a match even when the bounded incident history cannot retain it. */
export function unretainedFileWarning(value: FileProtection | null | undefined): string | null {
  const scan = (value?.lastScan?.unretainedDetections ?? 0) > 0 ? value?.lastScan : value?.lastUnretainedScan;
  const count = scan?.unretainedDetections ?? 0;
  if (scan == null || count <= 0) return null;
  const location = { downloads: "Downloads", applications: "Applications", startup: "startup locations" }[scan.scope];
  const earlier = scan.id !== value?.lastScan?.id ? "Earlier file check: " : "";
  return `${earlier}${count} signature ${count === 1 ? "match" : "matches"} could not be saved because the file alert history is full. Review ${location} with another security tool before opening files there.`;
}
