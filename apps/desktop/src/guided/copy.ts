import type { DailyCopy, FishyKind, FixError, GatedKind, SectionKey, SignatureWord } from "@talos/core";
import { AI_OPEN_APPLE_SETTINGS, AI_UNAVAILABLE_COPY, GRADE_LABELS, SECTION_LABELS } from "../app/labels";

/** Fixed strings of the guided flow. Every value is under the banned-word test. */

export const GUIDED_SECTION_LABELS: Readonly<Record<SectionKey, string>> = {
  ...SECTION_LABELS,
  ssh: "Checking your login keys",
  passwordPolicy: "Checking password settings",
  dotfiles: "Checking files for saved passwords",
};

/** What the watch is not, in the app, the readme and the website (DESIGN-WATCH.md section 1). */
export const NOT_ANTIVIRUS = "The settings watch looks for changes to your Mac's settings and start-up items. File checks are separate. They read only the folders you choose.";

/** The first run's one sentence and one button (DESIGN-SIMPLE section 1); `reads` and `neverReads` answer the "What will you read?" and "Does this leave my Mac?" chips. */
export const FIRST_RUN = {
  title: "Let's check your Mac.",
  body: "I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac.",
  button: "Check my Mac",
  meta: "About a minute. You can stop at any time.",
  reads: "Disk encryption, firewall, updates, screen lock, network services and browser add-on permissions.",
  neverReads: "This settings check does not read your documents, photos, mail, passwords, browsing history or password dialogs.",
} as const;
export const STOPPED = { title: "I stopped before the end.", button: "Start again" } as const;
export const FAILED = {
  title: "I couldn't finish checking.",
  body: "Something went wrong on my side, not yours. Nothing was changed.",
  button: "Try again",
} as const;

/* CHECKUP region: the result card on the check-up panel (DESIGN-SIMPLE sections 3 and 9, DESIGN-HOME-V2 section 2). "{n}", "{grade}", "{f}" and "{o}" are substituted at render. */
export const RESULT = {
  title: "{n} things to fix. Your Mac: {grade}.",
  titleOne: "1 thing to fix. Your Mac: {grade}.",
  titleNone: "Nothing to fix. Your Mac: {grade}.",
  /** score.value is null. */
  titleUnscored: "{n} things to fix.",
  urgent: "One of these is urgent.",
  /** The same line when the plan has one step. */
  urgentOne: "This one is urgent.",
  /** The trailing notes: a pane, a login key's passphrase, a folder choice. */
  noteShow: "I'll show you where",
  notePassword: "needs a password",
  noteChoice: "needs a choice",
  unlock: "Unlock",
  /** A row fixed by hand, and a set-aside row with no pane: the link to the finding's steps (DESIGN-TIERS 1.1). */
  showHow: "Show me how",
  /** The free version's count line with no row above it, so n is the whole group (DESIGN-TIERS 1.1). */
  lockedAlone: "All {n} are in the full version.",
  lockedAloneOne: "It is in the full version.",
  /** The set-aside list's count line in the free version (DESIGN-TIERS 1.2). */
  asideLocked: "{n} more in the full version.",
  asideLockedOne: "1 more in the full version.",
  closing: "{f} fixed, {o} still open.",
  closingAll: "All done. Nothing left to fix.",
  closingNone: "Nothing fixed, {o} still open.",
  /** The closing when nothing is open but some were put off. */
  closingLater: "All done for now. {n} put off for later.",
  closingLaterOne: "All done for now. 1 put off for later.",
  /** The band's aside: set-aside items still count in the grade; heldBy names the critical one that caps it. */
  setAside: "{n} set aside still count in the grade.",
  setAsideOne: "1 set aside still counts in the grade.",
  heldBy: "It can't go past {grade} while {headline}.",
  /** The title when nothing is left to fix but items are set aside (the owner's report of 2026-10-20); titleGrade follows when scored. */
  titleAside: "Nothing for me to fix now. {n} wait on you.",
  titleAsideOne: "Nothing for me to fix now. 1 waits on you.",
  titleGrade: "Your Mac: {grade}.",
  /** The urgent line for a set-aside critical item while it does not cap the score. */
  asideUrgent: "Still urgent: {headline}.",
  /** The link on a put-off row of the set-aside list. */
  doNow: "Do it now",
  /** Set-aside items hidden for the person's technical level; the Alone forms when no row is drawn above, and the way to Settings. */
  hidden: "{n} more are hidden for your level.",
  hiddenOne: "1 more is hidden for your level.",
  hiddenAlone: "{n} are hidden for your level.",
  hiddenAloneOne: "1 is hidden for your level.",
  hiddenLink: "Change it in Settings",
  /** Unknown results, counted as the Full check-up's Couldn't check card counts them, and the way there. */
  unreadable: "I couldn't check {n} things.",
  unreadableOne: "I couldn't check 1 thing.",
  seeWhich: "See which",
} as const;

export const BATCH = {
  button: "Fix these for me",
  later: "Do these later",
  carryOn: "Carry on",
  whatWillRun: "What will run",
  /* CHECKUP region: the working and done bands (DESIGN-HOME-V2 section 2). */
  title: "Fixing {n} things.",
  titleOne: "Fixing 1 thing.",
  done: "Done. {n} things fixed.",
  doneOne: "Done. 1 thing fixed.",
  thenLabel: "Then, one at a time",
  walkLead: "Now the {n} that need you, one at a time.",
  walkLeadOne: "Now the one that needs you.",
  /** The done band's title when nothing was fixed (only panes were ticked); walkLead is its lead. */
  walkTitle: "{n} need you.",
  walkTitleOne: "One needs you.",
} as const;

