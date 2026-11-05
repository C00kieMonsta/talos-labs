import { useCallback, useEffect, useRef, useState } from "react";
import type { WatchJudge, WatchOpenScreen, WatchPort, WatchState } from "@talos/core";
import { ICONS, SEVERITY_ICONS } from "../app/icons";
import { formatTime, MODEL_MARK_NAMES } from "../app/labels";
import { Icon } from "../components/Icon";
import { FISHY, WATCH } from "../guided/copy";
import { WATCH_WINDOW } from "./copy";
import { checkedLabel, nextCheckLabel } from "./relative-time";
import { useWatchStatus } from "./useWatch";

/** The window needs only the four commands the limited adapter exposes, and two of them. */
export type WatchWindowPort = Pick<WatchPort, "status" | "onState" | "checkNow" | "openMain">;

/** How often the "Checked N minutes ago" line is re-read. */
const CLOCK_MS = 60_000;

function plural(n: number, one: string, many: string): string {
  return (n === 1 ? one : many).replace("{n}", String(n));
}

/** The count is of what is shown: look with no item (a rule appeared, a good flip, a hysteresis hold) carries no number, as the tray tooltip does. */
function statusWord(state: WatchState): string {
  if (state.pausedUntil !== null) return WATCH_WINDOW.paused.replace("{time}", formatTime(state.pausedUntil));
  if (state.rating === "act_now") return WATCH.act;
  if (state.rating === "keep_an_eye") {
    if (state.items.length === 0) return WATCH.look;
    return state.items.length === 1 ? WATCH.lookOne : WATCH.lookMany.replace("{n}", String(state.items.length));
  }
  return WATCH.calm;
}

/** Where "Show me" lands with no item: the check-up when a rule appeared there, else "Your week", which counts the day's changes. */
export function lookEmptyTarget(state: WatchState): WatchOpenScreen {
  return state.rulesSince !== null && state.rulesSince.appeared > 0 ? "home" : "week";
}

/** The look state with no item: the appeared count from the last check-up, else the changes of the last day. */
export function lookEmptyLine(state: WatchState): string {
  if (state.rulesSince !== null && state.rulesSince.appeared > 0) return plural(state.rulesSince.appeared, WATCH_WINDOW.lookEmptyNew, WATCH_WINDOW.lookEmptyNewMany);
  return plural(state.recentCount, WATCH_WINDOW.lookEmptyChange, WATCH_WINDOW.lookEmptyChanges);
}

/** The judge's sentence the window draws as its line: about the shown rating, never On this Mac on calm, and never while paused or checking (height.ts judgeRow). */
export function currentJudge(state: WatchState): WatchJudge | null {
  if (state.pausedUntil !== null || state.checking) return null;
  if (state.judge === null || state.judge.rating !== state.rating) return null;
  if (state.rating === "calm" && state.judge.provider === "apple") return null;
  return state.judge;
}

function StatusLine({ state }: { readonly state: WatchState }) {
  // The critical colour goes with the act-now word only; a pause is drawn in the neutral colour.
  const act = state.pausedUntil === null && state.rating === "act_now";
  const icon = state.pausedUntil !== null ? ICONS.pause : act ? SEVERITY_ICONS.critical : state.rating === "keep_an_eye" ? ICONS.info : ICONS.checkup;
  return (
    <div className={act ? "watch-status watch-status-act" : "watch-status"} role="status">
      {/* The live region stays one node; only the inner span remounts on a rating change. */}
      <span key={state.rating} className="watch-status-inner">
        <Icon icon={icon} size={20} className="watch-status-icon" />
        <span className="watch-status-word">{statusWord(state)}</span>
      </span>
    </div>
  );
}

function Checking() {
  return (
    <span className="watch-meta-checking" role="status">
      <Icon icon={ICONS.spinner} className="watch-meta-icon" />
      {WATCH.checking}
    </span>
  );
}

/**
 * The one line (docs/archive/DESIGN-SIMPLE.md section 6): "Checking now" during a check; the judge's sentence when it rated the
 * shown rating, with no badge and the model's name in a visually hidden span (DESIGN-ITERATION-5 section 6); else
 * checked-ago on calm and paused, the top item's headline on look and act, the empty-look count line otherwise.
 */
