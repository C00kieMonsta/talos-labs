import { useEffect, useMemo } from "react";
import type { RefObject } from "react";
import type { ScanReport, SectionKey, Severity } from "@talos/core";
import { SECTION_KEYS } from "@talos/core";
import { useApp } from "../app/context";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { motionOff } from "../app/motion";
import { Icon } from "../components/Icon";
import type { ChatHandlers } from "../chat/handlers";
import { CHAT, CHECKUP } from "../guided/copy";
import type { PacerView, RowState } from "../scan/useScanPacer";
import type { PanelBandView } from "./derive";
import { PanelBand } from "./PanelBand";

/** The failing findings per area, with the worst severity, read off the report the engine already holds. */
export function foundByArea(report: ScanReport | null): Readonly<Partial<Record<SectionKey, { count: number; severity: Severity }>>> {
  const out: Partial<Record<SectionKey, { count: number; severity: Severity }>> = {};
  if (report === null) return out;
  for (const finding of report.findings) {
    const key = finding.requires[0];
    if (key === undefined || finding.status !== "fail") continue;
    const have = out[key];
    out[key] = { count: (have?.count ?? 0) + 1, severity: have?.severity === "critical" ? "critical" : finding.severity === "critical" ? "critical" : (have?.severity ?? finding.severity) };
  }
  return out;
}

/** The row's drawn state: a tick, a mark with the count, the spinner, a hollow dot. */
export function areaState(row: RowState): "done" | "found" | "active" | "pending" {
  switch (row) {
    case "fine":
    case "checked":
    case "review":
    case "unavailable":
      return "done";
    case "attention":
      return "found";
    case "checking":
    case "prompting":
      return "active";
    case "pending":
      return "pending";
  }
}

function AreaIcon({ state, severity, still }: { state: ReturnType<typeof areaState>; severity: Severity | null; still: boolean }) {
  switch (state) {
    case "done":
      return <Icon icon={ICONS.check} size={16} />;
    case "found":
      return <Icon icon={severity === "critical" ? SEVERITY_ICONS.critical : SEVERITY_ICONS.high} size={16} />;
    case "active":
      return <Icon icon={ICONS.spinner} size={16} className={still ? undefined : "spin"} />;
    case "pending":
      return <span className="dot" />;
  }
}

/** The diagnosing band's lines: the preparing title, the prompting lead, else the areas count. */
export function diagnosingBand(pacer: PacerView): PanelBandView {
  const m = SECTION_KEYS.length;
  const preparing = pacer.phase !== "areas";
  const prompting = pacer.rows.loginItems === "prompting";
  return {
    eyebrow: { since: null, reading: null, dropWord: false, dropIcon: false },
    title: preparing ? CHAT.progressPreparing : CHECKUP.diagnosingTitle,
    lead: prompting ? CHAT.progressPrompting : CHECKUP.progressAreas.replace("{m}", String(m)).replace("{n}", String(pacer.revealed)).replace("{m}", String(m)),
    aside: null,
    urgent: null,
    right: { kind: "count", value: pacer.found.attention, of: null, word: CHECKUP.foundSoFar, critical: true },
    bar: { fraction: pacer.progress, shimmer: true },
  };
}

/** The one status line the chat's status element speaks: the progress count, the preparing line, the prompting line. */
export function diagnosingStatus(pacer: PacerView): string {
  if (pacer.rows.loginItems === "prompting") return CHAT.progressPrompting;
  if (pacer.phase !== "areas") return CHAT.progressPreparing;
  return CHAT.progress.replace("{n}", String(pacer.revealed)).replace("{m}", String(SECTION_KEYS.length));
}

/** The diagnosing panel (DESIGN-HOME-V2 section 2): the band over the pacer, the 17 area rows in the reveal order, the lock line. The pacer is the chat hook's, so one reveal timer runs. */
export function Diagnosing({ pacer, handlers, bandRef, titleRef, announce = true }: { pacer: PacerView; handlers: Pick<ChatHandlers, "explainState">; bandRef?: (el: HTMLDivElement | null) => void; titleRef?: RefObject<HTMLHeadingElement | null>; announce?: boolean }) {
  const { scan } = useApp();
  const still = motionOff();
  const report = scan.scan.kind === "presenting" ? scan.scan.report : null;
  const found = useMemo(() => foundByArea(report), [report]);
  const status = diagnosingStatus(pacer);
  useEffect(() => { if (announce) handlers.explainState(status); }, [status, handlers, announce]);
  // One spinner: the area being read (the first active row); the rows the pacer's clock has reached but not revealed keep the hollow dot.
  const spinning = SECTION_KEYS.findIndex((key) => areaState(pacer.rows[key]) === "active");
  return (
    <>
      <PanelBand band={diagnosingBand(pacer)} busy={false} bandRef={bandRef} titleRef={titleRef} />
      <div className="panel-body">
        <ul className="areas">
          {SECTION_KEYS.map((key, index) => {
            const raw = areaState(pacer.rows[key]);
            const state = raw === "active" && index !== spinning ? "pending" : raw;
            const hit = state === "found" ? (found[key] ?? null) : null;
            // A revealed row remounts, so the entrance plays once as it lands.
            return (
              <li key={`${key}:${state === "pending" || state === "active" ? "wait" : "in"}`} className={state === "pending" || state === "active" || still ? "area" : "area msg-in"} data-s={state}>
                <AreaIcon state={state} severity={hit?.severity ?? null} still={still} />
                <span className="area-text">{CHECKUP.areas[key]}</span>
                {hit !== null && <span className="tag">{CHECKUP.toFix.replace("{n}", String(hit.count))}</span>}
              </li>
            );
          })}
        </ul>
        <p className="meta-line">
          <Icon icon={ICONS.lock} size={16} />
          {CHECKUP.privacy}
        </p>
      </div>
    </>
  );
}
