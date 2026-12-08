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
