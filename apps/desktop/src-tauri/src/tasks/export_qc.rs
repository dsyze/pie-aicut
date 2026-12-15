//! Inspect only the first and last decoded video frames, including single-frame black tails.
use serde::{Deserialize, Serialize};

const FRAME_BYTES: usize = 160 * 90;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportQc {
    pub black_frames: Vec<String>,
    pub warnings: Vec<String>,
    pub checked: bool,
}

fn is_black(samples: &[u8]) -> bool {
    // Full-range 8-bit luma below 10% in at least 98% of the downsampled frame.
    !samples.is_empty() && samples.iter().filter(|&&v| v <= 25).count() * 100 >= samples.len() * 98
}

fn edge_is_black(path: &str, last: bool) -> Result<bool, String> {
    let mut cmd = crate::ffmpeg::ffmpeg_command()?;
    cmd.args(["-nostdin", "-v", "error"]);
    if last {
        cmd.args(["-sseof", "-1"]);
    }
    cmd.arg("-i")
        .arg(path)
        .args(["-map", "0:v:0", "-an", "-sn"]);
    if !last {
        cmd.args(["-frames:v", "1"]);
    }
    let output = cmd
        .args([
            "-vf",
            "scale=160:90:flags=area,format=gray",
            "-fps_mode",
            "passthrough",
            "-f",
            "rawvideo",
            "pipe:1",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success()
        || output.stdout.len() < FRAME_BYTES
        || output.stdout.len() % FRAME_BYTES != 0
    {
        return Err("FFmpeg 无法读取完整视频帧".into());
    }
    Ok(is_black(
        &output.stdout[output.stdout.len() - FRAME_BYTES..],
    ))
}

pub fn inspect_edges(path: &str) -> ExportQc {
    let mut result = ExportQc {
        black_frames: vec![],
        warnings: vec![],
        checked: true,
    };
    for (edge, label) in [("first", "首帧"), ("last", "尾帧")] {
        match edge_is_black(path, edge == "last") {
            Ok(true) => {
                result.black_frames.push(edge.to_string());
                result
                    .warnings
                    .push(format!("{label}接近全黑，请确认是否为预期淡变"));
            }
            Ok(false) => {}
            Err(e) => {
                result.checked = false;
                result.warnings.push(format!("{label}未完成检查：{e}"));
            }
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_threshold_is_inclusive() {
        let mut frame = [25; 100];
        frame[..2].fill(255);
        assert!(is_black(&frame));
        frame[2] = 26;
        assert!(!is_black(&frame));
        assert!(!is_black(&[]));
    }

    #[test]
    fn checks_edges_even_if_only_one_frame_is_black() {
        let Ok(mut cmd) = crate::ffmpeg::ffmpeg_command() else {
            return;
        };
        let file = std::env::temp_dir().join(format!("pie-qc-edges-{}.mkv", std::process::id()));
        let out = cmd
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=white:s=160x90:r=25:d=2",
                "-vf",
                "drawbox=color=black:t=fill:enable='eq(n,49)'",
                "-c:v",
                "ffv1",
                "-y",
            ])
            .arg(&file)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let qc = inspect_edges(file.to_str().unwrap());
        let _ = std::fs::remove_file(file);
        assert!(qc.checked, "{:?}", qc.warnings);
        assert_eq!(qc.black_frames, vec!["last"]);
    }
}
