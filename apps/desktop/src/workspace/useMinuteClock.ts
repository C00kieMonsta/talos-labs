import { useEffect, useState } from "react";

/** A minute-granularity clock that also refreshes when the app regains focus. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      const delay = 60_000 - (Date.now() % 60_000);
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, delay);
    };
    const refresh = () => {
      setNow(Date.now());
      schedule();
    };

    schedule();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return Math.floor(now / 60_000) * 60_000;
}
