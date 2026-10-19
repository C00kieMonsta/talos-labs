import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { ev, MACOS_ONLY, pass, review, section } from "../helpers";

export const TL_MAC_025: Rule = {
  id: "TL-MAC-025",
  title: "No app opens at login",
  failTitle: "Some apps open at login",
  severity: "info",
  category: "persistence",
  cis: null,
  os: MACOS_ONLY,
  requires: ["loginItems"],
  evidenceKeys: ["loginItemCount", "loginItemName"],
  evidenceVocabulary: {},
  explanation:
    "These apps open by themselves every time you log in. An app you forgot about, or one that added itself, keeps running and keeps its access to your files and network.",
  guided: {
    headline: "Some apps open when you log in",
    why: "Fewer apps at login means a faster, tidier start.",
    verb: "Remove it",
    done: "Done. That app no longer opens at login.",
    where: null,
  },
  fix: {
    summary: "Remove the login items you do not need.",
    settingsPath: ["System Settings", "General", "Login Items & Extensions", "Open at Login"],
    settingsPane: "login_items",
    commands: [],
    steps: [
      "Open System Settings, then General, then Login Items & Extensions.",
      "Under Open at Login, select an item you do not need and click the minus button.",
    ],
    verify: "Open at Login lists only the apps you want.",
    effort: "two_minutes",
    sideEffects: "none",
    apply: {
      kind: "in_app",
      choice: "login_item",
      passphrase: false,
      needsPassword: false,
      recheck: ["loginItems"],
      confirmTitle: "Stop this app opening at login?",
      confirmVerb: "Remove it",
      confirmNote: "The app stays on your Mac.",
      reversible: "You can add it again under General > Login Items & Extensions.",
    },
  },
  evaluate(state) {
    const data = section(state, "loginItems");
    const evidence: Evidence[] = [ev.number("loginItemCount", "Apps that open at login", data.count, "count")];
    for (const name of data.names) {
      evidence.push(ev.text("loginItemName", "App", name));
    }
    return data.count === 0 ? pass(evidence) : review(evidence);
  },
};