/* CHECKUP region: the check-up panel's own strings (DESIGN-HOME-V2 section 2). Templates use {n}, {m}, {i}, {f}, {grade} and {note}. */
export const CHECKUP = {
  eyebrow: "Your check-up",
  diagnosingTitle: "Checking your Mac.",
  progressAreas: "Reading {m} areas. {n} of {m} done.",
  foundSoFar: "found so far",
  toFix: "{n} to fix",
  privacy: "Nothing leaves your Mac. I read settings, never your files.",
  /** The 17 areas as nouns, the mock's words; labels, so exempt from the syllable counter. */
  areas: {
    diskEncryption: "Disk lock",
    firewall: "Firewall",
    platformIntegrity: "App and system protection",
    malwareProtection: "Malware protection",
    updates: "Software updates",
    screenLock: "Screen lock",
    accounts: "User accounts",
    passwordPolicy: "Password settings",
    listeners: "Open network ports",
    remoteAccess: "Remote access",
    fileSharing: "File sharing",
    persistence: "Background programs",
    loginItems: "Login items",
    backup: "Backups",
    browsers: "Browser add-ons",
    ssh: "Login keys",
    dotfiles: "Files with saved passwords",
  } satisfies Readonly<Record<SectionKey, string>>,
  doneWord: "done",
  leftWithYou: "left with you",
  stillOpen: "still open",
  checkAgain: "Check again",
  walkMeta: "{i} of {n} · {note}",
  acceptTitle: "Leave it alone?",
  /** The since line in the eyebrow: the lead, then the parts that are not zero, joined with a comma. */
  since: { lead: "Since last time:", fixed: "{n} fixed", fixedOne: "1 fixed", appeared: "{n} new", appearedOne: "1 new" },
  /** The folded bar at 900 (the chat stage draws it). */
  bar: { title: "{n} things to fix · {grade}", titleOne: "1 thing to fix · {grade}", titleNone: "Nothing to fix · {grade}", titleAside: "{n} wait on you · {grade}", titleAsideOne: "1 waits on you · {grade}", ticked: "{n} ticked", urgent: "{n} urgent", show: "Show the list" },
} as const;

/** The recipe card in the chat (DESIGN-ITERATION-5 section 8): the batch card with a tick per row; BATCH's button and link are reused. */
export const RECIPE = {
  title: "I can fix these now.",
  /** Over the rows that follow one card at a time because they need a choice or a passphrase. */
  then: "Then I'll ask you about:",
  /** Developer mode: the summary over the read-only recipe document. */
  json: "What will run, as JSON",
} as const;

export const STATUS = {
  preparing: "Getting ready",
  working: "Working",
  checking: "Checking it worked",
} as const;

export const FIX = {
  canFix: "I can fix that for you.",
  later: "Do this later",
  passphrase: "Add a password",
  showWhere: "Show me where",
  next: "Next",
  tryAgain: "Try again",
  checkAgain: "Check again",
  /** The link under a watched pane on the walk card and the log card; the chip and the closing keep "Check again". */
  seeIfItWorked: "See if it worked",
  couldNotCheck: "I made the change but could not check it. I'll check next time you open me.",
} as const;

export const SHOW = {
  lead: "macOS has to do this one, so I'll open the right page and wait.",
  button: "Show me where",
  opened: "I've opened the right page.",
  notice: "I'll notice when it changes.",
  cancel: "Cancel",
  cancelled: "Stopped watching.",
  later: "I'll do it later",
  staleTitle: "It doesn't look changed yet.",
  staleBody: "The page is still open in System Settings.",
  restart: "Your Mac may restart. I'll carry on when you open me again.",
  carryOn: "I'll carry on when you open me again.",
  expiredNotice: "I'll ask about this again another day.",
} as const;

export const QUESTION = {
  ask: "Do you have a disk for backups?",
  yes: "Yes, show me where",
  no: "No, I'll get one later",
  flash: "A small external disk is enough. Plug it in and I'll help next time.",
} as const;

export const LATER_FLASH = "OK, I'll remind you another day.";

export const PERMISSION = {
  title: "Can I check your web browser too?",
  body: "macOS needs you to flip one switch so I can read which browser add-ons you have. I read nothing else.",
  button: "Open Full Disk Access",
  /** The panel's line under the rows (DESIGN-SIMPLE section 2); title, body and notNow go with the step screens. */
  line: "I couldn't check your web browser. macOS needs one switch flipped.",
  notNow: "Not now",
  opened: "I've opened the right page.",
  where: "Use + to add Talos Labs from Applications, then switch it on.",
  granted: "Done. I'll check your browser now.",
  nearly: "Switched it on?",
  reopenBody: "Quit and reopen Talos Labs to apply access.",
  reopen: "Quit and reopen",
} as const;

/** The Connect screen (DESIGN-AI section 4). */
export const CONNECT = {
  title: "Which AI do you use?",
  body: "Your AI gets a short summary of each Mac check. You choose if it can read mail text for an email review.",
  /** The status line while the offered providers are not known yet. */
  loading: "One moment.",
  rows: { local_admin: "Local Admin", chatgpt: "ChatGPT", claude_plan: "Claude", apple: "On this Mac", local_server: "Your own model" },
  plans: { local_admin: "Local model on this Mac, no account", chatgpt: "Plus or Pro", claude_plan: "Pro or Max", apple: "Apple Intelligence, no account", local_server: "Ollama, LM Studio and more, no account" },
  notAvailable: "Not available yet",
  /** Said once, under the rows: the app hands its explanations to the model the person picks and checks only their shape. */
  disclaimer: "No key to paste: it runs on the AI you pick, and I don't check what it writes.",
  primary: { local_admin: "Connect Local Admin", chatgpt: "Connect ChatGPT", claude_plan: "Connect Claude", apple: "Use this Mac", local_server: "Connect your model" },
  notNow: "Not now",
  cancel: "Cancel",
  tryAgain: "Try again",
  chooseAnother: "Choose another",
  done: { local_admin: "Done. Local Admin is connected.", chatgpt: "Done. ChatGPT is connected.", claude_plan: "Done. Claude is connected.", apple: "Done. I'll explain things on this Mac.", local_server: "Done. Your own model is connected." },
  /** The form under the rows for the person's own OpenAI-compatible server on this Mac or the local network. */
  localServer: {
    address: "Server address",
    addressHint: "For example http://127.0.0.1:11434 for Ollama on this Mac.",
    found: "Found on this Mac:",
    key: "Key, only if your server asks for one",
    model: "Model",
    chooseModel: "Pick the model I should use, then connect.",
    checking: "Checking your server. A model can take a minute to load.",
    /** Shown in place of the disclaimer while this row is picked: a key may be pasted here. */
    note: "It runs on the model you pick, and I don't check what it writes.",
    privacy: "I only send to this Mac or your local network. If your server passes requests on to an online service, your Mac check summaries go there too.",
    errors: {
      invalid_address: "Enter an address such as http://127.0.0.1:11434.",
      not_local: "Use an address on this Mac or your local network.",
      not_reachable: "Nothing answered at that address. Check that the server is running.",
      not_compatible: "That address doesn't offer an OpenAI-compatible API.",
      no_models: "The server has no local model to use. Load one, then try again.",
      unauthorized: "The server refused the key.",
      model_missing: "That model isn't on the server. Pick another.",
      invalid_key: "Paste the key as one piece, with no spaces.",
      key_not_saved: "I couldn't save the key in your Keychain.",
      failed: "I couldn't save this connection. Try again.",
    },
  },
  /** The locked rows' plan slot while unlicensed (DESIGN-TIERS 1.7): the plan stays named, so nobody buys a licence for an account that cannot connect. */
  fullVersion: { chatgpt: "Plus or Pro, in the full version", claude_plan: "Pro or Max, in the full version" },
  /** The note under the locked rows; it names only the providers this build offers. */
  freeNote: { both: "ChatGPT and Claude are in the full version.", chatgpt: "ChatGPT is in the full version.", claude_plan: "Claude is in the full version." },
  /** Under the note and in Settings > Licence: {names} is "ChatGPT or Claude", "ChatGPT" or "Claude". */
  billed: "{names} use is billed to your own plan.",
} as const;

