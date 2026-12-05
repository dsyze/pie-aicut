# MapPie Studio

> 纯原生 WebGPU 驱动的开源历史地图视频桌面编辑器（Tauri v2 + Three.js WebGPU + TSL）。
>
> A native, open-source WebGPU desktop editor for creating documentary-grade historical map animations with real elevation data, 60fps real-time 3D hillshade lighting, and hardware-accelerated video export.

**当前阶段**：📐 架构与产品深度设计定案阶段（`docs/` 已完成，即将启动 Milestone 1 技术原型）。

---

## 为什么做 MapPie Studio？

在开源了基于 Python + Blender + Remotion 的命令行工具包 [mappie-toolkit](https://github.com/dsyze/mappie-toolkit) 后，我们希望进一步解决两个根本痛点：
1. **彻底降低创作者门槛**：不再要求安装 Python / GDAL / Blender / Node.js，打开轻量桌面客户端即可用鼠标点城市、拉行军箭头、涂省份、打运镜关键帧。
2. **数量级的渲染速度与光影自由度**：用 **Three.js `WebGPURenderer` + TSL** 在 GPU 上实时计算多方向 3D 地形晕渲、软阴影与分层设色（60fps 实时调光，一键切换 2D 平面 ↔ 2.5D 立体浮雕），配合 Rust + FFmpeg 硬件编码将 13 分钟 1080p 成片导出从 **数小时压至 2–3 分钟**。

同时，MapPie Studio 采用完全开放、AI 友好的 **`project.mappie.json`** 工程格式——既支持创作者可视化精修，也支持 AI Agent 直接生成初稿工程，并可一键导入 `mappie-toolkit` 现有项目（以 13 分钟《辛亥革命》为官方验证基准）。

---

## 深度设计文档（[`docs/`](docs/README.md)）

| 文档 | 核心内容 |
|---|---|
| [01 · 产品定位与生态边界](docs/01-product-vision.md) | 痛点拆解、目标用户、与 `mappie-toolkit` 及 `3D History Atlas` 的清晰分工 |
| [02 · 总体系统架构](docs/02-architecture.md) | pnpm Monorepo 分包、Tauri v2 Rust ↔ Frontend IPC 契约、性能预算 |
| [03 · WebGPU + TSL 渲染引擎](docs/03-webgpu-rendering-engine.md) | 6 通道确定性管线、TSL 实时 3D 晕渲与 Horizon AO、2D↔2.5D 浮雕、动态箭头与文字避让 |
| [04 · 开放工程规范 (`project.mappie.json`)](docs/04-project-schema.md) | 人类与 AI 共编的统一 JSON Schema、字幕关键词时间锚点、《辛亥革命》导入映射 |
| [05 · 高速导出与音频质检](docs/05-video-export-and-audio.md) | 双缓冲 GPU Readback → Rust 管道 → FFmpeg NVENC/VideoToolbox、自动 Ducking 与 Rust FFT 哨音检测 |
| [06 · 工作台 UI / UX 设计](docs/06-workbench-ui-ux.md) | 四区界面布局、地图画笔、多轨时间轴、16:9↔9:16 竖屏安全区与实时防重叠 |
| [07 · 路线图与里程碑 (M1–M4)](docs/07-roadmap-and-milestones.md) | 四阶段开发计划、量化验收标准（DoD）与核心技术风险预案 |
| [08 · 开源许可与合规边界](docs/08-licensing-and-compliance.md) | MIT 许可优势（零 Remotion/Blender 依赖）、自动署名生成与审图合规提示 |

---

## 许可协议

源代码采用 [MIT License](LICENSE) 开源。
