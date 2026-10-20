import type { ReactNode, RefObject } from "react";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { Hero } from "../components/Hero";
import { Icon } from "../components/Icon";
import { dailyIcon, drawsDailyLine } from "../daily/DailyCard";
import { CHECKUP, DAILY, RESULT } from "../guided/copy";
import type { PanelBandView } from "./derive";
import { GradeRing } from "./GradeRing";
import { PanelBar, PanelCount } from "./PanelCount";

/** The eyebrow: "Your check-up" before the since line, else "Today:" before the daily line (its word dropped on an urgent band), else "Your check-up" alone. */
function Eyebrow({ eyebrow }: { eyebrow: PanelBandView["eyebrow"] }) {
  const { since, reading, dropWord, dropIcon } = eyebrow;
  if (since !== null) return <p className="eyebrow">{`${CHECKUP.eyebrow} · ${since}`}</p>;
  if (!drawsDailyLine(reading)) return <p className="eyebrow">{CHECKUP.eyebrow}</p>;
  return (
    <p className="eyebrow">
      {`${DAILY.label} `}
      {!dropIcon && <Icon icon={dailyIcon(reading.kind)} size={16} className="daily-word-icon" />}
      {!dropWord && <span className="daily-word">{reading.word}</span>}
      <span className="daily-clause">{reading.clause}</span>
    </p>
  );
}

/** The password line, on the result foot and as the working band's lead. */
export function PasswordLine() {
  return (
    <p className="password">
      <Icon icon={ICONS.password} size={16} />
      {RESULT.password}
    </p>
  );
}

/** The Full check-up, then the element with this id two frames later once it has drawn. */
export function openOverviewAt(navigate: (route: { name: "overview" }) => void, id: string): void {
  navigate({ name: "overview" });
  const scroll = () => document.getElementById(id)?.scrollIntoView({ block: "start" });
  if (typeof requestAnimationFrame !== "function") return;
  requestAnimationFrame(() => requestAnimationFrame(scroll));
}

/** The aside's way to the Full check-up's Set aside card. */
export function openSetAside(navigate: (route: { name: "overview" }) => void): void {
  openOverviewAt(navigate, "set-aside");
}

/** The band: the spiral, the eyebrow, the h1, a lead or the urgent line, the ring or the count at the right, the bar (DESIGN-HOME-V2 section 2). */
export function PanelBand({ band, busy, children, bandRef, titleRef, onAside }: { band: PanelBandView; busy: boolean; children?: ReactNode; bandRef?: (el: HTMLDivElement | null) => void; titleRef?: RefObject<HTMLHeadingElement | null>; onAside?: () => void }) {
  const { right } = band;
  return (
    <div className="panel-head" ref={bandRef}>
      <Hero kind="spiral" size={360} writing={busy} />
      <div className="panel-head-row">
        <div className="panel-head-text">
          <Eyebrow eyebrow={band.eyebrow} />
          <h1 className="panel-title" tabIndex={-1} ref={titleRef}>
            {band.title}
          </h1>
          {band.lead !== null && <p className="panel-lead">{band.lead}</p>}
          {band.aside !== null && (
            <button type="button" className="guided-link panel-aside" onClick={onAside}>
              {band.aside}
            </button>
          )}
          {band.urgent !== null && (
            <p className="panel-urgent">
              <Icon icon={SEVERITY_ICONS.critical} size={16} />
              {band.urgent}
            </p>
          )}
          {band.password && <PasswordLine />}
          {children}
        </div>
        {right !== null && right.kind === "ring" && <GradeRing value={right.value} grade={right.grade} />}
        {right !== null && right.kind === "count" && <PanelCount value={right.value} of={right.of} word={right.word} critical={right.critical} />}
      </div>
      {band.bar !== null && <PanelBar fraction={band.bar.fraction} shimmer={band.bar.shimmer} />}
    </div>
  );
}