export const CONNECTING = {
  opened: { chatgpt: "I've opened ChatGPT in your browser.", claude_plan: "I've opened Claude in your browser." },
  body: "Sign in there and say yes when it asks. Then come back here.",
  status: "I'll notice when you're done.",
  fetchTitle: "Getting Claude ready.",
  fetchBody: "I'm fetching Claude's own helper from Anthropic. This happens once.",
  fetchStatus: "About a minute.",
  fetchFailedTitle: "I couldn't fetch Claude's helper.",
  fetchFailedBody: "Check your internet connection and try again.",
} as const;

export const CONNECT_FAILED = {
  closed: { title: "You stopped before signing in.", body: "Nothing was connected." },
  plan_not_eligible: {
    title: "That account's plan doesn't include this.",
    body: { chatgpt: "ChatGPT Plus or Pro is needed.", claude_plan: "Claude Pro or Max is needed." },
  },
  provider_unavailable: {
    title: { chatgpt: "ChatGPT didn't answer.", claude_plan: "Claude didn't answer." },
    body: "Nothing was connected. Try again in a little while.",
  },
  timeout: { title: "I stopped waiting.", body: "Nothing was connected." },
} as const;

/** The "Explain this" disclosure in every AI state. */
export const EXPLAIN = {
  open: "Explain this",
  stop: "Stop",
  checking: "Checking your AI.",
  notConnected: "Connect ChatGPT or Claude and I'll explain each of these. Nothing to install.",
  notConnectedApple: "Connect ChatGPT, Claude or Apple Intelligence and I'll explain each of these. Nothing to install.",
  connect: "Connect my AI",
  notNow: "Not now",
  waiting: "I'll notice when you're done.",
  signedOut: { chatgpt: "ChatGPT signed me out.", claude_plan: "Claude signed me out." },
  signInAgain: "Sign in again",
  limit: { chatgpt: "Your ChatGPT allowance is used up for now.", claude_plan: "Your Claude allowance is used up for now." },
  limitBack: "It comes back on its own.",
  limitBackAtPrefix: "It comes back at ",
  didNotAnswer: { chatgpt: "ChatGPT didn't answer.", claude_plan: "Claude didn't answer." },
  tryAgain: "Try again",
  /** The v0.2 Apple Intelligence lines, as on the expert card, when On this Mac cannot explain. */
  apple: AI_UNAVAILABLE_COPY,
  openAppleSettings: AI_OPEN_APPLE_SETTINGS,
  /** The chosen provider cannot be offered by this build and nothing else can be connected. */
  notOffered: { chatgpt: "ChatGPT isn't available in this version yet.", claude_plan: "Claude isn't available in this version yet." },
} as const;

/** The closing's strings: the next-time line, the nothing line, the unreadable lines, and the words the result rows and Settings share. */
export const END = {
  nextTime: "I'll check again next time you open me.",
  nothing: "Nothing needs fixing.",
  unreadableAll: "I couldn't check your Mac.",
  unreadableSome: "Nothing to fix in what I could check.",
  tryAgain: "I'll try again next time you open me.",
  didNotChange: "Did not change",
  /** The accepted rules, DESIGN-ACCEPT.md section 3, item 3. */
  chosen: "Things you chose to leave",
  checkAgain: "Check again",
  details: "Details",
  /** The panel foot's and the result card's link to the Overview route. */
  fullCheckUp: "Full check-up",
  unreadable: "Couldn't check",
} as const;

export const DONE_PREFIX = "Done. ";

/** The failure table for a batch (dialog-level) and a single fix. */
export interface FailureCopy {
  readonly title: string;
  readonly body: string | null;
  readonly primary: "try_again" | "show_where" | "next" | "check_again";
  readonly later: boolean;
}

/** The three strings that change while the watch is on (DESIGN-WATCH.md section 6). */
export const WATCH_ON = {
  nextTime: "I'll keep checking from the menu bar.",
  tryAgain: "I'll check again within the hour.",
  couldNotCheck: "I made the change but could not check it. I'll check again within the hour.",
} as const;

