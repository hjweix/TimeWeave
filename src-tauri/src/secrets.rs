//! Device-local secret storage. Secrets are never serialized across Tauri IPC.

use crate::error::AppError;

const SERVICE: &str = "com.hjw.timeweave.agent";
const ACCOUNT: &str = "remote-api-key";

trait ApiKeyStore {
    fn load(&self, account: &str) -> Result<Option<String>, AppError>;
    fn store(&self, account: &str, value: &str) -> Result<(), AppError>;
    fn clear(&self, account: &str) -> Result<(), AppError>;
}

#[cfg(target_os = "macos")]
fn load_keychain_account(account: &str) -> Result<Option<String>, AppError> {
    match security_framework::passwords::get_generic_password(SERVICE, account) {
        Ok(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|_| AppError::validation("Keychain 中的 Agent API Key 不是有效文本")),
        Err(error) if error.code() == -25300 => Ok(None),
        Err(error) => Err(AppError::validation(format!(
            "读取 macOS Keychain 失败：{error}"
        ))),
    }
}

#[cfg(target_os = "macos")]
fn store_keychain_account(account: &str, value: &str) -> Result<(), AppError> {
    security_framework::passwords::set_generic_password(SERVICE, account, value.as_bytes())
        .map_err(|error| AppError::validation(format!("写入 macOS Keychain 失败：{error}")))?;
    Ok(())
}

struct PlatformApiKeyStore;

fn store_api_key_with_store(store: &impl ApiKeyStore, value: &str) -> Result<(), AppError> {
    store.store(ACCOUNT, value)
}

impl ApiKeyStore for PlatformApiKeyStore {
    fn load(&self, account: &str) -> Result<Option<String>, AppError> {
        #[cfg(target_os = "macos")]
        {
            load_keychain_account(account)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = account;
            Ok(None)
        }
    }

    fn store(&self, account: &str, value: &str) -> Result<(), AppError> {
        #[cfg(target_os = "macos")]
        {
            store_keychain_account(account, value)
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (account, value);
            Err(AppError::validation(
                "Agent API Key 的安全存储目前仅支持 macOS Keychain",
            ))
        }
    }

    fn clear(&self, account: &str) -> Result<(), AppError> {
        #[cfg(target_os = "macos")]
        {
            match security_framework::passwords::delete_generic_password(SERVICE, account) {
                Ok(()) => Ok(()),
                Err(error) if error.code() == -25300 => Ok(()),
                Err(error) => Err(AppError::validation(format!(
                    "清除 macOS Keychain API Key 失败：{error}"
                ))),
            }
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = account;
            Err(AppError::validation(
                "Agent API Key 的安全存储目前仅支持 macOS Keychain",
            ))
        }
    }
}

#[cfg(target_os = "macos")]
pub fn store_api_key(value: &str) -> Result<(), AppError> {
    store_api_key_with_store(&PlatformApiKeyStore, value)
}

#[cfg(not(target_os = "macos"))]
pub fn store_api_key(_value: &str) -> Result<(), AppError> {
    Err(AppError::validation(
        "Agent API Key 的安全存储目前仅支持 macOS Keychain",
    ))
}

#[cfg(target_os = "macos")]
pub fn clear_api_key() -> Result<(), AppError> {
    PlatformApiKeyStore.clear(ACCOUNT)
}

#[cfg(not(target_os = "macos"))]
pub fn clear_api_key() -> Result<(), AppError> {
    Err(AppError::validation(
        "Agent API Key 的安全存储目前仅支持 macOS Keychain",
    ))
}

/// Reads the key only for an explicit remote API action (test/send).
#[cfg(target_os = "macos")]
pub fn load_api_key() -> Result<Option<String>, AppError> {
    PlatformApiKeyStore.load(ACCOUNT)
}

#[cfg(not(target_os = "macos"))]
pub fn load_api_key() -> Result<Option<String>, AppError> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        collections::HashMap,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Mutex,
        },
    };

    #[derive(Default)]
    struct MemoryKeychain {
        entries: Mutex<HashMap<String, String>>,
        loads: AtomicUsize,
        fail_writes: bool,
    }

    impl MemoryKeychain {
        fn failing_writes() -> Self {
            Self {
                entries: Mutex::new(HashMap::new()),
                loads: AtomicUsize::new(0),
                fail_writes: true,
            }
        }
    }

    impl ApiKeyStore for MemoryKeychain {
        fn load(&self, account: &str) -> Result<Option<String>, AppError> {
            self.loads.fetch_add(1, Ordering::SeqCst);
            Ok(self.entries.lock().unwrap().get(account).cloned())
        }

        fn store(&self, account: &str, value: &str) -> Result<(), AppError> {
            if self.fail_writes {
                return Err(AppError::validation("simulated Keychain write failure"));
            }
            self.entries
                .lock()
                .unwrap()
                .insert(account.into(), value.into());
            Ok(())
        }

        fn clear(&self, account: &str) -> Result<(), AppError> {
            self.entries.lock().unwrap().remove(account);
            Ok(())
        }
    }

    #[test]
    fn explicit_store_does_not_read_key_back() {
        let keychain = MemoryKeychain::default();
        store_api_key_with_store(&keychain, "explicit-test-key").unwrap();
        assert_eq!(keychain.loads.load(Ordering::SeqCst), 0);
        assert_eq!(
            keychain
                .entries
                .lock()
                .unwrap()
                .get(ACCOUNT)
                .map(String::as_str),
            Some("explicit-test-key")
        );
    }

    #[test]
    fn explicit_read_returns_only_the_requested_account() {
        let keychain = MemoryKeychain::default();
        keychain.store(ACCOUNT, "explicit-test-key").unwrap();
        assert_eq!(
            keychain.load(ACCOUNT).unwrap().as_deref(),
            Some("explicit-test-key")
        );
    }

    #[test]
    fn failed_explicit_store_returns_error() {
        let keychain = MemoryKeychain::failing_writes();
        assert!(keychain.store(ACCOUNT, "explicit-test-key").is_err());
    }
}
