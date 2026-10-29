import { useApp } from "../app/context";
import type { Route } from "../app/router";
import { QuickTasks } from "./QuickTasks";

export function navigationArea(route: Route): "home" | "overview" | "software" | "settings" {
  if (route.name === "connect") return navigationArea(route.returnTo);
  if (route.name === "software" || (route.name === "settings" && route.section === "software-security")) return "software";
  if (route.name === "settings") return "settings";
  if (["overview", "findings", "finding"].includes(route.name)) return "overview";
  return "home";
}
const DESTINATIONS = [
  { name: "home", label: "Guide" }, { name: "overview", label: "Security" }, { name: "settings", label: "Settings" },
] as const;

/** Persistent destinations. Secondary screens keep their own Back action. */
export function AppNavigation({ disabled = false }: { disabled?: boolean }) {
  const { router, settings, scan } = useApp();
  if (!settings.onboarded) return null;
  const current = navigationArea(router.route);
  const locked = disabled || ["collecting", "evaluating", "presenting"].includes(scan.scan.kind);
  return <nav className="app-navigation" aria-label="Main navigation">{DESTINATIONS.map(({ name, label }) =>
    <button key={name} type="button" disabled={locked} aria-label={label} title={label} aria-current={current === name ? "page" : undefined} onClick={() => { if (current !== name || router.canGoBack) { if (name === "home") router.root({ name }); else router.navigate({ name }); } }}>{label}</button>
  )}<QuickTasks disabled={locked} /></nav>;
}