/** The "something seems fishy" flow. "{time}" is substituted at render with formatTime. */
export const FISHY = {
  gate: {
    title: "Did you just change this?",
    body: {
      guard: "A built-in safety guard was switched off at {time}.",
      remote: "Remote access to your Mac was turned on at {time}.",
      admin: "A new admin account was added at {time}.",
      backup: "Your backups were switched off at {time}.",
      exposure: "A sharing setting was switched on at {time}.",
    } satisfies Readonly<Record<GatedKind, string>>,
    primary: "No, I didn't",
    link: "Yes, that was me",
  },
  noticed: {
    headline: {
      persistence: "A new program started running on its own",
      listener: "A new program is waiting for calls from the network",
      guard: "A built-in safety guard was switched off",
      remote: "Remote access to your Mac was turned on",
      admin: "A new admin account was added",
      dns: "The way your Mac finds websites changed",
      backup: "Your backups were switched off",
      app: "A new app needs a signature review",
      shell: "A hidden file that runs at start-up changed",
      exposure: "Your Mac is sharing more than before",
    } satisfies Readonly<Record<FishyKind, string>>,
    body: "I noticed this at {time}. It was not there at the last check. I have not deleted anything.",
    appNote: "An app you built yourself can trigger this too. Check Details.",
    /** The shell kind's Details line under the file path. */
    changedAt: "changed at {time}",
    source: "SANS calls this identification, the step after preparation.",
    primary: "See what to do",
    link: "This is fine, I know it",
    details: "Details",
    ransom: "I saw a message asking for money",
  },
  disconnect: {
    title: "First, cut it off from the internet",
    effect: "This does not remove the item or clear its alert.",
    source: "CISA's ransomware checklist, step 1. NIST SP 800-61 (2012 edition), section 3.3.1.",
    link: "Not now",
    keepOn: "Keep the Mac running to preserve evidence. Switch it off if you cannot disconnect it and files are being encrypted.",
    keepOnSource: "CISA's ransomware checklist, step 2.",
  },
  stop: {
    title: "Stop the program",
    body: "I'll stop it from running. I won't delete anything, so an expert can still look at it.",
    bodyNoEntry: "Quit the program named in Details. I can't stop it for you, because it has no start-up entry I can switch off.",
    source: "CISA's ransomware checklist, step 11. NIST SP 800-61 (2012 edition), section 3.3.2.",
    primary: "Stop it",
    link: "Not now",
  },
  eradicate: {
    title: "Keep it from starting again",
    body: 'Under "Allow in the Background", switch off the item you do not recognise. I\'ll show you which one.',
    moveBody: "I'll stop it and move its start-up file aside. Nothing is deleted, and you can put it back in Settings.",
    move: "Move it aside",
    source: "NIST SP 800-61 (2025), RS.MI-02. Apple's Personal Safety checklist, step 6.",
    primary: "Show me where",
    link: "I'll do it later",
  },
  experts: {
    title: "What experts do next",
    primary: "Done",
    more: "More experts suggest",
    rows: {
      passwords: {
        text: "Change your passwords from another device, like your phone. Start with your Apple Account and your email.",
        details: "CISA's ransomware checklist, step 17, and Apple's Apple Account guidance. Doing it from another device is our advice, not a quote.",
      },
      devices: {
        text: "In System Settings, click your name, then Sign-In & Security, and remove any device you don't know.",
        details: "Apple, Keep your Apple Account secure.",
      },
      twoFactor: {
        text: "Turn on two-factor sign-in for your Apple Account if it is off.",
        details: "Apple, If you think your Apple Account has been compromised.",
      },
      restore: {
        text: "Restore files only from a backup made before today, and check it first.",
        details: "NIST SP 800-61 (2025), RC.RP-03, and CISA's ransomware checklist, step 19.",
      },
      doNotPay: {
        text: "If a message asks for money, do not pay.",
        details: "CISA and the NCSC both say paying gives no guarantee.",
      },
      reinstall: {
        text: "If you are sure it was bad software, experts wipe the Mac and reinstall macOS. That is a job for Apple Support or a repair shop.",
        details: "CISA's recovery guide, step 5, calls a wipe the only sure way; SANS says the same.",
      },
      report: {
        text: "Tell someone: the police, your country's cyber security centre, or your IT person if you have one.",
        details: "CISA's ransomware checklist, step 7.",
      },
      update: {
        text: "Install the update if one is waiting.",
        details: "NIST SP 800-61 (2012 edition), section 3.3.4, and CISA's ransomware checklist, step 17.",
      },
      lockdown: {
        text: "Lockdown Mode, for the very few people who may be singled out.",
        details: "Apple says it is for the very few.",
      },
      limitAirdrop: {
        text: "Set AirDrop to Contacts Only, so strangers nearby cannot send you files.",
        details: "Apple macOS 26 Benchmark, section 2.3.1.1.",
      },
      stopSharing: {
        text: "Turn Internet Sharing off unless you meant to hand out your connection.",
        details: "Apple macOS 26 Benchmark, section 2.3.3.7.",
      },
      getHelp: {
        text: "Get help from someone you trust before you change the file yourself.",
        details: "CISA, Recovering from a Trojan Horse or Virus, step 1.",
      },
    },
  },
  recover: {
    title: "Once the cause is dealt with, turn Wi-Fi back on",
    condition: "Deal with the cause before you go back online. These steps alone do not prove that it is gone.",
    body: "I'll keep watching more closely for a day.",
    source: "NIST SP 800-61 (2025), RC.RP-04. SANS says the same.",
    link: "Not now",
  },
  evidence: "I have not deleted anything. The file is still there for an expert to look at.",
  lessons: "Last time you went through the steps for a program that started on its own. Here is what changed since.",
  notifyTail: "Open me to see what experts suggest.",
  /** The app kind's signature in words, under Details (WatchDetailsItem.signature). */
  signature: {
    apple: "from Apple",
    app_store: "from the App Store",
    developer_id: "signed by its maker",
    adhoc: "signed by no one macOS knows",
    unsigned: "not signed",
    invalid: "its signature is broken",
  } satisfies Readonly<Record<SignatureWord, string>>,
} as const;

/** The 320 px watch window (DESIGN-WATCH.md section 5). "{n}" is the count. */
export const WATCH = {
  calm: "Nothing changed",
  look: "Something to look at",
  lookOne: "One thing to look at",
  lookMany: "{n} things to look at",
  act: "Act now",
  checkedJustNow: "Checked just now",
  checkedMinutes: "Checked {n} minutes ago",
  checkedHours: "Checked {n} hours ago",
  checking: "Checking now",
  couldNotCheckOne: "I couldn't check 1 area",
  couldNotCheck: "I couldn't check {n} areas",
  moreOne: "and 1 more thing",
  more: "and {n} more things",
  seeWhatToDo: "See what to do",
  showMe: "Show me",
  openApp: "Open Talos Labs",
  checkNow: "Check now",
  firstRun: "I'll check your settings on a timer and tell you when something changed.",
  sourceAct: "Experts would cut it off first. CISA's ransomware checklist, step 1.",
  /** One line of why under the top item's headline, by kind. */
  why: {
    persistence: "Bad software often starts this way.",
    listener: "A program that waits for calls can let someone in.",
    guard: "This guard keeps bad software from running.",
    remote: "Someone could use your Mac from afar.",
    admin: "An admin account can change anything on this Mac.",
    dns: "Your Mac could be sent to the wrong websites.",
    backup: "Without backups, lost files stay lost.",
    app: "Check new apps with a source you trust before you open them.",
    shell: "Bad software hides there so it runs again and again.",
    exposure: "Each thing shared is one more way in.",
  } satisfies Readonly<Record<FishyKind, string>>,
} as const;

