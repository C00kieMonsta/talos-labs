//! Share points from `sharing -l` and File Sharing state from the 445 listener.

use super::remote_access::{non_loopback_port, shared_listeners};
use super::run;
use crate::collect::{Fail, Shared, to_section};
use crate::exec::Bin;
use crate::state::{FileSharing, Listeners, Section, Share};

const SMB_PORT: u16 = 445;

/// Keeps `path:` and `guest access:` only. The user-authored `name:` line is never collected.
pub fn parse_sharing(text: &str) -> Vec<Share> {
    let mut shares = Vec::new();
    let mut path: Option<String> = None;
    let mut guest = false;
    let flush = |path: &mut Option<String>, guest: &mut bool, shares: &mut Vec<Share>| {
        if let Some(p) = path.take() {
            shares.push(Share {
                path: p,
                guest_access: *guest,
            });
        }
        *guest = false;
    };
    for line in text.lines() {
        if line.starts_with("name:") {
            flush(&mut path, &mut guest, &mut shares);
        } else if let Some(rest) = line.strip_prefix("path:") {
            path = Some(rest.trim().to_owned());
        } else if let Some(rest) = line.trim().strip_prefix("guest access:") {
            guest = rest.trim() == "1";
        }
    }
    flush(&mut path, &mut guest, &mut shares);
    shares
}

/// Whether a non-loopback listener on 445 exists; None when the listeners section failed.
pub fn smb_listening(listeners: Option<&Listeners>) -> Option<bool> {
    listeners.map(|l| non_loopback_port(l, &[SMB_PORT]).is_some())
}

fn inner(shared: &Shared) -> Result<FileSharing, Fail> {
    // A hidden socket table leaves `enabled` unknown; the shares are still read.
    let enabled = smb_listening(shared_listeners(shared).ok());
    let out = run(Bin::Sharing, &["-l"], &shared.cancel)?;
    if !out.success() {
        return Err(Fail::collector("sharing: exit"));
    }
    Ok(FileSharing {
        enabled,
        shares: parse_sharing(&out.stdout),
    })
}

pub fn collect(shared: &Shared) -> Section<FileSharing> {
    to_section(inner(shared))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::state::{Listener, ListenerBind, Protocol};

    const CAPTURED: &str = include_str!("../../../tests/fixtures/sharing.txt");

    #[test]
    fn parses_captured_guest_share_without_name() {
        let shares = parse_sharing(CAPTURED);
        assert_eq!(
            shares,
            vec![Share {
                path: "/Users/alice/Public".into(),
                guest_access: true
            }]
        );
        let json = serde_json::to_string(&shares).unwrap();
        assert!(
            !json.contains("Public Folder"),
            "the name line must not appear in the output"
        );
    }

    #[test]
    fn guest_access_zero_and_two_shares() {
        let text = "List of Share Points\nname:\t\tFirst\npath:\t\t/Users/x/First\n\tsmb:\t{\n\t\tname:\tFirst\n\t\tshared:\t1\n\t\tguest access:\t0\n\t}\nname:\t\tSecond\npath:\t\t/Users/x/Second\n\tsmb:\t{\n\t\tguest access:\t1\n\t}\n";
        let shares = parse_sharing(text);
        assert_eq!(shares.len(), 2);
        assert_eq!(
            shares[0],
            Share {
                path: "/Users/x/First".into(),
                guest_access: false
            }
        );
        assert_eq!(
            shares[1],
            Share {
                path: "/Users/x/Second".into(),
                guest_access: true
            }
        );
    }

    #[test]
    fn no_share_points() {
        assert!(parse_sharing("\n\t\t\tList of Share Points\n").is_empty());
    }

    fn listener(port: u16, bind: ListenerBind) -> Listener {
        Listener {
            protocol: Protocol::Tcp,
            port,
            bind,
            process_name: None,
            pid: None,
        }
    }

    #[test]
    fn smb_listening_is_unknown_without_the_socket_table() {
        assert_eq!(smb_listening(None), None);
    }

    #[test]
    fn smb_listening_reads_a_non_loopback_445() {
        let open = Listeners {
            entries: vec![listener(445, ListenerBind::All)],
            process_names_complete: true,
        };
        let local = Listeners {
            entries: vec![
                listener(445, ListenerBind::Loopback),
                listener(22, ListenerBind::All),
            ],
            process_names_complete: true,
        };
        assert_eq!(smb_listening(Some(&open)), Some(true));
        assert_eq!(smb_listening(Some(&local)), Some(false));
    }

    #[test]
    fn unknown_enabled_serialises_as_null_beside_the_shares() {
        let data = FileSharing {
            enabled: smb_listening(None),
            shares: parse_sharing(CAPTURED),
        };
        let json = serde_json::to_value(&data).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "enabled": null,
                "shares": [{ "path": "/Users/alice/Public", "guestAccess": true }]
            })
        );
        let back: FileSharing = serde_json::from_value(json).unwrap();
        assert_eq!(back, data);
    }
}
