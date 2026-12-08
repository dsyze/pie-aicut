# 13 · 插件市场、伴生进程运行时与录制导入闭环

本文档记录 Pie AICut 主桌面端（`mappie-studio`）与 **DeskFamiliar Hub（`deskfamiliar-platform`）** 及 **官方插件仓（`pie-ai-cut-plugins`）** 协作的插件市场架构、安全安装机制、伴生进程 IPC 管控与录制包自动导入链路。

---

## 1. 信息架构与导航布局

- **顶部导航（`TitleBar.tsx`）**：采用 `项目 | 资产库 | 插件` 三段式切换，将**作品工程**、**可复用剪辑素材/预设**与**重型原生扩展插件**清晰分层。
- **插件中心（`PluginsHub.tsx`）**：展示来自 DeskFamiliar Hub 的插件目录、平台兼容性状态、已安装版本、一键下载/更新/卸载，以及离线压缩包导入入口（保证弱网/内网环境同样可用）。
- **上下文录制入口（`ProjectHub.tsx` / `PluginsHub.tsx` + `RecorderDock.tsx`）**：当 `pie-recorder` 已安装时，提供就近触发的「屏幕录制」控制面板；未安装时引导前往「插件」页按需安装，避免主安装包膨胀。

---

## 2. 目录拉取与安全安装链路

1. **目录拉取（`hub-client.ts` + `plugin-manager.ts`）**：
   - 优先请求 `GET https://api.deskfamiliar.com/v1/apps/pie-aicut/plugins`（携带当前 `os`、`arch`、`appVersion`），享受后端 GeoIP 镜像优选、平台别名归一化与版本兼容过滤。
   - 支持离线或回退场景，以及用户本地手动导入 `.zip` / `.tar.gz` 插件压缩包。
2. **Rust 侧强校验下载与解压（`downloads.rs` + `plugins.rs`）**：
   - `downloads.rs` 新增 `DownloadKind::Plugin` / `DownloadJobSpec::Plugin` 与 `downloads_enqueue_plugin`，与 `DownloadCenter.tsx` 统一展示进度与断点续传。
   - **严格安全红线**：拒绝全零 SHA-256 占位符；下载完成后流式核验 SHA-256，校验失败立即中止并清理临时文件。
   - `plugins.rs` 提供保留子目录结构的 ZIP 安全解压与纯 Rust `.tar.gz` 安全解压，阻断路径穿越（Zip Slip / Tar Slip）与非法符号链接。

---

## 3. 伴生进程运行时与本机 IPC 代理

为避免浏览器前端直接持有本机进程控制权或暴露敏感令牌，所有伴生进程生命周期均由 Rust 侧托管（`apps/desktop/src-tauri/src/plugins.rs`）：

- **Tauri 命令**：
  - `plugins_start`：为插件生成 Rust 侧常驻随机 Bearer Token，拉起已安装插件的可执行入口并监听本机端口。
  - `plugins_stop`：优雅终止运行中的插件进程（并在 `lib.rs` 的 `tauri::RunEvent::Exit` 钩子中兜底清理，防止孤儿进程）。
  - `plugins_runtime_status`：查询插件运行态、端口与健康状态。
  - `plugins_ipc_call`：由 Rust 侧注入 Bearer Token 转发 `/api/*` 请求至伴生进程，同时桥接 SSE 状态流与停录完成事件给前端（`RecorderDock.tsx`）。
  - `plugins_list_agent_tools`：聚合所有已安装插件在 `plugin.json` 声明或运行中 `/api/tools` 上报的 AI Agent 工具清单。

---

## 4. 插件动态暴露给 AI Agent & 社区开发脚手架

- 通过 `manifest.agentTools` 或伴生进程 `GET /api/tools`，插件可将任意媒体处理工具以 `plugin__<plugin_id>__<tool>` 自动注入全局 MCP `tools/list` 与 REST `/api/plugins/:id/tools/:tool`，支持**按需自动拉起**（详见 [14-community-plugin-sdk.md](14-community-plugin-sdk.md)）。
- 仓库内置 `templates/plugin-starter/`（Node.js / Python 3）及 `tools/pie-plugin-cli.mjs`（`pnpm plugin:init` / `plugin:verify` / `plugin:pack`）。

---

## 5. 录制包停录交接与 AI 自动初剪入口

录制完成后，伴生进程产出的 `bundle.json` + 媒体轨 + `events.jsonl` 仍保留在用户项目工作目录中（遵循零拷贝原则）：

- **REST 交接端点（`agent_bridge.rs`）**：
  - `POST /api/recordings/handoff`：接收伴生进程停录通知并将事件派发至工作台。
  - `POST /api/recordings/import`：直接从指定录制包目录导入并构建初剪草稿工程。
- **MCP 工具（第 26 项）**：
  - `recording_import_bundle`：允许外部 AI Agent 直接将录制包组装为可审片、可精剪的 Pie AICut 工程（详见 [AGENT_API_CONTRACT.md](AGENT_API_CONTRACT.md) 与 `apps/desktop/src/editor/recording-bundle.ts`）。