/** The Watch section in Settings, after Your AI (DESIGN-SIMPLE sections 5 and 9). The login item follows the watch switch, so there is no login row. */
export const WATCH_SETTINGS = {
  title: "Watch",
  enabled: "Keep an eye on my Mac from the menu bar",
  sentence: "It starts when you log in. With this off, I only check when you open me.",
  howOften: "How often",
  every15: "Every 15 minutes",
  every60: "Every hour",
  every240: "Every 4 hours",
  notify: "Tell me when something needs a look",
  notifyDescription: "One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI.",
} as const;

/** The "What I watch" screen (docs/design/DESIGN-THREATS-V2.md section 4a). "{interval}" is substituted at render. */
export const COVERAGE = {
  title: "What I watch",
  back: "Back",
  intro: "I look at these every {interval}, from the menu bar. I compare each one with how it was last time.",
  interval: { 15: "15 minutes", 60: "hour", 240: "4 hours" },
  introOff: "The watch is off. I look at these when you open me.",
  introUnlicensed: "I look at these each time you open me.",
  turnOn: "Turn the watch on",
  groups: { firewalls: "Firewalls", settings: "Secure settings", access: "Who can get in", malware: "Malware protection", updates: "Updates, backups and health" },
  fewTimesADay: "a few times a day",
  reason: {
    needs_full_disk_access: "needs Full Disk Access",
    needs_automation_permission: "needs permission to control System Events",
    needs_admin: "needs an administrator account",
    permission_denied: "permission was denied",
    tool_missing: "a system tool is missing",
    timeout: "took too long",
    parse_error: "I couldn't read the answer",
    not_supported_on_os: "not on this version of macOS",
    collector_error: "something went wrong",
    rule_error: "something went wrong",
    indeterminate: "I couldn't tell",
    unsigned_build: "needs a signed build",
    spotlight_off: "Spotlight is off",
  },
  cannot: "What I can't see",
  gaps: {
    sockets: ["Which programs are talking to the internet.", "Needs a signed build."],
    browsers: ["Browser add-ons and home pages.", "Needs Full Disk Access."],
    btm: ["All the programs macOS lets run in the background.", "Needs an administrator tool I don't use."],
    realtime: ["Files being changed as it happens, and network traffic.", "Not possible for an app like me."],
    privacy: ["Which apps may use your camera, microphone or screen.", "macOS keeps that list private."],
  },
  experts: "Experts call these",
} as const;

/** watchOn swaps the "next time you open me" sentence for the watch's own. */
export function failureCopy(error: FixError | "still_failing" | "unreadable" | "settings_unavailable", batch: boolean, hasPane: boolean, watchOn = false): FailureCopy {
  const nothing = "Nothing was changed.";
  const instead = hasPane ? "I'll show you where to do it instead." : "I've left it alone.";
  switch (error) {
    case "settings_unavailable":
      return { title: "I couldn't open System Settings.", body: "Open System Settings yourself and follow the steps shown here.", primary: "try_again", later: true };
    case "cancelled":
      return { title: "The fix was stopped.", body: "Nothing more was run.", primary: "try_again", later: true };
    case "timeout":
      return { title: "Your Mac did not answer.", body: batch ? nothing : "Nothing more was run.", primary: "try_again", later: true };
    // Old journal lines only; no V1 fix asks for a password.
    case "wrong_password":
    case "command_failed":
      if (batch) return { title: "That did not work.", body: nothing, primary: "try_again", later: true };
      return { title: "That did not work.", body: instead, primary: hasPane ? "show_where" : "next", later: hasPane };
    case "invalid_choice":
    case "invalid_input":
    case "not_in_catalog":
      if (batch) return { title: "Let me look again.", body: null, primary: "try_again", later: true };
      return { title: "I can't do this one from here.", body: hasPane ? "I'll show you where instead." : "I've left it alone.", primary: hasPane ? "show_where" : "next", later: true };
    case "plan_expired":
    case "precondition_changed":
    case "busy":
      return { title: "Let me look again.", body: null, primary: "try_again", later: true };
    case "still_failing":
      return { title: "It ran, but the setting has not changed yet.", body: "macOS sometimes needs a moment.", primary: "check_again", later: true };
    case "unreadable":
      return { title: "I made the change but could not check it.", body: watchOn ? WATCH_ON.tryAgain : "I'll check next time you open me.", primary: "next", later: false };
  }
}

/** "Leave it alone, I know the risk" (DESIGN-ACCEPT.md section 4). The word "accept" never reaches the screen. */
export const ACCEPT = {
  primary: "No, keep asking",
  link: "Leave it alone, I know the risk",
  /** The Finding detail offer and strip; the expert shell may use a real button. "{date}" is rendered through formatDate. */
  offer: "Don't want to do this? I'll stop proposing it. It still counts against the score.",
  strip: "You chose to leave this on {date}. It still counts against the score.",
  undo: "Ask me again",
  pill: "Left alone",
  chosenOne: "1 thing you chose to leave still counts.",
  chosenMany: "{n} things you chose to leave still count.",
  settingsSentence: "Open one to see it again or to ask me about it later.",
} as const;

/** The score card's fine-print line for `n` accepted rules that still fail. */
export function chosenLine(n: number): string {
  return n === 1 ? ACCEPT.chosenOne : ACCEPT.chosenMany.replace("{n}", String(n));
}

