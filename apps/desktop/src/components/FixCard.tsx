import { useEffect, useRef, useState } from "react";
import type { Evidence, Finding, FixChoice, SettingsPane } from "@talos/core";
import { CodeBlock } from "./CodeBlock";
import type { CodeLine } from "./CodeBlock";
import { PEM_NOTE } from "./fix-copy";
import { Icon } from "./Icon";
import { renderCommands } from "../app/placeholders";
import { ICONS } from "../app/icons";
import { EFFORT_LABELS, SIDE_EFFECT_LABELS, formatTime } from "../app/labels";
import type { FixingState, WatchingState } from "../scan/machine";

export const WATCH_LABEL = "Watch for the change";
export const REVEAL_LABEL = "Reveal in Finder";
export const OPEN_SETTINGS_LABEL = "Open System Settings";
/** Heads the lines that belong to no step; the expert shell may say Terminal. */
export const TERMINAL_LABEL = "In Terminal";

/** The filled lines grouped by the step they sit under; the rest go after the list. */
export function codeLinesByStep(finding: Finding): { byStep: ReadonlyMap<number, readonly CodeLine[]>; rest: readonly CodeLine[] } {
  const { fix, evidence } = finding;
  const byStep = new Map<number, CodeLine[]>();
  const rest: CodeLine[] = [];
  for (const command of renderCommands(fix, evidence)) {
    const line: CodeLine = { text: command.text, privilege: command.needsAdmin ? "admin" : "user", interactive: command.interactive };
    const step = command.step;
    if (step === null || step < 1 || step > fix.steps.length) {
      rest.push(line);
      continue;
    }
    const group = byStep.get(step) ?? [];
    // Only the line filled from a .pem key carries the format note.
    group.push(step === 1 && command.appliesTo === "pemKeyPath" ? { ...line, caption: PEM_NOTE } : line);
    byStep.set(step, group);
  }
  return { byStep, rest };
}

/** Every path the evidence names, for the choice a fix needs. */
export function pathChoices(evidence: readonly Evidence[]): readonly { key: string; label: string; path: string }[] {
  const out: { key: string; label: string; path: string }[] = [];
  for (const entry of evidence) if (entry.value.kind === "path") out.push({ key: entry.key, label: entry.label, path: entry.value.value });
  return out;
}

/** One row of the "Which one" select: the value Rust binds again, and the words the person reads. */
export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
}

/** Rust binds a login item only under this rule, and only when the name is listed once. */
const LOGIN_ITEM_NAME = /^[A-Za-z0-9 ._-]{1,64}$/;

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

/** The rows of the select: 024's orphan plists by file name, 025's bindable login items, else every evidence path. */
export function choiceOptions(finding: Finding): readonly ChoiceOption[] {
  const apply = finding.fix.apply;
  if (apply.kind === "in_app" && apply.choice === "plist") {
    const paths = finding.evidence.flatMap((e) => (e.key === "orphanPlist" && e.value.kind === "path" ? [e.value.value] : []));
    const unique = [...new Set(paths)];
    const names = unique.map(fileName);
    return unique.map((path, i) => ({ value: path, label: names.filter((n) => n === names[i]).length > 1 ? path : (names[i] ?? path) }));
  }
  if (apply.kind === "in_app" && apply.choice === "login_item") {
    const names = finding.evidence.flatMap((e) => (e.key === "loginItemName" && e.value.kind === "text" ? [e.value.value] : []));
    return names.filter((name) => LOGIN_ITEM_NAME.test(name) && names.indexOf(name) === names.lastIndexOf(name)).map((name) => ({ value: name, label: name }));
  }
  return pathChoices(finding.evidence).map((p) => ({ value: p.path, label: p.path }));
}

export function choiceFor(finding: Finding, value: string | null): FixChoice | null {
  const apply = finding.fix.apply;
  if (apply.kind === "in_app") {
    // 017 takes nothing from the webview: Rust reads the rules itself.
    if (apply.choice === "none" || apply.choice === "all_ssh_keys" || apply.choice === "account_policy") return { kind: "none" };
    if (value === null) return null;
    switch (apply.choice) {
      case "login_item":
        return { kind: "login_item", name: value };
      case "plist":
        return { kind: "plist", path: value };
      case "share":
        return { kind: "share", path: value };
      case "ssh_key":
        return { kind: "ssh_key", path: value };
    }
  }
  if (apply.reveal === null || value === null) return null;
  return { kind: apply.reveal, path: value };
}

