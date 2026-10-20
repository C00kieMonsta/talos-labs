import { ICONS, SEVERITY_ICONS } from "../../app/icons";
import { GRADE_LABELS } from "../../app/labels";
import type { ChatHandlers } from "../../chat/handlers";
import type { PanelView } from "../../checkup/derive";
import { Icon } from "../../components/Icon";
import { CHECKUP } from "../copy";

export interface HomeBarProps {
  readonly view: PanelView;
  readonly licensed: boolean;
  onStart(): void;
  readonly handlers: Pick<ChatHandlers, "primary" | "chip">;
  /** The chevron: scrolls the panel's band back into view. */
  onShowList(): void;
}

/** The bar's title: the band's count (the locked rows included), or the set-aside count when nothing is left to fix, and the grade. */
function barTitle(count: number, grade: string, aside: number): string {
  if (count === 0 && aside === 1) return CHECKUP.bar.titleAsideOne.replace("{grade}", grade);
  if (count === 0 && aside > 1) return CHECKUP.bar.titleAside.replace("{n}", String(aside)).replace("{grade}", grade);
  if (count === 0) return CHECKUP.bar.titleNone.replace("{grade}", grade);
  if (count === 1) return CHECKUP.bar.titleOne.replace("{grade}", grade);
  return CHECKUP.bar.title.replace("{n}", String(count)).replace("{grade}", grade);
}

/** The bar's lines from the panel's view: the result's count and grade with the ticked and urgent counts, else the band's title alone; with nothing to fix, no ticked count and the set-aside critical rows as urgent. */
export function barText(view: PanelView): { title: string; ticked: number | null; urgent: number } {
  if (view.kind !== "result") return { title: view.band.title, ticked: null, urgent: 0 };
  const rows = view.rows.filter((r) => !r.locked);
  const right = view.band.right;
  const title = right !== null && right.kind === "ring" ? barTitle(view.count, GRADE_LABELS[right.grade], view.asideCount) : view.band.title;
  if (view.nothing) return { title, ticked: null, urgent: view.asideRows.filter((r) => r.severity === "critical").length };
  return { title, ticked: rows.filter((r) => r.ticked).length, urgent: rows.filter((r) => r.severity === "critical").length };
}

/** The bar's primary: the ready button, the result's primary, Check again on the closing band; none while work runs. */
function barPrimary(view: PanelView, licensed: boolean, onStart: () => void, handlers: HomeBarProps["handlers"]): { label: string; onClick(): void } | null {
  switch (view.kind) {
    case "ready":
      return { label: view.button, onClick: onStart };
    case "result":
      return view.primary === null || view.nothing || view.failure !== null ? null : { label: view.primary, onClick: () => handlers.primary(view.cardId) };
    case "closing":
      return licensed ? { label: CHECKUP.checkAgain, onClick: () => handlers.chip("check_again") } : null;
    default:
      return null;
  }
}

/** The folded bar at 900 (DESIGN-HOME-V2 section 1): the check-up icon, the title line, the ticked and urgent counts, the one primary (quiet while a chat card holds the step), the chevron. */
export function HomeBar({ view, licensed, onStart, handlers, onShowList }: HomeBarProps) {
  const text = barText(view);
  const primary = barPrimary(view, licensed, onStart, handlers);
  // A chat card holding the step keeps the window's one primary: the bar's goes quiet with the foot's.
  const quiet = view.kind !== "diagnosing" && view.quiet;
  return (
    <div className="panel-bar" data-view={view.kind}>
      <Icon icon={ICONS.checkup} size={20} />
      <div className="panel-bar-text">
        {text.title}
        {(text.ticked !== null || text.urgent > 0) && (
          <small>
            {text.ticked !== null && CHECKUP.bar.ticked.replace("{n}", String(text.ticked))}
            {text.urgent > 0 && (
              <>
                {text.ticked !== null && " · "}
                <span className="badge">
                  <Icon icon={SEVERITY_ICONS.critical} size={16} />
                  {CHECKUP.bar.urgent.replace("{n}", String(text.urgent))}
                </span>
              </>
            )}
          </small>
        )}
      </div>
      {primary !== null && (
        <button type="button" className={quiet ? "button button-primary quiet" : "button button-primary"} onClick={primary.onClick}>
          {primary.label}
        </button>
      )}
      <button type="button" className="button icon-button" title={CHECKUP.bar.show} aria-label={CHECKUP.bar.show} onClick={onShowList}>
        <Icon icon={ICONS.chevronRight} />
        <span className="visually-hidden">{CHECKUP.bar.show}</span>
      </button>
    </div>
  );
}
