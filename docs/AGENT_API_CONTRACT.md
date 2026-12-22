# Pie AICut — Local AI Agent API Contract

<!-- section:core -->

按需读取 `GET /api/contract?section=talking-head`。支持 `core` 工作流与工具表、`patch` 操作类型与工程示例、`talking-head` 实拍口播、`motion` 动效、`map` 地图、`assets` 资产、`export` 导出与音频质检、`ranges` [数值范围](AGENT_NUMERIC_RANGES.md)。省略参数返回全文，数值表独立提供。`/llms.txt` 也可按节读取。

> **实时自描述契约**：本接口文档由运行中的 Pie AICut 通过 `GET /api/contract`（或 `GET /llms.txt`）直接下发，严格对应当前版本。
>
> **核心理念**：
> 1. **零人工搬运**：不要要求人类复制粘贴备注，直接通过本机端口读备注、检视画面/视频/音频、打补丁改片并标绿待验。
> 2. **工程归属 Agent 工作目录**：项目 JSON 与单项目音视频素材留在你的工作目录，通过 `project_open_file` 直读，Pie AICut 绝不囤积媒体副本。
> 3. **按自身模态按需取料**：依据自身是否支持原生视频 / 音频 / 图像 / 纯文本，从下方 L0–L3 与音频工具中择优调用。
> 4. **优先参考官方预设模板**：在创作编排、节奏设计、实拍/口播去 NG 剪辑或视听包装时，**如果你没有非常清晰的更好做法，请优先参考官方预设模板**——先调用 `assets_list(kind="template")` 查看可用示例模板，或直接通过 `load_template` 加载对应场景模板，沿用其已验证的画幅安全区、主题 Token、组件搭配与音效节奏，再替换为你的素材与文案。

---

## 编写工程前先确认格式

- 新建视频项目时，优先用 `project_create`（`template: "template-blank-studio"`）生成工程骨架，并沿用返回的 `project` 字段。
- `project_open_file` 读取 `schemaVersion: 1` 的工程。纯视频可直接省略 `map`，也可写 `"map": { "enabled": false }`。完整示例见 §4.1。
- 如需显式填写 `map.projection`，使用 JSON 对象 `{ "type": "laea", "lon0": 104.5, "lat0": 35 }`。`type` 目前只接受 `"laea"`。`"projection": "laea"` 和 `"projection": "mercator"` 均会触发类型校验错误，即使 `map.enabled` 为 `false`。
- 用 `project_apply_patch` 提交手写的 `replace_project` 时，可先传 `dryRun: true` 校验完整工程。

## 1. 服务发现与协议入口

- **运行状态发现文件**：`~/.pie-aicut/bridge.json`（Windows: `%USERPROFILE%\.pie-aicut\bridge.json`）
- **默认地址**：`http://127.0.0.1:17420`（Web 开发预览态为 `http://127.0.0.1:5176`）
- **实时契约端点**：`GET http://127.0.0.1:<port>/api/contract`（或 `/llms.txt`）
- **MCP JSON-RPC 2.0 端点**：`POST http://127.0.0.1:<port>/mcp`（内置 32 个核心工具 + 已安装伴生插件动态注册的 `plugin__*` 工具）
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

## 3. 接口总览（桌面端 40 项核心 MCP 工具 ↔ REST 路由 + 动态插件扩展）

| MCP Tool (`POST /mcp`) | 等价 REST 接口 | 参数说明 | 返回内容 |
|---|---|---|---|
| — | `GET /api/contract`<br>`GET /llms.txt`<br>`GET /`（桌面端） | 无 | 本文档（`text/markdown; charset=utf-8`） |
| `studio_health` | `GET /api/health`（支持 `?refresh=1`） | `refresh`（可选布尔值，装完 FFmpeg 后传 `true` / `?refresh=1` 可免重启强制重探） | 工程 ID/标题、场次数、总时长、播放头、画幅、待改备注数、碰撞数，以及 `environment` 运行环境诊断（FFmpeg/FFprobe 路径、编码器、渲染后端，以及 `localAi` 内置 Qwen2.5-VL / whisper.cpp / Kokoro 就绪状态与推荐工具） |
| `project_create` | `POST /api/project/create` | `{ "path": "D:/videos/ep01/project.mappie.json", "template"?: "template-blank-studio", "title"?: "...", "locale"?: "zh"\|"en", "id"?: "...", "aspect"?: "16:9"\|"9:16", "fps"?: 30, "theme"?: "theme-apple-keynote", "themeOverrides"?: {...}, "overwrite"?: false, "openInStudio"?: false }` | 在工作目录**非破坏性**新建合法 `.mappie.json` 骨架并返回 `{ filePath, id, title, template, aspect, resolution, fps, theme, scenes, openedInStudio, project }`；默认 `openInStudio=false` **绝不覆盖**当前客户端正在编辑的工程；`locale` 决定模板文案语言（标题、卡片、字幕、旁白），省略时跟随 Studio 界面语言，`template-history-documentary` 仅中文 |
| `project_open_file` | `POST /api/project/open` | `{ "path": "D:/videos/ep01/project.mappie.json" }` | 按路径直读外部工作目录工程并建立热重载关联（零媒体拷贝）；若已加载另一工程（含审片模式和返回首页后），**自动保存原工程**、返回 `previousProject { id, title, filePath, autoSaved }`，`autoSaved` 表示绑定文件写入成功或未绑定时快照保存成功。保存失败时为 `false`。切换后在界面弹出可一键切回原工程的提示 |
| `review_list_notes` | `GET /api/review/notes?status=open` | `status`: `"open" \| "resolved" \| "approved" \| "all"`（默认 `"open"`） | 审片备注数组（含时间码、场次、字幕摘要、`regionBox`、状态） |
| `project_get_context` | `GET /api/project/context?t=10&sceneId=S01` | `timeSec`（REST `t`）或 `sceneId` | 场次配置、镜头关键帧、可见地名、路线、阵营与时间窗 |
| `layout_dump` | `GET /api/layout?t=10&aspect=16:9&width=1920` | `timeSec`（REST `t`）、`aspect`、`width` | **L0 无视觉布局报告**：所有动效卡/图标贴纸/视频层/图片层/字幕/地名像素与归一化边界框（含统一栈顺序 `zIndex`、`drawOrder`）、遮挡明细（`topId`/`topKind`/`occludedId`/`occludedKind`/IoU）、出界/未授权代码卡告警（含 `pendingCodeApprovals`）与画布占比 |
| `render_frame_at` | `GET /api/frame?t=10&noteId=r-001&output=inline&format=png` | `timeSec`（必填）、`noteId`（叠红框）、`aspect`、`width`（默认 1280）、`output`: `"inline" \| "path"` | **L1 单帧检视**：`output="inline"` 返回 MCP 图片块 / JSON base64（REST `format=png` 返回二进制）；`output="path"` 落盘至 `<tmpdir>/pie-aicut-inspect/` 返回 `filePath` |
| `render_strip` | `GET /api/strip?start=0&end=10&count=4&output=inline&format=png` | `startSec`、`endSec`、`count`（2–12，默认 4）、`aspect`、`output`: `"inline" \| "path"` | **L2 多帧拼图**：2 列带时间码分镜联系表 PNG（支持内联或 `output="path"` 落盘） |
| `render_preview_clip` | `GET/POST /api/preview/clip?start=0&end=4&fps=15&width=960&withAudio=true&format=mp4` | `startSec`、`endSec`（单次最长 15s）、`fps`（5–30，默认 15）、`width`（320–1280，默认 960）、`aspect`、`withAudio`（默认 `true`） | **L3 4D 预览短片**：自动清理临时目录中的轻量 H.264+AAC MP4 路径 `{ filePath, durationSec, fps, width, height, hasAudio, hasSourceAudio, bytes }`（REST `format=mp4` 直出二进制流） |
| `render_audio_clip` | `GET/POST /api/preview/audio?start=0&end=5&sampleRate=24000&format=wav` | `startSec`、`endSec`（最长 30s）、`sampleRate`（8000–48000，默认 24000） | **音频模态审听切片**：混音裁切后的 16-bit PCM WAV 路径 `{ filePath, durationSec, hasSourceAudio, activeTracks, bytes }`（REST `format=wav` 直出二进制流） |
| `audio_qc_check` | `GET /api/qc/audio?start=0&end=30` | `startSec`、`endSec`（可选时间窗），`minBgmUnderVoiceDb`（≥0，默认 12）、`maxSfxOverVoiceDb`（默认 0） | **非听觉结构化音频体检**：`trackMetrics[].metrics` 为原文件指标，`effective` 为应用混音参数后的指标。`balance` 为人声区间的电平比较。另含 RMS/Peak dBFS、削波点、1.2–2.2kHz 哨音、长静音空洞，以及缺失音轨、字幕超长漂移与多音字告警 |
| `qc_check` | `GET /api/qc?t=10` | `timeSec`（可选，REST `t`） | `{ collisionCount, polyphoneCount, highRiskCount, polyphones, warnings?, safeAreaDiagnostics? }` |
| `project_apply_patch` | `POST /api/project/patch` | JSON Body: `{ "ops": ProjectPatchOp[], "summary"?: string, "dryRun"?: boolean }` | `{ ok, dryRun, appliedCount, collisionCount, summary, savedToDisk, filePath }`（`dryRun: true` 仅校验与试跑，**不写入工程或撤销栈**；默认提交并自动进 `Ctrl+Z` 撤销栈，**同时自动写回当前绑定的外部 `.mappie.json` 磁盘文件**，失败返 Zod 明细） |
| `review_mark_resolved` | `POST /api/review/notes/{noteId}/resolve` | `noteId`、`reply`、`status`（默认 `"resolved"`，可选 `"open" \| "approved"`） | 更新后的 `ReviewNote`（时间轴旗标变绿待人类验收） |
| `project_export_v2` | `GET /api/project/v2` | 无 | **只读时间轴视图**：Schema v2 多轨对象与已求值的 DAG 时间轴（**非** `.mappie.json` 保存格式；主工程文件格式见下方 §4.1） |
| `assets_list` | `GET /api/assets?kind=&source=&q=` | `kind`（含 `textStyle`，支持 `bgm` / `sfx` / `sticker` 过滤 `media`）、`source`（`official\|local\|community`）、`q` 或 `query` | `{ count, assets: AssetRecord[] }`（含 `asset://` URI 与 `paramsSchema`，音频可含 `mood`、`bpm`、`durationSec`） |
| `assets_install` | `POST /api/assets/install` | `{ source?: "official"\|"community", namespace?, manifest, downloadUrl?, sha256? }` | 安装后的 `AssetRecord`（写入 `~/.pie-aicut/assets/` 并执行 SHA-256 校验） |
| `assets_create_local` | `POST /api/assets/local` | `{ manifest, files?: Array<{ name, content, base64? }> }`（兼容扁平 `{ id, name, kind, entry?, trustLevel?, paramsSchema?, ... }`） | 在 `~/.pie-aicut/assets/local/<id>/` 创建跨项目可复用资产；自定义动效卡支持 `kind: "motion"` + 轨 A（`motion-spec.json` / `template.svg`，`trustLevel: "data"` 免授权）或轨 B（`card.mjs`，`trustLevel: "community-code"` 需用户在 Studio 审阅 SHA-256 后授权，API 只读查状态 `GET /api/assets/trust`） |
| `icons_search` | `GET /api/icons?q=&category=&style=&limit=15` | `q`（中英文关键词，如 `"芯片"` / `"cpu"` / `"战争"`）、`category`、`style`（`all\|stroke\|fill`）、`limit`（1–50） | **内置 1,641 枚 SVG 矢量图标检索**（Lucide 线性 ISC + CC0 实心徽章），仅返回精简 `{ id, category, style, pack, license }`，不占上下文 |
| `sfx_search` | `GET /api/sfx?q=&category=&source=&limit=15` | `q`（中英文关键词，如 `"转场"` / `"故障"` / `"敲黑板"` / `"拔剑"` / `"掌声"` / `"whoosh"`）、`category`（`transition\|ui\|accent\|documentary\|data\|glitch\|comedy\|foley`）、`source`（`all\|builtin-dsp\|local-file`）、`limit`（1–200） | **内置 85 组确定性 DSP 音效（CC0-1.0）+ 音频文件音效检索**（用户导入 `asset://local/...` 与从官方/社区资产源安装的录音音效包 `asset://official\|community/...`，均归入 `source=local-file`），返回 `{ totalCatalog, matched, categories, sfx }`，`sfx[]` 元素含 `{ id, name, category, durationSec, defaultVolume, source, origin?, license, attribution?, description }`；`attribution` 非空时交付前需在片尾或简介署名，支持挂在卡片/贴纸/转场或字幕关键词打点 |
| `media_probe` | `GET/POST /api/media/probe?path=` | `path`（本地绝对路径或相对当前工程目录的路径） | **输入素材探测（`ffprobe`）**：返回 `{ exists, bytes, formatName, durationSec, bitrateKbps, hasVideo, width, height, fps, videoCodec, pixelFormat, rotationDeg, hasAudio, audioCodec, audioSampleRate, audioChannels }` |
| `media_detect_silences` | `GET/POST /api/media/silences?path=` | `path`、`thresholdDb`（默认 `-38`）、`minSilenceSec`（默认 `0.45`）、`keepPaddingSec`（默认 `0.10`） | **长口播气口/静音快扫**：支持直接对 30 分钟+ MP4/MOV/音频 1–2 秒扫描，返回 `{ durationSec, silences, speechSegments, keptSpeechSec, trimRatio }` |
| `media_analyze_beats` | `GET/POST /api/media/beats?path=` | `path`（本地音频/视频或已安装的 `asset://official/bgm-...`；省略=当前工程 `audio.bgm.file`）、`minBpm`（默认 `70`）、`maxBpm`（默认 `190`）、`apply`（默认 `false`，`true` 写入 `project.audio.beatGrid` 并进撤销栈）、`offsetSec`（音频在时间轴上的起点）、`loop`（默认跟随 BGM `loop`，按曲长循环铺满全片） | **音乐节拍网格检测（本地谱通量 + 动态规划节拍跟踪）**：返回 `{ durationSec, bpm, beats, downbeats /* 4/4 重拍 */, beatStrengths, confidence, beatsPerBar, applied }`；写入后卡片/音效/特效/关键帧均可用 `{ "beat": n }` 锚点卡点，配合 `kinetic_sequence` 一键生成快切爆字 |
| `media_transcribe` | `GET/POST /api/media/transcribe?path=` | `path`、`subtitlePath`（可选外挂 `.srt/.vtt/.json`）、`language`、`model`、`prompt?: string`、`hotwords?: string[]`、`forceTranscribe`、`snapToSilence`（默认 `true`） | **带时间戳的本地转写**。优先读取外挂字幕，无外挂时依次尝试 `whisper.cpp`（默认使用已选模型）、`faster-whisper`、`whisper`（后两者默认用 `base`）。桌面端默认在 ±1.5 秒内寻找静音边界，保留原始词时标，跳过会截断词的候选切点。返回 `{ engine, cached, energySnapped, silenceGaps, language, segmentCount, segments, compactScript }`，段内可含 `words[].{text,startSec,endSec}`、`rawStartSec/rawEndSec`、`inSilenceStart/inSilenceEnd`。 |
| `media_index_visual` | `GET/POST /api/media/visual-index?path=` | `path`、`profile`（`"talking-head" \| "general"`）、`windowSec`（默认 `24`）、`maxWindows`（默认 `90`）、`force` | **本地多模态视觉内容索引（带缓存）**：FFmpeg 抽取 2×2 关键帧拼图（自动优先采长静音中点防止误剪静默演示），由内置 `llama.cpp`（Qwen2.5-VL，Metal 懒加载按需启停，或自定义 OpenAI 接口）打标 `{ shotType, speakerState, keepHint, summary, ocrKeywords, orientationHint? }` 与 `compactVisualScript`，方向提示详见实拍口播分节 |
| `media_analyze_talking_head` | `GET/POST /api/media/analyze-talking-head?path=` | `path`、`subtitlePath`、`language`、`asrModel`、`prompt?: string`、`hotwords?: string[]`、`includeVisual`（默认 `true`）、`windowSec`、`maxWindows`、`thresholdDb`、`minSilenceSec`、`force` | **音视融合口播分析**。整合静音检测、本地语音转写与可选的视觉打标，返回 `transcript`、`visualIndex`、疑似重说候选 `repeatTakes[]` 与 `fusedCompactTimeline`。提示词和热词仅用于语音转写。 |
| `tts_list_voices` | `GET /api/tts/voices` | 无 | **查询本地配音音色与引擎就绪状态**：返回 `{ ttsBackendMode, ttsRuntimeAvailable, ttsReady, activeTtsModelId, activeTtsVoiceId, ttsSpeed, models, voices }`（含 Kokoro 中文/英文精选音色及动态识别的 speaker 清单） |
| `media_synthesize_voice` | `POST /api/media/synthesize` | `text`（与 `segments` 二选一；均支持内联 `{{显示文本\|读音}}`）、`segments`、`outputPath`、`voiceId`、`speed`（0.5–2.0）、`modelId`、`returnBase64`、`returnCaptions`（默认 `true`）、`captionMaxChars`（默认 `26`）、`sentencePauseMs`（默认 `220`）、`pronunciations`（可选 `{ term: spokenOrIpa }` 覆盖，自动与全局及 `project.audio.pronunciations` 合并） | **本地 Kokoro / 自定义 OpenAI 旁白配音合成**：支持中英混读/专词改写及 Kokoro `ipa:`/`lex:` 音素编译；**配音按改写读音发声，返回 `captions[]` 严格保留原始显示文本** |
| `tts_pronunciations` | `GET/POST /api/tts/pronunciations` | `action`: `"get" \| "set" \| "merge" \| "delete"`、`scope`: `"global" \| "project" \| "merged"`、`entries`、`keys`（POST 省略 `action` 默认 `"merge"`，写操作支持 `global` `~/.pie-aicut/tts-pronunciations.json` 或 `project` `project.audio.pronunciations`） | 读取或维护 TTS 发音词典（支持中文谐音与 `ipa:`/`lex:` 音素序列） |
| `media_ensure_proxy` | `GET/POST /api/media/proxy?path=` | `path`（长原始相机 MP4/MOV） | **短 GOP 代理转码（720p H.264+AAC, `-g 15`, 带缓存）**：返回 `{ sourcePath, proxyPath, cached }`，填入 `videoClips[].proxyFile` 让预览/跳剪拖动丝滑不卡顿，最终导出与音频混音仍严格使用原片 `file` |
| `project_export_video` | `POST /api/export/video` | `projectPath`（可选，后台导出外部 `.mappie.json` 不切 UI）、`outputPath`、`aspect`、`dualAspect`（默认 `false`）、`width`（320–3840）、`height`、`fps`（10–60）、`startSec`/`endSec`、`withAudio`（默认 `true`）、`alsoExportNoBgm`、`encoder`、`quality`（`"fast" \| "balanced" \| "high"`，默认 `"balanced"`）、`priority`（`"normal" \| "high"`）、`wait`（默认 `false` 异步入队） | **批量导出队列 + 独立后台 Render Worker（支持边导出边剪辑）**。单版返回 `{ jobId, status, queuePosition, outputPath, queueSummary }`，双版从同一工程快照提交两项任务，返回 `{ jobs, errors }`。 |
| `export_status` | `GET/POST /api/export/status?jobId=`<br>`POST /api/export/cancel` | `jobId`（可选，省略查最新任务）、`cancel`（设为 `true` 取消排队或导出中的任务） | **成片导出进度、队列位置与性能遥测**：返回进度、`queuePosition`、`outputPath`、`integratedLufs`、`truePeakDb`、`queueSummary` 及分阶段耗时遥测 `perf`。取错的画面会自动重取；仍取不对时任务变为 `failed`，`error` 写明帧号和素材。成片状态可含 `qc: { checked, blackFrames, warnings }`，其中 `blackFrames` 为 `"first"`、`"last"` 组成的数组。抽检首尾帧，降采样后至少 98% 像素的亮度不超过 25/255 则告警。检查未完成时 `checked=false`，不阻断导出。 任务还可含 `cancelledBy`、`cancelReason` 和 `attempt`。 |
| `export_list_jobs` | `GET /api/export/jobs` | 无 | **查询批量导出队列**：列出全部运行中、排队中及历史导出任务与并发配置 |
| `export_retry_job` | `POST /api/export/retry` | `jobId` | **重试失败或已取消的导出任务** |
| `tasks_list` | `GET /api/tasks?kind=` | `kind`（`"all" \| "export" \| "transcribe" \| "visual-index" \| "talking-head" \| "video-proxy" \| "synthesize-voice"`） | **统一后台任务中心**：返回所有批量导出与异步本地 AI/媒体任务列表、进度及并发上限 |
| `tasks_status` | `GET /api/tasks/status?jobId=` | `jobId` | **查询任意后台任务状态与最终结果**（AI 异步任务完成后在 `result` 字段返回完整结构化结果） |
| `tasks_cancel` | `POST /api/tasks/cancel` | `jobId` | **取消任意排队或运行中的后台任务** |
| `tasks_retry` | `POST /api/tasks/retry` | `jobId` | **重试失败或已取消的后台任务** |
| `tasks_config` | `GET/POST /api/tasks/config` | `maxConcurrentExports`（1–3，默认 1）、`maxConcurrentAi`（1–4，默认 2） | **读取或动态调整后台并发度**（调大并发会立即启动排队中的任务） |
| `recording_import_bundle` | `POST /api/recordings/import`<br>（伴侣交接：`POST /api/recordings/handoff`） | `bundlePath`（必填，`bundle.json` 或录制目录）、`openInStudio`、`autoZoom`、`autoKeystrokeBadges`、`aspect` | **导入 `pie-recorder` 四轨录制包（零媒体拷贝）**：读取 `bundle.json` + `events.jsonl`，自动对齐屏幕/摄像头/麦克风/系统音、在屏幕视频轨挂载 **Clip 级局部推镜 `videoClip.zoomTracks`**（不放大卡片与画中画）与**原生光标层 `videoClip.cursorTrack`**（当 `cursorBakedIn=false`）、快捷键帽 `keystroke-badge` 与审片备注 `ReviewNote[]`，返回 `{ projectId, filePath, durationSec, summary, reviewNotesCreated }` |
| `plugin__<plugin_id>__<tool>`<br>（动态扩展） | `GET /api/plugins/tools`<br>`POST /api/plugins/:pluginId/tools/:toolName` | 见对应插件的 `inputSchema`（通过 `tools/list` 或 `GET /api/plugins/tools` 获取） | **插件能力动态暴露**：读取已安装伴生插件清单 `agentTools` 与启动后 `/api/tools` 实时清单；调用时若插件未运行将按需自动拉起并用随机 Bearer Token 转发执行（详见 [14-community-plugin-sdk.md](14-community-plugin-sdk.md)） |

