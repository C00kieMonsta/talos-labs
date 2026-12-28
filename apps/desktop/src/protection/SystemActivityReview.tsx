import { useEffect, useRef, useState } from "react";
import { SIGNAL_PROBE } from "@talos/core";
import type { SignalId, WatchDetails, WatchItem, WatchObservation } from "@talos/core";
import { Activity, ArrowLeft, ChevronRight, History, ShieldAlert } from "lucide-react";
import { readPooledStatus } from "../advisories/status-read-pool";
import { WATCH_PROBE_LABELS } from "../app/labels";
import { useApp } from "../app/context";
import { PROTECTION } from "../app/router";
import { detailLines } from "../guided/fishy/DetailsDisclosure";
import { useWatchController } from "../watch/watch-controller";
import { currentSignals, SIGNAL_AREAS, SIGNAL_CHANGES, SIGNAL_SETTINGS } from "./watch-activity";

const DISPLAY_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function observedAt(value: string | null) {
  if (value === null || !Number.isFinite(Date.parse(value))) return "Time unavailable";
  return <time dateTime={value}>{DISPLAY_TIME.format(new Date(value))}</time>;
}

export function SystemActivityReview({ signalId }: { signalId?: SignalId }) {
  const { router } = useApp();
  const watch = useWatchController();
  const state = watch.state;
  const items = currentSignals(state);
  const [selectedId, setSelectedId] = useState<SignalId | undefined>(signalId);
  const [receipt, setReceipt] = useState<{ id: SignalId; title: string } | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const selectionVersion = useRef(0);
  const reviewVersion = selectionVersion.current;
  const selected = items.find(item => item.signalId === selectedId) ?? (selectedId === undefined ? items[0] : undefined);
  const observation = state?.lastCheckAt == null ? null : { cycleIndex: state.cycleIndex, checkedAt: state.lastCheckAt };
  const reviewing = selected !== undefined && receipt?.id !== selected.signalId;

  function recorded(item: WatchItem) {
    if (reviewVersion !== selectionVersion.current) return;
    setReceipt({ id: item.signalId, title: SIGNAL_AREAS[item.kind] });
    setSelectedId(item.signalId);
  }

  useEffect(() => {
    if (receipt !== null) statusRef.current?.focus();
  }, [receipt]);

  return <div className="protection-page protection-system-page">
    <button className="protection-text-button" type="button" onClick={() => router.previous?.name === "protection" ? router.back() : router.root(PROTECTION)}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to Protection
    </button>
    <div className="protection-heading">
      <div><h1>System activity</h1><p>Review changes found by the Mac watch.</p></div>
      <button className="protection-button protection-button-quiet" type="button" onClick={() => router.navigate({ name: "home", panel: "history", history: { query: { source: "watch" } } })}>
        <History size={16} aria-hidden="true" /> Watch history
      </button>
    </div>

    {watch.statusError !== null && <p className="protection-error" role="status">{watch.statusError} <button type="button" className="protection-text-button" onClick={() => void watch.refreshStatus()}>Refresh status</button></p>}
    <div className="protection-grid protection-system-grid">
      <section className="protection-card" aria-labelledby="system-queue-title">
        <header className="protection-card-head"><div className="protection-card-title"><Activity size={19} aria-hidden="true" /><h2 id="system-queue-title">Signals to review</h2></div></header>
        {items.length > 0 ? <ul className="protection-system-list">{items.map(item => (
          <li key={item.signalId}>
            <button type="button" aria-pressed={reviewing && item.signalId === selected.signalId} onClick={() => { selectionVersion.current++; setSelectedId(item.signalId); setReceipt(null); }}>
              <span><strong>{SIGNAL_AREAS[item.kind]}</strong><small>{SIGNAL_CHANGES[item.change]} · {observedAt(item.changedAt)}</small></span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </li>
        ))}</ul> : <div className="protection-empty"><p>{state === null ? "Reading watch status…" : state.enabled ? "No current signals to review" : "Mac monitoring is off"}</p></div>}
      </section>
      {receipt !== null ? <section className="protection-card protection-system-detail" aria-labelledby="system-receipt">
        <h2 id="system-receipt">Expected change saved</h2>
        <p ref={statusRef} tabIndex={-1} role="status">{receipt.title} was recorded locally. Talos will check related signals against the updated baseline.</p>
      </section> : reviewing && observation !== null ? <SignalReview
        key={JSON.stringify([selected.signalId, observation.cycleIndex, observation.checkedAt])}
        item={selected}
        observation={observation}
        unavailable={state?.checking === true || watch.statusError !== null}
        onRecorded={() => recorded(selected)}
      /> : <section className="protection-card protection-system-detail">
        <h2>{selectedId === undefined ? "Review evidence" : "Signal unavailable"}</h2>
        <p>{selectedId === undefined ? "Select a current signal to see its local evidence." : "This signal is absent from the current check. Its saved activity may still appear in Watch history."}</p>
      </section>}
    </div>
  </div>;
}

