# 口播精剪实战反馈与优化施工单（2026-12）

> 来源：一次真实的 agent 驱动剪辑任务——用 Pie AICut 1.0.10 把一条 39 秒竖拍口播（母婴奶粉题材，1080p/100fps，PCM 音轨）剪成 35 秒抖音样片，含封面、字幕、花字、画中画、BGM/音效、水印与 4 轮人类审片备注。
> 本文件是给施工 agent 的任务单：每条都写了**现象 → 根因/落点 → 改法 → 验收标准**。落点里标「已核实」的是读过源码确认的；标「待核实」的是根据现象推断，动手前先复现。
>
> 通用要求：
> - 每条改动配单元测试；提交前跑 `pnpm typecheck`、`pnpm test`、`pnpm desktop:check`、`pnpm desktop:test`。
> - 改了 agent 可见的工具、参数或 schema，必须同步更新 `docs/AGENT_API_CONTRACT.md`（运行时 `/api/contract` 由它生成或与它一致，按仓库现有机制处理）。
> - 保持向后兼容：旧工程文件必须仍能打开，导出结果除修复点外不变。
> - 一条一个提交，提交信息写清对应条目编号（如 `fix(P0-1): ...`）。

---

## P0 — 正确性问题（会导致成片出错或返工）

### P0-1 whisper.cpp 词级时间戳中文乱码
- **现象**：`media_transcribe` / `media_analyze_talking_head` 返回的 `segments[].words[].text` 中，中文大量变成乱码单字节字符（如「说」→「˵」，「庭」→「ͥ」）；段级 `text` 正常。词级数据是 `word-pop`/`karaoke` 字幕与 `{ keyword }` 锚点的基础，乱码后这两个功能在中文素材上实际不可用。
- **落点（已核实）**：`apps/desktop/src-tauri/src/transcribe.rs` 约 288 行，解析 whisper.cpp `-ojf` 输出时逐个 `tokens[].text` 生成 `TranscriptWord`。whisper 的 BPE token 是**字节级**片段，一个汉字常被拆成 2–3 个 token，单个 token 的文本不是完整 UTF-8 字符。
- **改法**：
  1. 解析 token 时按字节累积，直到累积缓冲能解码为完整 UTF-8 再产出一个词；时间取首 token 的 `from`、末 token 的 `to`。若 JSON 中 token 文本已是有损字符串，改为读取原始字节（`fs::read` + 自行处理），或改用 whisper.cpp 的 `-ml 1 -sow`（max-len 1 + split-on-word）获取词级分段作为替代来源。
  2. 中文场景下按「字」为最小单位合并即可，不要求分词。
- **验收**：新增单测，用一段包含多字节拆分 token 的 whisper `-ojf` JSON 样例（可手工构造），断言 `words` 全部为合法中文字符且时间单调递增；真实素材转写后 `words` 拼接结果与段级 `text`（去标点）一致。

### P0-2 转写引导提示词写死，无法传热词
- **现象**：口播里的行业词和平台规避用语（如「敏宝」「适度水解」「自护力」，以及刻意把「过敏」说成「敏敏」）识别错误很多。手动给 whisper-cli 加 `--prompt "…热词…"` 后准确率明显提升。
- **落点（已核实）**：`transcribe.rs` 约 730 行，`zh` 时写死 `--prompt "以下是简体中文口播内容。"`。
- **改法**：`media_transcribe` 与 `media_analyze_talking_head` 新增可选参数 `prompt?: string` 与 `hotwords?: string[]`（后者拼进 prompt）；faster-whisper 路径对应 `initial_prompt`。磁盘缓存 key 必须包含 prompt，避免命中旧结果。
- **验收**：不传参数时行为与现在完全一致；传入后缓存 key 变化；契约文档补充参数说明。

### P0-3 从 0 秒开始的图层默认淡入，导致成片首帧黑屏
- **现象**：封面图层 `imageClip` 从 `{ sec: 0 }` 开始且未写 `enter` 时，成片第 0 帧（0–0.04s）是纯黑，被 ffmpeg `blackdetect` 检出。「片头片尾不能黑屏、不能闪帧」是短视频交付的硬性要求。
- **落点（已核实）**：`packages/engine/src/media-motion.ts` 约 436 行：`fadeSec` 未定义且非全屏时，默认淡入时长为 `Math.min(0.25, span * 0.2)`。封面使用 `rect:[0,0,1,1]` 而非 `layout:"fullscreen"`，因此走了默认淡入。
- **改法**：
  1. 图层起点等于时间轴绝对 0 秒时，默认入场改为 `none`（硬切）。
  2. 把「rect 铺满画布」（≈[0,0,1,1]）也视为全屏，与 `isFullscreen` 同等对待。
  3. 导出完成后在 Rust 侧做一次首尾帧黑场检测（ffmpeg `blackdetect`，或读取首尾两帧的亮度），结果写入 `export_status.qc.blackFrames`，并给出告警文案。
