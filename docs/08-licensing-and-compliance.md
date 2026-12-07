# 08 · 开源许可（GPLv3+）、数据源署名与合规边界

Pie AICut 采用与 **Blender** 一致的 **[GNU General Public License v3.0 or later (GPL-3.0-or-later)](../LICENSE)** 开源协议，确保软件本体及其衍生客户端永远保持开放、透明、社区共建，同时保障创作者产出视频作品的完全商业自由。

---

## 1. 许可边界总览

| 归属对象 | 许可策略 | 说明 |
|---|---|---|
| **Pie AICut 源代码** | **GPL-3.0-or-later** | 与 Blender 一致；任何人可免费使用、学习、修改与商用部署，但分发修改后的客户端源码须同样以 GPLv3+ 回馈社区 |
| **用户创作的视频成片与工程 JSON** | **100% 归创作者所有** | 如同 Blender 渲染出的影片，使用 Pie AICut 导出的视频、封面与 `project.mappie.json` **不受 GPL 传染**，可用于任意商业发布 |
| **外部 AI Agent（经本地 HTTP/MCP 端口协作）** | **进程与网络隔离，不受 GPL 传染** | 任何闭源或开源 AI Agent、CLI、脚本通过 `127.0.0.1` HTTP/MCP 端口与 Pie AICut 通信，属于独立进程通信，不受软件协议限制 |
| **社区资产包（转场/特效/模板/地理包/素材）** | **各资产在 `asset.json` 独立声明** | 资产包以数据清单与脚本形式按需加载，各自在 `asset.json` 明确声明 `license` 与 `attribution`（支持 CC0 / CC-BY / MIT / Apache-2.0 / GPL-3.0-or-later） |
| **FFmpeg 外部进程边界** | **独立子进程管道调用** | 仅通过命令行子进程与系统或用户按需安装的 `ffmpeg` 通信，不静态链接非自由编解码库 |

---

## 2. 核心上游依赖

所有上游运行时依赖均与 GPL-3.0-or-later 完全兼容：
- **Tauri v2**（MIT / Apache-2.0）
- **Three.js**（MIT）
- **React / Vite / Tailwind CSS / Lucide / Zod**（MIT）
- **Rust 生态**（`serde` / `reqwest` / `rustfft` / `symphonia` 等，MIT / Apache-2.0 / MPL-2.0）

相比早期命令行管线，Pie AICut 移除了 Remotion 商业许可门槛与对本地 Python / Blender / GDAL 环境栈的强依赖。

---

## 3. 地理数据源署名与自动生成致谢

当项目启用可选地图层并导出成片时，系统自动汇总本次实际使用的数据源与资产署名：

- **AWS Mapzen Terrarium 瓦片**：汇总自 Copernicus / SRTM / GMTED / ETOPO1 等开放高程数据（遵循各自开放许可）。
- **Natural Earth 10m**：Public Domain（公有领域）。
- **Wikimedia Commons 历史照片与社区素材**：依据工程内 `media[].license` 与资产清单 `attribution` 自动汇总。

---

## 4. 地图出版与审图合规提示

- Pie AICut 为通用 AI 视频审片与 WebGPU 渲染工具（默认不加载任何地图），地理图层仅在地图类项目中按需启用。
- 凡使用地图包制作并面向中国大陆公开发布涉及中国版图的视频内容，创作者须自行核对并严格遵守《中华人民共和国地图管理条例》及自然资源部标准地图规范。
