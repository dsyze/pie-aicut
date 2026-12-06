# MapPie Studio 设计文档总索引

本目录存放 **MapPie Studio**（纯原生 WebGPU 历史地图视频编辑器）在正式写代码前的深度架构与产品设计文档。

## 阅读顺序

1. **[01-product-vision.md](01-product-vision.md)** — 产品定位、目标用户、解决的核心痛点，以及与 `mappie-toolkit`、`3D History Atlas` 的生态边界。
2. **[02-architecture.md](02-architecture.md)** — 总体系统架构、pnpm Monorepo 分包、Tauri v2 Rust 内核职责、前后端 IPC 契约与关键性能预算。
3. **[03-webgpu-rendering-engine.md](03-webgpu-rendering-engine.md)** — **核心引擎设计**：Three.js `WebGPURenderer` + TSL 实时 DEM 3D 晕渲、Horizon AO 软阴影、分层设色、2D↔2.5D 立体浮雕切换、疆域平滑变色、贝塞尔行军箭头、地名避让与附图框。
4. **[04-project-schema.md](04-project-schema.md)** — 开放工程规范 `project.mappie.json`（v1）：人类可视化编辑与 AI Agent 文本生成共享的唯一工程契约，含《辛亥革命》导入器映射。
5. **[05-video-export-and-audio.md](05-video-export-and-audio.md)** — 离线确定性高速导出管线（`renderFrame(t)` → Rust 管道 → FFmpeg NVENC/VideoToolbox）、多轨音频混音（自动 Ducking + `-14 LUFS`）与 Rust 毫秒级哨音检测。
6. **[06-workbench-ui-ux.md](06-workbench-ui-ux.md)** — 桌面工作台布局、交互式地图画笔、多轨时间轴、16:9 ↔ 9:16 竖屏一键切换与实时防重叠检查。
7. **[07-roadmap-and-milestones.md](07-roadmap-and-milestones.md)** — M1–M4 阶段里程碑、硬性验收指标、风险清单与降级预案。
8. **[08-licensing-and-compliance.md](08-licensing-and-compliance.md)** — 开源协议、数据源许可署名、地图审图合规与独立桌面端分发边界。
9. **[09-agent-native-nle-architecture.md](09-agent-native-nle-architecture.md)** — **演进蓝图（v0.5 → v1.0）**：极简导演审片台（定位时间轴 + 画布框选备注 + AI 读备注自动改片与热重载）、8 原语 MCP 视觉闭环与多图层底层扩展。

## 设计原则（开工前冻结的 5 条红线）

1. **零重型脚本栈依赖**：终端用户无需安装 Python、GDAL、Blender、Node.js 或 Remotion；核心渲染、地理瓦片拉取、音视频编码封装在轻量桌面客户端内（约 25 MB 安装包 + 可选外部/按需 FFmpeg）。
2. **真地理、不编造**：所有底图高程与自然水系均源自真实开放地理数据，历史图层与标注严格绑定唯一投影坐标系。
3. **60fps 所见即所得 + 确定性离线导出**：视口预览与最终导出共用同一套纯函数式时间求值器 `evaluateSceneAt(project, tSec)`，保证导出画面与预览帧 100% 一致，绝不因机器掉帧产生音画漂移。
4. **AI 与人类共编同一份 JSON**：所有工程内容序列化为可读、带 JSON Schema 校验的 `project.mappie.json`——AI Agent 可直接生成初稿，人类在桌面端 60fps 精修，GPU 两分钟出片。
5. **以真实长片为基准验收**：不拿玩具 Demo 验收，以 13:43、39 场的《辛亥革命》完整工程作为 M2 核心验收基准（Golden Benchmark）。