/** The activity rows' strings (docs/design/DESIGN-AGENT.md section 4). Every value is under the banned-word test. */
export const ACTIVITY = {
  rows: {
    preparing: "Getting ready",
    batchAdmin: "Fixing {n} things",
    batchAdminOne: "Fixing 1 thing",
    checking: "Checking it worked",
    watching: "Watching for the change",
    watchCheck: "Checking your Mac",
    /* AGENT part B region: the checklist row fragments (docs/design/DESIGN-AGENT.md 2c). */
    waitingForYou: "Waiting for you",
    anotherDay: "Another day",
    more: "and {n} more",
  },
  /** The participle of every catalogue guided.verb, pinned by a test. */
  verbs: {
    "Turn it off": "Turning it off",
    "Lock it sooner": "Locking it sooner",
    "Add a password": "Adding a password",
    "Make it private": "Making it private",
    "Show me where": "Showing you where",
    Details: "Showing the details",
    "Remove it": "Removing it",
  },
  /** The state words on a row, always lower-case. */
  words: {
    running: "{i} of {n}",
    working: "working",
    watching: "watching",
    done: "done",
    didNotChange: "did not change",
    stopped: "stopped",
    couldNotCheck: "couldn't check",
    notChangedYet: "not changed yet",
    noChange: "no change yet",
    same: "same",
    changed: "changed",
    stillOff: "still off",
    nowOn: "now on",
  },
  /* AGENT part B region (docs/design/DESIGN-AGENT.md section 4 "Copy"). Templates use {n}, {headline}, {time}, {date}, {done}, {of} and {p}. */
  investigate: {
    lead: "I'll re-read the areas this touches and tell you what changed.",
    wait: "Checking now, one moment.",
    calm: "Nothing changed in what I re-read.",
    lookOne: "Still one thing to look at.",
    look: "Still {n} things to look at.",
    act: "This needs doing now.",
  },
  plan: {
    lead: "I'll go one at a time.",
    progress: "{done} of {of} done",
  },
  closer: {
    headline: "Watch this closer for an hour",
    until: "I'll check every 15 minutes until {time}.",
    paused: "I'll start when the pause ends, then check every 15 minutes for an hour.",
    // The doc's "I already check every 15 minutes." scores 2.2 on the counter; this one names the interval and passes.
    already: "I check every 15 minutes as it is.",
  },
  remind: {
    tomorrow: "OK. I'll bring it up tomorrow: {headline}.",
    sunday: "OK. I'll bring it up on Sunday: {headline}.",
    due: "You asked me to bring this up today: {headline}.",
  },
  writeUp: {
    lead: "A plain summary you can send. No file names or settings paths.",
    copy: "Copy it",
    copied: "Copied",
    save: "Save as a file…",
    saved: "Saved.",
    failed: "I couldn't save it there. Copy it instead.",
    copyFailed: "I couldn't copy it. Select the text and copy it yourself.",
    title: "Talos Labs check-up, {date}",
    score: "Score {n} out of 100. {grade}.",
    fixed: "Fixed today:",
    todo: "Still to do:",
    later: "Left for later:",
    left: "Left alone by choice:",
    watch: "The menu bar watch:",
    quote: {
      chatgpt: "ChatGPT wrote this:",
      claude_plan: "Claude wrote this:",
      claude: "Claude wrote this:",
      apple: "Apple Intelligence on this Mac wrote this:",
      ollama: "A local model wrote this:",
    },
    /** The free version's count lines (DESIGN-TIERS 1.3): a fact about the list, no sales line. */
    locked: {
      todo: { one: "1 more thing to fix is not listed in the free version.", many: "{n} more things to fix are not listed in the free version." },
      aside: { one: "1 more set aside is not listed in the free version.", many: "{n} more set aside are not listed in the free version." },
    },
  },
  whatIf: {
    headline: "If you leave it: {headline}",
    cost: "Leaving it keeps {p} off your score.",
    critical: "This is the one that would hurt most.",
  },
  /** The honest limits of docs/design/DESIGN-AGENT.md section 3; every one an app line with at most one way out. */
  refuse: {
    cannot_from_here: "I can't stop it by name. I can switch off its start-up entry, if it has one.",
    watch_off: "The menu bar watch is off, so I can't look closer from here.",
    full_version: "Looking closer from the menu bar is in the full version.",
    full_version_recheck: "Checking again is in the full version. I check everything each time you open me.",
    full_version_closer: "Watching from the menu bar is in the full version.",
    cap_reached: "No more close looks today. I'll check the usual way until tomorrow.",
    limit_reached: "Your AI has hit its limit for now. I'll keep checking the usual way.",
    no_notify: "I'll say it next time you open me. I don't send reminders.",
    busy: "I'm in the middle of something. One moment.",
    no_item: "I can't look closer at that one. I'll keep checking the usual way.",
    watch_off_closer: "The menu bar watch is off. Turn it on in Settings to watch closer.",
    /** The watch port threw rather than answered: not a wait, the exchange ends and the chips stay. */
    could_not_start: "I couldn't start that. Try again in a moment.",
  },
  /** The one way out a refusal may carry (section 3). */
  links: { settings: "Talos Labs settings" },
  /** The recipe card's foot (DESIGN-ITERATION-5 section 8): only when a choice, a passphrase or a pane follows one card at a time. */
  recipe: { rest: "The rest come one at a time." },
  /** The agent chips, at most 25 characters; "Do it for me" and "Check again" stay CHAT.chips' alone. */
  chips: {
    lookInto: "Look into this",
    watchCloser: "Watch closer",
    remindTomorrow: "Ask again tomorrow",
    remindSunday: "Remind me on Sunday",
    writeUp: "Write this up",
    whatIf: "What if I leave it?",
  },
} as const;

/**
 * The chat surface (docs/design/DESIGN-CHAT.md, docs/design/DESIGN-CHAT-UI.md). Plain templates: "{n}", "{i}" and "{headline}"
 * are substituted at render. `word` and `activity` point at ACTIVITY so the state words have one source.
 */
