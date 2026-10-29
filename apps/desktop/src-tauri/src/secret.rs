//! Keychain wrapper over the `keyring` crate. Service "si.taloslabs.desktop", account = secret name.
//! Each item is read from the Keychain at most once per process and then kept in memory, cleared by a set or a
//! delete: a dev rebuild re-signs the binary, and macOS asks for the login password on every read of an item
//! whose access list names another build.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use zeroize::Zeroizing;

pub const SERVICE: &str = "si.taloslabs.desktop";

/// The only names the webview may read, write or delete. Everything else is Rust-only.
pub const WEBVIEW_SECRET_NAMES: &[&str] = &["anthropic_api_key"];

fn webview_allowed(name: &str) -> Result<(), String> {
    if WEBVIEW_SECRET_NAMES.contains(&name) {
        Ok(())
    } else {
        Err("invalid secret name".to_owned())
    }
}

/// The `secret_get` command body: refuses any name outside the webview allow-list.
pub fn webview_get(name: &str) -> Result<Option<String>, String> {
    webview_allowed(name)?;
    get(name)
}

pub fn webview_set(name: &str, value: &str) -> Result<(), String> {
    webview_allowed(name)?;
    set(name, value)
}

pub fn webview_delete(name: &str) -> Result<(), String> {
    webview_allowed(name)?;
    delete(name)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    if !valid_name(name) {
        return Err("invalid secret name".to_owned());
    }
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

type Cache = HashMap<String, Option<Zeroizing<String>>>;

// Serialize the cache check and Keychain operation, including writes. Concurrent
// availability probes must not each open the same password dialog.
static IO_LOCK: Mutex<()> = Mutex::new(());

#[link(name = "Security", kind = "framework")]
unsafe extern "C" {
    fn SecKeychainGetUserInteractionAllowed(state: *mut u8) -> i32;
    fn SecKeychainSetUserInteractionAllowed(state: u8) -> i32;
}

struct QuietKeychain(u8);
impl QuietKeychain {
    fn enter() -> Result<Self, String> {
        let mut previous = 0u8;
        // SAFETY: one writable Boolean, and all Talos Keychain calls hold IO_LOCK.
        if unsafe { SecKeychainGetUserInteractionAllowed(&mut previous) } != 0
            || unsafe { SecKeychainSetUserInteractionAllowed(0) } != 0
        {
            return Err("credential_store_unavailable".into());
        }
        Ok(Self(previous))
    }
}
impl Drop for QuietKeychain {
    fn drop(&mut self) {
        // SAFETY: restore the captured process setting before releasing IO_LOCK.
        unsafe {
            SecKeychainSetUserInteractionAllowed(self.0);
        }
    }
}

fn cache() -> &'static Mutex<Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cached(name: &str) -> Option<Option<String>> {
    let cache = cache().lock().ok()?;
    cache
        .get(name)
        .map(|value| value.as_ref().map(|v| v.to_string()))
}

fn remember(name: &str, value: Option<&str>) {
    if let Ok(mut cache) = cache().lock() {
        cache.insert(name.to_owned(), value.map(|v| Zeroizing::new(v.to_owned())));
    }
}

/// Drops every value kept in memory; the next read goes to the Keychain again.
pub fn forget_all() {
    if let Ok(mut cache) = cache().lock() {
        cache.clear();
    }
}

/// A refused read (the person said no to the password prompt) is not kept, so the next read asks again.
pub fn get(name: &str) -> Result<Option<String>, String> {
    let _guard = IO_LOCK.lock().map_err(|_| "credential_store_unavailable")?;
    get_inner(name)
}

/// Best-effort legacy migration only. Never show a Keychain authentication dialog.
pub fn get_quiet(name: &str) -> Result<Option<String>, String> {
    let _guard = IO_LOCK.lock().map_err(|_| "credential_store_unavailable")?;
    let _quiet = QuietKeychain::enter()?;
    get_inner(name)
}

fn get_inner(name: &str) -> Result<Option<String>, String> {
    if !valid_name(name) {
        return Err("invalid secret name".to_owned());
    }
    if let Some(hit) = cached(name) {
        return Ok(hit);
    }
    let value = match entry(name)?.get_password() {
        Ok(value) => Some(value),
        Err(keyring::Error::NoEntry) => None,
        Err(err) => return Err(err.to_string()),
    };
    remember(name, value.as_deref());
    Ok(value)
}

/// Refuses once the removal ran, so no item comes back before Quit.
pub fn set(name: &str, value: &str) -> Result<(), String> {
    let _guard = IO_LOCK.lock().map_err(|_| "credential_store_unavailable")?;
    if crate::removal::removed() {
        return Err("removed".to_owned());
    }
    entry(name)?
        .set_password(value)
        .map_err(|e| e.to_string())?;
    remember(name, Some(value));
    Ok(())
}

pub fn delete(name: &str) -> Result<(), String> {
    let _guard = IO_LOCK.lock().map_err(|_| "credential_store_unavailable")?;
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {
            remember(name, None);
            Ok(())
        }
        Err(err) => Err(err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cache_keeps_a_value_and_a_missing_item_until_forgotten() {
        remember("test_cache_item", Some("v1"));
        assert_eq!(cached("test_cache_item"), Some(Some("v1".to_owned())));
        remember("test_cache_item", None);
        assert_eq!(cached("test_cache_item"), Some(None));
        forget_all();
        assert_eq!(cached("test_cache_item"), None);
    }

    #[test]
    fn names_are_restricted() {
        assert!(valid_name("anthropic_api_key"));
        assert!(!valid_name(""));
        assert!(!valid_name("Anthropic Key"));
        assert!(!valid_name("../x"));
        assert!(get("bad name").is_err());
    }

    #[test]
    fn the_webview_only_reaches_the_api_key() {
        assert_eq!(WEBVIEW_SECRET_NAMES, &["anthropic_api_key"]);
        for name in [
            "gmail_refresh_token",
            "chatgpt_refresh_token",
            "chatgpt_access_token",
            "chatgpt_client_id",
            "chatgpt_scope",
            "chatgpt_token_expires_at",
            "",
        ] {
            assert_eq!(
                webview_get(name),
                Err("invalid secret name".to_owned()),
                "{name:?}"
            );
            assert_eq!(
                webview_set(name, "x"),
                Err("invalid secret name".to_owned())
            );
            assert_eq!(webview_delete(name), Err("invalid secret name".to_owned()));
        }
        assert!(
            valid_name("chatgpt_refresh_token"),
            "Rust itself may use it"
        );
    }
}
