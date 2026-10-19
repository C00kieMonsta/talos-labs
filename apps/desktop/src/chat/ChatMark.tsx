import { CheckUpIcon } from "../components/icons/CheckUpIcon";
import { SpiralMark } from "../components/icons/SpiralMark";

/** The mark in the pane head and the avatar: the spiral at 2x, the kit's rings glyph under 1.5dppx (the stylesheet picks one). */
export function ChatMark({ size = 20 }: { size?: number }) {
  return (
    <>
      <SpiralMark className="spiral" size={size} focusable="false" aria-hidden="true" />
      <CheckUpIcon className="rings" size={size - 2} aria-hidden="true" />
    </>
  );
}

/** The 28 px disc beside an app or model turn; empty on a grouped turn so the text keeps its column. */
export function ChatAvatar({ grouped }: { grouped: boolean }) {
  return (
    <div className="avatar" aria-hidden="true">
      {!grouped && <ChatMark size={20} />}
    </div>
  );
}