- **验收**：单测覆盖「t=0 起点无 enter → 首帧不透明」与「rect 全屏视为 fullscreen」；导出一个仅有 t=0 图片封面的工程，`blackdetect` 无输出。

### P0-4 `audio_qc_check` 报告的是原始文件电平，不是混音后的实际电平
- **现象**：BGM 设置 `openGain=0.07` 后，`trackMetrics` 中 BGM 仍报告 `rmsDb -20.6`（未乘增益）；「BGM/音效不得高于人声」这类交付要求，agent 只能自己换算，再用 ffmpeg 导出后复测。
- **落点**：`apps/desktop/src/editor/agent-bridge.ts` 约 2200 行，调用 `host.runAudioQc`；Rust 侧 `audio_qc.rs` 的 `analyze_audio_qc(path)` 按文件分析，没有接收增益、闪避与片段裁切信息（待核实：`runAudioQc` 在前端如何组装各轨）。
- **改法**：
  1. 每条轨道在原有 `metrics` 之外新增 `effective` 字段：按时间轴窗口（`trimInSec`/`from`/`to`）、`volume`、BGM `openGain`/`duckGain`（含闪避时段）、SFX `volume` 换算后的 RMS 与峰值 dBFS。
  2. 顶层新增 `balance`：`{ voiceRmsDb, bgmRmsDb, sfxPeakDb, bgmUnderVoiceDb, pass, rule }`，默认规则为「BGM 至少比人声低 12 dB，SFX 峰值不高于人声峰值」，阈值可通过参数调整。人声来源：`voice.file` 与非静音的 `videoClips` 原声。
- **验收**：单测构造「人声 −14 dB、BGM 原始 −20 dB × 增益 0.07」，断言 `bgmUnderVoiceDb ≈ 29`；把增益调到 1.0 时 `pass=false`。

### P0-5 竖拍横存素材无法在工程内校正方向
- **现象**：素材是竖拍、但以 1920×1080 横向编码，且容器里没有 rotation 元数据，`media_probe` 报告 `rotationDeg: 0`。只能先用 ffmpeg `transpose` 转码出一份 85MB 的中间片再导入，多一次有损编码。
- **改法**：
  1. `VideoClipOverlaySchema` 新增 `sourceRotate?: 0 | 90 | 180 | 270`：预览（WebGPU 纹理采样）与导出管线统一按此旋转，`fit` / `rect` / `zoomTracks` 都基于旋转后的宽高计算。
  2. `media_index_visual` 在 VLM 标注到人物横躺时，返回提示 `orientationHint: "rotate-90-ccw"`（或对应方向）。
- **验收**：单测覆盖旋转后宽高互换与 `cover` 裁切；对上述素材设 `sourceRotate: 270`（或按约定方向）后导出画面正立，无需中间片。

---

## P1 — 口播包装的审美上限

### P1-1 文字层支持一行多色与文字底框
- **现象**：短视频常见的「整句白字、关键词金色」做不了；关键词标签的胶囊底框只能用 ffmpeg 生成 PNG，再叠一个 imageClip 并手工对齐坐标。
- **落点（已核实）**：`TextClipSchema`（`packages/schema/src/index.ts` 约 649 行）只有整段级的 `color`/`stroke`/`shadow`；渲染在 `packages/engine/src/text-layer.ts`。
- **改法**：
  1. 新增 `spans?: Array<{ text: string; color?; fontWeight?; fontSize?; strokeColor?; strokeWidth? }>`。存在 `spans` 时以它为准，`text` 保留为纯文本（供搜索与关键词锚点使用）。
  2. 新增 `box?: { color: string; paddingX?; paddingY?; radius?; borderColor?; borderWidth? }`，按文字实际测量的包围盒绘制。
  3. 编辑模式下双击文字能编辑 `spans`；最低要求是能改字，并保留各 span 的样式。
- **验收**：单测覆盖多 span 测宽与对齐（居中时整体居中）；`layout_dump` 的边界框包含 box。

