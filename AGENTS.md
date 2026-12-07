# Pie AICut — AI Agent Environment Guide

Pie AICut（原 MapPie Studio）是一个极简的本地 WebGPU 视频审片与渲染客户端。**不要要求人类复制粘贴审片备注或提示词**——直接通过本机端口接口读取备注、拉取实时画面、打补丁改片并回写状态。

## 1. 环境发现（端口在哪里）
- **运行状态发现文件**：`~/.pie-aicut/bridge.json`（Windows: `%USERPROFILE%\.pie-aicut\bridge.json`）
- **默认本地地址**：`http://127.0.0.1:17420`（Web 开发预览态为 `http://127.0.0.1:5176`）
- **双协议入口**：
  - MCP JSON-RPC 2.0：`POST <url>/mcp`
  - REST API：`<url>/api/*`

## 2. 固定接口契约文档（操作前请先读）
- 仓库固定路径：`docs/AGENT_API_CONTRACT.md`
- 本机跨项目固定路径（桌面端启动时自动同步）：`~/.pie-aicut/API_CONTRACT.md`
- 端口自描述端点：`GET <url>/api/contract`（或 `GET <url>/llms.txt`）

## 3. 标准处理流程
1. 读取 `review_list_notes(status="open")` / `GET /api/review/notes?status=open` 获取全部待改意见。
2. 对涉及画面的备注，调用 `render_frame_at(timeSec, noteId)`（自动叠画人类圈选的红框）并结合 `project_get_context` 查看场次配置。
3. 通过 `project_apply_patch(ops, summary)` 施加最小原子修改（自动校验并进入 `Ctrl+Z` 撤销栈，画布实时刷新）。
4. 重新渲染或调用 `qc_check` 核实无碰撞，再调用 `review_mark_resolved(noteId, reply)` 把备注标绿等待人类验收。
