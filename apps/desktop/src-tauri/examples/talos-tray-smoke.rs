//! Opt-in native tray QA. Shows a temporary menu bar item without loading user watch settings.
//! Run: CARGO_TARGET_DIR=target-check cargo run --example talos-tray-smoke -- --run

use std::sync::{PoisonError, mpsc};
use std::time::Duration;

use objc2::MainThreadMarker;
use talos_desktop_lib::tray::{self, TrayState};
use talos_desktop_lib::watch::{Rating, WatchState};
use tauri::{AppHandle, Manager, RunEvent};

fn check(app: &AppHandle, expected: Option<Rating>) -> Result<(), String> {
    let (sender, receiver) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let tray = handle.tray_by_id(tray::TRAY_ID);
        let rating = *handle
            .state::<TrayState>()
            .shown_rating
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let valid_rect = tray.as_ref().is_none_or(|tray| {
            tray.rect().ok().flatten().is_some_and(|rect| {
                let size = rect.size.to_logical::<f64>(1.0);
                size.width > 0.0 && size.width <= 200.0 && size.height > 0.0 && size.height <= 200.0
            })
        });
        let valid_image = tray.as_ref().is_none_or(|tray| {
            tray.with_inner_tray_icon(|tray| {
                let Some(mtm) = MainThreadMarker::new() else {
                    return false;
                };
                tray.ns_status_item()
                    .and_then(|item| item.button(mtm))
                    .and_then(|button| button.image())
                    .is_some_and(|image| {
                        image.isTemplate()
                            && image.size() == objc2_foundation::NSSize::new(18.0, 18.0)
                    })
            })
            .unwrap_or(false)
        });
        let _ = sender.send((tray.is_some(), rating, valid_rect, valid_image));
    })
    .map_err(|error| error.to_string())?;
    let (exists, rating, valid_rect, valid_image) =
        receiver
            .recv_timeout(Duration::from_secs(5))
            .map_err(|error| format!("main thread stopped responding: {error}"))?;
    if exists != expected.is_some() || rating != expected || !valid_rect || !valid_image {
        return Err(format!(
            "tray mismatch: expected {expected:?}, present {exists}, rating {rating:?}, valid rect {valid_rect}, valid image {valid_image}"
        ));
    }
    Ok(())
}

fn exercise(app: &AppHandle) -> Result<(), String> {
    let mut state = WatchState {
        enabled: true,
        licensed: true,
        first_run: false,
        ..WatchState::default()
    };
    for rating in [Rating::Calm, Rating::KeepAnEye, Rating::ActNow] {
        state.rating = rating;
        // A burst must keep the final state and leave the main thread responsive.
        for _ in 0..100 {
            tray::set_state(app, &state);
        }
        std::thread::sleep(Duration::from_millis(250));
        check(app, Some(rating))?;
    }
    state.enabled = false;
    tray::set_state(app, &state);
    std::thread::sleep(Duration::from_millis(250));
    check(app, None)?;
    state.enabled = true;
    tray::set_state(app, &state);
    std::thread::sleep(Duration::from_millis(250));
    check(app, Some(Rating::ActNow))?;
    state.licensed = false;
    tray::set_state(app, &state);
    std::thread::sleep(Duration::from_millis(250));
    check(app, None)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().skip(1).collect::<Vec<_>>() != ["--run"] {
        return Err("usage: talos-tray-smoke --run".into());
    }
    let mut context = talos_desktop_lib::app_context();
    context.config_mut().identifier = "si.taloslabs.tray-smoke".into();
    context.config_mut().app.windows.clear();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(TrayState::default())
        .setup(|app| {
            // Match production: the first publication happens during setup.
            tray::set_state(
                app.handle(),
                &WatchState {
                    enabled: true,
                    licensed: true,
                    ..WatchState::default()
                },
            );
            if app.tray_by_id(tray::TRAY_ID).is_some() {
                return Err("tray created inside the launch callback".into());
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                // An external-thread deadline still fires if AppKit blocks the main thread.
                let outcome = exercise(&handle);
                match outcome {
                    Ok(()) => {
                        println!("Native tray launch, update bursts, geometry, removal and rebuild passed.");
                        handle.exit(0);
                    }
                    Err(error) => {
                        eprintln!("{error}");
                        std::process::exit(1);
                    }
                }
            });
            Ok(())
        })
        .build(context)?;
    app.run(|app, event| {
        if let RunEvent::MainEventsCleared = event {
            tray::flush_state(app);
        }
    });
    Ok(())
}
