# Pie AICut

> 面向 AI Agent 时代的开源原生 WebGPU 视频审片与渲染桌面客户端（by MapPie · Tauri v2 + Three.js WebGPU + TSL）。
>
> An open-source, Agent-native WebGPU desktop client for AI-driven video editing and minimalist human review (maps, motion graphics, video layers, and hardware-accelerated export).

**当前阶段**：🎉 **Milestone 1–7（v0.1 → v1.0）全里程碑架构圆满达标！已实现从「4K 原生 WebGPU 历史地图编辑器」向「Agent-Native 极简审片通用多图层剪辑核心（`@mappie/schema v2` + `MotionGraphicsLayer` + `VideoLayer` + 内置 MCP 视觉闭环）」的完整演进**。

- **已完成核心能力**：
  - **通用多图层内核 & AI 科普混合合成（M7 / v1.0）**：在 [v2.ts](packages/schema/src/v2.ts) 实现 Schema v2 多轨规范、`evaluateTimelineV2` 语义 DAG 求值器（支持 `afterClip` 与 `captionKeyword` 依赖链路及环形校验）与 `upcastV1ToV2` 无损兼容升维器；新增 [motion-graphics-layer.ts](packages/engine/src/motion-graphics-layer.ts)（`title-hero` / `formula-callout` / `flow-steps` / `metric-bars` / `code-card` 五大科普动效模板）与 [video-layer.ts](packages/engine/src/video-layer.ts)（实拍/UE 视频叠画与回退预览）；Rust 端新增 [audio_qc.rs](apps/desktop/src-tauri/src/audio_qc.rs) `detect_audio_silences` 静音气口粗剪检测与 [media_proxy.rs](apps/desktop/src-tauri/src/media_proxy.rs) 720p 短 GOP 代理缓存；工作台内置 `AI 科普` 一键混编示例与 MCP `project_export_v2`（9 大 MCP 工具齐备）。
  - **本地端口直连网桥 & 内置 MCP Server（M6）**：软件启动即在本机环回端口 `127.0.0.1:17420` 启动 [agent_bridge.rs](apps/desktop/src-tauri/src/agent_bridge.rs)（并自动写入 `~/.pie-aicut/bridge.json` 与 `~/.pie-aicut/API_CONTRACT.md`），同时提供标准 JSON-RPC 2.0 `POST /mcp`（9 大 MCP 工具）与简洁 REST `/api/*`（`GET /api/contract`、`GET /api/review/notes`、`GET /api/frame?t=...&noteId=...&format=png`、`GET /api/strip`、`POST /api/project/patch`、`POST /api/review/notes/{id}/resolve`、`GET /api/qc`、`GET /api/project/v2`）；支持多模态实时 WebGPU 渲染帧 + 红框叠画、2×2 分镜条带、实时 `Ctrl+Z` 撤销栈原子改片、顶栏实时 `Bridge` 弹窗与 AI 通信日志。
  - **极简导演审片台（M5，默认视图）**：85% 大画布 + 只用于流畅定位/倍速/逐帧与三色插旗的预览时间轴（`M` 一键写备注、`←/→` 逐帧、悬停报时）、`B` 键画布虚线框选（保存归一化 `regionBox` 与像素坐标）、右侧导演审片备注流（🟡待改 / 🟢AI已改待验 / ⚪通过）、一键复制带字幕/框选坐标的 AI 审阅包，以及 Tauri `project_io` 文件热重载监听；顶部可随时一键切换至「精修模式」。
  - **渲染底座（M1）**：4K `z=7`（408 瓦片）Terrarium 高程本地缓存、Natural Earth 岸线/319 湖泊掩码、Cycles 对标版 TSL v2 着色器（`0.5–17.1 ms/帧`）、2D↔2.5D 实时浮雕切换、Rust + FFmpeg `h264_nvenc` / `libx264` 导出。
  - **历史叙事引擎与音频母带（M2）**：一键导入《辛亥革命》39 场工程（27 省边界 + 7 张公有领域历史老照片）、TSL 径向波纹疆域扩散与暖金波前高光、GS(2023)2762 标准南海诸岛联动附图框（实时同步大陆/台湾阵营色）、老照片画中画卡片（Ken Burns 推镜 + 金框字幕）、Rust `audio_mix.rs` 多轨旁白拼接 + BGM 自动包络避让 + 双遍 `-14.0 LUFS` / `<= -1.5 dBTP` 响度混流，以及 `export.rs` HTTP Keep-Alive 帧管道。
  - **可视化编辑器（M3）**：四区工作台、悬浮交互画笔（选择/拖点 `V` · 平移 `H` · 点城市 `P` · 画路线 `R` · 涂省份 `F` · 镜头关键帧 `K`）、80 步撤回/重做与防丢自动保存、四向一键自动避让（`collisionCount -> 0`）、16:9↔9:16 竖屏安全区与独立 `camera916` 运镜覆盖、多轨时间轴字幕关键词一键吸附，以及多比例封面套装（16:9 / 4:3 / 3:4 / 9:16 PNG）一键导出。
  - **AI 协创生态、音频/多音字质检与 CI 发版（M4）**：内置 AI 协创提示词模板与外部 JSON 自动校验修复向导（自动剥离 Markdown、补全字段与色值、毫秒级载入画布）、历史旁白多音字预检高亮 + Rust STFT 哨音质检界面 + 一键合规署名清单、Wikimedia Commons 公有领域老照片图库与一键画中画插入，以及 GitHub Actions 跨平台 CI（`.github/workflows/ci.yml`）与 Windows/macOS 安装包发版流（`.github/workflows/release.yml`）。

