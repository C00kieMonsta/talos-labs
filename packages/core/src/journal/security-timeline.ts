import type { JournalEntry, SecurityActivityEvent } from "./types";
import { isJournalStamp } from "./parse";

export type SecurityTimelineSource = "settings" | "watch" | "files" | "software" | "research";
export type SecurityTimelineSeverity = "info" | "notice" | "warning" | "danger";
export type SecurityTimelineCoverage = "complete" | "partial" | "unknown";

export interface SecurityTimelineItem {
  readonly id: string;
  readonly at: string;
  readonly source: SecurityTimelineSource;
  readonly severity: SecurityTimelineSeverity;
  readonly coverage: SecurityTimelineCoverage;
  readonly title: string;
  readonly summary: string;
  readonly evidenceRefs: readonly string[];
}

const ID_PREFIX = "journal:v2:";

function stableId(at: string, card: Omit<SecurityTimelineItem, "id" | "at">): string {
  // Native rows have no immutable identifier. The fixed authored projection is bounded and
  // uniquely identifies different displayed evidence without hashing or raw journal fields.
  const projection = JSON.stringify([
    at,
    card.source,
    card.severity,
    card.coverage,
    card.title,
    card.summary,
    [...card.evidenceRefs].sort(),
  ]);
  return `${ID_PREFIX}${encodeURIComponent(projection)}`;
}

export interface SecurityTimelineOptions {
  readonly now?: Date;
  readonly limit?: number;
}

interface Candidate extends SecurityTimelineItem {
  readonly order: number;
}

function ref(prefix: string, value: string | undefined): string[] {
  return value === undefined ? [] : [`${prefix}:${value}`];
}

function activityCard(event: SecurityActivityEvent): Omit<SecurityTimelineItem, "id" | "at"> {
  const source: SecurityTimelineSource = event.source === "file_scan" || event.source === "file_monitor"
    ? "files"
    : event.source === "software_inventory" ? "software"
      : event.source === "software_update" ? "software" : "research";
  const isDetection = event.activity === "detection_recorded";
  const failed = event.outcome === "failed";
  const partial = event.outcome === "partial" || event.outcome === "cancelled" || (event.skipped ?? 0) > 0;
  const isCheck = ["scan_completed", "software_check_completed", "software_research_completed"].includes(event.activity);
  const titles: Record<SecurityActivityEvent["activity"], string> = {
    scan_completed: "File scan completed",
    detection_recorded: event.testFile === true ? "Test file detected" : "File detection recorded",
    item_moved_aside: "Item moved aside",
    item_restored: "Item restored",
    process_response_recorded: "Process response recorded",
    software_check_completed: "Software check completed",
    software_update_recorded: "Software update recorded",
    software_research_completed: "Software research completed",
  };
  const checkName = event.activity === "scan_completed" ? "File scan"
    : event.activity === "software_check_completed" ? "Software check"
      : event.activity === "software_research_completed" ? "Software research" : null;
  const title = checkName !== null ? `${checkName} ${failed ? "failed" : event.outcome === "cancelled" ? "stopped" : partial ? "incomplete" : "completed"}`
    : event.activity === "item_moved_aside" && partial ? "File move incomplete"
      : event.activity === "item_restored" && partial ? "File restore incomplete"
        : event.activity === "software_update_recorded" ? "Software update operation recorded" : titles[event.activity];
  const status = failed ? "Talos recorded that the operation failed."
    : partial ? "Talos recorded an incomplete operation."
      : event.outcome === "detected" ? (event.testFile === true ? "A security test file was detected." : "Talos recorded a detection.")
        : event.activity === "process_response_recorded" ? "Talos recorded a process response."
          : event.activity === "item_moved_aside" ? "Talos recorded an item move."
            : event.activity === "item_restored" ? "Talos recorded an item restore."
              : event.activity === "software_update_recorded" ? "Talos recorded the software update operation outcome."
                : event.outcome === "succeeded" ? "Talos recorded a successful operation."
                  : "Talos recorded a completed check.";
  const counts = [
    event.itemsChecked === undefined ? null : `${event.itemsChecked} item${event.itemsChecked === 1 ? "" : "s"} checked.`,
    event.detections === undefined ? null : `${event.detections} detection${event.detections === 1 ? "" : "s"}.`,
    event.skipped === undefined || event.skipped === 0 ? null : `${event.skipped} item${event.skipped === 1 ? "" : "s"} skipped.`,
  ].filter((part): part is string => part !== null);
  const fileScopes = { downloads: "Downloads", applications: "Applications", startup: "Startup locations" } as const;
  const scope = source === "files" && event.scope !== undefined && event.scope !== "system" ? `Scope: ${fileScopes[event.scope]}.` : null;
  return {
    source,
    severity: failed ? "danger" : isDetection ? (event.testFile === true ? "notice" : "warning")
      : (event.detections ?? 0) > 0 ? "warning" : partial ? "notice" : "info",
    coverage: partial ? "partial" : !failed && isCheck && event.outcome === "completed" ? "complete" : "unknown",
    title,
    summary: [status, ...counts, ...(scope === null ? [] : [scope])].join(" "),
    evidenceRefs: ref("subject", event.subjectId),
  };
}

