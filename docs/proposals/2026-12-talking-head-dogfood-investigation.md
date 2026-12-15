# 口播精剪反馈核查 · Pie AICut 1.0.10

2026-12-15 · 对照[原施工单](./2026-12-talking-head-dogfood-feedback.md)的 16 项反馈 · 基线 `cba69f9`

## 后续实施与验收（2026-12-15）

本轮代码、契约和客户端资产目录共 17 个提交，素材仓库的六首配乐索引见提交 `f4ec99d`。原始现象、旧代码定位与调研阶段的候选清单保留在下文，均以当时基线为准。最新用法参见[接口契约](../AGENT_API_CONTRACT.md)与[数值范围表](../AGENT_NUMERIC_RANGES.md)。

| 施工项 | 本地提交 | 已验证结果与限制 |
| --- | --- | --- |
| P0-1 | `94f45f1` | 在 154 个非标点词中，原先有 112 个词的显示或关键词时间早于 ASR 词时标，修复后为 0。静音吸附后越过段界的词从 40 个降到 0。重新转写原片开头 4.58 秒，另核对 227 份缓存的 665 段，均未复现乱码。构造跨 token 拆分的 UTF-8 可按段文本核验和恢复，损坏或不符时拒绝猜词。 |
| P0-2、P2-3 | `ae13b5b`、`729edc8` | 热词与提示词进入转写及缓存。构造的三遍重复能给出末遍建议。真实缓存只识别出一组两遍的重复，没有还原反馈中的完整三连，保留人工复核。 |
| P0-3 | `766814b` | 合成封面 360×640、25 fps 导出首帧通过黑场检测，显式淡入仍生效。导出状态可查首尾帧结果。 |
| P0-4 | `e5e9c57` | −20 dB 配乐乘 0.07 后约为 −43.10 dB，与 −14 dB 人声相差 29.10 dB。增益 1.0 触发不通过。比较点在最终响度归一化之前。 |
| P0-5 | `6383d3c` | 实拍源经视频图层设置 270°，0、0.12、0.28 秒的像素与 FFmpeg 逆时针旋转结果一致。内存 H.264 编解码检查通过 8 帧。视觉模型方向提示仅验解析与意见聚合，未实测识别准确率。 |
| P1-1、P1-2、P1-3、P1-4 | `a8598e6`、`d447eb7`、`83830e2`、`cbb92c5` | 混排和底框、6 套样式、竖屏安全区和单句覆盖均有回归测试。编辑面板可逐段改字保留样式。未实现画布双击编辑。平台参考线为经验估计。 |
| P1-5 | `8e06240` | 短片 A/B 测试采用 1080×1920、30 fps、1 秒合成源，CPU Skia Canvas 加 FFmpeg，6 组交替顺序。两层与单层的解码、绘制、编码耗时中位数分别为 2.485 秒和 1.845 秒，整片 SSIM 0.989。三帧前景内部像素相同，背景边缘略有差异。仓库导出基准固定使用地图样片，尚未验证完整 Studio WebGPU 的 15% 指标。 |
| P1-6 | `bc76329`、`7c39e68`，素材仓库 `f4ec99d` | 音乐与音效分类检索、中文反应贴纸关键词已接入。批准的六首已完成安装，详见下表。 |
| P1-7、P2-1、P2-2 | `cfd9766`、`90a4bcf`、`b1a29f2` | 补丁校验和单步提交、原工程保存结果、三种取消来源与重试隔离通过单测。未切换真实审片工程，尚未验证真机切换时的文件修改时间，也无法追溯此前 11% 取消的原因。 |
| P2-4 | `6315ab6` | 已检查分节读取、范围表生成及 MCP 响应。桌面端 40 个核心工具、Web 预览端 27 个已支持工具均有输出结构，显式旧协议头走兼容路径。 |

`pnpm typecheck` 与 `pnpm desktop:check` 通过。`pnpm test` 的 365 项全部通过。`pnpm desktop:test` 的 99 项通过、1 项忽略。未在用户工程上执行完整导出。