### MCP JSON-RPC 2.0 与 POST 请求体编码约定 (`POST /mcp` & `POST /api/*`)

桌面端提供 40 项核心工具，Web 开发预览仅列出已支持的子集。以当前 `tools/list` 为准。默认响应含 `outputSchema`，`tools/call` 成功时保留原 `content` 并提供 `structuredContent`，图片二进制仍从 `content` 读取。显式传旧版 `MCP-Protocol-Version: 2024-11-05` 或 `2025-03-26` 时使用旧响应。
- `initialize` → 返回 `protocolVersion: "2024-11-05"` 与 `serverInfo`
- `tools/list` → 返回以上全部 40 个核心工具及所有已安装插件动态暴露的 JSON Schema
- **多工程并行 `projectPath`**：`project_apply_patch`、`project_export_video`、`project_get_context`、`project_export_v2`、`render_frame_at`、`render_strip`、`render_preview_clip`、`render_audio_clip`、`layout_dump`、`audio_qc_check`、`review_list_notes`、`review_mark_resolved`、`qc_check` 均支持可选参数 `projectPath`，可直接对任意外部 `.mappie.json` 执行原子改片、后台离屏审片（`render-worker-inspect`）与入队导出，**不切换 Studio 主界面、不中断用户播放或正在进行的成片导出**（同路径写操作自动按路径加锁，不同路径 100% 并行）。
- **本地 AI 异步任务模式 (`async: true`)**：`media_transcribe`、`media_index_visual`、`media_analyze_talking_head`、`media_ensure_proxy`、`media_synthesize_voice` 均支持传 `async: true` 立即返回 `{ jobId, status }`，由 Rust 后台任务队列按并发度自动调度，结果通过 `tasks_status(jobId)` 轮询获取。
- **转写提示词与热词**。两个转写工具均可传 `{"path":"clip.mp4","language":"zh","prompt":"以下是简体中文口播。","hotwords":["敏宝","适度水解","自护力"]}`。非空 `prompt` 替换默认引导语，热词去首尾空白、跳过空项后按顺序追加。省略时仅 `whisper.cpp` 在明确指定 `zh` 时保留默认中文引导语。热词用于提示识别，不保证逐字命中。GET 请求的 `hotwords` 用英文逗号分隔并按 UTF-8 编码，含逗号的词请使用 POST 或 MCP 数组。
- **缓存与外挂字幕**。有效提示变化会区分转写缓存，同步与异步调用规则相同。外挂字幕不应用 ASR 提示。要重新识别，请省略 `subtitlePath` 并向 `media_transcribe` 传 `forceTranscribe: true`，或向 `media_analyze_talking_head` 传 `force: true`，以跳过自动发现的同名字幕与缓存。桌面端始终优先读取显式指定的 `subtitlePath`。
- `tools/call` → `{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "<tool>", "arguments": { ... } } }`
- **编码与 JSON 明确报错**：所有 `POST /mcp` 与 `POST /api/*` 必须发送合法 UTF-8 JSON；若收到非 UTF-8 字节（常见于 Windows Git Bash `curl` 传 GBK 中文路径）或非法 JSON 反斜杠转义，统一返回 `HTTP 400` 诊断错误码 `INVALID_UTF8_BODY` / `INVALID_JSON_BODY`（含问题提示，不再静默回退 `{}`）。

---

<!-- section:patch -->

## 4. `project_apply_patch` 支持的原子操作 (`ops`)

`ops` 为非空数组，按顺序执行并在末尾进行完整 `MappieProjectSchema` 校验。未知操作返回带 `ops[i]` 的错误，整批不提交。建议先用 `dryRun: true` 检验。

`set_audio_bgm.patch` 合并部分字段，首次设置需提供 `file`。清空用 `patch: null`。例如同批执行 `{"op":"set_audio_bgm","patch":{"openGain":0.07}}` 与 `{"op":"set_project_effects","effects":[]}` 可降低配乐并移除全局特效。`update_scene.patch.background` 整体替换，`voice` 按字段合并，`captions` 整组替换，`file: null` 解除旁白文件绑定。

