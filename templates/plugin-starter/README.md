# Pie AICut 社区插件开发脚手架（Plugin Starter Kit）

通过这个零依赖模板，你可以用 **Node.js** 或 **Python** 在几分钟内编写一个 Pie AICut 伴生插件，并把自定义工具自动暴露给接入 Pie AICut 的 AI Agent（MCP + REST）。

---

## 1. 快速创建一个新插件

在 Pie AICut 仓库根目录执行：

```powershell
# Node.js 插件模板（默认）
pnpm plugin:init ../my-video-plugin --id my-video-plugin --name "My Video Plugin"

# Python 3 插件模板
pnpm plugin:init ../my-py-plugin --lang python --id my-py-plugin --name "My Python Plugin"
```

---

## 2. 本地校验协议（`plugin:verify`）

启动你开发的插件目录并自动测试 `/api/health`、Bearer 鉴权、`GET /api/tools`、工具调用与优雅退出：

```powershell
pnpm plugin:verify ../my-video-plugin
```

---

## 3. 打包与接入 Pie AICut（`plugin:pack`）

将插件目录打成标准 `.zip` 压缩包，并自动计算 SHA-256 与生成社区源索引 JSON 片段：

```powershell
pnpm plugin:pack ../my-video-plugin --out ../my-video-plugin.zip
```

随后有两种安装方式：
1. **本地离线包导入**：打开 Pie AICut ->「插件」->「导入离线包」-> 浏览选择 `my-video-plugin.zip`。
2. **自定义社区源**：将生成的 JSON 片段放入你托管的 HTTPS `plugins.index.json`，在 Pie AICut「插件 -> 插件源」中添加即可。

---

## 4. 插件如何被 AI Agent 自动调用？

安装后，Pie AICut 会自动扫描 `plugin.json` 的 `agentTools` 字段，以及插件启动后 `GET /api/tools` 返回的实时工具清单，并挂载到全局接口：

- **MCP（`POST /mcp`）**：自动出现在 `tools/list`，命名为 `plugin__<norm_plugin_id>__<tool_name>`（例如 `plugin__hello_community_plugin__echo_script_stats`）。
- **REST**：`GET /api/plugins/tools` 与 `POST /api/plugins/<plugin_id>/tools/<tool_name>`。
- **按需自动拉起**：若插件尚未手动启动，AI Agent 调用该工具时宿主会自动拉起插件进程并注入 `--port` 与随机 `--token`。

完整协议规范请参阅仓库文档：[docs/14-community-plugin-sdk.md](../../docs/14-community-plugin-sdk.md)。
