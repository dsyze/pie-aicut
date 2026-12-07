# Pie AICut Agent API Contract

> 本文件是 Pie AICut 本地 AI 直连端口的**唯一接口契约**（编译期内嵌于客户端进程，随版本严格同步）。
> 运行时统一通过 **`GET http://127.0.0.1:<port>/api/contract`**（以及 `GET /`、`GET /llms.txt`）实时获取，不落盘本地副本，避免版本漂移。

---

## 1. 运行环境与服务发现

1. **读取运行发现文件**：`~/.pie-aicut/bridge.json`（Windows 为 `%USERPROFILE%\.pie-aicut\bridge.json`）。
   ```json
   {
     "running": true,
     "port": 17420,
     "url": "http://127.0.0.1:17420",
     "mcpUrl": "http://127.0.0.1:17420/mcp",
     "contractUrl": "http://127.0.0.1:17420/api/contract",
     "pid": 12345
   }
   ```
2. **默认端口**：桌面端优先监听 `127.0.0.1:17420`（冲突时回退至空闲端口并写入 `bridge.json`）；Web 开发预览模式镜像提供在 `http://127.0.0.1:5176`。
3. **双协议等价**：同时支持标准 **MCP JSON-RPC 2.0 (`POST /mcp`)** 与轻量 **REST (`/api/*`)**，所有读写能力 1:1 对齐，仅监听本机环回 `127.0.0.1`。

---

## 2. 标准审片改片闭环（无需人工复制粘贴）

当用户要求处理 Pie AICut 中的审片备注或调整视频时，按以下 4 步自主闭环：

1. **拉取待改备注**：调用 `review_list_notes`（`status: "open"`）或 `GET /api/review/notes?status=open`。
2. **看画面 + 看上下文**：
   - 调用 `render_frame_at(timeSec, noteId)` 或 `GET /api/frame?t=<sec>&noteId=<id>&format=png` 获取真实 WebGPU 渲染帧；若该备注带有画布框选 `regionBox`，接口会自动在画面上叠画红色虚线框。
   - 若需查看镜头运镜或转场节奏，调用 `render_strip(startSec, endSec, count)`。
   - 调用 `project_get_context(timeSec / sceneId)` 读取该时间点对应的紧凑场次 JSON，避免拉取整份冗余工程。
3. **提交原子修改**：调用 `project_apply_patch(ops, summary)` 或 `POST /api/project/patch`。
   - 服务端自动执行 Zod Schema 校验，校验通过后压入人类 `Ctrl+Z` 撤销栈并毫秒级刷新预览画布。
4. **自检并标绿待验**：
   - 重新调用 `render_frame_at` 或 `qc_check` 核实画面无碰撞/遮挡。
   - 调用 `review_mark_resolved(noteId, reply)` 或 `POST /api/review/notes/{noteId}/resolve`，将时间轴旗标翻绿并附带修改说明，等待人类最终点「验收通过」。

---

## 3. 接口总览（MCP 工具 ↔ REST 路由）

| MCP Tool (`POST /mcp`) | 等价 REST 接口 | 参数说明 | 返回内容 |
|---|---|---|---|
| — | `GET /api/contract`<br>`GET /llms.txt`<br>`GET /`（桌面端） | 无 | 本文档（`text/markdown; charset=utf-8`） |
| `studio_health` | `GET /api/health` | 无 | 当前工程 ID/标题、场次数、总时长、播放头时间、画幅、待改备注数、碰撞数 |
| `review_list_notes` | `GET /api/review/notes?status=open` | `status`: `"open" \| "resolved" \| "approved" \| "all"`（默认 `"open"`） | 审片备注数组（含时间码、场次、字幕摘要、`regionBox`、状态） |
| `project_get_context` | `GET /api/project/context?t=10&sceneId=S01` | `timeSec`（REST 为 `t`）或 `sceneId` | 该场次的镜头关键帧、可见地名、路线、阵营与时间窗口 |
| `render_frame_at` | `GET /api/frame?t=10&noteId=r-001&aspect=16:9&width=1280&format=png` | `timeSec`（必填，REST 为 `t`）、`noteId`（可选，叠加红框）、`aspect`、 `width`（默认 1280）、REST `format=png` 返回二进制 PNG | MCP 返回多模态 `image/png` + 元数据 JSON；REST 默认 JSON（含 `base64`），`format=png` 返回原始 PNG |
| `render_strip` | `GET /api/strip?start=0&end=10&count=4&aspect=16:9&format=png` | `startSec`（REST `start`）、`endSec`（REST `end`）、`count`（默认 4）、`aspect` | 2 列拼接分镜联系表 PNG（MCP 多模态 / REST `format=png`） |
| `project_apply_patch` | `POST /api/project/patch` | JSON Body: `{ "ops": ProjectPatchOp[], "summary"?: string }` | `{ ok, appliedCount, collisionCount, summary }`（失败返回 Zod 校验明细） |
| `review_mark_resolved` | `POST /api/review/notes/{noteId}/resolve` | `noteId`、`reply`（修改说明）、`status`（默认 `"resolved"`，可选 `"open" \| "approved"`） | 更新后的 `ReviewNote` 对象 |
| `qc_check` | `GET /api/qc?t=10` | `timeSec`（可选，REST 为 `t`） | `{ collisionCount, polyphoneCount, highRiskCount, polyphones }` |
| `project_export_v2` | `GET /api/project/v2` | 无 | Schema v2 多轨对象与已求值的 DAG 时间轴 |
| `assets_list` | `GET /api/assets?kind=&source=&q=` | `kind`（`template\|geopack\|motion\|transition\|effect\|media\|theme`）、`source`（`official\|local\|community`）、`q` | `{ count, assets: AssetRecord[] }`（含 `asset://` URI 与 `paramsSchema`） |
| `assets_install` | `POST /api/assets/install` | `{ source?: "official"\|"community", namespace?, manifest, downloadUrl?, sha256? }` | 安装后的 `AssetRecord`（写入 `~/.pie-aicut/assets/` 并做 SHA-256 校验） |
| `assets_create_local` | `POST /api/assets/local` | `{ manifest, files?: Array<{ name, content }> }` | 在 `~/.pie-aicut/assets/local/<id>/` 新建的可复用 `AssetRecord` |

