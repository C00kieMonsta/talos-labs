import { useApp } from "../app/context";
import { useProtectionStatus } from "./useProtectionStatus";
/** Detections are independent of the posture grade and remain visible across visits. */
export function FileDetectionNotice() {
  const { adapters, router } = useApp();
  const { value, error } = useProtectionStatus(adapters.protection);
  const count = value?.incidents.filter(item => item.state !== "moved_aside" && item.state !== "restored").length ?? 0;
  const unreadable = error !== null;
  if (count === 0 && !unreadable) return null;
  return <aside className="file-detection-notice" role="alert"><p>{unreadable ? "I couldn't read the saved file detections." : `${count} ${count === 1 ? "file detection needs" : "file detections need"} review.`}</p><button type="button" className="toolbar-button" onClick={() => router.navigate({ name: "settings", section: "file-protection" })}>Review file detections</button></aside>;
}
