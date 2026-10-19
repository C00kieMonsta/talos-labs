import { motionOff } from "../app/motion";
import { CountUp } from "../components/CountUp";

/** The band's count: the 26 px tabular figure, an optional "of n", and the 14 px word under it. */
export function PanelCount({ value, of, word, critical }: { value: number; of: number | null; word: string; critical: boolean }) {
  return (
    <div className="panel-count">
      <div className={critical ? "count count-critical" : "count"}>
        <CountUp value={value} />
        {of !== null && <small> of {of}</small>}
      </div>
      <p className="meta">{word}</p>
    </div>
  );
}

/** The 6 px bar under the band: the accent fill at the fraction, a shimmer while work runs and motion is on. */
export function PanelBar({ fraction, shimmer }: { fraction: number; shimmer: boolean }) {
  const width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
  return (
    <div className={shimmer && !motionOff() ? "bar bar-shimmer" : "bar"} aria-hidden="true">
      <i style={{ width }} />
    </div>
  );
}
