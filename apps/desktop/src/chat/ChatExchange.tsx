import type { ReactNode } from "react";
import { exchangeLabel } from "@talos/core";
import { CHAT } from "../guided/copy";

/** An exchange's accessible name: the person's words, or "Talos Labs" plus the app's headline. */
export function exchangeName(person: string | null, headline?: string | null): string {
  const strings = { you: CHAT.exchangeYou, app: CHAT.exchangeApp };
  return person === null && typeof headline === "string" && headline.length > 0 ? exchangeLabel(headline, { ...strings, you: `${CHAT.exchangeApp}:` }) : exchangeLabel(person, strings);
}

/** One person turn and everything that answered it, named by the transcript so two never share a name. */
export function ChatExchange({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="chat-exchange" aria-label={label}>
      {children}
    </section>
  );
}
