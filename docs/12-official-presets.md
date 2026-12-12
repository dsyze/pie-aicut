# 12 · 官方预设 Wave 1：主题令牌 × 编辑动效 × 模板

> **目标**：用约 40 个**彼此语义正交**的官方资产，覆盖历史纪录片、财经数据、论文拆解、竖屏知识四类高频视频，同时让 AI Agent 仅凭 `assets_list` 的描述就能正确编排。
> **原则**：主题与组件解耦，`6 套主题 × 17 个动效组件` 相乘得到 102 种组合，而不是堆 100 个换皮资产。

---

## 1. 资产清单（内置 39 个，本批新增 21 个）

| 类型 | 数量 | 本批新增 |
|---|---:|---|
| `motion` 动效组件 | 8（共 12 个卡片模板） | `chapter-card` 章节过场 · `lower-third` 身份条 · `quote-highlight` 引文荧光笔 · `kpi-counter` 大数字 · `compare-split` 双栏对比 · `timeline-axis` 时间轴 · `line-chart` 折线趋势 |
| `theme` 主题 | 12 | `theme-editorial-paper` 编辑室纸白 · `theme-documentary-noir` 纪录片暗金 · `theme-blackboard-math` 黑板学术蓝 · `theme-swiss-mono` 瑞士极简 · `theme-apple-keynote` Apple 发布会亮白 · `theme-apple-pro-dark` Apple Pro 暗黑 · `theme-linear-midnight` Linear 极客暗夜 · `theme-notion-warm` Notion 暖白笔记 · `theme-vox-journal` Vox 信息图杂志 · `theme-cyber-neon` 霓虹数据科技 |
| `template` 工程模板 | 6 | 历史纪录片 · 财经数据解读 · 论文拆解 · 9:16 竖屏知识 |
| `transition` 转场 | 10 | `transition-whip-pan` 甩镜 · `transition-slide-up` 上推（竖屏） · `transition-ink-wash` 水墨晕染 |
| `effect` 特效 | 8 | `effect-paper-texture` 纸张纹理 · `effect-aurora-gradient` 极光渐变 · `effect-letterbox` 电影遮幅 |

源码位置：资产目录 [assets.ts](../packages/schema/src/assets.ts)、主题令牌 [themes.ts](../packages/schema/src/themes.ts)、模板工厂 [presets.ts](../packages/schema/src/presets.ts)、编辑动效 [motion-templates-editorial.ts](../packages/engine/src/motion-templates-editorial.ts)、绘制工具 [motion-kit.ts](../packages/engine/src/motion-kit.ts)、转场与特效 [effects-pipeline.ts](../packages/engine/src/effects-pipeline.ts)。

---

## 2. Theme Token 契约

工程新增两个可选字段（旧工程不受影响，未设置时使用与旧版像素一致的默认令牌）：

```jsonc
{
  "theme": "asset://official/theme-editorial-paper",
  "themeOverrides": { "accent": "#1f4e79", "radius": 8 }
}
```

令牌统一驱动：动效卡片（底色、描边、文字层级、强调色、字体、圆角、阴影）、字幕颜色与字体、无地图画布底色、转场幕色（浅色主题会得到浅色转场）。卡片的 `accentColor` 现已改为可选，省略时跟随主题强调色。

| 令牌组 | 字段 |
|---|---|
| 画布 | `canvas`、`canvasGlow` |
| 表面 | `surface`、`surfaceRaised`、`surfaceChip`、`hairline`、`track` |
| 文字 | `text`、`textMuted`、`textFaint`、`onAccent` |
| 语义色 | `accent`、`accent2`、`positive`、`negative`、`highlight` |
| 形体 | `radius`、`borderWidth`、`shadow`、`shadowBlur`、`scrim` |
| 字体 | `fontSans`、`fontSerif`、`fontMono`、`fontDisplay`、`displayWeight`、`quoteFont` |
| 字幕 | `captionFill`、`captionStroke` |

---

## 3. 编辑动效组件字段约定

新增卡片字段（全部可选）：`kicker`（眉标/章节号/署名）、`footnote`（来源）、`unit`（单位）、`columns`（对比栏标题）；条目新增 `side`（`left|right`）与 `unit`。锚点新增 `bottom-left`。

