import type { ActivityEvent } from "@talos/core";
import { useFixActivity } from "../activity/useActivity";
import { ACTIVITY, BATCH } from "../guided/copy";
import type { FixingState } from "../scan/machine";
import type { RecordRow } from "./derive";
import { ActivityRows, RecordRows, activityRow } from "./RecordRows";
import type { ActivityRowView } from "./RecordRows";

/** The three rows of a batch (ACTIVITY.rows): getting ready, fixing n things, checking it worked; the per-item rows fold into the middle one, the list above draws them. */
export function batchActivity(events: readonly ActivityEvent[], count: number): ActivityRowView[] {
  const prep = events.find((e) => e.kind === "preparing") ?? null;
  const admin = events.find((e) => e.kind === "fixing" && e.ruleId === null) ?? null;
  const items = events.filter((e) => e.kind === "fixing" && e.ruleId !== null);
  const check = events.find((e) => e.kind === "rechecking") ?? null;
  const fixLabel = count === 1 ? ACTIVITY.rows.batchAdminOne : ACTIVITY.rows.batchAdmin.replace("{n}", String(count));
  const pending = (key: string, label: string): ActivityRowView => ({ key, label, state: "pending", word: null });
  let fix: ActivityRowView;
  // A user-level item still running keeps the row working after the admin block; the admin row carries the password word while the dialog is up.
  if (items.some((e) => e.status === "running") || (items.length > 0 && check === null)) fix = { key: "fixing", label: fixLabel, state: "working", word: ACTIVITY.words.working };
  else if (admin !== null) fix = activityRow(admin, fixLabel);
  else if (items.length > 0) fix = { key: "fixing", label: fixLabel, state: items.every((e) => e.status === "failed") ? "failed" : "done", word: items.every((e) => e.status === "failed") ? ACTIVITY.words.didNotChange : ACTIVITY.words.done };
  else fix = pending("fixing", fixLabel);
  return [prep === null ? pending("preparing", ACTIVITY.rows.preparing) : activityRow(prep), fix, check === null ? pending("rechecking", ACTIVITY.rows.checking) : activityRow(check)];
}

export interface WorkingBodyProps {
  readonly cardId: string;
  readonly rows: readonly RecordRow[];
  readonly noted: readonly RecordRow[];
  readonly fixing: FixingState | null;
  readonly preparing: boolean;
}

/** The working body (DESIGN-HOME-V2 section 2): the batch rows with their words, the three activity rows under a hairline, then the noted rows waiting. No foot. */
export function WorkingBody({ cardId, rows, noted, fixing, preparing }: WorkingBodyProps) {
  const events = useFixActivity(cardId, fixing, preparing);
  return (
    <>
      <RecordRows rows={rows} />
      <ActivityRows rows={batchActivity(events, rows.length)} />
      {noted.length > 0 && (
        <>
          <p className="label">{BATCH.thenLabel}</p>
          <RecordRows rows={noted} noted />
        </>
      )}
    </>
  );
}
