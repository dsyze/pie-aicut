# Pie AICut (`mappie-studio`) — 权威文档索引 (`Authority.md`)

> 本文件是 **`mappie-studio`（Pie AICut 主桌面端）** 仓库的**单一权威导航入口（Single Source of Truth Index）**。  
> 人类开发者与 AI Agent 在查阅架构、扩展渲染/资产/插件能力或调用本地 Agent 接口前，均应从本文定位权威文档与机器可校验真源。

---

## 1. 仓库边界（职责与非职责）

| 维度 | 说明 |
|---|---|
| **本仓库拥有（Owns）** | Pie AICut 桌面客户端（Tauri v2 Rust 内核 + React/WebGPU 工作台）、工程 Schema（`packages/schema`）、渲染引擎（`packages/engine`）、地理/导入模块（`packages/geo` / `packages/importers`）、本地 Agent Bridge（26 项 MCP 工具 + REST API）、插件市场客户端（下载/SHA-256 校验/安全解压/伴生进程运行与 IPC） |
| **本仓库绝不拥有（Does NOT Own）** | 中心化后端目录、发布审核与 Web 管理后台（见 `deskfamiliar-platform`）、原生 C++ / `libobs` 插件源码与打包流水线（见 `pie-ai-cut-plugins`） |
| **核心红线** | 工程与素材归属用户/Agent 工作目录（绝不拷贝囤积）；预览与 FFmpeg 导出共用确定性管线；主仓禁止合入特定大模型推理、账号鉴权、计费或上层 Agent 业务编排逻辑（仅通过 Schema/Patch/MCP 协议外部接入）；所有外部 PR 须签署贡献者许可协议（CLA）方可合并；GPL-3.0-or-later 开源生态；离线可用（不强制依赖后端服务） |

---

## 2. 本仓库权威文档层级

遇到文档描述与实现有出入时，以**“运行时/代码真源” > “契约文档” > “编号设计文档”**为裁决顺序：

| 主题 | 权威文档 | 机器/代码真源 | 适用读者 |
|---|---|---|---|
| **AI Agent 环境接入指南** | [AGENTS.md](../AGENTS.md) | `~/.pie-aicut/bridge.json`、`GET /api/contract` | 外部 AI Agent、自动化脚本 |
| **运行时 Agent 接口契约（26 项 MCP + REST）** | [AGENT_API_CONTRACT.md](AGENT_API_CONTRACT.md) | `apps/desktop/src-tauri/src/agent_bridge.rs`（`include_str!` 实时下发） | AI Agent、桥接层开发者 |
| **设计文档阅读总索引** | [docs/README.md](README.md) | `docs/01-*.md` – `docs/13-*.md` | 新成员、架构评审 |
| **产品愿景与总体架构** | [01-product-vision.md](01-product-vision.md) / [02-architecture.md](02-architecture.md) | `pnpm-workspace.yaml`、`apps/desktop/src-tauri/src/lib.rs` | 全员 |
| **WebGPU 渲染引擎与工程 Schema** | [03-webgpu-rendering-engine.md](03-webgpu-rendering-engine.md) / [04-project-schema.md](04-project-schema.md) | `packages/engine/src/**`、`packages/schema/src/**` | 引擎与协议开发者 |
| **视频导出、混音与工作台 UI** | [05-video-export-and-audio.md](05-video-export-and-audio.md) / [06-workbench-ui-ux.md](06-workbench-ui-ux.md) | `apps/desktop/src-tauri/src/export.rs`、`audio_mix.rs`、`apps/desktop/src/components/**` | 桌面端前后端开发者 |
| **里程碑与开源合规** | [07-roadmap-and-milestones.md](07-roadmap-and-milestones.md) / [08-licensing-and-compliance.md](08-licensing-and-compliance.md) | `LICENSE` | 产品、法务/开源合规 |
| **Agent-Native NLE 与多模态审片** | [09-agent-native-nle-architecture.md](09-agent-native-nle-architecture.md) / [11-multimodal-agent-inspection.md](11-multimodal-agent-inspection.md) | `apps/desktop/src/editor/agent-bridge.ts`、`inspect_media.rs` | Agent 与剪辑链路开发者 |
| **资产管理与官方预设** | [10-asset-management-system.md](10-asset-management-system.md) / [12-official-presets.md](12-official-presets.md) | `apps/desktop/src-tauri/src/assets.rs`、`packages/schema/src/presets.ts` | 资产与动效预设开发者 |
| **插件市场、伴生进程运行时与录制导入** | [13-plugin-marketplace-and-recorder.md](13-plugin-marketplace-and-recorder.md) | `apps/desktop/src-tauri/src/plugins.rs`、`downloads.rs`、`plugin-manager.ts`、`recording-bundle.ts` | 插件集成与客户端开发者 |
| **社区插件 SDK 与动态 MCP 工具协议** | [14-community-plugin-sdk.md](14-community-plugin-sdk.md) | `templates/plugin-starter/**`、`tools/pie-plugin-cli.mjs`、`plugins.rs`、`agent_bridge.rs` | 社区插件开发者 |
| **桌面端发版（Windows CI + macOS 本机）** | [15-desktop-release.md](15-desktop-release.md) | `.github/workflows/release.yml`、`tools/release-mac-local.sh`、`scripts/sync-release-to-hub.py` | 发版维护者 |
| **`scene3d` 确定性 3D 场景与 Blender 路线图** | [16-scene3d-and-blender-roadmap.md](16-scene3d-and-blender-roadmap.md) | `packages/schema/src/scene3d.ts`、`packages/engine/src/scene3d-*.ts`、`Scene3DClipPanel.tsx` | 3D 动效与 AI 协创开发者 |

