import type { Route } from "../app/router";
import { JOURNAL } from "../guided/copy";
import type { ChatMessage } from "./state";

type App = Extract<ChatMessage, { kind: "app" }>;

/**
 * The "What did you check?" answer (docs/design/DESIGN-JOURNAL.md section 5): the headline, one p per authored line,
 * the gap sentences as a list, then the export hint with its Settings link. Authored copy only; no card, no primary.
 */
export function ChatScope({ message, headlineRef, onNavigate }: { message: App; headlineRef?: (el: HTMLHeadingElement | null) => void; onNavigate(route: Route): void }) {
  const scope = message.scope ?? { lines: [], gaps: [], hint: null };
  return (
    <div className="msg-body chat-app" data-label="scope">
      {message.headline !== null && (
        <h2 ref={headlineRef} className="chat-headline" tabIndex={-1}>
          {message.headline}
        </h2>
      )}
      <div className="chat-scope">
        {scope.lines.map((line) => (
          <p key={line} className="chat-app-body">
            {line}
          </p>
        ))}
        {scope.gaps.length > 0 && (
          <ul className="chat-scope-gaps">
            {scope.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        )}
        {scope.hint !== null && (
          <>
            <p className="chat-app-body">{scope.hint}</p>
            <button type="button" className="guided-link" onClick={() => onNavigate({ name: "settings" })}>
              {JOURNAL.openSettings}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