export const CHAT = {
  placeholder: "Ask me, or tell me what to do.",
  message: "Message",
  send: "Send",
  stop: "Stop",
  writing: "Writing",
  doneWriting: "Done writing",
  stopped: "Stopped.",
  leftMidTurn: "Stopped when you left.",
  sendAgain: "Send again",
  tryAgain: "Try again",
  stillWaiting: { chatgpt: "Still waiting for ChatGPT.", claude_plan: "Still waiting for Claude.", apple: "Still working on this Mac.", local_server: "Still waiting for your model." },
  guard: "I can't read file paths or instructions. Say it in words.",
  /** A typed turn or "Why?" while an explanation is being written: the turn waits, no way out but Stop. */
  busyExplain: "One moment. I'm still writing something else.",
  /** A typed "remind me on Sunday" that names nothing, with no single open card to take it. */
  remindWhich: "Which one? Say its name and when, and I'll bring it back.",
  /** A typed "later" with no card on screen to put off. */
  laterNoCard: "Nothing is open to put off.",
  couldNotUse: "I couldn't use that answer. Try asking another way.",
  tooLong: "Too much for this Mac in one go. Ask a shorter question.",
  outside: "That's outside what the check-up covers.",
  left: "{n} left",
  newMessages: "New messages",
  calls: "Calls this check-up: {n}",
  activity: { watching: ACTIVITY.rows.watching, watchCheck: ACTIVITY.rows.watchCheck },
  word: ACTIVITY.words,
  ok: "OK.",
  /** After the licence field verified a key on the result card. */
  thanks: "Thank you.",
  exchangeYou: "You asked",
  exchangeApp: "Talos Labs",
  conversation: "Conversation",
  actHeadline: "Act now: {headline}",
  noticedNoTime: "It was not there at the last check. I have not deleted anything.",
  moreLocked: "{n} more things to fix in the full version.",
  moreLockedOne: "1 more thing to fix in the full version.",
  /** "Show me the list" with no drawn row and hidden items to fix (DESIGN-TIERS 1.3). */
  listLocked: "All {n} things to fix are in the full version.",
  listLockedOne: "The one thing to fix is in the full version.",
  /** "What is urgent?" with no urgent step, both tiers. */
  urgentNone: "Nothing is urgent right now.",
  lockHeadline: "{n} more things I could fix.",
  lockHeadlineOne: "1 more thing I could fix.",
  /** The shared folder a fix card names (fragment). */
  /** The chips, at most 25 characters each. */
  chips: {
    /** DESIGN-ITERATION-5 section 2: one chip in place of "Do them all" and "Fix what you can"; it draws the recipe card and walks on. */
    doItForMe: "Do it for me",
    whatIsUrgent: "What is urgent?",
    whatFirst: "Where do I start?",
    whatsNext: "What's next?",
    showList: "Show me the list",
    checkAgain: "Check again",
    leaveAlone: "Leave it alone",
    why: "Why?",
    /* CHAT LINES region (DESIGN-HOME-V2 section 3): the three fixed-answer chips and the week's; DAILY.week is this by value (DAILY is declared later). */
    whatRead: "What will you read?",
    leavesMac: "Does this leave my Mac?",
    whatReading: "What are you reading?",
    yourWeek: "Your week",
  },
  /* CHAT LINES region (DESIGN-HOME-V2 section 3): one app turn per panel state, never the list again. */
  lines: {
    ready: ["Hello. Tap Check my Mac and I'll look at your settings.", "You can ask me things here at any time."],
    diagnosing: ["I'm reading your Mac now. It takes about a minute.", "Ask me things while I work."],
    /** The diagnosing turn once the result lands under it, so no present-tense line sits above a finished result. */
    diagnosed: "I've checked your Mac.",
    /** The check ended with settings that need a closer look or could not be read. */
    diagnosedIncomplete: "I checked what I could.",
    result: "I found {n} things. One is urgent: {headline}.",
    resultOne: "I found 1 thing. It is urgent: {headline}.",
    resultCalm: "I found {n} things.",
    resultCalmOne: "I found 1 thing.",
    resultNone: "Nothing to fix right now.",
    resultIncomplete: "Some checks need a closer look.",
    /** Nothing left to fix while items are set aside (the owner's report of 2026-10-20): the band's title, by reference. */
    resultAside: RESULT.titleAside,
    resultAsideOne: RESULT.titleAsideOne,
    /** "{button}" is the panel's primary for the same rows. */
    tick: "Choose Guide me to review the next steps.",
    working: "On it. I'll say when each one is done.",
    done: "{n} fixed. The rest need a tap from you, one at a time, in your check-up.",
    /** The typed "do it for me" and "fix everything": every row ticked, nothing runs; the second form when every row was ticked already. */
    ticked: "All ticked. Tap {button} when you're ready.",
    tickedAlready: "They are all ticked. Tap {button}.",
    /** An in-app fix asked for without a licence (DESIGN-TIERS 1.3). */
    doItFree: "I fix things for you in the full version.",
    /** A key turned a stored ChatGPT or Claude back on: said before the first remote call (DESIGN-TIERS 1.10). */
    nowRemote: "Answers now come from {name}. What you ask leaves this Mac.",
    /** "What's next?" while the walk's card is already in the panel: no second card. */
    nextInPanel: "The next one is waiting in your check-up.",
  },
  /** "Show me the list" with no settled step. */
  listEmpty: "Nothing to fix right now. Ask me again after the next check.",
  /** A chat card for a row the panel already lists: a link, never a second primary. */
  showInList: "Show me in the list",
  /** The look card's lead on a notification tap. */
  lookLead: "Something to look at. I saw this at {time}. I have not deleted anything.",
  /** The look card's link; the fishy screen keeps FISHY.noticed.link until its own rename. */
  lookLink: "I know, leave it",
  /** A typed sentence before the result: no plan to answer from yet. */
  waitForResult: "I'll answer that once the check is done.",
  placeholderNoAi: "Ask what is urgent, or what I checked.",
  noAi: "I can answer that once your AI is connected.",
  /** Unlicensed with no usable AI (DESIGN-TIERS 1.3), first match wins: Apple Intelligence off on a Mac that can run it, a stored remote provider, the offered ones, none. */
  noAiAppleOff: "Turn on Apple Intelligence and I can answer that.",
  noAiStored: "I answer with {name} again once you have a licence.",
  noAiFull: "I can answer that with {names} in the full version.",
  noAiNone: "I can't answer that on this Mac.",
  connectLine: "Connect your AI to ask me things from here.",
  connectLink: "Connect my AI",
  /** "What are you reading?" while the check runs; {area} is CHECKUP.areas' noun. */
  readingNow: "Right now: {area}. {n} of {m} areas done.",
  readingNowNone: "{n} of {m} areas done.",
  leavesMac: "No. Nothing leaves your Mac.",
  /** The pane head, drawn in capitals by the stylesheet. */
  askTalos: "Ask Talos",
  /** The day divider before the opening; another day reads its weekday. */
  today: "Today",
  // The "Why?" chip's turn and the watch window's draft are both askWhyQuestion(headline) from @talos/core; no template here.
  urgentLead: "This one is urgent:",
  firstLead: "Start here.",
  nextLead: "Next up.",
  /** "What's next?" while the last open step is still being rechecked. */
  stillChecking: "Still checking the last one.",
  acceptBody: "I can stop asking. Your Mac stays at risk until it's done.",
  accepted: "OK, I'll leave it alone. You can change that in Settings.",
  staleDone: "That one is done.",
  staleWaiting: "That one is waiting.",
  detailsRow: "Details: {headline}",
  rescanHeadline: "Shall I check again?",
  changeAiHeadline: "Change which AI I use",
  changeAiPrimary: "Change",
  watchHeadline: "Your Mac, from the menu bar",
  watchBody: "I check your Mac on a timer. Ask me to look now.",
  list: "The plan",
  checkFailed: "I couldn't check just now.",
  /** The check-up as one line in the chat column (DESIGN-SIMPLE section 1): the areas as the pacer reveals them, then the last phase. */
  progress: "Checking your Mac. {n} of {m} areas.",
  progressPreparing: "Nearly done.",
  progressPrompting: "macOS is asking whether Talos Labs may read your login items.",
} as const;