### MCP JSON-RPC 2.0 调用格式 (`POST /mcp`)
- `initialize` → 返回 `protocolVersion: "2024-11-05"` 与 `serverInfo`
- `tools/list` → 返回以上全部 12 个工具的 JSON Schema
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
  // 1. 一键计算当前画面全部城市地名的四向避让方位（消除标签重叠）
  | { op: "auto_avoid_labels" }

  // 2. 修改城市地名属性（tier: "capital"|"major"|"city"|"battle"|"region"; labelOffset: "right"|"left"|"top"|"bottom"）
  | { op: "update_place"; placeId: string; patch: { name?: string; lon?: number; lat?: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }

  // 3. 向指定场次新增城市地名
  | { op: "add_place"; sceneId: string; place: { id: string; name: string; lon: number; lat: number; tier?: string; labelOffset?: "right" | "left" | "top" | "bottom" } }

  // 4. 修改场次配置（title, yearLabel, dateLabel, leadSec, tailSec, voice, visiblePlaces, territoryChanges, routeEvents, pip, motionCards, videoClips, transform, transitionOut, effects 等）
  | { op: "update_scene"; sceneId: string; patch: Record<string, unknown> }

  // 5. 修改场次镜头关键帧（ease: "linear"|"easeInOutCubic"; pitchDeg: 0..70; bearingDeg: -180..180）
  | { op: "update_camera_keyframe"; sceneId: string; index: number; aspect?: "16:9" | "9:16"; patch: { at?: TimeAnchor; center?: [number, number]; widthKm?: number; pitchDeg?: number; bearingDeg?: number; ease?: "linear" | "easeInOutCubic" } }

  // 6. 修改阵营名称或配色（fill / stroke 必须是 6 位十六进制色值如 "#3f9a8c"）
  | { op: "update_faction"; factionId: string; patch: { name?: string; fill?: string; stroke?: string; legend?: boolean } }

  // 7. 调整渲染模式、地图预设与 3D 光照（stylePreset: "mappie-classic-dark"|"parchment-antique"|"tactical-slate"）
  | { op: "update_lighting"; patch: { renderMode?: "2d" | "2.5d"; stylePreset?: "mappie-classic-dark" | "parchment-antique" | "tactical-slate"; sunAzimuthDeg?: number; sunAltitudeDeg?: number; exaggeration?: number; reliefHeightKm?: number; shadowSoftness?: number; ambientOcclusion?: number } }

  // 8. 新增或更新科普/信息动效卡片（template: "title-hero"|"formula-callout"|"code-card"|"flow-steps"|"metric-bars"; anchor: "top-right"|"bottom-right"|"top-left"|"center"|"lower-third"）
  | { op: "upsert_motion_card"; sceneId: string; card: { id: string; template: string; title?: string; subtitle?: string; body?: string; items?: Array<{ label: string; value?: number; highlight?: boolean; detail?: string }>; anchor?: string; accentColor?: string; backdropDim?: number; from: TimeAnchor; to: TimeAnchor } }

  // 9. 删除指定动效卡片
  | { op: "delete_motion_card"; sceneId: string; cardId: string }

  // 10. 设置全局后处理特效栈（例如暗角、胶片颗粒、科技网格、历史暖调、赛博色差）
  | { op: "set_project_effects"; effects: Array<{ asset: string; enabled?: boolean; params?: Record<string, unknown> }> }

  // 11. 整体替换工程（非地图视频省略 map 或设 map.enabled: false 即可秒开纯暗色画布）
  | { op: "replace_project"; project: Record<string, unknown> };
```

### 常用内置转场 & 特效资产 URI（可通过 `assets_list` 动态查最新参数）
- **转场 (`scene.transitionOut`)**：`asset://official/transition-crossfade`、`transition-fade-black`、`transition-fade-white`、`transition-slide-left`、`transition-wipe-left`、`transition-zoom-fade`、`transition-glitch-cut`
- **特效 (`project.effects` / `scene.effects`)**：`asset://official/effect-vignette`、`effect-tech-grid`、`effect-film-grain`、`effect-warm-vintage`、`effect-rgb-glitch`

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

- `regionBox`: 归一化画布坐标 `[x, y, width, height]`（取值 `0..1`，原点左上角）。在调用 `render_frame_at` 时直接传 `noteId` 即可在输出 PNG 上自动叠加该红框。
- `status` 状态流转：`open`（人类待改）→ `resolved`（AI 已改待验，时间轴旗标变绿）→ `approved`（人类验收通过）。
