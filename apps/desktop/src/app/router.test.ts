import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { HOME, useRouter } from "./router";
import type { Route } from "./router";

afterEach(cleanup);

describe("useRouter", () => {
  it("starts on the home; the guided and chat aliases fold to it", () => {
    expect(renderHook(() => useRouter()).result.current.route).toEqual(HOME);
    expect(HOME).toEqual({ name: "home" });
    expect(renderHook(() => useRouter({ name: "guided" })).result.current.route).toEqual({ name: "home" });
    expect(renderHook(() => useRouter({ name: "chat" })).result.current.route).toEqual({ name: "home" });
  });

  it("navigate pushes, back pops, and back on the first route is a no-op", () => {
    const { result } = renderHook(() => useRouter({ name: "guided" }));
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
    const { result } = renderHook(() => useRouter({ name: "guided" }));
    act(() => result.current.navigate({ name: "findings" }));
    act(() => result.current.replace({ name: "findings", severity: "high" }));
    expect(result.current.route).toEqual({ name: "findings", severity: "high" });
    expect(result.current.lastMove).toBe("replace");
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
  });

  it("the connect route carries where it was opened from and leaves with back", () => {
    const { result } = renderHook(() => useRouter({ name: "guided" }));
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
    const { result } = renderHook(() => useRouter({ name: "guided" }));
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

  it("navigate to the current route's key is a no-op, the aliases included", () => {
    const { result } = renderHook(() => useRouter({ name: "guided" }));
    act(() => result.current.navigate({ name: "guided" }));
    expect(result.current.canGoBack).toBe(false);
    act(() => result.current.navigate({ name: "chat" }));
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
    act(() => result.current.navigate({ name: "chat" }));
    act(() => result.current.navigate({ name: "finding", ruleId: "TL-MAC-001" }));
    expect(result.current.previous).toEqual({ name: "home" });
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "home" });
    act(() => result.current.back());
    expect(result.current.route).toEqual({ name: "overview" });
  });

  it("connect opened from the chat and left by Not now lands on the chat with Back gone", () => {
    const { result } = renderHook(() => useRouter({ name: "chat" }));
    act(() => result.current.navigate({ name: "connect", returnTo: { name: "chat" } }));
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
    const { result } = renderHook(() => useRouter({ name: "guided" }));
    act(() => result.current.navigate({ name: "fishy", returnTo: { name: "guided" }, start: "gate" }));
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

describe("the guided and chat aliases (until P2)", () => {
  it("navigate, replace and root land on the home", () => {
    const { result } = renderHook(() => useRouter({ name: "overview" }));
    act(() => result.current.navigate({ name: "guided" }));
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.previous).toEqual({ name: "overview" });
    act(() => result.current.replace({ name: "chat" }));
    expect(result.current.route).toEqual({ name: "home" });
    act(() => result.current.root({ name: "chat" }));
    expect(result.current.route).toEqual({ name: "home" });
    expect(result.current.canGoBack).toBe(false);
  });

  it("a detour's returnTo folds too, through a nested detour", () => {
    const { result } = renderHook(() => useRouter());
    act(() => result.current.navigate({ name: "coverage", returnTo: { name: "fishy", returnTo: { name: "chat" } } }));
    expect(result.current.route).toEqual({ name: "coverage", returnTo: { name: "fishy", returnTo: { name: "home" } } });
  });
});
