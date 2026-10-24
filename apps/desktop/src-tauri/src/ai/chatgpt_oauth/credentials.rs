//! ChatGPT's documented local credential file. No interactive Keychain operations.
//! Legacy records migrate only when macOS permits a silent read. Otherwise the
//! user reconnects once. A signed-out record prevents old tokens returning.

use std::io::Read;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use zeroize::Zeroizing;

use super::{SECRET_SIGN_IN, Store, StoredSignIn, read_sign_in};
use crate::protection::files;

const CAP: u64 = 128 * 1024;
const EMPTY: &str = r#"{"clientId":"","tokens":null}"#;
static IO: Mutex<()> = Mutex::new(());

pub struct Credentials {
    root: PathBuf,
}

struct QuietLegacy;
impl Store for QuietLegacy {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        crate::secret::get_quiet(name)
    }
    // Migration reads the old format without modifying legacy Keychain items.
    fn set(&self, _: &str, _: &str) -> Result<(), String> {
        Ok(())
    }
    fn delete(&self, _: &str) -> Result<(), String> {
        Ok(())
    }
}

impl Credentials {
    pub fn new(data: &Path) -> Self {
        Self {
            root: data.join("chatgpt-auth"),
        }
    }

    fn path(&self) -> PathBuf {
        self.root.join("credentials.json")
    }

    fn write(&self, value: &str) -> Result<(), String> {
        if crate::removal::removed() {
            return Err("removed".into());
        }
        if value.len() as u64 > CAP || serde_json::from_str::<StoredSignIn>(value).is_err() {
            return Err("credential_store_invalid".into());
        }
        if let Some(data) = self.root.parent()
            && !data.exists()
        {
            files::private_dir(data).map_err(|_| "credential_store_unavailable")?;
        }
        files::private_dir(&self.root).map_err(|_| "credential_store_unavailable")?;
        crate::report_store::write_private(&self.path(), value.as_bytes())
            .map_err(|_| "credential_store_unavailable".into())
    }

    fn read(&self, migrate: impl FnOnce() -> Option<String>) -> Result<String, String> {
        match files::open(&self.path()) {
            Ok(file) => {
                let meta = file
                    .metadata()
                    .map_err(|_| "credential_store_unavailable")?;
                if meta.uid() != unsafe { libc::geteuid() }
                    || meta.permissions().mode() & 0o077 != 0
                    || meta.len() > CAP
                {
                    return Err("credential_store_invalid".into());
                }
                files::private_dir(&self.root).map_err(|_| "credential_store_invalid")?;
                let mut value = Zeroizing::new(String::new());
                file.take(CAP + 1)
                    .read_to_string(&mut value)
                    .map_err(|_| "credential_store_invalid")?;
                if value.len() as u64 > CAP || serde_json::from_str::<StoredSignIn>(&value).is_err()
                {
                    return Err("credential_store_invalid".into());
                }
                Ok(value.to_string())
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                let value = Zeroizing::new(migrate().unwrap_or_else(|| EMPTY.to_owned()));
                self.write(&value)?;
                Ok(value.to_string())
            }
            Err(_) => Err("credential_store_unavailable".into()),
        }
    }
}

impl Store for Credentials {
    fn get(&self, name: &str) -> Result<Option<String>, String> {
        if name != SECRET_SIGN_IN {
            return Ok(None);
        }
        let _guard = IO.lock().map_err(|_| "credential_store_unavailable")?;
        self.read(|| {
            read_sign_in(&QuietLegacy)
                .ok()
                .flatten()
                .and_then(|value| serde_json::to_string(&value).ok())
        })
        .map(Some)
    }
    fn set(&self, name: &str, value: &str) -> Result<(), String> {
        if name != SECRET_SIGN_IN {
            return Err("invalid credential name".into());
        }
        let _guard = IO.lock().map_err(|_| "credential_store_unavailable")?;
        self.write(value)
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        if name != SECRET_SIGN_IN {
            return Ok(());
        }
        self.set(name, EMPTY)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn fixture() -> (PathBuf, Credentials) {
        let data = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("talos-credentials-{}", files::id()));
        std::fs::create_dir(&data).unwrap();
        let store = Credentials::new(&data);
        (data, store)
    }

    #[test]
    fn private_atomic_record_survives_restart_and_signout_blocks_legacy_revival() {
        let (data, store) = fixture();
        let json = r#"{"clientId":"oaiapp_test","tokens":{"access":"synthetic-access","refresh":"synthetic-refresh","scope":"test","expiresAt":"2030-01-01T00:00:00Z"}}"#;
        store.set(SECRET_SIGN_IN, json).unwrap();
        assert_eq!(
            std::fs::metadata(store.path()).unwrap().mode() & 0o777,
            0o600
        );
        assert_eq!(
            std::fs::metadata(&store.root).unwrap().mode() & 0o777,
            0o700
        );
        let reloaded = Credentials::new(&data);
        assert_eq!(reloaded.get(SECRET_SIGN_IN).unwrap().as_deref(), Some(json));
        reloaded.delete(SECRET_SIGN_IN).unwrap();
        assert_eq!(
            reloaded
                .read(|| unreachable!("signed-out file must win"))
                .unwrap(),
            EMPTY
        );
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn denied_legacy_read_is_recorded_once_without_prompting_or_repeated_migration() {
        let (data, store) = fixture();
        assert_eq!(store.read(|| None).unwrap(), EMPTY);
        assert_eq!(
            store
                .read(|| unreachable!("migration already attempted"))
                .unwrap(),
            EMPTY
        );
        std::fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn credential_reads_refuse_links_and_world_readable_files() {
        let (data, store) = fixture();
        store.set(SECRET_SIGN_IN, EMPTY).unwrap();
        std::fs::set_permissions(store.path(), std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(store.get(SECRET_SIGN_IN).is_err());
        std::fs::remove_file(store.path()).unwrap();
        let other = data.join("other");
        std::fs::write(&other, EMPTY).unwrap();
        symlink(&other, store.path()).unwrap();
        assert!(store.get(SECRET_SIGN_IN).is_err());
        std::fs::remove_dir_all(data).unwrap();
    }
}
