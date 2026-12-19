# Pie AICut 设计与架构文档总索引

本目录归档 **Pie AICut**（原 MapPie Studio —— 面向 AI Agent 时代的开源原生 WebGPU 视频审片与渲染桌面客户端）的完整产品、引擎、资产、多模态协议与合规设计文档。

## 阅读顺序

0. **[Authority.md](Authority.md)** — **本仓库单一权威文档索引**（文档层级、代码真源、跨仓库三端拓扑与文档同步纪律）。
1. **[01-product-vision.md](01-product-vision.md)** — 产品起源、痛点拆解与生态边界。
2. **[02-architecture.md](02-architecture.md)** — 总体系统架构、pnpm Monorepo 分包、Tauri v2 Rust 内核职责与性能预算。
3. **[03-webgpu-rendering-engine.md](03-webgpu-rendering-engine.md)** — **渲染引擎设计**：Three.js `WebGPURenderer` + TSL 实时 DEM 3D 晕渲、Horizon AO 软阴影、2D↔2.5D 浮雕、动态疆域、行军箭头、地名避让与附图框。
4. **[04-project-schema.md](04-project-schema.md)** — 开放工程规范 `project.mappie.json`（v1）：人类与 AI Agent 共享的唯一工程契约。
5. **[05-video-export-and-audio.md](05-video-export-and-audio.md)** — 离线确定性高速导出管线（Rust 管道 → FFmpeg NVENC/VideoToolbox）、多轨自动 Ducking + `-14 LUFS` 混音与 Rust STFT 哨音/静音质检。
6. **[06-workbench-ui-ux.md](06-workbench-ui-ux.md)** — 桌面工作台、交互式画笔、多轨时间轴、16:9 ↔ 9:16 竖屏安全区与防重叠检查。
7. **[07-roadmap-and-milestones.md](07-roadmap-and-milestones.md)** — 阶段里程碑、量化验收标准与技术风险预案。
8. **[08-licensing-and-compliance.md](08-licensing-and-compliance.md)** — **GPL-3.0-or-later 开源协议**（与 Blender 一致）、进程隔离边界、数据源署名与审图合规提示。
9. **[09-agent-native-nle-architecture.md](09-agent-native-nle-architecture.md)** — **Agent-Native 演进架构**：极简导演审片台、批注驱动改片闭环、Schema v2 多轨 DAG 与 `MotionGraphicsLayer` / `VideoLayer`。
10. **[10-asset-management-system.md](10-asset-management-system.md)** — **统一资产管理、转场/特效管线与零服务器静态社区生态**：7 类资产 URI 规范、内置 7 转场 + 5 特效、项目素材与资产库边界、GitHub PR 驱动的零服务器静态社区索引。
11. **[11-multimodal-agent-inspection.md](11-multimodal-agent-inspection.md)** — **多模态 Agent 审片协议与工作目录边界**：L0 无视觉布局报告、L1 单帧、L2 多帧拼图、L3 4D 短片 MP4、音频切片与结构化音频质检、临时目录自动清理与纯路径书签设计。
12. **[12-official-presets.md](12-official-presets.md)** — **官方预设**：Theme Token 契约、Wave 1/2 编辑动效组件、课程聚焦包与 **快切发布会包**（`kinetic-type`、卡点特效、真动势转场、节拍网格 `{ beat: n }` 锚点、逐词字幕、`template-fast-cut-launch`）。
13. **[13-plugin-marketplace-and-recorder.md](13-plugin-marketplace-and-recorder.md)** — **插件市场、伴生进程运行时与录制导入闭环**：顶部 `项目 | 资产库 | 插件` 三段导航、Hub 目录与 SHA-256 校验安全解压、Rust 随机 Bearer Token 进程管控与 `recording_import_bundle` 导入链路。
14. **[14-community-plugin-sdk.md](14-community-plugin-sdk.md)** — **社区插件开发 SDK 与动态 Agent 工具协议**：`plugin.json` `agentTools` 与运行态 `/api/tools` 动态暴露给 MCP/REST、按需自动拉起及 `pie-plugin-cli`（`init` / `verify` / `pack`）。
15. **[15-desktop-release.md](15-desktop-release.md)** — **桌面端发版流程**：Windows 由 GitHub Actions 构建，macOS Apple Silicon 在本机 `pnpm release:mac` 构建签名后挂到同一草稿 Release 与 Hub 草稿；不发 Intel、无国内镜像。
16. **[16-scene3d-and-blender-roadmap.md](16-scene3d-and-blender-roadmap.md)** — **`scene3d` 确定性 3D 场景层与 Blender 伴生插件路线图**：Step 1/2（Three.js ESM 脚本热重载、`.glb` 模型、4 套摄影棚光影预设、自动滑块）已落地；Step 3（`pie-blender-bridge` Cycles 伴生插件）为规划。
17. **[AGENT_API_CONTRACT.md](AGENT_API_CONTRACT.md)** — **运行时接口契约**（直接由运行中的 Pie AICut 通过 `GET /api/contract` 与 `GET /llms.txt` 实时下发，覆盖全部核心 MCP / REST 接口与动态插件扩展路由）。

## 核心设计红线

速度曲线与鼓点变速补丁见 [Agent 接口契约](AGENT_API_CONTRACT.md#视频变速)。运行 `pnpm verify:video-speed` 可用带帧号的 H.264 素材回归验证 1080p60 渲染。

1. **工程与素材归属 Agent 工作目录**：Pie AICut 绝不拷贝囤积单项目音视频或工程副本，项目大厅仅存路径书签，临时审片切片写入 OS 临时目录并自动限额清理。
2. **默认零地图负担，资产按需接入**：非地图视频 0 瓦片秒开；地图数据包、转场、特效与动效全部纳入统一 `asset://` 体系与零服务器静态社区源。
3. **能力自适应多模态协议**：同时服务纯文本/外挂视觉、单帧图像、多帧拼图、原生 4D 视频与音频模态 AI Agent，由 Agent 按需择优调用。
4. **60fps 所见即所得 + 确定性离线导出**：预览与 FFmpeg 导出共用同一套纯函数式求值与特效管线，绝不因掉帧导致音画漂移。
5. **GPLv3+ 开放生态**：源码永保开源，用户视频产出与外部 AI Agent 进程通信完全自由无传染。
