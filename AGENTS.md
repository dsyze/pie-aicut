# Pie AICut — AI Agent Environment Guide

Pie AICut（原 MapPie Studio）是一个极简的本地 WebGPU 视频审片与渲染客户端。**不要要求人类复制粘贴审片备注或提示词**——直接通过本机端口接口读取备注、按自身模态检视画面/短片/音频、打补丁改片并回写状态。

## 1. 环境发现（端口在哪里）
- **运行状态发现文件**：`~/.pie-aicut/bridge.json`（Windows: `%USERPROFILE%\.pie-aicut\bridge.json`）
- **默认本地地址**：`http://127.0.0.1:17420`（Web 开发预览态为 `http://127.0.0.1:5176`）
- **双协议入口**：
  - MCP JSON-RPC 2.0：`POST <url>/mcp`（40 项核心工具 + 已安装伴生插件动态注册的 `plugin__*` 扩展工具）
  - REST API：`<url>/api/*`（含 `/api/plugins/tools` 动态插件工具发现）

## 2. 接口契约（操作前请先读）
- 运行时自描述端点（永远与当前运行版本严格一致）：`GET <url>/api/contract`（或 `GET <url>/llms.txt`）
- 仓库权威文档总索引：[docs/Authority.md](docs/Authority.md)
- 仓库源码文档：[docs/AGENT_API_CONTRACT.md](docs/AGENT_API_CONTRACT.md)、[docs/11-multimodal-agent-inspection.md](docs/11-multimodal-agent-inspection.md) 与 [docs/14-community-plugin-sdk.md](docs/14-community-plugin-sdk.md)

## 3. 工作目录归属与多模态处理流程
1. **先探环境再动手**：调用 `studio_health` / `GET /api/health` 查看当前工程、FFmpeg 编码器与内置本地 AI 状态（`environment.localAi`，含 **Qwen2.5-VL 视觉索引**、**whisper.cpp 语音转写**、**Kokoro 配音** 的就绪状态与推荐工具名）。
2. **素材与工程留在你的工作目录**：需要新建独立工程时用 `project_create(path, ...)`（默认 `openInStudio: false` 不打断当前工程），再用 `project_open_file(path)` 打开外部 `.mappie.json`，Pie AICut 绝不拷贝囤积项目媒体；剪辑实拍 MP4 前可先调 `media_probe(path)` 探测时长、宽高与音轨。
3. **长原始素材 / 口播去 NG 优先用内置本地 AI 插件**：
   - 若 `environment.localAi.vlm.ready` 为 `true`，**优先调用 `media_index_visual(path)`（`POST /api/media/visual-index`）或一站式 `media_analyze_talking_head(path)`（`POST /api/media/analyze-talking-head`）**，由本机内置 `Qwen2.5-VL (llama.cpp)` 完成 2×2 关键帧抽帧与结构化视觉打标（带磁盘缓存、极省 token），无需手动调 ffmpeg 抽帧硬看；
   - 语音转写调 `media_transcribe(path)`，旁白配音调 `tts_list_voices` + `media_synthesize_voice`。
4. **优先参考官方示例模板**：在编排视频结构、设计节奏或处理实拍/口播去 NG 流程时，如果你没有非常清晰的更好做法，优先调用 `assets_list(kind="template")` 或 `load_template` 参考官方预设示例模板（如实拍/口播去 NG 用 `template-talking-head`、数据解读用 `template-data-explainer`、课程录屏用 `template-course-tutorial`、快切/发布会卡点用 `template-fast-cut-launch` 等），再替换素材与文案。模板文案默认跟随 Studio 界面语言，需要指定时传 `locale: "zh" | "en"`（`template-history-documentary` 仅中文）。
5. **读取待改意见**：调用 `review_list_notes(status="open")` / `GET /api/review/notes?status=open`。
6. **按自身模态能力选择审片检视工具**：
   - 原生视频+音频模态：`render_preview_clip(startSec, endSec)` 审看轻量 H.264+AAC 短片；
   - 音频模态：`render_audio_clip(startSec, endSec)` 直接听混音 WAV；无音频模态调 `audio_qc_check` 获取响度/削波/哨音/静音结构化报告；
   - 图像模态：`render_frame_at(timeSec, noteId)`（自动叠红框）或 `render_strip(startSec, endSec, count)`（2–12 帧拼图）；
   - 无视觉 / 外挂工具：`layout_dump(timeSec)` 获取全量元素边界框与重叠 IoU，或传 `output="path"` 落盘到自动清理临时目录。
7. **原子改片、多工程并行、批量导出队列与成片交付**：
   - 调用 `project_apply_patch(ops, summary)` 施加最小修改（含 `assemble_talking_head_cut` / `upsert_video_clip` / `split_video_clip` / `delete_video_clip` 等原子操作，自动进入 `Ctrl+Z` 撤销栈）；需要**同时并行制作多条视频**时，可在 `project_apply_patch` / `render_frame_at` / `render_strip` / `render_preview_clip` / `layout_dump` / `project_export_video` 等工具中直接传入 `projectPath`，系统会按文件加锁并在独立后台渲染子窗口（`render-worker-inspect` / `render-worker-1..3`）中执行，**无需切换 Studio 当前工程，也不会互相阻塞**。
   - 复检确认无告警后再调用 `review_mark_resolved(noteId, reply)` 标绿等待人类验收；定稿后调用 `project_export_video` 将工程快照投入**批量导出队列**（独立 Render Worker 渲染，支持边导出边剪辑、连续入队多个工程以及通过 `tasks_config` 调节并发导出数 `1–3`），通过 `export_status` / `export_list_jobs` / `tasks_list` 监控进度与重试。
   - 长耗时媒体与本地 AI 预处理（`media_transcribe`、`media_index_visual`、`media_analyze_talking_head`、`media_ensure_proxy`、`media_synthesize_voice`）均支持传 `async: true` 进入后台任务队列立即返回 `jobId`，通过 `tasks_status(jobId)` 取回结果。
   - 片段变速用 `upsert_video_clip.clip.speedRamp` 编排速度关键帧，或先设置 `audio.beatGrid` 再用 `speed_ramp_beats` 生成。导出会自动重取错帧，取不对则任务 `failed`，原因看 `export_status.error`。
   - 自由排版的文字用 `upsert_text_clip`（任意已安装字体、位置、字距、描边、阴影、关键帧），用户可在编辑模式里直接改字和拖动；不要再把文字做成图片贴上去。
   - 需要 3D 主视觉、产品转台（`.glb/.gltf`）或立体数据雕塑时，用 `upsert_scene3d_clip` 挂载确定性 Three.js ESM 脚本（`script` 支持本地 `.mjs` 热重载或 `builtin://hero-showcase` / `builtin://product-turntable` / `builtin://data-sculpture`），配合摄影棚预设（`studio-softbox` / `golden-rim` / `cyber-dark` / `minimal-daylight`）与 `background: "transparent"` 叠层合成；改完脚本后直接调 `render_frame_at` / `render_strip` 看图迭代（详契约见 [docs/16-scene3d-and-blender-roadmap.md](docs/16-scene3d-and-blender-roadmap.md)）。
