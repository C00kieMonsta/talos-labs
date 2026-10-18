import { localDayKey } from "@talos/core";
import { dailyNow } from "../daily/clock";
import type { BriefProvider } from "../scan/machine";
import { EMPTY_STORED_BRIEF } from "./brief-store";
import type { BriefStore, StoredBrief } from "./brief-store";
import { recordDemoCall } from "./demo-shared";

/** The paragraph ?daily_reading=1 seeds for today; it names no rule, so it holds on any fixture, and carries no digit, weekday, number word or reassurance word. */
export const DEMO_DAILY_READING = "The thing you fixed this week closes the door most attacks on a home network try first, and the one thing still open is worth doing before the week is out.";

export interface DemoBriefOptions {
  /** Seeds the daily slot with the canned paragraph keyed on today (?daily_reading=1). */
  readonly dailyReading?: boolean;
  /** The provider the seeded slot names; the URL's provider, else chatgpt. */
  readonly provider?: BriefProvider;
}

/** In memory; the daily seed is written for today's key so the week screen shows the paragraph on first paint. */
export class DemoBriefStore implements BriefStore {
  private brief: StoredBrief;

  constructor(options: DemoBriefOptions = {}) {
    this.brief = options.dailyReading === true ? { version: 1, plan: null, daily: { dayKey: localDayKey(dailyNow()), provider: options.provider ?? "chatgpt", summary: DEMO_DAILY_READING, writtenAt: new Date().toISOString() } } : EMPTY_STORED_BRIEF;
  }

  async load(): Promise<StoredBrief | null> {
    return this.brief;
  }

  async save(brief: StoredBrief): Promise<void> {
    recordDemoCall({ kind: "briefSave" });
    this.brief = brief;
  }

  async clear(): Promise<void> {
    recordDemoCall({ kind: "briefClear" });
    this.brief = EMPTY_STORED_BRIEF;
  }
}
