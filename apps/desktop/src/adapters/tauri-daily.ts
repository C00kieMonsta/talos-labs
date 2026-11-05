import { invoke } from "@tauri-apps/api/core";
import type { DailyFixInput, DailyHistory, DailyLandingInput, DailyPort, DailyScoreInput } from "@talos/core";
import { DAILY_LIMITS, parseDailyHistory } from "@talos/core";

/**
 * daily.json over the five daily_* commands (docs/design/DESIGN-DAILY.md section 5). No date crosses:
 * Rust stamps its own. Counts and scores are checked here before the invoke, so a bad value
 * never reaches the command.
 */

function isCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= DAILY_LIMITS.maxCount;
}

function isScore(value: number | null): boolean {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= 100);
}

function refuse(): Promise<never> {
  return Promise.reject(new Error("invalid_input"));
}

export class TauriDailyAdapter implements DailyPort {
  async load(): Promise<DailyHistory> {
    const raw = await invoke<unknown>("daily_load");
    return parseDailyHistory(raw);
  }

  recordLanding(input: DailyLandingInput): Promise<void> {
    if (!isScore(input.score) || !isCount(input.fixed) || !isCount(input.appeared) || !isCount(input.unreadable)) return refuse();
    return invoke("daily_record_landing", { score: input.score, grade: input.grade, fixed: input.fixed, appeared: input.appeared, unreadable: input.unreadable });
  }

  recordScore(input: DailyScoreInput): Promise<void> {
    if (!isScore(input.score)) return refuse();
    return invoke("daily_record_score", { score: input.score, grade: input.grade });
  }

  recordFix(input: DailyFixInput): Promise<void> {
    if (!isCount(input.count)) return refuse();
    return invoke("daily_record_fix", { count: input.count });
  }

  clear(): Promise<void> {
    return invoke("daily_clear");
  }
}