普通 Studio 编辑时同批补丁提交为一次撤销记录。`replace_project` 整体替换工程内容，审片备注另存于 `review.notes.json`，请保留对应工程和场景 ID。首页加载或切换地图模式可能重建历史。使用 `projectPath` 直接写外部文件，不进入当前窗口的撤销栈。

```ts
type TimeAnchor =
  | { sec: number }
  | { pct: number } // 0..1
  | { keyword: string; offsetSec?: number; occurrence?: number /* 第 n 次出现，默认 1；字幕带 words 时精确到词 */ }
  | { beat: number /* project.audio.beatGrid.beats 下标（0 起，全片绝对） */; offsetSec?: number };

type CutTimedText = { text: string } & ({ start: number; end: number } | { startSec: number; endSec: number });
type TextSpan = { text: string; color?: string; fontSize?: number; fontWeight?: number; strokeColor?: string; strokeWidth?: number };
type TextBox = { color: string; paddingX?: number; paddingY?: number; radius?: number; borderColor?: string; borderWidth?: number };
type ProjectPatchOp =
  | { op: "auto_avoid_labels" }
  | { op: "update_place"; placeId: string; patch: { name?: string; lon?: number; lat?: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }
  | { op: "add_place"; sceneId: string; place: { id: string; name: string; lon: number; lat: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }
  | { op: "set_audio_bgm"; patch: { file?: string; loop?: boolean; duckGain?: number; openGain?: number; fadeSec?: number } | null }
  | { op: "update_project_meta"; patch: Partial<Omit<MappieProject["meta"], "id">> }
  | { op: "update_scene"; sceneId: string; patch: { title?: string; leadSec?: number; tailSec?: number; background?: SceneBackground; voice?: { file?: string | null; narration?: string; durationSec?: number; captions?: CaptionCue[] }; captionStyle?: CaptionStyle; [k: string]: unknown } }
  | { op: "update_camera_keyframe"; sceneId: string; index: number; aspect?: "16:9" | "9:16"; patch: { at?: TimeAnchor; center?: [number, number]; widthKm?: number; pitchDeg?: number; bearingDeg?: number; ease?: "linear" | "easeInOutCubic" } }
  | { op: "update_faction"; factionId: string; patch: { name?: string; fill?: string; stroke?: string; legend?: boolean } }
  | { op: "update_rivers"; patch: { enabled?: boolean; minScaleRank?: number; color?: string; opacity?: number; widthScale?: number; custom?: CustomRiver[] } }
  | { op: "upsert_route"; route: { id: string; kind?: "attack" | "retreat" | "dashed" | "railway" | "blockade" | "frontline" | "trail"; faction: string; waypoints: Array<[number, number]>; widthPx?: number; label?: { text: string; at?: "start" | "end"; dx?: number; dy?: number } } }
  | { op: "delete_route"; routeId: string }
  | { op: "update_lighting"; patch: { renderMode?: "2d" | "2.5d"; stylePreset?: "mappie-classic-dark" | "parchment-antique" | "tactical-slate"; sunAzimuthDeg?: number; sunAltitudeDeg?: number; exaggeration?: number; reliefHeightKm?: number; shadowSoftness?: number; ambientOcclusion?: number } }
  | { op: "upsert_motion_card"; sceneId: string; card: { id: string; template: MotionTemplate /* 内置 21 种模板名，或自定义资产 URI asset://local/<id> / asset://community/<ns>/<id> */; title?: string; subtitle?: string; body?: string; kicker?: string; footnote?: string; unit?: string; decimals?: number /* 全局小数位数 0..6（如 0.50）；可被 items[].decimals 覆盖 */; maxValue?: number /* metric-bars 自定义坐标上限 */; columns?: string[] /* compare-split 2 列，data-table 2–6 列 */; target?: [number, number] /* callout-spotlight 归一化焦点 0..1 */; targetRadius?: number /* 0.02..0.45 */; points?: Array<{ x: number; y: number; click?: boolean; label?: string } | [number, number]> /* cursor-click / pen-annotate 归一化 0..1 控制点：推荐对象 { x, y, click?, label? }，同时兼容 [x, y] 元组简写 */; penShape?: "circle" | "box" | "underline" | "arrow" | "check" | "cross" /* pen-annotate 形状 */; listStyle?: "numbered" | "check" | "bullet" /* bullet-list */; icon?: string; zIndex?: number /* 跨层统一栈顺序（video=0, image=10, motionCard=15, iconSticker=30, caption=100） */; params?: Record<string, unknown> /* 自定义动效卡片专属入参 */; sfx?: string /* 入场音效 ID */; sfxVolume?: number; items?: Array<{ label: string; value?: number; decimals?: number /* 单项小数位数 0..6 */; unit?: string; highlight?: boolean; detail?: string; cells?: string[] /* data-table 后续各列 */; side?: "left" | "right"; icon?: string }>; anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"; scale?: number /* 单卡尺寸缩放 0.6..1.6，与 themeOverrides.cardScale 相乘 */; accentColor?: string /* 省略则跟随主题 */; backdropDim?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_motion_card"; sceneId: string; cardId: string }
  | { op: "upsert_icon_sticker"; sceneId: string; sticker: { id: string; icon: string /* 来自 icons_search 的 ID，或 path:/fill:/<svg> */; x?: number /* 0..1 */; y?: number /* 0..1 */; size?: number /* 0.02..0.6 */; zIndex?: number /* 默认 30，与 videoClips/imageClips/motionCards 共用排序栈 */; color?: string; bgColor?: string /* hex 或 theme-surface / theme-accent */; bgShape?: "none" | "circle" | "rounded" | "pill"; strokeWidth?: number; rotationDeg?: number; opacity?: number; label?: string; animation?: "pop" | "fade" | "draw" | "float" | "pulse" | "none"; sfx?: string /* 弹出音效 ID */; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_icon_sticker"; sceneId: string; stickerId: string }
  | { op: "upsert_sfx_event"; sceneId: string; event: { id: string; sfx: string /* 来自 sfx_search 的 ID 或外部音频路径 */; at: TimeAnchor /* 支持 sec / pct / 字幕 keyword 精准对齐 */; volume?: number; pitch?: number /* 0.5..2.0 */; durationSec?: number; variant?: 1 | 2 | 3 /* 省略则同一内置音效重复使用时自动轮换变体 */ } }
  | { op: "delete_sfx_event"; sceneId: string; eventId: string }
  | { op: "upsert_video_clip"; sceneId: string; clip: { id: string; file: string /* 本地 MP4/MOV 路径或 URL */; proxyFile?: string /* 可选短 GOP 预览代理路径，导出仍用 file */; caption?: string; layout?: "fullscreen" | "pip-right" | "pip-left" | "split-right" | "split-left"; rect?: [number, number, number, number] /* 归一化 [x,y,w,h] */; fit?: "cover" | "contain" | "fill"; sourceRotate?: 0 | 90 | 180 | 270; backdrop?: { kind: "blur"; blurPx?: number; brightness?: number; scale?: number }; trimInSec?: number; playbackRate?: number /* 0.05..16 */; speedRamp?: SpeedRamp; volume?: number /* 0..2 */; muted?: boolean; fadeSec?: number /* 0 为硬切 */; audioFadeSec?: number /* 跳剪边界音频防爆音淡入淡出秒数，默认 0.03 */; opacity?: number; zoomTracks?: Array<{ startSec: number; endSec: number; x?: number /* 0..1 */; y?: number /* 0..1 */; toX?: number; toY?: number; zoom?: number /* 1..5, 默认 1.8 */; easeSec?: number /* 0.05..3, 默认 0.35 */; timebase?: "media" | "clip" /* 默认 "media" */ }> /* Clip 级局部推拉镜头，只缩放视频内容，绝不放大卡片与字幕 */; cursorTrack?: { file: string /* events.jsonl 路径 */; style?: "macos" | "windows" | "dot"; scale?: number /* 0.4..3 */; clickRipple?: boolean; rippleColor?: string /* #rrggbb */; smoothMs?: number /* 0..250, 默认 45 */; hideIdleSec?: number /* 0..30 */; timeOffsetSec?: number } /* 原生矢量光标与点击波纹层 */; zIndex?: number /* 默认 0 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean; borderColor?: string /* hex / "theme-accent" / "theme-hairline" / "none" */; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_video_clip"; sceneId: string; clipId: string }
  | { op: "speed_ramp_beats"; sceneId: string; clipId: string; base?: number; peak?: number; hitHoldFrames?: number; decaySec?: number; preCutAccel?: boolean; beats?: number[]; everyNthBeat?: number }
  | { op: "split_video_clip"; sceneId: string; clipId: string; atSec: number /* 场景局部时间（秒） */; newClipId?: string }
  | { op: "assemble_talking_head_cut"; sourceRotate?: 0 | 90 | 180 | 270; sourceFile: string /* 原始长口播 MP4 */; proxyFile?: string /* 来自 media_ensure_proxy 的预览代理 */; title?: string; aspect?: "16:9" | "9:16"; theme?: string; autoJumpCutZoom?: number /* >1 时自动在相邻跳剪间交替 1.0x ↔ scale 景别跳切，推荐 1.12–1.15 */; audioCrossfadeSec?: number /* 默认 0.035s 防跳剪爆音 */; cuts: Array<{ id?: string; title?: string; inSec: number /* 原片入点秒 */; outSec: number /* 原片出点秒 */; playbackRate?: number; speedRamp?: SpeedRamp; zoomScale?: number /* 显式覆盖单段景别 */; narration?: string; captionTimeBase?: "source" | "clip"; captions?: Array<CutTimedText & { words?: CutTimedText[] }>; callout?: { kicker?: string; title: string; subtitle?: string; anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"; sfx?: string } }> }
  | { op: "upsert_image_clip"; sceneId: string; clip: { id: string; file: string /* 本地 PNG/JPG/WebP/GIF/SVG/AVIF 路径或 URL/data URI */; caption?: string; layout?: "fullscreen" | "center" | "pip-right" | "pip-left" | "top-right" | "top-left" | "split-right" | "split-left"; rect?: [number, number, number, number]; fit?: "contain" | "cover" | "fill" | "scroll-y" /* scroll-y 自动滚屏展示长截图 */; fadeSec?: number; opacity?: number; zIndex?: number /* 默认 10，自然叠在全屏视频之上 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean /* PNG 透明抠图自动沿轮廓投射阴影 */; borderColor?: string; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_image_clip"; sceneId: string; clipId: string }
  | { op: "upsert_scene3d_clip"; sceneId: string; clip: { id: string; title?: string; script?: string /* 相对/绝对 .mjs 路径或 builtin://hero-showcase|product-turntable|data-sculpture */; code?: string /* 内联 ESM 脚本 */; modelFile?: string /* .glb/.gltf */; assets?: Record<string, string>; studio?: "studio-softbox" | "golden-rim" | "cyber-dark" | "minimal-daylight" | "none"; background?: string /* hex 或 "transparent" */; post?: { bloom?: boolean; bloomStrength?: number; bloomRadius?: number; bloomThreshold?: number; vignette?: number; exposure?: number; toneMapping?: "aces" | "neutral" | "none" }; fov?: number; renderScale?: number; params?: Record<string, number | string | boolean>; paramsSchema?: Record<string, AssetParamDef>; layout?: ImageClipLayout; rect?: [number, number, number, number]; fit?: "cover" | "contain" | "fill"; fadeSec?: number; opacity?: number; zIndex?: number /* 默认 5 */; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_scene3d_clip"; sceneId: string; clipId: string }
  | { op: "upsert_text_clip"; sceneId: string; clip: { id: string; style?: string; spans?: TextSpan[]; box?: TextBox; text?: string /* \n 换行 */; x?: number; y?: number /* 锚点相对画布，-1..2，默认居中 */; align?: "left" | "center" | "right"; valign?: "top" | "middle" | "bottom" /* 文字块哪一侧落在锚点上 */; fontFamily?: string /* 任意已安装字体名，或 theme-display（默认）/ theme-sans / theme-serif / theme-mono */; fontSize?: number /* 以画面短边 1080 为基准的 px，默认 72 */; fontWeight?: number /* 100..900，默认 600 */; italic?: boolean; letterSpacing?: number /* em，0.1 = 字号的十分之一 */; lineHeight?: number /* 默认 1.3 */; maxWidth?: number /* 画布宽度占比，超出自动换行 */; color?: string /* #rrggbb、#rrggbbaa、theme-text、theme-accent */; strokeColor?: string; strokeWidth?: number; shadowColor?: string; shadowBlur?: number; shadowX?: number; shadowY?: number; rotationDeg?: number; opacity?: number; fadeSec?: number; blurPx?: number; zIndex?: number /* 默认 20 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_text_clip"; sceneId: string; clipId: string }
  | { op: "set_beat_grid"; clear?: boolean; bpm?: number /* 20..400 */; beats?: number[] /* 绝对秒；省略则按 bpm + startSec 生成节拍器网格 */; downbeats?: number[]; startSec?: number; beatsPerBar?: number /* 默认 4 */; source?: string }
  | { op: "kinetic_sequence"; sceneId: string; id?: string /* 卡片 id，重复调用同 id 则整体替换（含生成的音效与特效） */; mode?: KineticTypeMode /* 默认 "word-slam" */; words: Array<string | { text: string; at?: TimeAnchor; highlight?: boolean; detail?: string; value?: number; unit?: string; sfx?: string }>; title?: string /* swap 的固定前缀 / stagger、mask 的整句 */; kicker?: string; subtitle?: string; backdrop?: KineticBackdrop; accentColor?: string; tempo?: number; anchor?: string; startBeat?: number /* 第 i 个词落在 beat startBeat + i*beatsPerWord（需 beatGrid） */; beatsPerWord?: number /* 默认 1 */; from?: TimeAnchor; to?: TimeAnchor /* 无节拍时在 from..to 内均分 */; sfx?: string /* 每词音效，如 "click-crisp" */; sfxVolume?: number; hitEffects?: Array<"flash" | "shake" | "zoom-punch" | "strobe"> /* 每词卡点特效 */; hitEvery?: number /* 每 n 个词触发一次，默认 1 */ }
  | { op: "set_project_effects"; effects: Array<{ asset: string; enabled?: boolean; params?: Record<string, unknown>; from?: EffectAnchor; to?: EffectAnchor }> }
  | { op: "set_audio_pronunciations"; pronunciations: Record<string, string>; mode?: "merge" | "replace" /* 更新 project.audio.pronunciations */ }
  | { op: "set_project_theme"; theme: string | null; overrides?: Record<string, string | number | null> | null }
  | { op: "set_portrait_layout"; layout?: PortraitLayout | null }
  | { op: "load_template"; template: string /* 如 "template-data-explainer" */; locale?: "zh" | "en" /* 模板文案语言，省略=跟随 Studio 界面语言 */ }
  | { op: "replace_project"; project: Record<string, unknown> };

type PortraitLayout = {
  title?: string; titleSize?: number; titleY?: number;
  label?: string; labelSize?: number; labelY?: number;
  sceneLabels?: Record<string, string>;
  captionSize?: number; captionY?: number;
  contentY?: number; background?: string;
};

type MotionTemplate =
  // AI 科普包（5 个）
  | "title-hero" | "formula-callout" | "code-card" | "flow-steps" | "metric-bars"
  // 编辑包 Wave 1（7 个）
  | "chapter-card" | "lower-third" | "quote-highlight" | "kpi-counter" | "compare-split" | "timeline-axis" | "line-chart"
  // 编辑包 Wave 2（5 个，补齐实拍标注、要点清单、占比环图、多列表格与无底框大字）
  | "callout-spotlight" | "bullet-list" | "donut-chart" | "data-table" | "kinetic-callout"
  // 课程聚焦包（3 个，补齐快捷键帽、光标点击演示与手绘批注）
  | "keystroke-badge" | "cursor-click" | "pen-annotate"
  // 快切发布会包（1 个，5 种 kineticMode）
  | "kinetic-type"
  // 自定义动效资产 URI（通过 assets_create_local / assets_install 注册）
  | `asset://local/${string}`
  | `asset://community/${string}/${string}`;

