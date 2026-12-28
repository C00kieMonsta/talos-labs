//! The two notifications the app ever sends. Act now: on a transition into act now, once per
//! item id, never for a gated item, never when the notify switch is off; the body is a fixed
//! headline from the FISHY set plus one fixed tail. Something to look at: at most one in any
//! rolling 24 hours, only on a transition from calm with an item to show, with one fixed body.
//! No program name, port or path is ever in either (docs/design/DESIGN-WATCH.md section 5,
//! docs/archive/DESIGN-SIMPLE.md section 6). fixtures/watch-cases.json pins the strings to copy.ts.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use super::signals::parse_ms;
use super::{FishyKind, SignalId};
use crate::journal::{self, JournalEvent, NotificationShown};

pub const NOTIFIED_EVENT: &str = "watch:notified";
pub const TAIL: &str = "Open me to see what experts suggest.";
/// The one quiet body: no headline, so nothing about the item travels in it.
pub const LOOK_BODY: &str = "Something to look at on your Mac. Open me when you have a minute.";
const DAY_MS: i64 = 24 * 60 * 60 * 1000;

pub const HEADLINE_PERSISTENCE: &str = "A new program started running on its own";
pub const HEADLINE_LISTENER: &str = "A new program is waiting for calls from the network";
pub const HEADLINE_GUARD: &str = "A built-in safety guard was switched off";
pub const HEADLINE_REMOTE: &str = "Remote access to your Mac was turned on";
pub const HEADLINE_ADMIN: &str = "A new admin account was added";
pub const HEADLINE_DNS: &str = "The way your Mac finds websites changed";
pub const HEADLINE_BACKUP: &str = "Your backups were switched off";
pub const HEADLINE_APP: &str = "A new app needs a signature review";
pub const HEADLINE_SHELL: &str = "A hidden file that runs at start-up changed";
pub const HEADLINE_EXPOSURE: &str = "Your Mac is sharing more than before";

/// Which of the two banners went out; the journal and `watch:notified` carry the word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Grade {
    #[default]
    Act,
    Look,
}

impl Grade {
    pub const ALL: &'static [Grade] = &[Grade::Act, Grade::Look];

    pub fn as_str(self) -> &'static str {
        match self {
            Grade::Act => "act",
            Grade::Look => "look",
        }
    }
}

pub fn headline(kind: FishyKind) -> &'static str {
    match kind {
        FishyKind::Persistence => HEADLINE_PERSISTENCE,
        FishyKind::Listener => HEADLINE_LISTENER,
        FishyKind::Guard => HEADLINE_GUARD,
        FishyKind::Remote => HEADLINE_REMOTE,
        FishyKind::Admin => HEADLINE_ADMIN,
        FishyKind::Dns => HEADLINE_DNS,
        FishyKind::Backup => HEADLINE_BACKUP,
        FishyKind::App => HEADLINE_APP,
        FishyKind::Shell => HEADLINE_SHELL,
        FishyKind::Exposure => HEADLINE_EXPOSURE,
    }
}

/// The act-now body: the item's headline, a full stop, then the fixed tail.
pub fn body_for(kind: FishyKind) -> String {
    format!("{}. {}", headline(kind), TAIL)
}

/// Whether to send for `signal`: once per item id, at most one in any 24 h unless a different
/// item, never gated, never when the switch is off. `notified` is the ledger from watch.json.
pub fn should_notify(
    notified: &BTreeMap<SignalId, String>,
    signal: SignalId,
    gated: bool,
    notify: bool,
    now_ms: i64,
) -> bool {
    if !notify || gated || notified.contains_key(&signal) {
        return false;
    }
    let latest = notified
        .iter()
        .filter_map(|(id, at)| parse_ms(at).map(|ms| (*id, ms)))
        .max_by_key(|(_, ms)| *ms);
    !matches!(latest, Some((id, ms)) if id == signal && now_ms - ms < DAY_MS)
}

