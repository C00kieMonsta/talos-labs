/**
 * The fishy flow's pane routes (docs/design/DESIGN-V1-NO-ADMIN.md rule 5): the person makes the change in
 * System Settings and the app opens the pane. Titles, sources and links stay in FISHY.
 */
export const FISHY_PANES = {
  disconnect: {
    body: 'In Network, switch Wi-Fi off. Unplug all network cables and turn off any other link to a network, such as a phone hotspot.',
    bodyWired:
      'Unplug all network cables. In Network, turn off any other link to a network, such as a phone hotspot.',
  },
  stop: {
    /** A program that starts with the Mac for every account: the app shows its file and says who to ask. */
    bodyDaemon: "This program starts with your Mac, before anyone logs in, so I can't stop it from here. I'll show you its file in Finder.",
    blockNoEntry: 'In Network, open Firewall, click "Options" and switch on "Block all incoming connections". This does not stop outgoing traffic.',
  },
  recover: {
    titleWired: "Once the cause is dealt with, plug the cable back in",
    body: 'In Network, click "Wi-Fi" and switch it back on. I\'ll keep watching more closely for a day.',
    bodyWired: "Plug the cable back in. I'll keep watching more closely for a day.",
  },
} as const;

/** The day-long closer watch the recover screen starts, as Rust did after Wi-Fi came back on. */
export const RECOVER_CLOSE_WATCH_MINUTES = 1440;
