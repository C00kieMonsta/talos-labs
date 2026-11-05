//! The command table. Every literal is checked against a pattern by a test; the webview picks a row, never a string.
//! V1 runs no administrator command (docs/design/DESIGN-V1-NO-ADMIN.md): every row runs at user level.

use serde::Serialize;

use crate::state::SectionKey;

/// The privilege word a plan line carries on the wire; V1 has user level only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Privilege {
    User,
}

/// Binaries the fix engine may run. Separate from exec::Bin so collectors cannot name them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FixBin {
    Defaults,
    Launchctl,
    Chmod,
    SshKeygen,
    /// 025: the one System Events statement, on stdin, at user level only.
    Osascript,
    /// The watch's move aside and put back: `-n`, one plist and one folder.
    Mv,
}

impl FixBin {
    pub const ALL: [FixBin; 6] = [
        FixBin::Defaults,
        FixBin::Launchctl,
        FixBin::Chmod,
        FixBin::SshKeygen,
        FixBin::Osascript,
        FixBin::Mv,
    ];

    pub fn path(self) -> &'static str {
        match self {
            FixBin::Defaults => "/usr/bin/defaults",
            FixBin::Launchctl => "/bin/launchctl",
            FixBin::Chmod => "/bin/chmod",
            FixBin::SshKeygen => "/usr/bin/ssh-keygen",
            FixBin::Osascript => "/usr/bin/osascript",
            FixBin::Mv => "/bin/mv",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arg {
    Lit(&'static str),
    /// 029, 030: a key path from Rust's own `ssh::scan_keys` listing.
    KeyPath,
    /// 030: `$HOME/.ssh`, computed.
    SshDir,
    /// 029: zero or two tokens from the bound key's format.
    KeyFormatFlags,
    /// watch.stop_user_agent and the move aside: `gui/<uid>` from `getuid()`.
    GuiDomain,
    /// 032: `gui/<uid>/<label>` from `getuid()` and a fixed label.
    GuiService(&'static str),
    /// watch.stop_user_agent and the move aside: a plist from Rust's own fresh persistence listing.
    PlistPath,
    /// The move aside: `<app data>/quarantine/<stamp>-user_agent`, made 0700 by Rust right before the run.
    MovedAsideDir,
    /// Put back: a file from Rust's own listing of the moved-aside folders.
    MovedPlist,
    /// Put back: `~/Library/LaunchAgents`, computed.
    UserAgentsDir,
}

impl Arg {
    /// The placeholder shown in plan lines and the JSON dump.
    pub fn placeholder(self) -> String {
        match self {
            Arg::Lit(text) => text.to_owned(),
            Arg::KeyPath => "<key>".to_owned(),
            Arg::SshDir => "<~/.ssh>".to_owned(),
            Arg::KeyFormatFlags => "<format>".to_owned(),
            Arg::GuiDomain => "gui/<uid>".to_owned(),
            Arg::GuiService(label) => format!("gui/<uid>/{label}"),
            Arg::PlistPath => "<plist>".to_owned(),
            Arg::MovedAsideDir => "<moved-aside folder>".to_owned(),
            Arg::MovedPlist => "<moved plist>".to_owned(),
            Arg::UserAgentsDir => "<~/Library/LaunchAgents>".to_owned(),
        }
    }
}

/// What a step writes to its program's stdin, never to argv.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stdin {
    /// 025: `tell application "System Events" to delete login item "<name>"`, from `login_item`.
    DeleteLoginItem,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Step {
    pub bin: FixBin,
    pub args: &'static [Arg],
    /// An exit status that still counts as success (launchctl bootout exits 3 when the service is not loaded).
    pub tolerate_exit: Option<i32>,
    /// Run once per bound path (chmod 600 per key) rather than once.
    pub per_key: bool,
    /// 025: a script on stdin; every other step's stdin is null.
    pub stdin: Option<Stdin>,
}

const fn user(bin: FixBin, args: &'static [Arg]) -> Step {
    Step {
        bin,
        args,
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
    SshKey,
    AllSshKeys,
    /// A launchd plist: from the fresh persistence listing for the stop and the move aside, from
    /// the moved-aside listing for put back.
    Plist,
    /// 025: a login item name from the fresh System Events listing.
    LoginItem,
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

/// A read-only command run at preview time.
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
    pub reversible: Reversible,
    pub recheck: &'static [SectionKey],
    /// 013: a read-only user-level command run at preview; its digits become `FixPlan.previous`.
    pub previous: Option<Read>,
    /// Documentation and test oracle, e.g. "screenLock.idleTimeSeconds <= 1200".
    pub expect: &'static str,
}

impl FixSpec {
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

const REMOTE_ONLY: &[SectionKey] = &[SectionKey::RemoteAccess];
const SHARINGD: &str = "com.apple.sharingd";
const SSH: &[SectionKey] = &[SectionKey::Ssh];
const PERSISTENCE: &[SectionKey] = &[SectionKey::Persistence];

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
        reversible,
        recheck,
        previous: None,
        expect,
    }
}

/// The five in-app fixes; none needs the administrator password.
pub static FIX_CATALOG: &[FixSpec] = &[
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
    },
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

/// `launchctl bootout gui/<uid> <plist>`; exit 3 means the agent was not loaded.
const BOOTOUT_USER_AGENT: Step = Step {
    tolerate_exit: Some(3),
    ..user(
        FixBin::Launchctl,
        &[Arg::Lit("bootout"), Arg::GuiDomain, Arg::PlistPath],
    )
};
/// Every move aside takes exactly these: never `rm`, never the Bin, never a path the listing did not give.
const MOVE_ASIDE: &[Arg] = &[Arg::Lit("-n"), Arg::PlistPath, Arg::MovedAsideDir];
/// Every put back takes exactly these.
const MOVE_BACK: &[Arg] = &[Arg::Lit("-n"), Arg::MovedPlist, Arg::UserAgentsDir];

/// The watch's rows (docs/design/DESIGN-WATCH.md section 4, docs/design/DESIGN-MOVE-ASIDE.md), keyed by
/// action-scoped ids that do not read as rules. All at user level, never batched.
pub static WATCH_CATALOG: &[FixSpec] = &[
    FixSpec {
        choice: Choice::Plist,
        ..plain(
            "watch.stop_user_agent",
            &[BOOTOUT_USER_AGENT],
            Reversible::InApp("/bin/launchctl bootstrap gui/<uid> <plist>, or a restart"),
            PERSISTENCE,
            "the agent is unloaded; the plist stays in place",
        )
    },
    // Only a plist the watch flagged in ~/Library/LaunchAgents; the program stays where it is.
    FixSpec {
        choice: Choice::Plist,
        ..plain(
            "watch.move_aside_user_agent",
            &[BOOTOUT_USER_AGENT, user(FixBin::Mv, MOVE_ASIDE)],
            Reversible::InApp("Put it back in Settings"),
            PERSISTENCE,
            "the plist sits in the moved-aside folder and is gone from ~/Library/LaunchAgents",
        )
    },
    // Moves the file back and loads nothing: the agent starts again at the next login.
    FixSpec {
        choice: Choice::Plist,
        ..plain(
            "watch.put_back_user_agent",
            &[user(FixBin::Mv, MOVE_BACK)],
            Reversible::No,
            PERSISTENCE,
            "the plist is back in ~/Library/LaunchAgents and gone from the moved-aside folder",
        )
    },
];

pub fn watch_spec_for(id: &str) -> Option<&'static FixSpec> {
    WATCH_CATALOG.iter().find(|spec| spec.rule == id)
}

/// Which catalog rows may join a batch: a FIX_CATALOG rule with no choice to make, no secret,
/// no pty. 013, 032 and 030. A test pins the set; no WATCH_CATALOG row ever qualifies, nor 025 or 029.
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

/// The table as JSON: rule, lines with placeholders, privilege, choice, needsPassphrase, recheck.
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
        None => argv,
    }
}

fn dump_lines(spec: &FixSpec) -> Vec<serde_json::Value> {
    spec.steps
        .iter()
        .map(|step| {
            serde_json::json!({ "text": placeholder_line(step), "privilege": Privilege::User, "tolerateExit": step.tolerate_exit, "perKey": step.per_key })
        })
        .collect()
}

fn dump_specs(specs: &[FixSpec]) -> String {
    let entries: Vec<serde_json::Value> = specs
        .iter()
        .map(|spec| {
            serde_json::json!({
                "rule": spec.rule,
                "lines": dump_lines(spec),
                "choice": spec.choice,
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

    /// Every row any table can hand to a plan: the catalogue and the watch rows.
    fn every_row() -> Vec<&'static FixSpec> {
        FIX_CATALOG.iter().chain(WATCH_CATALOG).collect()
    }

    #[test]
    fn the_in_app_set_is_the_five_user_level_rows() {
        let rules: Vec<&str> = FIX_CATALOG.iter().map(|s| s.rule).collect();
        assert_eq!(
            rules,
            [
                "TL-MAC-013",
                "TL-MAC-032",
                "TL-MAC-025",
                "TL-MAC-029",
                "TL-MAC-030"
            ]
        );
        for gone in [
            "TL-MAC-002",
            "TL-MAC-003",
            "TL-MAC-007",
            "TL-MAC-008",
            "TL-MAC-009",
            "TL-MAC-011",
            "TL-MAC-015",
            "TL-MAC-016",
            "TL-MAC-017",
            "TL-MAC-019",
            "TL-MAC-020",
            "TL-MAC-021",
            "TL-MAC-022",
            "TL-MAC-024",
            "TL-MAC-033",
            "TL-MAC-034",
        ] {
            assert!(
                spec_for(gone).is_none(),
                "{gone} is a pane or by-hand route"
            );
        }
        let dump: serde_json::Value = serde_json::from_str(&dump_json()).unwrap();
        for row in dump.as_array().unwrap() {
            assert!(row.get("needsPassword").is_none(), "{}", row["rule"]);
            for line in row["lines"].as_array().unwrap() {
                assert_eq!(line["privilege"], "user", "{}", row["rule"]);
            }
        }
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
    fn every_binary_is_used_by_a_row() {
        for bin in FixBin::ALL {
            assert!(
                every_row()
                    .iter()
                    .any(|spec| spec.steps.iter().any(|s| s.bin == bin)),
                "{}: no row runs it",
                bin.path()
            );
        }
    }

    #[test]
    fn rules_are_unique_and_slots_match_choices() {
        let mut rules: Vec<_> = FIX_CATALOG.iter().map(|s| s.rule).collect();
        rules.sort_unstable();
        rules.dedup();
        assert_eq!(rules.len(), FIX_CATALOG.len());
        for spec in FIX_CATALOG {
            assert!(!spec.steps.is_empty(), "{}", spec.rule);
            let args: Vec<Arg> = spec
                .steps
                .iter()
                .flat_map(|s| s.args.iter().copied())
                .collect();
            let has = |needle: Arg| args.contains(&needle);
            match spec.choice {
                Choice::None => assert!(!has(Arg::KeyPath), "{}", spec.rule),
                Choice::SshKey => assert!(
                    has(Arg::KeyPath) && has(Arg::KeyFormatFlags),
                    "{}",
                    spec.rule
                ),
                Choice::AllSshKeys => {
                    assert!(has(Arg::KeyPath) && has(Arg::SshDir), "{}", spec.rule)
                }
                Choice::LoginItem => {
                    assert_eq!(spec.steps.len(), 1, "{}", spec.rule);
                    assert_eq!(spec.steps[0].stdin, Some(Stdin::DeleteLoginItem));
                }
                Choice::Plist => {
                    panic!("{}: the watch choice lives in WATCH_CATALOG", spec.rule)
                }
            }
            for step in spec.steps {
                assert!(
                    !step.per_key || step.args.contains(&Arg::KeyPath),
                    "{}: per_key needs KeyPath",
                    spec.rule
                );
            }
        }
        assert!(spec_for("TL-MAC-013").is_some());
        assert!(spec_for("TL-MAC-001").is_none());
    }

    #[test]
    fn gui_service_labels_are_fixed_and_the_only_one_is_sharingd() {
        let label = regex::Regex::new(r"^[A-Za-z0-9.]+$").unwrap();
        let mut labels = Vec::new();
        for spec in every_row() {
            for step in spec.steps {
                for arg in step.args {
                    if let Arg::GuiService(text) = arg {
                        assert!(label.is_match(text), "{}: {text:?}", spec.rule);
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
        assert_eq!(airdrop.steps.len(), 2);
        assert_eq!(airdrop.steps[0].args[4], Arg::Lit("Off"));
    }

    #[test]
    fn batchable_is_the_three_rule_set() {
        let set: Vec<&str> = FIX_CATALOG
            .iter()
            .filter(|s| batchable(s))
            .map(|s| s.rule)
            .collect();
        assert_eq!(set, ["TL-MAC-013", "TL-MAC-032", "TL-MAC-030"]);
        assert!(!batchable(spec_for("TL-MAC-029").unwrap()));
        assert!(!batchable(spec_for("TL-MAC-025").unwrap()));
        let dump: serde_json::Value = serde_json::from_str(&dump_json()).unwrap();
        assert_eq!(dump[0]["batchable"], true);
    }

    #[test]
    fn the_three_watch_rows_bind_a_plist_and_never_batch() {
        let ids: Vec<&str> = WATCH_CATALOG.iter().map(|s| s.rule).collect();
        assert_eq!(
            ids,
            [
                "watch.stop_user_agent",
                "watch.move_aside_user_agent",
                "watch.put_back_user_agent"
            ]
        );
        for spec in WATCH_CATALOG {
            assert!(!batchable(spec), "{}", spec.rule);
            assert_eq!(spec.choice, Choice::Plist, "{}", spec.rule);
            assert!(spec.secret == Secret::None, "{}", spec.rule);
            assert_eq!(spec.recheck, PERSISTENCE, "{}", spec.rule);
            assert!(spec.previous.is_none(), "{}", spec.rule);
            assert!(spec_for(spec.rule).is_none(), "the two tables do not mix");
        }
        let user = watch_spec_for("watch.stop_user_agent").unwrap();
        assert_eq!(user.steps.len(), 1, "one fixed line");
        assert_eq!(user.steps[0].tolerate_exit, Some(3));
        assert_eq!(
            user.steps[0].args,
            [Arg::Lit("bootout"), Arg::GuiDomain, Arg::PlistPath]
        );
        assert!(user.reversible_text().is_some());
        let aside = watch_spec_for("watch.move_aside_user_agent").unwrap();
        assert_eq!(aside.steps.len(), 2);
        assert_eq!(aside.steps[0], user.steps[0], "the stop, then the move");
        assert_eq!(aside.steps[1].bin, FixBin::Mv);
        assert_eq!(
            aside.reversible,
            Reversible::InApp("Put it back in Settings")
        );
        let back = watch_spec_for("watch.put_back_user_agent").unwrap();
        assert_eq!(back.steps.len(), 1, "the file only; nothing is loaded");
        assert_eq!(back.steps[0].bin, FixBin::Mv);
        assert!(
            back.steps.iter().all(|s| s.bin != FixBin::Launchctl),
            "put back never bootstraps"
        );
        for gone in [
            "watch.wifi_off",
            "watch.wifi_on",
            "watch.block_incoming",
            "watch.allow_incoming",
            "watch.stop_daemon",
        ] {
            assert!(watch_spec_for(gone).is_none(), "{gone} is a pane route");
        }
        assert!(watch_spec_for("TL-MAC-013").is_none());
        let dump: serde_json::Value = serde_json::from_str(&dump_watch_json()).unwrap();
        assert_eq!(dump.as_array().unwrap().len(), 3);
        let lines = |i: usize| -> Vec<String> {
            dump[i]["lines"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| l["text"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(lines(0), ["/bin/launchctl bootout gui/<uid> <plist>"]);
        assert_eq!(
            lines(1),
            [
                "/bin/launchctl bootout gui/<uid> <plist>",
                "/bin/mv -n <plist> <moved-aside folder>"
            ]
        );
        assert_eq!(
            lines(2),
            ["/bin/mv -n <moved plist> <~/Library/LaunchAgents>"]
        );
        for row in dump.as_array().unwrap() {
            assert_eq!(row["batchable"], false, "{}", row["rule"]);
            assert!(row.get("needsPassword").is_none());
        }
    }

    #[test]
    fn every_mv_step_takes_exactly_dash_n_one_plist_and_one_folder() {
        let mut aside = 0;
        let mut back = 0;
        for spec in every_row() {
            for step in spec.steps.iter().filter(|s| s.bin == FixBin::Mv) {
                assert!(
                    spec.rule.starts_with("watch."),
                    "{}: only the watch moves files",
                    spec.rule
                );
                assert!(!step.per_key && step.stdin.is_none() && step.tolerate_exit.is_none());
                match step.args {
                    [Arg::Lit("-n"), Arg::PlistPath, Arg::MovedAsideDir] => aside += 1,
                    [Arg::Lit("-n"), Arg::MovedPlist, Arg::UserAgentsDir] => back += 1,
                    other => panic!("{}: mv takes {other:?}", spec.rule),
                }
            }
            for step in spec.steps.iter().filter(|s| s.bin != FixBin::Mv) {
                for slot in [Arg::MovedAsideDir, Arg::MovedPlist, Arg::UserAgentsDir] {
                    assert!(
                        !step.args.contains(&slot),
                        "{}: {slot:?} only ever follows mv -n",
                        spec.rule
                    );
                }
            }
        }
        assert_eq!((aside, back), (1, 1));
        assert_eq!(FixBin::Mv.path(), "/bin/mv");
        assert_eq!(FixBin::ALL.len(), 6);
    }

    #[test]
    fn osascript_runs_only_the_025_statement() {
        let mut found = Vec::new();
        for spec in every_row() {
            for step in spec.steps {
                if step.bin == FixBin::Osascript || step.stdin == Some(Stdin::DeleteLoginItem) {
                    assert_eq!(step.bin, FixBin::Osascript, "{}", spec.rule);
                    assert_eq!(step.stdin, Some(Stdin::DeleteLoginItem), "{}", spec.rule);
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
        let login = spec_for("TL-MAC-025").unwrap();
        assert_eq!(login.choice, Choice::LoginItem);
        assert_eq!(login.recheck, [SectionKey::LoginItems]);
        assert_eq!(
            placeholder_line(&login.steps[0]),
            "/usr/bin/osascript, stdin: tell application \"System Events\" to delete login item \"<name>\""
        );
    }
}