function project(entry: JournalEntry): Omit<SecurityTimelineItem, "id" | "at"> | null {
  if (entry.kind === "security_activity") return activityCard(entry);
  if (entry.kind === "watch_investigation") {
    return {
      source: "watch", severity: entry.rating === "act_now" ? "danger" : entry.rating === "keep_an_eye" ? "warning" : "info",
      coverage: "unknown", title: "Watch assessment recorded",
      summary: "Talos recorded an assessment for a signal.",
      evidenceRefs: [...ref("signal", entry.signalId), ...ref("round", entry.roundId)],
    };
  }
  if (entry.kind === "watch_signal") {
    const action: Record<typeof entry.action, string> = {
      acknowledged: "acknowledged this signal", that_was_me: "marked this signal as yours",
      not_mine: "marked this signal as unrecognised", snoozed: "snoozed this signal",
    };
    return { source: "watch", severity: entry.action === "not_mine" ? "warning" : "info", coverage: "complete",
      title: "Watch signal updated", summary: `You ${action[entry.action]}.`, evidenceRefs: ref("signal", entry.signalId) };
  }
  if (entry.kind === "notification_shown" && entry.delivered) {
    return { source: "watch", severity: entry.grade === "act" ? "warning" : "notice", coverage: "complete",
      title: "Security notification shown", summary: "Talos showed a notification about a monitored signal.", evidenceRefs: ref("signal", entry.signalId) };
  }
  if (entry.kind === "watch_cycle" && (entry.probes.changed.length > 0 || entry.signalsChanged > 0)) {
    const changed = entry.probes.changed.length;
    return { source: "watch", severity: entry.rating === "act_now" ? "danger" : entry.rating === "keep_an_eye" ? "warning" : "notice",
      coverage: entry.probes.unavailable.length > 0 || entry.probes.skipped.length > 0 ? "partial" : "complete", title: "Security check found changes",
      summary: `${changed} monitored areas changed${entry.signalsChanged > 0 ? `; ${entry.signalsChanged} signals changed` : ""}.`,
      evidenceRefs: [] };
  }
  if (entry.kind === "checkup_finished") {
    const unavailable = entry.sections.filter((section) => !section.ok).length;
    return { source: "settings", severity: unavailable > 0 || entry.cancelled ? "notice" : "info",
      coverage: unavailable > 0 || entry.cancelled ? "partial" : "complete", title: entry.cancelled ? "Checkup stopped" : "Checkup completed",
      summary: `${entry.sections.length - unavailable} of ${entry.sections.length} security areas were available${unavailable > 0 ? `; ${unavailable} unavailable` : ""}.`, evidenceRefs: [] };
  }
  if (entry.kind === "report_saved") {
    const concerns = entry.counts.fail + entry.counts.review;
    const unknown = entry.counts.unknown;
    const rules = entry.rules.filter((rule) => rule.status === "fail" || rule.status === "review").map((rule) => `rule:${rule.ruleId}`);
    return { source: "settings", severity: entry.counts.fail > 0 ? "warning" : concerns > 0 ? "notice" : "info",
      coverage: entry.counts.unknown > 0 ? "partial" : "complete", title: "Security checkup saved",
      summary: `${entry.counts.fail} failed checks; ${entry.counts.review} need review; ${unknown} unknown.`, evidenceRefs: rules };
  }
  if (entry.kind === "fix_applied") {
    return { source: entry.table === "watch" ? "watch" : "settings", severity: entry.outcome === "failed" ? "danger" : "notice",
      coverage: "unknown", title: entry.outcome === "ok" ? "Security change ran" : "Security change failed",
      summary: entry.outcome === "ok" ? "The command completed. A recheck is needed to verify the setting." : "The command did not complete. A recheck can show the current setting.",
      evidenceRefs: entry.id.startsWith("TL-") ? [`rule:${entry.id}`] : [`action:${entry.id}`] };
  }
  if (entry.kind === "batch_applied") {
    const failed = entry.items.filter((item) => item.status === "failed").length;
    const completed = entry.items.filter((item) => item.status === "done").length;
    const notRun = entry.items.filter((item) => item.status === "not_run").length;
    const title = completed === 0 && failed === 0 && notRun > 0 ? "Security commands did not run" : "Security commands ran";
    return { source: "settings", severity: failed > 0 || notRun > 0 ? "warning" : "notice", coverage: "unknown",
      title, summary: `Commands completed: ${completed}; failed: ${failed}; not run: ${notRun}. A recheck is needed to verify the settings.`,
      evidenceRefs: entry.items.filter((item) => item.id.startsWith("TL-")).map((item) => `rule:${item.id}`) };
  }
  if (entry.kind === "section_rechecked" && !entry.ok) {
    return { source: "settings", severity: "notice", coverage: "partial", title: "Security area could not be checked",
      summary: "Talos could not read this security area during the recheck.", evidenceRefs: [] };
  }
  return null;
}

