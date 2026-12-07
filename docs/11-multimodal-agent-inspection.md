# 11 · 多模态 Agent 审片协议与工作目录边界

> **核心原则**：
> 1. **工程与素材归属 AI Agent 工作目录**：Pie AICut 是轻量审片与 WebGPU 渲染终端，**绝不拷贝、导入或囤积**单项目的视频、旁白、截图与工程副本，彻底避免沦为本地媒体垃圾堆。
> 2. **能力自适应多模态检视（L0–L3 + Audio）**：不同 AI Agent 具备截然不同的感官模态（纯文本、外挂视觉工具、单帧图像、原生 4D 视听视频、音频模态），Pie AICut 在同一本机端口上分层暴露检视接口，由 Agent 按自身能力按需取料。

---

## 1. 严格的数据归属边界（零垃圾堆设计）

| 数据类型 | 唯一真值位置 | 生命周期与管理方 |
|---|---|---|
| **具体视频项目**（`project.mappie.json`、`review.notes.json`、旁白录音、实拍 B-roll、截图） | **AI Agent / 用户自己的项目工作目录**（如 `D:\videos\ep01\`） | 由 Agent 或用户使用文件系统 / Git 自行管理；通过 `project_open_file(path)` 或拖拽直读，Pie AICut **绝不复制副本** |
| **最近项目列表** | 轻量指针书签（`id / title / filePath / pointerKind`） | 仅保存外部路径书签，**零 `projectJson` 副本囤积** |
| **跨项目可复用资产**（转场、特效、动效、地理包、主题、空模板、公共品牌件） | `~/.pie-aicut/assets/{official,local,community}/` | 经 `asset.json` 清单与 SHA-256 管理的通用能力包，跨项目复用 |
| **AI 审片临时切片**（`output="path"` PNG / 短预览 MP4 / 审听 WAV） | OS 临时目录 `<tmpdir>/pie-aicut-inspect/` | **自动 FIFO 清理（上限 24 个文件）**，阅后即焚，永不膨胀 |

---

## 2. 四档视觉 + 音频多模态能力矩阵

不同 AI Agent 在调用本地端口前读取 `GET /api/contract`，根据自身原生能力选择最准确、最省 token 的档位：

| 档位 | 适用 AI 形态 | 推荐工具（MCP / REST） | 返回内容与优势 |
|---|---|---|---|
| **L0 纯文本 / 无视觉 / 外挂视觉** | 纯文本模型、CLI Agent、需把文件交给外部视觉模型或脚本读取的 Agent | `layout_dump` (`GET /api/layout`)<br>`qc_check` (`GET /api/qc`)<br>`render_frame_at(..., output="path")` | `layout_dump` 输出画布全部元素（动效卡、视频层、画中画、字幕、地名）的像素与归一化边界框、元素重叠 IoU、出界告警与画布占比；`output="path"` 将 PNG 落盘到自动清理临时目录并返回 `filePath`，不占模型上下文 token |
| **L1 单帧图像模态** | 常规多模态视觉 LLM | `render_frame_at` (`GET /api/frame`) | 返回实时 WebGPU 渲染帧 PNG（支持 `noteId` 自动叠加人类圈选红框，默认 MCP `image/png` 内联块，也支持 `output="path"`） |
| **L2 时序拼图模态** | 仅支持图片、不支持原生视频的多模态 LLM | `render_strip` (`GET /api/strip`) | 将 `[startSec, endSec]` 均匀采样 **2–12 帧**拼为带时间码标签的 2 列联系表 PNG，把时间维度压缩进单张图像以观察运镜与转场过程 |
| **L3 原生 4D 视频模态（含音轨）** | 原生理解视频+音频的旗舰多模态模型（如 Gemini） | `render_preview_clip` (`GET/POST /api/preview/clip`) | 在 1–2 秒内使用 WebGPU + FFmpeg 编码一段 3–15 秒轻量 **H.264 + AAC MP4**（默认 `960px @ 15fps`，自动混入匹配时间窗的旁白/BGM 或静音轨），落盘至 `<tmpdir>/pie-aicut-inspect/` 返回 `filePath`（REST 传 `format=mp4` 可直出流）。让 AI 直接感知**运镜节奏、转场顺滑度、字幕闪动与音画同步** |
| **音频原生听觉模态** | 原生支持音频输入的模型 | `render_audio_clip` (`GET/POST /api/preview/audio`) | 使用 FFmpeg 精准裁切并混音 `[startSec, endSec]` 区间内的旁白与 BGM 输出 **16-bit PCM WAV**（若工程尚未绑定音频文件则生成静音参考轨并显式标记 `hasSourceAudio: false`），支持直接“听”语速、停顿、口癖与 BGM 压人声比例 |
| **无音频模态结构化体检** | 不具备音频听觉能力的纯文本 / 纯图像模型 | `audio_qc_check` (`GET /api/qc/audio`) | 串联 Rust 纯本地解码与 DSP（[audio_qc.rs](../apps/desktop/src-tauri/src/audio_qc.rs) + [inspect_media.rs](../apps/desktop/src-tauri/src/inspect_media.rs)），返回每条音轨的 **RMS / Peak dBFS、削波采样点数、1.2–2.2kHz 窄带哨音时段、长静音空洞列表**，以及工程级**缺失音频文件、字幕超长漂移、多音字告警**，让“听不见”的模型也能依据量化指标精准修音 |

---

## 3. 推荐 Agent 闭环工作流

1. **打开工作目录工程**：Agent 在自己的工作目录维护 `project.mappie.json` 与媒体文件，调用 `project_open_file(path)` 让 Pie AICut 直接加载并建立热重载关联。
2. **拉取待改意见**：调用 `review_list_notes(status="open")` 获取人类导演的时间码、字幕摘要与画布红框。
3. **按自身模态检视**：
   - 若支持原生视频（如 Gemini）：遇到节奏/转场/音画问题优先用 `render_preview_clip` 审看 3–6 秒短片；
   - 若仅支持图片：静态排版用 `render_frame_at`，动态过程用 `render_strip`；
   - 若无视觉或外挂模型：先读 `layout_dump` 与 `audio_qc_check`，需要外挂看图时传 `output="path"`；
   - 若涉及配音与混音：听觉模型调 `render_audio_clip`，非听觉模型调 `audio_qc_check`。
4. **原子改片与验证**：通过 `project_apply_patch` 施加最小补丁（自动进入人类 `Ctrl+Z` 撤销栈），再次检视确认告警归零后调用 `review_mark_resolved` 标绿待验。
