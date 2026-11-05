# Changelog

the maintainer sets the version number at release. The entry below is a proposal; no version field has been bumped yet. The one version source is `apps/desktop/package.json`, and `apps/desktop/src-tauri/Cargo.toml` carries the same value (docs/RELEASE.md).

## 1.0.0 (proposed, date to be set at release)

The first public release for macOS 26 and later, one universal app for Apple silicon and Intel.

- One button, "Check my Mac". Talos Labs reads the security settings of this Mac against 36 checks and gives a diagnosis in plain words: a grade, the most urgent point, and what to fix.
- One ticked list of what to fix, most serious first. "Fix these for me" runs the supported user-level fixes. V1 runs no administrator command and raises no administrator-password dialog.
- A row only you can change opens the right pane of System Settings and waits until you have changed it.
- A chat beside the check-up. It works without an AI. With an AI connected (your ChatGPT or Claude plan, or Apple Intelligence on this Mac), it explains each finding for your situation and answers questions. The AI receives a short summary of the results, never the contents of your files and never a password.
- The menu bar watch re-reads the same settings on a timer and compares them with what it saw before. Notifications follow how serious a change is: nothing when all is calm, at most one quiet note a day for something worth a look, and an alert when something needs doing now.
- A journal of what the app checked and changed, on this Mac only, that you can export or clear.
- Free: all 36 checks, the score and grade, critical findings with steps to fix them yourself, and Apple Intelligence on supported Macs.
- A personal licence, EUR 39 including VAT: all findings in full, the five in-app fixes, Check again, the menu bar watch and connecting ChatGPT or Claude with your own plan. Includes a year of releases. Those releases keep their paid features after the year ends. Nothing renews automatically.
