import type {
  BatchItemOutcome,
  BatchOutcome,
  BatchPlan,
  BatchPlanItem,
  FixApplyInput,
  FixApplyOptions,
  FixChoice,
  FixError,
  FixOutcome,
  FixPlan,
  FixPlanLine,
  FixPlanPolicy,
  FixPort,
  Rule,
  RuleCatalog,
  RuleId,
  SectionKey,
} from "@talos/core";
import type { DemoApplied } from "./demo-fix-effects";
import { recordDemoCall, wait } from "./demo-shared";

/** What every demo Apply ends with. The FixError values stand in for both failure channels. */
export type DemoFixOutcome = "ok" | "still_failing" | FixError;

export const DEMO_FIX_OUTCOMES: readonly DemoFixOutcome[] = [
  "ok",
  "still_failing",
  "cancelled",
  "wrong_password",
  "command_failed",
  "timeout",
  "plan_expired",
  "precondition_changed",
  "not_in_catalog",
  "invalid_choice",
  "invalid_input",
  "busy",
];

/** What every demo batch ends with; partial fails the second item at step 0, the other three fail the dialog. */
export type DemoBatchOutcome = "ok" | "partial" | "cancelled" | "wrong_password" | "timeout";

export const DEMO_BATCH_OUTCOMES: readonly DemoBatchOutcome[] = ["ok", "partial", "cancelled", "wrong_password", "timeout"];

/** Errors the real engine raises before anything runs; the demo reports them with no step. */
const PRE_RUN: readonly FixError[] = ["plan_expired", "precondition_changed", "not_in_catalog", "invalid_choice", "invalid_input", "busy"];

export const DEMO_PLAN_TTL_MS = 5 * 60_000;

export interface DemoFixOptions {
  readonly catalog: RuleCatalog;
  readonly outcome: DemoFixOutcome;
  readonly batch?: DemoBatchOutcome;
  /** Pause between phases so each sheet state can be seen. */
  readonly delayMs: number;
  /** Called on ok with each fix that ran, so the fixture changes before the recheck. */
  readonly onApplied: (applied: readonly DemoApplied[]) => void;
}

function choiceMatches(rule: Rule, choice: FixChoice): boolean {
  if (rule.fix.apply.kind !== "in_app") return false;
  switch (rule.fix.apply.choice) {
    case "none":
    case "all_ssh_keys":
      return choice.kind === "none";
    case "share":
      return choice.kind === "share";
    case "ssh_key":
      return choice.kind === "ssh_key";
    case "plist":
      return choice.kind === "plist";
    case "login_item":
      return choice.kind === "login_item";
    case "account_policy":
      return choice.kind === "none" || choice.kind === "revert";
  }
}

/** The path or the login item name a choice carries; empty for none and revert. */
function chosenValue(choice: FixChoice): string {
  if (choice.kind === "none" || choice.kind === "revert") return "";
  return choice.kind === "login_item" ? choice.name : choice.path;
}

const DEMO_POLICY_HEAD = [
  `<?xml version="1.0" encoding="UTF-8"?>`,
  `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`,
  `<plist version="1.0">`,
  `<dict>`,
  `\t<key>policyCategoryPasswordContent</key>`,
  `\t<array>`,
];
const DEMO_POLICY_OURS = [
  `\t\t<dict>`,
  `\t\t\t<key>policyContent</key>`,
  `\t\t\t<string>policyAttributePassword matches &apos;.{15,}+&apos;</string>`,
  `\t\t\t<key>policyContentDescription</key>`,
  `\t\t\t<dict>`,
  `\t\t\t\t<key>en</key>`,
  `\t\t\t\t<string>Enter a password that is 15 characters or more.</string>`,
  `\t\t\t</dict>`,
  `\t\t\t<key>policyIdentifier</key>`,
  `\t\t\t<string>com.taloslabs.minimumlength</string>`,
  `\t\t\t<key>policyParameters</key>`,
  `\t\t\t<dict>`,
  `\t\t\t\t<key>minimumLength</key>`,
  `\t\t\t\t<integer>15</integer>`,
  `\t\t\t</dict>`,
  `\t\t</dict>`,
];
const DEMO_POLICY_STOCK = [
  `\t\t<dict>`,
  `\t\t\t<key>policyContent</key>`,
  `\t\t\t<string>policyAttributePassword matches &apos;^$|.{4,}+&apos;</string>`,
  `\t\t\t<key>policyIdentifier</key>`,
  `\t\t\t<string>com.apple.defaultpasswordpolicy</string>`,
  `\t\t</dict>`,
];
const DEMO_POLICY_TAIL = [`\t</array>`, `</dict>`, `</plist>`, ``];