### 已安装的生活口播配乐

正式目录见 `pie-aicut-assets` 的 `registry/index.json`（`f4ec99d`）。原始 MP3 已逐首完整解码，核对 SHA-256、作者目录的 ISRC 与 BPM，并验证磁盘清单、仓库索引和客户端静态目录一致。通过 Vite 中间件和本机资产扫描实测 `GET /api/assets?kind=bgm&q=温馨` 返回下面的前两首，均为 `installed: true`。情绪和场景标签由本次整理时选定。

| 曲名 | 情绪 | BPM | 实测秒数 | 素材 URI |
| --- | --- | ---: | ---: | --- |
| Light Thought var 1 | 温馨 | 133 | 162.48 | `asset://official/bgm-km-light-thought-var-1` |
| Laid Back Guitars | 温馨 | 85 | 244.07 | `asset://official/bgm-km-laid-back-guitars` |
| Montauk Point | 轻松 | 118 | 219.72 | `asset://official/bgm-km-montauk-point` |
| Carefree | 轻快 | 96 | 205.14 | `asset://official/bgm-km-carefree` |
| Life of Riley | 轻松 | 102 | 235.36 | `asset://official/bgm-km-life-of-riley` |
| Cheery Monday | 欢快 | 102 | 80.22 | `asset://official/bgm-km-cheery-monday` |

