# Pie AICut

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

> **我们不做 AI，我们只负责为 AI 提供最好用的视频编辑外部工具。**
>
> 一款面向 AI Agent 时代的开源原生 WebGPU 视频渲染与极简审片桌面客户端（Tauri v2 + Three.js WebGPU + TSL · **GPL-3.0-or-later**）。

---

## 为什么做 Pie AICut？

今天的 AI Agent（Claude Code、Codex、Cursor、Gemini CLI、OpenClaw、Antigravity 或任何本地脚本）已经非常擅长写脚本、排分镜、改工程文件——但让它们裸写 FFmpeg 或纯代码剪辑时，它们既**看不见画面**、也**听不到混音**，人类更没法在画面上直接圈选批注。

**Pie AICut 为你的 AI 装上“手、眼、耳”，同时坚守边界、绝不做 AI 本身：**

- **不内置大模型、不收 API Key、不卖 Token**：直接接入你手头已有的任意 AI Agent。
- **零媒体垃圾堆**：工程 `.mappie.json` 与单项目音视频素材完全留在你（或 AI）自己的工作目录，Pie AICut 按路径直读，绝不拷贝囤积项目副本。
- **告别复制粘贴提示词与大段 JSON**：AI 通过本机端口（`127.0.0.1:17420`）直接读取你的审片备注、按自身多模态能力看图/看短片/听音频自检、打原子补丁改片并标绿待验。

```mermaid
flowchart LR
  Agent["你的 AI Agent<br/>(Claude Code / Codex / Cursor / Gemini / 任意 MCP 客户端)"]
  Bridge["Pie AICut 本机端口<br/>127.0.0.1:17420 · MCP + REST<br/>GET /api/contract"]
  Engine["WebGPU + Rust 引擎<br/>确定性预览 · 音频 DSP 体检<br/>FFmpeg 硬件编码导出"]
  Human["你（导演）<br/>85% 大画布 · B 键红框批注<br/>Ctrl+Z 撤销 · 一键导出"]

  Agent <-->|"23 项 MCP / REST 工具<br/>多模态检视 & 原子改片"| Bridge
  Bridge <--> Engine
  Engine <--> Human
```

| 角色 | 职责分工 |
|---|---|
| **你的 AI Agent**（大脑） | 写脚本、探测实拍素材（`media_probe`）、转录字幕、编排时间轴、调接口检视画面/音频并打原子补丁修片。 |
| **Pie AICut**（外部工具） | 提供确定性 WebGPU 实时渲染、**23 项 MCP + REST 工具**、Rust 本地音频 DSP 质检、跨项目资产库与硬件加速 MP4 导出。 |
| **你**（导演） | 专注看片，不满意的地方按 `B` 键框选写备注，满意则一键导出；AI 的每次修改都进入 `Ctrl+Z` 撤销栈。 |

---

## 3 步开始协作

1. **启动 Pie AICut**：客户端自动在 `http://127.0.0.1:17420` 启动本地服务（并写入状态发现文件 `~/.pie-aicut/bridge.json`）。
2. **连接你的 AI**：点击顶部「**连接 AI**」复制一句话接入提示词，发给任意 AI Agent。Agent 会自动请求 `GET /api/contract`（或 `/llms.txt`）获取与当前版本严格一致的完整接口契约。
3. **审片与导出**：让 AI 直接在你自己的工作目录里建工程、剪片并自检；你在 85% 极简大画布上审片、按 `B` 键红框批注，AI 改完标绿待验，最终一键硬件编码导出（`NVENC` / `VideoToolbox` / `AMF` / `QSV` / `x264`）。

---

## 核心能力

### 1. 能力自适应多模态本地端口（23 项 MCP 工具 + 等价 REST `/api/*`）
不同大模型具备不同感官能力，Pie AICut 让每个 AI 都能按自身强项“自检出片”：

| AI 模态能力 | 优先调用工具 | 给 AI 提供什么 |
|---|---|---|
| **L3 原生视频 + 音频**（如 Gemini） | `render_preview_clip` | 快速输出轻量 **H.264 + AAC MP4** 预览短片，直接审看运镜节奏、转场体感与音画同步。 |
| **原生音频听觉模态** | `render_audio_clip` | 切片混音输出 16-bit PCM **WAV**，直接听语速、停顿与 BGM 压低平衡。 |
| **L1 / L2 图像视觉模态** | `render_frame_at`、`render_strip` | 像素级实时 WebGPU 渲染帧（自动叠画导演红框）或 2–12 帧带时间码分镜拼图。 |
| **L0 纯文本 / 无视觉 / 外挂视觉** | `layout_dump`、`audio_qc_check`、`output="path"` | 全量元素边界框与重叠 IoU JSON、Rust 音频 DSP 体检（响度/削波/1.2–2.2kHz 哨音/长静音/字幕漂移），以及自动清理临时落盘路径。 |

