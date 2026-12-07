# Pie AICut — Local AI Agent API Contract

> **实时自描述契约**：本接口文档由运行中的 Pie AICut 通过 `GET /api/contract`（或 `GET /llms.txt`）直接下发，严格对应当前版本。
>
> **核心理念**：
> 1. **零人工搬运**：不要要求人类复制粘贴备注，直接通过本机端口读备注、检视画面/视频/音频、打补丁改片并标绿待验。
> 2. **工程归属 Agent 工作目录**：项目 JSON 与单项目音视频素材留在你的工作目录，通过 `project_open_file` 直读，Pie AICut 绝不囤积媒体副本。
> 3. **按自身模态按需取料**：依据自身是否支持原生视频 / 音频 / 图像 / 纯文本，从下方 L0–L3 与音频工具中择优调用。

---

## 1. 服务发现与协议入口

- **运行状态发现文件**：`~/.pie-aicut/bridge.json`（Windows: `%USERPROFILE%\.pie-aicut\bridge.json`）
- **默认地址**：`http://127.0.0.1:17420`（Web 开发预览态为 `http://127.0.0.1:5176`）
- **实时契约端点**：`GET http://127.0.0.1:<port>/api/contract`（或 `/llms.txt`）
- **MCP JSON-RPC 2.0 端点**：`POST http://127.0.0.1:<port>/mcp`（内置 20 个工具）
- **REST 快捷端点**：`http://127.0.0.1:<port>/api/*`

---

## 2. 按自身 AI 模态选择检视工具（推荐策略）

| 你的能力模态 | 优先调用 | 说明 |
|---|---|---|
| **L3 原生视频+音频（如 Gemini）** | `render_preview_clip` | 导出 3–10s 轻量 H.264+AAC MP4（落盘自动清理临时目录），直接看运镜节奏、转场、音画同步 |
| **音频原生听觉模态** | `render_audio_clip` | 切片混音 `[startSec, endSec]` 输出 WAV，直接听语速、停顿、BGM 平衡 |
| **L1/L2 仅图像模态** | `render_frame_at`（单帧）<br>`render_strip`（2–12 帧拼图） | 单帧精确看布局与红框；多帧拼图看转场与运镜轨迹 |
| **L0 纯文本 / 无视觉 / 外挂视觉** | `layout_dump` + `audio_qc_check`<br>以及 `output="path"` | `layout_dump` 给全量边界框/重叠 IoU/出界告警；`audio_qc_check` 给响度/削波/哨音/静音 JSON；传 `output="path"` 可把图片落盘交外挂工具读 |

---

## 3. 接口总览（20 项 MCP 工具 ↔ REST 路由）

| MCP Tool (`POST /mcp`) | 等价 REST 接口 | 参数说明 | 返回内容 |
|---|---|---|---|
| — | `GET /api/contract`<br>`GET /llms.txt`<br>`GET /`（桌面端） | 无 | 本文档（`text/markdown; charset=utf-8`） |
| `studio_health` | `GET /api/health` | 无 | 工程 ID/标题、场次数、总时长、播放头、画幅、待改备注数、碰撞数 |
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
| `sfx_search` | `GET /api/sfx?q=&category=&limit=15` | `q`（中英文关键词，如 `"转场"` / `"弹出"` / `"盖章"` / `"whoosh"`）、`category`（`transition\|ui\|accent\|documentary\|data`）、`limit` | **内置 42 组确定性 DSP 音效检索**（CC0-1.0），返回 `{ id, name, category, durationSec, defaultVolume, description }`，支持挂在卡片/贴纸/转场或字幕关键词打点 |
| `media_probe` | `GET/POST /api/media/probe?path=` | `path`（本地绝对路径或相对当前工程目录的路径） | **输入素材探测（`ffprobe`）**：返回 `{ exists, bytes, formatName, durationSec, bitrateKbps, hasVideo, width, height, fps, videoCodec, pixelFormat, rotationDeg, hasAudio, audioCodec, audioSampleRate, audioChannels }` |

