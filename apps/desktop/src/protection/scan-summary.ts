import type { FileScan } from "./port";

/** A scan can find a match even when the bounded incident history cannot retain it. */
export function unretainedDetectionWarning(scan: FileScan | null | undefined): string | null {
  const count = scan?.unretainedDetections ?? 0;
  if (scan == null || count <= 0) return null;
  const location = { downloads: "Downloads", applications: "Applications", startup: "startup locations" }[scan.scope];
  return `${count} signature ${count === 1 ? "match" : "matches"} could not be saved because the file alert history is full. Review ${location} with another security tool before opening files there.`;
}
