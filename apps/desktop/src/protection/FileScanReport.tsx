import type { FileScan } from "./port";
import { fileScanCoverage, fileScanLocation } from "./scan-summary";

/** Saved scan evidence stays separate from the current checker and folder selection. */
export function FileScanReport({ scan }: { scan: FileScan }) {
  const incomplete = scan.status !== "completed" || scan.skipped > 0 || scan.limited || (scan.unretainedDetections ?? 0) > 0;
  const outcome = scan.status === "completed" ? "File check finished."
    : scan.status === "cancelled" ? "File check stopped."
    : scan.status === "failed" ? "File check failed." : "File check is incomplete.";
  return <section className="file-check-report" aria-label="Last file check">
    <h4>Last file check</h4>
    <p role="status">{outcome} {scan.filesScanned} files checked. {scan.detections} {scan.detections === 1 ? "match" : "matches"}. {scan.skipped} skipped.</p>
    <p className="muted small">{fileScanLocation(scan)} Finished: <time dateTime={scan.finishedAt}>{new Date(scan.finishedAt).toLocaleString()}</time>.</p>
    <p className="muted small">{fileScanCoverage(scan)}</p>
    {incomplete && <p role="status">Some files could not be checked. Coverage is incomplete.</p>}
    <details><summary>Check details</summary>
      <dl>
        <div><dt>Started</dt><dd><time dateTime={scan.startedAt}>{new Date(scan.startedAt).toLocaleString()}</time></dd></div>
        <div><dt>Files seen</dt><dd>{scan.filesSeen}</dd></div>
        {scan.limited && <div><dt>Coverage</dt><dd>Limited</dd></div>}
        <div><dt>Checker used</dt><dd>ClamAV {scan.engineVersion}</dd></div>
        <div><dt>Detection rules used</dt><dd><time dateTime={scan.databaseAt}>{new Date(scan.databaseAt).toLocaleString()}</time></dd></div>
      </dl>
      <p className="muted small">This is a saved result for the target described above at the time shown. Unreadable files, links, large files and scan limits leave gaps. A file check cannot establish that the Mac is free of malware.</p>
    </details>
  </section>;
}
