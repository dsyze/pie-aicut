# 02 · 总体系统架构与技术栈

## 1. 核心技术栈（沿用已在本机实测验证的成熟组合）

本项目的底层技术栈直接复用 `SceneWall` 在 Windows RTX 4070 与 macOS 上已验证稳定的版本基线：

| 层级 | 技术选型 | 基线版本 | 职责说明 |
|---|---|---|---|
| **桌面宿主** | **Tauri v2 (Rust)** | `tauri 2.x` (`@tauri-apps/cli ^2.12`) | 原生窗口、本地文件系统、磁盘瓦片缓存、FFmpeg 管道编码、Rust FFT 音频分析 |
| **包管理与工程** | **pnpm Monorepo** | `pnpm 9.15+` | 引擎内核、项目 Schema、导入器、桌面壳解耦，支持纯浏览器模式开发与单元测试 |
| **前端工作台** | **React 19 + TypeScript + Vite 8 + Tailwind CSS v4** | `react ^19.3`, `vite ^8.3`, `tailwindcss ^4.3` | 编辑器 UI、状态管理（Zustand + Immer 撤回栈）、时间轴与属性检查器 |
| **GPU 渲染内核** | **Three.js `WebGPURenderer` + TSL** | `three ^0.187.0` | 实时 DEM 3D 晕渲、Horizon AO、分层设色、2D↔2.5D 地形置换、疆域变色、动态箭头、画中画与粒子效果 |
| **地理与几何计算** | **TS/Rust 双层**：`proj4` / `earcut` + Rust `geo` / `image` / `reqwest` | — | 精确等积方位/墨卡托投影、多边形三角剖分、并发高程瓦片抓取与拼接 |
| **音视频导出** | **离线帧步进 → Rust Stdin Pipe → FFmpeg** | `h264_nvenc` / `h264_videotoolbox` / `libx264` | 零掉帧确定性导出、多轨音频混音（旁白 + BGM Ducking + `-14 LUFS`） |

## 2. 推荐 Monorepo 目录规划

```text
E:\mappie-studio\
├── docs/                          # 本架构设计文档集（开工前定案）
├── packages/
│   ├── schema/                    # @mappie/schema: project.mappie.json 类型定义、Zod 校验、迁移器
│   ├── geo/                       # @mappie/geo: 投影数学 (LAEA/Mercator)、GeoJSON 裁剪、贝塞尔采样、标签碰撞检测
│   ├── engine/                    # @mappie/engine: 纯渲染内核 (Three.js WebGPURenderer + TSL 材质 + 确定性时间求值器)
│   ├── importers/                 # @mappie/importers: 从 mappie-toolkit (如 071 辛亥革命) 一键转换 project.mappie.json
│   └── audio-qc/                  # @mappie/audio-qc: 字幕关键词时间解析、多音字表匹配（TS 接口层）
├── apps/
│   └── desktop/                   # @mappie/desktop: Tauri v2 + React 19 桌面编辑器
│       ├── src/                   # React 工作台 UI（视口、地图画笔、检查器、多轨时间轴、导出弹窗）
│       └── src-tauri/             # Rust 原生后端
│           └── src/
│               ├── tiles.rs       # Terrarium / Copernicus 高程瓦片并发下载与磁盘缓存
│               ├── project_io.rs  # .mappie 项目目录读写、素材拷贝、自动保存
│               ├── export.rs      # 接收离线 RGBA 帧管道写入 FFmpeg + 音频混音与响度标准化
│               ├── audio_qc.rs    # 纯 Rust FFT 哨音检测 (1.2–2.2 kHz) 与波形峰值提取
│               └── ffmpeg.rs      # 自动探测本机 FFmpeg / GPU 硬件编码器能力
├── package.json
├── pnpm-workspace.yaml
└── LICENSE
```

