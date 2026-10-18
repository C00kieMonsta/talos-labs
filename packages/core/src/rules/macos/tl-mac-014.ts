import type { Rule } from "../../domain/rule";
import { ev, fail, MACOS_ONLY, pass, section } from "../helpers";

export const TL_MAC_014: Rule = {
  id: "TL-MAC-014",
  title: "Your everyday account is not an administrator",
  failTitle: "Your everyday account is an administrator",
  severity: "low",
  category: "access_control",
  cis: null,
  os: MACOS_ONLY,
  requires: ["accounts"],
  evidenceKeys: ["currentUserIsAdmin", "humanAdminCount"],
  evidenceVocabulary: {},
  explanation:
    "An administrator account can install anything and change any setting. If malware or a bad download runs while you are logged in as an administrator, it gets those powers too.",
  guided: {
    headline: "Your main account can change anything",
    why: "A second account for daily use limits what a mistake or a bad program can do.",
    verb: "Show me where",
    done: "Done. Your main account is a normal one.",
    where: "Add a second admin account, log in as it, then untick the admin box on your own account.",
  },
  fix: {
    summary: "Add a second admin account and make your own a normal one.",
    settingsPath: ["System Settings", "Users & Groups"],
    settingsPane: "users_groups",
    commands: [],
    steps: [
      "In Users & Groups, click Add Account, choose Administrator and set a strong password.",
      "Log in as the new account, open the (i) next to your daily account and untick the admin box.",
      "Log back in to your daily account. macOS now asks for the admin password when something needs it.",
    ],
    verify: "Users & Groups lists your daily account as Standard.",
    effort: "half_hour",
    sideEffects: "workflow",
    apply: {
      kind: "deep_link",
      pane: "users_groups",
      watch: ["accounts"],
      watchEvery: 3,
      reveal: null,
    },
  },
  evaluate(state) {
    const data = section(state, "accounts");
    const evidence = [
      ev.bool("currentUserIsAdmin", "Current account is an administrator", data.currentUserIsAdmin),
      ev.number("humanAdminCount", "Administrator accounts", data.humanAdminCount, "count"),
    ];
    return data.currentUserIsAdmin ? fail(evidence) : pass(evidence);
  },
};
