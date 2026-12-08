# Pie AICut — Local AI Agent API Contract

> **实时自描述契约**：本接口文档由运行中的 Pie AICut 通过 `GET /api/contract`（或 `GET /llms.txt`）直接下发，严格对应当前版本。
>
> **核心理念**：
> 1. **零人工搬运**：不要要求人类复制粘贴备注，直接通过本机端口读备注、检视画面/视频/音频、打补丁改片并标绿待验。
> 2. **工程归属 Agent 工作目录**：项目 JSON 与单项目音视频素材留在你的工作目录，通过 `project_open_file` 直读，Pie AICut 绝不囤积媒体副本。
> 3. **按自身模态按需取料**：依据自身是否支持原生视频 / 音频 / 图像 / 纯文本，从下方 L0–L3 与音频工具中择优调用。
> 4. **优先参考官方预设模板**：在创作编排、节奏设计、实拍/口播去 NG 剪辑或视听包装时，**如果你没有非常清晰的更好做法，请优先参考官方预设模板**——先调用 `assets_list(kind="template")` 查看可用示例模板，或直接通过 `load_template` 加载对应场景模板，沿用其已验证的画幅安全区、主题 Token、组件搭配与音效节奏，再替换为你的素材与文案。

---

## 1. 服务发现与协议入口

- **运行状态发现文件**：`~/.pie-aicut/bridge.json`（Windows: `%USERPROFILE%\.pie-aicut\bridge.json`）
- **默认地址**：`http://127.0.0.1:17420`（Web 开发预览态为 `http://127.0.0.1:5176`）
- **实时契约端点**：`GET http://127.0.0.1:<port>/api/contract`（或 `/llms.txt`）
- **MCP JSON-RPC 2.0 端点**：`POST http://127.0.0.1:<port>/mcp`（内置 30 个核心工具 + 已安装伴生插件动态注册的 `plugin__*` 工具）
- **REST 快捷端点**：`http://127.0.0.1:<port>/api/*`

---

## 2. 按自身 AI 模态选择检视工具（推荐策略）

| 你的能力模态 | 优先调用 | 说明 |
|---|---|---|
| **长原始素材 / 口播扫片（优先本地 Qwen2.5-VL）** | `media_index_visual`<br>`media_analyze_talking_head` | 先查 `studio_health` 中的 `environment.localAi.vlm.ready`；就绪时优先调用内置本地 `Qwen2.5-VL (llama.cpp)` 完成 2×2 关键帧抽帧与结构化视觉打标（带磁盘缓存、极省 token），无需手动 ffmpeg 抽帧硬看 |
| **L3 原生视频+音频（如 Gemini）** | `render_preview_clip` | 导出 3–10s 轻量 H.264+AAC MP4（落盘自动清理临时目录），直接看运镜节奏、转场、音画同步 |
| **音频原生听觉模态** | `render_audio_clip` | 切片混音 `[startSec, endSec]` 输出 WAV，直接听语速、停顿、BGM 平衡 |
| **L1/L2 仅图像模态** | `render_frame_at`（单帧）<br>`render_strip`（2–12 帧拼图） | 单帧精确看布局与红框；多帧拼图看转场与运镜轨迹 |
| **L0 纯文本 / 无视觉 / 外挂视觉** | `layout_dump` + `audio_qc_check`<br>以及 `output="path"` | `layout_dump` 给全量边界框/重叠 IoU/出界告警；`audio_qc_check` 给响度/削波/哨音/静音 JSON；传 `output="path"` 可把图片落盘交外挂工具读 |

---

## 3. 接口总览（30 项核心 MCP 工具 ↔ REST 路由 + 动态插件扩展）

