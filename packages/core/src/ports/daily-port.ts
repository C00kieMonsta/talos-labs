import type { DailyHistory } from "../daily/types";
import type { Grade } from "../domain/report";

/**
 * The daily history port (docs/design/DESIGN-DAILY.md section 5). Rust owns daily.json and stamps the
 * local date on every record, so no input carries one. The watch cycle has no port: Rust records
 * its own cycles.
 */

export interface DailyLandingInput {
  readonly score: number | null;
  readonly grade: Grade | null;
  readonly fixed: number;
  readonly appeared: number;
  readonly unreadable: number;
}

export interface DailyScoreInput {
  readonly score: number | null;
  readonly grade: Grade | null;
}

export interface DailyFixInput {
  readonly count: number;
}

export interface DailyPort {
  load(): Promise<DailyHistory>;
  recordLanding(input: DailyLandingInput): Promise<void>;
  recordScore(input: DailyScoreInput): Promise<void>;
  recordFix(input: DailyFixInput): Promise<void>;
  clear(): Promise<void>;
}
