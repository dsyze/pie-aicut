# 14 · 社区插件开发指南与动态 Agent 工具协议 (`plugin-sdk`)

> 本文档定义 Pie AICut 外部伴生插件（Companion Plugin）的跨平台清单规范、HTTP+SSE 生命周期、**动态 AI Agent 工具自动注册（MCP + REST）** 以及官方开发脚手架 CLI (`tools/pie-plugin-cli.mjs`) 的完整工作流。

---

## 1. 核心架构：插件能力即 AI 工具

安装任意符合协议的伴生插件后，无需修改 Pie AICut 主程序源码：

1. **静态声明发现**：宿主读取 `~/.pie-aicut/plugins/<plugin-id>/plugin.json` 中的 `agentTools` 数组，立即把工具暴露到：
   - **MCP (`POST /mcp`)**：出现在 `tools/list`，命名自动隔离为 `plugin__<norm_plugin_id>__<tool_name>`（`plugin_id` 中的 `-` 转为 `_` 并小写）。
   - **REST**：`GET /api/plugins/tools` 与 `POST /api/plugins/<plugin_id>/tools/<tool_name>`。
2. **启动实时发现与合并**：通过 `plugins_start`（或 AI Agent 首次调用按需拉起）启动后，宿主携带随机 Bearer Token 请求插件的 `GET /api/tools`，将其返回的实时清单与 `plugin.json` 合并（实时声明优先）。
3. **按需自动拉起（Auto-Start on Invoke）**：若插件尚未启动，外部 AI Agent 调用 `plugin__...` 或 `/api/plugins/<id>/tools/<tool>` 时，Pie AICut Rust 内核会自动分配本机回环端口与随机 Bearer Token 拉起插件、等待 `/api/health` 就绪，再透传参数执行工具调用。

---

## 2. `plugin.json` 清单规范 (`schemaVersion: 1`)

```json
{
  "schemaVersion": 1,
  "id": "my-audio-plugin",
  "name": "My Audio Plugin",
  "nameZh": "我的音频插件",
  "description": "一句话说明插件核心能力",
  "version": "0.1.0",
  "kind": "integration",
  "trustLevel": "community",
  "author": "Your Name",
  "license": "MIT",
  "minPieAicutVersion": "0.1.0",
  "capabilities": ["agent-mcp-tools"],
  "protocol": {
    "transport": "http-json+sse",
    "apiVersion": "1.0",
    "defaultPort": 17520
  },
  "platforms": {
    "any": {
      "entrypoint": "server.mjs",
      "runtime": "node",
      "archiveFormat": "zip"
    }
  },
  "agentTools": [
    {
      "name": "analyze_rhythm",
      "description": "Detect BPM and cut points from an audio file.",
      "inputSchema": {
        "type": "object",
        "properties": {
          "path": { "type": "string" }
        },
        "required": ["path"]
      },
      "timeoutSecs": 60
    }
  ]
}
```

### 字段说明
- **`platforms.<key>.runtime`**：可选。二进制可执行程序无需填写；脚本插件支持 `"node"`（`.mjs`/`.js`/`.cjs` 自动识别）或 `"python"`（`.py` 自动识别，宿主按 `python3` / `python` / `py -3` 顺序定位）。
- **`platforms.any` / `platforms.noarch`**：跨平台脚本或纯协议插件可写 `"any"`，Windows / macOS / Linux 均可直接安装与拉起。
- **`agentTools[]`**：
  - `name`（必填）：`^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$`
  - `description`（推荐）：给 AI Agent 阅读的功能与参数说明
  - `inputSchema`（可选）：标准 JSON Schema Object
  - `endpoint`（可选）：自定义 `/api/...` 路径（禁止 `..` 与空白）；**省略时默认路由至 `POST /api/tools/call`**（请求体 `{ "name": "<tool>", "arguments": { ... } }`）
  - `method`（可选）：`"POST"`（默认）或 `"GET"`（仅当显式指定 `endpoint` 时有效）
  - `timeoutSecs`（可选）：5–300 秒，默认 60 秒

---

## 3. 插件服务端 HTTP + CLI 契约

宿主启动插件进程时会注入以下 CLI 参数：

```text
<entrypoint> --host 127.0.0.1 --port <port> --token <hex> --parent-pid <pid> --bridge-file <path> --runtime-root <dir>
```

插件必须实现以下行为：
1. **Parent-PID Watchdog**：若检测到 `--parent-pid` 进程已不存在，自主退出进程防止残留。
2. **Bearer 鉴权**：除 `GET /api/health` 外，所有 `/api/*` 请求必须校验请求头 `Authorization: Bearer <token>`，不匹配返回 HTTP `401`。
3. **必需 / 标准端点**：
   - `GET /api/health` → `200 JSON`: `{ "ok": true, "pluginId": "...", "version": "...", "state": "idle" }`
   - `GET /api/tools` → `200 JSON`: `{ "ok": true, "tools": [...] }`（实时向宿主汇报工具定义）
   - `POST /api/tools/call` → 接收 `{ "name": "<tool>", "arguments": { ... } }`，返回 JSON 结果：
     - 普通工具：任意 JSON 对象，MCP 自动封装为 `text` 内容块；
     - 图像输出插件：返回 `{ "imageBase64": "...", "mimeType": "image/png", ... }` 时，MCP 自动拆成 `image` + `text` 多模态内容块；
     - 自定义 MCP 内容：返回 `{ "content": [...] }` 时直接透传 MCP `result.content`。
   - `POST /api/shutdown` → `200 JSON` 并优雅退出进程。
   - `GET /api/events/stream`（可选 SSE）→ 推送 `event: status` 供 UI 诊断展示。

---

## 4. 脚手架 CLI (`tools/pie-plugin-cli.mjs`)

仓库内置零依赖开发模板 `templates/plugin-starter/`（含 **Node.js** 与 **Python 3** 双语模板）与 CLI 脚本：

| 命令 | 说明 |
|---|---|
| `pnpm plugin:init <dir> [--lang node\|python] [--id <id>] [--name <name>]` | 基于官方零依赖模板初始化可运行插件目录 |
| `pnpm plugin:verify <dir>` | 校验 `plugin.json`、拉起进程、依次测试 `/api/health`、`401` 鉴权、`/api/tools`、首个工具冒烟调用与 `/api/shutdown` |
| `pnpm plugin:pack <dir> [--out <zip>] [--download-url <url>]` | 按 Pie AICut 标准安全布局打包 `.zip`，计算 SHA-256 并输出可直接粘贴到 `plugins.index.json` 的清单片段 |

测试打包结果时，可直接在 Pie AICut **插件中心 -> 导入离线包 -> 浏览选择 `.zip`**，随后让接入的 AI Agent 查看 `/mcp` `tools/list` 或 `GET /api/plugins/tools` 验证自动发现与调用。