/**
 * Build a local, deterministic timeline from typed journal lines. Related refs come only from
 * shared identifiers. Identical projections receive occurrence suffixes in journal order. Since
 * native rows have no immutable IDs, removing an earlier identical duplicate can renumber only
 * that indistinguishable duplicate group. Changed projections never inherit the same base ID.
 */
export function buildSecurityTimeline(entries: readonly JournalEntry[], options: SecurityTimelineOptions = {}): readonly SecurityTimelineItem[] {
  const nowMs = (options.now ?? new Date()).getTime();
  if (!Number.isFinite(nowMs)) return [];
  const limit = options.limit === undefined ? 500 : Math.max(0, Math.min(2000, Math.trunc(options.limit)));
  if (limit === 0) return [];
  const candidates: Candidate[] = [];
  const occurrences = new Map<string, number>();
  entries.forEach((entry, order) => {
    if (!isJournalStamp(entry.at)) return;
    const atMs = Date.parse(entry.at);
    if (!Number.isFinite(atMs) || atMs > nowMs) return;
    const card = project(entry);
    if (card === null) return;
    const baseId = stableId(entry.at, card);
    const occurrence = occurrences.get(baseId) ?? 0;
    occurrences.set(baseId, occurrence + 1);
    candidates.push({ ...card, id: `${baseId}:${occurrence}`, at: entry.at, order });
  });
  candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.order - a.order);
  return candidates.slice(0, limit).map(({ order: _order, ...item }) => item);
}
