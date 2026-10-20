import { useEffect, useRef, useState } from "react";
import type { RecipeDocument } from "@talos/core";
import { RECIPE } from "../guided/copy";

/** Developer mode: the recipe document as read-only JSON with one Copy button; nothing is written to disk. */
export function RecipeJson({ document }: { document: RecipeDocument }) {
  const text = JSON.stringify(document, null, 2);
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }
  // No status span: the home keeps one live region, so the button's own name says Copied.
  return (
    <details className="recipe-json">
      <summary>{RECIPE.json}</summary>
      <figure className="code-block">
        <pre>
          <code className="code-line">{text}</code>
        </pre>
        <button type="button" className="button button-small" onClick={() => void copy()} aria-label={copied ? "Copied" : "Copy recipe"}>
          {copied ? "Copied" : "Copy"}
        </button>
      </figure>
    </details>
  );
}
