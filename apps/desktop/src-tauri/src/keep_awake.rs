//! Stops the computer from idling to sleep while a `KeepAwake` guard is alive.
//!
//! The display is kept on as well: with it off, the webview counts as hidden and stops presenting
//! video frames. Sleeping on purpose (power button, lid, Start menu) is not blocked.

use std::time::Duration;

/// An export is two jobs, encoding then audio muxing. Letting go late covers the gap between them.
const RELEASE_DELAY: Duration = Duration::from_secs(10);

pub struct KeepAwake(Option<imp::Request>);

impl KeepAwake {
    pub fn new() -> Self {
        Self(imp::Request::new())
    }
}

impl Drop for KeepAwake {
    fn drop(&mut self) {
        if let Some(request) = self.0.take() {
            std::thread::spawn(move || {
                std::thread::sleep(RELEASE_DELAY);
                drop(request);
            });
        }
    }
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;

    const POWER_REQUEST_CONTEXT_VERSION: u32 = 0;
    const POWER_REQUEST_CONTEXT_SIMPLE_STRING: u32 = 1;
    const DISPLAY_REQUIRED: i32 = 0;
    const SYSTEM_REQUIRED: i32 = 1;

    /// `REASON_CONTEXT`; the union is sized for its larger `Detailed` variant.
    #[repr(C)]
    struct ReasonContext {
        version: u32,
        flags: u32,
        reason: *const u16,
        _detailed: [usize; 2],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn PowerCreateRequest(context: *const ReasonContext) -> *mut c_void;
        fn PowerSetRequest(request: *mut c_void, kind: i32) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    pub struct Request(*mut c_void);

    // SAFETY: a power request is a process-wide kernel handle with no thread affinity.
    unsafe impl Send for Request {}
    unsafe impl Sync for Request {}

    impl Request {
        pub fn new() -> Option<Self> {
            let reason: Vec<u16> = "Pie AICut is exporting a video\0".encode_utf16().collect();
            let context = ReasonContext {
                version: POWER_REQUEST_CONTEXT_VERSION,
                flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
                reason: reason.as_ptr(),
                _detailed: [0; 2],
            };
            // SAFETY: `context` and the string it points to outlive the call, which copies them.
            let handle = unsafe { PowerCreateRequest(&context) };
            if handle.is_null() || handle as isize == -1 {
                return None;
            }
            let request = Self(handle);
            // SAFETY: `handle` was just created and is owned by `request`.
            let ok = unsafe {
                PowerSetRequest(handle, SYSTEM_REQUIRED) != 0
                    && PowerSetRequest(handle, DISPLAY_REQUIRED) != 0
            };
            ok.then_some(request)
        }
    }

    impl Drop for Request {
        fn drop(&mut self) {
            // SAFETY: closing the handle we own also clears its requests.
            unsafe { CloseHandle(self.0) };
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::process::{Child, Command};

    pub struct Request(Child);

    impl Request {
        pub fn new() -> Option<Self> {
            // `-w` ends caffeinate with this process even if it is killed before the guard drops.
            Command::new("/usr/bin/caffeinate")
                .args(["-d", "-i", "-w", &std::process::id().to_string()])
                .spawn()
                .ok()
                .map(Self)
        }
    }

    impl Drop for Request {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub struct Request;

    impl Request {
        pub fn new() -> Option<Self> {
            None
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::imp::Request;
    use std::ffi::c_void;

    #[link(name = "powrprof")]
    extern "system" {
        fn CallNtPowerInformation(
            level: i32,
            input: *const c_void,
            input_len: u32,
            output: *mut u32,
            output_len: u32,
        ) -> i32;
    }

    /// `ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED` bits currently in force system-wide.
    fn required_bits() -> u32 {
        const SYSTEM_EXECUTION_STATE: i32 = 16;
        let mut state = 0u32;
        let status = unsafe {
            CallNtPowerInformation(SYSTEM_EXECUTION_STATE, std::ptr::null(), 0, &mut state, 4)
        };
        assert_eq!(status, 0);
        state & 0b11
    }

    #[test]
    fn request_keeps_system_and_display_awake() {
        let request = Request::new().expect("power request");
        assert_eq!(required_bits(), 0b11);
        drop(request);
    }
}