/// Whether the quiet look banner may go: never with the switch off, and never within 24 h of
/// the last one. `last_look_at` is `look_notified_at` from watch.json; an unreadable date does
/// not block.
pub fn should_notify_look(last_look_at: Option<&str>, notify: bool, now_ms: i64) -> bool {
    if !notify {
        return false;
    }
    !matches!(last_look_at.and_then(parse_ms), Some(ms) if now_ms - ms < DAY_MS)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifiedPayload {
    pub signal_id: SignalId,
    pub grade: Grade,
}

/// Sends the act banner through the tray module and emits `watch:notified` whether the banner
/// was delivered or fell back to the window. Returns true when the banner call succeeded.
/// Every decision writes one `notification_shown` line: the signal, the kind and the grade,
/// never the body.
pub fn send(app: &AppHandle, signal: SignalId, kind: FishyKind) -> bool {
    deliver(app, signal, kind, Grade::Act, &body_for(kind))
}

/// The same for the one quiet look banner, whose body is `LOOK_BODY` whatever the item.
pub fn send_look(app: &AppHandle, signal: SignalId, kind: FishyKind) -> bool {
    deliver(app, signal, kind, Grade::Look, LOOK_BODY)
}

fn deliver(app: &AppHandle, signal: SignalId, kind: FishyKind, grade: Grade, body: &str) -> bool {
    let delivered = crate::tray::send_signal_notification(app, body, signal).is_ok();
    let _ = app.emit(
        NOTIFIED_EVENT,
        NotifiedPayload {
            signal_id: signal,
            grade,
        },
    );
    if let Ok(dir) = crate::commands::app_data_dir(app) {
        let _ = journal::append(
            &dir,
            JournalEvent::NotificationShown(NotificationShown {
                signal_id: signal,
                fishy_kind: kind,
                delivered,
                grade,
            }),
        );
    }
    delivered
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: &str = "2026-10-17T12:00:00.000Z";

    fn ms(text: &str) -> i64 {
        parse_ms(text).unwrap()
    }

    #[test]
    fn the_body_is_the_headline_plus_the_fixed_tail() {
        assert_eq!(
            body_for(FishyKind::Persistence),
            "A new program started running on its own. Open me to see what experts suggest."
        );
        assert_eq!(
            body_for(FishyKind::Exposure),
            "Your Mac is sharing more than before. Open me to see what experts suggest."
        );
        for kind in FishyKind::ALL {
            let body = body_for(*kind);
            assert!(
                body.ends_with(&format!(". {TAIL}")),
                "two sentences: {body}"
            );
            assert!(
                !body.contains('/') && !body.contains(':'),
                "no path or port can be in a body"
            );
        }
    }

    #[test]
    fn once_per_item_never_gated_never_when_off() {
        let empty = BTreeMap::new();
        assert!(should_notify(
            &empty,
            SignalId::PersistenceNew,
            false,
            true,
            ms(NOW)
        ));
        assert!(
            !should_notify(&empty, SignalId::PersistenceNew, true, true, ms(NOW)),
            "gated"
        );
        assert!(
            !should_notify(&empty, SignalId::PersistenceNew, false, false, ms(NOW)),
            "switch off"
        );
        let mut ledger = BTreeMap::new();
        ledger.insert(
            SignalId::PersistenceNew,
            "2026-10-10T12:00:00.000Z".to_owned(),
        );
        assert!(
            !should_notify(&ledger, SignalId::PersistenceNew, false, true, ms(NOW)),
            "never repeated for the same item"
        );
        assert!(
            should_notify(&ledger, SignalId::Sip, false, true, ms(NOW)),
            "a different item may notify"
        );
    }

    #[test]
    fn the_24_hour_rule_with_a_fake_clock() {
        let mut ledger = BTreeMap::new();
        ledger.insert(SignalId::Sip, "2026-10-17T11:00:00.000Z".to_owned());
        assert!(!should_notify(&ledger, SignalId::Sip, false, true, ms(NOW)));
        assert!(
            !should_notify(
                &ledger,
                SignalId::Sip,
                false,
                true,
                ms("2026-10-19T12:00:00.000Z")
            ),
            "still never for the same id"
        );
        assert!(
            should_notify(&ledger, SignalId::Gatekeeper, false, true, ms(NOW)),
            "a different item within the day is allowed"
        );
        ledger.insert(SignalId::Gatekeeper, "bad date".to_owned());
        assert!(
            should_notify(&ledger, SignalId::HiddenUserCount, false, true, ms(NOW)),
            "an unparseable entry does not block"
        );
    }
    #[test]
    fn the_look_body_is_fixed_and_carries_no_path_or_port() {
        assert_eq!(
            LOOK_BODY,
            "Something to look at on your Mac. Open me when you have a minute."
        );
        assert!(!LOOK_BODY.contains('/') && !LOOK_BODY.contains(':'));
        assert_eq!(Grade::default(), Grade::Act);
        assert_eq!(Grade::ALL.len(), 2);
        for grade in Grade::ALL {
            assert_eq!(
                serde_json::to_string(grade).unwrap(),
                format!("\"{}\"", grade.as_str())
            );
        }
    }

    #[test]
    fn the_look_banner_waits_a_full_day_and_never_goes_with_the_switch_off() {
        assert!(should_notify_look(None, true, ms(NOW)));
        assert!(!should_notify_look(None, false, ms(NOW)), "switch off");
        let last = "2026-10-16T12:00:00.000Z";
        assert!(
            !should_notify_look(Some(last), true, ms("2026-10-17T11:59:59.999Z")),
            "under 24 h"
        );
        assert!(
            should_notify_look(Some(last), true, ms("2026-10-17T12:00:00.000Z")),
            "at 24 h"
        );
        assert!(
            should_notify_look(Some(last), true, ms("2026-10-17T12:00:00.001Z")),
            "24 h and one ms"
        );
        assert!(!should_notify_look(
            Some(last),
            false,
            ms("2026-10-19T12:00:00.000Z")
        ));
        assert!(
            should_notify_look(Some("bad date"), true, ms(NOW)),
            "an unreadable date does not block"
        );
    }
}