---

## 为什么做 Pie AICut？

在开源了基于 Python + Blender + Remotion 的命令行工具包 [mappie-toolkit](https://github.com/dsyze/mappie-toolkit) 后，我们希望进一步解决两个根本痛点：
1. **彻底降低创作者门槛**：不再要求安装 Python / GDAL / Blender / Node.js，打开轻量桌面客户端即可用鼠标交互看地形、切精度、换风格、实时调光、预览时间轴与防重叠告警。
2. **数量级的渲染速度与 Cycles 级实时光影**：用 **Three.js `WebGPURenderer` + TSL v2** 在 GPU 上实时计算 **3×3 Scharr 法线、32 步渐进软阴影半影、8 方向 × 2 环 Horizon AO、7 档 HYPSO / 5 档 BATHY 分层设色、2× 海底地形晕渲与电影胶片调色**（实测 4K 高程下 1080p 单帧耗时仅 **0.5–13.8 ms**，并支持 2D↔2.5D 立体浮雕实时切换），配合 Rust + FFmpeg `h264_nvenc` / `libx264` 硬件编码高速导出。

同时，Pie AICut 采用完全开放、AI 友好的 **`project.mappie.json`** 工程格式——既支持 AI Agent 直接生成与精修工程，也可一键导入 `mappie-toolkit` 现有项目（已内置导入后的 39 场[《辛亥革命》基准工程](examples/xinhai-imported/project.mappie.json)）。

---

## 实测基准（RTX / Chrome WebGPU + FFmpeg `h264_nvenc`）

通过 [tools/verify-render.mjs](tools/verify-render.mjs) 在真实 Headless Chrome WebGPU 环境下执行无头视觉验收、Blender Cycles 同机位对比与 1080p 视频导出压测：
- **底图分辨率与瓦片规模**：`4096 × 2560`（`z=7`，408 块实时 AWS Terrarium 瓦片经本地 Vite 磁盘缓存代理 `/tile-cache/terrarium/` 毫秒加载）+ Natural Earth 东亚岸线与 319 座内陆湖泊水系掩码。
- **单帧渲染延迟**：`0.5 – 13.8 ms/帧`（1920×1080，含 32 步 TSL 软阴影、8 向 HBAO、海底晕渲及 27 省透明矢量着色，控制台 0 报错）。
- **10 秒（300 帧）1920×1080@30fps MP4 导出**：通过并行 HTTP 管道直推 FFmpeg `h264_nvenc`，耗时 **12.34 秒（24.3 fps，高细节底图实测 20.17 MB）**——首版网页读回架构即达接近实时导出速度，相比 Remotion 提升数十倍（后续将迁移至 Rust 原生双缓冲 Readback，目标进一步冲刺 ≥ 60 fps）。

---

## 工作区结构

| 包 / 目录 | 职责 |
|---|---|
| `packages/schema` | `@mappie/schema`：Zod v1 `project.mappie.json` 规范、时间轴与字幕关键词锚点解析、默认演示工程 |
| `packages/geo` | `@mappie/geo`：球面 LAEA 正反算、Terrarium 高程编解码、Catmull-Rom 路线插值、对数推镜与 AABB 碰撞检测 |
| `packages/engine` | `@mappie/engine`：Three.js `WebGPURenderer` + TSL 地形着色器、2D 疆域变色与省界层、Hi-DPI 标绘叠加层 |
| `packages/importers` | `@mappie/importers`：从 `mappie-toolkit` 工程一键转换为 `project.mappie.json` + 精简版 GeoJSON |
| `apps/desktop` | `@mappie/desktop`：React 19 + Tailwind v4 四区工作台 UI + Tauri v2 Rust 后端（高程缓存、FFmpeg 管道、STFT 哨音质检） |
| `examples/xinhai-imported` | 直接可加载的 39 场《辛亥革命》导入工程基准（75 个可视地点、29 条路线、27 个疆域多边形） |

---

## 快速开始

需要 **Node.js ≥ 20**、**pnpm ≥ 9**、**Rust Toolchain**（运行 Tauri 桌面壳时），以及本地 **`ffmpeg` / `ffprobe`**。

```powershell
# 1. 安装依赖
pnpm install

# 2. 运行类型检查与全仓单元测试（TS + Rust）
pnpm typecheck
pnpm test
pnpm desktop:test

# 3. 从本地 mappie-toolkit 同步重导《辛亥革命》基准工程（可选，仓库已自带）
pnpm import:xinhai

# 4. 启动 Web 工作台开发预览（http://localhost:5176）
pnpm --filter @mappie/desktop dev

# 5. 启动完整 Tauri v2 原生桌面端
pnpm desktop:dev

# 6. 运行自动化 WebGPU 渲染基准与 M2–M7 全流程验收
pnpm --filter @mappie/desktop build
pnpm benchmark:export
pnpm verify:m2
pnpm verify:m3
pnpm verify:m4
pnpm verify:m5
pnpm verify:m6
pnpm verify:m7
```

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
| [08 · 开源许可与合规边界](docs/08-licensing-and-compliance.md) | GPLv3+ 许可与生态兼容性、自动署名生成与审图合规提示 |
| [09 · 极简导演审片台与 Agent 协作架构](docs/09-agent-native-nle-architecture.md) | v0.5 → v1.0 极简预览时间轴 + 批注驱动 AI 改片、8 原语 MCP 视觉闭环与通用多图层内核 |

---

## 许可协议

源代码采用 [GNU GPL v3.0 or later (GPLv3+)](LICENSE) 开源，与 Blender 保持一致。
