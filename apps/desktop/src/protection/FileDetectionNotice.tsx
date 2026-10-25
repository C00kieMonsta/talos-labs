import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
/** Detections are independent of the posture grade and remain visible across visits. */
export function FileDetectionNotice() {
  const { adapters, router } = useApp();
  const [count, setCount] = useState(0);
  const [unreadable, setUnreadable] = useState(false);
  const sequence = useRef(0);
  useEffect(() => {
    let gone = false;
    const refresh = () => {
      const request = ++sequence.current;
      void adapters.protection.status().then((status) => {
        if (gone || request !== sequence.current) return;
        setUnreadable(false);
        setCount(status.incidents.filter((item) => item.state !== "moved_aside" && item.state !== "restored").length);
      }, () => { if (!gone && request === sequence.current) setUnreadable(true); });
    };
    refresh(); const stop = adapters.protection.subscribe(refresh);
    return () => { gone = true; ++sequence.current; stop(); };
  }, [adapters.protection]);
  if (count === 0 && !unreadable) return null;
  return <aside className="file-detection-notice" role="alert"><p>{unreadable ? "I couldn't read the saved file detections." : `${count} ${count === 1 ? "file detection needs" : "file detections need"} review.`}</p><button type="button" className="toolbar-button" onClick={() => router.navigate({ name: "settings", section: "file-protection" })}>Review file detections</button></aside>;
}
