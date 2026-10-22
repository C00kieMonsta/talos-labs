import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MovedAsideItem } from "@talos/core";
import { useApp } from "../app/context";
import { formatDate } from "../app/labels";
import { Sheet } from "../components/Sheet";
import { Section } from "./YourAiSection";

export const MOVED_ASIDE = {
  title: "Moved aside",
  paid: "Moves aside a start-up item the watch flags, with Put it back.",
  item: "A start-up item, moved aside on {date}",
  details: "Details",
  restore: "Put it back",
  confirm: "Put it back?",
  body: "It starts again the next time you log in.",
  newest: "I'll put back the newest copy, moved aside on {date}.",
  cancel: "Cancel",
  working: "Putting it back…",
  done: "Put back. It starts again the next time you log in.",
  failed: "I couldn't put it back. Try again.",
  busy: "Another fix is still running. Try again when it ends.",
} as const;

/** Undo stays available after the licence ends or the watch is switched off. */
export function MovedAsideSection() {
  const { adapters } = useApp();
  const port = adapters.watch;
  const [items, setItems] = useState<readonly MovedAsideItem[]>([]);
  const [selected, setSelected] = useState<MovedAsideItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const running = useRef(false);
  const mounted = useRef(false);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    mounted.current = true;
    let live = true;
    void port.movedAside().then(
      (rows) => { if (live && rows.length > 0) setItems(rows); },
      () => undefined,
    );
    return () => { live = false; mounted.current = false; };
  }, [port]);

  useLayoutEffect(() => {
    if (notice.length > 0) noticeRef.current?.focus();
  }, [notice]);

  const close = () => {
    if (running.current) return;
    setSelected(null);
    setError(null);
  };

  async function restore() {
    if (selected === null || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const plan = await port.actionPreview("watch.put_back_user_agent", { kind: "plist", path: selected.original });
      const outcome = await port.actionApply(plan.planId);
      if (!outcome.ok) throw outcome.error;
      const remaining = await port.movedAside().catch(() => null);
      if (mounted.current) {
        setItems((rows) => remaining ?? rows.filter((row) => row.original !== selected.original || row.movedAt !== selected.movedAt));
        setSelected(null);
        setNotice(MOVED_ASIDE.done);
      }
    } catch (caught) {
      if (mounted.current) setError(caught === "busy" ? MOVED_ASIDE.busy : MOVED_ASIDE.failed);
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <>
      <p ref={noticeRef} tabIndex={-1} className={notice.length === 0 ? "visually-hidden" : "muted small"} role="status">{notice}</p>
      {items.length > 0 && (
        <Section id="moved-aside" title={MOVED_ASIDE.title}>
          <ul className="setting-rows settings-moved-aside">
            {items.map((item) => (
              <li key={`${item.original}:${item.movedAt}`} className="setting-row">
                <div className="setting-text">
                  <strong>{MOVED_ASIDE.item.replace("{date}", formatDate(item.movedAt))}</strong>
                  <details className="moved-aside-details">
                    <summary>{MOVED_ASIDE.details}</summary>
                    <p className="mono">{item.name}</p>
                  </details>
                </div>
                <button type="button" className="toolbar-button" disabled={busy} onClick={() => { setSelected(items.find((row) => row.original === item.original) ?? item); setError(null); setNotice(""); }}>
                  {MOVED_ASIDE.restore}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {selected !== null && (
        <Sheet
          title={MOVED_ASIDE.confirm}
          onClose={close}
          locked={busy}
          className="settings-sheet"
          actions={
            <>
              <button type="button" className="button" onClick={close} disabled={busy} data-autofocus="">{MOVED_ASIDE.cancel}</button>
              <button type="button" className="button button-primary" onClick={() => void restore()} disabled={busy}>{busy ? MOVED_ASIDE.working : MOVED_ASIDE.restore}</button>
            </>
          }
        >
          <p>{MOVED_ASIDE.body}</p>
          {items.filter((row) => row.original === selected.original).length > 1 && <p>{MOVED_ASIDE.newest.replace("{date}", formatDate(selected.movedAt))}</p>}
          <details className="moved-aside-details"><summary>{MOVED_ASIDE.details}</summary><p className="mono">{selected.name}</p></details>
          {error !== null && <p role="alert">{error}</p>}
        </Sheet>
      )}
    </>
  );
}