/* JOURNAL region: the "What did you check?" message (docs/design/DESIGN-JOURNAL.md section 5). Templates use {when}, {n}, {of}, {list}, {d}, {c}, {w}, {k}, {time} and the unit words {times}, {days}, {changes}. */
export const JOURNAL = {
  chip: "What did you check?",
  lead: "Here is what I checked.",
  empty: "I haven't kept a log yet. Run a check-up and I'll have one.",
  checkup: "Last full check: {when}. I read {n} of {of} areas.",
  checkupNone: "I haven't run a full check yet.",
  unreadable: "I couldn't read: {list}.",
  /** {c} is the watch's own count of real changes today, the one the menu bar window and the daily line read. */
  watch: "The menu bar watch ran {n} {times} in {d} {days} and saw {c} real {changes} today.",
  /** No count published for today: the run count alone, never a guessed change count. */
  watchNoCount: "The menu bar watch ran {n} {times} in {d} {days}.",
  watchOff: "The menu bar watch is off, so nothing was checked in between.",
  watchOffRan: "The menu bar watch is off now. It ran {n} {times} in {d} {days} and saw {c} real {changes} today.",
  watchOffRanNoCount: "The menu bar watch is off now. It ran {n} {times} in {d} {days}.",
  /** How the answer is made, since the owner asked "is this already generated?". */
  source: "I wrote this from the log on your Mac. Your AI was not asked for it.",
  fixes: "Fixed in Talos in the last 30 days: {n}.",
  fixesNone: "Nothing was fixed in Talos in the last 30 days.",
  fixesNotHeld: "Fix attempts that did not hold: {n}.",
  calls: "Your AI was asked {n} {times}: {w} by the watch, {c} in the chat, {k} about the check-up.",
  callsNone: "Your AI was not asked.",
  gapsLead: "What I can't see:",
  exportHint: "You can save the whole log from Settings.",
  openSettings: "Open Settings",
  todayAt: "today at {time}",
  /** Singular and plural, picked by the count at render. */
  units: { time: ["time", "times"], day: ["day", "days"], change: ["change", "changes"] },
  /** The area names: the overview's labels, with two banned words reworded and the browsers named as the gap sentence names them. */
  areas: { ...SECTION_LABELS, passwordPolicy: "Password settings", ssh: "Login keys", browsers: "Browser add-ons" } as Readonly<Record<SectionKey, string>>,
} as const;

/* DAILY region: the daily reading's strings (docs/design/DESIGN-DAILY.md section 6). Templates use {n}, {m}, {score}, {grade}, {headline} and {values}. */
export const DAILY = {
  label: "Today:",
  word: {
    calm: "Calm.",
    look: "Worth a look.",
    act: "Act now.",
    fog: "Couldn't check.",
    checked: "Checked.",
  },
  /** The day rows' words: word.* without the full stop; "·" for a day the watch did not run. */
  rowWord: {
    calm: "Calm",
    look: "Worth a look",
    act: "Act now",
    checked: "·",
  },
  clause: {
    calm: "No change today.",
    streak: "Day {n} of nothing changed.",
    actHandled: "An act now, handled.",
    changedOne: "The watch saw 1 change today.",
    changed: "The watch saw {n} changes today.",
    checked: "The watch didn't run.",
    /** Unlicensed: the watch is in the full version (DESIGN-TIERS 1.8). */
    checkedFree: "I read it when you opened me.",
    first: "First check-up.",
    lookOne: "The watch flagged one thing.",
    look: "The watch flagged {n} things.",
    lookNone: "The watch saw a change.",
    fog: "Nothing I could read today.",
  },
  held: "{n} of {m} checks held.",
  stillOpen: "Still open: {headline}.",
  /** The open line when every item still to fix is in the full version: the band's count. */
  stillOpenCount: "{n} things still open.",
  stillOpenCountOne: "1 thing still open.",
  putOff: "Put off: {headline}.",
  allHeld: "All checks held.",
  showMe: "Show me",
  noCheckup: "No check-up today.",
  score: "{score}, {grade}.",
  up: "Up {n} since last time.",
  down: "Down {n} since last time.",
  couldNotCheck: "I couldn't check {n} areas.",
  fixedOne: "1 thing got fixed",
  fixed: "{n} things got fixed",
  changeOne: "1 change",
  changes: "{n} changes",
  week: "Your week",
  thisWeek: "This week",
  thisMonth: "This month",
  back: "Back",
  trendLabel: "Scores over the last {n} days: {values}.",
  trendNull: "no check-up",
  grade: GRADE_LABELS,
  actHeadline: FISHY.noticed.headline,
} as const satisfies DailyStrings;

/** DailyCopy (what core's readingFor reads) plus the strings only the desktop draws: the label, the open line, the links and the chart labels. */
export interface DailyStrings extends DailyCopy {
  readonly label: string;
  readonly stillOpen: string;
  readonly stillOpenCount: string;
  readonly stillOpenCountOne: string;
  readonly allHeld: string;
  readonly showMe: string;
  readonly week: string;
  readonly thisWeek: string;
  readonly thisMonth: string;
  readonly back: string;
}
