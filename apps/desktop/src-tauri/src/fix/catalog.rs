//! The command table. Every literal is checked against a pattern by a test; the webview picks a row, never a string.

use serde::Serialize;

use crate::state::SectionKey;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Privilege {
    User,
    Admin,
}

/// Binaries the fix engine may run. Separate from exec::Bin so collectors cannot name them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FixBin {
    Socketfilterfw,
    Defaults,
    Sysadminctl,
    Sharing,
    Launchctl,
    Kickstart,
    Chmod,
    SshKeygen,
    /// The watch's two `-setairportpower` lines only.
    Networksetup,
    /// 024: `-n` with a plist and the quarantine folder, or the move back.
    Mv,
    /// 025: the one System Events statement, on stdin, at user level only.
    Osascript,
    /// 017: `-n /Local/Default -setaccountpolicies /dev/stdin`, admin only.
    Pwpolicy,
}

impl FixBin {
    pub const ALL: [FixBin; 12] = [
        FixBin::Socketfilterfw,
        FixBin::Defaults,
        FixBin::Sysadminctl,
        FixBin::Sharing,
        FixBin::Launchctl,
        FixBin::Kickstart,
        FixBin::Chmod,
        FixBin::SshKeygen,
        FixBin::Networksetup,
        FixBin::Mv,
        FixBin::Osascript,
        FixBin::Pwpolicy,
    ];

    /// What the admin engine may launch: every fix binary but osascript.
    pub fn admin_allowed(self) -> bool {
        !matches!(self, FixBin::Osascript)
    }

