import { ICONS } from "../app/icons";
import { STRIP } from "../app/labels";
import { Icon } from "./Icon";

/** The strip's one control outside a scan: an icon-only gear that opens Settings, named for the screen reader and the hover title. */
export function StripGear({ onOpen }: { onOpen(): void }) {
  return (
    <button type="button" className="button icon-button strip-gear" aria-label={STRIP.settings} title={STRIP.settings} onClick={onOpen}>
      <Icon icon={ICONS.settings} />
      <span className="visually-hidden">{STRIP.settings}</span>
    </button>
  );
}
