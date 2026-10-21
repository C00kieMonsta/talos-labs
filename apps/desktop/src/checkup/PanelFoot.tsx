import { ICONS } from "../app/icons";
import { Icon } from "../components/Icon";
import type { ChatHandlers } from "../chat/handlers";
import { CHECKUP, END } from "../guided/copy";
import { PasswordLine } from "./PanelBand";

/** Full check-up: the Overview with Back (DESIGN-SIMPLE section 5). */
function DetailsLink({ handlers }: { handlers: Pick<ChatHandlers, "navigate"> }) {
  return (
    <button type="button" className="guided-link" onClick={() => handlers.navigate({ name: "overview" })}>
      {END.fullCheckUp}
    </button>
  );
}

export interface PanelFootProps {
  readonly cardId: string;
  /** Null draws no primary (nothing to fix); an empty tick set draws it disabled. */
  readonly primary: string | null;
  readonly quiet: boolean;
  readonly password: boolean;
  readonly handlers: Pick<ChatHandlers, "primary" | "navigate">;
}

/** The result foot (DESIGN-HOME-V2 section 2): the password line, the one primary, Details at the right edge. */
export function PanelFoot({ cardId, primary, quiet, password, handlers }: PanelFootProps) {
  if (primary === null) {
    return (
      <div className="panel-foot plain">
        <DetailsLink handlers={handlers} />
      </div>
    );
  }
  return (
    <div className="panel-foot">
      {password && <PasswordLine />}
      <button type="button" className={quiet ? "button button-primary quiet" : "button button-primary"} onClick={() => handlers.primary(cardId)}>
        {primary}
      </button>
      <DetailsLink handlers={handlers} />
    </div>
  );
}

/** The foot once nothing is ticked: the primary stays, disabled, so the list reads as the way to tick something. */
export function PanelFootDisabled({ label, handlers }: { label: string; handlers: Pick<ChatHandlers, "navigate"> }) {
  return (
    <div className="panel-foot">
      <button type="button" className="button button-primary" disabled>
        {label}
      </button>
      <DetailsLink handlers={handlers} />
    </div>
  );
}

/** The free foot with no drawn row: the Full check-up as the one primary (DESIGN-TIERS 1.1). */
export function PanelFootFullCheckUp({ quiet, handlers }: { quiet: boolean; handlers: Pick<ChatHandlers, "navigate"> }) {
  return (
    <div className="panel-foot">
      <button type="button" className={quiet ? "button button-primary quiet" : "button button-primary"} onClick={() => handlers.navigate({ name: "overview" })}>
        {END.fullCheckUp}
      </button>
    </div>
  );
}

/** The closing foot: Check again (licensed only, through the chip so the gate applies), Details. */
export function ClosingFoot({ licensed, quiet, handlers }: { licensed: boolean; quiet: boolean; handlers: Pick<ChatHandlers, "chip" | "navigate"> }) {
  return (
    <div className={licensed ? "panel-foot" : "panel-foot plain"}>
      {licensed && (
        <button type="button" className={quiet ? "button button-primary quiet" : "button button-primary"} onClick={() => handlers.chip("check_again")}>
          <Icon icon={ICONS.rescan} size={16} />
          {CHECKUP.checkAgain}
        </button>
      )}
      <DetailsLink handlers={handlers} />
    </div>
  );
}