### P1-2 花字/字幕样式预设资产
- **改法**：新增资产类型 `textStyle`（或复用现有 `motion` 声明式机制），内置 6–10 套口播常用样式：白字阴影无描边字幕、金色描边强调、奶油底框标签、黄字黑描边综艺字等。`upsert_text_clip` 支持 `style: "asset://official/textstyle-xxx"`，显式字段覆盖预设字段。
- **验收**：`assets_list(kind="textStyle")` 可列出；工程只写 `style` 就能渲染出预设效果。

### P1-3 平台安全区与字幕规范检查
- **现象**：开场标题放在画面最顶部（y≈0.05），会被 iPhone 灵动岛、状态栏和平台顶部 tab 遮挡；工具链没有任何告警，是人类审片时才指出的。
- **改法**：
  1. `project.meta.safeArea?: "douyin" | "xhs" | "wechat-channels" | "generic"`，内置各平台竖屏的遮挡区（顶部状态栏/灵动岛、右侧互动按钮列、底部文案与进度条区；具体数值做成常量表，附来源注释）。
  2. `layout_dump` 与 `qc_check` 对落入遮挡区的文字和卡片输出 `SAFE_AREA_VIOLATION` 告警（含元素 id、重叠比例）；编辑器提供安全区参考线开关。
  3. 字幕规范检查：单行超过 N 字（默认 12，可配置）、出现自动换行或双行时，输出 `CAPTION_TOO_LONG` / `CAPTION_MULTILINE`；常规字幕中心不在 y≈0.65–0.75 时输出提示级告警。
- **验收**：单测构造 y=0.05 的文字层，在 `douyin` 安全区下报警；构造 13 字字幕，报 `CAPTION_TOO_LONG`。

### P1-4 字幕轨样式能力补齐
- **现象**：为了控制字体、位置和阴影，我放弃了 `voice.captions`，把每句字幕都做成独立的 `textClip`。代价是：用户在 UI 里无法把它们当作字幕整体编辑，`{ keyword }` 锚点也失效。
- **改法**：`CaptionStyle` 支持完整排版字段（`fontFamily`、`fontSize`、`fontWeight`、`y`、`color`、`strokeWidth`、`shadow*`、`maxCharsPerLine`），以及单条字幕的局部覆盖（如 `captions[i].color`、`captions[i].spans`，与 P1-1 共用渲染）。在不需要绑定旁白音频文件的实拍工程里，也能独立使用字幕轨（目前 `audio_qc_check` 会报 `voice_file_unbound`，实拍工程里应降为静默）。
- **验收**：仅用 `voice.captions` + `captionStyle` 能复现「思源宋体 58px、白字阴影无描边、y=0.705、重点句金色」的字幕效果。

### P1-5 画中画与模糊背景
- **现象**：「同画面模糊+压暗做背景，前景是描边圆角小窗」是口播常用版式，目前要放两条同源 videoClip、把其中一条静音，模糊上限 40 也不够；关键帧其实支持 `x`/`y` 位移（`MediaKeyframeSchema`，已核实），但契约里没写取值含义，agent 误以为做不了「小窗放大到全屏」。
- **改法**：
  1. `videoClip.backdrop?: { kind: "blur"; blurPx?: number; brightness?: number; scale?: number }`：在同一 clip 内自动绘制全屏模糊底，共用解码帧，不额外解码。
  2. 模糊上限提到 120；或在 `backdrop` 中采用降采样模糊，避免性能问题。
  3. 契约补齐 `keyframes.x/y`（相对基础 rect 的归一化偏移，范围 −1..1）的说明，并给一个「小窗 → 全屏」的示例。
- **验收**：单 clip 加 `backdrop` 后的导出效果，与两条 clip 的手工方案目测一致；渲染耗时增加不超过 15%（用 `pnpm benchmark:export` 对比）。

### P1-6 素材库缺口与 BGM 检索
- **现象**：`assets_list(kind="bgm")` 返回 0 条，因为 BGM 资产的 kind 是 `media`（已核实 `AssetKindSchema` 没有 bgm）；官方 BGM 只有史诗、战争类管弦乐，生活、母婴、美妆类口播找不到合适的曲子；没有反应类贴纸（汗珠、无奈、点赞手势）。
- **改法**：
  1. `assets_list` 支持 `kind="bgm"` / `kind="sfx"` 作为 `media` 的子类过滤（按 manifest 的 tag 或 id 前缀判断），返回中标注 `mood`、`bpm`、`durationSec`。
  2. 资产仓库（`E:\pie-aicut-assets`）补 6–10 首 CC0/CC-BY 的轻快、温馨、生活方式类 BGM，并标注 mood 标签。
  3. 内置一组反应贴纸（SVG，可上色），接入 `upsert_icon_sticker`。