type KineticTypeMode = "word-slam" | "stagger" | "swap" | "hero-number" | "mask";
type KineticBackdrop = "none" | "canvas" | "accent" | "invert" | "alternate";

/** 场景全画幅背景（纯色 / 主题色令牌 / 线性或径向渐变），通过 `update_scene.patch.background` 设置。 */
type HexOrThemeColor = `#${string}` | "theme-canvas" | "theme-accent" | "theme-accent2" | "theme-text" | "theme-surface";
type SceneBackground =
  | HexOrThemeColor
  | {
      colors: [HexOrThemeColor] | [HexOrThemeColor, HexOrThemeColor] | [HexOrThemeColor, HexOrThemeColor, HexOrThemeColor]; // 1–3 色，单色=纯色填充
      kind?: "linear" | "radial"; // 默认 "linear"
      angleDeg?: number; // -360..360，默认 90（0=左→右，90=上→下，135=左上→右下）
    };

type EffectAnchor = TimeAnchor | { abs: number }; // abs 为项目起点后的绝对秒
type SpeedRamp = {
  keys: Array<{
    at: { sec: number } | { pct: number } | { beat: number; offsetSec?: number };
    rate: number; // 0.05..16
    ease?: "linear" | "hold" | "easeIn" | "easeOut" | "easeInOut";
    easeRange?: [number, number]; // 拆分曲线时保存的归一化缓动区间
  }>;
  preserveDuration?: boolean;
};
type MediaEase = "linear" | "easeOutCubic" | "easeInOutCubic" | "easeOutBack" | "easeOutExpo";
type MediaTransitionKind = "none" | "cut" | "fade" | "pop" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "zoom-in" | "zoom-out" | "wipe-left" | "wipe-right" | "wipe-up" | "tilt-in";
type MediaTransitionSpec = MediaTransitionKind | { kind: MediaTransitionKind; durationSec?: number; ease?: MediaEase; distance?: number };
type MediaContinuousKind = "none" | "ken-burns-in" | "ken-burns-out" | "pan-left" | "pan-right" | "pan-up" | "pan-down" | "float" | "handheld" | "pulse";
type MediaMotionSpec = MediaContinuousKind | { kind: MediaContinuousKind; intensity?: number; speed?: number };
type MediaKeyframe = { at: TimeAnchor /* sec/pct 相对素材起播；keyword 自动对齐字幕 */; x?: number; y?: number; scale?: number; rotationDeg?: number; opacity?: number; blurPx?: number; ease?: MediaEase };
```

图片、视频和文字从全片 0 秒开始时，省略 `enter` 和 `fadeSec` 默认直接显示。满幅图片或视频 `rect: [0,0,1,1]` 在后续场景也默认直接显示。显式过渡优先，原有出场和画框样式不变。首尾都硬切可用 `enter: "cut", exit: "cut"`。

### 横屏内容嵌入竖屏

`set_portrait_layout` 整体替换工程的 `portraitLayout`，不改变原画幅、剪辑点和声音。传 `layout: {}` 或省略 `layout` 启用默认版式，传 `layout: null` 移除。增量调整前用 `project_get_context` 读取原有 `portraitLayout` 并保留仍需使用的字段。支持 `projectPath` 和 `dryRun`。

```json
{
  "ops": [{
    "op": "set_portrait_layout",
    "layout": {
      "title": "卧推，肩膀为什么先酸？",
      "sceneLabels": { "S02": "对比两组的肩头位置", "S05": "盯住右图的橙色箭头" },
      "captionSize": 46,
      "captionY": 0.72,
      "background": "#000000"
    }
  }]
}
```

字号按 1920 像素高的竖屏设置，范围 8–256。标题、标签、字幕的默认字号分别为 64、36、46。各 `Y` 值表示从顶部量起的中心高度比例，`titleY`、`labelY`、`captionY` 为 0–1，`contentY` 为 0.16–0.84。背景色用 `#RRGGBB`。场景 ID 未列在 `sceneLabels` 时使用 `label`，空字符串隐藏该场标签。可用 `render_frame_at` 在相同 `timeSec` 分别传 `aspect: "16:9"` 和 `aspect: "9:16"` 复核。

### 视频变速

`speedRamp` 的 `sec` / `pct` 相对于片段入点，`beat` 对应 `audio.beatGrid.beats` 的零基索引。每个关键帧的缓动作用于它到下一关键帧的区间，缺省为 `linear`。设置 `preserveDuration: true` 时，`upsert_video_clip` 保留源媒体范围并调整片段的时间轴出点；调整后的出点须在场景内。`assemble_talking_head_cut` 对带曲线的剪辑根据源片范围推算时长，并按曲线换算源片字幕的时间戳。

`speed_ramp_beats` 用片段所在时间段的项目鼓点生成速度曲线。默认 `base=1`、`peak=4`、`hitHoldFrames=5`、`decaySec=0.15`、`preCutAccel=true`。可用 `beats` 传入整个项目的鼓点索引，或用 `everyNthBeat` 在片段内每隔 N 个鼓点触发。该操作替换当前速度曲线并保留当前时间轴区间。

带曲线或超出浏览器 0.25–4 倍播放范围时，工作台用静音逐帧定位预览。导出与审片混音按曲线的媒体时间分段，变化区间采用约 50 毫秒一段的变调重采样。恒定倍速继续使用 `atempo`。导出逐帧核对实际解码的画面，取错会依次重新定位、重开解码器再取；仍不对就让导出失败，因此成片的 `frameMismatch` 恒为 0，`frameRecovered` 记录救回的帧数。帧率不规则的素材无法逐帧核对，按时间定位。

用 `set_project_effects` 为闪白、震屏或遮幅设置 `from: { abs: 1.75 }`、`to: { abs: 2.25 }`，可让特效按项目时间跨越场景。结束时刻为开区间。

### 官方预设速查（完整字段语义见 `assets_list` 中各资产 `description`）
- **主题 (`project.theme`，共 12 套)**：`asset://official/theme-gemini-obsidian`、`theme-parchment-antique`、`theme-editorial-paper`（浅色）、`theme-documentary-noir`、`theme-blackboard-math`、`theme-swiss-mono`（浅色）、`theme-apple-keynote`（浅色，Apple 发布会亮白）、`theme-apple-pro-dark`（Apple Pro 暗黑）、`theme-linear-midnight`（Linear 极客暗夜）、`theme-notion-warm`（浅色，Notion 暖白笔记）、`theme-vox-journal`（浅色，Vox 信息图杂志）、`theme-cyber-neon`（霓虹数据科技）。主题统一驱动动效卡、字幕、无地图画布底色与转场幕色；`themeOverrides` 可局部覆盖 `cardScale`、`fontScale`、`captionScale`、`accent`、`radius`、`fontDisplay` 等令牌（完整令牌表见 §4.3，或调 `assets_list(kind="theme")` 查看每个主题 `paramsSchema` 默认值）。

---

## 4.1 主工程格式（`.mappie.json`，Schema v1 最小可运行示例）

> **注意区分**：本地保存与 `project_open_file` 读取的主工程文件固定为 **`schemaVersion: 1`**（而非只读视图 `project_export_v2` 的 `schemaVersion: 2`）。也可直接调用 `project_create` 在工作目录生成合法骨架，**非地图工程无需写 `map` 和 `scene.camera`**（系统会自动填入禁用地图默认值与静态相机）。

<!-- minimal-mappie-project-example:start -->
```json
{
  "schemaVersion": 1,
  "meta": {
    "id": "demo-explainer",
    "title": "AI 推理加速入门",
    "fps": 30,
    "aspect": "16:9",
    "resolution": [1920, 1080]
  },
  "theme": "asset://official/theme-apple-keynote",
  "themeOverrides": {
    "accent": "#0071e3",
    "cardScale": 1.15,
    "captionScale": 1.05
  },
  "scenes": [
    {
      "id": "S01",
      "title": "开场",
      "leadSec": 0.25,
      "tailSec": 0.4,
      "voice": {
        "file": "vo_s01.wav",
        "durationSec": 4.2,
        "narration": "欢迎来到 Pie AICut。今天我们用三分钟讲清楚推理加速。",
        "captions": [
          { "text": "欢迎来到 Pie AICut。", "start": 0.0, "end": 1.8 },
          { "text": "今天我们用三分钟讲清楚推理加速。", "start": 2.02, "end": 4.2 }
        ]
      },
      "motionCards": [
        {
          "id": "mc_hero",
          "template": "title-hero",
          "title": "推理加速三件事",
          "subtitle": "量化 · 批处理 · KV Cache",
          "anchor": "center",
          "scale": 1.1,
          "from": { "pct": 0.05 },
          "to": { "pct": 0.95 }
        }
      ],
      "transitionOut": {
        "asset": "asset://official/transition-crossfade",
        "durationSec": 0.4
      }
    },
    {
      "id": "S02",
      "title": "核心代码",
      "voice": {
        "durationSec": 3.5,
        "narration": "核心内核只需要三行矩阵计算。",
        "captions": [
          { "text": "核心内核只需要三行矩阵计算。", "start": 0.0, "end": 3.5 }
        ]
      },
      "motionCards": [
        {
          "id": "mc_code",
          "template": "code-card",
          "title": "kernel.ts",
          "body": "const scores = matmul(Q, transpose(K));\nconst scaled = mulScalar(scores, 1 / Math.sqrt(dk));\nreturn matmul(softmax(scaled), V);",
          "anchor": "center",
          "from": { "sec": 0.1 },
          "to": { "pct": 0.95 }
        }
      ]
    }
  ],
  "audio": {
    "targetLufs": -14.0,
    "truePeakDb": -1.5
  }
}
```
<!-- minimal-mappie-project-example:end -->

- 顶层可选字段：`map`（默认关闭，`{ "enabled": false }` 也可省略内部字段）、`effects`（全局特效数组）、`audio.bgm`（`{ file, loop, duckGain, openGain, fadeSec }`）、`factions` / `places` / `routes` / `media`（历史地图工程使用）。
- 场景时间总长计算：`durationSec = leadSec + voice.durationSec + tailSec`；若场景包含更长的 `videoClips`，以最长媒体为准。`voice.captions` 里的 `start`/`end` 相对 `voice` 起播时刻（即场景局部 `leadSec` 之后）。

---

<!-- section:motion -->

## 4.2 全部 21 个动效卡片模板字段速查 (`card.template`)

