# Pie AICut

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

> 面向 AI Agent 时代的开源原生 WebGPU 视频审片与渲染桌面客户端（Tauri v2 + Three.js WebGPU + TSL · **GPL-3.0-or-later**）。

**当前状态**：已完成从极简导演审片台到 **17 项能力自适应多模态 AI 协作端口 + 39 项官方内置预设（Theme Token × 12 动效组件 × 6 主题 × 6 模板 × 10 转场 × 8 特效）+ 统一资产管理与纯路径书签工作区 + Windows / macOS（Apple Silicon）双端适配** 的全链路演进，所有 TypeScript / Rust 单元测试与真实 Headless Chrome WebGPU 端到端验证全部通过。

---

## 核心特性

- **极简审片台 & Gemini 暗色项目大厅**
  - 默认落地「项目大厅 + 资产库」，**非地图项目 0 地图瓦片秒开**；顶部常驻全局运行状态与一键复制给本地 AI Agent 的协作接入提示词，支持中/英双语界面。
  - **零媒体垃圾堆原则**：视频工程与单项目音视频素材完全保留在用户 / AI Agent 各自工作目录中，Pie AICut 通过 `project_open_file` 或本地打开直接读取，最近项目列表仅存轻量路径书签，绝不拷贝囤积项目副本。
  - 审片台专注 85% 大画布 + 定位/倍速/逐帧/三色插旗预览时间轴 + `B` 键画布框选红框 + 导演备注流（🟡待改 / 🟢AI已改待验 / ⚪通过）。

- **能力自适应多模态 AI 本地端口（17 项 MCP 工具 + 等价 REST `/api/*`）**
  - 启动即在 `127.0.0.1:17420` 监听并写入 `~/.pie-aicut/bridge.json`，通过 `GET /api/contract`（或 `/llms.txt`）实时下发与当前版本严格一致的 Markdown 接口契约。
  - **L0 无视觉 / 外挂工具**：`layout_dump`（全量元素像素与归一化边界框、重叠 IoU、出界告警、画布占比）+ `render_frame_at` / `render_strip` 支持 `output="path"` 落盘到自动清理临时目录（`<tmpdir>/pie-aicut-inspect/`，上限 24 文件）。
  - **L1 / L2 图像模态**：`render_frame_at`（实时 WebGPU 渲染帧 + 备注红框叠画）与 `render_strip`（2–12 帧带时间码分镜联系表）。
  - **L3 原生 4D 视频模态**：`render_preview_clip` 快速导出轻量 **H.264 + AAC MP4** 预览短片，供视频原生多模态 AI（如 Gemini）直接审看运镜节奏、转场体感与音画同步。
  - **音频模态（听觉 + 非听觉体检）**：`render_audio_clip` 切片混音输出 16-bit PCM WAV 供原生音频模型直接审听；`audio_qc_check` 接入 Rust 本地 DSP 输出 RMS/Peak dBFS、削波点、1.2–2.2kHz 哨音、长静音空洞与字幕超长漂移 JSON，让非听觉模型也能精准修音。
  - **原子改片与撤销栈**：`project_apply_patch` 自动校验 Schema、进入 `Ctrl+Z` 撤销栈并即时刷新画布；`review_mark_resolved` 回写待验绿旗。

- **首批官方预设、Theme Token 与零服务器社区生态**
  - 支持 7 类统一资产（`template / geopack / motion / transition / effect / media / theme`）与 `asset://<source>/<id>[@version]` URI，涵盖 **官方内置（39 项）+ 本地自建 (`~/.pie-aicut/assets/local/`) + 零服务器静态社区源 (`~/.pie-aicut/registries.json`)**。
  - **Theme Token × 动效组件**：6 套官方主题统一驱动 12 个动效组件（含章节过场、身份条、引文荧光笔、KPI 滚动数字、双栏对比、事件时间轴、动态折线图），原生适配 16:9 横屏与 9:16 竖屏安全区。
  - **确定性基础变换 + 转场 + 特效管线**：内置 `scene.transform`、10 种场景转场（含甩镜、上推、水墨晕染）与 8 种特效/背景（含纸张纹理、极光渐变、电影遮幅），预览与导出像素级一致。

- **多图层通用内核 & 可选 4K WebGPU 地理引擎**
  - Schema v2 多轨 DAG 求值器（支持 `afterClip` / `captionKeyword` 依赖链）、`MotionGraphicsLayer` 与 `VideoLayer` 实拍混合叠画。
  - 历史地图类项目按需启用 4K `z=7` Terrarium 高程、Three.js WebGPU + TSL v2 实时 32 步软阴影 + Horizon AO、2D↔2.5D 立体浮雕、动态疆域扩散与南海诸岛联动附图框；Rust + FFmpeg 多平台自动发现与硬件编码（`h264_nvenc` / `h264_videotoolbox` / `h264_amf` / `h264_qsv` / `libx264`）+ `-14 LUFS` 自动 Ducking 混音。

