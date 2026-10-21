/**
 * The fishy flow's pane routes (docs/DESIGN-V1-NO-ADMIN.md rule 5): the person makes the change in
 * System Settings and the app opens the pane. Titles, sources and links stay in FISHY.
 */
export const FISHY_PANES = {
  disconnect: {
    body: 'In Network, click "Wi-Fi" and switch it off. This may not stop everything, but experts say do it first and do not wait.',
    bodyWired:
      'Unplug the network cable. In Network, open Firewall, turn it on, click "Options" and switch on "Block all incoming connections". Some things you use may stop working until you allow them again.',
  },
  stop: {
    /** A program that starts with the Mac for every account: the app shows its file and says who to ask. */
    bodyDaemon: "This program starts with your Mac, before anyone logs in, so I can't stop it from here. I'll show you its file in Finder.",
    blockNoEntry: 'In Network, open Firewall, turn it on, click "Options" and switch on "Block all incoming connections".',
  },
  recover: {
    titleWired: "When you're done, allow incoming connections again",
    body: 'In Network, click "Wi-Fi" and switch it back on. I\'ll keep watching more closely for a day.',
    bodyWired: 'Plug the cable back in. In Network, open Firewall, click "Options" and switch off "Block all incoming connections". I\'ll keep watching more closely for a day.',
  },
} as const;

/** The day-long closer watch the recover screen starts, as Rust did after Wi-Fi came back on. */
export const RECOVER_CLOSE_WATCH_MINUTES = 1440;