/** 017 in the demo: the stock rules plus the app's entry, as Rust would build them, with their sha256. */
export const DEMO_POLICY: Readonly<Record<FixPlanPolicy["direction"], FixPlanPolicy>> = {
  add: {
    direction: "add",
    minLength: 15,
    currentMinLength: 4,
    kept: 0,
    sha256: "b9e8d92b2ce49558221879d03b883b945da77e5f4491e634db7c8768cc7ec6b3",
    text: [...DEMO_POLICY_HEAD, ...DEMO_POLICY_OURS, ...DEMO_POLICY_STOCK, ...DEMO_POLICY_TAIL].join("\n"),
  },
  remove: {
    direction: "remove",
    minLength: 4,
    currentMinLength: 15,
    kept: 0,
    sha256: "823da1d2a3169da5298131427e6008136e7519e6e93dc8990a403171af5f2744",
    text: [...DEMO_POLICY_HEAD, ...DEMO_POLICY_STOCK, ...DEMO_POLICY_TAIL].join("\n"),
  },
};

const PWPOLICY_LINE: FixPlanLine = { text: "/usr/bin/pwpolicy -n /Local/Default -setaccountpolicies /dev/stdin", privilege: "admin" };
const UNDO_REVERSIBLE = "Set the minimum again on this check's page.";

/** Mirrors Rust's batchable(): in-app, no path, no passphrase. */
function batchable(rule: Rule): boolean {
  return rule.fix.apply.kind === "in_app" && rule.fix.apply.choice === "none" && !rule.fix.apply.passphrase;
}

function lines(rule: Rule, choice: FixChoice): FixPlanLine[] {
  if (rule.fix.apply.kind === "in_app" && rule.fix.apply.choice === "account_policy") return [PWPOLICY_LINE];
  const path = chosenValue(choice);
  const rendered = rule.fix.commands.map(
    (command): FixPlanLine => ({
      text: [command.program, ...command.args.map((arg) => arg.split("{path}").join(path))].join(" "),
      privilege: command.needsAdmin ? "admin" : "user",
    }),
  );
  return rendered.length > 0 ? rendered : [{ text: `# ${rule.fix.summary}`, privilege: "user" }];
}

/** Batch items take no path, so each ran with the none choice. */
function applied(items: readonly BatchPlanItem[]): DemoApplied[] {
  return items.map((item) => ({ ruleId: item.ruleId, choice: { kind: "none" }, recheck: item.recheck }));
}

/** Plans from the catalog, applies nothing, and records every call. */
export class DemoFixPort implements FixPort {
  private readonly rules: ReadonlyMap<RuleId, Rule>;
  private readonly plans = new Map<string, FixPlan>();
  private readonly choices = new Map<string, FixChoice>();
  private readonly batches = new Map<string, BatchPlan>();
  private counter = 0;

  constructor(private readonly options: DemoFixOptions) {
    this.rules = new Map(options.catalog.rules.map((rule) => [rule.id, rule]));
  }

  async preview(ruleId: RuleId, choice: FixChoice): Promise<FixPlan> {
    recordDemoCall({ kind: "fixPreview", arg: ruleId });
    const rule = this.rules.get(ruleId);
    if (rule === undefined || rule.fix.apply.kind !== "in_app") throw "not_in_catalog";
    if (!choiceMatches(rule, choice)) throw "invalid_choice";
    this.counter += 1;
    const policy = rule.fix.apply.choice === "account_policy" ? DEMO_POLICY[choice.kind === "revert" ? "remove" : "add"] : null;
    const plan: FixPlan = {
      planId: `demo-${this.counter}`,
      ruleId,
      lines: lines(rule, choice),
      needsPassword: rule.fix.apply.needsPassword,
      needsPassphrase: rule.fix.apply.passphrase,
      recheck: rule.fix.apply.recheck,
      reversible: policy?.direction === "remove" ? UNDO_REVERSIBLE : rule.fix.apply.reversible,
      previous: ruleId === "TL-MAC-013" ? "60" : null,
      ...(policy === null ? {} : { policy }),
      expiresAt: new Date(Date.now() + DEMO_PLAN_TTL_MS).toISOString(),
    };
    this.plans.set(plan.planId, plan);
    this.choices.set(plan.planId, choice);
    return plan;
  }

