use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{
    image::Image,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    ActivationPolicy, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

fn panel_position(
    icon_x: f64,
    icon_y: f64,
    icon_width: f64,
    icon_height: f64,
    scale: f64,
    bounds: (i32, i32, u32, u32),
) -> PhysicalPosition<i32> {
    let (left, top, area_width, area_height) = bounds;
    let width = (360.0 * scale).round() as i32;
    let height = (400.0 * scale).round() as i32;
    let right = left.saturating_add(area_width as i32);
    let bottom = top.saturating_add(area_height as i32);
    let x = (icon_x + icon_width / 2.0 - f64::from(width) / 2.0).round() as i32;
    let y = (icon_y + icon_height).round() as i32;
    PhysicalPosition::new(
        x.clamp(left, (right - width).max(left)),
        y.clamp(top, (bottom - height).max(top)),
    )
}

#[tauri::command]
pub fn open_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("today") {
        let _ = window.hide();
    }
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn hide_today_window(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("today") {
        let _ = window.hide();
    }
}

#[tauri::command]
pub fn quit_application(app: tauri::AppHandle) {
    app.exit(0);
}

/// Applies the user's Dock visibility choice to the running app.
///
/// `Accessory` keeps TimeWeave in the menu bar only, `Regular` restores the
/// normal Dock icon. Restoring the icon also has to activate the app,
/// otherwise macOS keeps the accessory state until the next user activation.
pub fn apply_dock_icon_visibility(app: &tauri::AppHandle, hidden: bool) -> Result<(), String> {
    let policy = if hidden {
        ActivationPolicy::Accessory
    } else {
        ActivationPolicy::Regular
    };
    app.set_activation_policy(policy)
        .map_err(|e| e.to_string())?;
    if !hidden {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
    Ok(())
}

/// Reads the stored Dock visibility choice. The icon is shown by default.
fn dock_icon_hidden(app: &tauri::App) -> bool {
    let database = app.state::<crate::db::Database>();
    let conn = match database.conn() {
        Ok(conn) => conn,
        Err(error) => {
            eprintln!("Failed to read the Dock icon preference: {error}");
            return false;
        }
    };
    match crate::repository::get_pref(&conn, crate::repository::PREF_DOCK_ICON_HIDDEN) {
        Ok(value) => value.map(|value| value == "true").unwrap_or(false),
        Err(error) => {
            eprintln!("Failed to read the Dock icon preference: {error}");
            false
        }
    }
}

pub fn setup(app: &mut tauri::App) -> tauri::Result<()> {
    // The Dock icon is visible unless the user explicitly hid it in settings.
    let hidden = dock_icon_hidden(app);
    if let Err(error) = apply_dock_icon_visibility(app.handle(), hidden) {
        eprintln!("Failed to apply the Dock icon preference: {error}");
    }
    let main = app.get_webview_window("main").expect("main window");
    let main_handle = main.clone();
    main.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = main_handle.hide();
        }
    });
    let today = WebviewWindowBuilder::new(
        app,
        "today",
        WebviewUrl::App("index.html?window=today".into()),
    )
    .title("今日任务")
    .inner_size(360.0, 400.0)
    .visible(false)
    .decorations(false)
    .transparent(true)
    .shadow(true)
    .resizable(false)
    .skip_taskbar(true)
    .build()?;
    let today_handle = today.clone();
    let last_blur = Arc::new(Mutex::new(None::<Instant>));
    let blur_time = last_blur.clone();
    today.on_window_event(move |event| {
        if matches!(event, WindowEvent::Focused(false))
            && today_handle.is_visible().unwrap_or(false)
        {
            if let Ok(mut time) = blur_time.lock() {
                *time = Some(Instant::now());
            }
            let _ = today_handle.hide();
        }
    });
    // Rasterize the circle and its two transparent cuts for the system template.
    let mut pixels = vec![0u8; 20 * 20 * 4];
    for y in 0..20 {
        for x in 0..20 {
            let mut coverage = 0;
            for sub_y in 0..4 {
                for sub_x in 0..4 {
                    let px = x as f64 + (sub_x as f64 + 0.5) / 4.0;
                    let py = y as f64 + (sub_y as f64 + 0.5) / 4.0;
                    let inside = (px - 10.0).powi(2) + (py - 10.0).powi(2) <= 64.0;
                    let diagonal = py + (px - 10.0) * 0.28;
                    if inside && (diagonal - 8.45).abs() >= 0.78
                        && (diagonal - 13.2).abs() >= 0.78
                    {
                        coverage += 1;
                    }
                }
            }
            pixels[(y * 20 + x) * 4 + 3] = (coverage * 255 / 16) as u8;
        }
    }
    TrayIconBuilder::with_id("timeweave-tray")
        .icon(Image::new_owned(pixels, 20, 20))
        .icon_as_template(true)
        .tooltip("TimeWeave")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                position,
                rect,
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(window) = tray.app_handle().get_webview_window("today") {
                    if window.is_visible().unwrap_or(false) {
                        let _ = window.hide();
                        return;
                    }
                    // Clicking the icon can first blur and hide the open window.
                    // Do not immediately reopen it for that same click.
                    if last_blur
                        .lock()
                        .ok()
                        .and_then(|time| *time)
                        .is_some_and(|time| time.elapsed() < Duration::from_millis(300))
                    {
                        return;
                    }
                    // Tauri's macOS monitor lookup passes coordinates to CoreGraphics,
                    // which expects logical points, while tray events are physical pixels.
                    // Test each display's scale and confirm that lookup returns that display.
                    let monitor = window.available_monitors().ok().and_then(|monitors| {
                        monitors.into_iter().find(|candidate| {
                            let scale = candidate.scale_factor();
                            window
                                .monitor_from_point(position.x / scale, position.y / scale)
                                .ok()
                                .flatten()
                                .is_some_and(|found| {
                                    found.position() == candidate.position()
                                        && (found.scale_factor() - scale).abs() < f64::EPSILON
                                })
                        })
                    });
                    if let Some(monitor) = monitor {
                        let area = monitor.work_area();
                        let scale = monitor.scale_factor();
                        let icon = rect.position.to_physical::<f64>(scale);
                        let size = rect.size.to_physical::<f64>(scale);
                        let target = panel_position(
                            icon.x,
                            icon.y,
                            size.width,
                            size.height,
                            scale,
                            (
                                area.position.x,
                                area.position.y,
                                area.size.width,
                                area.size.height,
                            ),
                        );
                        if let Err(error) = window.set_position(target) {
                            eprintln!("Failed to position today window: {error}");
                        }
                    } else {
                        // Even when monitor discovery fails, never leave the window centered.
                        let icon = rect.position.to_physical::<f64>(1.0);
                        let size = rect.size.to_physical::<f64>(1.0);
                        if let Err(error) = window.set_position(PhysicalPosition::new(
                            icon.x.round() as i32,
                            (icon.y + size.height).round() as i32,
                        )) {
                            eprintln!("Failed to position today window: {error}");
                        }
                    }
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::panel_position;
    #[test]
    fn positions_under_retina_icon_and_clamps_screen_edges() {
        assert_eq!(
            panel_position(1800.0, 0.0, 40.0, 50.0, 2.0, (0, 50, 2880, 1750)),
            (1460, 50).into()
        );
        assert_eq!(
            panel_position(2860.0, 0.0, 20.0, 50.0, 2.0, (0, 50, 2880, 1750)),
            (2160, 50).into()
        );
        assert_eq!(
            panel_position(-20.0, 0.0, 20.0, 25.0, 1.0, (-1920, 25, 1920, 1055)),
            (-360, 25).into()
        );
    }
}