    pub fn path(self) -> &'static str {
        match self {
            FixBin::Socketfilterfw => "/usr/libexec/ApplicationFirewall/socketfilterfw",
            FixBin::Defaults => "/usr/bin/defaults",
            FixBin::Sysadminctl => "/usr/sbin/sysadminctl",
            FixBin::Sharing => "/usr/sbin/sharing",
            FixBin::Launchctl => "/bin/launchctl",
            FixBin::Kickstart => {
                "/System/Library/CoreServices/RemoteManagement/ARDAgent.app/Contents/Resources/kickstart"
            }
            FixBin::Chmod => "/bin/chmod",
            FixBin::SshKeygen => "/usr/bin/ssh-keygen",
            FixBin::Networksetup => "/usr/sbin/networksetup",
            FixBin::Mv => "/bin/mv",
            FixBin::Osascript => "/usr/bin/osascript",
            FixBin::Pwpolicy => "/usr/bin/pwpolicy",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arg {
    Lit(&'static str),
    /// 022: the share name bound from Rust's own `sharing -l -f json` listing.
    ShareName,
    /// 029, 030: a key path from Rust's own `ssh::scan_keys` listing.
    KeyPath,
    /// 030: `$HOME/.ssh`, computed.
    SshDir,
    /// 029: zero or two tokens from the bound key's format.
    KeyFormatFlags,
    /// watch.wifi_*: the Wi-Fi device from Rust's own `networksetup -listallhardwareports`.
    WifiDevice,
    /// watch.stop_user_agent: `gui/<uid>` from `getuid()`.
    GuiDomain,
    /// 032: `gui/<uid>/<label>` from `getuid()` and a fixed label.
    GuiService(&'static str),
    /// watch.stop_* and 024: a plist from Rust's own fresh persistence listing.
    PlistPath,
    /// 024: `<app data>/quarantine/<timestamp>-<origin>`, made 0700 by Rust right before the run.
    QuarantineDir,
    /// 024 put back: a file from Rust's own listing of the quarantine folder.
    QuarantinedPlist,
    /// 024 put back: the folder that file came from, from `LaunchFolder`.
    LaunchFolder,
}

impl Arg {
    /// The placeholder shown in plan lines and the JSON dump.
    pub fn placeholder(self) -> String {
        match self {
            Arg::Lit(text) => text.to_owned(),
            Arg::ShareName => "<share>".to_owned(),
            Arg::KeyPath => "<key>".to_owned(),
            Arg::SshDir => "<~/.ssh>".to_owned(),
            Arg::KeyFormatFlags => "<format>".to_owned(),
            Arg::WifiDevice => "<device>".to_owned(),
            Arg::GuiDomain => "gui/<uid>".to_owned(),
            Arg::GuiService(label) => format!("gui/<uid>/{label}"),
            Arg::PlistPath => "<plist>".to_owned(),
            Arg::QuarantineDir => "<quarantine>".to_owned(),
            Arg::QuarantinedPlist => "<moved plist>".to_owned(),
            Arg::LaunchFolder => "<folder>".to_owned(),
        }
    }
}

/// What a step writes to its program's stdin, never to argv.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stdin {
    /// 025: `tell application "System Events" to delete login item "<name>"`, from `login_item`.
    DeleteLoginItem,
    /// 017: the policy document the plan holds, written on the admin launch's socket.
    AccountPolicy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Step {
    pub bin: FixBin,
    pub args: &'static [Arg],
    pub privilege: Privilege,
    /// An exit status that still counts as success (launchctl bootout exits 3 when the service is not loaded).
    pub tolerate_exit: Option<i32>,
    /// Run once per bound path (chmod 600 per key) rather than once.
    pub per_key: bool,
    /// 025: a script on stdin; 017: the plan's policy document; every other step's stdin is null.
    pub stdin: Option<Stdin>,
}

const fn admin(bin: FixBin, args: &'static [Arg]) -> Step {
    Step {
        bin,
        args,
        privilege: Privilege::Admin,
        tolerate_exit: None,
        per_key: false,
        stdin: None,
    }
}

const fn user(bin: FixBin, args: &'static [Arg]) -> Step {
    Step {
        bin,
        args,
        privilege: Privilege::User,
        tolerate_exit: None,
        per_key: false,
        stdin: None,
    }
}

/// What the webview must pick before a plan can be built.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    None,
    Share,
    SshKey,
    AllSshKeys,
    /// A launchd plist from the fresh persistence listing (watch.stop_*).
    Plist,
    /// No webview choice: Rust binds the Wi-Fi device itself (watch.wifi_*).
    WifiDevice,
    /// 024: a plist from the fresh listing of plists whose program is missing; its folder picks the variant.
    #[serde(rename = "plist")]
    OrphanPlist,
    /// 025: a login item name from the fresh System Events listing.
    LoginItem,
    /// 024 put back: a plist path as it was before the move, matched against the quarantine listing.
    Quarantined,
    /// 017: no webview choice. Rust reads the rules and binds the bytes itself.
    AccountPolicy,
    /// 017 undo: no webview choice. Rust reads the rules and takes its own entry out.
    AccountPolicyRevert,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Secret {
    None,
    NewPassphrase,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reversible {
    InApp(&'static str),
    InSettings(&'static str),
    No,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Precondition {
    RemoteManagementOff,
    /// 017: the rules read again at apply equal the ones the plan was built from.
    PolicyUnchanged,
}

/// A read-only command run at preview time. Never admin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Read {
    pub bin: FixBin,
    pub args: &'static [Arg],
}

#[derive(Debug, Clone, Copy)]
pub struct FixSpec {
    pub rule: &'static str,
    pub steps: &'static [Step],
    pub choice: Choice,
    pub secret: Secret,
    pub precondition: Option<Precondition>,
    pub reversible: Reversible,
    pub recheck: &'static [SectionKey],
    /// 013: a read-only user-level command run at preview; its digits become `FixPlan.previous`.
    pub previous: Option<Read>,
    /// Documentation and test oracle, e.g. "firewall.enabled == true".
    pub expect: &'static str,
    /// 024: the rows the bound plist's folder picks between; a row has steps or variants, never both.
    pub variants: &'static [FixSpec],
}

impl FixSpec {
    /// True when macOS will ask; a row with variants says so when any variant would.
    pub fn needs_password(&self) -> bool {
        self.steps.iter().any(|s| s.privilege == Privilege::Admin)
            || self.variants.iter().any(FixSpec::needs_password)
    }

    pub fn needs_passphrase(&self) -> bool {
        self.secret == Secret::NewPassphrase
    }

    pub fn reversible_text(&self) -> Option<&'static str> {
        match self.reversible {
            Reversible::InApp(text) | Reversible::InSettings(text) => Some(text),
            Reversible::No => None,
        }
    }
}

const SU: &str = "/Library/Preferences/com.apple.SoftwareUpdate";
const FIREWALL: &[SectionKey] = &[SectionKey::Firewall];
const UPDATES: &[SectionKey] = &[SectionKey::Updates];
const ACCOUNTS: &[SectionKey] = &[SectionKey::Accounts];
const REMOTE: &[SectionKey] = &[SectionKey::RemoteAccess, SectionKey::Listeners];
const REMOTE_ONLY: &[SectionKey] = &[SectionKey::RemoteAccess];
const NAT: &str = "/Library/Preferences/SystemConfiguration/com.apple.nat";
const SHARINGD: &str = "com.apple.sharingd";
const SSH: &[SectionKey] = &[SectionKey::Ssh];
const PASSWORD: &[SectionKey] = &[SectionKey::PasswordPolicy];

/// 017: the document goes on the tool's stdin from the plan; no file is written.
const SET_ACCOUNT_POLICIES: &[Step] = &[Step {
    stdin: Some(Stdin::AccountPolicy),
    ..admin(
        FixBin::Pwpolicy,
        &[
            Arg::Lit("-n"),
            Arg::Lit("/Local/Default"),
            Arg::Lit("-setaccountpolicies"),
            Arg::Lit("/dev/stdin"),
        ],
    )
}];

const fn plain(
    rule: &'static str,
    steps: &'static [Step],
    reversible: Reversible,
    recheck: &'static [SectionKey],
    expect: &'static str,
) -> FixSpec {
    FixSpec {
        rule,
        steps,
        choice: Choice::None,
        secret: Secret::None,
        precondition: None,
        reversible,
        recheck,
        previous: None,
        expect,
        variants: &[],
    }
}

pub static FIX_CATALOG: &[FixSpec] = &[
    plain(
        "TL-MAC-002",
        &[admin(
            FixBin::Socketfilterfw,
            &[Arg::Lit("--setglobalstate"), Arg::Lit("on")],
        )],
        Reversible::InApp("/usr/libexec/ApplicationFirewall/socketfilterfw --setglobalstate off"),
        FIREWALL,
        "firewall.enabled == true",
    ),
    plain(
        "TL-MAC-003",
        &[admin(
            FixBin::Socketfilterfw,
            &[Arg::Lit("--setstealthmode"), Arg::Lit("on")],
        )],
        Reversible::InApp("/usr/libexec/ApplicationFirewall/socketfilterfw --setstealthmode off"),
        FIREWALL,
        "firewall.stealthMode == true",
    ),
    plain(
        "TL-MAC-007",
        &[
            admin(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(SU),
                    Arg::Lit("AutomaticCheckEnabled"),
                    Arg::Lit("-bool"),
                    Arg::Lit("true"),
                ],
            ),
            admin(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(SU),
                    Arg::Lit("AutomaticDownload"),
                    Arg::Lit("-bool"),
                    Arg::Lit("true"),
                ],
            ),
        ],
        Reversible::InSettings("System Settings > General > Software Update > Automatic Updates"),
        UPDATES,
        "updates.automaticCheck == true && updates.automaticDownload == true",
    ),
    plain(
        "TL-MAC-008",
        &[admin(
            FixBin::Defaults,
            &[
                Arg::Lit("write"),
                Arg::Lit(SU),
                Arg::Lit("AutomaticallyInstallMacOSUpdates"),
                Arg::Lit("-bool"),
                Arg::Lit("true"),
            ],
        )],
        Reversible::InSettings("System Settings > General > Software Update > Automatic Updates"),
        UPDATES,
        "updates.automaticallyInstallMacOSUpdates == true",
    ),
    plain(
        "TL-MAC-009",
        &[
            admin(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(SU),
                    Arg::Lit("ConfigDataInstall"),
                    Arg::Lit("-bool"),
                    Arg::Lit("true"),
                ],
            ),
            admin(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(SU),
                    Arg::Lit("CriticalUpdateInstall"),
                    Arg::Lit("-bool"),
                    Arg::Lit("true"),
                ],
            ),
        ],
        Reversible::InSettings("System Settings > General > Software Update > Automatic Updates"),
        UPDATES,
        "updates.configDataInstall == true && updates.criticalUpdateInstall == true",
    ),
    plain(
        "TL-MAC-011",
        &[admin(
            FixBin::Defaults,
            &[
                Arg::Lit("write"),
                Arg::Lit("/Library/Preferences/com.apple.commerce"),
                Arg::Lit("AutoUpdate"),
                Arg::Lit("-bool"),
                Arg::Lit("true"),
            ],
        )],
        Reversible::InSettings("App Store > Settings > Automatic Updates"),
        UPDATES,
        "updates.appStoreAutoUpdate == true",
    ),
    FixSpec {
        rule: "TL-MAC-013",
        steps: &[user(
            FixBin::Defaults,
            &[
                Arg::Lit("-currentHost"),
                Arg::Lit("write"),
                Arg::Lit("com.apple.screensaver"),
                Arg::Lit("idleTime"),
                Arg::Lit("-int"),
                Arg::Lit("1200"),
            ],
        )],
        choice: Choice::None,
        secret: Secret::None,
        precondition: None,
        reversible: Reversible::InApp(
            "/usr/bin/defaults -currentHost write com.apple.screensaver idleTime -int <previous>",
        ),
        recheck: &[SectionKey::ScreenLock],
        previous: Some(Read {
            bin: FixBin::Defaults,
            args: &[
                Arg::Lit("-currentHost"),
                Arg::Lit("read"),
                Arg::Lit("com.apple.screensaver"),
                Arg::Lit("idleTime"),
            ],
        }),
        expect: "screenLock.idleTimeSeconds <= 1200",
        variants: &[],
    },
    plain(
        "TL-MAC-015",
        &[admin(
            FixBin::Sysadminctl,
            &[Arg::Lit("-guestAccount"), Arg::Lit("off")],
        )],
        Reversible::InApp("/usr/sbin/sysadminctl -guestAccount on"),
        ACCOUNTS,
        "accounts.guestEnabled == false",
    ),
    plain(
        "TL-MAC-016",
        &[admin(
            FixBin::Sysadminctl,
            &[Arg::Lit("-autologin"), Arg::Lit("off")],
        )],
        Reversible::InSettings("System Settings > Users & Groups > Automatic login"),
        ACCOUNTS,
        "accounts.autoLoginUser == null",
    ),
    // Expert only: never a guided step, never in a batch. The undo row is in REVERT_CATALOG.
    FixSpec {
        choice: Choice::AccountPolicy,
        precondition: Some(Precondition::PolicyUnchanged),
        ..plain(
            "TL-MAC-017",
            SET_ACCOUNT_POLICIES,
            Reversible::InApp("Undo it on this check's page."),
            PASSWORD,
            "passwordPolicy.minLength >= 15 && passwordPolicy.setByApp == true",
        )
    },
    plain(
        "TL-MAC-019",
        &[
            admin(
                FixBin::Launchctl,
                &[Arg::Lit("disable"), Arg::Lit("system/com.openssh.sshd")],
            ),
            Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::Lit("system/com.openssh.sshd")],
                )
            },
        ],
        Reversible::InSettings("System Settings > General > Sharing > Remote Login"),
        REMOTE,
        "remoteAccess.ssh.serviceLoaded == false",
    ),
    FixSpec {
        precondition: Some(Precondition::RemoteManagementOff),
        ..plain(
            "TL-MAC-020",
            &[
                admin(
                    FixBin::Launchctl,
                    &[
                        Arg::Lit("disable"),
                        Arg::Lit("system/com.apple.screensharing"),
                    ],
                ),
                Step {
                    tolerate_exit: Some(3),
                    ..admin(
                        FixBin::Launchctl,
                        &[
                            Arg::Lit("bootout"),
                            Arg::Lit("system/com.apple.screensharing"),
                        ],
                    )
                },
            ],
            Reversible::InSettings("System Settings > General > Sharing > Screen Sharing"),
            REMOTE,
            "remoteAccess.screenSharing.serviceLoaded == false",
        )
    },
    plain(
        "TL-MAC-021",
        &[admin(
            FixBin::Kickstart,
            &[
                Arg::Lit("-deactivate"),
                Arg::Lit("-configure"),
                Arg::Lit("-access"),
                Arg::Lit("-off"),
            ],
        )],
        Reversible::InSettings("System Settings > General > Sharing > Remote Management"),
        REMOTE,
        "remoteAccess.remoteManagement.serviceLoaded == false",
    ),
    plain(
        "TL-MAC-032",
        &[
            user(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(SHARINGD),
                    Arg::Lit("DiscoverableMode"),
                    Arg::Lit("-string"),
                    Arg::Lit("Off"),
                ],
            ),
            user(
                FixBin::Launchctl,
                &[
                    Arg::Lit("kickstart"),
                    Arg::Lit("-k"),
                    Arg::GuiService(SHARINGD),
                ],
            ),
        ],
        Reversible::InSettings("System Settings > General > AirDrop & Handoff"),
        REMOTE_ONLY,
        "remoteAccess.airdrop == off",
    ),
    plain(
        "TL-MAC-033",
        &[
            admin(
                FixBin::Launchctl,
                &[Arg::Lit("disable"), Arg::Lit("system/com.apple.AEServer")],
            ),
            Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::Lit("system/com.apple.AEServer")],
                )
            },
        ],
        Reversible::InSettings(
            "System Settings > General > Sharing > Remote Application Scripting",
        ),
        REMOTE,
        "remoteAccess.remoteAppleEvents.serviceLoaded == false",
    ),
    // The NAT write keeps a share from coming back at boot; the bootout stops one that is running now.
    // macOS bootstraps com.apple.NetworkSharing at every boot whether or not a share is on, so the
    // recheck reads `state = running`, not the bootstrap. Verified on 27.0.1: `print` exits 113 when
    // the service is not bootstrapped. Not verified: that the bootout stops a running share, and its
    // exit code when it does (3 is tolerated as for 033).
    plain(
        "TL-MAC-034",
        &[
            admin(
                FixBin::Defaults,
                &[
                    Arg::Lit("write"),
                    Arg::Lit(NAT),
                    Arg::Lit("NAT"),
                    Arg::Lit("-dict-add"),
                    Arg::Lit("Enabled"),
                    Arg::Lit("-int"),
                    Arg::Lit("0"),
                ],
            ),
            Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[
                        Arg::Lit("bootout"),
                        Arg::Lit("system/com.apple.NetworkSharing"),
                    ],
                )
            },
        ],
        Reversible::InSettings("System Settings > General > Sharing > Internet Sharing"),
        REMOTE_ONLY,
        "remoteAccess.internetSharing == false && remoteAccess.internetSharingService.serviceLoaded == false",
    ),
    FixSpec {
        choice: Choice::Share,
        ..plain(
            "TL-MAC-022",
            &[admin(
                FixBin::Sharing,
                &[
                    Arg::Lit("-e"),
                    Arg::ShareName,
                    Arg::Lit("-g"),
                    Arg::Lit("000"),
                ],
            )],
            Reversible::InSettings("System Settings > General > Sharing > File Sharing"),
            &[SectionKey::FileSharing, SectionKey::Listeners],
            "fileSharing.shares[path].guestAccess == false",
        )
    },
    // One card per orphan plist; the bound plist's folder picks the variant.
    FixSpec {
        choice: Choice::OrphanPlist,
        variants: &ORPHAN_VARIANTS,
        ..plain(
            "TL-MAC-024",
            &[],
            Reversible::InApp(PUT_BACK),
            PERSISTENCE,
            ORPHAN_EXPECT,
        )
    },
    // One login item per card, at user level, through the Automation permission the read already needs.
    FixSpec {
        choice: Choice::LoginItem,
        ..plain(
            "TL-MAC-025",
            &[Step {
                stdin: Some(Stdin::DeleteLoginItem),
                ..user(FixBin::Osascript, &[])
            }],
            Reversible::InSettings(
                "System Settings > General > Login Items & Extensions > Open at Login",
            ),
            &[SectionKey::LoginItems],
            "loginItems.names no longer holds the bound name",
        )
    },
    FixSpec {
        choice: Choice::SshKey,
        secret: Secret::NewPassphrase,
        ..plain(
            "TL-MAC-029",
            &[user(
                FixBin::SshKeygen,
                &[
                    Arg::Lit("-p"),
                    Arg::KeyFormatFlags,
                    Arg::Lit("-f"),
                    Arg::KeyPath,
                ],
            )],
            Reversible::No,
            SSH,
            "ssh.keys[path].encrypted == true",
        )
    },
    FixSpec {
        choice: Choice::AllSshKeys,
        ..plain(
            "TL-MAC-030",
            &[
                user(FixBin::Chmod, &[Arg::Lit("700"), Arg::SshDir]),
                Step {
                    per_key: true,
                    ..user(FixBin::Chmod, &[Arg::Lit("600"), Arg::KeyPath])
                },
            ],
            Reversible::InApp("/bin/chmod <previous mode> <path>, recorded in the plan"),
            SSH,
            "ssh.dirMode == 700 && every ssh.keys[].mode == 600",
        )
    },
];