| 组件 | 关键字段 | 动效编排 |
|---|---|---|
| `chapter-card` | `kicker` `title` `subtitle` | 居中为全屏章节页：眉标 → 强调线生长 → 标题遮罩逐行上升 → 导语淡入；`kicker` 中的数字放大为背景水印并做视差漂移 |
| `lower-third` | `title` `subtitle` `kicker` | 强调竖条生长 → 面板擦入 → 文字滑入 → 标签弹出 |
| `quote-highlight` | `body` `items[].label` `kicker` | 逐行浮现，随后荧光笔按原文顺序扫过 `items` 片段（支持跨行） |
| `kpi-counter` | `items[].value/unit/detail/highlight` | 指数缓动滚动计数，数字右对齐增长避免单位漂移；涨跌自动着色 |
| `compare-split` | `columns` `items[].side` | 栏头下划线生长，左右交替从中线向外滑入，VS 徽章弹出 |
| `timeline-axis` | `items[].label/detail/highlight` | 进度线推进逐个点亮节点，节奏随卡片时长自适应；竖屏切为垂直轴 |
| `line-chart` | `items[].label/value` `unit` | 单调三次曲线绘制（不过冲）、整齐刻度、面积渐变、高亮标注气泡 |

所有编辑组件都以秒为单位编排入场（引擎提供 `elapsedSec`），因此无论卡片持续 3 秒还是 12 秒，入场速度都一致；竖屏工程使用独立的纵向布局和 1.2 倍字号。

---

## 4. Agent 用法

```jsonc
// 1) 从模板起步
{ "op": "load_template", "template": "template-data-explainer" }
// 2) 换主题或微调令牌
{ "op": "set_project_theme", "theme": "asset://official/theme-swiss-mono", "overrides": { "accent": "#0057ff" } }
// 3) 替换数据
{ "op": "upsert_motion_card", "sceneId": "S02", "card": { "id": "mc_kpi", "template": "kpi-counter", "items": [ ... ], "from": { "pct": 0 }, "to": { "pct": 1 } } }
```

---

## 5. 验收

- `pnpm test`：新增 [presets.test.ts](../packages/schema/src/presets.test.ts)（目录完整性、模板引用的资产全部存在、令牌覆盖、v2 升维）与 [motion-kit.test.ts](../packages/engine/src/motion-kit.test.ts)（中英文换行与避头标点、刻度、单调插值）。
- `pnpm exec tsx tools/verify-presets.mjs`（需先 `pnpm --filter @mappie/desktop build`）：通过真实 Agent REST 接口在无头 WebGPU 中渲染 4 个模板的关键帧和转场中间帧，并生成 7 主题 × 7 组件的 16:9 对照表与 9:16 竖屏对照表，输出到 `out/verify/presets/`，要求控制台 0 报错。

## 6. Wave 2 官方动效扩展（已内置，内置总计 46 个资产 / 17 个动效模板）

为补齐实拍 MP4 叠层标注、结构化口播要点、占比图与多列参数表，Wave 2 新增 5 个彼此正交的主题感知动效组件（源码：[motion-templates-wave2.ts](../packages/engine/src/motion-templates-wave2.ts)）：

| 组件 | 新增/关键字段 | 动效编排与适用场景 |
|---|---|---|
| `callout-spotlight` | `target` `targetRadius` `backdropDim` `kicker` `title` `subtitle` `items` | 聚光圈挖空压暗四周 + 旋转虚线准星 + 两段折线动画拉出说明卡（自动避让画布安全区），专为实拍 MP4、软件录屏与地图细节标注设计 |
| `bullet-list` | `listStyle`（`numbered\|check\|bullet`）`items[].label/detail/icon/highlight` | 顶部强调进度条 + 1–6 条要点逐条滑入，支持描边勾选动画、序号胶囊与自定义矢量图标 |
| `donut-chart` | `items[].label/value/highlight/detail` `unit` | 环形扇区顺时针扫入 + 高亮扇区径向外弹 + 中心动态计数/百分比，横屏左右布局、竖屏上下布局 |
| `data-table` | `columns`（2–6 列）`items[].label/cells/highlight/icon` | 表头高亮扫线 + 1–7 行错峰浮现 + 数值列自动右对齐等宽字体与涨跌着色，支持 `cells[]` 或 `detail` 中 `|` 分隔 |
| `kinetic-callout` | `kicker` `title` `subtitle` `icon` `anchor` | 零底框实拍大字：强调色药丸弹出 → 标题遮罩逐行上升 + 高对比阴影 → 渐变笔刷底线扫入 → 半透明副标题条，按 `anchor` 自动对齐 |

## 7. Course Focus Kit 课程聚焦包（已内置，内置总计 56 个资产 / 20 个动效模板 / 10 个特效 / 7 个模板）

面向软件教程、代码讲解、论文/图表细读与地图局部细节放大，新增 2 个帧级聚焦特效、3 个课程标注动效与 1 个官方课程模板（源码：[focus-effects.ts](../packages/engine/src/focus-effects.ts)、[motion-templates-course.ts](../packages/engine/src/motion-templates-course.ts)、验证脚本：[verify-course-kit.mjs](../tools/verify-course-kit.mjs)）：

