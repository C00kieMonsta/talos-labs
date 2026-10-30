import { useApp } from "../app/context";
import type { Route } from "../app/router";
import { QuickTasks } from "./QuickTasks";

export function navigationArea(route: Route): "home" | "overview" | "storage" | "passwords" | "software" | "settings" {
  if (route.name === "connect") return navigationArea(route.returnTo);
  if (route.name === "storage") return "storage";
  if (route.name === "passwords") return "passwords";
  if (route.name === "software" || (route.name === "settings" && route.section === "software-security")) return "software";
  if (route.name === "settings") return "settings";
  if (["overview", "findings", "finding"].includes(route.name)) return "overview";
  return "home";
}
const DESTINATIONS = [
  { name: "home", label: "Guide" }, { name: "overview", label: "Security" }, { name: "storage", label: "Storage" }, { name: "passwords", label: "Passwords" }, { name: "settings", label: "Settings" },
] as const;

/** Persistent destinations. Secondary screens keep their own Back action. */
export function AppNavigation({ disabled = false }: { disabled?: boolean }) {
  const { router, settings, scan } = useApp();
  if (!settings.onboarded) return null;
  const current = navigationArea(router.route);
  const running = scan.scan.kind === "collecting" || scan.scan.kind === "evaluating" || scan.scan.kind === "presenting";
  const completed = scan.scan.kind === "collecting" ? Object.values(scan.scan.sections).filter(status => status === "ok" || status === "unavailable").length : null;
  const stage = completed !== null ? `Check running · ${completed} of 17 areas complete`
    : scan.scan.kind === "evaluating" ? "Reviewing settings"
      : scan.scan.kind === "presenting" ? "Preparing results" : null;
  return <nav className="app-navigation" aria-label="Main navigation">{DESTINATIONS.map(({ name, label }) =>
    <button key={name} type="button" disabled={disabled} aria-label={label} title={label} aria-current={current === name ? "page" : undefined} onClick={() => { if (current !== name || router.canGoBack) { if (name === "home") router.root({ name }); else router.navigate({ name }); } }}>{label}</button>
  )}{running && router.route.name !== "home" && <><span className="startup-navigation-status" role="status">{stage}</span><button type="button" className="startup-navigation-stop" disabled={disabled} onClick={scan.cancel}>Stop check</button></>}<QuickTasks disabled={disabled} /></nav>;
}