所有模板共用可选字段：`id`、`template`、`anchor`（`"center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"`；当启用 `effect-letterbox` 如 `2.35:1` 遮幅时，角落/边缘锚点、地图左上角 HUD 与 PiP 会自动缩进到可见安全区内）、`scale`（`0.6..1.6`）、`accentColor`（`#rrggbb`）、`backdropDim`（`0..1`）、`icon`、`sfx`、`sfxVolume`、`from`、`to`，以及快切节奏字段：`enter` / `exit`（`MediaTransitionSpec`；`"cut"` = 硬切无淡入淡出、`exit: "cut"` 时卡片在 `to` 精确消失便于背靠背硬切；省略则保持旧版 0.3s 淡入淡出）、`tempo`（`0.25..4`，内部入场/计数/逐行动画整体加速倍率，快切推荐 `1.5–2`）。

| 分类 | `template` | 核心正文字段 | `items[]` / 专用字段说明 |
|---|---|---|---|
| **AI 科普包** | `title-hero` | `title` 主标题、`subtitle` 副标题、`icon` | 无 `items`（开场/概念大标题卡） |
| **AI 科普包** | `formula-callout` | `title`、`subtitle`（右上角出处）、`body`（居中公式） | `items[].label`（符号）+ `detail`（解释） |
| **AI 科普包** | `code-card` | `title`（窗口文件名）、`body`（`\n` 换行代码） | 无 `items`（打字机逐字揭示 + 行号） |
| **AI 科普包** | `flow-steps` | `title`、`subtitle` | `items[].label`（步骤）+ `detail`（说明）+ `icon` |
| **AI 科普包** | `metric-bars` | `title`、`unit`、`decimals`、`maxValue` | `items[].label` + `value`（支持小数与 `< 1` 量纲）+ `decimals` + `unit` + `highlight` + `icon` |
| **编辑包 W1** | `chapter-card` | `kicker`（章节号水印）、`title`、`subtitle` | `anchor="center"` 时：省略/`0` 默认 `0.96` 整屏遮罩，传入 `backdropDim` (`0.05..0.9`) 精确控制遮罩透明度以透出底层画面（传 `params: { backdropOpacity: 0 }` 可完全透明）；其他锚点为紧凑角标 |
| **编辑包 W1** | `lower-third` | `kicker`（顶部标签）、`title`（姓名/地名）、`subtitle`（头衔）、`icon` | 自动避让字幕，适合人物/地点介绍 |
| **编辑包 W1** | `quote-highlight` | `title`、`kicker`（署名）、`body`（引文正文）、`footnote` | `items[].label`（需要荧光笔划出的原文片段） |
| **编辑包 W1** | `kpi-counter` | `title`、`unit`、`footnote` | `items[].label` + `value` + `unit` + `detail`（`+`/`−` 自动着色）+ `highlight` + `icon` |
| **编辑包 W1** | `compare-split` | `title`、`subtitle`、`footnote` | `columns: [左标题, 右标题]`；`items[].side="left"\|"right"` + `label` + `detail` + `value` |
| **编辑包 W1** | `timeline-axis` | `title`、`subtitle` | `items[].label`（年份/时间）+ `detail`（事件）+ `highlight`（呼吸光环） |
| **编辑包 W1** | `line-chart` | `title`、`subtitle`、`unit`、`footnote` | `items[].label`（X 轴）+ `value`（数值）+ `highlight`/`detail`（气泡标注） |
| **编辑包 W2** | `callout-spotlight` | `kicker`、`title`、`subtitle`/`body`、`footnote`、`icon` | `target: [x, y]`（0..1）、`targetRadius`（0.02..0.45）、`items`（1–3 条参数） |
| **编辑包 W2** | `bullet-list` | `kicker`、`title`、`subtitle`、`footnote`、`icon` | `listStyle: "numbered"\|"check"\|"bullet"`；`items[].label` + `detail` + `value` + `highlight` |
| **编辑包 W2** | `donut-chart` | `kicker`、`title`、`subtitle`、`unit`、`footnote` | `items[].label` + `value` + `detail` + `highlight`（突出扇区） |
| **编辑包 W2** | `data-table` | `kicker`、`title`、`subtitle`、`footnote` | `columns: string[]`（2–6 列）；`items[].label`（首列）+ `cells: string[]`（其余列）+ `highlight` |
| **编辑包 W2** | `kinetic-callout` | `kicker`（药丸标签）、`title`（2–12 字爆字）、`subtitle`/`body`、`icon` | 无底框高对比大字，适合实拍与竖屏口播 |
| **课程包** | `keystroke-badge` | `kicker`（软件名）、`title`（动作说明） | `items[].label`（按键如 `Ctrl`/`Shift`/`P`） |
| **课程包** | `cursor-click` | — | `points: Array<{ x, y, click?, label? } \| [x, y]>`（0..1 归一化坐标路径，对象与 `[x, y]` 元组均支持） |
| **课程包** | `pen-annotate` | `title`（批注文字） | `penShape: "circle"\|"box"\|"underline"\|"arrow"\|"check"\|"cross"` + `points: Array<{ x, y } \| [x, y]>`（如 `[{ x: 0.2, y: 0.3 }, { x: 0.7, y: 0.6 }]` 或 `[[0.2, 0.3], [0.7, 0.6]]`）或 `target: [x, y]` |
| **快切包** | `kinetic-type` | `kineticMode`、`title`、`kicker`、`subtitle`、`backdrop`、`tempo` | `word-slam`：`items[]` 每词一拍满屏爆字（`items[].at` 精确卡点，`highlight` 用强调色），`backdrop: "alternate"` 黑白反转；`stagger`：`title` 逐字升起，`items[].label` 为高亮词；`swap`：`title` 为固定前缀、`items[]` 为轮换词（带下划线追踪）；`hero-number`：`items[].value` + `unit` 巨型数字从上一个值计数滚动；`mask`：`title`（`\n` 换行）镂空大字透出底层画面，结尾穿字放大 |

---

<!-- section:assets -->

## 4.3 主题可调令牌表 (`project.themeOverrides`)

在选定 `project.theme` 后，可通过 `themeOverrides`（或 `set_project_theme`）按需覆写以下任意令牌（也可调用 `assets_list(kind="theme")` 读取每个主题 `paramsSchema` 中的当前默认值）：

| 分组 | 令牌键名 | 类型与范围 | 作用说明 |
|---|---|---|---|
| **尺寸缩放** | `cardScale` | `number` (`0.7..1.5`，默认 `1`) | 全局放大/缩小所有动效卡片尺寸与内边距，放大时自动保持在安全区内 |
| **尺寸缩放** | `fontScale` | `number` (`0.75..1.5`，默认 `1`) | 额外放大/缩小卡片内文字字号（如嫌 Apple 主题卡片字号偏小可设为 `1.15..1.25`） |
| **尺寸缩放** | `captionScale` | `number` (`0.7..1.6`，默认 `1`) | 底部对白/旁白字幕字号倍率（放大时自动抬高卡片底部安全边距防重叠） |
| **画布与主色** | `mode` | `"dark" \| "light"` | 控制阴影方向与亮暗适配策略 |
| **画布与主色** | `canvas` | `#rrggbb` | 无地图模式下的画布底色 |
| **画布与主色** | `canvasGlow` | `"r, g, b" \| null` | 角落环境柔光色晕 RGB 三元组（传 `null` 关闭） |
| **画布与主色** | `accent` / `accent2` | `#rrggbb` | 主强调色 / 次强调色（双栏对比 A 侧、流程图连线等） |
| **画布与主色** | `positive` / `negative` | `#rrggbb` | 涨跌与正负指标语义色 |
| **画布与主色** | `highlight` | `rgba(...)` | `quote-highlight` 荧光笔底色 |
| **卡片表面** | `surface` / `surfaceRaised` / `surfaceChip` | `rgba(...)` / `#rrggbb` | 卡片主底面 / 浮起嵌套底面 / 标签芯片底色 |
| **卡片表面** | `hairline` / `track` | `rgba(...)` | 卡片描边分割线 / 图表空轨道底色 |
| **卡片表面** | `radius` / `borderWidth` | `number`（1080p 像素） | 卡片圆角半径（如 Apple 22、Swiss 0）/ 描边线宽 |
| **卡片表面** | `shadow` / `shadowBlur` / `scrim` | `rgba(...)` / `number` / `"r, g, b"` | 卡片投影颜色与模糊半径 / `backdropDim` 压暗幕基色 |
| **文字与排版** | `text` / `textMuted` / `textFaint` / `onAccent` | `#rrggbb` | 主文字 / 次文字 / 脚注淡字 / 实心强调块反白字 |
| **文字与排版** | `fontDisplay` / `fontSans` / `fontMono` / `fontSerif` | `string`（CSS 字体栈） | 标题大字 / 正文 / 等宽代码数字 / 衬线字体 |
| **文字与排版** | `displayWeight` / `quoteFont` | `number` / `"serif" \| "sans"` | 大标题字重（如 `700`–`900`）/ 引文卡正文字体风格 |
| **底部字幕** | `captionFill` / `captionStroke` | `#rrggbb` / `rgba(...)` | 字幕填充色 / 字幕描边色 |

---

<!-- section:map -->

## 4.4 历史地图工程 Schema 速查 (`map` / `factions` / `places` / `routes`)

启用地图模式（`map.enabled: true`）时，工程顶层与场次支持以下完整字段契约：

- **阵营 (`project.factions`)**：`Record<string, { name: string; fill: "#rrggbb"; stroke?: "#rrggbb"; fillOpacity?: number (0..1); hatched?: boolean; hatchColor?: "#rrggbb"; legend?: boolean (默认 true) }>`
  - `fillOpacity` 省略时沿用引擎内置透明度；`hatched` 在疆域和图例上画 45° 斜线。
- **地名点 (`project.places[]`)**：`{ id: string; name: string; lon: number (-180..180); lat: number (-90..90); tier?: "capital" | "major" | "city" | "battle" | "region" (默认 "city"); labelOffset?: "right" | "left" | "top" | "bottom"; symbol?: "dot" (默认) | "diamond" (战场) | "ring" (空心圈); symbolColor?: string }`
  - `labelOffset` 省略时由引擎/用户手动布局决定（默认 `"right"`），也可用 `auto_avoid_labels` 批量自动避让。
- **军事/行军路线 (`project.routes[]`)**：
  ```ts
  {
    id: string;
    kind: "attack" | "retreat" | "dashed" | "railway" | "blockade" | "frontline" | "trail"; // 默认 "attack"
    faction: string; // 对应 project.factions 的键
    waypoints: Array<[number, number]>; // 至少 2 个 [lon, lat] 控制点，自动样条平滑
    widthPx?: number; // 1..24，默认 5.0
    arrowScale?: number; // 0..3，箭头大小倍率，默认 1，0 = 无箭头
    label?: { text: string; at?: "start" | "end"; dx?: number; dy?: number };
  }
  ```
  - 7 种 `kind` 语义：`attack`（实线进攻箭头）、`retreat`（虚线撤退箭头）、`dashed`（虚线行军/调动）、`railway`（铁路线，无箭头）、`blockade`（封锁线，虚线、无箭头）、`frontline`（战线，无箭头）、`trail`（小路/转战轨迹）。
- **河流网络 (`project.map.rivers`)**：**在 8K 烘焙底图 (`bakedBasemap`) 与 Terrarium DEM 模式下均会渲染矢量河网层**：
  ```ts
  {
    enabled?: boolean;      // 默认 true（map.enabled=false 时默认 false）
    minScaleRank?: number;  // 1..12，默认 7。过滤内置 Natural Earth 河网 (sr <= minScaleRank)；数字越小代表越主干的大河（如 1=长江/黄河级，6=主要支流）
    color?: string;         // #rrggbb，省略时随 stylePreset 自适应（暗色 #4489b5 / 羊皮纸 #4a7596）
    opacity?: number;       // 0..1
    widthScale?: number;    // 0.25..4 河网线宽倍率
    custom?: Array<{        // 自定义战役级支流（如赤水河），无需再用 route.kind="trail" 模拟河流
      id: string;
      name?: string;
      waypoints: Array<[number, number]>; // [lon, lat][]
      widthPx?: number;     // 0.5..20，默认 3.2
      color?: string;       // #rrggbb
      smooth?: boolean;     // 默认 true（样条平滑）
      label?: { text: string; at?: "start" | "middle" | "end"; dx?: number; dy?: number };
    }>;
  }
  ```
- **底图与视觉配置 (`project.map`)**：
  - `stylePreset`：`"mappie-classic-dark" | "parchment-antique" | "tactical-slate"`
  - `geopack`（如 `"asset://official/geopack-china-cycles-8k"`）、`bakedBasemap`（`{ url, boundsMeters: [minX, minY, maxX, maxY], lon0?, lat0? }`；`url` 可为 `asset://`、http(s)、绝对路径或相对工程文件的路径；边长上限随显卡，通常 16384，超出时自动缩小）、`projection`（`{ type: "laea", lon0, lat0 }`）、`bounds`（`[minLon, minLat, maxLon, maxLat]`）、`inset`（`{ enabled, preset: "south-china-sea" | "custom", position: "bottom-left" | "bottom-right", linkedRegionId? }`）。
  - `labelScale?: number`（0.6..2，地名字号倍率）。
  - `lakes?: { enabled?: boolean; color?: "#rrggbb"; opacity?: number }`：湖泊盖在疆域填色之上；省略时，有疆域数据的工程默认开启。
  - `borders?: { mode?: "all" (默认) | "faction" | "none"; color?: "#rrggbb"; opacity?: number }`：`faction` 只画不同势力之间的界线，同一势力内部不画，并随 `territoryChanges` 更新。
  - `territoryBlend?: "linear" (默认) | "srgb"`：`srgb` 时 `fillOpacity` 的观感与 CSS / SVG / Photoshop 一致，暗部不会偏色。