function Line({ state, now }: { readonly state: WatchState; readonly now: Date }) {
  if (state.checking) {
    return (
      <p className="watch-meta">
        <Checking />
      </p>
    );
  }
  const judge = currentJudge(state);
  if (judge !== null) {
    return (
      <p className="guided-model-line watch-model-line">
        {judge.reason}
        <span className="visually-hidden"> {MODEL_MARK_NAMES[judge.provider]}</span>
      </p>
    );
  }
  if (state.pausedUntil !== null || state.rating === "calm") {
    return (
      <p className="watch-meta">
        {state.lastCheckAt === null ? (
          <span className="watch-meta-next">{nextCheckLabel(state.nextCheckAt, now, state.closeWatchUntil)}</span>
        ) : (
          <span className="watch-meta-checked">{checkedLabel(state.lastCheckAt, now)}</span>
        )}
      </p>
    );
  }
  const top = state.items[0];
  if (top === undefined) return <p className="watch-look-empty">{lookEmptyLine(state)}</p>;
  // The headline sits in the line's own font, two lines in the 40 px budget; the item's list font would take 46.
  return <p className="watch-headline watch-calm-line">{FISHY.noticed.headline[top.kind]}</p>;
}

interface Primary {
  readonly label: string;
  readonly press: () => void;
  /** True while a check runs: the button is aria-disabled and a press does nothing. */
  readonly busy: boolean;
}

/** The one button: "Check now" on calm, paused and the first run, "Checking…" while a check runs; "Show me" on look and "See what to do" on act, both landing on the chat's watch card. */
function primaryFor(state: WatchState, port: WatchWindowPort): Primary {
  if (state.firstRun || state.pausedUntil !== null || state.rating === "calm") {
    if (state.checking) return { label: WATCH_WINDOW.checkingButton, press: () => undefined, busy: true };
    return { label: WATCH.checkNow, press: () => void port.checkNow(), busy: false };
  }
  if (state.items.length === 0) return { label: WATCH.showMe, press: () => void port.openMain(lookEmptyTarget(state)), busy: false };
  return { label: state.rating === "act_now" ? WATCH.seeWhatToDo : WATCH.showMe, press: () => void port.openMain("watch"), busy: false };
}

/** The 320 px menu bar window, four rows (docs/archive/DESIGN-SIMPLE.md section 6): the state word, one line, one button, "Open Talos Labs". */
export function WatchWindow({ port, now = () => new Date() }: { readonly port: WatchWindowPort; readonly now?: () => Date }) {
  const state = useWatchStatus(port);
  const nowRef = useRef(now);
  nowRef.current = now;
  const mainRef = useRef<HTMLElement>(null);
  const [clock, setClock] = useState(now);
  const [keyboard, setKeyboard] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setClock(nowRef.current()), CLOCK_MS);
    return () => window.clearInterval(id);
  }, []);

  // Focus lands on the button, else "Open Talos Labs"; the window takes focus on each tray click.
  const focusFirst = useCallback(() => {
    const root = mainRef.current;
    if (root === null) return;
    const target = root.querySelector<HTMLElement>(".watch-primary") ?? root.querySelector<HTMLElement>(".watch-footer .watch-link");
    target?.focus();
  }, []);

  useEffect(() => {
    setClock(nowRef.current());
  }, [state]);

  const focusedOnce = useRef(false);
  useEffect(() => {
    if (state === null || focusedOnce.current) return;
    focusedOnce.current = true;
    focusFirst();
  }, [state, focusFirst]);

  useEffect(() => {
    window.addEventListener("focus", focusFirst);
    return () => window.removeEventListener("focus", focusFirst);
  }, [focusFirst]);

  // Each open starts without a focus ring; the first key press brings it back.
  useEffect(() => {
    const onKey = () => setKeyboard(true);
    const onOpen = () => setKeyboard(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("focus", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focus", onOpen);
    };
  }, []);

  // The tray item exists only while the watch is active; an unlicensed state has nothing to show.
  if (state !== null && !state.licensed) return null;

  const firstRun = state !== null && state.firstRun;
  const primary = state === null ? null : primaryFor(state, port);

  return (
    <main className="watch" aria-busy={state === null ? true : undefined} data-keyboard={keyboard ? "" : undefined} ref={mainRef}>
      {/* Hidden and out of flow, so it adds no row and no height. */}
      <h1 className="visually-hidden">{WATCH_WINDOW.heading}</h1>
      {firstRun && <p className="watch-first-run-text">{WATCH.firstRun}</p>}
      {state !== null && !firstRun && <StatusLine state={state} />}
      {state !== null && !firstRun && <Line state={state} now={clock} />}
      {primary !== null && (
        <button
          type="button"
          className="button button-primary watch-primary"
          onClick={() => {
            if (!primary.busy) primary.press();
          }}
          aria-disabled={primary.busy}
          aria-busy={primary.busy}
        >
          {primary.label}
        </button>
      )}
      <footer className="watch-footer">
        <button type="button" className="watch-link" onClick={() => void port.openMain("home")}>
          {WATCH.openApp}
        </button>
      </footer>
    </main>
  );
}