| 资产 / 模板 | 关键参数 / 字段 | 说明 |
|---|---|---|
| `effect-magnifier` | `x` `y` `radius` `zoom` `shape`（`circle\|rounded`）`lensX` `lensY` `label` `dimBackground` `from` `to` | 局部放大镜（支持原位放大与牵引气泡放大），在 WebGPU 底图 + 2D 卡片合成之后采样，字幕与快捷键帽不随镜面变形 |
| `effect-focus-zoom` | `x` `y` `zoom` `easeInSec` `easeOutSec` `dimBackground` `from` `to` | Screen-Studio 风格平滑推镜聚焦，自动裁切视口防止出界 |
| `keystroke-badge` | `items[].label` / `title` `subtitle` `anchor` | 屏幕空间 3D 快捷键帽（如 `Ctrl` + `Enter` / `⌘` + `K`），按压弹起动效且不随推镜缩放 |
| `cursor-click` | `points`（归一化路径点）`items[].label` `sfx` | 拟真鼠标指针沿贝塞尔路径平滑滑行、停靠点击并触发扩散波纹 |
| `pen-annotate` | `penShape`（`circle\|box\|underline\|arrow\|check\|cross`）`points` `title` `accentColor` | 确定性手绘笔触逐帧描边，支持 6 种教学批注形状与手写注释标签 |
| `template-course-tutorial` | 4 场景示例工程（标题 → 代码推镜+快捷键+光标 → 表格手绘圈选+放大镜气泡 → 总结箭头） | 可用 `pnpm verify:course` 在无头 WebGPU 中全量渲染回归 |

其余远端静态源候选（不进安装包）：`map-legend` 图例、终端霓虹主题、亮度遮罩转场、柔光辉光、欧洲/全球地理包、社区主题通过 `asset.json` 携带 `tokens`。

## 8. Fast-Cut Kit 快切发布会包（已内置，内置总计 78 个资产 / 21 个动效模板 / 14 个转场 / 14 个特效 / 9 个模板）

面向快切、发布会、产品宣传与卡点混剪，补齐「节奏层」：音乐节拍网格、一拍一词的动态排版、卡点帧特效、真动势转场与逐词字幕（源码：[motion-templates-kinetic.ts](../packages/engine/src/motion-templates-kinetic.ts)、[beat-effects.ts](../packages/engine/src/beat-effects.ts)、[motion-transitions.ts](../packages/engine/src/motion-transitions.ts)、[card-transitions.ts](../packages/engine/src/card-transitions.ts)、[caption-styles.ts](../packages/engine/src/caption-styles.ts)、[beats.rs](../apps/desktop/src-tauri/src/beats.rs)、[fast-cut-ops.ts](../apps/desktop/src/editor/fast-cut-ops.ts)）。