| MCP Tool (`POST /mcp`) | 等价 REST 接口 | 参数说明 | 返回内容 |
|---|---|---|---|
| — | `GET /api/contract`<br>`GET /llms.txt`<br>`GET /`（桌面端） | 无 | 本文档（`text/markdown; charset=utf-8`） |
| `studio_health` | `GET /api/health`（支持 `?refresh=1`） | `refresh`（可选布尔值，装完 FFmpeg 后传 `true` / `?refresh=1` 可免重启强制重探） | 工程 ID/标题、场次数、总时长、播放头、画幅、待改备注数、碰撞数，以及 `environment` 运行环境诊断（FFmpeg/FFprobe 路径、编码器、渲染后端，以及 `localAi` 内置 Qwen2.5-VL / whisper.cpp / Kokoro 就绪状态与推荐工具） |
| `project_open_file` | `POST /api/project/open` | `{ "path": "D:/videos/ep01/project.mappie.json" }` | 按路径直读外部工作目录工程并建立热重载关联（零媒体拷贝） |
| `review_list_notes` | `GET /api/review/notes?status=open` | `status`: `"open" \| "resolved" \| "approved" \| "all"`（默认 `"open"`） | 审片备注数组（含时间码、场次、字幕摘要、`regionBox`、状态） |
| `project_get_context` | `GET /api/project/context?t=10&sceneId=S01` | `timeSec`（REST `t`）或 `sceneId` | 场次配置、镜头关键帧、可见地名、路线、阵营与时间窗 |
| `layout_dump` | `GET /api/layout?t=10&aspect=16:9&width=1920` | `timeSec`（REST `t`）、`aspect`、`width` | **L0 无视觉布局报告**：所有动效卡/视频层/字幕/地名像素与归一化边界框、重叠 IoU、出界告警与画布占比 |
| `render_frame_at` | `GET /api/frame?t=10&noteId=r-001&output=inline&format=png` | `timeSec`（必填）、`noteId`（叠红框）、`aspect`、`width`（默认 1280）、`output`: `"inline" \| "path"` | **L1 单帧检视**：`output="inline"` 返回 MCP 图片块 / JSON base64（REST `format=png` 返回二进制）；`output="path"` 落盘至 `<tmpdir>/pie-aicut-inspect/` 返回 `filePath` |
| `render_strip` | `GET /api/strip?start=0&end=10&count=4&output=inline&format=png` | `startSec`、`endSec`、`count`（2–12，默认 4）、`aspect`、`output`: `"inline" \| "path"` | **L2 多帧拼图**：2 列带时间码分镜联系表 PNG（支持内联或 `output="path"` 落盘） |
| `render_preview_clip` | `GET/POST /api/preview/clip?start=0&end=4&fps=15&width=960&withAudio=true&format=mp4` | `startSec`、`endSec`（单次最长 15s）、`fps`（5–30，默认 15）、`width`（320–1280，默认 960）、`aspect`、`withAudio`（默认 `true`） | **L3 4D 预览短片**：自动清理临时目录中的轻量 H.264+AAC MP4 路径 `{ filePath, durationSec, fps, width, height, hasAudio, hasSourceAudio, bytes }`（REST `format=mp4` 直出二进制流） |
| `render_audio_clip` | `GET/POST /api/preview/audio?start=0&end=5&sampleRate=24000&format=wav` | `startSec`、`endSec`（最长 30s）、`sampleRate`（8000–48000，默认 24000） | **音频模态审听切片**：混音裁切后的 16-bit PCM WAV 路径 `{ filePath, durationSec, hasSourceAudio, activeTracks, bytes }`（REST `format=wav` 直出二进制流） |
| `audio_qc_check` | `GET /api/qc/audio?start=0&end=30` | `startSec`、`endSec`（可选时间窗） | **非听觉结构化音频体检**：每条音轨 RMS/Peak dBFS、削波点、1.2–2.2kHz 哨音、长静音空洞，以及缺失音轨、字幕超长漂移与多音字告警 |
| `qc_check` | `GET /api/qc?t=10` | `timeSec`（可选，REST `t`） | `{ collisionCount, polyphoneCount, highRiskCount, polyphones }` |
| `project_apply_patch` | `POST /api/project/patch` | JSON Body: `{ "ops": ProjectPatchOp[], "summary"?: string }` | `{ ok, appliedCount, collisionCount, summary }`（自动进 `Ctrl+Z` 撤销栈，失败返 Zod 明细） |
| `review_mark_resolved` | `POST /api/review/notes/{noteId}/resolve` | `noteId`、`reply`、`status`（默认 `"resolved"`，可选 `"open" \| "approved"`） | 更新后的 `ReviewNote`（时间轴旗标变绿待人类验收） |
| `project_export_v2` | `GET /api/project/v2` | 无 | Schema v2 多轨对象与已求值的 DAG 时间轴 |
| `assets_list` | `GET /api/assets?kind=&source=&q=` | `kind`（7 类资产）、`source`（`official\|local\|community`）、`q` | `{ count, assets: AssetRecord[] }`（含 `asset://` URI 与 `paramsSchema`） |
| `assets_install` | `POST /api/assets/install` | `{ source?: "official"\|"community", namespace?, manifest, downloadUrl?, sha256? }` | 安装后的 `AssetRecord`（写入 `~/.pie-aicut/assets/` 并执行 SHA-256 校验） |
| `assets_create_local` | `POST /api/assets/local` | `{ manifest, files?: Array<{ name, content }> }`（兼容扁平 `{ id, name, kind, ... }`） | 在 `~/.pie-aicut/assets/local/<id>/` 创建跨项目可复用资产 |
| `icons_search` | `GET /api/icons?q=&category=&style=&limit=15` | `q`（中英文关键词，如 `"芯片"` / `"cpu"` / `"战争"`）、`category`、`style`（`all\|stroke\|fill`）、`limit`（1–50） | **内置 1,641 枚 SVG 矢量图标检索**（Lucide 线性 ISC + CC0 实心徽章），仅返回精简 `{ id, category, style, pack, license }`，不占上下文 |
| `sfx_search` | `GET /api/sfx?q=&category=&source=&limit=15` | `q`（中英文关键词，如 `"转场"` / `"故障"` / `"敲黑板"` / `"拔剑"` / `"掌声"` / `"whoosh"`）、`category`（`transition\|ui\|accent\|documentary\|data\|glitch\|comedy\|foley`）、`source`（`all\|builtin-dsp\|local-file`）、`limit`（1–200） | **内置 84 组确定性 DSP 音效（CC0-1.0）+ 音频文件音效检索**（用户导入 `asset://local/...` 与从官方/社区资产源安装的录音音效包 `asset://official|community/...`，均归入 `source=local-file`），返回 `{ id, name, category, durationSec, defaultVolume, source, origin?, license, attribution?, description }`；`attribution` 非空时交付前需在片尾或简介署名，支持挂在卡片/贴纸/转场或字幕关键词打点 |
| `media_probe` | `GET/POST /api/media/probe?path=` | `path`（本地绝对路径或相对当前工程目录的路径） | **输入素材探测（`ffprobe`）**：返回 `{ exists, bytes, formatName, durationSec, bitrateKbps, hasVideo, width, height, fps, videoCodec, pixelFormat, rotationDeg, hasAudio, audioCodec, audioSampleRate, audioChannels }` |
| `media_detect_silences` | `GET/POST /api/media/silences?path=` | `path`、`thresholdDb`（默认 `-38`）、`minSilenceSec`（默认 `0.45`）、`keepPaddingSec`（默认 `0.10`） | **长口播气口/静音快扫**：支持直接对 30 分钟+ MP4/MOV/音频 1–2 秒扫描，返回 `{ durationSec, silences, speechSegments, keptSpeechSec, trimRatio }` |
| `media_transcribe` | `GET/POST /api/media/transcribe?path=` | `path`、`subtitlePath`（可选外挂 `.srt/.vtt/.json`）、`language`、`model`（默认 `"base"`）、`forceTranscribe` | **带时间戳文字稿引擎（带磁盘缓存）**：优先秒读同目录 `.srt/.vtt/.whisper.json`，无外挂则优先调用内置免 Python 原生 `whisper.cpp`（Metal/CPU 加速）或 `faster-whisper` / `whisper`，返回 `{ engine, cached, language, segmentCount, segments, compactScript }`，用于 1 轮读完 30 分钟废片去 NG |
| `media_index_visual` | `GET/POST /api/media/visual-index?path=` | `path`、`profile`（`"talking-head" \| "general"`）、`windowSec`（默认 `24`）、`maxWindows`（默认 `90`）、`force` | **本地多模态视觉内容索引（带缓存）**：FFmpeg 抽取 2×2 关键帧拼图（自动优先采长静音中点防止误剪静默演示），由内置 `llama.cpp`（Qwen2.5-VL，Metal 懒加载按需启停，或自定义 OpenAI 接口）打标 `{ shotType, speakerState, keepHint, summary, ocrKeywords }` 与 `compactVisualScript` |
| `media_analyze_talking_head` | `GET/POST /api/media/analyze-talking-head?path=` | `path`、`subtitlePath`、`language`、`asrModel`、`includeVisual`（默认 `true`）、`windowSec`、`maxWindows`、`thresholdDb`、`minSilenceSec`、`force` | **音视融合口播废片分析（一站式预处理）**：并联静音检测 + 本地语音转写 + 本地 VLM 视觉打标，输出融合版 `fusedCompactTimeline`，清晰标注 `ng-cut`（口误/低头找词）与 `silent-demo-keep`（重要静默录屏演示） |
| `tts_list_voices` | `GET /api/tts/voices` | 无 | **查询本地配音音色与引擎就绪状态**：返回 `{ ttsBackendMode, ttsRuntimeAvailable, ttsReady, activeTtsModelId, activeTtsVoiceId, ttsSpeed, models, voices }`（含 Kokoro 中文/英文精选音色及动态识别的 speaker 清单） |
| `media_synthesize_voice` | `POST /api/media/synthesize` | `text`（必填）、`outputPath`（可选 WAV 路径）、`voiceId`、`speed`（0.5–2.0）、`modelId`、`returnBase64` | **本地 Kokoro / 自定义 OpenAI 旁白配音合成**：免 Python 原生推理（支持长句自动分段拼接 PCM16 WAV），返回 `{ ok, path, durationSec, sampleRate, engine, modelId, voiceId, speed, chunkCount }`，可直接填入口播/场景旁白轨 `audioFile` |
| `media_ensure_proxy` | `GET/POST /api/media/proxy?path=` | `path`（长原始相机 MP4/MOV） | **短 GOP 代理转码（720p H.264+AAC, `-g 15`, 带缓存）**：返回 `{ sourcePath, proxyPath, cached }`，填入 `videoClips[].proxyFile` 让预览/跳剪拖动丝滑不卡顿，最终导出与音频混音仍严格使用原片 `file` |
| `project_export_video` | `POST /api/export/video` | `outputPath`（可选 `.mp4`，默认落盘至工程目录 `exports/` 或系统视频目录）、`aspect`、`width`（320–3840，默认 1920/1080）、`height`、`fps`（10–60）、`startSec`/`endSec`（默认全片）、`withAudio`（默认 `true`）、`alsoExportNoBgm`、`encoder`、`wait`（默认 `false` 异步返回） | **全片/区间成片导出（硬件加速二进制流式编码 + 两遍 EBU R128 响度混音）**：含旁白、BGM 自动闪避、DSP 音效与实拍原声，默认异步返回 `{ jobId, status: "running", outputPath, encoder, totalFrames }` 避免长片超时 |
| `export_status` | `GET/POST /api/export/status?jobId=`<br>`POST /api/export/cancel` | `jobId`（可选，省略查最新任务）、`cancel`（设为 `true` 取消导出） | **成片导出进度查询与取消**：返回 `{ jobId, status: "running"\|"muxing"\|"done"\|"failed"\|"cancelled", renderedFrames, totalFrames, percent, elapsedSec, etaSec, outputPath, outNoBgmPath, bytes, integratedLufs, truePeakDb, error }` |
| `recording_import_bundle` | `POST /api/recordings/import`<br>（伴侣交接：`POST /api/recordings/handoff`） | `bundlePath`（必填，`bundle.json` 或录制目录）、`openInStudio`、`autoZoom`、`autoKeystrokeBadges`、`aspect` | **导入 `pie-recorder` 四轨录制包（零媒体拷贝）**：读取 `bundle.json` + `events.jsonl`，自动对齐屏幕/摄像头/麦克风/系统音、生成聚焦推镜 `effect-focus-zoom`、快捷键帽 `keystroke-badge` 与审片备注 `ReviewNote[]`，返回 `{ projectId, filePath, durationSec, summary, reviewNotesCreated }` |
| `plugin__<plugin_id>__<tool>`<br>（动态扩展） | `GET /api/plugins/tools`<br>`POST /api/plugins/:pluginId/tools/:toolName` | 见对应插件的 `inputSchema`（通过 `tools/list` 或 `GET /api/plugins/tools` 获取） | **插件能力动态暴露**：读取已安装伴生插件清单 `agentTools` 与启动后 `/api/tools` 实时清单；调用时若插件未运行将按需自动拉起并用随机 Bearer Token 转发执行（详见 [14-community-plugin-sdk.md](14-community-plugin-sdk.md)） |

