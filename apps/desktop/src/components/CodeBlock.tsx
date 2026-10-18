import { Fragment } from "react";
import { Keyboard } from "lucide-react";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";
import { ICONS } from "../app/icons";

export interface CodeLine {
  readonly text: string;
  readonly privilege: "admin" | "user";
  readonly interactive?: boolean;
  /** One authored sentence under the line, e.g. the PEM note. Never model text. */
  readonly caption?: string;
}

export const ADMIN_CAPTION = "Needs your password";
export const INTERACTIVE_CAPTION = "Asks you to type";

/** Lines to type or lines the app will run, one pre per line, text nodes only. */
export function CodeBlock({ lines, copy, subject = "command" }: { lines: readonly CodeLine[]; copy: boolean; subject?: string }) {
  return (
    <figure className="code-block">
      {lines.map((line, index) => (
        <Fragment key={index}>
          <pre>
            <code className="code-line">{line.text}</code>
          </pre>
          {copy && <CopyButton text={line.text} subject={`${subject} ${index + 1}`} />}
          {line.privilege === "admin" && (
            <p className="code-block-caption">
              <Icon icon={ICONS.lock} /> {ADMIN_CAPTION}
            </p>
          )}
          {line.interactive === true && (
            <p className="code-block-caption">
              <Icon icon={Keyboard} /> {INTERACTIVE_CAPTION}
            </p>
          )}
          {line.caption !== undefined && <p className="code-block-caption">{line.caption}</p>}
        </Fragment>
      ))}
    </figure>
  );
}