| 资产 / 能力 | 关键参数 / 字段 | 说明 |
|---|---|---|
| `motion-kinetic-type`（`template: "kinetic-type"`） | `kineticMode`（`word-slam\|stagger\|swap\|hero-number\|mask`）`backdrop`（`none\|canvas\|accent\|invert\|alternate`）`tempo` `items[].at` | 五种动态排版：一拍一词满屏爆字（过冲回弹）、逐字升起 + 高亮词、固定前缀 + 轮换词、巨型数字计数滚动、镂空大字透出底层画面并在结尾穿字放大 |
| 卡片 `enter` / `exit` / `tempo` | `MediaTransitionSpec`（新增 `"cut"`）、`0.25..4` | 所有 21 个卡片模板通用；`"cut"` 硬切且 `exit: "cut"` 时在 `to` 精确消失（背靠背卡片不重叠）；省略保持旧版 0.3s 淡入淡出 |
| `effect-flash` | `intensity` `decaySec` `color`（可填 `theme-accent`） | 卡点闪白，切点那一帧即峰值，按 `decaySec` 平方衰减 |
| `effect-shake` | `amplitude` `frequency` `rotationDeg` `mode`（`decay\|sustain`） | 整帧震屏（含字幕外全部画面），自动外扩防黑边 |
| `effect-zoom-punch` | `amount` `attackSec` `releaseSec` `hold` `x` `y` | 整帧急推/回弹，可与 `effect-focus-zoom`、震屏叠加为单次重投影 |
| `effect-strobe` | `mode`（`invert\|flash\|black`）`rateHz` `duty` | 频闪反色 / 闪白 / 黑闪，建议窗口 ≤ 0.6s |
| `transition-zoom-through` / `transition-whip-blur` / `transition-spin-blur` / `transition-flash-cut` | `amount` / `direction` / `degrees` / `flash` | **真动势转场**：对切点两侧画面分别重投影（放大穿梭、甩镜位移、旋转）并做 9 采样动态模糊，运动峰值精确落在切点；与原有幕布类转场同用 `scene.transitionOut` |
| `TimeAnchor` `{ beat: n, offsetSec? }` | `project.audio.beatGrid { bpm, beats, downbeats?, source? }` | 第 n 拍（全片绝对下标）；所有卡片、关键帧、音效、特效时间窗通用；网格缺失时回退到场景 lead 并在时间轴告警 |
| `{ keyword, occurrence? }` + `captions[].words` | `words: [{ text, start, end }]` | 字幕带逐词时间戳时 keyword 锚点精确到词，`occurrence` 选第 n 次出现 |
| `captionStyle` | `documentary\|karaoke\|word-pop\|none`（工程级 + 场景级覆盖） | 卡拉 OK 逐词扫色 / 1–3 词弹出 / 隐藏字幕；无 `words` 时按字数估算逐词时间 |
| `scene.background` | `#hex` / 主题令牌（`theme-canvas\|accent\|accent2\|text\|surface`）/ `{ colors: 1–3, kind: linear\|radial, angleDeg }` | 无地图画布的逐场景底色与渐变，快切换场常用 |
| `media_analyze_beats`（MCP / `GET/POST /api/media/beats`） | `path` `minBpm` `maxBpm` `apply` `offsetSec` `loop` | 本地谱通量 onset + 自相关定速 + 动态规划节拍跟踪 + 4/4 重拍相位；`apply=true` 写入 `beatGrid`（循环 BGM 自动铺满全片） |
| Patch `set_beat_grid` / `kinetic_sequence` | 见 [AGENT_API_CONTRACT.md §4](AGENT_API_CONTRACT.md) | 一条 op 生成整段卡点爆字（卡片 + 每词音效 + 每词卡点特效），同 id 重跑整体替换 |
| `template-fast-cut-launch` | 8 场 · 16:9 · `theme-apple-pro-dark` · BGM `Heroic Age`（内嵌检测好的 130.4 BPM 节拍网格） | 「如何使用 Pie AICut」：一拍一词钩子 → 镂空揭幕 → 定位 → 轮换词 → 巨型数字 → 3 步上手（卡拉 OK 字幕） → 能力快切 → 收尾；每个场景边界都在小节重拍上 |

> **中英双语模板**：除 `template-history-documentary`（仅中文）外，所有官方模板（含 `template-blank-studio` 与 AI 科普演示）都提供中文与英文两套文案，结构、时长、卡点与锚点完全一致。语言在**创建工程时**确定：项目首页与素材库预览跟随界面语言，`project_create` / `load_template` 省略 `locale` 时同样跟随界面语言；生成后的工程是用户数据，切换界面语言不会改写。新增模板请用 `localePicker(locale)` 的 `L("中文", "English")` 并排书写文案，[template-locale.test.ts](../packages/schema/src/template-locale.test.ts) 会拦截英文版残留的中文。

> **为什么不是「双画面叠化」**：确定性渲染要求每帧只解码一个场景的视频，真双场景合成会让导出时的视频解码与内存翻倍。快切包改为在切点两侧各自做带动态模糊的重投影，运动峰值落在切点，视觉上与双画面甩镜/穿梭一致，且预览与导出逐帧一致。

## 9. 历史地图战术组件（`map-tactical-marks`）

`pie-map-kit` 的地图标注层，写在 `scene.mapKit`，与地图投影同步，时间可用本场占比或 `TimeAnchor`（源码：[map-kit/](../packages/engine/src/map-kit)，图标：[military-icons.ts](../packages/schema/src/military-icons.ts)）：

| 能力 | 字段 | 说明 |
|---|---|---|
| 兵力框与战场标记 | `marks[]` | NATO 式兵力框（兵种、级别、番号文字）、交火闪点、合围圈、红叉、工事、占领圈、水雷、破袭、白旗、存疑圈 |
| 叠加区域 | `areas[]` | 多边形或真实公里半径的圆；填充、斜线、实线/虚线描边、平滑、标签 |
| 装备图标 | `equipment[]` | 84 种剪影；停放或沿路线移动，支持横队 / 楔形 / 纵队，`fate` 为沉没、坠落、起火 |
| 片名与压暗 | `title` `captionScrim` | 金色居中片名不遮地图；字幕后方压暗 |

跨场保留用 `until: "<sceneId>"`；压字、锚点写错会在 `layout_dump` 的 `warnings` 里报告。字段全表见 [AGENT_API_CONTRACT.md §4.4](AGENT_API_CONTRACT.md)。