### MCP JSON-RPC 2.0 调用格式 (`POST /mcp`)
- `initialize` → 返回 `protocolVersion: "2024-11-05"` 与 `serverInfo`
- `tools/list` → 返回以上全部 30 个核心工具及所有已安装插件动态暴露的 JSON Schema
- `tools/call` → `{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "<tool>", "arguments": { ... } } }`

---

## 4. `project_apply_patch` 支持的原子操作 (`ops`)

`ops` 为非空数组，按顺序执行并在末尾进行完整 `MappieProjectSchema` 校验：

```ts
type TimeAnchor =
  | { sec: number }
  | { pct: number } // 0..1
  | { keyword: string; offsetSec?: number };

type ProjectPatchOp =
  | { op: "auto_avoid_labels" }
  | { op: "update_place"; placeId: string; patch: { name?: string; lon?: number; lat?: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }
  | { op: "add_place"; sceneId: string; place: { id: string; name: string; lon: number; lat: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }
  | { op: "update_scene"; sceneId: string; patch: Record<string, unknown> }
  | { op: "update_camera_keyframe"; sceneId: string; index: number; aspect?: "16:9" | "9:16"; patch: { at?: TimeAnchor; center?: [number, number]; widthKm?: number; pitchDeg?: number; bearingDeg?: number; ease?: "linear" | "easeInOutCubic" } }
  | { op: "update_faction"; factionId: string; patch: { name?: string; fill?: string; stroke?: string; legend?: boolean } }
  | { op: "update_lighting"; patch: { renderMode?: "2d" | "2.5d"; stylePreset?: "mappie-classic-dark" | "parchment-antique" | "tactical-slate"; sunAzimuthDeg?: number; sunAltitudeDeg?: number; exaggeration?: number; reliefHeightKm?: number; shadowSoftness?: number; ambientOcclusion?: number } }
  | { op: "upsert_motion_card"; sceneId: string; card: { id: string; template: MotionTemplate; title?: string; subtitle?: string; body?: string; kicker?: string; footnote?: string; unit?: string; columns?: string[] /* compare-split 2 列，data-table 2–6 列 */; target?: [number, number] /* callout-spotlight 归一化焦点 0..1 */; targetRadius?: number /* 0.02..0.45 */; points?: Array<[number, number]> /* cursor-click 路径停靠点 / pen-annotate 起止或折线控制点，归一化 0..1 */; penShape?: "circle" | "box" | "underline" | "arrow" | "check" | "cross" /* pen-annotate 形状 */; listStyle?: "numbered" | "check" | "bullet" /* bullet-list */; icon?: string; sfx?: string /* 入场音效 ID */; sfxVolume?: number; items?: Array<{ label: string; value?: number; unit?: string; highlight?: boolean; detail?: string; cells?: string[] /* data-table 后续各列 */; side?: "left" | "right"; icon?: string }>; anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"; accentColor?: string /* 省略则跟随主题 */; backdropDim?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_motion_card"; sceneId: string; cardId: string }
  | { op: "upsert_icon_sticker"; sceneId: string; sticker: { id: string; icon: string /* 来自 icons_search 的 ID，或 path:/fill:/<svg> */; x?: number /* 0..1 */; y?: number /* 0..1 */; size?: number /* 0.02..0.6 */; color?: string; bgColor?: string /* hex 或 theme-surface / theme-accent */; bgShape?: "none" | "circle" | "rounded" | "pill"; strokeWidth?: number; rotationDeg?: number; opacity?: number; label?: string; animation?: "pop" | "fade" | "draw" | "float" | "pulse" | "none"; sfx?: string /* 弹出音效 ID */; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_icon_sticker"; sceneId: string; stickerId: string }
  | { op: "upsert_sfx_event"; sceneId: string; event: { id: string; sfx: string /* 来自 sfx_search 的 ID 或外部音频路径 */; at: TimeAnchor /* 支持 sec / pct / 字幕 keyword 精准对齐 */; volume?: number; pitch?: number /* 0.5..2.0 */; durationSec?: number; variant?: 1 | 2 | 3 /* 省略则同一内置音效重复使用时自动轮换变体 */ } }
  | { op: "delete_sfx_event"; sceneId: string; eventId: string }
  | { op: "upsert_video_clip"; sceneId: string; clip: { id: string; file: string /* 本地 MP4/MOV 路径或 URL */; proxyFile?: string /* 可选短 GOP 预览代理路径，导出仍用 file */; caption?: string; layout?: "fullscreen" | "pip-right" | "pip-left" | "split-right" | "split-left"; rect?: [number, number, number, number] /* 归一化 [x,y,w,h] */; fit?: "cover" | "contain" | "fill"; trimInSec?: number; playbackRate?: number /* 0.25..4 */; volume?: number /* 0..2 */; muted?: boolean; fadeSec?: number /* 0 为硬切 */; audioFadeSec?: number /* 跳剪边界音频防爆音淡入淡出秒数，默认 0.03 */; opacity?: number; zIndex?: number /* 默认 0 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean; borderColor?: string /* hex / "theme-accent" / "theme-hairline" / "none" */; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_video_clip"; sceneId: string; clipId: string }
  | { op: "split_video_clip"; sceneId: string; clipId: string; atSec: number /* 场景局部时间（秒） */; newClipId?: string }
  | { op: "assemble_talking_head_cut"; sourceFile: string /* 原始长口播 MP4 */; proxyFile?: string /* 来自 media_ensure_proxy 的预览代理 */; title?: string; aspect?: "16:9" | "9:16"; theme?: string; autoJumpCutZoom?: number /* >1 时自动在相邻跳剪间交替 1.0x ↔ scale 景别跳切，推荐 1.12–1.15 */; audioCrossfadeSec?: number /* 默认 0.035s 防跳剪爆音 */; cuts: Array<{ id?: string; title?: string; inSec: number /* 原片入点秒 */; outSec: number /* 原片出点秒 */; playbackRate?: number; zoomScale?: number /* 显式覆盖单段景别 */; narration?: string; captions?: Array<{ start: number; end: number; text: string }> /* 自动识别原片绝对时间并换算为本段相对时间 */; callout?: { kicker?: string; title: string; subtitle?: string; anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"; sfx?: string } }> }
  | { op: "upsert_image_clip"; sceneId: string; clip: { id: string; file: string /* 本地 PNG/JPG/WebP/GIF/SVG/AVIF 路径或 URL/data URI */; caption?: string; layout?: "fullscreen" | "center" | "pip-right" | "pip-left" | "top-right" | "top-left" | "split-right" | "split-left"; rect?: [number, number, number, number]; fit?: "contain" | "cover" | "fill" | "scroll-y" /* scroll-y 自动滚屏展示长截图 */; fadeSec?: number; opacity?: number; zIndex?: number /* 默认 10，自然叠在全屏视频之上 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean /* PNG 透明抠图自动沿轮廓投射阴影 */; borderColor?: string; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_image_clip"; sceneId: string; clipId: string }
  | { op: "set_project_effects"; effects: Array<{ asset: string; enabled?: boolean; params?: Record<string, unknown>; from?: TimeAnchor; to?: TimeAnchor }> }
  | { op: "set_project_theme"; theme: string | null; overrides?: Record<string, string | number | null> | null }
  | { op: "load_template"; template: string /* 如 "template-data-explainer" */ }
  | { op: "replace_project"; project: Record<string, unknown> };

type MotionTemplate =
  // AI 科普包（5 个）
  | "title-hero" | "formula-callout" | "code-card" | "flow-steps" | "metric-bars"
  // 编辑包 Wave 1（7 个）
  | "chapter-card" | "lower-third" | "quote-highlight" | "kpi-counter" | "compare-split" | "timeline-axis" | "line-chart"
  // 编辑包 Wave 2（5 个，补齐实拍标注、要点清单、占比环图、多列表格与无底框大字）
  | "callout-spotlight" | "bullet-list" | "donut-chart" | "data-table" | "kinetic-callout"
  // 课程聚焦包（3 个，补齐快捷键帽、光标点击演示与手绘批注）
  | "keystroke-badge" | "cursor-click" | "pen-annotate";

type MediaEase = "linear" | "easeOutCubic" | "easeInOutCubic" | "easeOutBack" | "easeOutExpo";
type MediaTransitionKind = "none" | "fade" | "pop" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "zoom-in" | "zoom-out" | "wipe-left" | "wipe-right" | "wipe-up" | "tilt-in";
type MediaTransitionSpec = MediaTransitionKind | { kind: MediaTransitionKind; durationSec?: number; ease?: MediaEase; distance?: number };
type MediaContinuousKind = "none" | "ken-burns-in" | "ken-burns-out" | "pan-left" | "pan-right" | "pan-up" | "pan-down" | "float" | "handheld" | "pulse";
type MediaMotionSpec = MediaContinuousKind | { kind: MediaContinuousKind; intensity?: number; speed?: number };
type MediaKeyframe = { at: TimeAnchor /* sec/pct 相对素材起播；keyword 自动对齐字幕 */; x?: number; y?: number; scale?: number; rotationDeg?: number; opacity?: number; blurPx?: number; ease?: MediaEase };
```

