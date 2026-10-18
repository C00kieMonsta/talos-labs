import { SECTION_KEYS } from "@talos/core";
import { useApp } from "../app/context";
import { ICONS } from "../app/icons";
import { motionOff } from "../app/motion";
import { Icon } from "../components/Icon";
import { useGuidedHero } from "../guided/GuidedShell";
import { CHAT } from "../guided/copy";
import { useScanPacer } from "../scan/useScanPacer";

/** The check-up as one line in the chat column: the spinner and the areas as the pacer reveals them (DESIGN-SIMPLE section 1). */
export function ChatProgress() {
  const { scan } = useApp();
  const still = motionOff();
  const pacer = useScanPacer(scan, { reducedMotion: still });
  const line = pacer.rows.loginItems === "prompting" ? CHAT.progressPrompting : pacer.phase !== "areas" ? CHAT.progressPreparing : CHAT.progress.replace("{n}", String(pacer.revealed)).replace("{m}", String(SECTION_KEYS.length));
  useGuidedHero(true, false);
  return (
    <div className="chat chat-progress-screen">
      <div className="chat-app">
        <p className="chat-progress" role="status">
          <Icon icon={ICONS.spinner} className={still ? undefined : "spin"} />
          <span>{line}</span>
        </p>
      </div>
    </div>
  );
}
