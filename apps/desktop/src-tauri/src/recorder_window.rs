#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{
    window::Color, AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Size,
    WebviewUrl, WebviewWindowBuilder,
};

pub const RECORDER_BAR_LABEL: &str = "recorder-bar";
#[allow(dead_code)]
pub const RECORDER_HOTKEY_EVENT: &str = "pie-aicut://recorder-hotkey";
pub const RECORDER_IMPORT_BUNDLE_EVENT: &str = "pie-aicut://recorder-import-bundle";
pub const RECORDER_OPEN_PLUGINS_EVENT: &str = "pie-aicut://recorder-open-plugins";

const DEFAULT_WIDTH: f64 = 660.0;
const DEFAULT_HEIGHT: f64 = 84.0;
const BOTTOM_MARGIN_LOGICAL: f64 = 52.0;

#[derive(Debug, Clone, Copy)]
struct AnchorState {
    /// Bottom-center anchor in logical coordinates (on primary monitor).
    center_x: f64,
    bottom_y: f64,
}

fn anchor_state() -> &'static Mutex<Option<AnchorState>> {
    static STATE: OnceLock<Mutex<Option<AnchorState>>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(None))
}

#[cfg(target_os = "windows")]
mod win_hotkeys {
    use super::*;
    use std::thread;

    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_NOREPEAT: u32 = 0x4000;
    const VK_R: u32 = 0x52;
    const VK_P: u32 = 0x50;
    const VK_M: u32 = 0x4D;
    const WM_HOTKEY: u32 = 0x0312;
    const WM_QUIT: u32 = 0x0012;

