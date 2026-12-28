import { useRef, useState } from "react";
import type { WatchInterval } from "@talos/core";
import { useApp } from "../app/context";
import { useWatchController } from "../watch/watch-controller";
import "./protection-schedule.css";

const PROFILES: readonly { readonly name: string; readonly minutes: WatchInterval; readonly detail: string }[] = [
  { name: "Personal", minutes: 60, detail: "Hourly checks for everyday use." },
  { name: "Developer workstation", minutes: 15, detail: "More frequent checks when tools and services change." },
  { name: "Light monitoring", minutes: 240, detail: "Checks every four hours for a Mac with less activity." },
];

function cadence(minutes: WatchInterval) {
  return minutes === 60 ? "every hour" : minutes === 240 ? "every four hours" : `every ${minutes} minutes`;
}

/** Named presets for the existing per-Mac system check interval. */
export function ProtectionSchedule() {
  const { adapters } = useApp();
  const watch = useWatchController();
  const [chosen, setChosen] = useState<WatchInterval | null>(null);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const state = watch.state;
  const current = state?.everyMinutes ?? null;
  const unavailable = state === null || watch.statusError !== null;
  const choice = PROFILES.find(profile => profile.minutes === chosen);

  async function apply() {
    if (chosen === null || chosen === current || unavailable || saving.current) return;
    saving.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      // The command returns after Rust saves the setting. The displayed value comes from watch state.
      await adapters.watch.setInterval(chosen);
      setMessage(`Schedule saved. Talos checks ${cadence(chosen)} while monitoring is on.`);
      setChosen(null);
      await watch.refreshStatus();
    } catch {
      setError("Talos could not save the schedule. Refresh status before trying again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  return <section className="protection-schedule" aria-labelledby="protection-schedule-title">
    <div className="protection-schedule-heading">
      <div>
        <h3 id="protection-schedule-title">Check cadence</h3>
        <p>Choose how often Talos checks this Mac for unusual system changes.</p>
      </div>
      {current !== null && !unavailable && <span className="protection-schedule-saved">Saved: {cadence(current)}</span>}
    </div>
    {unavailable && <p className="protection-schedule-note" role="status">{watch.statusError ?? "Reading the saved watch schedule…"}</p>}
    <div className="protection-schedule-options" role="group" aria-label="Monitoring cadence profiles">
      {PROFILES.map(profile => {
        const saved = current === profile.minutes && !unavailable;
        return <button key={profile.minutes} type="button" className="protection-schedule-option" aria-pressed={chosen === null ? saved : chosen === profile.minutes} disabled={unavailable || pending} onClick={() => { setMessage(""); setError(""); setChosen(saved ? null : profile.minutes); }}>
          <span className="protection-schedule-option-top"><strong>{profile.name}</strong><span>{saved ? "Current" : cadence(profile.minutes)}</span></span>
          <span className="protection-schedule-detail">{profile.detail}</span>
        </button>;
      })}
    </div>
    {state?.enabled === false && <p className="protection-schedule-note">The schedule applies when monitoring is on.</p>}
    {choice !== undefined && choice.minutes !== current && <div className="protection-schedule-confirm">
      <button type="button" className="protection-button protection-button-quiet" disabled={unavailable || pending} onClick={() => void apply()}>{pending ? "Saving…" : `Use ${choice.name} schedule`}</button>
      <button type="button" className="protection-text-button" disabled={pending} onClick={() => setChosen(null)}>Cancel</button>
    </div>}
    {message && <p className="protection-schedule-note" role="status">{message}</p>}
    {error && <p className="protection-schedule-error" role="alert">{error}</p>}
  </section>;
}