### MCP JSON-RPC 2.0 调用格式 (`POST /mcp`)
- `initialize` → 返回 `protocolVersion: "2024-11-05"` 与 `serverInfo`
- `tools/list` → 返回以上全部 20 个工具的 JSON Schema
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
  | { op: "upsert_motion_card"; sceneId: string; card: { id: string; template: MotionTemplate; title?: string; subtitle?: string; body?: string; kicker?: string; footnote?: string; unit?: string; columns?: string[] /* compare-split 2 列，data-table 2–6 列 */; target?: [number, number] /* callout-spotlight 归一化焦点 0..1 */; targetRadius?: number /* 0.02..0.45 */; listStyle?: "numbered" | "check" | "bullet" /* bullet-list */; icon?: string; sfx?: string /* 入场音效 ID */; sfxVolume?: number; items?: Array<{ label: string; value?: number; unit?: string; highlight?: boolean; detail?: string; cells?: string[] /* data-table 后续各列 */; side?: "left" | "right"; icon?: string }>; anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third"; accentColor?: string /* 省略则跟随主题 */; backdropDim?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_motion_card"; sceneId: string; cardId: string }
  | { op: "upsert_icon_sticker"; sceneId: string; sticker: { id: string; icon: string /* 来自 icons_search 的 ID，或 path:/fill:/<svg> */; x?: number /* 0..1 */; y?: number /* 0..1 */; size?: number /* 0.02..0.6 */; color?: string; bgColor?: string /* hex 或 theme-surface / theme-accent */; bgShape?: "none" | "circle" | "rounded" | "pill"; strokeWidth?: number; rotationDeg?: number; opacity?: number; label?: string; animation?: "pop" | "fade" | "draw" | "float" | "pulse" | "none"; sfx?: string /* 弹出音效 ID */; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_icon_sticker"; sceneId: string; stickerId: string }
  | { op: "upsert_sfx_event"; sceneId: string; event: { id: string; sfx: string /* 来自 sfx_search 的 ID 或外部音频路径 */; at: TimeAnchor /* 支持 sec / pct / 字幕 keyword 精准对齐 */; volume?: number; pitch?: number /* 0.5..2.0 */; durationSec?: number } }
  | { op: "delete_sfx_event"; sceneId: string; eventId: string }
  | { op: "upsert_video_clip"; sceneId: string; clip: { id: string; file: string /* 本地 MP4/MOV 路径或 URL */; caption?: string; layout?: "fullscreen" | "pip-right" | "pip-left" | "split-right" | "split-left"; rect?: [number, number, number, number] /* 归一化 [x,y,w,h] */; fit?: "cover" | "contain" | "fill"; trimInSec?: number; playbackRate?: number /* 0.25..4 */; volume?: number /* 0..2 */; muted?: boolean; fadeSec?: number /* 0 为硬切 */; opacity?: number; zIndex?: number /* 默认 0 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean; borderColor?: string /* hex / "theme-accent" / "theme-hairline" / "none" */; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_video_clip"; sceneId: string; clipId: string }
  | { op: "split_video_clip"; sceneId: string; clipId: string; atSec: number /* 场景局部时间（秒） */; newClipId?: string }
  | { op: "upsert_image_clip"; sceneId: string; clip: { id: string; file: string /* 本地 PNG/JPG/WebP/GIF/SVG/AVIF 路径或 URL/data URI */; caption?: string; layout?: "fullscreen" | "center" | "pip-right" | "pip-left" | "top-right" | "top-left" | "split-right" | "split-left"; rect?: [number, number, number, number]; fit?: "contain" | "cover" | "fill" | "scroll-y" /* scroll-y 自动滚屏展示长截图 */; fadeSec?: number; opacity?: number; zIndex?: number /* 默认 10，自然叠在全屏视频之上 */; enter?: MediaTransitionSpec; exit?: MediaTransitionSpec; motion?: MediaMotionSpec; keyframes?: MediaKeyframe[]; mask?: "rect" | "rounded" | "circle"; radius?: number; shadow?: boolean /* PNG 透明抠图自动沿轮廓投射阴影 */; borderColor?: string; borderWidth?: number; blurPx?: number; brightness?: number; contrast?: number; saturate?: number; sfx?: string; sfxVolume?: number; from: TimeAnchor; to: TimeAnchor } }
  | { op: "delete_image_clip"; sceneId: string; clipId: string }
  | { op: "set_project_effects"; effects: Array<{ asset: string; enabled?: boolean; params?: Record<string, unknown> }> }
  | { op: "set_project_theme"; theme: string | null; overrides?: Record<string, string | number | null> | null }
  | { op: "load_template"; template: string /* 如 "template-data-explainer" */ }
  | { op: "replace_project"; project: Record<string, unknown> };

type MotionTemplate =
  // AI 科普包（5 个）
  | "title-hero" | "formula-callout" | "code-card" | "flow-steps" | "metric-bars"
  // 编辑包 Wave 1（7 个）
  | "chapter-card" | "lower-third" | "quote-highlight" | "kpi-counter" | "compare-split" | "timeline-axis" | "line-chart"
  // 编辑包 Wave 2（5 个，补齐实拍标注、要点清单、占比环图、多列表格与无底框大字）
  | "callout-spotlight" | "bullet-list" | "donut-chart" | "data-table" | "kinetic-callout";

type MediaEase = "linear" | "easeOutCubic" | "easeInOutCubic" | "easeOutBack" | "easeOutExpo";
type MediaTransitionKind = "none" | "fade" | "pop" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "zoom-in" | "zoom-out" | "wipe-left" | "wipe-right" | "wipe-up" | "tilt-in";
type MediaTransitionSpec = MediaTransitionKind | { kind: MediaTransitionKind; durationSec?: number; ease?: MediaEase; distance?: number };
type MediaContinuousKind = "none" | "ken-burns-in" | "ken-burns-out" | "pan-left" | "pan-right" | "pan-up" | "pan-down" | "float" | "handheld" | "pulse";
type MediaMotionSpec = MediaContinuousKind | { kind: MediaContinuousKind; intensity?: number; speed?: number };
type MediaKeyframe = { at: TimeAnchor /* sec/pct 相对素材起播；keyword 自动对齐字幕 */; x?: number; y?: number; scale?: number; rotationDeg?: number; opacity?: number; blurPx?: number; ease?: MediaEase };
```

### 官方预设速查（完整字段语义见 `assets_list` 中各资产 `description`）
- **主题 (`project.theme`)**：`asset://official/theme-gemini-obsidian`、`theme-parchment-antique`、`theme-editorial-paper`（浅色）、`theme-documentary-noir`、`theme-blackboard-math`、`theme-swiss-mono`（浅色）。主题统一驱动动效卡、字幕、无地图画布底色与转场幕色；`themeOverrides` 可局部覆盖 `accent`、`radius`、`fontDisplay` 等令牌。
- **工程模板 (`load_template`)**：`template-history-documentary`、`template-data-explainer`、`template-paper-breakdown`、`template-vertical-knowledge`（9:16）、`template-ai-science`、`template-blank-studio`。推荐先 `load_template` 再用 `upsert_motion_card` / `update_scene` 替换文案与数据。
- **卡片编排约定**：同一时刻一张主卡；`chapter-card` 居中为全屏章节页；`lower-third` 自动落在左下并避让字幕；实拍 MP4 叠字/标注优先用 `callout-spotlight`（指定 `target=[x,y]` 聚光挖空+折线卡）和 `kinetic-callout`（无底框高对比大字，不遮主体）；数据分布与多维横评用 `donut-chart`、`data-table`（`columns` + `items[].cells`）和 `bullet-list`（`listStyle`）；竖屏工程的所有编辑包组件均自动切换为纵向安全布局。
- **SVG 图标使用约定**：需要图标时**先调 `icons_search`**（支持中英文如 `q="芯片"`、`q="上涨"`、`style="fill"`），再将返回的 `id` 填入动效卡片 `card.icon` / `items[].icon`，或用 `upsert_icon_sticker` 自由摆放到画布任意坐标 `(x, y)`，避免手写复杂 SVG 路径。
- **SFX 音效使用约定**：需要配音效时**先调 `sfx_search`**（如 `q="转场"`、`q="弹出"`、`q="盖章"`），优先将 `sfx` 直接挂在卡片 `card.sfx`、贴纸 `sticker.sfx` 或转场 `scene.transitionOut.sfx` 上（改时间轴自动跟随）；独立打点用 `upsert_sfx_event` 并支持 `{ keyword: "关键词" }` 字幕自动对齐。SFX 独立成轨，不触发 BGM 闪避，并自动混入 `render_preview_clip` / `render_audio_clip` 与离线导出。
- **实拍 MP4 剪辑与素材动态约定**：挂载或裁剪本地实拍 MP4 前，先调 `media_probe(path)` 探测总时长、显示宽高（已含旋转校正）、帧率及是否包含音轨；再用 `upsert_video_clip` 设定 `trimInSec`、`from`/`to`、`layout`（全屏硬切推荐 `layout="fullscreen"` 与 `fadeSec=0`）、`fit`、`playbackRate`、`volume`/`muted`，需要切分时调用 `split_video_clip`（自动按 `playbackRate` 换算后半段 `trimInSec`）或 `delete_video_clip` 删除废片。**视频 (`videoClips`) 与独立图片/PNG 抠图/截图 (`imageClips`, `upsert_image_clip`) 共用统一动态内核**：可用 `enter` / `exit`（如 `"pop"`、`"slide-up"`、`"wipe-left"`）、`motion`（如 `"ken-burns-in"`、`"float"`、`"handheld"`、`"pan-left"`）与 `keyframes`（支持 `{ keyword: "重点词" }` 在口播关键词处 0.25s 急推 `scale: 1.18` 缩放，或将截图平滑缩放到角落），并支持 `fit="scroll-y"` 长图滚屏、`mask`/`radius`/`shadow`/`blurPx`/`brightness` 局部画框滤镜、`zIndex` 混排与入场 `sfx`。完成后可用 `render_frame_at`、`render_strip`、`render_preview_clip`（含实拍原声与 SFX 混音）与 `render_audio_clip` 核验。

### 常用内置转场 & 特效资产 URI（可通过 `assets_list` 动态查最新参数）
- **转场 (`scene.transitionOut`)**：`asset://official/transition-crossfade`、`transition-fade-black`、`transition-fade-white`、`transition-slide-left`、`transition-wipe-left`、`transition-zoom-fade`、`transition-glitch-cut`、`transition-whip-pan`、`transition-slide-up`、`transition-ink-wash`
- **特效 (`project.effects` / `scene.effects`)**：`asset://official/effect-vignette`、`effect-tech-grid`、`effect-film-grain`、`effect-warm-vintage`、`effect-rgb-glitch`、`effect-paper-texture`、`effect-aurora-gradient`、`effect-letterbox`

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