### 官方预设速查（完整字段语义见 `assets_list` 中各资产 `description`）
- **主题 (`project.theme`，共 12 套)**：`asset://official/theme-gemini-obsidian`、`theme-parchment-antique`、`theme-editorial-paper`（浅色）、`theme-documentary-noir`、`theme-blackboard-math`、`theme-swiss-mono`（浅色）、`theme-apple-keynote`（浅色，Apple 发布会亮白）、`theme-apple-pro-dark`（Apple Pro 暗黑）、`theme-linear-midnight`（Linear 极客暗夜）、`theme-notion-warm`（浅色，Notion 暖白笔记）、`theme-vox-journal`（浅色，Vox 信息图杂志）、`theme-cyber-neon`（霓虹数据科技）。主题统一驱动动效卡、字幕、无地图画布底色与转场幕色；`themeOverrides` 可局部覆盖 `accent`、`radius`、`fontDisplay` 等令牌。
- **工程模板 (`load_template`)**：`template-talking-head`（实拍/口播去 NG 推荐流程）、`template-history-documentary`、`template-data-explainer`、`template-paper-breakdown`、`template-vertical-knowledge`（9:16）、`template-ai-science`、`template-course-tutorial`（课程录屏/代码讲解）、`template-blank-studio`。**不确定怎么编排时，优先参考或克隆官方示例模板**，再用 `upsert_motion_card` / `upsert_video_clip` / `update_scene` 替换文案、数据与实拍素材：