function SignalReview({ item, observation, unavailable, onRecorded }: {
  item: WatchItem;
  observation: WatchObservation;
  unavailable: boolean;
  onRecorded(): void;
}) {
  const { adapters } = useApp();
  const watch = useWatchController();
  const [evidence, setEvidence] = useState<WatchDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const { cycleIndex, checkedAt } = observation;

  useEffect(() => {
    if (unavailable) return;
    let live = true;
    void readPooledStatus(adapters.watch, "watch-review", () => {
      if (!live) throw "review_closed";
      return adapters.watch.details({ cycleIndex, checkedAt }, item.signalId);
    }).then(result => {
      if (!live) return;
      setEvidence(result);
      setFailed(result === null);
    });
    return () => { live = false; };
  }, [adapters.watch, cycleIndex, checkedAt, item.signalId, retry, unavailable]);

  useEffect(() => {
    if (unavailable) setConfirm(false);
    else if (confirm) confirmRef.current?.focus();
  }, [confirm, unavailable]);

  async function saveExpected() {
    if (!confirm || unavailable || evidence === null || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const stillCurrent = watch.state?.items.some(row => row.signalId === item.signalId) === true
      && watch.state.cycleIndex === cycleIndex
      && watch.state.lastCheckAt === checkedAt;
    try {
      if (!stillCurrent) throw "observation_changed";
      await watch.acknowledge(item.signalId, observation);
      onRecorded();
    } catch (reason) {
      setError(reason === "observation_changed" || reason === "watch_busy" || reason === "watch_off"
        ? "The watch changed while you were reviewing. Check the latest signal before trying again."
        : "Talos could not save your decision. The signal still needs review.");
      setConfirm(false);
      void watch.refreshStatus();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const rows = evidence?.items.filter(row => row.signalId === item.signalId || row.relatedSignalIds?.includes(item.signalId)) ?? [];
  const groups = new Map<string, readonly string[]>();
  for (const row of rows) {
    const lines = [...detailLines(row), ...(row.securityProduct === undefined ? [] : [row.securityProduct])];
    if (lines.length > 0) groups.set(JSON.stringify(lines), lines);
  }
  const evidenceGroups = Array.from(groups);
  const probe = SIGNAL_PROBE[item.signalId];
  const settings = SIGNAL_SETTINGS[item.kind];
  return <section className="protection-card protection-system-detail" aria-labelledby="system-detail-title">
    <div className="protection-system-detail-heading"><ShieldAlert size={20} aria-hidden="true" /><h2 id="system-detail-title">{SIGNAL_AREAS[item.kind]}</h2></div>
    <p>{SIGNAL_CHANGES[item.change]} · {observedAt(item.changedAt)}</p>
    {probe !== null && <p>Reported by the check for {WATCH_PROBE_LABELS[probe]}.</p>}
    <h3>Observed evidence</h3>
    {unavailable && <p role="status">Wait for a verified check before recording a decision.</p>}
    {!unavailable && evidence === null && !failed && <p role="status">Reading evidence from this check…</p>}
    {!unavailable && failed && <p role="status">Talos could not read evidence for this check. <button className="protection-text-button" type="button" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>Retry evidence</button></p>}
    {!unavailable && evidence !== null && (evidenceGroups.length > 0
      ? <div className="protection-system-evidence">{evidenceGroups.map(([key, lines]) =>
        <ul key={key}>{lines.map((line, index) => <li key={index}><bdi>{line}</bdi></li>)}</ul>)}</div>
      : <p>This check reported a change without a matching item or path.</p>)}
    <p className="protection-control-note">A change is a signal to review. It can come from normal software or settings changes.</p>
    {confirm && !unavailable ? <div className="protection-system-confirm" role="group" aria-label="Confirm expected system change">
      <p>Talos will use this observation as the baseline for related checks. Confirm only if you recognize the change.</p>
      <div>
        <button ref={confirmRef} type="button" className="protection-button protection-button-primary" disabled={busy} onClick={() => void saveExpected()}>Confirm expected change</button>
        <button type="button" className="protection-button protection-button-quiet" disabled={busy} onClick={() => { setConfirm(false); requestAnimationFrame(() => actionRef.current?.focus()); }}>Cancel</button>
      </div>
    </div> : <div className="protection-system-actions">
      <button ref={actionRef} type="button" className="protection-button protection-button-quiet" disabled={unavailable || evidence === null || busy} onClick={() => setConfirm(true)}>
        Mark as expected
      </button>
      {settings !== undefined && <button type="button" className="protection-text-button" onClick={() => {
        setError(null);
        void adapters.openSettingsPane(settings.pane).catch(() => setError("Talos could not open that System Settings pane."));
      }}>{settings.label} <ChevronRight size={14} aria-hidden="true" /></button>}
    </div>}
    {error !== null && <p role="alert" className="protection-error">{error}</p>}
  </section>;
}
