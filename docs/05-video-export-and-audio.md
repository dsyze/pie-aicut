# 05 · 离线确定性高速导出与音频质检管线

把 13 分钟 1080p 视频的渲染时间从 Remotion 的 **4–8 小时** 压到 **2–3 分钟**，核心在于**彻底抛弃无头浏览器截屏与 DOM 重排**，改为 **WebGPU 离屏确定性步进 + Rust 零拷贝管道 + FFmpeg 硬件编码**。

---

## 1. 视频离线导出管线架构

```text
[前端 WebGPU 引擎]                          [Rust 后端 export.rs]                     [FFmpeg 子进程]
  for frame in 0..N:
    1. evaluateSceneAt(t = frame/fps)
    2. WebGPU Pass 0..4 → OffscreenTex
    3. Overlay Canvas2D (文字/HUD) → Tex
    4. GPU Composite Pass → RGBA8 Tex
    5. copyTextureToBuffer (双缓冲 Ring)
    6. mapAsync(frame N-1) ──(Binary WS)──▶ 零拷贝接收 8.29MB 帧 ──(stdin pipe)──▶ -f rawvideo -pix_fmt rgba
                                                                                    -c:v h264_nvenc / libx264
                                                                                    -pix_fmt yuv420p
                                                                                    → out/video-only.mp4
```

### 关键性能优化设计
1. **GPU / 传输双缓冲流水线（Double-Buffered Readback Ring）**：
   - WebGPU 分配 2–3 个 `MAP_READ | COPY_DST` Staging Buffer；
   - 当 GPU 正在渲染第 `N` 帧时，CPU 同时通过 `mapAsync` 读取第 `N-1` 帧的 RGBA 字节并推入本地 `127.0.0.1` 二进制 Socket，避免 `device.queue.onSubmittedWorkDone()` 同步停顿。
2. **智能编码器探测（`ffmpeg.rs`）**：
   - 自动检测系统可用的硬件编码器并按优先级排序：
     1. Windows NVIDIA：**`h264_nvenc`**（`-preset p5 -cq 18 -rc vbr`）
     2. macOS Apple Silicon：**`h264_videotoolbox`**（`-b:v 16M` / `-q:v 68`）
     3. Windows AMD / Intel：`h264_amf` / `h264_qsv`
     4. 通用高质量软件兜底：**`libx264`**（`-crf 16 -preset medium`）
   - 同步支持导出 **4K (3840×2160)**、**1080p 16:9**、**1080×1920 抖音 9:16 竖屏** 与 **单帧高清 PNG 封面**（16:9 / 4:3 / 3:4 / 9:16 一键全套出图！）。
3. **断点容错与进度反馈**：
   - 实时计算已渲染帧数、当前 fps、剩余时间（ETA）并回传 UI 进度条；支持随时点击「取消导出」安全关闭 FFmpeg 进程并清理临时文件。
   - `export_status` 的 `perf.videoSeekMsAvg` 是每个实际渲染帧用于准备视频画面的平均毫秒数，含取帧、校验与重试，计入 `renderMsAvg`。`readbackMsAvg` 和 `uploadMsAvg` 分别记录画面读回和发送给编码管线时的等待。

---

### 导出可靠性

- **逐帧核对**：每一帧都读取解码器当前画面的时间戳，与目标帧号比对。不符时先重新定位，再跳开重取，最后重开解码器；仍不对就让导出失败并指出帧号和素材，不产出带错帧的成片。
- **防止睡眠**：编码和混音期间阻止系统自动睡眠与熄屏（Windows 用电源请求，macOS 用 `caffeinate`），结束约 10 秒后放开。手动睡眠、合盖不受影响。
- **中断恢复**：重新启动后自动打开上次的工程，并提示被中断的导出。上次恢复没有完成的工程会跳过一次，避免反复崩溃。

## 2. 多轨音频精准混音与响度标准化（全 Rust + FFmpeg）

视频画面流导出完毕后，Rust 后端自动根据 `project.mappie.json` 中各场的精确起止秒数（`voiceFromSec`、`voiceEndSec`）构建一条 FFmpeg `filter_complex` 完成音频母带合成，**绝不依赖浏览器 `AudioContext` 实时录制**（避免音频爆音或采样率漂移）：

1. **旁白拼装轨**：每场 `S01.mp3 .. Snn.mp3` 按精确毫秒偏移（`adelay`）拼成一条连续无损旁白母轨；
2. **BGM 智能压低（Envelope Ducking）**：根据每段旁白的起止窗口自动生成分段线性包络——旁白播放期间平滑压低至 `duckGain`（如 `0.32`），场间停顿自动平滑抬起至 `openGain`（如 `0.65`），片尾 2 秒淡出；
3. **两遍响度标准化（Two-Pass Loudnorm）**：
   - 先测量混音后的 Integrated LUFS 与 True Peak；
   - 按目标响度（默认 **`-14.0 LUFS`**，真峰值 **`<= -1.5 dBTP`**）施加精确增益 + 轻柔软限幅（`alimiter`），确保 B 站、抖音、YouTube 播放响度一致且零削波；
4. **最终封装**：将 `video-only.mp4`（`-c:v copy` 零重编码）与混音后的 `AAC 320k` 音轨合成为最终成品 `final.mp4`，并支持顺手导出**无 BGM 纯旁白版**（方便抖音/视频号端内配热门 BGM！）。

---

## 3. 内置纯 Rust 音频质检（移植 `mappie-toolkit` 实战避坑能力）

不再需要安装 Python / NumPy / SciPy，直接用 Rust（`symphonia` + `rustfft`）内置两项创作者高频刚需工具：

1. **毫秒级哨音 / 短促纯音伪影检测（移植 `whistle.py`）**：
   - 对用户导入的每段 AI 配音（如 Fish Speech / CosyVoice 输出）执行 STFT 频谱分析，自动扫描 `1.2–2.2 kHz` 无基频能量聚集尖峰与 `~0.1s` 单频尖叫；
   - 在时间轴对应波形上直接标出红色感叹号，点击即可跳到对应 0.5 秒试听复核。
2. **多音字高亮预检（内置 `polyphones.tsv` 词库）**：
   - 在脚本编辑面板里，自动标黄历史/军事常见多音字（如「重九」「滦州」「瑞澂」「单于」），方便创作者在送去配音前提前检查。
