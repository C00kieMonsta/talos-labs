import { useEffect, useState } from "react";
import { useApp } from "../app/context";
/** Detections are independent of the posture grade and remain visible across visits. */
export function FileDetectionNotice() {
  const { adapters, router } = useApp();
  const [count, setCount] = useState(0);
  const [unreadable, setUnreadable] = useState(false);
  useEffect(() => {
    let gone = false;
    const refresh = () => void adapters.protection.status().then((status) => {
      if (gone) return;
      setUnreadable(false);
      setCount(status.incidents.filter((item) => item.state !== "moved_aside" && item.state !== "restored").length);
    }, () => { if (!gone) setUnreadable(true); });
    refresh(); const stop = adapters.protection.subscribe(refresh);
    return () => { gone = true; stop(); };
  }, [adapters.protection]);
  if (count === 0 && !unreadable) return null;
  return <aside className="file-detection-notice" role="alert"><p>{unreadable ? "I couldn't read the saved file detections." : `${count} ${count === 1 ? "file detection needs" : "file detections need"} review.`}</p><button type="button" className="toolbar-button" onClick={() => router.navigate({ name: "settings", section: "file-protection" })}>Review file detections</button></aside>;
}
