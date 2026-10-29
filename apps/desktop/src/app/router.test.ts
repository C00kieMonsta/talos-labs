import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { HOME, openAssistantRoute, openWorkspace, useRouter } from "./router";
import type { Route } from "./router";

afterEach(cleanup);

describe("useRouter", () => {
  it("folds old software and file-settings links into their canonical chat panels", () => {
    expect(renderHook(() => useRouter({ name: "software" })).result.current.route).toEqual({ name: "home", panel: "software" });
    expect(renderHook(() => useRouter({ name: "settings", section: "file-protection" })).result.current.route).toEqual({ name: "home", panel: "files" });
    expect(renderHook(() => useRouter({ name: "settings", section: "software-security" })).result.current.route).toEqual({ name: "home", panel: "software" });
  });
  it("switches panels without stacking copies of the workspace and preserves a detour return panel", () => {
    const { result } = renderHook(() => useRouter());
    act(() => openWorkspace(result.current, "watch"));
    act(() => openWorkspace(result.current, "ai"));
    expect(result.current.route).toEqual({ name: "home", panel: "ai" });
    expect(result.current.canGoBack).toBe(false);
    act(() => result.current.navigate({ name: "connect", returnTo: { name: "home", panel: "ai" } }));
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home", panel: "ai" });
  });
  it("starts on the home", () => {
    expect(renderHook(() => useRouter()).result.current.route).toEqual(HOME);
    expect(HOME).toEqual({ name: "home" });
    expect(renderHook(() => useRouter(HOME)).result.current.route).toEqual({ name: "home" });
  });

  it("opens a second saved citation in the current History panel without adding a Back entry", () => {
    const { result } = renderHook(() => useRouter());
    const first: Route = { name: "home", panel: "history", history: { query: { source: "files" }, eventId: "saved-one" } };
    const second: Route = { name: "home", panel: "history", history: { query: { window: "today" }, eventId: "saved-two" } };
    act(() => openAssistantRoute(result.current, first));
    act(() => openAssistantRoute(result.current, second));
    expect(result.current.route).toEqual(second);
    expect(result.current.canGoBack).toBe(false);
    act(() => openAssistantRoute(result.current, { name: "home", panel: "email" }));
    expect(result.current.canGoBack).toBe(false);
    act(() => openAssistantRoute(result.current, { name: "settings" }));
    expect(result.current.previous).toEqual({ name: "home", panel: "email" });
  });

  it("navigate pushes, back pops, and back on the first route is a no-op", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate({ name: "settings" }));
    expect(result.current.route).toEqual({ name: "settings" });
    expect(result.current.lastMove).toBe("navigate");
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.lastMove).toBe("back");
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
  });

  it("replace swaps the current route without growing the stack", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate({ name: "findings" }));
    act(() => result.current.replace({ name: "findings", severity: "high" }));
    expect(result.current.route).toEqual({ name: "findings", severity: "high" });
    expect(result.current.lastMove).toBe("replace");
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
  });

  it("the connect route carries where it was opened from and leaves with back", () => {
    const { result } = renderHook(() => useRouter(HOME));
    const from: Route = { name: "finding", ruleId: "TL-MAC-001" };
    act(() => result.current.navigate(from));
    act(() => result.current.navigate({ name: "connect", returnTo: from }));
    const route = result.current.route;
    expect(route.name).toBe("connect");
    if (route.name === "connect") expect(route.returnTo).toEqual(from);
    act(() => result.current.back());
    expect(result.current.route).toEqual(from);
  });

  it("can open connect from every shell route and return to it", () => {
    const origins: Route[] = [{ name: "home" }, { name: "overview" }, { name: "finding", ruleId: "TL-MAC-001" }, { name: "settings" }];
    for (const origin of origins) {
      const { result } = renderHook(() => useRouter(origin));
      act(() => result.current.navigate({ name: "connect", returnTo: origin }));
      expect(result.current.route.name).toBe("connect");
      act(() => result.current.back());
      expect(result.current.route).toEqual(origin);
    }
  });
});

describe("the root reset and the strip's Back", () => {
  it("root collapses the stack to the one route", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate({ name: "overview" }));
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    act(() => result.current.root({ name: "findings" }));
    expect(result.current.route).toEqual({ name: "findings" });
    expect(result.current.lastMove).toBe("navigate");
    expect(result.current.canGoBack).toBe(false);
    expect(result.current.previous).toBeNull();
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "findings" });
  });

  it("navigate to the current route's key is a no-op", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate(HOME));
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.canGoBack).toBe(false);
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.canGoBack).toBe(false);
  });

  it("canGoBack is false on a root and true after a push", () => {
    const { result } = renderHook(() => useRouter({ name: "overview" }));
    expect(result.current.canGoBack).toBe(false);
    act(() => result.current.navigate({ name: "settings" }));
    expect(result.current.canGoBack).toBe(true);
    act(() => result.current.back());
    expect(result.current.canGoBack).toBe(false);
  });

  it("previous is the route under the top", () => {
    const { result } = renderHook(() => useRouter({ name: "overview" }));
    expect(result.current.previous).toBeNull();
    act(() => result.current.navigate({ name: "findings", severity: "high" }));
    expect(result.current.previous).toEqual({ name: "overview" });
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    expect(result.current.previous).toEqual({ name: "findings", severity: "high" });
  });

  it("a finding opened twice from two origins goes back to each in turn", () => {
    const { result } = renderHook(() => useRouter({ name: "overview" }));
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    expect(result.current.previous).toEqual({ name: "overview" });
    act(() => result.current.back());
    act(() => result.current.navigate(HOME));
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    expect(result.current.previous).toEqual({ name: "home" });
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "overview" });
  });

  it("connect opened from the chat and left by Not now lands on the chat with Back gone", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate({ name: "connect", returnTo: HOME }));
    expect(result.current.canGoBack).toBe(true);
    expect(result.current.route).toEqual({ name: "connect", returnTo: { name: "home" } });
    expect(result.current.previous).toEqual({ name: "home" });
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.canGoBack).toBe(false);
  });
});

describe("the fishy route", () => {
  it("carries where it was opened from and an optional start, and leaves with back", () => {
    const { result } = renderHook(() => useRouter(HOME));
    act(() => result.current.navigate({ name: "fishy", returnTo: HOME, start: "gate" }));
    const route = result.current.route;
    expect(route.name).toBe("fishy");
    if (route.name === "fishy") {
      expect(route.returnTo).toEqual({ name: "home" });
      expect(route.start).toBe("gate");
    }
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
  });

  it("can open fishy from every shell route without a start", () => {
    const origins: Route[] = [{ name: "home" }, { name: "overview" }, { name: "finding", ruleId: "TL-MAC-001" }, { name: "settings" }];
    for (const origin of origins) {
      const { result } = renderHook(() => useRouter(origin));
      act(() => result.current.navigate({ name: "fishy", returnTo: origin }));
      expect(result.current.route).toEqual({ name: "fishy", returnTo: origin });
      act(() => result.current.back());
      expect(result.current.route).toEqual(origin);
    }
  });
});
