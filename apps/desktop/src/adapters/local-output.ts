/** Fail closed on observed small-model repetition and leaked wire fields. Core still validates the task. */
export function localOutputUsable(value: unknown): boolean {
  if (typeof value === "string") {
    if (/\b(?:relatedRuleIds|outsideScope|stepLines|ruleId)\s*:/.test(value)) return false;
    if (/\byou are (?:not )?safe\b/i.test(value)) return false;
    const sentences=value.split(/(?<=[.!?])\s+/).map((part)=>part.trim().toLocaleLowerCase()).filter(Boolean);
    return new Set(sentences).size===sentences.length;
  }
  if(Array.isArray(value)) return value.every(localOutputUsable);
  if(typeof value === "object" && value !== null) return Object.values(value).every(localOutputUsable);
  return true;
}
