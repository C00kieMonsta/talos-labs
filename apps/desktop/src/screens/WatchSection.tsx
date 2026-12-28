import { useEffect, useRef, useState } from "react";
import { FileProtectionSection } from "../protection/FileProtectionSection";
import type { WatchInterval } from "@talos/core";
import { WATCH_INTERVALS } from "@talos/core";
import { useApp } from "../app/context";
import type { Route } from "../app/router";
import { Segmented } from "../components/ProfileForm";
import { COVERAGE, NOT_ANTIVIRUS, WATCH_SETTINGS } from "../guided/copy";
import { useWatchController } from "../watch/watch-controller";
import { Section, Switch } from "./YourAiSection";

/** Coverage returns to the canonical controls beside the conversation. */
const COVERAGE_ROUTE: Route = { name: "coverage", returnTo: { name: "home", panel: "watch" } };

export const INTERVAL_LABELS: Readonly<Record<WatchInterval, string>> = {
  15: WATCH_SETTINGS.every15,
  60: WATCH_SETTINGS.every60,
  240: WATCH_SETTINGS.every240,
};

/** Checked state follows verified native settings. Rust owns the login item and watch. */
export function WatchSection({ includeFiles = true, showInterval = true }: { includeFiles?: boolean; showInterval?: boolean }) {
  const { settings, router } = useApp();
  const watch = useWatchController();
  const { enabled, everyMinutes, notify } = settings.watch;
  const [pending, setPending] = useState<{ key: WatchSettingKey; value: boolean | WatchInterval } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef<{ key: WatchSettingKey; value: boolean | WatchInterval; done: boolean } | null>(null);
  const settingsRef = useRef(settings.watch);
  settingsRef.current = settings.watch;
  const busy = useRef(false);
  const confirmationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; pendingRef.current = null; if (confirmationTimer.current !== null) clearTimeout(confirmationTimer.current); }; }, []);

  const finish = (request: NonNullable<typeof pendingRef.current>, confirmed: boolean) => {
    if (!mounted.current || pendingRef.current !== request) return;
    if (confirmationTimer.current !== null) clearTimeout(confirmationTimer.current);
    confirmationTimer.current = null;
    pendingRef.current = null;
    busy.current = false;
    setPending(null);
    if (confirmed) setError(null);
    else setError(unverifiedMessage(request.key, settingsRef.current[request.key]));
  };

  useEffect(() => {
    const request = pendingRef.current;
    if (request?.done === true && settings.watch[request.key] === request.value) finish(request, true);
  }, [settings.watch.enabled, settings.watch.everyMinutes, settings.watch.notify]);

  async function change(key: WatchSettingKey, value: boolean | WatchInterval, write: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    const request = { key, value, done: false };
    pendingRef.current = request;
    setPending({ key, value });
    try {
      await write();
      if (!mounted.current || pendingRef.current !== request) return;
      request.done = true;
      if (settingsRef.current[key] === value) { finish(request, true); return; }
      confirmationTimer.current = setTimeout(() => finish(request, false), 1000);
    } catch {
      finish(request, false);
    }
  }

  async function setNotify(next: boolean) {
    await change("notify", next, async () => {
      // Keep the existing permission behavior: ask first, then record the requested flag.
      if (next) await watch.requestNotifyPermission().catch(() => undefined);
      await watch.setNotify(next);
    });
  }

  const locked = pending !== null;
  return (
    <Section id="watch" title={WATCH_SETTINGS.title}>
      <Switch label={WATCH_SETTINGS.enabled} description={WATCH_SETTINGS.sentence} checked={enabled} disabled={locked} onChange={(next) => void change("enabled", next, () => watch.setEnabled(next))} />
      <Switch label={WATCH_SETTINGS.notify} checked={notify} disabled={locked} onChange={(next) => void setNotify(next)} />
      <details className="settings-disclosure"><summary>Watch options and coverage</summary>
      {showInterval && <div inert={locked || undefined} aria-disabled={locked}><Segmented legend={WATCH_SETTINGS.howOften} name="watch-interval" options={WATCH_INTERVALS} labels={INTERVAL_LABELS} value={everyMinutes} onChange={(minutes) => void change("everyMinutes", minutes, () => watch.setInterval(minutes))} /></div>}
      <p className="muted">{WATCH_SETTINGS.notifyDescription}</p>
      <p className="muted">{NOT_ANTIVIRUS}</p>
      <button type="button" className="guided-link watch-coverage-link" onClick={() => router.navigate(COVERAGE_ROUTE)}>
        {COVERAGE.title}
      </button>
      </details>
      {pending !== null && <p role="status">Saving watch settings. The displayed selection remains the last saved setting until Talos confirms the change.</p>}
      {error !== null && <p role="alert">{error}</p>}
      {includeFiles && <FileProtectionSection />}
    </Section>
  );
}

type WatchSettingKey = "enabled" | "everyMinutes" | "notify";

function unverifiedMessage(key: WatchSettingKey, value: boolean | WatchInterval): string {
  const current = key === "enabled" ? `The last saved setting is ${value ? "on" : "off"}.`
    : key === "notify" ? `The last saved notification setting is ${value ? "on" : "off"}.`
    : `The last saved schedule is every ${value} minutes.`;
  return `The change could not be verified. ${current} Check the watch status before changing it again.`;
}