| 创作场景 | 推荐官方示例模板 | 适用特点与内置范式 |
|---|---|---|
| **实拍 / 口播粗剪与去 NG** | `template-talking-head` | 完整演示 3 路预处理、文字稿去 NG 留最佳 Take、1.15× 跳剪景别、35ms 防爆音淡化、B-roll/花字包装与抽检交付 |
| **财经 / 数据解读 / 复盘** | `template-data-explainer` | KPI 计数、折线/环图/多列表格、微聚焦镜头与 DSP 音效卡点 |
| **论文 / 技术架构拆解** | `template-paper-breakdown` | 公式推导、代码卡片、架构流程图、双栏对比与核心结论标注 |
| **9:16 竖屏知识 / 短视频** | `template-vertical-knowledge` | 竖屏纵向安全区、无底框大字 `kinetic-callout`、紧凑快节奏切镜 |
| **软件教学 / 录屏 / 代码课** | `template-course-tutorial` | `effect-focus-zoom` 推镜聚焦、快捷键帽、光标点击演示与手绘批注 |
| **AI 科普 / 图文动效混剪** | `template-ai-science` | 概念引入、流程拆解、指标对比与 SVG 矢量贴纸编排 |
| **历史纪录片 / 地图推演** | `template-history-documentary` | 历史地理底图、多阶段语义运镜与 `pie-map-kit` 专属历史地图组件 |
| **完全自定义自由起步** | `template-blank-studio` | 空白画布起步，适合已有明确自研编排规范时使用 |
- **卡片编排约定**：同一时刻一张主卡；`chapter-card` 居中为全屏章节页；`lower-third` 自动落在左下并避让字幕；实拍 MP4 叠字/标注优先用 `callout-spotlight`（指定 `target=[x,y]` 聚光挖空+折线卡）和 `kinetic-callout`（无底框高对比大字，不遮主体）；数据分布与多维横评用 `donut-chart`、`data-table`（`columns` + `items[].cells`）和 `bullet-list`（`listStyle`）；课程教学与演示叠加用 `keystroke-badge`（屏幕空间快捷键帽，不随推镜变形）、`cursor-click`（`points` 路径鼠标移动+点击波纹）和 `pen-annotate`（`penShape` 6 种手绘批注）；竖屏工程的所有编辑包组件均自动切换为纵向安全布局。
- **SVG 图标使用约定**：需要图标时**先调 `icons_search`**（支持中英文如 `q="芯片"`、`q="上涨"`、`style="fill"`），再将返回的 `id` 填入动效卡片 `card.icon` / `items[].icon`，或用 `upsert_icon_sticker` 自由摆放到画布任意坐标 `(x, y)`，避免手写复杂 SVG 路径。
- **SFX 音效使用约定**：需要配音效时**先调 `sfx_search`**（如 `q="转场"`、`q="弹出"`、`q="盖章"`），优先将 `sfx` 直接挂在卡片 `card.sfx`、贴纸 `sticker.sfx` 或转场 `scene.transitionOut.sfx` 上（改时间轴自动跟随）；独立打点用 `upsert_sfx_event` 并支持 `{ keyword: "关键词" }` 字幕自动对齐。内置音效已统一响度（-12 LUFS 短时响度，-1 dBFS 峰值上限），默认音量即可直接使用；同一内置音效在时间轴上重复出现时自动在 3 个变体间轮换避免机械重复，如需固定用 `variant`。SFX 独立成轨，不触发 BGM 闪避，并自动混入 `render_preview_clip` / `render_audio_clip` 与离线导出。
- **实拍 MP4 剪辑与素材动态约定**：挂载或裁剪本地实拍 MP4 前，先调 `media_probe(path)` 探测总时长、显示宽高（已含旋转校正）、帧率及是否包含音轨；再用 `upsert_video_clip` 设定 `trimInSec`、`from`/`to`、`layout`（全屏硬切推荐 `layout="fullscreen"` 与 `fadeSec=0`）、`fit`、`playbackRate`、`volume`/`muted`，需要切分时调用 `split_video_clip`（自动按 `playbackRate` 换算后半段 `trimInSec`）或 `delete_video_clip` 删除废片。**视频 (`videoClips`) 与独立图片/PNG 抠图/截图 (`imageClips`, `upsert_image_clip`) 共用统一动态内核**：可用 `enter` / `exit`（如 `"pop"`、`"slide-up"`、`"wipe-left"`）、`motion`（如 `"ken-burns-in"`、`"float"`、`"handheld"`、`"pan-left"`）与 `keyframes`（支持 `{ keyword: "重点词" }` 在口播关键词处 0.25s 急推 `scale: 1.18` 缩放，或将截图平滑缩放到角落），并支持 `fit="scroll-y"` 长图滚屏、`mask`/`radius`/`shadow`/`blurPx`/`brightness` 局部画框滤镜、`zIndex` 混排与入场 `sfx`。完成后可用 `render_frame_at`、`render_strip`、`render_preview_clip`（含实拍原声与 SFX 混音）与 `render_audio_clip` 核验。
- **长口播素材极速粗剪 SOP（10–60 分钟废片 → 3 分钟精剪，必读！）**：
  - **示例模板参考**：若对实拍/口播去 NG 的画面包装、跳剪节奏、B-roll 叠层或验收流程没有更明确方案，请先调用 `load_template("template-talking-head")` 参照官方完整示例模板。
  - **严禁**对 10 分钟以上原始口播素材循环调用 `render_audio_clip`（每次最多 30s）或 `render_preview_clip` 盲听废片！
  - **标准 4 步音视融合粗剪流**：
    1. **一站式预处理（或三路并行）**：调用 `media_probe(path)` 确认画幅与帧率；若桌面端已启用内置本地 AI 插件，可直接调用 `media_analyze_talking_head(path)` 一次拿齐静音气口 + `whisper.cpp` 文字稿 + `Qwen2.5-VL` 视觉时间线（`fusedCompactTimeline`）；也可按需分别调用 `media_detect_silences(path)`、`media_transcribe(path)`、`media_index_visual(path)` 与 `media_ensure_proxy(path)`（生成 720p 短 GOP 预览代理 `proxyPath`）。
    2. **单轮精准去废片 & 保护静默演示**：阅读 `fusedCompactTimeline` 或 `compactScript`（30 分钟口播约 4–8k Token），对重复 NG 段落保留**最后一遍最顺畅的 Take**，剔除 `ng-cut`（低头看稿、拍手重来、跑题口误），同时**完整保留**视觉标记为 `silent-demo-keep` 的重要静音实操/界面演示区间；结合 `speechSegments` 掐齐每段 `[inSec, outSec]` 起止点（前后留 `0.08–0.12s` 自然气口）。
    3. **1 次原子粗剪成片**：调用 `project_apply_patch` 执行单条 `assemble_talking_head_cut`（传入 `sourceFile`、`proxyFile`、`autoJumpCutZoom: 1.12`、`audioCrossfadeSec: 0.035` 和筛选后的 `cuts[]`）；每段 `cut.captions` 可直接粘贴 `media_transcribe` 的原片绝对时间戳，引擎会自动换算为各段相对字幕时间，同时自动关闭底图并按需挂载 `kinetic-callout` 重点金句花字。
    4. **局部精修与抽检**：粗剪落地后，再按需用 `upsert_motion_card` / `upsert_image_clip` / `upsert_sfx_event` 叠加 B-roll 截图与数据卡，只对关键跳剪点调用 `render_strip` / `render_preview_clip` 抽检确认即可交付人类审片。

