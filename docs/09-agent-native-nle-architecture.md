# 09 · 演进蓝图：极简导演审片台 · 面向 Agent 的通用视频剪辑架构（v0.5 → v1.0）

> **核心理念一句话**：不要再造一个满屏按钮的剪映或 Premiere。在 AI Agent 时代，**剪辑动作交给 Agent，人类只做导演：看片 → 定位时间写备注（可选画布框选）→ 让 AI 读备注改片 → 复核通过 → 一键导出。**

---

## 1. 为什么传统剪辑 UI 大部分都是冗余的？

传统 NLE（PR / 达芬奇 / 剪映）90% 的界面复杂度——密密麻麻的多轨裁剪、贝塞尔曲线编辑器、几十个属性检查器面板、特效参数滑块——本质上都是为了**人类用鼠标手动拧螺丝**设计的。

当底层引擎本身已经是 **纯文本声明式工程 + WebGPU 确定性渲染 + FFmpeg 硬件母带** 时，这套分工应该彻底反转：

| 角色 | 职责 | 最需要的界面 / 协议 |
|---|---|---|
| **人类（导演）** | 看片感节奏、发现哪里不对、用自然语言提审阅意见、最终拍板通过 | **极简播放器**：85% 面积纯画布 + 一条超顺手的定位时间轴 + 随时插旗写备注 + 可选在画面上随手圈一块 |
| **AI Agent（剪辑师）** | 读全部未解决备注、看对应时间点渲染截图、改工程 JSON / 调参数 / 排素材 / 消碰撞、标记已改待复核 | **极简 MCP 协议 + 本地文件热重载**：读备注、拉截图、改工程、回写解决状态 |

> **关键红线**：底层渲染能力可以不断横向扩展（历史地图、实拍视频、AI 科普动效卡片、公式图表、多轨旁白/BGM），但**桌面端 UI 永远做减法**——绝不为新增图层堆砌几十个传统属性表单。

---

## 2. 极简界面设计：导演审片台（Director Review Mode）

桌面端默认进入极简审片视图，全屏只保留 **3 个元素**（现有重编辑面板收起为可选的「手工微调模式」抽屉，平时完全不打扰）：

```text
+-------------------------------------------------------------------------------+
|  MapPie Studio   《辛亥革命》  [16:9 / 9:16]   [审片模式] [导出 MP4] [MCP:●]  |
+---------------------------------------------------------+---------------------+
|                                                         |  审片备注 (3 待改)  |
|                                                         |  [全部][待改][待验] |
|                                                         | ------------------- |
|                 85% 面积：60fps 纯 WebGPU 画布          | ● 01:12.4 [待AI改]  |
|                                                         | "武昌镜头推太快，   |
|               (支持随手框选画面某一块，                 |  文字有点挡长江"    |
|                自动记录归一化红框坐标给 AI)             | [已圈画面区域]      |
|                                                         | ------------------- |
|                                                         | ✓ 02:45.0 [AI已改]  |
|                                                         | "老照片晚0.5秒出"   |
|                                                         | AI: 已调整 pct 0.22 |
|                                                         | [通过] [打回]       |
|                                                         | ------------------- |
|                                                         | + 在当前时间写备注  |
+---------------------------------------------------------+---------------------+
| ▶ 01:12.4 / 13:43.0  [1x] [←/→逐帧]  [+ 写备注 (M)]                           |
| ═══════════════🚩═══════════════●═══════════════════════✅═══════════════════ |
|   S01  |  S02  |  S03  |  ...  |  S12 武昌起义 (当前字幕条)  |  ...           |
+-------------------------------------------------------------------------------+
```

