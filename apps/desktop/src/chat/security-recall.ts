import type { JournalPort, SecurityMemoryQuery } from "@talos/core";
import { isJournalStamp, querySecurityMemory } from "@talos/core";
import { readPooledStatus } from "../advisories/status-read-pool";
import { journalMemoryVersion } from "../journal/record";
import type { AppAnswer } from "./state";

/** Local retrieval over authored journal projections. It starts no scan or model request. */
export async function securityRecall(journal: JournalPort, query: SecurityMemoryQuery, now: () => Date): Promise<AppAnswer> {
  const version = journalMemoryVersion(journal);
  const checked = querySecurityMemory([], query, { now: now(), limit: 0 });
  if (checked.error !== null) return {
    headline: checked.error === "invalid_clock" ? "Security memory time is unavailable" : "Try another history search",
    body: checked.error === "invalid_clock" ? "The local clock could not be read. Saved activity cannot be dated reliably."
      : "Use up to eight words and 200 characters. Search only reads the retained security history.", label: "memory",
    memory: { version, query: checked.query, items: [], total: 0, gaps: ["The saved activity query could not be evaluated."] },
  };
  const normalized = checked.query;
  const page = await readPooledStatus(journal, "security-history", () => {
    if (journalMemoryVersion(journal) !== version) return Promise.reject("retired");
    return journal.read();
  });
  if (page === null) return {
    headline: "Security memory is unavailable", body: "I could not read the saved activity. Try again or open History. This does not establish that nothing happened.", label: "memory",
    memory: { version, query: normalized, items: [], total: 0, gaps: ["The local activity read did not complete."] },
  };
  const clock = now();
  const result = querySecurityMemory(page.entries, normalized, { now: clock, limit: 6 });
  if (result.error !== null) return {
    headline: "Security memory is incomplete", body: "The saved activity could not be evaluated within its date or size limits. Open History to review the source. This does not establish that nothing happened.", label: "memory",
    memory: { version, query: normalized, items: [], total: 0, gaps: ["The saved activity exceeds a retrieval limit or its clock is unavailable."] },
  };
  const omitted = Math.max(0, page.lines - page.entries.length);
  const undated = page.entries.some(entry => !isJournalStamp(entry.at) || Date.parse(entry.at) > clock.getTime());
  const gaps = [
    ...(omitted > 0 ? ["Some saved log entries could not be read."] : []),
    ...(undated ? ["Entries with invalid or future dates are excluded."] : []),
    "History has a storage limit. Earlier activity may have been cleared or rotated out.",
  ];
  return {
    headline: "Your saved security activity",
    body: result.total === 0 ? "No retained security events match this search. This does not establish that nothing happened."
      : `I found ${result.total} matching saved ${result.total === 1 ? "event" : "events"}. ${result.total > result.items.length ? `Showing the newest ${result.items.length}. ` : ""}These describe observations at the time. Open current review for the latest result.`,
    label: "memory",
    source: "Read on this Mac. No scan, action or AI request was started.",
    memory: { version, query: result.query, items: result.items, total: result.total, gaps },
  };
}