### 常用内置转场 & 特效资产 URI（可通过 `assets_list` 动态查最新参数）
- **转场 (`scene.transitionOut`)**：`asset://official/transition-crossfade`、`transition-fade-black`、`transition-fade-white`、`transition-slide-left`、`transition-wipe-left`、`transition-zoom-fade`、`transition-glitch-cut`、`transition-whip-pan`、`transition-slide-up`、`transition-ink-wash`
- **特效 (`project.effects` / `scene.effects`，支持可选 `from` / `to` 时间窗)**：`asset://official/effect-vignette`、`effect-tech-grid`、`effect-film-grain`、`effect-warm-vintage`、`effect-rgb-glitch`、`effect-paper-texture`、`effect-aurora-gradient`、`effect-letterbox`、`effect-magnifier`（圆形/圆角放大镜与气泡牵引放大，对地图/视频/卡片均生效，不放大字幕）、`effect-focus-zoom`（Screen-Studio 风格平滑推镜聚焦，支持背景暗化与平滑进出）

---

## 5. 审片备注结构 (`ReviewNote`)

```json
{
  "id": "r-001",
  "timeSec": 241.6,
  "endSec": 245.0,
  "sceneId": "S12",
  "sceneTitle": "武昌起义",
  "aspect": "16:9",
  "regionBox": [0.43, 0.40, 0.22, 0.18],
  "captionExcerpt": "他们推举新军第二十一混成协协统黎元洪任都督",
  "comment": "武昌和汉阳地名标注相互遮挡，请避让一下",
  "status": "open",
  "agentReply": "",
  "createdAt": "2026-12-06T20:00:00.000Z",
  "updatedAt": "2026-12-06T20:00:00.000Z"
}
```

- `regionBox`：归一化画布坐标 `[x, y, width, height]`（`0..1`，原点左上角）。调用 `render_frame_at` 时传 `noteId` 即自动叠画红框。
- `status` 流转：`open`（人类待改）→ `resolved`（AI 已改待验，时间轴旗标变绿）→ `approved`（人类验收通过）。