### 2.1 这条时间轴的核心原则：**只为看片与定位服务，不做复杂拖拽编辑**
- **极致顺滑的预览定位**：滚轮缩放、鼠标悬浮即刻预览（Hover Scrub）、`Space` 播放/暂停、`J/K/L` 倍速、`←/→` 单帧步进、按场次/字幕关键词快速跳转。
- **一键留痕（快捷键 `M`）**：看到问题瞬间按 `M`，自动暂停并锁定当前 `timeSec`（也支持拉一个小区间 `[startSec, endSec]`），输入一句大白话备注回车即可；若想指明画面具体位置，直接在画布上拖一个淡红虚线框。
- **三色批注旗子**：
  - 🟡 **待改（`open`）**：人类刚写下，等 AI 处理；
  - 🟢 **待复核（`resolved`）**：AI 已改完工程并热重载画布，人类点一下旗子就能瞬间跳过去看改得对不对；
  - ⚪ **已通过（`approved`）**：人类确认 OK，自动归档淡化，不干扰视野。

---

## 3. 核心数据结构：`review.notes.json`（纯文本、Git 友好）

审阅备注独立存放于工程旁的 `review.notes.json`（不污染主工程文件），任何 AI Agent 既可以通过 **MCP 工具** 读取，甚至直接用 `read_file` 读这个 JSON 就能开工：

```jsonc
{
  "schemaVersion": 1,
  "projectFile": "project.mappie.json",
  "notes": [
    {
      "id": "r-001",
      "timeSec": 72.4,
      "endSec": 76.0,
      "sceneId": "S12",
      "aspect": "16:9",
      "regionBox": [0.42, 0.35, 0.22, 0.18], // 可选：画面归一化红框 [x, y, w, h]
      "comment": "这里镜头推太快了，而且武昌地名和汉阳有点挤，把缓动放慢并避让一下",
      "status": "open",                      // "open" | "resolved" | "approved"
      "agentReply": "",
      "createdAt": "2026-12-06T08:00:00Z"
    }
  ]
}
```

---

## 4. 极简 Agent 协作闭环（热重载 + 8 个核心 MCP 原语）

为了适配各种工作习惯，支持 **两种零门槛接入方式**：
1. **方式 A（文件联动，零配置立即可用）**：Studio 实时监听工程文件与 `review.notes.json` 变更（File Watcher），任意编码 Agent（Claude Code / Codex / Antigravity / Cursor）直接读 `review.notes.json` → 改工程 JSON → 桌面端画布毫秒级热重载！前端亦提供「一键复制待改备注包」按钮，粘贴进任意对话窗口即可。
2. **方式 B（内置轻量 MCP Server，全自动视觉闭环）**：Tauri Rust 后端暴露仅 **8 个高杠杆工具**（拒绝臃肿接口）：

| # | MCP Tool | 作用 |
|---|---|---|
| 1 | `review_list_notes(status?)` | 读取所有未处理的审片备注（含精确时间戳、场次、台词、画布框选坐标） |
| 2 | **`render_frame_at(timeSec, noteId?)`** | **核心**：输出该时间点的真实 WebGPU 渲染 PNG；若传 `noteId` 且带 `regionBox`，自动在图上叠画红框，让多模态 Agent 一眼看懂人类指哪儿 |
| 3 | `render_strip(startSec, endSec, count?)` | 导出连续 N 帧横拼分镜条，供 AI 检查镜头运动和转场节奏 |
| 4 | `project_get_context(timeSec)` | 只返回该时间点附近相关的场次/图层/字幕 JSON，极大节省上下文 Token |
| 5 | `project_apply_patch(ops, summary)` | 原子修改工程（自动 Zod 校验 + 压入人类可 `Ctrl+Z` 撤回的历史栈 + 实时刷新画布） |
| 6 | `review_mark_resolved(noteId, reply)` | 改完后回写说明并把时间轴旗子翻绿，提醒导演复核 |
| 7 | `qc_check(mode)` | 执行确定性硬质检（版面碰撞检测、多音字预检、Rust STFT 音频哨音检测） |
| 8 | `export_video(preset)` | 触发硬件编码 + `-14.0 LUFS` 两遍响度混流导出成片 |

### 一次完整的 30 秒人机协作循环

