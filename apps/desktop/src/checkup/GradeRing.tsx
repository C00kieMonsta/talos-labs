import type { Grade } from "@talos/core";
import { GRADE_LABELS } from "../app/labels";
import { MOTION, useEased } from "../app/motion";
import { RING_GRADIENT_FILL } from "../components/GradientDefs";

/* The band's 64 px ring: a 6 px track, the gradient arc from 12 o'clock, the grade word inside and never the number (DESIGN-HOME-V2 section 2). */
const RADIUS = 28;
export const RING_CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Decorative: the band's title already says the grade, so the ring is hidden from assistive tech. */
export function GradeRing({ value, grade }: { value: number; grade: Grade }) {
  const clamped = Math.max(0, Math.min(100, value));
  const shown = useEased(clamped, MOTION.fill, MOTION.settle);
  return (
    <div className="ring" aria-hidden="true" data-grade={grade}>
      <svg viewBox="0 0 64 64" focusable="false">
        <circle className="track" cx="32" cy="32" r={RADIUS} />
        <circle className="arc" cx="32" cy="32" r={RADIUS} stroke={RING_GRADIENT_FILL} strokeDasharray={RING_CIRCUMFERENCE} strokeDashoffset={RING_CIRCUMFERENCE * (1 - shown / 100)} />
      </svg>
      <div className="ring-value">{GRADE_LABELS[grade]}</div>
    </div>
  );
}