- **原子改片 + 撤销保护**：`project_apply_patch` 经 Zod 严格校验，自动进入人类 `Ctrl+Z` 撤销栈并即时热刷新画布。
- **实拍与语音就绪**：内置 `media_probe` 探测实拍 MP4/音轨参数，自动发现本机 ASR（`faster-whisper` / `whisper-cli`）提取词级字幕时间戳。

### 2. 极简导演审片台
- **0 负担启动**：默认进入项目大厅与资产库，非地图项目 **0 地图瓦片秒开**；最近项目仅存轻量路径书签。
- **专注审片**：85% 大画布、倍速/逐帧控制、`B` 键画布红框批注、三色状态闭环（🟡 待改 → 🟢 AI 已改待验 → ⚪ 通过）。
- **所见即所得**：转场、基础变换、动效与后处理滤镜在实时预览与离线 FFmpeg 导出之间像素级一致，导出自动完成 `-14 LUFS` 响度与 BGM Ducking 混音。

### 3. 可选 4K/8K WebGPU 地理地图引擎
- 历史/地理类项目按需启用球面 LAEA 引擎，支持 **Cycles 8K 烘焙底图** 与 **4K Terrarium 高程**，具备 Three.js WebGPU + TSL 32 步软阴影、Horizon AO、2D↔2.5D 立体浮雕、动态路线与疆域扩散（内置 39 场《辛亥革命》基准工程）。

---

## 资产库与官方资产仓

为了保持客户端本体轻巧、并将大型媒体资源与主程序解耦，Pie AICut 采用**零服务器、URI 寻址的统一资产体系**（`asset://<source>/<id>[@version]`），覆盖 **8 大资产类型**（`template / geopack / motion / transition / effect / media / theme / font`）：

- **核心内置资产（56 项，开箱即用、零下载）**：
  - **6 套官方主题 × 20+ 动效组件**：由 Theme Token 统一驱动章节卡、身份条、引文荧光笔、KPI 计数、双栏对比、折线图、代码卡与录屏教程焦点套件，原生适配 16:9 与 9:16。
  - **10 种转场 & 10 种特效**：含局部放大镜、镜头聚焦推拉、纸张纹理、极光渐变、胶片颗粒与电影遮幅。
  - **1,641 个 SVG 矢量图标**（Lucide + CC0）与 **42 种确定性 DSP 音效**（纯算法本地合成，零外部音频文件）。