```mermaid
sequenceDiagram
    actor Director as 人类导演 (极简审片台)
    participant Studio as Studio 内核 (WebGPU + FileWatcher/MCP)
    participant Agent as AI Agent

    Director->>Studio: 拖时间轴看片 -> 01:12 暂停，框选画面写备注
    Studio-->>Studio: 写入 review.notes.json (🟡 open)
    Agent->>Studio: review_list_notes("open")
    Agent->>Studio: render_frame_at(72.4, "r-001") (带红框实图)
    Agent->>Studio: project_apply_patch(...) + review_mark_resolved("r-001")
    Studio-->>Director: 画布毫秒热重载 + 旗子变 🟢 待复核
    Director->>Studio: 点绿色旗子复核一眼 -> 点「通过」-> 导出 MP4
```

---

## 5. 底层扩展能力：极简前端之下的全能多图层内核

前端保持极简不等于底层能力受限——**复杂性全部下沉到声明式 Schema v2 与插件化 WebGPU 渲染内核**，让同一个审片台通吃多种视频形态：

1. **统一 `LayerPlugin` 合成管线**：
   - `MapLayer`：现有 4K DEM + TSL 光影 + 疆域波纹 + 行军路线 + 南海附图（v1 工程 100% 无损兼容）。
   - `VideoLayer`：实拍视频 / 录屏 / UE 渲染片段（预览态用 WebCodecs + Rust 后台 Proxy 代理保证丝滑定位；导出态切换原片 FFmpeg 帧精准解码）。
   - `ImageLayer`：历史老照片、资料截图、画中画卡片、Ken Burns 推镜。
   - `MotionGraphicsLayer`：声明式信息图、流程图、LaTeX 公式高亮、终端代码卡片（直接覆盖 **AI 科普 / 技术架构视频**，替代手写 Remotion 代码）。
   - `AudioTrack`：多轨旁白 + 自动静音/气口裁切 + BGM 包络避让 + 两遍 `-14.0 LUFS` 母带混流（预览回放与离线混流共用同一套参数）。
2. **DAG 语义时间锚点（Schema v2）**：支持 `afterClip` 与 `captionKeyword` 对齐，AI 改一段旁白或增删素材时后续镜头自动联动，彻底告别算错帧号。

---

## 6. 务实推进路线图（M5 – M7）

优先把**最核心的“极简审片 + 备注联动 AI”体验**做透，再逐步扩充通用视频图层，每一步立竿见影：

### Milestone 5（v0.5）：极简「导演审片台」+ 时间轴备注系统
- **交付**：
  1. [x] 顶部新增一键切换：**极简审片模式（默认 `review`）** ↔ 精修模式（`edit`），自动触发 `ResizeObserver` 自适应扩展 WebGPU 画布至 ~85% 面积；
  2. [x] 审片模式重构为极简预览时间轴（`MinimalReviewTimeline`：`M` 键留备注、`←/→` 逐帧、`0.5x–2x` 倍速、悬停报时与三色状态旗子）+ 右侧审片备注流（`ReviewFeedPanel`）；
  3. [x] 支持在画布上拖拽框选 `regionBox`（独立 SVG 叠加层）并随台词摘要、时间戳持久化至 `review.notes.json`；
  4. [x] 实现「一键复制给 AI 改片」指令包生成（`buildAiReviewPromptPacket`，附 `1920×1080` / `1080×1920` 像素坐标）及 Rust `project_io`（`get_file_mtime` / `resolve_workspace_review_paths`）外改热重载监听。
- **验收 DoD**：
  - [x] 已通过 [`tools/verify-m5.mjs`](../tools/verify-m5.mjs) 无头 WebGPU 全流程自动化验收与视觉复核（`m5-01-director-review-studio.png`、`m5-02-region-box-and-resolved-note.png`，控制台 0 报错；同步复验 `verify-m3.mjs`、`verify-m4.mjs`、Vitest 19/19、Rust `cargo test` 5/5 全部通过）。