/** True when the fix needs the person to pick one item before it can be planned. */
function needsPick(finding: Finding): boolean {
  const apply = finding.fix.apply;
  if (apply.kind !== "in_app") return apply.reveal !== null;
  return apply.choice !== "none" && apply.choice !== "all_ssh_keys" && apply.choice !== "account_policy";
}

/** The fold's one line: the app the manual route starts in, Terminal for lines only, else plain steps. */
export function manualSummary(firstApp: string | null, hasLines: boolean): string {
  if (firstApp !== null) return `Do it in ${firstApp} instead`;
  return hasLines ? "Do it in Terminal instead" : "Do it yourself instead";
}

export interface FixCardProps {
  finding: Finding;
  /** The fix state for this rule, if any. */
  fixing: FixingState | null;
  watching: WatchingState | null;
  /** Another fix is running, so Apply waits. */
  busy?: boolean;
  /** False while in-app fixes are in the full version: no apply button, the pane or the steps lead. */
  inApp?: boolean;
  onApply(choice: FixChoice): void;
  onOpenPane(pane: SettingsPane): void;
  onReveal(choice: FixChoice): void;
  onWatch(): void;
}

export function FixCard({ finding, fixing, watching, busy = false, inApp = true, onApply, onOpenPane, onReveal, onWatch }: FixCardProps) {
  const { fix } = finding;
  const apply = fix.apply;
  const { byStep, rest } = codeLinesByStep(finding);
  const options = choiceOptions(finding);
  const [picked, setPicked] = useState<string | null>(options[0]?.value ?? null);
  const needsPath = needsPick(finding);
  const choice = choiceFor(finding, picked);
  // 025 with no name Rust could bind keeps the pane instead of a button that cannot work.
  const noBindable = apply.kind === "in_app" && needsPath && options.length === 0 && fix.settingsPane !== null;
  // An in-app rule the person fixes by hand: its pane leads when it has one, and the steps are open.
  const byHand = apply.kind === "in_app" && !inApp;
  const appFix = apply.kind === "in_app" && inApp && !noBindable;
  const leadPane = (noBindable || byHand) && fix.settingsPane !== null;
  const verb = apply.kind === "in_app" ? apply.confirmVerb : null;
  const passedAt = watching?.ruleId === finding.ruleId && watching.passedAt !== null ? watching.passedAt : null;
  const strip = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (passedAt !== null) strip.current?.focus();
  }, [passedAt]);
  // 017's undo passing takes the check back to worth a look, so it never says "Now passes".
  const donePass =
    fixing?.kind === "single" && fixing.plan.ruleId === finding.ruleId && fixing.phase === "done" && fixing.result === "pass" && fixing.plan.policy?.direction !== "remove";

  // A pane button opens the pane itself, so the path is not repeated; the steps say what to do inside it.
  const breadcrumb = fix.settingsPath !== null && apply.kind !== "deep_link" && !(byHand && leadPane) && (
    <div className="fix-settings">
      <p className="settings-path">
        {fix.settingsPath.map((label, index) => (
          <span key={index}>
            {index > 0 && (
              <>
                <span className="path-sep" aria-hidden="true"> › </span>
                <span className="visually-hidden">, then </span>
              </>
            )}
            {label}
          </span>
        ))}
      </p>
      {fix.settingsPane !== null && (
        <button type="button" className="button button-small" onClick={() => onOpenPane(fix.settingsPane as SettingsPane)} aria-label="Open this settings pane">
          Open
        </button>
      )}
    </div>
  );
  const steps = fix.steps.length > 0 && (
    <div className="fix-steps">
      <p className="label">Steps</p>
      <ol>
        {fix.steps.map((step, index) => {
          const lines = byStep.get(index + 1);
          return (
            <li key={index}>
              {step}
              {lines !== undefined && <CodeBlock lines={lines} copy />}
            </li>
          );
        })}
      </ol>
    </div>
  );
  const commands = rest.length > 0 && (
    <div className="fix-commands">
      <p className="label">{TERMINAL_LABEL}</p>
      <CodeBlock lines={rest} copy />
    </div>
  );
  const verify = fix.verify !== null && (
    <div className="fix-verify">
      <p className="label">How to check it worked</p>
      <p>{fix.verify}</p>
    </div>
  );
  const hasManual = breadcrumb !== false || steps !== false || commands !== false || verify !== false;
  // An in-app fix leads with its button; the manual route folds away under one line instead of repeating it.
  const manualRoute = !hasManual ? null : byHand ? (
    <div className="fix-unfolded">
      {breadcrumb}
      {steps}
      {commands}
      {verify}
    </div>
  ) : apply.kind === "in_app" ? (
    <details className="fix-manual">
      <summary>{manualSummary(fix.settingsPath?.[0] ?? null, byStep.size > 0 || rest.length > 0)}</summary>
      {breadcrumb}
      {steps}
      {commands}
      {verify}
    </details>
  ) : (
    <>
      {breadcrumb}
      {steps}
      {commands}
      {verify}
    </>
  );

  return (
    <section className="card fix-card" aria-labelledby="fix-heading">
      <div className="fix-card-head">
        <h2 id="fix-heading">How to fix it</h2>
      </div>
      <p className="fix-summary">{fix.summary}</p>

      {needsPath && options.length > 1 && !byHand && (
        <label className="field-row">
          <span>Which one</span>
          <select value={picked ?? ""} onChange={(e) => setPicked(e.target.value)}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="fix-action-row">
        {leadPane && (
          <button type="button" className="button button-primary" onClick={() => onOpenPane(fix.settingsPane as SettingsPane)}>
            <Icon icon={ICONS.external} /> {OPEN_SETTINGS_LABEL}
          </button>
        )}
        {appFix && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              if (!busy && choice !== null) onApply(choice);
            }}
            aria-disabled={busy || choice === null}
          >
            <Icon icon={ICONS.fix} /> {verb}
            {apply.needsPassword ? "…" : ""}
          </button>
        )}
        {apply.kind === "deep_link" && (
          <button type="button" className="button button-primary" onClick={() => onOpenPane(apply.pane)}>
            <Icon icon={ICONS.external} /> {OPEN_SETTINGS_LABEL}
          </button>
        )}
        {apply.kind !== "in_app" && apply.reveal !== null && choice !== null && (
          <button type="button" className="button" onClick={() => onReveal(choice)}>
            <Icon icon={ICONS.reveal} /> {REVEAL_LABEL}
          </button>
        )}
        {apply.kind === "manual" && apply.watch.length > 0 && (
          <button type="button" className="button" onClick={onWatch}>
            <Icon icon={ICONS.clock} /> {WATCH_LABEL}
          </button>
        )}
        {appFix && (
          <span className="fix-action-caption muted small">
            {apply.needsPassword ? "macOS may ask for your password." : "No password is needed."}
          </span>
        )}
      </div>
      <p className="fix-meta">
        {EFFORT_LABELS[fix.effort]} · {SIDE_EFFECT_LABELS[fix.sideEffects]}
      </p>

      {(passedAt !== null || donePass || (watching?.ruleId === finding.ruleId && passedAt === null)) && (
        <p
          ref={strip}
          tabIndex={-1}
          role="status"
          className={`status-strip ${passedAt !== null || donePass ? "status-strip-passed" : "status-strip-watching"}`}
        >
          {passedAt !== null ? (
            <>
              <Icon icon={ICONS.check} /> Now passes, checked at {formatTime(passedAt)}
            </>
          ) : donePass ? (
            <>
              <Icon icon={ICONS.check} /> Now passes
            </>
          ) : (
            <>
              <Icon icon={ICONS.spinner} className="spin" /> Watching for the change
              {watching?.lastPollAt != null && <span className="muted">, last checked at {formatTime(watching.lastPollAt)}</span>}
            </>
          )}
        </p>
      )}

      {manualRoute}
    </section>
  );
}
