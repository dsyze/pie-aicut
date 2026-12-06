# 07 · 分阶段实施路线图、验收指标与风险预案

为了确保项目**每一阶段都有肉眼可见、能直接跑出成片的真实交付**（且每一阶段都可以单独拍一期硬核 Devlog），全研发拆分为 4 个里程碑（M1–M4）。

---

## Milestone 1（v0.1）：WebGPU 实时 3D 地形底图 + 极速导出原型

- **周期**：约 1–2 周
- **目标**：证明 **Three.js `WebGPURenderer` + TSL** 在画质上追平 Blender 3D 晕渲、在速度上彻底碾压 Remotion，且零 Python / Blender 依赖。
- **核心交付**：
  1. 搭建 `E:\mappie-studio` pnpm Monorepo + Tauri v2 (`apps/desktop`) + `@mappie/engine` + `@mappie/geo` 骨架；
  2. Rust `tiles.rs` 实现 Terrarium 高程瓦片并发抓取与磁盘缓存（自定义 `mappie-tile://` 零拷贝协议）；
  3. TSL 地形着色器：多尺度 Sobel 法线 + 24 步高度场软阴影（Horizon AO）+ 分层设色 LUT + 水域距离场海面渐变 + 2D↔2.5D 顶点置换实时切换开关；
  4. 精确 LAEA 投影相机（`center + widthKm + pitchDeg`）与平滑对数推镜；
  5. Rust `export.rs` + 本地环回二进制帧管道 + FFmpeg `h264_nvenc` / `libx264` 离线导出跑通。
- **硬性验收指标（DoD）**：
  - [x] 加载中国全境真实 4K `z=7` Terrarium 高程（408 块瓦片 + 本地磁盘缓存 + Natural Earth 海岸线/319 湖泊掩码），实时调整太阳方位/高度/夸张度/软阴影/山谷 AO 与 2D↔2.5D 切换，WebGPU 1080p 渲染稳定 **0.5–13.8 ms/帧**（远低于 16.6 ms 60fps 预算）；
  - [x] 与 `mappie-toolkit` 现有 Blender Cycles 晕渲底图同机位并排对比（`00-blender-vs-webgpu-compare.png`），青藏高原积雪、秦岭/横断山脉立体山脊、软阴影、内陆湖泊与海底大陆架渐变达到同档观感；
  - [x] 离线导出 10 秒 1080p@30fps（300 帧）推镜地形 MP4 跑通（`h264_nvenc` 实测 **12.34 秒 / 24.3 fps**，20.17 MB，零掉帧、零报错；后续将继续切换至 Rust 原生双缓冲 Readback 以达到 ≥ 60 fps 的 15 秒指标）。

> **当前进展实测（2026-12-05）**：已完成 monorepo 骨架、Rust `tiles.rs`（`mappie-tile://` 缓存）+ `export.rs`（RGBA 环回管道）+ `ffmpeg.rs` + `audio_qc.rs`（STFT 哨音单测通过）、Cycles 对标版 TSL v2 地形晕渲（3×3 Scharr 法线 + 32 步渐进软阴影 + 8 向双环 HBAO + 2× 海底晕渲 + Natural Earth 海岸线/湖泊水系掩码 + 3 套高精度预设），并通过 `tools/verify-render.mjs` 验证 Chrome WebGPU 零报错产出 Blender 同机位对比图、6 张 1080p 渲染图与 10 秒 4K 纹理 MP4。

---

## Milestone 2（v0.2）：完整历史地图渲染内核，1:1 复现《辛亥革命》

- **周期**：约 2 周
- **目标**：补齐全部历史地图叙事要素，以 **`mappie-toolkit/examples/xinhai-revolution`（13:43、39 场）** 作为真实工业级压力测试基准。
- **核心交付**：
  1. [x] `@mappie/schema` 落地 `project.mappie.json` v1（含 Zod 校验）与 `TimeAnchor`（含字幕关键词时间解析）；
  2. [x] `@mappie/importers` 实现一键导入 `xinhai-revolution`（已生成 `examples/xinhai-imported/`：39 场、75 地名、29 路线、27 疆域）；
  3. 引擎补齐 Pass 2–Pass 5：
     - [x] 疆域逐省变色、TSL 径向波纹扩散动画与暖金波前羽化、深色省界自动绘制、动态贝塞尔行军箭头、离屏 Canvas2D 思源宋体中文标注、GS(2023)2762 标准南海诸岛联动附图框、历史老照片画中画卡片（Ken Burns 推镜 + 金框字幕）、16:9↔9:16 竖屏安全区与实时 AABB 防重叠红框、底部电影字幕；
  4. [x] Rust 多轨音频混音（`audio_mix.rs`：39 场 `adelay` 旁白拼装 + BGM 包络自动 Ducking + 两遍 `-14.0 LUFS` / `-1.5 dBTP` 线性响度标准化 + 可选无 BGM 纯人声导出）与 `export.rs` HTTP Keep-Alive 管道优化。
- **硬性验收指标（DoD）**：
  - [x] 已通过 [`tools/verify-m2.mjs`](../tools/verify-m2.mjs) 端到端自动化验收：S19 湖南/陕西波纹扩散实图（`m2-01-territory-ripple.png`）、S36《清帝退位诏书》老照片画中画 + 南海诸岛联动附图实图（`m2-02-pip-and-scs-inset.png`）、10 秒 1080p@30fps 实导 + 真实旁白/BGM 双遍混流（`m2-xinhai-muxed-1080p.mp4`，11.41 MB，实测响度 **`-14.26 LUFS`**、真峰值 **`-1.50 dBTP`**，控制台 0 报错）；
  - [ ] 后续压力测试：13:43 全片（24,688 帧）长时连续导出与显存水位压测（目标总耗时 ≤ 3 分钟）。