pub fn spec_for(rule: &str) -> Option<&'static FixSpec> {
    FIX_CATALOG.iter().find(|spec| spec.rule == rule)
}

/// The 017 undo, reached only by `FixChoice::Revert`.
pub static REVERT_CATALOG: &[FixSpec] = &[FixSpec {
    choice: Choice::AccountPolicyRevert,
    precondition: Some(Precondition::PolicyUnchanged),
    ..plain(
        "TL-MAC-017",
        SET_ACCOUNT_POLICIES,
        Reversible::InApp("Set the minimum again on this check's page."),
        PASSWORD,
        "passwordPolicy.setByApp == false",
    )
}];

/// The undo row of a rule, when it has one.
pub fn revert_spec_for(rule: &str) -> Option<&'static FixSpec> {
    REVERT_CATALOG.iter().find(|spec| spec.rule == rule)
}

const PERSISTENCE: &[SectionKey] = &[SectionKey::Persistence];
const ORPHAN_EXPECT: &str =
    "the plist sits in the quarantine folder and persistence lists no orphan at its path";
const PUT_BACK: &str =
    "/bin/mv -n <moved plist> <folder>, from Settings > Developer mode > Put it back";
/// Every 024 move takes exactly these: never `rm`, never the Bin, never a path the listing did not give.
const MOVE_ASIDE: &[Arg] = &[Arg::Lit("-n"), Arg::PlistPath, Arg::QuarantineDir];
/// Every put-back move takes exactly these.
const MOVE_BACK: &[Arg] = &[Arg::Lit("-n"), Arg::QuarantinedPlist, Arg::LaunchFolder];