- **疆域数据**：打开 `<工程目录>/project.mappie.json` 时自动读取同目录的 `geo/territories.geojson`（每个 feature 需要 `properties.id`、`name`、`initialOwner`）。没有该文件时不显示疆域，也不会沿用上一个工程的疆域。
- **场次地图事件 (`scene`)**：
  - `camera` / `camera916`：`Array<{ at: TimeAnchor; center: [lon, lat]; widthKm: number; pitchDeg?: number (0..70); bearingDeg?: number (-180..180); ease?: "linear" | "easeInOutCubic" }>`
  - `routeEvents[]`：`{ routeId: string; from: TimeAnchor; to: TimeAnchor; ease?: "linear" (默认) | "smooth" (先快后缓); until?: string; fadeOutSec?: number (0..5) }`；`until` 让画好的路线保留到该场次（id）结束，`fadeOutSec` 为之后的淡出时长。
  - `territoryChanges[]`：`{ regionId: string; toFaction: string; at: TimeAnchor; durationSec?: number; mode?: "fade" | "ripple" }`
  - `visiblePlaces: string[]`（引用 `project.places[].id`）
- **历史地图组件 (`scene.mapKit`)**：随场次写入，可用 `update_scene` 的 `patch: { mapKit: {...} }` 设置（**整个 `mapKit` 对象会被替换**，请先取回再合并）。已有 `shots` / `notes` / `ripples` / `ranges` / `pointers` / `counter` / `tone` / `brandLabel`，另有：
  ```ts
  type MapTime = number /* 0..1，本场占比 */ | TimeAnchor;
  type MapAnchor = string /* 地名 id，或 "r:<routeId>"（终点）/ "r:<routeId>@0.4"（沿线比例） */ | [lon: number, lat: number];

  marks?: Array<{
    id?: string;
    kind: "unit" /* 兵力框 + 番号 */ | "flash" /* 交火闪点 */ | "siege" /* 合围圈 */ | "cross" /* 红叉 */ | "fort" /* 工事菱形 */
        | "occupied" | "ring" | "dot" | "mine" /* 水雷 */ | "break" /* 破袭 */ | "whiteflag" | "doubtful" /* 存疑虚线圈 */;
    at: MapAnchor | MapAnchor[];          // 给多个时依次出现，间隔 0.2 s
    faction?: string; color?: "#rrggbb";  // color 优先
    text?: string;                        // unit：番号 / 兵力文字
    unitType?: "infantry" | "armor" | "mech" | "artillery" | "airborne" | "recon" | "hq" | "none"; // 默认 infantry
    unitSize?: "squad" | "platoon" | "company" | "battalion" | "regiment" | "brigade" | "division";
    side?: "left" | "right" | "center";   // unit：省略时自动放在地名的另一侧
    dx?: number; dy?: number;             // 1080p 像素偏移
    scale?: number;                       // 0.4..3
    from?: MapTime; to?: MapTime;         // 默认 0.1 出现，随本场结束淡出
    until?: string;                       // 保留到该场次（id）结束
  }>;

  areas?: Array<{                         // 叠加区域：画在路线之下
    id?: string;
    ring?: Array<[number, number]>;       // 3..4000 个 [lon, lat]，自动闭合；与 circle 二选一
    circle?: { at: MapAnchor; km: number };
    faction?: string; color?: "#rrggbb";
    fillOpacity?: number;                 // 默认 0.2；0 = 只描边。填充与描边要用不同颜色时写成两条
    hatched?: boolean; outline?: boolean /* 默认 true */; dashed?: boolean; smooth?: boolean;
    label?: string; labelAt?: MapAnchor;
    from?: MapTime; to?: MapTime; until?: string;
  }>;

  equipment?: Array<{                     // 84 种军事剪影（坦克 / 火炮 / 飞机 / 舰艇 / 列车…）
    id?: string;
    icon: string;                         // 如 "tank_ww2" "bomber_ww2" "destroyer" "carrier_side"；完整 ID 见 packages/schema/src/military-icons.ts
    at?: MapAnchor; on?: string;          // 停放点，或沿 routeId 移动，二选一
    from?: MapTime; to?: MapTime;         // on 的路线在本场有 routeEvent 时默认跟随箭头尖端
    gone?: MapTime; along?: [number, number];
    count?: number /* 1..24 */; formation?: "line" | "vee" | "column";
    fate?: { at: MapTime; kind: "sink" | "down" | "burn" };
    size?: number /* 16..160，默认 34 */; dx?: number; dy?: number; routeSide?: "left" | "right";
    faction?: string; color?: "#rrggbb";
    names?: string[]; labelPos?: "right" | "left" | "above" | "below";
  }>;

  title?: { text: string; sub?: string; big?: boolean /* 默认 true = 金色片名 */; from?: MapTime; to?: MapTime; dy?: number }; // 地图上的居中大标题，不遮地图
  captionScrim?: boolean;                 // 字幕后方压暗
  labelOffsets?: Record<string, "right" | "left" | "top" | "bottom">; // 本场地名方向，覆盖 place.labelOffset
  ```
  - `notes[].text` 超过卡片宽度时自动均衡折行（不拆数字、不让标点落到行首）。
  - 使用 `mapKit` 的场次，图例只列画面内出现的势力（疆域、路线、标记、区域、装备）；未使用的场次仍列出全部 `legend: true` 的势力。
  - `GET /api/layout?t=<秒>` / `layout_dump` 会返回 `kind: "map-mark"` 元素，并对标记压地名、标记互压，以及无法解析的锚点 / 路线 / `until` 给出 `warnings`。

---
<!-- section:assets -->

### 资产与模板

`assets_list(kind="textStyle")` 返回可直接写入文字层 `style` 的 URI。内置 `asset://official/textstyle-` 加 `white-shadow`、`gold`、`cream`、`show`、`ink`、`mint`。显式字段优先，`box` 同名子字段覆盖预设。

`assets_list(kind="bgm",q="温馨")` 只返回匹配的配乐，`assets_list(kind="sticker",q="汗珠")` 返回官方透明底贴纸（传给 `upsert_image_clip`）。音乐、音效和贴纸按 `media` 的标签、ID 前缀 `bgm-` / `sfx-` / `sticker-` 或音效分类筛选。可搜索名称、描述、标签、URI、ID、`mood`，结果中的 `mood`、`bpm`、`durationSec` 取决于清单。内置合成音效用 `sfx_search` 取 `sfx[]`。单色矢量反应图标可用 `icons_search(q="汗珠")`、`"无奈"`、`"点赞"` 查找后传给 `upsert_icon_sticker`。

官方生活类配乐共六首，按 `温馨` 可查到 `asset://official/bgm-km-light-thought-var-1` 和 `asset://official/bgm-km-laid-back-guitars`。使用前确认 `installed`，离线工程需保留本机安装文件。使用时请将相应资产的 `attribution` 复制到片尾或发布说明，并注明剪辑等改动。

- **工程模板 (`load_template`)**：`template-talking-head`（实拍/口播去 NG 推荐流程）、`template-fast-cut-launch`（快切/发布会卡点示例）、`template-history-documentary`、`template-data-explainer`、`template-paper-breakdown`、`template-vertical-knowledge`（9:16）、`template-ai-science`、`template-course-tutorial`（课程录屏/代码讲解）、`template-blank-studio`。**不确定怎么编排时，优先参考或克隆官方示例模板**，再用 `upsert_motion_card` / `upsert_video_clip` / `update_scene` 替换文案、数据与实拍素材：

| 创作场景 | 推荐官方示例模板 | 适用特点与内置范式 |
|---|---|---|
| **实拍 / 口播粗剪与去 NG** | `template-talking-head` | 完整演示 3 路预处理、文字稿去 NG 留最佳 Take、1.15× 跳剪景别、35ms 防爆音淡化、B-roll/花字包装与抽检交付 |
| **快切 / 发布会 / 产品宣传** | `template-fast-cut-launch` | 「如何使用 Pie AICut」示例：全片锚定 BGM 节拍网格（`{ beat: n }`），演示 `kinetic-type` 五种形态、卡点闪光/震屏/急推/频闪、真动势转场、场景渐变底色与卡拉 OK 逐词字幕；换 BGM 后重跑 `media_analyze_beats(apply=true)` 即自动对拍 |
| **财经 / 数据解读 / 复盘** | `template-data-explainer` | KPI 计数、折线/环图/多列表格、微聚焦镜头与 DSP 音效卡点 |
| **论文 / 技术架构拆解** | `template-paper-breakdown` | 公式推导、代码卡片、架构流程图、双栏对比与核心结论标注 |
| **9:16 竖屏知识 / 短视频** | `template-vertical-knowledge` | 竖屏纵向安全区、无底框大字 `kinetic-callout`、紧凑快节奏切镜 |
| **软件教学 / 录屏 / 代码课** | `template-course-tutorial` | `effect-focus-zoom` 推镜聚焦、快捷键帽、光标点击演示与手绘批注 |
| **AI 科普 / 图文动效混剪** | `template-ai-science` | 概念引入、流程拆解、指标对比与 SVG 矢量贴纸编排 |
| **历史纪录片 / 地图推演** | `template-history-documentary` | 历史地理底图、多阶段语义运镜与 `pie-map-kit` 专属历史地图组件 |
| **完全自定义自由起步** | `template-blank-studio` | 空白画布起步，适合已有明确自研编排规范时使用 |
<!-- section:motion -->