- **验收**：`assets_list(kind="bgm", q="温馨")` 能返回结果。

### P1-7 补齐增量操作，避免依赖 `replace_project`
- **现象**：调整 BGM 增益、替换全局特效只能走 `replace_project`。在 Studio 打开的工程上整体替换风险较高（审片备注不在工程文件里，所幸没被冲掉，但 agent 无法事先确认这一点）。
- **改法**：新增 `set_audio_bgm`（patch 语义，可只改 gain）、`update_project_meta`；`update_scene.patch` 明确支持 `background`/`voice`。契约中注明 `replace_project` 是否影响审片备注与撤销栈。
- **验收**：只用增量操作就能完成「改 BGM 增益 + 换特效」，撤销栈里是一步。

---

## P2 — 协作与流程

### P2-1 切换工程时未返回 `previousProject`（待核实）
- **现象**：Studio 打开着 A 工程、处于审片模式（`workspaceMode: "review"`）时，调用 `project_open_file(B)`，返回里没有 `previousProject`，也不确定 A 是否已自动保存。
- **落点（已核实代码，待复现）**：`apps/desktop/src/App.tsx` 约 2876 行，`switchingAway` 依赖 `wasInStudio = viewRef.current === "studio"`；如果审片模式下 view 不是 `"studio"`，就会跳过自动保存和切回提示。
- **改法**：只要当前有已加载的工程，且路径与目标不同，就执行自动保存，并返回 `previousProject`，与 view 无关。
- **验收**：在审片模式下切换工程，返回中包含 `previousProject.autoSaved=true`，原工程文件 mtime 更新。

### P2-2 导出取消缺少来源记录
- **现象**：一次导出在 11% 时变成 `cancelled`，`error` 为空，无法判断是用户在 UI 取消、agent 取消，还是 worker 异常。
- **改法**：`export_status` 增加 `cancelledBy: "user" | "agent" | "system"` 与 `cancelReason`；worker 崩溃时状态为 `failed` 而不是 `cancelled`。
- **验收**：三种取消路径各有一条单测或集成测试。

### P2-3 口播分析识别重复说法
- **现象**：素材里「适度水解，适度水解，适度水解奶粉…」连续重复了三遍，`media_analyze_talking_head` 的 `fusedCompactTimeline` 没有标记任何 `ng-cut`；这是 agent 手动逐段转写才发现的。
- **改法**：在融合时间线中加入重复检测：同一短语（字符 n-gram，n≥3）在 ≤5 秒内连续出现 ≥2 次，标为 `repeat-take`，建议保留最后一遍；输出各遍的 `[inSec, outSec]`。
- **验收**：单测用构造的转写段（含三连重复）断言输出 `repeat-take`，建议保留的区间为最后一遍。

### P2-4 契约文档可读性
- **现象**：`/api/contract` 是 82KB 的单文件，地图类内容占了大量篇幅；agent 写参数时经常要靠试错（如 blur 上限、keyframe x/y 含义、`sfx_search` 返回键名是 `sfx`）。
- **改法**：
  1. 拆分为「核心工作流 + 按领域分节」（实拍口播 / 动效 / 地图 / 资产 / 导出），`/api/contract?section=talking-head` 可单独获取。
  2. MCP `tools/list` 为每个工具补 `outputSchema`（至少列出顶层字段名）。
  3. schema 中所有带 min/max 的字段，在契约里写明范围。
- **验收**：在契约中能查到所有数值字段的取值范围；`tools/list` 每个工具都带 `outputSchema`。

---

## 建议施工顺序
1. P0-1、P0-2（转写，改动集中在 `transcribe.rs`，可写纯单测）
2. P0-3、P0-4（首帧黑屏与混音后电平，直接影响交付）
3. P1-3、P1-1、P1-4（安全区、多色文字、字幕轨，决定口播包装上限）
4. P2-1、P2-2（排查清楚即可，改动小）
5. 其余按需排期；P1-6 的 BGM 补充涉及版权，先列候选曲目交给人类确认后再入库。

## 非目标
- 不在这一轮做抠像、人脸变形、粒子特效等娱乐化特效。
- 不更换 whisper 模型或引入云端 ASR。
