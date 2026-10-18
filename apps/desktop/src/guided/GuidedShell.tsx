import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useApp } from "../app/context";
import { ICONS } from "../app/icons";
import { BACK_LABELS } from "../app/labels";
import type { Route } from "../app/router";
import { Brand } from "../components/Brand";
import { Hero } from "../components/Hero";
import { Icon } from "../components/Icon";
import { Sidebar } from "../components/Sidebar";
import type { NavItem, SidebarKey } from "../components/Sidebar";
import type { ToolbarAction } from "../components/Toolbar";

/** Which hero bands the screen in the shell wants: the spiral top-right, the horizon at the foot. */
export interface GuidedHero {
  readonly spiral: boolean;
  readonly horizon: boolean;
  /** The spiral breathes while the screen's own request runs. */
  readonly writing: boolean;
}

const HeroContext = createContext<(hero: GuidedHero | null) => void>(() => undefined);

/** A screen asks the shell for its hero bands; they go when the screen does. */
export function useGuidedHero(spiral: boolean, horizon: boolean, writing = false): void {
  const set = useContext(HeroContext);
  useEffect(() => {
    set({ spiral, horizon, writing });
    return () => set(null);
  }, [set, spiral, horizon, writing]);
}

/** The sidebar every onboarded shell draws (DESIGN-ITERATION-5 section 7); null before onboarding, so the welcome has the strip only. */
export interface GuidedNav {
  readonly items: readonly NavItem[];
  readonly current: SidebarKey;
  /** True while a scan runs: the rows dim and go inert. */
  readonly dimmed: boolean;
  /** What Back calls the guided route: "Chat" while the chat phase is on, else "Check-up". */
  readonly homeLabel: string;
  onSelect(name: SidebarKey): void;
}

/** The Back label for the route under this one; the guided route reads as the chat while the chat is on it. */
export function backLabelFor(route: Route, homeLabel: string | null): string {
  return route.name === "guided" && homeLabel !== null ? homeLabel : BACK_LABELS[route.name];
}

export const GuidedNavContext = createContext<GuidedNav | null>(null);

/** The strip's Back: visible text "Back", the aria-label names where it leads. */
export interface GuidedBack {
  readonly label: string;
  onClick(): void;
}

/** The guided shell: the 52 px strip with the brand, Back when a route sits under this one, and the title; the sidebar; one centred column that is the main landmark. */
export function GuidedShell({ title, actions = [], inactive, hero, back, children }: { title?: string; actions?: readonly ToolbarAction[]; inactive: boolean; hero?: ReactNode; back?: GuidedBack; children: ReactNode }) {
  const { router, license } = useApp();
  const nav = useContext(GuidedNavContext);
  const [wanted, setWanted] = useState<GuidedHero | null>(null);
  const previous = router.previous;
  const derived: GuidedBack | null = router.canGoBack && previous !== null ? { label: backLabelFor(previous, nav?.homeLabel ?? null), onClick: () => router.back() } : null;
  // While a scan runs the strip holds Cancel only, as the sidebar is inert then.
  const strip = actions.length > 0 ? null : (back ?? derived);
  const classes = ["shell", "guided-shell", inactive ? "window-inactive" : null, nav === null ? "shell-bare" : null].filter((c) => c !== null).join(" ");
  return (
    <div className={classes}>
      <header className="title-strip guided-strip" data-tauri-drag-region="true">
        <Brand size={24} className="guided-brand" />
        {strip !== null && (
          <button type="button" className="toolbar-back" aria-label={`Back to ${strip.label}`} onClick={strip.onClick}>
            <Icon icon={ICONS.chevronLeft} />
            <span>Back</span>
          </button>
        )}
        {title !== undefined && <h1 className="guided-strip-title">{title}</h1>}
        {actions.length > 0 && (
          <div className="guided-strip-actions">
            {actions.map((action) => (
              <button key={action.label} type="button" className="button icon-button" title={action.label} onClick={action.onClick} disabled={action.disabled} aria-disabled={action.disabled}>
                <Icon icon={action.icon} />
                <span className="visually-hidden">{action.label}</span>
              </button>
            ))}
          </div>
        )}
      </header>
      <div className="shell-body">
        {nav !== null && <Sidebar items={nav.items} current={nav.current} license={license} dimmed={nav.dimmed} onSelect={nav.onSelect} />}
        <div className="content guided-content">
          {hero}
          {wanted?.spiral === true && <Hero kind="spiral" writing={wanted.writing} />}
          <HeroContext.Provider value={setWanted}>
            <main className="guided">{children}</main>
          </HeroContext.Provider>
          {wanted?.horizon === true && <Hero kind="horizon" />}
        </div>
      </div>
    </div>
  );
}