- **自定义动效卡片（Custom Motion Cards，轨 A 数据免授权 + 轨 B 代码沙箱授权）**：
  `scene.motionCards[].template` 除了 21 个内置模板名，也接受 `asset://local/<id>` 与 `asset://community/<namespace>/<id>`（通过 `assets_create_local` 写入，通过 `card.params` / `card.items` 传参）：

  #### 轨 A1 — 声明式 JSON 原语 (`trustLevel: "data"`, `entry: "motion-spec.json"`)
  - **严格校验**：顶层与所有节点均启用 `.strict()` 严格字段校验，**未识别字段会在 `assets_create_local` 保存时立即报错**（含字段拼写提示），运行时问题（空数组、表达式错误、未设颜色的空图形）会写入 `layout_dump.warnings`。
  - **顶层字段**：`schemaVersion`（`1`）、`kind`（`"declarative-motion"`）、`width`（默认 `680`，支持数字或表达式）、`height`（默认 `340`，如 `"92 + count * 56"`）、`padding`（`0..160`，默认 `24`）、`clip`（布尔，默认 `false`）、`background`（`"card" | "none" | "glass"`，默认 `"card"`）、`stroke`（可选，颜色或表达式如 `"theme.accent"`）、`nodes`（必填，节点数组，最多 200 个）。
  - **9 种节点契约（所有数值字段均支持数字或表达式字符串）**：

  | `type` | 必填字段 | 可选字段（严格白名单，禁止未列出字段） | 说明 |
  |---|---|---|---|
  | `box` | — | `when`, `x`, `y`, `width`, `height`, `radius`, `fill`, `fillOpacity`, `stroke`, `strokeWidth`, `strokeOpacity`, `shadow`, `opacity` | 背景面板矩形（`fill` 默认 `theme.surface`，`stroke` 默认 `theme.hairline`） |
  | `rect` | `width`, `height` | `when`, `x`, `y`, `radius`, `fill`, `fillOpacity`, `stroke`, `strokeWidth`, `opacity` | 矩形/进度条；未传 `fill` 与 `stroke` 时报 `CUSTOM_MOTION_EMPTY_NODE` |
  | `circle` | `cx`, `cy`, `r` | `when`, `fill`, `fillOpacity`, `stroke`, `strokeWidth`, `opacity` | 圆形；未传 `fill` 与 `stroke` 时报 `CUSTOM_MOTION_EMPTY_NODE` |
  | `line` | `x1`, `y1`, `x2`, `y2` | `when`, `stroke`, `strokeWidth`, `lineCap` (`butt\|round\|square`), `dash` (`number[]`), `opacity` | 直线 |
  | `path` | `d` | `when`, `x`, `y`, `scale`, `fill`, `stroke`, `strokeWidth`, `opacity` | SVG Path 路径；`d` 支持 `{{expr}}` 插值 |
  | `text` | `x`, `y`, `content` | `when`, `fontSize` (**注意不是 `size`**), `fontWeight`, `fontFamily` (`sans\|mono\|serif`), `align` (`left\|center\|right`), `baseline` (`top\|middle\|bottom\|alphabetic`), `color`, `fill` (`color` 别名，均支持 `"theme.accent"` / 表达式), `fillOpacity`, `maxWidth`, `opacity` | 文本；`content` 支持 `{{expr}}` 模板插值 |
  | `icon` | `icon`, `x`, `y` | `when`, `size`, `color`, `strokeWidth`, `drawProgress`, `opacity` | 矢量图标（传入 `icons_search` 返回的 ID） |
  | `group` | `children` | `when`, `x`, `y`, `scale`, `opacity` | 局部坐标平移/缩放容器 |
  | `repeat` | `children` | `when`, `opacity`, `from` (默认 `"items"`，支持 `"params.bars"` 或 `"{{...}}"`), `as` (默认 `"item"`), `indexAs` (默认 `"index"`), `startX`, `startY`, `stepX`, `stepY` | 遍历数组并在 `(startX + stepX*index, startY + stepY*index)` 原点下绘制 `children`（子节点坐标相对该原点）；非数组/空数组报 `CUSTOM_MOTION_REPEAT_NON_ARRAY` / `CUSTOM_MOTION_REPEAT_EMPTY` |

  - **安全表达式作用域与内置函数**：
    - 作用域变量：`progress` (`0..1`)、`elapsedSec`、`durationSec`、`scale`、`s`、`portrait`、`width`、`height`、`padding`、`card`、`params` (`card.params ?? {}`)、`theme` (`ThemeTokens`)、`items` (`card.items ?? []`)、`count` (`items.length`)；`repeat` 内额外提供 `item`（及 `as` 别名）、`index`（及 `indexAs` 别名）、`offsetX`、`offsetY`。常量：`true`、`false`、`null`、`undefined`、`PI`。
    - 内置函数（**严禁写 `Math.max` 等 `Math.` 前缀，直接写函数名**）：`clamp(x, lo, hi)`、`clamp01(x)`、`lerp(a, b, t)`、`min(...)`、`max(...)`、`abs(x)`、`floor(x)`、`ceil(x)`、`round(x, decimals?)`、`sin(x)`、`cos(x)`、`pow(a, b)`、`sqrt(x)`、`easeOutCubic(t)`、`easeInOutCubic(t)`、`easeOutBack(t)`、`easeOutExpo(t)`、`formatNumber(val, decimals?)`、`countDecimals(val)`、`withAlpha(color, alpha)`、`truncate(s, maxLen?)`、`len(x)`、`str(x)`、`num(x, fallback?)`。
    - 颜色字段（`color`/`fill`/`stroke`）可直接写 `#rrggbb`、`rgba(...)`、`theme.accent`、`{{theme.accent}}`、`row.color` 或三元表达式 `index === 0 ? theme.accent : theme.textMuted`。
  - **最小可运行 `motion-spec.json` 示例（`$0.50` 动画条形图）**：
    ```json
    {
      "schemaVersion": 1,
      "kind": "declarative-motion",
      "width": 640,
      "height": "96 + count * 56",
      "background": "card",
      "nodes": [
        { "type": "text", "x": 24, "y": 20, "content": "{{card.title}}", "fontSize": 22, "fontWeight": 700, "fill": "theme.accent" },
        {
          "type": "repeat",
          "from": "items",
          "startX": 24,
          "startY": 72,
          "stepY": 56,
          "children": [
            { "type": "text", "x": 0, "y": 0, "content": "{{item.label}}", "fontSize": 15, "color": "theme.text" },
            { "type": "rect", "x": 0, "y": 24, "width": "max(4, item.value * 420 * easeOutCubic(clamp01(progress * 2)))", "height": 14, "radius": 7, "fill": "index === 0 ? theme.accent : theme.accent2" },
            { "type": "text", "x": 436, "y": 20, "content": "${{formatNumber(item.value, 2)}}", "fontSize": 15, "fontFamily": "mono", "fill": "theme.textMuted" }
          ]
        }
      ]
    }
    ```

  #### 轨 A2 — 帧驱动净化 SVG (`trustLevel: "data"`, `entry: "template.svg"`)
  - 支持上述同款 `{{expr}}` 变量插值，以及元素上的 `data-pie-anim="width: 0 -> 260, ease: easeOutCubic, start: 0, end: 1; ..."` 多属性分号规则（`ease` 可选 `easeOutCubic | easeInOutCubic | easeOutBack | easeOutExpo | linear`）；严格拒绝 `<script>`、`<foreignObject>`、`on*` 事件属性、`javascript:` 与外部 URL。

  #### 轨 B — 沙箱脚本渲染器 (`trustLevel: "community-code"`, `entry: "card.mjs"`)
  - **导出契约**（禁止 `import` / `import()`，保存时即做静态校验）：
    - `export function measure(card, ctx)`（可选）：`ctx` 为 `{ width, height, scale, theme }`，返回 `{ width, height }`（逻辑像素，自动按 `scale` 缩放）。
    - `export function render(draw, card, state, theme)`（**必填且必须同步**，也支持 `export default { measure, render }` 或 `export default function render(...)`）：`state` 为 `{ progress, elapsedSec, durationSec, width, height, scale }`，`theme` 为 `ThemeTokens`。
  - **完整 `draw` 接口表**（调用未定义方法会抛出明确错误；缺失 `fill`/`stroke` 或传入无效选项名会写入 `layout_dump.warnings`）：

  | 方法签名 | 参数 / `opts` 说明 |
  |---|---|
  | `draw.save()` / `draw.restore()` | 保存/恢复画布变换与透明度栈（最深 32 层） |
  | `draw.translate(x, y)` / `draw.scale(sx, sy)` / `draw.rotate(rad)` | 坐标系平移 / 缩放 / 弧度旋转 |
  | `draw.setAlpha(alpha)` | 设置全局透明度（`0..1`） |
  | `draw.glassCard(x, y, w, h, opts?)` | 主题毛玻璃底卡；`opts`: `{ radius?, fill?, stroke?, shadow? }` |
  | `draw.rect(x, y, w, h, optsOrFill?)` / `draw.fillRect(x, y, w, h, fillOrOpts)` | 矩形（亦支持单对象参数 `draw.rect({ x, y, w, h, ... })` 及第 5 参直接传颜色字符串）；`opts`: `{ fill?, stroke?, lineWidth?, r? }`（含圆角 `r`/`radius` 时自动画圆角矩形） |
  | `draw.roundedRect(x, y, w, h, r, optsOrFill?)` / `draw.roundRect(...)` | 圆角矩形；`opts`: `{ fill?, stroke?, lineWidth? }` 或直接传颜色字符串 |
  | `draw.circle(cx, cy, r, optsOrFill?)` | 圆形；`opts`: `{ fill?, stroke?, lineWidth? }` 或颜色字符串 |
  | `draw.line(x1, y1, x2, y2, optsOrStroke?, lineWidth?)` | 直线；`opts`: `{ stroke, lineWidth?, lineCap?, dash? }` 或直接传颜色字符串与线宽 |
  | `draw.path(d, opts?)` | SVG 路径；`opts`: `{ x?, y?, scale?, fill?, stroke?, lineWidth? }` |
  | `draw.text(content, x, y, optsOrColor?)` / `draw.fillText(...)` | 文本；`opts`: `{ fontSize?, fontWeight?, fontFamily?, color?, align?, baseline?, maxWidth? }`（亦容错 `fill` 别名或直接传颜色字符串；**注意用 `fontSize` 而非 `size`**） |
  | `draw.icon(icon, x, y, size, optsOrColor?)` | 矢量图标；`opts`: `{ color?, strokeWidth?, drawProgress? }` 或颜色字符串 |

  - **最小可运行 `card.mjs` 示例**：
    ```js
    export function measure() { return { width: 520, height: 180 }; }
    export function render(draw, card, state, theme) {
      draw.glassCard(0, 0, state.width, state.height, { radius: theme.radius });
      draw.text(card.title || "Cost", 24, 22, { fontSize: 20, fontWeight: 700, color: theme.accent });
      const w = Math.max(8, 360 * Math.min(1, state.progress * 2));
      draw.rect(24, 72, w, 18, { fill: theme.accent, r: 9 });
      draw.text("$0.50", 24, 108, { fontSize: 16, fontFamily: "mono", color: theme.text });
    }
    ```
  - **沙箱安全与诊断码**：在无 DOM/网络/存储的隔离 Web Worker 中运行（上限 2000 条绘图指令、单帧 50ms 超时熔断）。需用户在 Studio 顶部横幅审阅源码与文件 SHA-256 后手动点击“信任并启用”（API 仅可通过 `GET /api/assets/trust` 只读查询，无法自授）。`layout_dump.warnings` 会清晰报告全部诊断码：未授权 `CUSTOM_CODE_UNAPPROVED` / `CUSTOM_CODE_HASH_MISMATCH`、导出错误 `CUSTOM_CODE_MISSING_RENDER` / `CUSTOM_CODE_ASYNC_UNSUPPORTED`、编译或运行时异常 `CUSTOM_CODE_INIT_ERROR` / `CUSTOM_CODE_RUNTIME_ERROR` / `CUSTOM_CODE_WORKER_ERROR` / `CUSTOM_CODE_TIMEOUT`、静默空绘或调用提示 `CUSTOM_CODE_EMPTY_RENDER` / `CUSTOM_CODE_DRAW_WARNING` / `CUSTOM_CODE_COMMANDS_TRUNCATED`（声明式卡片对应报告 `CUSTOM_MOTION_EXPR_ERROR` / `CUSTOM_MOTION_EMPTY_NODE` / `CUSTOM_MOTION_REPEAT_ERROR` / `CUSTOM_MOTION_REPEAT_NON_ARRAY` / `CUSTOM_MOTION_REPEAT_EMPTY`）。
- **图层统一叠放栈 (`zIndex`) 与遮挡自检**：`videoClips`（默认 `0`）、`imageClips`（默认 `10`）、`textClips`（默认 `20`）、`motionCards`（默认 `15`）、`iconStickers`（默认 `30`）与字幕（`100`）按统一 `zIndex` 从小到大同栈绘制；`layout_dump` 自动检测含全屏前景覆盖（`zIndex > 0`）在内的真实遮挡，输出 `topId`/`occludedId` 与 `IoU`。
- **卡片编排约定**：同一时刻一张主卡；`chapter-card` 居中为全屏章节页；`lower-third` 自动落在左下并避让字幕；实拍 MP4 叠字/标注优先用 `callout-spotlight`（指定 `target=[x,y]` 聚光挖空+折线卡）和 `kinetic-callout`（无底框高对比大字，不遮主体）；数据分布与多维横评用 `donut-chart`、`data-table`（`columns` + `items[].cells`）和 `bullet-list`（`listStyle`）；课程教学与演示叠加用 `keystroke-badge`（屏幕空间快捷键帽，不随推镜变形）、`cursor-click`（`points` 路径鼠标移动+点击波纹）和 `pen-annotate`（`penShape` 6 种手绘批注）；竖屏工程的所有编辑包组件均自动切换为纵向安全布局。
- **SVG 图标使用约定**：需要图标时**先调 `icons_search`**（支持中英文如 `q="芯片"`、`q="上涨"`、`style="fill"`），再将返回的 `id` 填入动效卡片 `card.icon` / `items[].icon`，或用 `upsert_icon_sticker` 自由摆放到画布任意坐标 `(x, y)`，避免手写复杂 SVG 路径。
- **SFX 音效使用约定**：需要配音效时**先调 `sfx_search`**（如 `q="转场"`、`q="弹出"`、`q="盖章"`），优先将 `sfx` 直接挂在卡片 `card.sfx`、贴纸 `sticker.sfx` 或转场 `scene.transitionOut.sfx` 上（改时间轴自动跟随）；独立打点用 `upsert_sfx_event` 并支持 `{ keyword: "关键词" }` 字幕自动对齐。内置音效已统一响度（-12 LUFS 短时响度，-1 dBFS 峰值上限），默认音量即可直接使用；同一内置音效在时间轴上重复出现时自动在 3 个变体间轮换避免机械重复，如需固定用 `variant`。SFX 独立成轨，不触发 BGM 闪避，并自动混入 `render_preview_clip` / `render_audio_clip` 与离线导出。
<!-- section:talking-head -->

### 实拍口播、字幕与版面

- `media_transcribe` 和 `media_analyze_talking_head` 支持 `prompt` 与 `hotwords: string[]`，如 `{"path":"clip.mp4","language":"zh","hotwords":["适度水解"]}`。参数变化更新转写缓存。外挂字幕不走语音识别。读取 JSON 请按 UTF-8 解码。
- `assemble_talking_head_cut.cuts[]` 的 `captions` 与 `words` 可直接传转写的 `startSec/endSec`，也兼容 `start/end`。每段建议明确 `captionTimeBase: "source"`（原片秒，裁至入出点，按倍速或变速曲线映射）或 `"clip"`（已经换算的剪后秒）。省略时，段级 `startSec` 视为原片时间，只有 `start/end` 时保留旧推断。写入工程的 `voice.captions` 使用旁白起点相对秒 `start/end`。
- `media_index_visual` 的 `windows[].orientationHint` 是视觉模型建议的校正方向。超过半数窗口同向且无反向意见时，顶层也返回建议。`rotate-90-ccw`、`rotate-90-cw`、`rotate-180` 分别对应 `sourceRotate` 270、90、180。抽帧确认后在视频层或粗剪操作设置，不会自动旋转。默认 0，在解码后按顺时针方向额外校正，再执行适配、裁切和缩放。
- 视频层 `backdrop: { "kind":"blur" }` 复用同帧生成全画布背景。其 `blurPx` 为 0–120（默认 48），`brightness` 为 0–2.5（默认 0.55），`scale` 为 1–3（默认 1）。前景和关键帧的 `blurPx` 仍为 0–40。
- 画中画扩至全屏可用 `rect: [0.6,0.1,0.3,0.3]`、`fadeSec: 0`、`borderColor: "none"`。第一帧 `{"at":{"sec":0},"x":0,"y":0,"scale":1}`，一秒后 `{"at":{"sec":1},"x":-0.25,"y":0.25,"scale":3.333333}`。`keyframes[].x/y` 为相对原框中心的画布宽高偏移（−1–1，向右、向下为正）。`scale` 为 0.05–6，`rotationDeg` 为 −360–360，`opacity` 为 0–1。
- `meta.safeArea` 选 `douyin`、`xhs`、`wechat-channels` 或 `generic` 后，竖屏的 `layout_dump` 与 `qc_check(timeSec)` 可返回 `warnings` 和 `safeAreaDiagnostics[]`，含 `code,elementId,severity,message`。遮挡项 `SAFE_AREA_VIOLATION` 还含 `zone`、`overlapRatio`。字幕检查包含 `CAPTION_TOO_LONG`（`meta.maxCaptionCharsPerLine` 默认 12，可设 1–200）、`CAPTION_MULTILINE`、`CAPTION_POSITION`（常规字幕中心 y 超出 0.65–0.75 时提示）。参考区是经验估计，需在目标设备复核。未指定时间时当前窗口检查播放位置，外部工程从 0 秒检查。