- **官方按需资产仓 — [`dsyze/pie-aicut-assets`](https://github.com/dsyze/pie-aicut-assets)**：
  - 通过 GitHub Releases + 静态索引 `registry/index.json` 托管开源合规的大体积资源包；在客户端「资产库」中一键按需下载，经 Rust **SHA-256** 校验后缓存到 `~/.pie-aicut/assets/official/`：
    - **地理包**：Cycles 8K 烘焙中国及东亚地形光影底图（`8192×5174 WebP`，LAEA 投影）。
    - **字体（6 款，SIL OFL 1.1）**：思源宋体、思源黑体、霞鹜文楷、得意黑、Inter、JetBrains Mono（`WOFF2`，安装后自动注册 `FontFace`，预览与导出同步生效）。
    - **背景音乐（6 首，CC-BY 4.0）**：精选纪录片、史诗、科技解说风格配乐（`48 kHz MP3`，支持资产库内直接试听，导出自动 `-14 LUFS` Ducking 混音）。
- **本地自建 & 零服务器社区源**：
  - 支持在 `~/.pie-aicut/assets/local/` 新建本地自建资产，也支持任何人用任意 GitHub 仓库托管静态 `registry.json`，在「资产库 → 管理源」（`~/.pie-aicut/registries.json`）中一键订阅，无需搭建任何后端服务器。
  - 外部 AI Agent 可通过 `asset_list` / `asset_install` 直接检索、安装资产，并在 `project.mappie.json` 中用 `asset://` URI 引用。

---

## 从源码构建与开发

需要 **Node.js ≥ 20**、**pnpm ≥ 9**、**Rust Toolchain**（运行 Tauri 桌面端时），以及本地 **`ffmpeg` / `ffprobe`**（Windows 可运行 `winget install Gyan.FFmpeg`，macOS 可运行 `brew install ffmpeg`）。

```powershell
# 1. 安装依赖
pnpm install

# 2. 类型检查与全仓单元测试（TypeScript + Rust）
pnpm typecheck
pnpm test
pnpm desktop:test

# 3. 启动 Web 开发预览（http://127.0.0.1:5176）
pnpm dev

# 4. 启动完整 Tauri v2 原生桌面端（Windows / macOS）
pnpm tauri:dev

# 5. 构建前端并运行无头视觉验收
pnpm --filter @mappie/desktop build
pnpm verify:presets
pnpm verify:course
```

### 工作区结构

| 包 / 目录 | 职责 |
|---|---|
| `packages/schema` | `@mappie/schema`：Zod v1/v2 工程规范、时间轴与 DAG 求值、Theme Token、8 类资产目录、1,641 SVG 图标与官方模板 |
| `packages/geo` | `@mappie/geo`：球面 LAEA 正反算、Terrarium 高程编解码、Catmull-Rom 路线插值、对数推镜与标注避让 |
| `packages/engine` | `@mappie/engine`：WebGPU + TSL 地形与 Cycles 底图着色器、动效/视频图层、确定性转场与后处理、DSP 音效合成、L0 布局分析与 L3 短片采样 |
| `packages/importers` | `@mappie/importers`：历史地图数据集工程转换器（生成 `project.mappie.json` + GeoJSON） |
| `apps/desktop` | `@mappie/desktop`：React 19 + Tailwind v4 中英双语界面 + Tauri v2 Rust 后端（23 项 MCP/REST 桥接、SHA-256 资产管理、多模态临时渲染、音频 DSP 质检、本地 ASR 与 FFmpeg 硬件导出） |
| `examples/xinhai-imported` | 39 场《辛亥革命》历史地图基准工程（Cycles 8K 底图） |

---

## 深度设计与架构文档（[`docs/`](docs/README.md)）

| 文档 | 核心内容 |
|---|---|
| [实时接口契约 (`AGENT_API_CONTRACT.md`)](docs/AGENT_API_CONTRACT.md) | 运行时经 `GET /api/contract` 下发的全部 23 项 MCP / REST 接口说明 |
| [01 · 产品定位与生态边界](docs/01-product-vision.md) | 痛点拆解、目标用户与生态分工 |
| [02 · 总体系统架构](docs/02-architecture.md) | pnpm Monorepo 分包、Tauri v2 Rust ↔ Frontend IPC 契约、性能预算 |
| [03 · WebGPU + TSL 渲染引擎](docs/03-webgpu-rendering-engine.md) | 6 通道确定性管线、TSL 实时 3D 晕渲与 Horizon AO、2D↔2.5D 浮雕 |
| [04 · 开放工程规范 (`project.mappie.json`)](docs/04-project-schema.md) | 人类与 AI 共编的统一 JSON Schema 与时间锚点 |
| [05 · 高速导出与音频质检](docs/05-video-export-and-audio.md) | GPU Readback → Rust 管道 → FFmpeg 硬件编码、自动 Ducking 与 DSP 体检 |
| [06 · 工作台 UI / UX 设计](docs/06-workbench-ui-ux.md) | 极简导演审片台、多轨时间轴与 9:16 安全区 |
| [08 · 开源许可（GPLv3+）与合规边界](docs/08-licensing-and-compliance.md) | GPLv3+ 协议边界、创作者作品自由、数据源署名与审图提示 |
| [09 · Agent-Native 审片与多图层演进架构](docs/09-agent-native-nle-architecture.md) | 极简导演审片台、MCP 闭环与 Schema v2 多图层内核 |
| [10 · 统一资产管理与零服务器社区生态](docs/10-asset-management-system.md) | 资产 URI 规范、项目素材边界与静态 Git 社区索引 |
| [11 · 多模态 Agent 审片协议与工作目录边界](docs/11-multimodal-agent-inspection.md) | L0–L3 视觉 + 音频模态分层检视、临时清理策略与纯路径书签 |
| [12 · 官方预设](docs/12-official-presets.md) | Theme Token 契约、编辑与教程动效组件、主题与工程模板 |

---

## 许可协议

源代码采用 [GNU GPL v3.0 or later (GPLv3+)](LICENSE) 开源（与 Blender 模式一致）；使用本软件创作的视频作品，以及外部 AI Agent 通过本地 HTTP / MCP 端口与本软件协作，均不受 GPL 传染。