const ORPHAN_USER_AGENT: FixSpec = FixSpec {
    choice: Choice::OrphanPlist,
    ..plain(
        "TL-MAC-024",
        &[
            Step {
                tolerate_exit: Some(3),
                ..user(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::GuiDomain, Arg::PlistPath],
                )
            },
            user(FixBin::Mv, MOVE_ASIDE),
        ],
        Reversible::InApp(PUT_BACK),
        PERSISTENCE,
        ORPHAN_EXPECT,
    )
};

// Root may boot an agent out of the person's gui domain; the move needs root because the folder is root's.
const ORPHAN_SYSTEM_AGENT: FixSpec = FixSpec {
    choice: Choice::OrphanPlist,
    ..plain(
        "TL-MAC-024",
        &[
            Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::GuiDomain, Arg::PlistPath],
                )
            },
            admin(FixBin::Mv, MOVE_ASIDE),
        ],
        Reversible::InApp(PUT_BACK),
        PERSISTENCE,
        ORPHAN_EXPECT,
    )
};

const ORPHAN_SYSTEM_DAEMON: FixSpec = FixSpec {
    choice: Choice::OrphanPlist,
    ..plain(
        "TL-MAC-024",
        &[
            Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::Lit("system"), Arg::PlistPath],
                )
            },
            admin(FixBin::Mv, MOVE_ASIDE),
        ],
        Reversible::InApp(PUT_BACK),
        PERSISTENCE,
        ORPHAN_EXPECT,
    )
};

/// 024's rows in `LaunchFolder::ALL` order; a plan holds one of these, never the dispatcher row.
pub static ORPHAN_VARIANTS: [FixSpec; 3] =
    [ORPHAN_USER_AGENT, ORPHAN_SYSTEM_AGENT, ORPHAN_SYSTEM_DAEMON];

const fn put_back(steps: &'static [Step]) -> FixSpec {
    FixSpec {
        choice: Choice::Quarantined,
        ..plain(
            "TL-MAC-024",
            steps,
            Reversible::No,
            PERSISTENCE,
            "the plist is back in its folder",
        )
    }
}

/// 024's way back, one move per folder in `LaunchFolder::ALL` order, served only by `quarantine_restore_*`.
pub static RESTORE_CATALOG: [FixSpec; 3] = [
    put_back(&[user(FixBin::Mv, MOVE_BACK)]),
    put_back(&[admin(FixBin::Mv, MOVE_BACK)]),
    put_back(&[admin(FixBin::Mv, MOVE_BACK)]),
];

/// 024: the three folders an orphan plist can sit in, each with its own row and way back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LaunchFolder {
    /// `~/Library/LaunchAgents`: user level, and the plist must be the person's own.
    UserAgent,
    /// `/Library/LaunchAgents`: admin, booted out of the person's gui domain.
    SystemAgent,
    /// `/Library/LaunchDaemons`: admin, booted out of the system domain.
    SystemDaemon,
}

impl LaunchFolder {
    pub const ALL: [LaunchFolder; 3] = [
        LaunchFolder::UserAgent,
        LaunchFolder::SystemAgent,
        LaunchFolder::SystemDaemon,
    ];

    /// The word in a quarantine folder's name, spelt as `LaunchItemScope` spells it on the wire.
    pub fn word(self) -> &'static str {
        match self {
            LaunchFolder::UserAgent => "user_agent",
            LaunchFolder::SystemAgent => "system_agent",
            LaunchFolder::SystemDaemon => "system_daemon",
        }
    }

    pub fn parse(word: &str) -> Option<LaunchFolder> {
        LaunchFolder::ALL.into_iter().find(|f| f.word() == word)
    }

    /// The folder on this Mac; the person's own comes from the home directory.
    pub fn path(self) -> Option<std::path::PathBuf> {
        match self {
            LaunchFolder::UserAgent => dirs::home_dir().map(|h| h.join("Library/LaunchAgents")),
            LaunchFolder::SystemAgent => Some("/Library/LaunchAgents".into()),
            LaunchFolder::SystemDaemon => Some("/Library/LaunchDaemons".into()),
        }
    }

    /// The person's own folder: user level, and every file in it must be theirs.
    pub fn is_user(self) -> bool {
        self == LaunchFolder::UserAgent
    }

    /// The 024 row that moves a plist out of this folder.
    pub fn orphan_spec(self) -> &'static FixSpec {
        let [user, agent, daemon] = &ORPHAN_VARIANTS;
        match self {
            LaunchFolder::UserAgent => user,
            LaunchFolder::SystemAgent => agent,
            LaunchFolder::SystemDaemon => daemon,
        }
    }

    /// The put-back row that moves a plist into this folder again.
    pub fn restore_spec(self) -> &'static FixSpec {
        let [user, agent, daemon] = &RESTORE_CATALOG;
        match self {
            LaunchFolder::UserAgent => user,
            LaunchFolder::SystemAgent => agent,
            LaunchFolder::SystemDaemon => daemon,
        }
    }
}

