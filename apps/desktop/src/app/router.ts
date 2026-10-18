import { useCallback, useState } from "react";
import type { Category, RuleId, Severity } from "@talos/core";

export type SeverityFilter = Severity | "all";
export type CategoryFilter = Category | "all";

export type Route =
  /** The one home: the chat column for everyone (DESIGN-SIMPLE section 1). */
  | { name: "home" }
  /** Alias of home until P2. */
  | { name: "guided" }
  | { name: "overview" }
  /** The filters ride on the route so Back from a finding restores them. A fresh visit starts unfiltered. */
  | { name: "findings"; severity?: SeverityFilter; category?: CategoryFilter }
  | { name: "finding"; ruleId: RuleId }
  /** Alias of home until P2. */
  | { name: "chat" }
  | { name: "settings" }
  /** The AI connect screen in the guided shell. returnTo records where it was opened from (chat included); leaving is router.back(). */
  | { name: "connect"; returnTo: Route }
  /** The "something seems fishy" flow in the guided shell. start picks the gate or the noticed screen; leaving is router.back(). */
  | { name: "fishy"; returnTo: Route; start?: "gate" | "noticed" }
  /** "What I watch" in the guided shell (DESIGN-THREATS-V2 section 4). returnTo records where it was opened from; leaving is router.back(). */
  | { name: "coverage"; returnTo: Route }
  /** "Your week" in the guided shell (DESIGN-DAILY section 3). returnTo records where it was opened from; leaving is router.back(). */
  | { name: "week"; returnTo: Route };

export type RouteName = Route["name"];

/** How the current route was reached. */
export type RouteMove = "navigate" | "back" | "replace";

export interface Router {
  readonly route: Route;
  readonly lastMove: RouteMove;
  /** True when a route sits under the current one, so the strip draws Back. */
  readonly canGoBack: boolean;
  /** The route under the current one, or null on a root. */
  readonly previous: Route | null;
  /** Pushes, unless the route has the current route's key. */
  navigate(route: Route): void;
  back(): void;
  /** Swaps the current route without growing the stack, e.g. to record a filter change. */
  replace(route: Route): void;
  /** A root reset (the home from a watch open): the stack becomes [route]. */
  root(route: Route): void;
}

/** The identity of a route for focus and error boundaries: a finding is its rule, every other route its name. */
export function routeKey(route: Route): string {
  return route.name === "finding" ? `finding:${route.ruleId}` : route.name;
}

export const HOME: Route = { name: "home" };

/** The guided and chat aliases read as the home, in the route and in a detour's returnTo. */
function fold(route: Route): Route {
  switch (route.name) {
    case "guided":
    case "chat":
      return HOME;
    case "connect":
    case "fishy":
    case "coverage":
    case "week":
      return { ...route, returnTo: fold(route.returnTo) };
    default:
      return route;
  }
}

interface RouterState {
  readonly stack: readonly Route[];
  readonly lastMove: RouteMove;
}

export function useRouter(initial: Route = HOME): Router {
  const [state, setState] = useState<RouterState>(() => ({ stack: [fold(initial)], lastMove: "navigate" }));
  const navigate = useCallback((next: Route) => {
    const route = fold(next);
    setState((prev) => {
      const top = prev.stack[prev.stack.length - 1];
      if (top !== undefined && routeKey(top) === routeKey(route)) return prev;
      return { stack: [...prev.stack, route], lastMove: "navigate" };
    });
  }, []);
  const back = useCallback(() => {
    setState((prev) => (prev.stack.length > 1 ? { stack: prev.stack.slice(0, -1), lastMove: "back" } : prev));
  }, []);
  const replace = useCallback((next: Route) => {
    const route = fold(next);
    setState((prev) => ({ stack: [...prev.stack.slice(0, -1), route], lastMove: "replace" }));
  }, []);
  const root = useCallback((next: Route) => {
    setState({ stack: [fold(next)], lastMove: "navigate" });
  }, []);
  const route = state.stack[state.stack.length - 1] ?? HOME;
  const previous = state.stack[state.stack.length - 2] ?? null;
  return { route, lastMove: state.lastMove, canGoBack: state.stack.length > 1, previous, navigate, back, replace, root };
}
