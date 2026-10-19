# Changelog

The owner sets the version number at release. The entry below is a proposal; no version field has been bumped yet. The one version source is `apps/desktop/package.json`, and `apps/desktop/src-tauri/Cargo.toml` carries the same value (docs/RELEASE.md).

## 1.0.0 (proposed, date to be set at release)

The first public release for macOS 26 and later, one universal app for Apple silicon and Intel.

- One button, "Check my Mac". Talos Labs reads the security settings of this Mac against 36 checks and gives a diagnosis in plain words: a grade, the most urgent point, and what to fix.
- One ticked list of what to fix, most serious first. "Fix these for me" runs the ticked rows. macOS asks for your administrator password once for a batch of fixes, and again if you come back to it later. Talos Labs never sees the password.
- A row only you can change opens the right pane of System Settings and waits until you have changed it.
- A chat beside the check-up. It works without an AI. With an AI connected (your ChatGPT or Claude plan, or Apple Intelligence on this Mac), it explains each finding for your situation and answers questions. The AI receives a short summary of the results, never the contents of your files and never a password.
- The menu bar watch re-reads the same settings on a timer and compares them with what it saw before. Notifications follow how serious a change is: nothing when all is calm, at most one quiet note a day for something worth a look, and an alert when something needs doing now.
- A journal of what the app checked and changed, on this Mac only, that you can export or clear.
- Free: the full check-up and three fixes. An AI is free to use once you connect your own.
- A licence, EUR 24 a year: every fix, Check again and the menu bar watch, with a year of updates.
