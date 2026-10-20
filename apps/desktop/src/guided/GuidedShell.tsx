import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useApp } from "../app/context";
import { ICONS } from "../app/icons";
import { BACK_LABELS } from "../app/labels";
import type { Route } from "../app/router";
import { Brand } from "../components/Brand";
import { Hero } from "../components/Hero";
import { Icon } from "../components/Icon";
import { StripGear } from "../components/StripGear";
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

/** The Back label for the route under this one. */
export function backLabelFor(route: Route): string {
  return BACK_LABELS[route.name];
}

/** The strip's Back: the chevron and where it leads, and "Back to {label}" as the aria-label. */
export interface GuidedBack {
  readonly label: string;
  onClick(): void;
}

/**
 * The guided shell: the 52 px strip with the brand, Back when a route sits under this one, the title, then at the right
 * the scan's Stop (`actions`) or the gear; under it one centred column that is the main landmark (DESIGN-SIMPLE section 1).
 * `home` drops the column's width and padding for the split (DESIGN-HOME-V2 section 1); the panel's band draws the spiral there.
 */
export function GuidedShell({ title, actions = [], inactive, hero, back, gear = false, home = false, children }: { title?: string; actions?: readonly ToolbarAction[]; inactive: boolean; hero?: ReactNode; back?: GuidedBack; /** True draws the gear when no action is drawn: onboarded, not scanning, not on Settings. */ gear?: boolean; home?: boolean; children: ReactNode }) {
  const { router } = useApp();
  const [wanted, setWanted] = useState<GuidedHero | null>(null);
  const previous = router.previous;
  const derived: GuidedBack | null = router.canGoBack && previous !== null ? { label: backLabelFor(previous), onClick: () => router.back() } : null;
  // While a scan runs the strip holds Cancel only.
  const strip = actions.length > 0 ? null : (back ?? derived);
  const classes = ["shell", "guided-shell", "shell-bare", inactive ? "window-inactive" : null].filter((c) => c !== null).join(" ");
  return (
    <div className={classes}>
      <header className="title-strip guided-strip" data-tauri-drag-region="true">
        <Brand size={24} className="guided-brand" />
        {strip !== null && (
          <button type="button" className="toolbar-back" aria-label={`Back to ${strip.label}`} onClick={strip.onClick}>
            <Icon icon={ICONS.chevronLeft} />
            <span>{strip.label}</span>
          </button>
        )}
        {title !== undefined && <h1 className="guided-strip-title">{title}</h1>}
        {actions.length > 0 ? (
          <div className="guided-strip-actions">
            {actions.map((action) => (
              <button key={action.label} type="button" className="button icon-button strip-action" title={action.label} onClick={action.onClick} disabled={action.disabled} aria-disabled={action.disabled}>
                <Icon icon={action.icon} />
                <span>{action.label}</span>
              </button>
            ))}
          </div>
        ) : (
          gear && (
            <div className="guided-strip-actions">
              <StripGear onOpen={() => router.navigate({ name: "settings" })} />
            </div>
          )
        )}
      </header>
      <div className="shell-body">
        <div className="content guided-content">
          {hero}
          {!home && wanted?.spiral === true && <Hero kind="spiral" writing={wanted.writing} />}
          <HeroContext.Provider value={setWanted}>
            <main className={home ? "guided guided-home" : "guided"}>{children}</main>
          </HeroContext.Provider>
          {wanted?.horizon === true && <Hero kind="horizon" />}
        </div>
      </div>
    </div>
  );
}