  async apply(planId: string, _input: FixApplyInput, options?: FixApplyOptions): Promise<FixOutcome> {
    recordDemoCall({ kind: "fixApply", arg: planId });
    const plan = this.plans.get(planId);
    if (plan === undefined) return { ok: false, error: "plan_expired", step: null };
    const { outcome, delayMs } = this.options;
    if ((PRE_RUN as readonly string[]).includes(outcome)) return { ok: false, error: outcome as FixError, step: null };
    const signal = options?.signal;
    const of = plan.lines.length;
    try {
      if (plan.needsPassword) {
        options?.onProgress?.({ planId, phase: "waiting_for_password", step: 1, of });
        await wait(delayMs, signal);
        if (outcome === "cancelled" || outcome === "wrong_password") return { ok: false, error: outcome, step: 1 };
      }
      for (let step = 1; step <= of; step += 1) {
        options?.onProgress?.({ planId, phase: "running", step, of });
        await wait(delayMs, signal);
        if (outcome === "command_failed" && step === Math.min(2, of)) return { ok: false, error: "command_failed", step };
        if (outcome === "timeout" && step === 1) return { ok: false, error: "timeout", step };
      }
    } catch {
      recordDemoCall({ kind: "fixCancel", arg: planId });
      return { ok: false, error: "cancelled", step: 1 };
    }
    if (outcome === "cancelled") return { ok: false, error: "cancelled", step: 1 };
    if (outcome === "ok") this.options.onApplied([{ ruleId: plan.ruleId, choice: this.choices.get(planId) ?? { kind: "none" }, recheck: plan.recheck }]);
    return { ok: true };
  }

  async previewBatch(ruleIds: readonly RuleId[]): Promise<BatchPlan> {
    recordDemoCall({ kind: "fixPreviewBatch", arg: [...ruleIds] });
    if (ruleIds.length === 0 || new Set(ruleIds).size !== ruleIds.length) throw "invalid_choice";
    const items: BatchPlanItem[] = [];
    let needsPassword = false;
    const recheck: SectionKey[] = [];
    for (const ruleId of ruleIds) {
      const rule = this.rules.get(ruleId);
      if (rule === undefined || rule.fix.apply.kind !== "in_app") throw "not_in_catalog";
      if (!batchable(rule)) throw "invalid_choice";
      needsPassword = needsPassword || rule.fix.apply.needsPassword;
      for (const key of rule.fix.apply.recheck) if (!recheck.includes(key)) recheck.push(key);
      items.push({ ruleId, lines: lines(rule, { kind: "none" }), recheck: rule.fix.apply.recheck, previous: ruleId === "TL-MAC-013" ? "60" : null });
    }
    this.counter += 1;
    const plan: BatchPlan = {
      planId: `demo-batch-${this.counter}`,
      items,
      excluded: [],
      needsPassword,
      recheck,
      expiresAt: new Date(Date.now() + DEMO_PLAN_TTL_MS).toISOString(),
    };
    this.batches.set(plan.planId, plan);
    return plan;
  }

  async applyBatch(planId: string, options?: FixApplyOptions): Promise<BatchOutcome> {
    recordDemoCall({ kind: "fixApplyBatch", arg: planId });
    const plan = this.batches.get(planId);
    if (plan === undefined) return { ok: false, items: [], error: "plan_expired" };
    this.batches.delete(planId);
    const batch = this.options.batch ?? "ok";
    const { delayMs } = this.options;
    const signal = options?.signal;
    const notRun = (from: number): BatchItemOutcome[] =>
      plan.items.slice(from).map((item) => ({ ruleId: item.ruleId, status: "not_run", error: null, step: null }));
    const done: BatchItemOutcome[] = [];
    try {
      if (plan.needsPassword) {
        options?.onProgress?.({ planId, phase: "waiting_for_password", step: 1, of: 1 });
        await wait(delayMs, signal);
        if (batch === "cancelled" || batch === "wrong_password") return { ok: false, items: notRun(0), error: batch };
      }
      for (const [index, item] of plan.items.entries()) {
        for (let line = 0; line < item.lines.length; line += 1) {
          // Numbered per item, as batch.rs reports it: "1 of 2" is the item's own lines.
          options?.onProgress?.({ planId, phase: "running", step: line + 1, of: item.lines.length, item: index });
          await wait(delayMs, signal);
          if (batch === "partial" && index === 1 && line === 0) {
            this.options.onApplied(applied(plan.items.slice(0, index)));
            return {
              ok: false,
              items: [...done, { ruleId: item.ruleId, status: "failed", error: "command_failed", step: 0 }, ...notRun(index + 1)],
              // Rust sets the batch error only when the dialog itself failed.
              error: null,
            };
          }
          if (batch === "timeout" && index === 0 && line === 0) {
            return { ok: false, items: notRun(0), error: "timeout" };
          }
        }
        done.push({ ruleId: item.ruleId, status: "done", error: null, step: null });
      }
    } catch {
      recordDemoCall({ kind: "fixCancel", arg: planId });
      return { ok: false, items: notRun(0), error: "cancelled" };
    }
    this.options.onApplied(applied(plan.items));
    return { ok: true, items: done, error: null };
  }

  async reveal(ruleId: RuleId, choice: FixChoice): Promise<void> {
    recordDemoCall({ kind: "fixReveal", arg: ruleId, prompt: choice.kind === "none" ? undefined : chosenValue(choice) });
  }

  async openBuyPage(): Promise<void> {
    recordDemoCall({ kind: "openBuyPage" });
  }
}