---

## 工作区结构

| 包 / 目录 | 职责 |
|---|---|
| `packages/schema` | `@mappie/schema`：Zod v1/v2 工程规范、时间轴与 DAG 求值、Theme Token、统一资产目录（39 项内置）与官方模板 |
| `packages/geo` | `@mappie/geo`：球面 LAEA 正反算、Terrarium 高程编解码、Catmull-Rom 路线插值、对数推镜与 AABB 碰撞检测 |
| `packages/engine` | `@mappie/engine`：WebGPU + TSL 地形着色器、动效/视频图层、确定性转场与后处理管线、L0 布局分析与 L3 预览采样 |
| `packages/importers` | `@mappie/importers`：从 `mappie-toolkit` 工程一键转换为 `project.mappie.json` + GeoJSON |
| `apps/desktop` | `@mappie/desktop`：React 19 + Tailwind v4（中英双语、Gemini 暗色大厅/资产库/极简审片台）+ Tauri v2 Rust 后端（AI Bridge、资产与 SHA-256 校验、多模态临时渲染与音频 DSP 质检、FFmpeg 导出管道） |
| `examples/xinhai-imported` | 39 场《辛亥革命》历史地图基准工程 |

---

## 快速开始

需要 **Node.js ≥ 20**、**pnpm ≥ 9**、**Rust Toolchain**（运行 Tauri 桌面端时），以及本地 **`ffmpeg` / `ffprobe`**（Windows 可运行 `winget install Gyan.FFmpeg`，macOS 可运行 `brew install ffmpeg`）。

```powershell
# 1. 安装依赖
pnpm install

# 2. 类型检查与全仓单元测试（TS + Rust）
pnpm typecheck
pnpm test
pnpm desktop:test

# 3. 启动 Web 开发预览（http://localhost:5176）
pnpm --filter @mappie/desktop dev

# 4. 启动完整 Tauri v2 原生桌面端
pnpm tauri:dev

# 5. 构建并运行 WebGPU 自动化端到端验收
pnpm --filter @mappie/desktop build
pnpm verify:presets
pnpm verify:m5
pnpm verify:m6
pnpm verify:m7
```

---

## 深度设计与架构文档（[`docs/`](docs/README.md)）

| 文档 | 核心内容 |
|---|---|
| [01 · 产品定位与生态边界](docs/01-product-vision.md) | 痛点拆解、目标用户与生态分工 |
| [02 · 总体系统架构](docs/02-architecture.md) | pnpm Monorepo 分包、Tauri v2 Rust ↔ Frontend IPC 契约、性能预算 |
| [03 · WebGPU + TSL 渲染引擎](docs/03-webgpu-rendering-engine.md) | 6 通道确定性管线、TSL 实时 3D 晕渲与 Horizon AO、2D↔2.5D 浮雕 |
| [04 · 开放工程规范 (`project.mappie.json`)](docs/04-project-schema.md) | 人类与 AI 共编的统一 JSON Schema 与时间锚点 |
| [05 · 高速导出与音频质检](docs/05-video-export-and-audio.md) | GPU Readback → Rust 管道 → FFmpeg 硬件编码、自动 Ducking 与 Rust 哨音检测 |
| [06 · 工作台 UI / UX 设计](docs/06-workbench-ui-ux.md) | 极简审片与精修工作台、多轨时间轴与 9:16 安全区 |
| [07 · 路线图与里程碑](docs/07-roadmap-and-milestones.md) | 里程碑验收标准与技术风险预案 |
| [08 · 开源许可（GPLv3+）与合规边界](docs/08-licensing-and-compliance.md) | GPLv3+ 协议边界、创作者作品自由、数据源署名与审图提示 |
| [09 · Agent-Native 审片与多图层演进架构](docs/09-agent-native-nle-architecture.md) | 极简导演审片台、MCP 闭环与 Schema v2 多图层内核 |
| [10 · 统一资产管理、转场特效与零服务器社区生态](docs/10-asset-management-system.md) | 7 类资产 URI、内置转场/特效、项目素材边界与静态 Git 社区索引 |
| [11 · 多模态 Agent 审片协议与工作目录边界](docs/11-multimodal-agent-inspection.md) | L0–L3 视觉 + 音频模态分层检视、临时清理策略与纯路径书签 |
| [12 · 官方预设 Wave 1](docs/12-official-presets.md) | Theme Token 契约、7 个编辑动效组件、6 套主题与 4 套模板 |
| [实时接口契约 (`AGENT_API_CONTRACT.md`)](docs/AGENT_API_CONTRACT.md) | 运行时经 `GET /api/contract` 下发的全部 17 项 MCP / REST 接口说明 |

---

## 许可协议

源代码采用 [GNU GPL v3.0 or later (GPLv3+)](LICENSE) 开源，与 Blender 保持一致；使用本软件创作的视频作品与外部 AI Agent 经端口协作均不受 GPL 传染。
