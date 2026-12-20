//! Talos Labs desktop: read-only collectors behind a small Tauri command surface.
#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

pub mod advisories;
pub mod ai;
pub mod automation;
pub mod brief_store;
pub mod capabilities;
pub mod collect;
pub mod commands;
pub mod daily;
pub mod email_review;
pub mod exec;
pub mod fix;
pub mod journal;
pub mod license_store;
pub mod menu;
pub mod password_review;
pub mod protection;
pub mod removal;
pub mod report_store;
pub mod secret;
pub mod settings_pane;
pub mod state;
mod storage;
pub mod tray;
pub mod watch;

use tauri::{ActivationPolicy, Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;

use journal::OpenHow;

/// The login-item launch (docs/design/DESIGN-WATCH.md section 5): `--watch` opens the tray only.
pub const WATCH_FLAG: &str = "--watch";

/// True when the process was started with `--watch`, as the LaunchAgent does.
pub fn watch_only(args: impl IntoIterator<Item = String>) -> bool {
    args.into_iter().skip(1).any(|arg| arg == WATCH_FLAG)
}

/// A `--watch` launch opens the tray only while the watch is active (switched on and licensed).
/// With the watch inactive there would be no tray item either, so the launch is treated as a
/// normal one and the main window shows.
pub fn start_hidden(watch_only: bool, watch_active: bool) -> bool {
    watch_only && watch_active
}

/// Shared by the app and native QA so the embedded macOS Info.plist is defined once.
pub fn app_context() -> tauri::Context<tauri::Wry> {
    tauri::generate_context!()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let watch_only = watch_only(std::env::args());
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            tray::on_second_instance(app, argv, cwd)
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![WATCH_FLAG]),
        ))
        .manage(commands::AppState::default())
        .manage(storage::AppState::default())
        .manage(password_review::PasswordReviewState::default())
        .manage(protection::ProtectionStore::default())
        .manage(protection::process::ProcessPlans::default())
        .manage(advisories::Jobs::default())
        .manage(advisories::updates::Plans::default())
        .manage(protection::monitor::MonitorState::default())
        .manage(ai::AiState::default())
        .manage(ai::chatgpt_http::Requests::default())
        .manage(ai::local::LocalRuntime::default())
        .manage(ai::local_admin::Runtime::default())
        .manage(ai::local_server::Runtime::default())
        .manage(ai::provider::Providers::default())
        .manage(fix::plan::PlanStore::default())
        .manage(tray::TrayState::default())
        .manage(watch::WatchStore::default())
        .menu(menu::build)
        .on_menu_event(menu::on_event)
        .on_window_event(tray::on_window_event)
        .setup(move |app| {
            tray::observe_wake(app.handle());
            tray::round_watch_window(app.handle());
            let settings = app.state::<watch::WatchStore>().settings(app.handle());
            let hidden = start_hidden(watch_only, watch::active(&settings));
            tray::note_opened(
                commands::app_data_dir(app.handle()).ok().as_deref(),
                OpenHow::Launch,
                None,
                hidden,
            );
            if hidden {
                // Hide, Accessory and the hidden flag `tray::show_main` reads.
                tray::hide_main(app.handle());
                // The webview still boots; it holds its launch check-up until the window shows.
                watch::mark_hidden_launch(app.handle());
            } else {
                app.handle()
                    .set_activation_policy(ActivationPolicy::Regular)?;
            }
            if let Ok(data) = commands::app_data_dir(app.handle()) {
                if let Ok(dir) = protection::root(&data) {
                    let _ = protection::files::sweep(&dir, &["scan-"]);
                }
                if let Ok(dir) = ai::local::model_dir(&data) {
                    let _ = protection::files::sweep(&dir, &["download-", "request-"]);
                }
            }
            watch::start(app.handle().clone());
            advisories::research::start(app.handle().clone());
            advisories::updates::start(app.handle().clone());
            protection::monitor::initialize(app.handle());
            // Run folders and session entries a killed or quit process left behind.
            ai::provider::sweep_at_start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            password_review::assist::password_review_prefer_source,
            password_review::assist::password_review_generate,
            password_review::assist::password_review_copy_replacement,
            password_review::assist::password_review_progress,
            password_review::assist::password_review_open_change,
            password_review::breach::password_review_check_breaches,
            password_review::breach::password_review_cancel_breaches,
            password_review::browser::password_review_browser_status,
            password_review::browser::password_review_browser_pair,
            password_review::browser::password_review_browser_prepare,
            password_review::browser::password_review_browser_folder,
            password_review::password_review_status,
            password_review::password_review_import,
            password_review::password_review_choose,
            password_review::password_review_export,
            password_review::password_review_open_account,
            password_review::password_review_open_help,
            password_review::password_review_clear,
            storage::storage_scan,
            storage::storage_capacity,
            storage::storage_insights,
            storage::storage_open_settings,
            storage::storage_pick_folder,
            storage::storage_trash,
            storage::storage_reveal,
            advisories::updates::software_update_preview,
            advisories::updates::software_update_apply,
            advisories::updates::software_updates_settings,
            ai::chatgpt_http::chatgpt_http,
            ai::chatgpt_http::chatgpt_http_cancel,
            commands::threat_watch_status,
            commands::threat_watch_configure,
            commands::threat_watch_refresh,
            commands::threat_watch_source,
            commands::advisory_status,
            commands::advisory_scan,
            commands::advisory_update,
            commands::advisory_cancel,
            commands::advisory_open_source,
            commands::collect_system_state,
            commands::cancel_scan,
            commands::collect_section,
            commands::cancel_section,
            commands::check_capabilities,
            commands::open_settings_pane,
            email_review::email_review_open_guidance,
            email_review::gmail_connection_status,
            email_review::gmail_connect,
            email_review::gmail_cancel_connect,
            email_review::gmail_cancel_review,
            email_review::gmail_disconnect,
            email_review::gmail_list_recent,
            email_review::gmail_read_message,
            email_review::gmail_scan_recent,
            commands::fix_preview,
            commands::fix_apply,
            commands::fix_preview_batch,
            commands::fix_apply_batch,
            commands::fix_cancel,
            commands::fix_reveal,
            commands::open_buy_page,
            commands::app_restart,
            commands::secret_get,
            commands::secret_set,
            commands::secret_delete,
            commands::report_save_last,
            commands::report_load_last,
            commands::brief_load,
            commands::brief_save,
            commands::brief_clear,
            commands::license_read,
            commands::license_write,
            commands::license_delete,
            ai::local_status,
            ai::local_install,
            ai::local_select,
            ai::local_availability,
            ai::local_generate,
            ai::local_admin::local_admin_availability,
            ai::local_admin::local_admin_connect,
            ai::local_admin::local_admin_generate,
            ai::local_admin::local_admin_cancel,
            ai::local_server::local_server_status,
            ai::local_server::local_server_detect,
            ai::local_server::local_server_connect,
            ai::local_server::local_server_forget,
            ai::local_server::local_server_availability,
            ai::local_server::local_server_generate,
            ai::local_server::local_server_cancel,
            ai::local_cancel,
            ai::ai_availability,
            ai::ai_generate,
            ai::ai_cancel,
            ai::claude_generate,
            ai::claude_cancel,
            ai::claude_chat_warm,
            ai::claude_chat_turn,
            ai::claude_chat_end,
            ai::claude_code_info,
            ai::provider::ai_provider_status,
            ai::provider::ai_connect_offered,
            ai::provider::ai_connect_start,
            ai::provider::ai_connect_poll,
            ai::provider::ai_connect_cancel,
            ai::provider::ai_disconnect,
            ai::chatgpt_oauth::chatgpt_token,
            ai::chatgpt_oauth::chatgpt_info,
            commands::watch_status,
            commands::watch_check_now,
            commands::watch_pause,
            commands::watch_open_main,
            commands::tray_task_take,
            commands::watch_set_enabled,
            commands::watch_set_interval,
            commands::watch_set_notify,
            commands::watch_request_notify_permission,
            commands::watch_set_profile,
            commands::watch_acknowledge,
            commands::watch_answer_gate,
            commands::watch_snooze,
            commands::watch_context,
            commands::watch_details,
            commands::watch_open_source,
            commands::watch_action_preview,
            commands::watch_action_apply,
            commands::watch_moved_aside,
            commands::watch_investigate,
            commands::watch_close_watch,
            commands::writeup_save,
            commands::daily_record_landing,
            commands::daily_record_score,
            commands::daily_record_fix,
            commands::daily_load,
            commands::daily_clear,
            commands::journal_append,
            commands::journal_read,
            commands::journal_export,
            commands::journal_clear,
            commands::remove_talos_data,
            commands::app_quit,
            commands::protection_watch,
            commands::protection_watch_folder,
            commands::protection_status,
            commands::protection_scan,
            commands::protection_cancel,
            commands::protection_update,
            commands::protection_action,
            commands::protection_process_preview,
            commands::protection_process_stop,
            commands::protection_reveal,
        ])
        .build(app_context());
    let app = match built {
        Ok(app) => app,
        Err(err) => {
            eprintln!("error while running tauri application: {err}");
            std::process::exit(1);
        }
    };
    app.run(|app, event| match event {
        // Apply the latest tray state after launch and other native callbacks have returned.
        RunEvent::MainEventsCleared => tray::flush_state(app),
        // The last window closing asks to exit with no code; the tray keeps the process.
        RunEvent::ExitRequested {
            code: None, api, ..
        } if watch::is_active(app) => {
            api.prevent_exit();
        }
        RunEvent::Reopen { .. } => tray::open_main_plain(app, OpenHow::Reopen),
        // `app.exit(0)` ends the process without unwinding the thread that holds a run folder.
        RunEvent::Exit => ai::provider::end_chat_at_exit(app),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn the_watch_flag_is_read_after_the_program_name() {
        assert!(watch_only(args(&["talos-desktop", "--watch"])));
        assert!(watch_only(args(&["talos-desktop", "other", "--watch"])));
        assert!(!watch_only(args(&["talos-desktop"])));
        assert!(!watch_only(args(&["--watch"])));
        assert!(!watch_only(args(&["talos-desktop", "--watch=1"])));
        assert!(!watch_only(Vec::new()));
    }

    #[test]
    fn a_watch_launch_hides_the_main_window_only_while_the_watch_is_on() {
        assert!(start_hidden(true, true));
        assert!(
            !start_hidden(true, false),
            "no window, no Dock icon and no tray item would be an invisible process"
        );
        assert!(!start_hidden(false, true));
        assert!(!start_hidden(false, false));
        // Active means enabled and licensed: a switched-on but unlicensed file is a normal launch.
        let unlicensed = watch::settings::WatchSettingsFile {
            enabled: true,
            licensed: false,
            ..watch::settings::WatchSettingsFile::default()
        };
        assert!(!start_hidden(true, watch::active(&unlicensed)));
        let licensed = watch::settings::WatchSettingsFile {
            licensed: true,
            ..unlicensed
        };
        assert!(start_hidden(true, watch::active(&licensed)));
    }
}