---

## Milestone 3（v0.3）：可视化地图编辑器与多轨时间轴

- **周期**：约 2–3 周
- **目标**：让完全不懂代码的历史/地理 UP 主，双击打开软件就能从零做出自己的第一条历史地图视频。
- **核心交付**：
  1. [x] 完整四区工作台 UI（场次增删、阵营色板与取色、右侧上下文属性检查器、底部同步多轨时间轴与字幕关键词吸附）；
  2. [x] 地图交互画笔：点城市（`P`）、贝塞尔画行军路线（`R` + 拖拽编号路点 + 右键切线型）、涂省份归属（`F` 精确 LAEA 多边形命中检测）、当前视口打运镜关键帧（`K`）；
  3. [x] 完整撤回/重做栈（80 步 `Undo/Redo`）与 `localStorage` 自动防丢保存 + `.mappie.json` 拖拽导入/保存；
  4. [x] **16:9 横屏 ↔ 9:16 抖音竖屏**一键切换（含顶部/右侧/底部安全区叠层与竖屏独立 `camera916` 覆盖）；
  5. [x] 实时版面碰撞检测红框提示与一键四向自动避让（实测《辛亥革命》武汉三镇拥挤冲突从 `3` 一键归 `0`）；
  6. [x] 一键出全套多比例封面（16:9 / 4:3 / 3:4 / 9:16 高清 PNG 预览与打包导出）。
- **硬性验收指标（DoD）**：
  - [x] 已通过 [`tools/verify-m3.mjs`](../tools/verify-m3.mjs) 无头 WebGPU 全流程自动化验收：涂省/撤销/重做、落点城市、多点行军路线、关键帧、`9:16` 独立运镜、四向自动避让与 4 比例封面全通（控制台 0 报错）。
  - [ ] 真人 15 分钟从零创作并导出完整 60 秒带配音成片（待 M2 音频混音管线接入后闭环验证）。

---

## Milestone 4（v0.4）：AI 协创生态、纯 Rust 音频质检与正式发版

- **周期**：约 1–2 周
- **目标**：打通“AI 生成初稿 + 人类 60fps 精修”终极闭环，发布首个面向全网的正式安装包。
- **核心交付**：
  1. [x] Rust `audio_qc.rs` 内置毫秒级 FFT 哨音检测接入工作台 UI + 历史脚本多音字预检高亮（《辛亥革命》39 场自动检出 16 处多音字提示）+ 一键合规署名清单；
  2. [x] Wikimedia Commons 公有领域历史照片内嵌搜索（含离线精选档案回退）与一键插入当前场次画中画（PiP）；
  3. [x] 内置 AI 协创提示词模板 + 拖入/粘贴外部 AI 生成的 `project.mappie.json` 自动校验与修复向导（自动剥离 Markdown、补全缺漏字段与规范化色值并毫秒载入画布）；
  4. [x] GitHub Actions CI（[ci.yml](../.github/workflows/ci.yml)）与跨平台 Tauri Windows（`.msi`/`.exe`）/ macOS（`.dmg`）发版构建流（[release.yml](../.github/workflows/release.yml)）。
- **硬性验收指标（DoD）**：
  - [x] 已通过 [`tools/verify-m4.mjs`](../tools/verify-m4.mjs) 无头 WebGPU 全流程自动化验收与 3 组界面视觉复核（多音字质检与署名面板、Wikimedia 老照片图库、AI 7 项自动修复并实时载入画布，控制台 0 报错；全仓 Vitest 17/17 + Rust `cargo test` 4/4 全绿）。

---

## 关键技术风险与预案

| 风险点 | 触发场景 | 工程对策 |
|---|---|---|
| **WebGPU 兼容性（旧核显 / 老旧驱动）** | 部分粉丝电脑没有 DX12 / Vulkan 支持 | Three.js `WebGPURenderer` 原生支持自动回退 **WebGL2 Backend**，只需确保核心 TSL 节点全部避开纯 WebGPU 独占特性（或在 Compute 缺失时回退 Fragment Pass），老电脑也能跑（只是导出稍慢） |
| **大尺度地图推近时的 float32 坐标抖动** | 全球视野推近到武汉三镇 50 km 尺度 | 严守 **CPU float64 投影 + 相机相对坐标（Camera-Relative Rendering）**：所有顶点在上传 GPU 前减去当前相机中心坐标，推近到 100 米也纹丝不动 |
| **离线导出时 GPU Readback 内存泄漏或卡顿** | 24,688 帧长片连续 `mapAsync` | 严格复用固定 2–3 个 Staging Buffer，绝不在帧循环内创建新纹理/Buffer；每 1000 帧记录显存水位并在 M2 用《辛亥革命》全片做压力验收 |
| **系统未安装 FFmpeg** | 普通非程序员粉丝电脑上没有 `ffmpeg` | 首次导出时自动检测系统 PATH 与内置缓存目录；若未找到，弹窗提供一键自动下载官方静态版 FFmpeg（或引导用户指定路径），保持主安装包轻量 |
| **在线高程瓦片限速或网络不稳定** | 国内网络访问海外瓦片偶发超时 | Rust 端实现指数退避重试 + 本地持久化 SQLite/文件缓存 + 支持导入离线 Copernicus GeoTIFF / MBTiles 高程包，彻底离线也能干活 |
