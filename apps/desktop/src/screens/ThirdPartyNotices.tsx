import { useEffect, useState } from "react";
import { Sheet } from "../components/Sheet";

export const NOTICES = {
  link: "Third-party notices",
  title: "Third-party notices",
  loading: "Loading the notices…",
  failed: "The notices could not be loaded.",
  label: "Licence texts of the software Talos Labs uses",
} as const;

/** The file the web build ships from public/; the same path in the Tauri webview and the browser demo. */
export const NOTICES_PATH = `${import.meta.env.BASE_URL}third-party-notices.txt`;

/** The notices as text; rejects on a failed answer. */
export async function fetchNotices(fetcher: typeof fetch = fetch): Promise<string> {
  const response = await fetcher(NOTICES_PATH);
  if (!response.ok) throw new Error("notices_unavailable");
  return response.text();
}

type Load = { readonly kind: "loading" } | { readonly kind: "ready"; readonly text: string } | { readonly kind: "failed" };

function NoticesSheet({ load, onClose }: { load: () => Promise<string>; onClose(): void }) {
  const [state, setState] = useState<Load>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    load()
      .then((text) => live && setState({ kind: "ready", text }))
      .catch(() => live && setState({ kind: "failed" }));
    return () => {
      live = false;
    };
  }, [load]);
  return (
    <Sheet title={NOTICES.title} onClose={onClose} className="settings-sheet notices-sheet">
      {state.kind === "loading" && <p role="status">{NOTICES.loading}</p>}
      {state.kind === "failed" && <p role="alert">{NOTICES.failed}</p>}
      {state.kind === "ready" && (
        // Focusable so the keyboard can scroll it.
        <pre className="notices-text" tabIndex={0} aria-label={NOTICES.label}>
          {state.text}
        </pre>
      )}
    </Sheet>
  );
}

/** About's link: opens the notices in a sheet inside the window. */
export function ThirdPartyNotices({ load = fetchNotices }: { load?: () => Promise<string> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="guided-link" onClick={() => setOpen(true)}>
        {NOTICES.link}
      </button>
      {open && <NoticesSheet load={load} onClose={() => setOpen(false)} />}
    </>
  );
}