/// The watch's six rows (docs/DESIGN-WATCH.md section 4), keyed by action-scoped ids that do
/// not read as rules. Each is one fixed line, never batched; admin ones go through the dialog.
pub static WATCH_CATALOG: &[FixSpec] = &[
    FixSpec {
        choice: Choice::WifiDevice,
        ..plain(
            "watch.wifi_off",
            &[admin(
                FixBin::Networksetup,
                &[
                    Arg::Lit("-setairportpower"),
                    Arg::WifiDevice,
                    Arg::Lit("off"),
                ],
            )],
            Reversible::InApp("/usr/sbin/networksetup -setairportpower <device> on"),
            &[SectionKey::Listeners],
            "wifi.power == off",
        )
    },
    FixSpec {
        choice: Choice::WifiDevice,
        ..plain(
            "watch.wifi_on",
            &[admin(
                FixBin::Networksetup,
                &[
                    Arg::Lit("-setairportpower"),
                    Arg::WifiDevice,
                    Arg::Lit("on"),
                ],
            )],
            Reversible::InApp("/usr/sbin/networksetup -setairportpower <device> off"),
            &[SectionKey::Listeners],
            "wifi.power == on",
        )
    },
    plain(
        "watch.block_incoming",
        &[admin(
            FixBin::Socketfilterfw,
            &[Arg::Lit("--setblockall"), Arg::Lit("on")],
        )],
        Reversible::InApp("/usr/libexec/ApplicationFirewall/socketfilterfw --setblockall off"),
        FIREWALL,
        "firewall.blockAllIncoming == true",
    ),
    plain(
        "watch.allow_incoming",
        &[admin(
            FixBin::Socketfilterfw,
            &[Arg::Lit("--setblockall"), Arg::Lit("off")],
        )],
        Reversible::InApp("/usr/libexec/ApplicationFirewall/socketfilterfw --setblockall on"),
        FIREWALL,
        "firewall.blockAllIncoming == false",
    ),
    FixSpec {
        choice: Choice::Plist,
        ..plain(
            "watch.stop_user_agent",
            &[Step {
                tolerate_exit: Some(3),
                ..user(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::GuiDomain, Arg::PlistPath],
                )
            }],
            Reversible::InApp("/bin/launchctl bootstrap gui/<uid> <plist>, or a restart"),
            PERSISTENCE,
            "the agent is unloaded; the plist stays in place",
        )
    },
    FixSpec {
        choice: Choice::Plist,
        ..plain(
            "watch.stop_daemon",
            &[Step {
                tolerate_exit: Some(3),
                ..admin(
                    FixBin::Launchctl,
                    &[Arg::Lit("bootout"), Arg::Lit("system"), Arg::PlistPath],
                )
            }],
            Reversible::InApp("/bin/launchctl bootstrap system <plist>, or a restart"),
            PERSISTENCE,
            "the daemon is unloaded; the plist stays in place",
        )
    },
];

pub fn watch_spec_for(id: &str) -> Option<&'static FixSpec> {
    WATCH_CATALOG.iter().find(|spec| spec.rule == id)
}

/// Which catalog rows may join a batch: a FIX_CATALOG rule with no choice to make, no secret,
/// no pty. 002, 003, 007, 008, 009, 011, 013, 015, 016, 019, 020, 021, 032, 033, 034, 030. A test
/// pins the set; no WATCH_CATALOG, RESTORE_CATALOG or REVERT_CATALOG row ever qualifies, nor 017,
/// 022, 024, 025 or 029.
pub fn batchable(spec: &FixSpec) -> bool {
    FIX_CATALOG.iter().any(|s| s.rule == spec.rule)
        && matches!(spec.choice, Choice::None | Choice::AllSshKeys)
        && spec.secret == Secret::None
}

/// The tokens `KeyFormatFlags` can expand to, keyed by format.
pub const KEY_FORMAT_FLAGS: [(&str, &[&str]); 3] = [
    ("openssh", &[]),
    ("pem", &["-m", "PEM"]),
    ("pkcs8", &["-m", "PKCS8"]),
];

/// The table as JSON: rule, lines with placeholders, privilege, choice, needsPassword, needsPassphrase, recheck.
pub fn dump_json() -> String {
    dump_specs(FIX_CATALOG)
}

/// The watch rows in the same JSON shape.
pub fn dump_watch_json() -> String {
    dump_specs(WATCH_CATALOG)
}

/// One step as a plan line with placeholders; a stdin step names its script after the program.
pub fn placeholder_line(step: &Step) -> String {
    let argv = std::iter::once(step.bin.path().to_owned())
        .chain(step.args.iter().map(|a| a.placeholder()))
        .collect::<Vec<_>>()
        .join(" ");
    match step.stdin {
        Some(Stdin::DeleteLoginItem) => {
            super::login_item::with_stdin(&argv, &super::login_item::placeholder_script())
        }
        // The argv names /dev/stdin; the document itself is shown from the plan.
        Some(Stdin::AccountPolicy) | None => argv,
    }
}

fn dump_lines(spec: &FixSpec) -> Vec<serde_json::Value> {
    spec.steps
        .iter()
        .map(|step| {
            serde_json::json!({ "text": placeholder_line(step), "privilege": step.privilege, "tolerateExit": step.tolerate_exit, "perKey": step.per_key })
        })
        .collect()
}

