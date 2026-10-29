import { Package } from "lucide-react";
import { isJournalStamp, type RuleResult, type ScanReport } from "@talos/core";
import { useApp } from "../app/context";

const RULE_ID = "TL-MAC-035";
const MAX_REASONABLE_COUNT = 1_000_000;

interface AppCheckCounts {
  readonly bundles: number | null;
  readonly signatures: number | null;
  readonly downloadMarks: number | null;
  readonly inventoryComplete: boolean | null;
}

export type AppCheckSummaryState =
  | { readonly kind: "missing"; readonly observedAt: string }
  | { readonly kind: "active"; readonly status: "fail" | "review" | "unknown"; readonly counts: AppCheckCounts; readonly observedAt: string }
  | { readonly kind: "complete"; readonly counts: AppCheckCounts; readonly observedAt: string }
  | { readonly kind: "not_applicable"; readonly observedAt: string };

function countEvidence(result: RuleResult, key: string): number | null {
  const matches = result.evidence.filter((item) => item.key === key);
  if (matches.length !== 1) return null;
  const entry = matches[0];
  if (entry?.value.kind !== "number") return null;
  const value = entry.value.value;
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_REASONABLE_COUNT ? value : null;
}

export function appCheckObservedAt(value: string, now = Date.now()): string {
  if (!Number.isFinite(now) || !isJournalStamp(value) || Date.parse(value) > now) return "Observation time unavailable";
  const formatted = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(value));
  return `Saved observation from ${formatted}`;
}

function countsFrom(result: RuleResult): AppCheckCounts {
  const bundles = countEvidence(result, "bundleCount");
  const signatures = countEvidence(result, "checkedCount");
  const downloadMarkEvidence = result.evidence.filter((item) => item.key === "quarantineCheckedCount");
  const downloadMarks = countEvidence(result, "quarantineCheckedCount");
  const coherent = bundles !== null && signatures !== null && signatures <= bundles
    && (downloadMarkEvidence.length === 0 || downloadMarks !== null && downloadMarks <= bundles);
  const inventory = result.evidence.find((item) => item.key === "inventoryComplete");
  const inventoryComplete = inventory?.value.kind === "bool" ? inventory.value.value : null;
  return coherent ? { bundles, signatures, downloadMarks, inventoryComplete } : { bundles: null, signatures: null, downloadMarks: null, inventoryComplete };
}

/** A display-only summary from the saved app rule result. It never starts a check. */
export function deriveAppCheckSummary(report: ScanReport | null, now = Date.now()): AppCheckSummaryState {
  const observedAt = report === null ? "Observation time unavailable" : appCheckObservedAt(report.collectedAt, now);
  const result = report?.results.find((item) => item.ruleId === RULE_ID);
  if (result === undefined) return { kind: "missing", observedAt };
  if (result.status === "not_applicable") return { kind: "not_applicable", observedAt };

  const counts = countsFrom(result);
  if (result.status === "fail" || result.status === "review" || result.status === "unknown") {
    return { kind: "active", status: result.status, counts, observedAt };
  }

  const complete = counts.bundles !== null
    && counts.inventoryComplete === true
    && counts.signatures !== null
    && counts.signatures >= counts.bundles
    && (counts.bundles === 0 || counts.downloadMarks !== null && counts.downloadMarks >= counts.bundles);
  return complete ? { kind: "complete", counts, observedAt } : { kind: "active", status: "unknown", counts, observedAt };
}

function countLines(counts: AppCheckCounts): string[] {
  const lines: string[] = [];
  if (counts.bundles !== null && counts.signatures !== null) {
    lines.push(`Signatures read for ${counts.signatures} of ${counts.bundles} listed apps`);
  }
  if (counts.bundles !== null && counts.downloadMarks !== null) {
    lines.push(`Download marks read for ${counts.downloadMarks} of ${counts.bundles} listed apps`);
  }
  return lines;
}

export function AppCheckSummary({ report, placement }: { readonly report: ScanReport | null; readonly placement: "active" | "complete" }) {
  const { router } = useApp();
  const summary = deriveAppCheckSummary(report);
  const openDetails = () => router.navigate({ name: "finding", ruleId: "TL-MAC-035" });
  if (placement === "complete") {
    if (summary.kind !== "complete") return null;
    return <div className="app-check-summary-compact">
      <p className="workspace-meta">{summary.observedAt}</p>
      <button type="button" className="guided-link" onClick={openDetails}>Review app check</button>
    </div>;
  }
  if (summary.kind === "complete" || summary.kind === "not_applicable") return null;

  const title = summary.kind === "missing" ? "No saved app check"
    : summary.status === "fail" ? "App review needed"
      : summary.status === "review" ? "App check found something to review"
        : "Could not check all apps";
  const description = summary.kind === "missing" ? "Run a Mac check to collect an app signature result."
    : summary.status === "fail" ? "The check found at least one app with no code signature and no download mark. This does not identify an app as malware."
      : summary.status === "review" ? "The saved result has a detail to review. It does not show that an app is malware."
        : summary.counts.inventoryComplete === false
          ? "The app inventory could not be completed. Listed app counts are lower bounds, and this result does not cover every app."
          : "Some apps could not be fully checked. This result does not cover every app.";
  const counts = summary.kind === "active" ? countLines(summary.counts) : [];

  return <article className="workspace-card app-check-summary" data-kind="app-signatures">
    <div className="workspace-card-heading"><Package size={18} aria-hidden="true" /><h3>{title}</h3></div>
    <p className="muted small">{description}</p>
    {counts.length > 0 && <ul className="app-check-summary-counts">{counts.map((line) => <li key={line}>{line}</li>)}</ul>}
    {summary.kind === "active" && summary.status === "unknown" && counts.length === 0 && <p className="workspace-meta">Coverage counts are unavailable in this saved result.</p>}
    <p className="workspace-meta">{summary.observedAt}</p>
    <p className="workspace-meta">This check reads code signatures and quarantine download-mark attributes for up to 60 apps in /Applications and ~/Applications. It does not assess malware or show whether Gatekeeper allowed an app to open.</p>
    <button type="button" className="toolbar-button" onClick={openDetails}>See app check details</button>
  </article>;
}
