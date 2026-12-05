# 08 · 开源许可、数据源署名与合规边界

选择 **路线 C（纯原生 Tauri v2 + Three.js WebGPU + 自研导出管线）** 的一大隐形战略优势，是**彻底扫清了桌面软件分发的许可雷区**。

---

## 1. 相比旧管线的许可红利

| 依赖 | 旧管线 (`mappie-toolkit`) | MapPie Studio (路线 C) |
|---|---|---|
| **Remotion** | 4 人及以上商业团队须另购 Remotion 商业许可；且不利于封装进免费大众桌面客户端 | **完全移除（零依赖）**，渲染与导出 100% 自主代码 |
| **Blender (GPL-3.0)** | 需用户本地安装 Blender 跑无头晕渲 | **完全移除（零依赖）**，由 MIT 协议的 Three.js + 自研 TSL 着色器替代 |
| **Fish Speech S2 Pro** | Fish Audio Research License 仅限非商业/科研 | **不内置、不捆绑**；软件仅负责导入用户合法获得的音频与字幕，并运行纯 MIT 自研 Rust FFT 质检 |

---

## 2. 本仓库与依赖组件许可边界

1. **MapPie Studio 源代码**：采用 **MIT License** 开源，个人与商业机构均可免费使用、修改与分发。
2. **核心开源运行时依赖**（全部商业友好）：
   - Tauri v2（MIT / Apache-2.0）
   - Three.js（MIT）
   - React / Vite / Tailwind CSS / Zustand（MIT）
   - Rust 生态（`serde` / `reqwest` / `rustfft` / `symphonia` 等，MIT / Apache-2.0 / MPL-2.0）
3. **FFmpeg 外部进程边界**：
   - 软件以独立子进程（命令行管道）方式调用系统已有或用户按需下载的 FFmpeg 可执行文件，不静态链接任何 GPL 代码，保持严格的进程隔离。

---

## 3. 地理数据源署名与自动生成致谢

软件导出成片时，会在输出目录自动生成一份 `CREDITS.txt`（并在导出完成页提供“一键复制视频简介署名”按钮），根据用户本次实际启用的数据源动态拼装：

- **AWS Mapzen Terrarium 瓦片**：汇总自 Copernicus / SRTM / GMTED / ETOPO1 等开放数据（遵循各自开放许可，提供标准署名文本）。
- **Copernicus DEM（若用户导入本地切片）**：自动附带 `© DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA`。
- **Natural Earth 10m**：Public Domain（公有领域）。
- **Wikimedia Commons 历史照片**：工程内 `media[].license` 与 `sourceUrl` 自动汇总至简介署名区。

---

## 4. 地图出版与审图合规提示

- MapPie Studio 本身是通用历史地理地图可视化与视频编辑工具，不预设任何政治立场。
- 软件内嵌合规提示：凡使用本工具制作并面向中国大陆公开发布涉及中国版图的地图视频，创作者须自行核对并严格遵守《中华人民共和国地图管理条例》及自然资源部标准地图规范（如完整展示藏南、阿克赛钦、台湾省、钓鱼岛及其附属岛屿与南海诸岛附图）。