`captionStyle` 保留 `documentary`、`karaoke`、`word-pop`、`none`。常规字幕可传对象，单句字段覆盖场景，场景覆盖工程。`voice.durationSec` 必填，有原声时可省略 `file`。以下为场景片段。

```json
{
  "captionStyle": {
    "fontFamily": "思源宋体", "fontSize": 58, "color": "#ffffff",
    "strokeWidth": 0, "shadowColor": "#000000cc", "shadowBlur": 10,
    "shadowY": 3, "y": 0.705, "maxWidth": 0.92, "maxCharsPerLine": 12
  },
  "voice": {
    "durationSec": 4,
    "captions": [
      {"start":0,"end":2,"text":"先看配料表"},
      {"start":2,"end":4,"text":"注意这一行","color":"#ffda65"}
    ]
  }
}
```

字号与描边等长度按画面短边 1080 缩放。字幕对象还支持 `fontWeight,italic,letterSpacing,lineHeight,x,strokeColor,shadowX,box` 等。单句和文字层可用 `spans: [{"text":"注意"},{"text":"这里","color":"#ffda65"}]` 混排，单段可设 `fontSize,fontWeight,strokeColor,strokeWidth`。单句仍须传 `text`，最终纯文本按各段拼接。底框示例 `box: {"color":"#101010cc","paddingX":16,"paddingY":8,"radius":18,"borderColor":"#ffffff","borderWidth":1}`。边界框含底框。

- **实拍 MP4 剪辑与素材动态约定**：挂载或裁剪本地实拍 MP4 前，先调 `media_probe(path)` 探测总时长、显示宽高（已含旋转校正）、帧率及是否包含音轨；再用 `upsert_video_clip` 设定 `trimInSec`、`from`/`to`、`layout`（全屏硬切推荐 `layout="fullscreen"` 与 `fadeSec=0`）、`fit`、`playbackRate`、`volume`/`muted`，需要切分时调用 `split_video_clip`（按恒定速度或曲线积分换算后半段 `trimInSec`，并保留两半的速度曲线）或 `delete_video_clip` 删除废片。**视频 (`videoClips`) 与独立图片/PNG 抠图/截图 (`imageClips`, `upsert_image_clip`) 共用统一动态内核**：可用 `enter` / `exit`（如 `"pop"`、`"slide-up"`、`"wipe-left"`）、`motion`（如 `"ken-burns-in"`、`"float"`、`"handheld"`、`"pan-left"`）与 `keyframes`（支持 `{ keyword: "重点词" }` 在口播关键词处 0.25s 急推 `scale: 1.18` 缩放，或将截图平滑缩放到角落），并支持 `fit="scroll-y"` 长图滚屏、`mask`/`radius`/`shadow`/`blurPx`/`brightness` 局部画框滤镜、`zIndex` 混排与入场 `sfx`。完成后可用 `render_frame_at`、`render_strip`、`render_preview_clip`（含实拍原声与 SFX 混音）与 `render_audio_clip` 核验。
- **长口播素材极速粗剪 SOP（10–60 分钟废片 → 3 分钟精剪，必读！）**：
  - **示例模板参考**：若对实拍/口播去 NG 的画面包装、跳剪节奏、B-roll 叠层或验收流程没有更明确方案，请先调用 `load_template("template-talking-head")` 参照官方完整示例模板。
  - **严禁**对 10 分钟以上原始口播素材循环调用 `render_audio_clip`（每次最多 30s）或 `render_preview_clip` 盲听废片！
  - **标准 4 步音视融合粗剪流**：
    1. **一站式预处理（或三路并行）**：调用 `media_probe(path)` 确认画幅与帧率；若桌面端已启用内置本地 AI 插件，可直接调用 `media_analyze_talking_head(path)` 一次拿齐静音气口 + `whisper.cpp` 文字稿 + `Qwen2.5-VL` 视觉时间线（`fusedCompactTimeline`）；也可按需分别调用 `media_detect_silences(path)`、`media_transcribe(path)`、`media_index_visual(path)` 与 `media_ensure_proxy(path)`（生成 720p 短 GOP 预览代理 `proxyPath`）。
    2. **复核重说并保护静默演示**。阅读 `fusedCompactTimeline`，保留 `silent-demo-keep` 标记的演示。视觉标签 `ng-cut`（兼容旧的 `likely-ng`）和 `cut-candidate` 仅提示复核。听过原声后再结合 `speechSegments` 确定剪点，前后可留 `0.08–0.12s` 自然气口。
       - `repeat-take` 标记在 5 秒内连续出现至少两次的相同短语。匹配忽略标点和空白，比较 3–48 个字母、数字或汉字，可跨转写段。短促叠词、非相邻重复或不同识别结果可能不会命中。
       - `repeatTakes[]` 每项含 `phrase`、各遍原片秒数区间 `takes: [inSec, outSec][]`、建议保留的最后一遍 `suggestedKeep: [inSec, outSec]` 和 `estimated`。缺少可用词时标或切点在词内时按字符插值，标为估时。区间仅覆盖重复短语，须保留后续内容。刻意强调也可能触发，**不要自动删片**。
    3. **1 次原子粗剪成片**：调用 `project_apply_patch` 执行单条 `assemble_talking_head_cut`（传入 `sourceFile`、`proxyFile`、`autoJumpCutZoom: 1.12`、`audioCrossfadeSec: 0.035` 和筛选后的 `cuts[]`）；每段 `cut.captions` 可直接粘贴 `media_transcribe` 的原片绝对时间戳，引擎会自动换算为各段相对字幕时间，同时自动关闭底图并按需挂载 `kinetic-callout` 重点金句花字。
    4. **局部精修与抽检**：粗剪落地后，再按需用 `upsert_motion_card` / `upsert_image_clip` / `upsert_sfx_event` 叠加 B-roll 截图与数据卡，只对关键跳剪点调用 `render_strip` / `render_preview_clip` 抽检确认即可交付人类审片。

<!-- section:motion -->

- **快切 / 发布会节奏 SOP**：
  1. 选好 BGM 后调用 `media_analyze_beats(apply=true)` 写入 `project.audio.beatGrid`（或用 `set_beat_grid` 按 BPM 生成）；场景时长尽量取整小节（相邻 `downbeats` 之差），转场即落在重拍上。
  2. 爆字/轮换词序列用一条 `kinetic_sequence`（`startBeat` + `beatsPerWord` + `sfx` + `hitEffects`），而非手写几十个卡片与音效；其余卡片、`upsert_sfx_event`、特效 `from`/`to` 均可直接写 `{ "beat": n }`。
  3. 场景间优先用 `transition-flash-cut` / `transition-whip-blur` / `transition-zoom-through` / `transition-spin-blur`；卡片用 `enter: "cut"`、`exit: "cut"`、`tempo: 1.5–2`；`scene.background`（纯色 / 主题令牌 / 2–3 色渐变）快速换底色。
  4. 字幕可设 `project.captionStyle` / `scene.captionStyle` 为 `"karaoke"`（逐词扫色）或 `"word-pop"`（一次 1–3 词弹出），`captions[].words` 存在时精确到词，否则按字数估算。
  5. 参考 `load_template("template-fast-cut-launch")` 查看完整范式。

### 常用内置转场 & 特效资产 URI（可通过 `assets_list` 动态查最新参数）
- **转场 (`scene.transitionOut`)**：`asset://official/transition-crossfade`、`transition-fade-black`、`transition-fade-white`、`transition-slide-left`、`transition-wipe-left`、`transition-zoom-fade`、`transition-glitch-cut`、`transition-whip-pan`、`transition-slide-up`、`transition-ink-wash`；**真动势转场**（对切点两侧画面重投影 + 多采样动态模糊，峰值落在切点）：`transition-zoom-through`（穿梭放大）、`transition-whip-blur`（甩镜模糊，`direction`）、`transition-spin-blur`（旋转模糊，`direction: "cw"|"ccw"`、`degrees`）、`transition-flash-cut`（闪白硬切）
- **特效 (`project.effects` / `scene.effects`，支持可选 `from` / `to` 时间窗)**：`asset://official/effect-vignette`、`effect-tech-grid`、`effect-film-grain`、`effect-warm-vintage`、`effect-rgb-glitch`、`effect-paper-texture`、`effect-aurora-gradient`、`effect-letterbox`、`effect-magnifier`（圆形/圆角放大镜与气泡牵引放大，对地图/视频/卡片均生效，不放大字幕）、`effect-focus-zoom`（Screen-Studio 风格平滑推镜聚焦，支持背景暗化与平滑进出）；**卡点特效（配 `from: { beat: n }` 短时间窗使用）**：`effect-flash`（闪白，`intensity`、`decaySec`、`color`）、`effect-shake`（震屏，`amplitude`、`frequency`、`rotationDeg`）、`effect-zoom-punch`（急推，`amount`、`attackSec`、`releaseSec`）、`effect-strobe`（频闪，`mode: "invert"|"flash"|"black"`、`rateHz`、`duty`）

---

<!-- section:motion -->

### 3D 确定性场景图层（`scene.scene3dClips[]`）

需要真正的 3D 主视觉、产品转台（`.glb/.gltf`）或数据雕塑时，用 `upsert_scene3d_clip` 挂载 Three.js ESM 脚本（本地 `.mjs` 文件、`code` 内联或 `builtin://hero-showcase` / `builtin://product-turntable` / `builtin://data-sculpture`）。脚本支持 `import * as THREE from "three"`，导出 `meta.params` 可自动映射右侧滑块；`update(ctx)` 必须是关于 `ctx.timeSec` / `ctx.progress` 的纯函数（禁 `Date.now()`）。改完外部 `.mjs` 或 `.glb` 后直接调 `render_frame_at` / `render_strip` 即可热重载审图。详见 [16-scene3d-and-blender-roadmap.md](16-scene3d-and-blender-roadmap.md)。

<!-- section:export -->

### 导出与音频质检

同时导出横竖两版时，可向 `POST /api/export/video` 发送以下请求体，或作为 `project_export_video` 参数传入。

```json
{ "outputPath": "out/bench.mp4", "dualAspect": true, "width": 1920, "height": 1080, "fps": 30 }
```

`dualAspect: true` 优先于 `aspect`。上述示例使用同一快照、时间范围、帧率和音频设置，生成 `out/bench-16x9.mp4`（1920×1080）和 `out/bench-9x16.mp4`（1080×1920）。需要外部工程时传 `projectPath`。

普通 16:9 视频工程可以在预览左上角切换「横屏」「竖屏」「双屏对照」。切换视图不改写工程。桌面端勾选竖屏导出或 API 请求双版导出时，默认将横屏动作画面等比嵌入竖版；地图、含独立 `camera916` 镜头的工程和原生竖屏工程保留原构图。要明确使用嵌入布局，请在「竖屏布局」设置中保存，或用 `set_portrait_layout` 设置。这样单独调用 API 的竖屏抽帧、布局检查和导出也会使用同一版式。未设置时，单画幅 API 保留原有取景逻辑。

检查返回的 `jobs[]` 和 `errors[]`。后者按画幅列出 `{ aspect, error }`，某一路失败时仍可通过另一路的 `jobId` 查询进度。实际并行数受任务中心并发设置限制。短片可以设 `wait: true` 等待两项任务。

通过 `project_export_video` 排队，使用 `export_status(jobId)` 查询。`attempt` 从 0 开始，每次重试递增。取消后查看 `cancelledBy`（`user`、`agent` 或 `system`）与 `cancelReason`。渲染窗口异常退出为 `failed`，详见 `error`。完成时可查 `qc.checked`、`qc.blackFrames` 和 `qc.warnings`，用于复核首尾疑似黑帧。保留淡入时首帧也可能触发。

`audio_qc_check` 支持 `startSec/endSec`（REST 用 `start/end`）。`trackMetrics[].metrics` 保留原文件检测，`effective` 报告应用剪裁、变速、增益和闪避后的 `rmsDb,peakDb,sampleRate,durationSec`。测量点在最终响度归一化之前。原声视频也参与人声判断，无法区分纯音乐或环境声。缺失测量请查 `measurementError`。

`balance` 比较人声区间内混音后的电平。`bgmUnderVoiceDb = voiceRmsDb - bgmRmsDb`，应至少达到 `minBgmUnderVoiceDb`（默认 12 dB）。`sfxPeakDb - voicePeakDb` 不应超过 `maxSfxOverVoiceDb`（默认 0 dB）。无对应轨道不作该项比较。缺少有效人声或测量不完整时 `pass` 可为 `null`，请勿按通过处理。建议结合 `render_audio_clip` 复听。

<!-- section:core -->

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
