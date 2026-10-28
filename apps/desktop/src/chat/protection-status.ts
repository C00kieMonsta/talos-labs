import type { ScanReport, WatchState } from "@talos/core";
import type { AdvisoryPort, AdvisoryStatus, ResearchStatus } from "../advisories/port";
import type { FileProtection, ProtectionPort } from "../protection/port";
import { unretainedFileWarning } from "../protection/scan-summary";
import { parseIsoTime } from "../time/iso-time";

export interface ProtectionStatusSources {
  readonly report: ScanReport | null;
  readonly watch: WatchState | null;
  readonly watchEnabled: boolean;
  readonly fullVersion: boolean;
  readonly protection: Pick<ProtectionPort, "status">;
  readonly advisories: Pick<AdvisoryPort, "status" | "researchStatus">;
  readonly now: number;
}

/** Each local read has its own deadline. One failed source must not hide the others. */
function read<T>(get: () => Promise<T>): Promise<T | null> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 5000);
    void Promise.resolve().then(get).then(finish, () => finish(null));
  });
}

function observedTime(value: string | null, now: number): number | null {
  const parsed = parseIsoTime(value);
  return parsed !== null && Number.isFinite(now) && parsed <= now ? parsed : null;
}

function date(parsed: number | null): string {
  return parsed === null ? "time unavailable" : new Date(parsed).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

function settings(report: ScanReport | null, now: number): string {
  if (report === null) return "Mac settings: no check-up result yet.";
  const { fail, review, unknown } = report.score.counts;
  const checkedAt = observedTime(report.scannedAt, now);
  return `Mac settings: ${fail} failing, ${review} for review, ${unknown} unavailable. Last check: ${date(checkedAt)}.${checkedAt === null ? " Freshness is unverified." : ""}`;
}

function watch(source: ProtectionStatusSources, now: number): string {
  if (!source.fullVersion) return "Settings watch: requires the full version.";
  const value = source.watch;
  const counts = value === null ? "" : `${value.items.length} ${value.items.length === 1 ? "change" : "changes"} to review, ${value.unavailable.length} ${value.unavailable.length === 1 ? "probe" : "probes"} unavailable`;
  const saved = value?.licensed && (value.items.length > 0 || value.unavailable.length > 0) ? ` Saved results: ${counts}.` : "";
  if (!source.watchEnabled || value?.enabled === false) return `Settings watch: off.${saved}`;
  if (value === null || !value.licensed) return "Settings watch: status unavailable.";
  if (value.pausedUntil !== null) {
    const until = parseIsoTime(value.pausedUntil);
    if (until === null || !Number.isFinite(now)) return `Settings watch: pause status unavailable; ${counts}.`;
    if (until > now) return `Settings watch: paused until ${date(until)}.${saved}`;
  }
  if (value.firstRun || value.lastCheckAt === null) return `Settings watch: waiting for the first check.${saved}`;
  const checkedAt = observedTime(value.lastCheckAt, now);
  if (checkedAt === null) return `Settings watch: last check time unavailable; ${counts}. Freshness is unverified.`;
  return `Settings watch: ${value.checking ? "checking" : "on"}; ${counts}. Last check: ${date(checkedAt)}.`;
}

function files(value: FileProtection | null, now: number): readonly string[] {
  if (value === null) return ["File checks: status unavailable.", "Downloads monitoring: status unavailable."];
  const engineAvailable = value.engine.installed && value.engine.databasePresent;
  const engineReady = engineAvailable && !value.engine.stale;
  const readiness = engineReady ? "ready" : engineAvailable ? "update needed" : "setup needed";
  const active = value.incidents.filter(item => item.state !== "moved_aside" && item.state !== "restored");
  const detections = active.filter(item => !item.testFile).length;
  const testFiles = active.length - detections;
  const scan = value.lastScan;
  const unretained = unretainedFileWarning(value);
  const checkedAt = observedTime(scan?.finishedAt ?? null, now);
  const matchLabel = `${detections} non-test signature match${detections === 1 ? "" : "es"} to review${testFiles === 0 ? "" : `, ${testFiles} scanner test file${testFiles === 1 ? "" : "s"}`}`;
  const fileLine = `File checks: ${readiness}; ${matchLabel}.${value.busy ? " A file protection task is running." : ""}${value.engine.stale ? " Signatures need an update." : ""} ${scan === null ? "No file scan result yet." : `Last saved ${scan.scope} check: ${scan.status}, ${scan.filesScanned} files checked, ${scan.skipped} skipped${scan.limited ? ", scan limit reached" : ""}. ${date(checkedAt)}.${checkedAt === null ? " Freshness is unverified." : ""}`}`;
  const monitor = value.monitor;
  const state = !monitor.enabled ? "off" : !engineReady || !monitor.running ? "paused" : "on";
  return [fileLine, ...(unretained === null ? [] : [unretained]), `Downloads monitoring: ${state}.${monitor.coverageGap ? " Some files could not be checked; coverage is incomplete." : ""}${monitor.lastError !== null ? " The latest check had an error." : ""}`];
}

function software(value: AdvisoryStatus | null, now: number): string {
  if (value === null) return "Software checks: status unavailable.";
  const report = value.report;
  const line = report === null ? "no saved inventory result." : (() => {
    const current = report.findings.filter(finding => finding.current).length;
    const retained = report.findings.length - current;
    const checkedAt = observedTime(report.checkedAt, now);
    return `${current} ${checkedAt === null ? "saved" : "current"} published advisory match${current === 1 ? "" : "es"} in checked software${retained === 0 ? "" : `, ${retained} retained finding${retained === 1 ? "" : "s"} from an incomplete check`}. Last check: ${date(checkedAt)}.${checkedAt === null ? " Freshness is unverified." : ""}${report.gaps.length > 0 || report.unevaluated > 0 ? " Coverage is incomplete." : ""}`;
  })();
  return `Software checks: ${line}${value.stale ? " Advisory data needs an update." : ""}${value.lastError !== null ? " The latest check had an error." : ""}${value.busy ? " A check is running." : ""}`;
}

function research(value: ResearchStatus | null, now: number): string {
  if (value === null) return "Internet research: status unavailable.";
  const report = value.report;
  const checkedAt = observedTime(report?.checkedAt ?? null, now);
  return `Internet research: ${value.settings.enabled ? "on" : "off"}. ${report === null ? "No successful report yet." : `Last saved report: ${date(checkedAt)}.${value.stale || checkedAt === null ? " Needs refresh." : ""}`} ${value.lastError === null ? "" : "Latest attempt failed. "}${value.busy ? "Research is running. " : ""}Product matches do not prove this Mac is affected.`;
}

/** Fixed local prose. No paths, model text, raw errors, scans or cloud requests. */
export async function protectionStatus(source: ProtectionStatusSources): Promise<readonly string[]> {
  const [fileStatus, advisoryStatus, researchStatus] = await Promise.all([
    source.fullVersion ? read(() => source.protection.status()) : Promise.resolve(null),
    read(() => source.advisories.status()),
    read(() => source.advisories.researchStatus()),
  ]);
  const now = source.now;
  return [
    settings(source.report, now),
    watch(source, now),
    ...(source.fullVersion ? files(fileStatus, now) : ["File checks and Downloads monitoring: require the full version."]),
    software(advisoryStatus, now),
    research(researchStatus, now),
    "These are saved observations, not a guarantee that this Mac is threat-free. No scan or AI request was started.",
  ];
}
