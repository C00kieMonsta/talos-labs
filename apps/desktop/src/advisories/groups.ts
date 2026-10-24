import type { Product, SoftwareFinding } from "./port";
export const PRODUCT_NAMES: Readonly<Record<Product, string>> = { node: "Node.js", php: "PHP", litellm: "LiteLLM" };
export interface SoftwareGroup {
  readonly key: string; readonly product: Product; readonly kind: SoftwareFinding["advisory"]["kind"];
  readonly findings: readonly SoftwareFinding[]; readonly versions: readonly string[];
  readonly installations: number; readonly severity: string;
}
const risk = (s: string) => ({ critical: 0, high: 1, medium: 2, low: 3 }[s] ?? 4);
export function groupFindings(findings: readonly SoftwareFinding[]): readonly SoftwareGroup[] {
  const grouped = new Map<string, SoftwareFinding[]>();
  for (const finding of findings) {
    const key = `${finding.asset.product}:${finding.advisory.kind}`;
    const entries = grouped.get(key) ?? []; entries.push(finding); grouped.set(key, entries);
  }
  return [...grouped].map(([key, entries]) => {
    const first = entries[0]!;
    return { key, product: first.asset.product, kind: first.advisory.kind, findings: entries,
      versions: [...new Set(entries.map((f) => f.asset.version))], installations: new Set(entries.map((f) => f.asset.path)).size,
      severity: entries.map((f) => f.advisory.severity).sort((a, b) => risk(a) - risk(b))[0] ?? "unknown" };
  }).sort((a, b) => Number(a.kind === "vulnerable_version") - Number(b.kind === "vulnerable_version") || risk(a.severity) - risk(b.severity) || a.product.localeCompare(b.product));
}
