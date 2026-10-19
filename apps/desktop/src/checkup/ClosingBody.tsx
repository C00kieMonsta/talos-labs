import type { RecordRow } from "./derive";
import { RecordRows } from "./RecordRows";

/** The closing body (DESIGN-HOME-V2 section 2): the still-open rows with their severity marks; a left-alone row is removed, not drawn; nothing with nothing left. */
export function ClosingBody({ rows }: { rows: readonly RecordRow[] }) {
  if (rows.length === 0) return null;
  return <RecordRows rows={rows} />;
}