> **核心解耦红线**：`@mappie/engine` 不允许直接 `import` 任何 `@tauri-apps/*` 或 React UI 组件！引擎对外只暴露干净的 `MapPieEngine` 类和 `PlatformBridge` 接口（读瓦片/读文件），这样：
> 1. 日常研发可以直接 `pnpm dev:web` 在 Chrome 里毫秒级热更新调试 WebGPU 着色器；
> 2. 自动化回归测试可在 Headless Chromium 中跑静帧像素比对（Visual Regression Test）。

## 3. 前后端进程与 IPC 数据流设计

### 3.1 常规编辑态（低延迟 JSON IPC）
- `project_open` / `project_save`：读写 `project.mappie.json` 及旁边的 `assets/`、`geo/` 文件。
- `tile_fetch_elevation(z, x, y)`：Rust 查本地缓存目录（`%LOCALAPPDATA%/MapPieStudio/tile-cache/`），未命中则并发拉取 AWS Terrarium PNG 瓦片（公开无 Key）或用户配置的 Copernicus COG 切片，返回自定义协议 URL `mappie-tile://elev/{z}/{x}/{y}.png`（**零 Base64 序列化开销**，前端直接 `createImageBitmap` 上传 GPU 纹理！）。
- `audio_analyze(path)`：Rust 使用 `symphonia` 解码音频，一步返回：
  1. 时间轴绘制用的降采样波形峰值数组（~100 points/sec）；
  2. 音频精确时长与采样率；
  3. 哨音/纯音伪影命中时间区间（纯 Rust FFT，12 分钟音频扫描 < 0.3 秒）。

### 3.2 高速离线导出态（零拷贝/二进制流通道）
Tauri 标准 JSON IPC 传输 1080p RGBA 帧（每帧 `1920×1080×4 = 8.29 MB`）会因 JSON 序列化卡死！因此导出必须走 **Tauri v2 Raw Binary IPC (`ipc::Request` / `ArrayBuffer`) 或本地环回二进制流 Socket (`127.0.0.1` 临时随机端口 + 一次性鉴权 Token)**：
- **推荐方案**：导出开始时，Rust 侧 `export.rs` 拉起本地临时 TCP/WebSocket 二进制接收端（仅绑定 `127.0.0.1` 随机端口 + 一次性随机 Token），同时启动 `ffmpeg` 子进程监听 `stdin`；
- 前端渲染引擎按 `frame = 0 .. totalFrames - 1` 步进渲染 → `GPUBuffer.mapAsync` 读回 RGBA（配合双缓冲 Ring Buffer，GPU 渲染第 `N+1` 帧与网络发送第 `N` 帧流水线并行）→ 直接二进制发给 Rust → Rust 零拷贝写入 `ffmpeg stdin`。
- **吞吐测算**：1080p RGBA 8.29 MB/帧，本地环回吞吐可达 1.5–3 GB/s（约 **180–360 fps**），绝不会成为瓶颈！

## 4. 关键性能预算（以 RTX 4070 / Apple M 系列为基准）

| 指标 | 目标预算 | 说明 |
|---|---|---|
| **视口编辑帧率** | **60 fps（< 16.6 ms/帧）** | 1080p 视口下，含实时 3D 晕渲 + 85 个分区 + 30 条箭头 + 150 个标签 |
| **实时调光响应** | **< 16 ms（单帧生效）** | 拖动太阳方位角、高度角、海拔夸张度、配色方案无重建、无卡顿 |
| **冷启动到首屏可交互** | **< 2.0 s** | Tauri WebView2 启动 + WebGPU 初始化 |
| **13 分钟 1080p 成片导出** | **≤ 3 分钟（≥ 130 fps 综合吞吐，最低目标 ≥ 40 fps 即 ≤ 10 分钟）** | 相比旧 Remotion 4–8 小时，提速 **25x–100x** |
| **显存峰值占用** | **≤ 2.5 GB VRAM** | 使用分级高程金字塔与 4K/8K 视口自适应动态纹理，杜绝 16K 单张巨图爆显存 |
| **安装包体积** | **≤ 30 MB** | 不捆绑 Python/Blender/Whisper；FFmpeg 支持检测系统已装路径或首次引导一键下载 |