    const HK_TOGGLE_RECORD: i32 = 101;
    const HK_TOGGLE_PAUSE: i32 = 102;
    const HK_ADD_MARKER: i32 = 103;

    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    struct Msg {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        pt: Point,
        l_private: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn RegisterHotKey(hwnd: isize, id: i32, fs_modifiers: u32, vk: u32) -> i32;
        fn UnregisterHotKey(hwnd: isize, id: i32) -> i32;
        fn GetMessageW(lp_msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
        fn PostThreadMessageW(thread_id: u32, msg: u32, w_param: usize, l_param: isize) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    static HOTKEY_RUNNING: AtomicBool = AtomicBool::new(false);
    static HOTKEY_THREAD_ID: AtomicU32 = AtomicU32::new(0);

    pub fn start(app: AppHandle) {
        if HOTKEY_RUNNING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let _ = thread::Builder::new()
            .name("pie-recorder-hotkeys".to_string())
            .spawn(move || unsafe {
                let tid = GetCurrentThreadId();
                HOTKEY_THREAD_ID.store(tid, Ordering::SeqCst);

                let mods = MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT;
                let r1 = RegisterHotKey(0, HK_TOGGLE_RECORD, mods, VK_R) != 0;
                let r2 = RegisterHotKey(0, HK_TOGGLE_PAUSE, mods, VK_P) != 0;
                let r3 = RegisterHotKey(0, HK_ADD_MARKER, mods, VK_M) != 0;

                if r1 || r2 || r3 {
                    let mut msg: Msg = std::mem::zeroed();
                    while GetMessageW(&mut msg, 0, 0, 0) > 0 {
                        if msg.message == WM_HOTKEY {
                            let action = match msg.w_param as i32 {
                                HK_TOGGLE_RECORD => Some("toggle-record"),
                                HK_TOGGLE_PAUSE => Some("toggle-pause"),
                                HK_ADD_MARKER => Some("add-marker"),
                                _ => None,
                            };
                            if let Some(act) = action {
                                let _ = app.emit(
                                    RECORDER_HOTKEY_EVENT,
                                    serde_json::json!({ "action": act }),
                                );
                            }
                        }
                    }
                }

                if r1 {
                    let _ = UnregisterHotKey(0, HK_TOGGLE_RECORD);
                }
                if r2 {
                    let _ = UnregisterHotKey(0, HK_TOGGLE_PAUSE);
                }
                if r3 {
                    let _ = UnregisterHotKey(0, HK_ADD_MARKER);
                }
                HOTKEY_THREAD_ID.store(0, Ordering::SeqCst);
                HOTKEY_RUNNING.store(false, Ordering::SeqCst);
            });
    }

    pub fn stop() {
        let tid = HOTKEY_THREAD_ID.load(Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, 0, 0);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_hotkeys {
    use super::*;
    pub fn start(_app: AppHandle) {}
    pub fn stop() {}
}

pub fn stop_global_hotkeys() {
    win_hotkeys::stop();
}

fn compute_primary_bottom_anchor(app: &AppHandle) -> AnchorState {
    if let Ok(Some(mon)) = app.primary_monitor() {
        let scale = mon.scale_factor().max(0.5);
        let work = mon.work_area();
        let x = work.position.x as f64 / scale;
        let y = work.position.y as f64 / scale;
        let w = work.size.width as f64 / scale;
        let h = work.size.height as f64 / scale;
        return AnchorState {
            center_x: x + w / 2.0,
            bottom_y: y + h - BOTTOM_MARGIN_LOGICAL,
        };
    }
    AnchorState {
        center_x: 960.0,
        bottom_y: 980.0,
    }
}

fn update_anchor_from_window(win: &tauri::WebviewWindow) {
    let Ok(scale) = win.scale_factor() else {
        return;
    };
    let scale = scale.max(0.5);
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let Ok(size) = win.outer_size() else {
        return;
    };
    let lx = pos.x as f64 / scale;
    let ly = pos.y as f64 / scale;
    let lw = size.width as f64 / scale;
    let lh = size.height as f64 / scale;
    if let Ok(mut guard) = anchor_state().lock() {
        *guard = Some(AnchorState {
            center_x: lx + lw / 2.0,
            bottom_y: ly + lh,
        });
    }
}

#[cfg(target_os = "windows")]
fn clear_windows_dwm_frame(win: &tauri::WebviewWindow) {
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_DONOTROUND: u32 = 1;
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_COLOR_NONE: u32 = 0xFFFFFFFE;

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            dw_attribute: u32,
            pv_attribute: *const std::ffi::c_void,
            cb_attribute: u32,
        ) -> i32;
    }

    if let Ok(hwnd) = win.hwnd() {
        let raw = hwnd.0 as isize;
        let corner = DWMWCP_DONOTROUND;
        let no_border = DWMWA_COLOR_NONE;
        unsafe {
            let _ = DwmSetWindowAttribute(
                raw,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &corner as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                raw,
                DWMWA_BORDER_COLOR,
                &no_border as *const u32 as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn clear_windows_dwm_frame(_win: &tauri::WebviewWindow) {}

#[tauri::command]
pub async fn recorder_bar_open(app: AppHandle) -> Result<(), String> {
    win_hotkeys::start(app.clone());

    if let Some(existing) = app.get_webview_window(RECORDER_BAR_LABEL) {
        clear_windows_dwm_frame(&existing);
        let _ = existing.set_background_color(Some(Color(0, 0, 0, 0)));
        let _ = existing.set_content_protected(true);
        let _ = existing.set_always_on_top(true);
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let anchor = compute_primary_bottom_anchor(&app);
    if let Ok(mut guard) = anchor_state().lock() {
        *guard = Some(anchor);
    }

    let init_x = (anchor.center_x - DEFAULT_WIDTH / 2.0).max(8.0);
    let init_y = (anchor.bottom_y - DEFAULT_HEIGHT).max(8.0);

    let win = WebviewWindowBuilder::new(
        &app,
        RECORDER_BAR_LABEL,
        WebviewUrl::App("index.html?mode=recorder-bar".into()),
    )
    .title("Pie Recorder")
    .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
    .position(init_x, init_y)
    .decorations(false)
    .transparent(true)
    .background_color(Color(0, 0, 0, 0))
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .content_protected(true)
    .visible_on_all_workspaces(true)
    .visible(true)
    .focused(true)
    .build()
    .map_err(|e| format!("创建独立录制悬浮条窗口失败: {e}"))?;

    clear_windows_dwm_frame(&win);
    let _ = win.set_content_protected(true);
    Ok(())
}

#[tauri::command]
pub async fn recorder_bar_close(app: AppHandle) -> Result<(), String> {
    win_hotkeys::stop();
    if let Some(win) = app.get_webview_window(RECORDER_BAR_LABEL) {
        let _ = win.close();
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn atomic_move_resize_window(
    win: &tauri::WebviewWindow,
    phys_x: i32,
    phys_y: i32,
    phys_w: i32,
    phys_h: i32,
) -> bool {
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowPos(
            hwnd: isize,
            hwnd_insert_after: isize,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            u_flags: u32,
        ) -> i32;
    }

    if let Ok(hwnd) = win.hwnd() {
        let raw = hwnd.0 as isize;
        unsafe {
            return SetWindowPos(
                raw,
                0,
                phys_x,
                phys_y,
                phys_w,
                phys_h,
                SWP_NOZORDER | SWP_NOACTIVATE,
            ) != 0;
        }
    }
    false
}

#[tauri::command]
pub async fn recorder_bar_resize(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let Some(win) = app.get_webview_window(RECORDER_BAR_LABEL) else {
        return Ok(());
    };
    let target_w = width.clamp(220.0, 960.0);
    let target_h = height.clamp(56.0, 620.0);

    #[cfg(target_os = "windows")]
    {
        if let (Ok(scale), Ok(pos), Ok(size)) =
            (win.scale_factor(), win.outer_position(), win.outer_size())
        {
            let scale = scale.max(0.5);
            let phys_w = (target_w * scale).round() as i32;
            let phys_h = (target_h * scale).round() as i32;
            let center_x = pos.x + (size.width as i32) / 2;
            let bottom_y = pos.y + (size.height as i32);
            let phys_x = (center_x - phys_w / 2).max(8);
            let phys_y = (bottom_y - phys_h).max(8);

            if pos.x == phys_x
                && pos.y == phys_y
                && size.width as i32 == phys_w
                && size.height as i32 == phys_h
            {
                return Ok(());
            }

            if atomic_move_resize_window(&win, phys_x, phys_y, phys_w, phys_h) {
                return Ok(());
            }
        }
    }

    // Fallback for non-Windows platforms
    update_anchor_from_window(&win);
    let anchor = anchor_state()
        .lock()
        .ok()
        .and_then(|g| *g)
        .unwrap_or_else(|| compute_primary_bottom_anchor(&app));

    let next_x = (anchor.center_x - target_w / 2.0).max(8.0);
    let next_y = (anchor.bottom_y - target_h).max(8.0);

    let _ = win.set_size(Size::Logical(LogicalSize::new(target_w, target_h)));
    let _ = win.set_position(Position::Logical(LogicalPosition::new(next_x, next_y)));
    Ok(())
}

#[tauri::command]
pub async fn recorder_bar_minimize_main(app: AppHandle) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.minimize();
    }
    Ok(())
}

#[tauri::command]
pub async fn recorder_bar_restore_main(app: AppHandle) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub async fn recorder_bar_request_import(app: AppHandle, bundle_path: String) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        let _ = main_win.emit(
            RECORDER_IMPORT_BUNDLE_EVENT,
            serde_json::json!({ "bundlePath": bundle_path }),
        );
    }
    win_hotkeys::stop();
    if let Some(bar) = app.get_webview_window(RECORDER_BAR_LABEL) {
        let _ = bar.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn recorder_bar_open_plugins(app: AppHandle) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
        let _ = main_win.emit(RECORDER_OPEN_PLUGINS_EVENT, serde_json::json!({}));
    }
    win_hotkeys::stop();
    if let Some(bar) = app.get_webview_window(RECORDER_BAR_LABEL) {
        let _ = bar.close();
    }
    Ok(())
}

#[tauri::command]
pub async fn pick_directory(initial_dir: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || pick_directory_blocking(initial_dir))
        .await
        .map_err(|e| format!("打开目录选择器失败: {e}"))?
}

fn pick_directory_blocking(initial_dir: Option<String>) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let init_escaped = initial_dir
            .unwrap_or_default()
            .replace('\'', "''");
        let script = format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
             Add-Type -AssemblyName System.Windows.Forms; \
             $dlg = New-Object System.Windows.Forms.FolderBrowserDialog; \
             $dlg.Description = '选择录制输出目录'; \
             $dlg.ShowNewFolderButton = $true; \
             if ('{init_escaped}' -and (Test-Path -LiteralPath '{init_escaped}')) {{ $dlg.SelectedPath = '{init_escaped}' }}; \
             if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::Out.Write($dlg.SelectedPath) }}"
        );
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("启动目录选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(chosen));
    }
    #[cfg(target_os = "macos")]
    {
        let script = if let Some(dir) = initial_dir
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && std::path::Path::new(s).is_dir())
        {
            let escaped = dir.replace('\\', "\\\\").replace('"', "\\\"");
            format!(
                "POSIX path of (choose folder with prompt \"选择录制输出目录\" default location (POSIX file \"{escaped}\"))"
            )
        } else {
            "POSIX path of (choose folder with prompt \"选择录制输出目录\")".to_string()
        };
        let out = std::process::Command::new("osascript")
            .args(["-e", &script])
            .output()
            .map_err(|e| format!("启动目录选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(chosen));
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = initial_dir;
        let out = std::process::Command::new("zenity")
            .args(["--file-selection", "--directory", "--title=选择录制输出目录"])
            .output()
            .map_err(|e| format!("启动目录选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        Ok(Some(chosen))
    }
}
