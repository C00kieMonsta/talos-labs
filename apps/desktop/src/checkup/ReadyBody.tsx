import { useApp } from "../app/context";
import { SCAN_ERROR_LABELS } from "../app/labels";
import { FIRST_RUN } from "../guided/copy";
import type { ScanError } from "../scan/machine";
import type { ReadyVariant } from "./derive";

/** The ready panel's foot (DESIGN-HOME-V2 section 2, READY): the one button, the meta line, the Developer error line on a failed check. */
export function ReadyBody({ variant, error, button, quiet, onStart }: { variant: ReadyVariant; error: ScanError | null; button: string; quiet: boolean; onStart(): void }) {
  const { settings } = useApp();
  return (
    <div className="panel-foot plain">
      <button type="button" className={quiet ? "button button-primary chat-start quiet" : "button button-primary chat-start"} onClick={onStart}>
        {button}
      </button>
      {variant === "first_run" && <p className="meta">{FIRST_RUN.meta}</p>}
      {settings.developer.enabled && variant === "failed" && error !== null && <p className="meta">{SCAN_ERROR_LABELS[error]}</p>}
    </div>
  );
}