### Milestone 6（v0.6）：内置本地端口 Agent Bridge & 轻量 MCP Server（8 原语 + 视觉自检）
- **交付**：
  1. [x] Tauri Rust 后端内置 [agent_bridge.rs](../apps/desktop/src-tauri/src/agent_bridge.rs)，启动自动绑定 `127.0.0.1:17420`（回退随机端口）并写入发现文件 `~/.mappie-studio/bridge.json`，同时暴露标准 `POST /mcp` JSON-RPC 2.0 与 REST `/api/*` 双协议（开发预览模式由 Vite 中间件镜像提供完全一致的 `/mcp` + `/api/*` 契约）；
  2. [x] 完整打通 `review_list_notes` → `project_get_context` → `render_frame_at`（支持 `noteId` 自动叠画红框与 PNG 二进制/多模态返回）→ `render_strip`（2×2 分镜条带）→ `project_apply_patch`（Zod 校验 + `Ctrl+Z` 撤销栈 + 实时刷新）→ `review_mark_resolved` → `qc_check` 闭环；
  3. [x] 桌面端顶栏内置实时 `Bridge` 状态徽标、[AgentBridgeModal](../apps/desktop/src/components/AgentBridgeModal.tsx) 一键配置面板、实时 AI 通信日志与画布实时修改提示条。
- **验收 DoD**：
  - [x] 已通过 [`tools/verify-m6.mjs`](../tools/verify-m6.mjs) 模拟真实外部 Agent 纯走 HTTP / MCP JSON-RPC 完成端到端闭环验收：MCP `initialize` & 8 工具枚举、读取 `r-001` 备注、拉取带红框 `r-001 (S12)` PNG（`m6-01-mcp-rendered-frame-with-box.png`，682.9 KB）、拉取 2×2 分镜条带（`m6-02-mcp-storyboard-strip.png`，913.0 KB）、MCP 自动四向避让消除冲突并标绿待验、实时通信日志弹窗复核（`m6-03-bridge-modal-and-live-sync.png`），全流程控制台 0 报错；同步通过 `pnpm test` 21/21 与 Rust `cargo test` 9/9。

### Milestone 7（v1.0）：通用多图层内核扩展（视频 + 科普动效 + 自动粗剪）
- **交付**：
  1. [x] 在 `@mappie/schema` 中落地 Schema v2 多轨数据结构（[v2.ts](../packages/schema/src/v2.ts)：`StudioProjectV2Schema`、`evaluateTimelineV2` DAG 依赖求值器与 `upcastV1ToV2` 无损兼容升维器，保持全部 v1 工程 100% 兼容）；
  2. [x] 在 `@mappie/engine` 新增 [MotionGraphicsLayer](../packages/engine/src/motion-graphics-layer.ts)（`title-hero` / `formula-callout` / `flow-steps` / `metric-bars` / `code-card` 动效卡片）与 [VideoLayerManager](../packages/engine/src/video-layer.ts)（外挂视频合入与回退预览），并在 Rust 端落地 `detect_audio_silences` 静音气口检测与 [media_proxy.rs](../apps/desktop/src-tauri/src/media_proxy.rs) 720p 短 GOP 代理缓存；
  3. [x] 保持极简导演审片台零 UI 膨胀，接入 `AI 科普` 3 场混编示例与第 9 个 MCP 工具 `project_export_v2`。
- **验收 DoD**：
  - [x] 已通过 [`tools/verify-m7.mjs`](../tools/verify-m7.mjs) 无头 WebGPU + MCP + FFmpeg 全链路验收：流程图（`m7-01-ai-science-flow-steps.png`）、公式与统计柱状图（`m7-02-ai-science-formula-and-bars.png`）、MCP 动态注入卡片 + 代码逐行揭示 + VideoLayer 画中画（`m7-03-ai-science-code-card-mcp-edit.png`）、Schema v2 5 轨 13 片段 DAG 导出、5s 1080p@30fps H.264 混合图层成片导出（`m7-ai-science-demo-1080p.mp4`，8.97 MB，`h264_nvenc`，控制台 0 报错；全仓 Vitest 23/23 + Rust `cargo test` 11/11 全绿）。
