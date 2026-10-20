import type { Evidence } from "../../domain/finding";
import type { Rule } from "../../domain/rule";
import { ev, MACOS_ONLY, pass, review, section } from "../helpers";

export const CIS_MIN_PASSWORD_LENGTH = 15;
const N = CIS_MIN_PASSWORD_LENGTH;

export const TL_MAC_017: Rule = {
  id: "TL-MAC-017",
  title: "Short passwords are not allowed",
  failTitle: "Short passwords are allowed",
  severity: "info",
  category: "access_control",
  cis: "5.2.2",
  os: MACOS_ONLY,
  requires: ["passwordPolicy"],
  evidenceKeys: ["policySet", "minLength", "setByApp"],
  evidenceVocabulary: {},
  explanation:
    "This checks the password rule set on the Mac itself, not your actual password. The benchmark asks for at least 15 characters, and your Mac does not enforce that, so a short password is allowed.",
  guided: {
    headline: "Your Mac allows short passwords",
    why: "A longer password is much harder to guess.",
    verb: `Set it to ${N}`,
    done: `Done. New passwords need ${N} or more characters.`,
    where: null,
  },
  fix: {
    summary: `Require ${N} or more characters for new passwords.`,
    settingsPath: null,
    settingsPane: null,
    commands: [],
    steps: [
      `Choose a login password or passphrase of ${N} or more characters.`,
      "An administrator can also set the minimum with a management profile.",
    ],
    verify:
      `Run the check-up again; the minimum password length shows ${N} or more.`,
    effort: "two_minutes",
    sideEffects: "workflow",
    // Expert only: offered on this check's page, never a guided step, never in a batch.
    apply: {
      kind: "in_app",
      choice: "account_policy",
      passphrase: false,
      needsPassword: true,
      recheck: ["passwordPolicy"],
      confirmTitle: `Make new passwords ${N} or longer?`,
      confirmVerb: `Set it to ${N}`,
      confirmNote: "Every account on this Mac gets the new minimum at its next password change. Passwords in use now keep working.",
      reversible: "Undo it on this check's page.",
    },
  },
  evaluate(state) {
    const data = section(state, "passwordPolicy");
    const evidence: Evidence[] = [ev.bool("policySet", "Minimum length policy set", data.minLength !== null)];
    if (data.minLength !== null) {
      evidence.push(ev.number("minLength", "Minimum password length", data.minLength, "chars"));
    }
    evidence.push(ev.bool("setByApp", "Minimum set by Talos Labs", data.setByApp));
    const ok = data.minLength !== null && data.minLength >= CIS_MIN_PASSWORD_LENGTH;
    return ok ? pass(evidence) : review(evidence);
  },
};