---

## 3. 跨仓库三端拓扑（DeskFamiliar / Pie AICut 生态）

| 仓库 | GitHub | 权威索引 | 与本仓库的契约交互 |
|---|---|---|---|
| **`mappie-studio`**（本仓库） | [dsyze/pie-aicut](https://github.com/dsyze/pie-aicut) | `docs/Authority.md`（本文件） | 顶部 `项目 \| 资产库 \| 插件` 三段导航，负责消费 Hub 目录、校验安装插件、管控伴生进程及导入录制包 |
| **`deskfamiliar-platform`** | [DeskFamiliar/deskfamiliar-platform](https://github.com/DeskFamiliar/deskfamiliar-platform) | `docs/Authority.md` | 提供 `https://api.deskfamiliar.com/v1/apps/pie-aicut/*`（更新检查、公告、插件目录与镜像优选、可选匿名心跳） |
| **`pie-ai-cut-plugins`** | [dsyze/pie-aicut-plugins](https://github.com/dsyze/pie-aicut-plugins) | `docs/Authority.md` | 定义 `plugin-manifest.v1`、`recorder-ipc.v1`、`recording-bundle.v1` 协议并提供 `pie-recorder` 二进制插件包 |

---

## 4. 文档同步纪律（改代码必改文档）

| 变更类型 | 必须同步更新的文档 |
|---|---|
| 新增 / 修改 MCP 工具或 `/api/*` REST 路由 | [AGENT_API_CONTRACT.md](AGENT_API_CONTRACT.md) + [AGENTS.md](../AGENTS.md) + [docs/README.md](README.md)（工具总数保持一致） |
| 修改工程 Schema 或官方预设 | [04-project-schema.md](04-project-schema.md) / [12-official-presets.md](12-official-presets.md) |
| 修改插件安装、IPC 或录制导入链路 | [13-plugin-marketplace-and-recorder.md](13-plugin-marketplace-and-recorder.md) |
| 新增编号设计文档 | [docs/README.md](README.md) + 本文 `docs/Authority.md` |

---

## 5. 发布前验证命令

```powershell
cd E:\mappie-studio
pnpm desktop:check
pnpm desktop:test
pnpm typecheck
pnpm test
pnpm build
```