fn dump_specs(specs: &[FixSpec]) -> String {
    let entries: Vec<serde_json::Value> = specs
        .iter()
        .map(|spec| {
            let variants: Vec<serde_json::Value> = spec
                .variants
                .iter()
                .map(|v| serde_json::json!({ "lines": dump_lines(v), "needsPassword": v.needs_password() }))
                .collect();
            serde_json::json!({
                "rule": spec.rule,
                "lines": dump_lines(spec),
                "variants": variants,
                "choice": spec.choice,
                "needsPassword": spec.needs_password(),
                "needsPassphrase": spec.needs_passphrase(),
                "recheck": spec.recheck.iter().map(|k| k.as_str()).collect::<Vec<_>>(),
                "reversible": spec.reversible_text(),
                "expect": spec.expect,
                "batchable": batchable(spec),
            })
        })
        .collect();
    serde_json::to_string_pretty(&entries).unwrap_or_else(|_| "[]".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const LITERAL: &str = r"^[A-Za-z0-9._/:=+-]+$";

    /// Every row any table can hand to a plan: the catalogue, its variants, the watch rows and the way back.
    fn every_row() -> Vec<&'static FixSpec> {
        FIX_CATALOG
            .iter()
            .chain(ORPHAN_VARIANTS.iter())
            .chain(WATCH_CATALOG)
            .chain(RESTORE_CATALOG.iter())
            .chain(REVERT_CATALOG)
            .collect()
    }

    #[test]
    fn every_literal_matches_the_pattern_and_every_binary_exists() {
        let lit = regex::Regex::new(LITERAL).unwrap();
        for spec in every_row() {
            for step in spec.steps {
                for arg in step.args {
                    if let Arg::Lit(text) = arg {
                        assert!(lit.is_match(text), "{}: {text:?}", spec.rule);
                    }
                }
            }
            if let Some(read) = spec.previous {
                assert_eq!(read.bin, FixBin::Defaults);
                for arg in read.args {
                    let Arg::Lit(text) = arg else {
                        panic!("{}: previous reads take literals only", spec.rule)
                    };
                    assert!(lit.is_match(text), "{}: {text:?}", spec.rule);
                }
            }
        }
        for (_, tokens) in KEY_FORMAT_FLAGS {
            for token in tokens {
                assert!(lit.is_match(token), "{token:?}");
            }
        }
        for bin in FixBin::ALL {
            assert!(std::path::Path::new(bin.path()).exists(), "{}", bin.path());
        }
    }

    #[test]
    fn rules_are_unique_and_slots_match_choices() {
        let mut rules: Vec<_> = FIX_CATALOG.iter().map(|s| s.rule).collect();
        rules.sort_unstable();
        rules.dedup();
        assert_eq!(rules.len(), FIX_CATALOG.len());
        for spec in FIX_CATALOG {
            let args: Vec<Arg> = spec
                .steps
                .iter()
                .flat_map(|s| s.args.iter().copied())
                .collect();
            let has = |needle: Arg| args.contains(&needle);
            match spec.choice {
                Choice::None => {
                    assert!(!has(Arg::ShareName) && !has(Arg::KeyPath), "{}", spec.rule)
                }
                Choice::Share => assert!(has(Arg::ShareName), "{}", spec.rule),
                Choice::SshKey => assert!(
                    has(Arg::KeyPath) && has(Arg::KeyFormatFlags),
                    "{}",
                    spec.rule
                ),
                Choice::AllSshKeys => {
                    assert!(has(Arg::KeyPath) && has(Arg::SshDir), "{}", spec.rule)
                }
                Choice::OrphanPlist => {
                    assert!(
                        spec.steps.is_empty(),
                        "{}: the folder picks the steps",
                        spec.rule
                    );
                    assert_eq!(spec.variants.len(), 3, "{}", spec.rule);
                    for variant in spec.variants {
                        let args: Vec<Arg> = variant
                            .steps
                            .iter()
                            .flat_map(|s| s.args.iter().copied())
                            .collect();
                        assert!(
                            args.contains(&Arg::PlistPath) && args.contains(&Arg::QuarantineDir)
                        );
                        assert!(
                            variant.variants.is_empty() && variant.choice == Choice::OrphanPlist
                        );
                    }
                }
                Choice::LoginItem => {
                    assert_eq!(spec.steps.len(), 1, "{}", spec.rule);
                    assert_eq!(spec.steps[0].stdin, Some(Stdin::DeleteLoginItem));
                }
                Choice::AccountPolicy => {
                    assert_eq!(spec.steps, SET_ACCOUNT_POLICIES, "{}", spec.rule);
                    assert_eq!(spec.precondition, Some(Precondition::PolicyUnchanged));
                }
                Choice::AccountPolicyRevert => {
                    panic!("{}: the undo lives in REVERT_CATALOG", spec.rule)
                }
                Choice::Plist | Choice::WifiDevice => {
                    panic!("{}: the watch choices live in WATCH_CATALOG", spec.rule)
                }
                Choice::Quarantined => {
                    panic!("{}: the way back lives in RESTORE_CATALOG", spec.rule)
                }
            }
            assert!(
                spec.steps.is_empty() != spec.variants.is_empty(),
                "{}: steps or variants, never both and never neither",
                spec.rule
            );
            for step in spec.steps {
                assert!(
                    !step.per_key || step.args.contains(&Arg::KeyPath),
                    "{}: per_key needs KeyPath",
                    spec.rule
                );
            }
        }
        assert!(spec_for("TL-MAC-002").is_some());
        assert!(spec_for("TL-MAC-001").is_none());
    }

    #[test]
    fn gui_service_labels_are_fixed_and_the_only_one_is_sharingd() {
        let label = regex::Regex::new(r"^[A-Za-z0-9.]+$").unwrap();
        let mut labels = Vec::new();
        for spec in FIX_CATALOG.iter().chain(WATCH_CATALOG) {
            for step in spec.steps {
                for arg in step.args {
                    if let Arg::GuiService(text) = arg {
                        assert!(label.is_match(text), "{}: {text:?}", spec.rule);
                        assert_eq!(step.privilege, Privilege::User, "{}", spec.rule);
                        labels.push(*text);
                    }
                }
            }
        }
        assert_eq!(labels, ["com.apple.sharingd"]);
        assert_eq!(
            Arg::GuiService("com.apple.sharingd").placeholder(),
            "gui/<uid>/com.apple.sharingd"
        );
        let airdrop = spec_for("TL-MAC-032").unwrap();
        assert!(!airdrop.needs_password());
        assert_eq!(airdrop.steps.len(), 2);
        assert_eq!(airdrop.steps[0].args[4], Arg::Lit("Off"));
    }

    #[test]
    fn batchable_is_the_sixteen_rule_set() {
        let set: Vec<&str> = FIX_CATALOG
            .iter()
            .filter(|s| batchable(s))
            .map(|s| s.rule)
            .collect();
        assert_eq!(
            set,
            [
                "TL-MAC-002",
                "TL-MAC-003",
                "TL-MAC-007",
                "TL-MAC-008",
                "TL-MAC-009",
                "TL-MAC-011",
                "TL-MAC-013",
                "TL-MAC-015",
                "TL-MAC-016",
                "TL-MAC-019",
                "TL-MAC-020",
                "TL-MAC-021",
                "TL-MAC-032",
                "TL-MAC-033",
                "TL-MAC-034",
                "TL-MAC-030",
            ]
        );
        let events = spec_for("TL-MAC-033").unwrap();
        assert!(events.needs_password());
        assert_eq!(events.steps.len(), 2);
        assert_eq!(events.steps[1].tolerate_exit, Some(3));
        let sharing = spec_for("TL-MAC-034").unwrap();
        assert!(sharing.needs_password());
        assert_eq!(sharing.steps.len(), 2);
        assert_eq!(sharing.steps[1].tolerate_exit, Some(3));
        assert_eq!(
            crate::fix::run::prompt_for(sharing),
            "Talos Labs wants to turn Internet Sharing off."
        );
        assert!(!batchable(spec_for("TL-MAC-022").unwrap()));
        assert!(!batchable(spec_for("TL-MAC-029").unwrap()));
        assert!(!batchable(spec_for("TL-MAC-024").unwrap()));
        assert!(!batchable(spec_for("TL-MAC-025").unwrap()));
        assert!(!batchable(spec_for("TL-MAC-017").unwrap()));
        for spec in ORPHAN_VARIANTS
            .iter()
            .chain(RESTORE_CATALOG.iter())
            .chain(REVERT_CATALOG)
        {
            assert!(
                !batchable(spec),
                "a variant or a put-back row never batches"
            );
        }
        let dump: serde_json::Value = serde_json::from_str(&dump_json()).unwrap();
        assert_eq!(dump[0]["batchable"], true);
    }

    #[test]
    fn the_six_watch_rows_bind_their_slots_and_never_batch() {
        let ids: Vec<&str> = WATCH_CATALOG.iter().map(|s| s.rule).collect();
        assert_eq!(
            ids,
            [
                "watch.wifi_off",
                "watch.wifi_on",
                "watch.block_incoming",
                "watch.allow_incoming",
                "watch.stop_user_agent",
                "watch.stop_daemon",
            ]
        );
        for spec in WATCH_CATALOG {
            assert!(!batchable(spec), "{}", spec.rule);
            assert_eq!(spec.steps.len(), 1, "{}: one fixed line", spec.rule);
            assert!(spec.secret == Secret::None && spec.precondition.is_none());
            let args: Vec<Arg> = spec
                .steps
                .iter()
                .flat_map(|s| s.args.iter().copied())
                .collect();
            match spec.choice {
                Choice::WifiDevice => assert!(args.contains(&Arg::WifiDevice), "{}", spec.rule),
                Choice::Plist => assert!(args.contains(&Arg::PlistPath), "{}", spec.rule),
                Choice::None => {
                    assert!(!args.contains(&Arg::WifiDevice) && !args.contains(&Arg::PlistPath))
                }
                other => panic!("{}: {other:?}", spec.rule),
            }
            assert!(spec.reversible_text().is_some(), "{}", spec.rule);
        }
        let user = watch_spec_for("watch.stop_user_agent").unwrap();
        assert!(!user.needs_password());
        assert_eq!(user.steps[0].tolerate_exit, Some(3));
        assert!(user.steps[0].args.contains(&Arg::GuiDomain));
        let daemon = watch_spec_for("watch.stop_daemon").unwrap();
        assert!(daemon.needs_password());
        assert_eq!(daemon.steps[0].tolerate_exit, Some(3));
        assert!(watch_spec_for("watch.wifi_off").unwrap().needs_password());
        assert!(watch_spec_for("TL-MAC-002").is_none());
        assert!(
            spec_for("watch.wifi_off").is_none(),
            "the two tables do not mix"
        );
        let dump: serde_json::Value = serde_json::from_str(&dump_watch_json()).unwrap();
        assert_eq!(dump.as_array().unwrap().len(), 6);
        assert_eq!(
            dump[0]["lines"][0]["text"],
            "/usr/sbin/networksetup -setairportpower <device> off"
        );
        assert_eq!(
            dump[4]["lines"][0]["text"],
            "/bin/launchctl bootout gui/<uid> <plist>"
        );
        assert_eq!(dump[4]["batchable"], false);
        assert_eq!(FixBin::ALL.len(), 12);
    }

    #[test]
    fn every_mv_step_takes_exactly_the_plist_and_the_quarantine_dir_or_the_way_back() {
        let mut aside = 0;
        let mut back = 0;
        for spec in every_row() {
            for step in spec.steps.iter().filter(|s| s.bin == FixBin::Mv) {
                assert_eq!(spec.rule, "TL-MAC-024", "only 024 moves files");
                assert!(!step.per_key && step.stdin.is_none() && step.tolerate_exit.is_none());
                match spec.choice {
                    Choice::OrphanPlist => {
                        assert_eq!(
                            step.args,
                            [Arg::Lit("-n"), Arg::PlistPath, Arg::QuarantineDir]
                        );
                        aside += 1;
                    }
                    Choice::Quarantined => {
                        assert_eq!(
                            step.args,
                            [Arg::Lit("-n"), Arg::QuarantinedPlist, Arg::LaunchFolder]
                        );
                        back += 1;
                    }
                    other => panic!("{}: mv under {other:?}", spec.rule),
                }
            }
            let slots: Vec<Arg> = spec
                .steps
                .iter()
                .flat_map(|s| s.args.iter().copied())
                .collect();
            for slot in [Arg::QuarantineDir, Arg::QuarantinedPlist, Arg::LaunchFolder] {
                if slots.contains(&slot) {
                    assert!(
                        spec.steps
                            .iter()
                            .all(|s| !s.args.contains(&slot) || s.bin == FixBin::Mv),
                        "{}: {slot:?} only ever follows mv -n",
                        spec.rule
                    );
                }
            }
        }
        assert_eq!((aside, back), (3, 3));
        assert_eq!(FixBin::Mv.path(), "/bin/mv");
    }

    #[test]
    fn osascript_runs_only_the_025_statement_at_user_level_and_never_as_admin() {
        let mut found = Vec::new();
        for spec in every_row() {
            for step in spec.steps {
                if step.bin == FixBin::Osascript || step.stdin == Some(Stdin::DeleteLoginItem) {
                    assert_eq!(step.bin, FixBin::Osascript, "{}", spec.rule);
                    assert_eq!(step.stdin, Some(Stdin::DeleteLoginItem), "{}", spec.rule);
                    assert_eq!(step.privilege, Privilege::User, "{}", spec.rule);
                    assert!(
                        step.args.is_empty(),
                        "{}: never -e, never a file",
                        spec.rule
                    );
                    found.push(spec.rule);
                }
            }
        }
        assert_eq!(found, ["TL-MAC-025"]);
        assert!(!FixBin::Osascript.admin_allowed());
        assert!(
            FixBin::ALL
                .iter()
                .filter(|b| !b.admin_allowed())
                .eq([FixBin::Osascript].iter())
        );
        let login = spec_for("TL-MAC-025").unwrap();
        assert!(!login.needs_password());
        assert_eq!(login.choice, Choice::LoginItem);
        assert_eq!(login.recheck, [SectionKey::LoginItems]);
        assert_eq!(
            placeholder_line(&login.steps[0]),
            "/usr/bin/osascript, stdin: tell application \"System Events\" to delete login item \"<name>\""
        );
    }

    #[test]
    fn the_024_variants_follow_their_folder_and_the_admin_ones_say_so_in_the_dialog() {
        let row = spec_for("TL-MAC-024").unwrap();
        assert!(row.steps.is_empty());
        assert!(
            row.needs_password(),
            "the row may ask: two of its three folders are root's"
        );
        assert_eq!(row.recheck, [SectionKey::Persistence]);
        assert!(std::ptr::eq(row.variants, &ORPHAN_VARIANTS[..]));
        let [user, agent, daemon] = &ORPHAN_VARIANTS;
        assert!(std::ptr::eq(LaunchFolder::UserAgent.orphan_spec(), user));
        assert!(std::ptr::eq(LaunchFolder::SystemAgent.orphan_spec(), agent));
        assert!(std::ptr::eq(
            LaunchFolder::SystemDaemon.orphan_spec(),
            daemon
        ));
        assert!(!user.needs_password());
        assert!(agent.needs_password() && daemon.needs_password());
        for spec in [user, agent, daemon] {
            assert_eq!(spec.steps.len(), 2);
            assert_eq!(spec.steps[0].bin, FixBin::Launchctl);
            assert_eq!(spec.steps[0].args[0], Arg::Lit("bootout"));
            assert_eq!(spec.steps[0].tolerate_exit, Some(3));
            assert_eq!(spec.steps[0].privilege, spec.steps[1].privilege);
        }
        assert_eq!(user.steps[0].args[1], Arg::GuiDomain);
        assert_eq!(agent.steps[0].args[1], Arg::GuiDomain);
        assert_eq!(daemon.steps[0].args[1], Arg::Lit("system"));
        for spec in [agent, daemon] {
            assert_eq!(
                crate::fix::run::prompt_for(spec),
                "Talos Labs wants to move a start-up item aside."
            );
        }
        let [back_user, back_agent, back_daemon] = &RESTORE_CATALOG;
        assert!(!back_user.needs_password());
        assert!(back_agent.needs_password() && back_daemon.needs_password());
        for spec in RESTORE_CATALOG.iter() {
            assert_eq!(spec.choice, Choice::Quarantined);
            assert!(spec_for(spec.rule).is_some_and(|row| !std::ptr::eq(row, spec)));
            assert_eq!(
                crate::fix::run::prompt_for(spec),
                "Talos Labs wants to put a start-up item back."
            );
        }
        assert_eq!(
            LaunchFolder::ALL.map(LaunchFolder::word),
            ["user_agent", "system_agent", "system_daemon"]
        );
        for (folder, spec) in LaunchFolder::ALL.into_iter().zip(RESTORE_CATALOG.iter()) {
            assert_eq!(LaunchFolder::parse(folder.word()), Some(folder));
            assert!(std::ptr::eq(folder.restore_spec(), spec));
            assert_eq!(spec.needs_password(), !folder.is_user());
            assert_eq!(folder.orphan_spec().needs_password(), !folder.is_user());
        }
        assert_eq!(LaunchFolder::parse("daemons"), None);
        let dump: serde_json::Value = serde_json::from_str(&dump_json()).unwrap();
        let row = dump
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["rule"] == "TL-MAC-024")
            .unwrap();
        assert_eq!(row["choice"], "plist");
        assert_eq!(row["variants"].as_array().unwrap().len(), 3);
        assert_eq!(
            row["variants"][2]["lines"][1]["text"],
            "/bin/mv -n <plist> <quarantine>"
        );
    }

    #[test]
    fn only_the_017_rows_carry_the_policy_document() {
        let mut found = Vec::new();
        for spec in every_row() {
            for step in spec.steps {
                if step.stdin == Some(Stdin::AccountPolicy) || step.bin == FixBin::Pwpolicy {
                    assert_eq!(step.bin, FixBin::Pwpolicy, "{}", spec.rule);
                    assert_eq!(step.stdin, Some(Stdin::AccountPolicy), "{}", spec.rule);
                    assert_eq!(step.privilege, Privilege::Admin, "{}", spec.rule);
                    assert!(!step.per_key && step.tolerate_exit.is_none());
                    assert_eq!(
                        step.args,
                        [
                            Arg::Lit("-n"),
                            Arg::Lit("/Local/Default"),
                            Arg::Lit("-setaccountpolicies"),
                            Arg::Lit("/dev/stdin"),
                        ],
                        "{}: no bound argv slot",
                        spec.rule
                    );
                    assert_eq!(spec.steps.len(), 1, "{}", spec.rule);
                    found.push((spec.rule, spec.choice));
                }
            }
        }
        assert_eq!(
            found,
            [
                ("TL-MAC-017", Choice::AccountPolicy),
                ("TL-MAC-017", Choice::AccountPolicyRevert),
            ]
        );
        assert!(FixBin::Pwpolicy.admin_allowed());
        assert_eq!(FixBin::Pwpolicy.path(), "/usr/bin/pwpolicy");
        let row = spec_for("TL-MAC-017").unwrap();
        assert!(row.needs_password() && !row.needs_passphrase());
        assert_eq!(row.recheck, [SectionKey::PasswordPolicy]);
        assert_eq!(
            placeholder_line(&row.steps[0]),
            "/usr/bin/pwpolicy -n /Local/Default -setaccountpolicies /dev/stdin"
        );
        assert_eq!(
            crate::fix::run::prompt_for(row),
            "Talos Labs wants to require long passwords on this Mac."
        );
    }

    #[test]
    fn the_017_undo_is_found_only_by_revert_spec_for() {
        let undo = revert_spec_for("TL-MAC-017").unwrap();
        assert_eq!(undo.choice, Choice::AccountPolicyRevert);
        assert!(!std::ptr::eq(undo, spec_for("TL-MAC-017").unwrap()));
        assert!(
            FIX_CATALOG
                .iter()
                .all(|s| s.choice != Choice::AccountPolicyRevert)
        );
        assert!(WATCH_CATALOG.iter().all(|s| s.rule != "TL-MAC-017"));
        assert!(revert_spec_for("TL-MAC-002").is_none());
        assert_eq!(REVERT_CATALOG.len(), 1);
        assert_eq!(
            undo.reversible_text(),
            Some("Set the minimum again on this check's page.")
        );
        assert_eq!(
            crate::fix::run::prompt_for(undo),
            "Talos Labs wants to remove the password minimum it set."
        );
        let dump: serde_json::Value = serde_json::from_str(&dump_json()).unwrap();
        let row = dump
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["rule"] == "TL-MAC-017")
            .unwrap();
        assert_eq!(row["choice"], "account_policy");
        assert_eq!(row["batchable"], false);
        assert_eq!(row["recheck"], serde_json::json!(["passwordPolicy"]));
    }
}