[作者曲目索引](https://incompetech.com/music/royalty-free/pieces.json)将 USUAN1200006 对应到 Light Thought var 1 和同名 MP3。原文件内嵌标题为 Light Thought var 3，已保留原始字节，展示与署名采用作者曲目页标题。使用曲目时，从对应清单取 `attribution` 置于成片或发布说明，并注明所做修改。许可见 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

## 基线调研记录

**建议先修字幕时间、封面首帧、补丁误报成功和混音质检。** 这四项都有可复现的失败条件。中文乱码值得继续追查，但现有样本不支持直接改写 whisper.cpp 的字节解析。审片模式切换和 11% 取消两次现场事件都缺少当时的运行状态。

本次只做调研。发现文件指向的 17420 和开发端口 5176 均拒绝连接。以下使用本机已有缓存、FFprobe、仓库实际 TypeScript 函数、FFmpeg 合成信号及源码交叉核查。未启动或切换 Studio 工程，未重新转写、导出或修改素材。下文的时间偏差均以 ASR 提供的词时标为参照，未做逐字听辨。

## 第一批建议

| 顺序 | 对应反馈 | 第一批验收标准 |
| --- | --- | --- |
| 1 | P0-1、P1-4、P2-4 | 转写段能直接交给粗剪。标点独立、附着或省略时，字幕高亮和关键词锚点都落在目标词。剪辑边界不会截掉词。 |
| 2 | P0-3 | 满幅封面在绝对第 0 帧可见。显式过渡、后续场景和旧工程的出场效果保持可控。首尾各一帧黑场能被检出。 |
| 3 | P1-7、P2-1 | 未知操作在试运行和正式执行时都返回操作下标和错误。保存失败时不显示保存成功。 |
| 4 | P0-4 | 同一工程、同一时间窗，试听与导出使用相同的增益包络。质检分别标明源文件、混音前各轨及最终混音的测量位置。 |

第二批可并行推进热词、源方向校正和平台安全区。文字与字幕先共享测量和换行，再做预设。重复检测要等词时标和视觉标签统一后再评估。

## P0-1　乱码证据与三个独立的时间问题

本机有一份与反馈题材和规格一致的中文 whisper.cpp 缓存。关联源片长 38.88 秒，1920×1080、100 fps、PCM 音轨。缓存的 36.42 秒来自最后一段的结束时间，取素材总长应使用探测结果。没有当时的原始 HTTP 响应，无法确认缓存和出错响应是否为同一轮。

| 核查 | 实测结果 | 解释 |
| --- | --- | --- |
| 文本完整性 | 8 段、169 个词条，8 段的词文本原样拼接均与段文本相同。“说”“庭”在两层都正确 | 未在此缓存复现乱码。两字的 GBK 字节分别是 `CB B5`、`CD A5`，按 UTF-8 解码正好得到“˵”“ͥ”。这能复现字符，尚不能定位转码环节。 |
| 逐词显示 | 154 个非标点词中，112 个词首字的显示起点提前，涉及 7 段，最大提前 0.74 秒 | 仅在传给渲染函数的内存副本中排除 15 个独立标点，偏差降为 0/154。该实验用于定位，不能据此全局删标点。 |
| 静音吸附 | 原始段界外的非标点词为 0。吸附后有 15 个词早于段首，25 个词晚于段尾 | 第 5 段词尾到 20.74 秒，吸附后段尾为 19.52 秒。直接按吸附结果剪切有截字风险。 |
| 转写直接组装 | 将原始 `segments` 传入 `assemble_talking_head_cut` 的 `cuts[].captions`，在内存宿主的 `dryRun` 抛出 `undefined ... toFixed` | 段、词两级的输出是 `startSec/endSec`，粗剪只读 `start/end`。与[契约的直接复用说明](../AGENT_API_CONTRACT.md#L566)冲突。 |

**标点的最小反例**　把“甲，乙”作为一句字幕，三个词条依次从 0、0.2、0.5 秒开始。当前 [buildCaptionWordTimeline](../../packages/engine/src/caption-styles.ts#L33) 先将逗号并入“甲”，又用逗号词条消耗“乙”，于是“乙”在 0.2 秒出现。[findKeywordTime](../../packages/schema/src/timing.ts#L21) 对同一输入返回 0.5 秒。若词条省略标点，两个函数又可能出现相反的偏差。建议共用字位到词时标的映射，覆盖中英混排、连续标点、空格和重复关键词。

**段界与时间基准**　[静音吸附](../../apps/desktop/src-tauri/src/transcribe.rs#L949)保留了原始段界，但没有同步移动词。把建议剪点与词时标分开保存，默认建议区间覆盖保留词，冲突时提示复核。[粗剪入口](../../apps/desktop/src/editor/agent-bridge.ts#L759)还通过 `inSec > 0.5` 猜测绝对时间。实测入点 0 秒、2 倍速时，原片 1–2 秒的字幕仍是 1–2 秒，预期为 0.5–1 秒。建议接受两种字段名，新增显式时间基准，未指定时兼容旧工程，对段和词使用同一变速映射。

**乱码下一步**　[读取 JSON](../../apps/desktop/src-tauri/src/transcribe.rs#L740)先要求完整 UTF-8，再[取 token 文本](../../apps/desktop/src-tauri/src/transcribe.rs#L288)。无效字节会令该后端报错并尝试后备引擎。Rust [JSON 响应](../../apps/desktop/src-tauri/src/agent_bridge.rs#L384)声明 UTF-8。下次复现时逐层比对原始 `-ojf`、缓存、REST 原始响应、MCP 文本和客户端输出的码点，在首次不同处修复。合法但已转错的 Unicode 字符无法靠重新拼接 UTF-8 字节修复。

## P0-3、P0-5　封面与素材方向

### 封面首帧已复现

在 1080×1920 画布上对 2 秒图片调用 [ImageLayerManager.drawSingleClip](../../packages/engine/src/image-layer.ts#L100)，用模拟 Canvas 记录绘制分支和透明度。跳过绘制会露出底层，最终是否纯黑取决于底图。

| 配置 | 第 0 秒 | 第 0.04 秒 | 第 1.96 秒 |
| --- | ---: | ---: | ---: |
| 仅 `rect: [0,0,1,1]` | 跳过 | 0.407 | 0.407 |
| 同时给满幅 rect 和 `layout: "fullscreen"` | 跳过 | 0.407 | 0.407 |
| 只有 `layout: "fullscreen"` | 1 | 1 | 1 |
| 满幅 rect 加 `enter: "cut"` | 1 | 1 | 0.407 |
| 满幅 rect 加 `fadeSec: 0`，未指定过渡 | 1 | 1 | 1 |

**现在可用**　只改首帧用 `enter: "cut"`。首尾都要硬切可显式写 `enter: "cut", exit: "cut"`。显式入场仍优先于 `fadeSec: 0`。

**实现边界**　[默认过渡](../../packages/engine/src/media-motion.ts#L435)共用入场和出场参数，普通视频还在 [engine.ts](../../packages/engine/src/engine.ts#L1507) 单独算透明度。用 `anchorCtx.sceneStartSec + clipStartSec` 判断全片起点，仅调整未指定的默认入场。不要只看场景内的 0 秒，也不要整体改写 `isFullscreen`，它还决定边框、阴影、图注和运镜。另测第二场开头、半透明图片、显式淡入、带关键帧视频和末帧。

**黑场验收**　[FFmpeg blackdetect](https://ffmpeg.org/ffmpeg-filters.html#blackdetect) 的最短时长默认是 2 秒。本机合成 25 fps、1 秒白底片，在第 0 和第 24 帧插入黑帧。默认日志两处都漏掉，`blackdetect=d=0:pic_th=0.98:pix_th=0.10` 两处均命中，末帧报告时长为 0。按帧位置或元数据判定，保留零时长尾帧，显式淡黑仅提醒。性能上优先检查首尾短窗口。

### 方向字段缺失，固定画幅可先用关键帧

FFprobe 确认匹配样本没有旋转标签或显示矩阵。[VideoClipOverlaySchema](../../packages/schema/src/index.ts#L588) 会剔除未知的 `sourceRotate`。对 16:9 横存、需要逆时针 90°、铺满 9:16 的简单镜头，可将以下字段合并到现有片段，避免生成中间片。

```json
{
  "rect": [0.05555556, 0.359375, 0.88888889, 0.28125],
  "fit": "cover",
  "fadeSec": 0,
  "borderColor": "none",
  "keyframes": [{ "at": { "sec": 0 }, "rotationDeg": -90, "scale": 2 }]
}
```

在 1080×1920 下，居中框为 960×540，放大两倍再旋转。实测[矩形、变换和绘制参数](../../packages/engine/src/media-motion.ts#L519)在宽 1080、720、540、360 的 9:16 画布上都覆盖全幅。仅验证几何与绘制调用，未验证原片正立方向或最终编码像素。顺时针用 `90`。已有缩放或关键帧时需要合并，不能直接覆盖。

长期方案仍推荐源方向字段。实际入口在 [video-layer.ts](../../packages/engine/src/video-layer.ts#L860) 的视频帧和静帧共用路径。定义为解码显示方向上的额外顺时针角度，先校正源坐标再做缩放、裁切、光标和画框。同步代理、粗剪及 [v2 字段转换](../../packages/schema/src/v2.ts#L270)。用四角不同色的素材验收四个角度、已有旋转元数据、代理和原片。视觉模型可提示复核，人物躺卧不足以推断方向。

## P0-4　先统一混音，再给出平衡结论

[前台工程](../../apps/desktop/src/App.tsx#L3112)与[外部工程](../../apps/desktop/src/editor/external-project-host.ts#L206)只按时间窗筛选相交的轨道。[实际分析函数](../../apps/desktop/src-tauri/src/inspect_media.rs#L1036)解码整份文件后计算单声道指标。这里没有应用截取和增益，原提案定位的 `audio_qc.rs` 也不是该入口。

目前[编辑器播放](../../apps/desktop/src/editor/audio-preview.ts#L74)只根据旁白文件闪避，`duckGain > openGain` 时甚至会提高音量。[审听切片](../../apps/desktop/src/editor/export-pipeline.ts#L161)将 BGM 简化为单一增益。[导出](../../apps/desktop/src-tauri/src/audio_mix.rs#L219)则对旁白及增益至少 0.35 的视频原声触发闪避，并将闪避增益限制到普通增益以内。

用 FFmpeg 合成 −20 dBFS 正弦信号，套用[导出增益表达式](../../apps/desktop/src-tauri/src/audio_mix.rs#L141)，在 4 秒人声窗的第 1–3 秒测稳态 RMS。以 −14 dBFS 人声为参考，仅判断 BGM 至少低 12 dB 这一条。

| openGain | duckGain | BGM 实测 RMS | 低于人声 | 结果 |
| ---: | ---: | ---: | ---: | --- |
| 0.07 | 0.32 | −43.10 dBFS | 29.10 dB | 通过 |
| 1.00 | 0.32 | −29.90 dBFS | 15.90 dB | 通过 |
| 1.00 | 1.00 | −20.00 dBFS | 6.00 dB | 不通过 |

保留 `metrics` 供源文件诊断。新增 `effective` 应复用导出的裁切、循环、变速、淡变及闪避，在总响度归一化前分轨测量。同一人声有效窗口内比较人声和 BGM 的 RMS，另比 SFX 与人声的峰值。无有效人声、视频原声用途不明或缺轨时给出“无法判定”。最终混音另测响度与真峰值。12 dB 是建议默认值，可配置。

## P0-2、P2-3　热词与重复说法

* **P0-2 已确认。** [中文默认提示](../../apps/desktop/src-tauri/src/transcribe.rs#L726)只在显式指定 `zh` 时生效。[缓存键](../../apps/desktop/src-tauri/src/transcribe.rs#L1136)没有提示词。保留无参数行为，定义显式 prompt 和去重热词的合并顺序。按实际模型、有效提示摘要和解析版本区分缓存。显式外挂字幕优先，热词不能改写已提供的字幕。
* **热词涉及多个入口。** 同步调整 [TranscribeOptions](../../apps/desktop/src-tauri/src/transcribe.rs#L63)、[融合调用](../../apps/desktop/src-tauri/src/local_ai.rs#L3562)、[前端参数转发](../../apps/desktop/src/editor/agent-bridge.ts#L1607)、Tauri、REST/MCP、异步任务和 [Vite 后备实现](../../apps/desktop/vite.config.ts#L2603)。验收要检查实际后端收到参数，覆盖 whisper.cpp、faster-whisper 和本地 Whisper CLI 回退。识别改善需另做同素材对照。
* **P2-3 有两类缺口。** [融合函数](../../apps/desktop/src-tauri/src/local_ai.rs#L3456)没有文本重复检测。[视觉提示](../../apps/desktop/src-tauri/src/local_ai.rs#L3393)使用 `likely-ng` 和 `cut-candidate`，而[界面](../../apps/desktop/src/editor/local-ai.ts#L147)将未识别标签计为保留。匹配样本的两个视觉窗本身都是 `keep`，标签差异无法解释这次漏报。
* **验收补真实反例。** 缓存中完整目标短语精确命中 0 次，仅后两个字命中 2 次。仅靠长度至少 3 的精确匹配可能继续漏检。先统一标签，再结合词时标、相邻停顿和近似匹配输出候选区间。覆盖三连重说、跨句改口、刻意强调及最后一遍不完整的情形。只建议保留哪一遍，避免自动删片。

## P1　包装、资产与增量操作

| 编号 | 核查与建议 |
| --- | --- |
| P1-1 多色文字 | [文字 Schema](../../packages/schema/src/index.ts#L649) 会静默去掉 `spans` 和 `box`。在[排版函数](../../packages/engine/src/text-layer.ts#L107)中共用测量、换行、绘制和边界。以拼接后的文本同步纯文本，编辑时保留未改部分样式。验收混合字号、换行居中和带边框的布局框。 |
| P1-2 Style 预设 | 当前 `textStyle` 资产类型被拒绝，文字层的 `style` 会被剔除。在 Schema 补默认值前合并预设与显式值，避免默认值覆盖预设。先做少量内置样式，再评估独立资产分发。 |
| P1-3 安全区 | [已有竖屏辅助线](../../packages/engine/src/overlay-canvas.ts#L1713)采用顶 11%、底 19%、右侧局部 100 px，属于产品内参考值。模拟画布上顶端标题和 13 字字幕未产生对应告警。[qc_check](../../apps/desktop/src/editor/agent-bridge.ts#L1241)只报碰撞与多音字，[外部工程](../../apps/desktop/src/editor/external-project-host.ts#L105)的碰撞数固定为 0。让参考线与检查共用归一化区域，开关只影响显示。平台参数标注适用版本和依据，字幕 12 字作为可调规则。 |
| P1-4 字幕轨 | [voice.file 可省略](../../packages/schema/src/index.ts#L785)，当前 `captionStyle` 为枚举。可先保留 `voice.durationSec` 和 `voice.captions`，用 `captionStyle: "none"` 隐藏原字幕，另用文字层排版。实测前导 0.3 秒、字幕起点 0.6 秒时关键词仍命中 0.9 秒。仅用文字层缺少锚点。无旁白是 [info 提示](../../apps/desktop/src/editor/agent-bridge.ts#L2502)，确认有可用原声再抑制。新增样式宜兼容旧枚举，与 P1-1 共用排版。 |
| P1-5 画中画 | `backdrop` 被剔除，静态及关键帧模糊上限均为 40。现有滤镜按画布缩放，1080×1920 上等效 22.5 px。复用同一解码帧，降采样绘制背景。[现有基准](../../tools/verify-render.mjs#L345)为横屏示例。新增同素材、同编码参数的竖屏单轨、双轨和单轨带背景三组，明确 15% 相对哪组。 |
| P1-6 检索 | 本地官方资产仓库通用目录中有 7 首 BGM 和 13 项音效，均为 `media`。仓库内置查询实测 `kind="bgm"` 返回 0，`kind="media", query="bgm-"` 返回 7，搜“温馨”返回 0。[MCP](../../apps/desktop/src-tauri/src/agent_bridge.rs#L759)只声明 `query`，[REST](../../apps/desktop/src-tauri/src/agent_bridge.rs#L1849)兼容 `q`。宜增加检索别名和用途标签，保留资产类型。图标搜“点赞”已有 `thumbs-up`、`solid-thumbs-up`，可先为 `annoyed`、`droplet` 补中文关键词。 |
| P1-7 增量补丁 | [set_project_effects](../../apps/desktop/src/editor/agent-bridge.ts#L921) 已存在且实测生效。[update_scene](../../apps/desktop/src/editor/project-ops.ts#L386) 是浅合并，支持 `background` 和完整 `voice`。在口播模板只传 `voice.durationSec` 后，原场景字幕从 1 条变为 0，旁白文本从 31 字变为空。先获取并合并完整对象。 |

**P1-7 应提前处理。** 在口播模板的内存副本上分别提交尚不存在的 `set_audio_bgm` 和 `update_project_meta`，[试运行](../../apps/desktop/src/editor/agent-bridge.ts#L1914)均返回 `ok: true, appliedCount: 1`。[补丁函数](../../apps/desktop/src/editor/agent-bridge.ts#L968)返回的工程与空操作结果相同。建议在任何提交前校验操作名和目标，混合批次遇未知项整体失败。再补 BGM 局部更新，验收文件、循环、节拍网格和其他音频字段不丢失。

审片备注独立存储。当前工程正常提交可进入撤销栈，但从 Hub 进入或地图开关变化会[重新加载工程](../../apps/desktop/src/App.tsx#L2714)，[新建历史并重新绑定备注](../../apps/desktop/src/App.tsx#L1340)。外部路径补丁直接写盘。契约应分别说明，不宜承诺所有替换均可一步撤销。

**P1-5 现在可用。** [关键帧偏移](../../packages/engine/src/media-motion.ts#L523)以原框中心为起点，单位为画布宽高，范围 −1 到 1。小窗 `rect: [0.6,0.1,0.3,0.3]` 设置 `fadeSec: 0`、`borderColor: "none"`，在 0 秒给 `x=0, y=0, scale=1`，1 秒给 `x=-0.25, y=0.25, scale=3.333333`，实测可放满 1080×1920。单一缩放不改变框的宽高比。

## P2　协作与契约

* **P2-1 现场待复现，另有明确误报。** [页面默认是 Hub](../../apps/desktop/src/App.tsx#L706)，[模式默认是 review](../../apps/desktop/src/App.tsx#L757)。健康接口只返回后者，无法由此判断是否已进入 Studio。[切换逻辑](../../apps/desktop/src/App.tsx#L2876)在 Studio 且路径不同时返回原工程。内存宿主令 `autoSaved=false` 时，[摘要](../../apps/desktop/src/editor/agent-bridge.ts#L1368)仍声称已保存。建议先修摘要，区分磁盘保存、本地快照、失败和无活动工程。覆盖 Hub、审片、编辑、同路径、无绑定和写盘失败，校验落盘内容，避免把初始空白工程误记为原工程。
* **P2-2 缺少来源，11% 个案无法归因。** [取消分支](../../apps/desktop/src-tauri/src/tasks.rs#L1148)会清空错误。普通 worker 异常已有失败路径，[窗口销毁](../../apps/desktop/src-tauri/src/render_worker.rs#L151)只移除就绪状态，有任务滞留风险。给 UI、`export_status(cancel)`、`tasks_cancel` 和系统中止记录来源及原因，覆盖启动前、混音中、窗口销毁和重试后的迟到回调。
* **P2-4 契约需要同步实现。** 本地 Markdown 为 82,471 字节，[Rust 编译时嵌入](../../apps/desktop/src-tauri/src/agent_bridge.rs#L14)，[路由](../../apps/desktop/src-tauri/src/agent_bridge.rs#L1429)未按 section 筛选。建议保留全文，加分节索引、范围和实例，先修转写字段、`query/q`、`sfx_search` 的 `sfx` 数组及关键帧单位。Rust 的 40 个核心工具和 [Vite](../../apps/desktop/vite.config.ts#L2785) 需要分别检查。当前声明 2024-11-05，常规响应是文本。按 [MCP 2025-06-18 工具规范](https://modelcontextprotocol.io/specification/2025-06-18/server/tools#output-schema)，声明 `outputSchema` 时还应返回符合它的 `structuredContent`，并保留兼容文本。同步处理协议协商、图片结果和插件工具。

## P1-6 配乐备选

以下均为 Kevin MacLeod 的曲目。按作者单曲页的描述、速度和署名说明初筛，页面标明 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。未试听、下载或入库。可先试听前两首与人声叠加的效果，确认后再按曲目页保留署名与许可信息。

| 曲目及作者页 | BPM | 时长 | 试听关注点 |
| --- | ---: | ---: | --- |
| [Light Thought var 1](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1200006) | 133 | 2:42 | 电钢琴，作者明确提到旁白场景 |
| [Laid Back Guitars](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100181) | 85 | 4:04 | 双吉他，适合舒缓段落 |
| [Montauk Point](https://incompetech.com/music/royalty-free/index.html?Search=Search&isrc=USUAN1400013) | 118 | 3:40 | 简洁的吉他、贝斯和鼓 |
| [Carefree](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037) | 96 | 3:25 | 尤克里里与马林巴，轻快 |
| [Life of Riley](https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400054) | 102 | 3:55 | 轻松的流行节奏 |
| [Cheery Monday](https://incompetech.com/music/royalty-free/index.html?Search=Search&isrc=USUAN1700065) | 102 | 1:20 | 钢琴和拍手，检查强拍是否抢人声 |

## 验证范围

`pnpm test` 基线为 44 个测试文件、286 项全部通过。新增发现来自 Node 22 加载仓库源码的独立内存实验、已有缓存及合成信号，这些场景尚未写入测试集。未跑桌面端集成导出、真实性能基准或新增热词的识别对照。实施时按原施工单分条补回归，并同步桌面、Web、契约和工程兼容测试。
