import { MappieProjectSchema, type MappieProject } from "./index.js";
import { createAiScienceDemoProject, createBlankStudioProject, createChinaStarterProject } from "./starter.js";

/**
 * Pie AICut official project templates — wave 1.
 *
 * Every template is a complete, schema-valid `project.mappie.json` that showcases one
 * `theme × motion component × transition × effect` combination end-to-end, so an AI agent can
 * clone it and only rewrite copy/data. Numbers marked 「示例数据」 are illustrative placeholders.
 */

const STATIC_CAMERA = [
  { at: { pct: 0 }, center: [104.5, 35.0] as [number, number], widthKm: 3600, pitchDeg: 0, ease: "easeInOutCubic" as const },
];

const MAPLESS = {
  enabled: false,
  projection: { type: "laea" as const, lon0: 104.5, lat0: 35.0 },
  bounds: [72, 16, 136, 54] as [number, number, number, number],
  elevation: { source: "terrarium" as const, exaggeration: 2.0, reliefHeightKm: 20 },
  lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 35, shadowSoftness: 0.45, ambientOcclusion: 0.55 },
  stylePreset: "mappie-classic-dark" as const,
  rivers: { enabled: false, minScaleRank: 7 },
  inset: { enabled: false, preset: "south-china-sea" as const, position: "bottom-left" as const },
};

function voice(durationSec: number, captions: Array<[string, number, number]>) {
  return {
    durationSec,
    narration: captions.map((c) => c[0]).join(""),
    captions: captions.map(([text, start, end]) => ({ text, start, end })),
  };
}

/* ------------------------------------------------------------------------------------------------
 * 1. 历史纪录片 · 纪录片暗金 + 章节过场 + 地点身份条 + 时间轴 + 引文高亮
 * ---------------------------------------------------------------------------------------------- */
export function createHistoryDocumentaryProject(): MappieProject {
  const base = createChinaStarterProject();
  return MappieProjectSchema.parse({
    ...base,
    meta: { ...base.meta, id: "tpl-history-documentary", title: "历史纪录片模板：风起武昌" },
    theme: "asset://official/theme-documentary-noir",
    effects: [
      { asset: "asset://official/effect-warm-vintage", enabled: true, params: { amount: 0.26 } },
      { asset: "asset://official/effect-film-grain", enabled: true, params: { intensity: 0.2 } },
      { asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.42 } },
      { asset: "asset://official/effect-letterbox", enabled: true, params: { ratio: "2.35:1" } },
    ],
    scenes: [
      {
        id: "S01",
        title: "章节过场：风起武昌",
        leadSec: 0.15,
        tailSec: 0.25,
        voice: voice(4.2, [
          ["1911 年 10 月 10 日夜，武昌城内一声枪响", 0.15, 2.2],
          ["两千年帝制的命运，从这一刻开始改写", 2.2, 4.2],
        ]),
        camera: [
          { at: { pct: 0 }, center: [106.0, 34.0], widthKm: 4600, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [110.5, 32.6], widthKm: 3300, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: ["beijing", "wuchang", "nanjing", "guangzhou"],
        transitionOut: { asset: "asset://official/transition-ink-wash", durationSec: 0.55, params: {} },
        motionCards: [
          {
            id: "mc_chapter",
            template: "chapter-card",
            kicker: "第一章 · 01",
            title: "风起武昌",
            subtitle: "1911 年 10 月 10 日夜，一声枪响改写了两千年帝制的走向",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 0.65 },
          },
        ],
      },
      {
        id: "S02",
        title: "镜头推近：武昌",
        leadSec: 0.15,
        tailSec: 0.25,
        voice: voice(4.8, [
          ["镜头推近长江与汉水交汇处", 0.1, 2.2],
          ["湖北新军工程营率先举事，三镇随即光复", 2.2, 4.8],
        ]),
        camera: [
          { at: { pct: 0 }, center: [112.0, 31.6], widthKm: 2400, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [114.3, 30.6], widthKm: 900, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: ["wuchang", "changsha", "nanjing"],
        routeEvents: [{ routeId: "r_yangtze_east", from: { pct: 0.35 }, to: { pct: 0.95 } }],
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.4, params: {} },
        motionCards: [
          {
            id: "mc_place",
            template: "lower-third",
            kicker: "地点",
            title: "武昌 · 湖北新军工程营",
            subtitle: "北纬 30.5° · 长江与汉水交汇处",
            anchor: "lower-third",
            from: { pct: 0.1 },
            to: { pct: 0.85 },
          },
        ],
      },
      {
        id: "S03",
        title: "百日巨变时间轴",
        leadSec: 0.15,
        tailSec: 0.25,
        voice: voice(5.2, [
          ["从武昌首义到清帝退位", 0.1, 2.0],
          ["只用了短短一百二十多天", 2.0, 5.2],
        ]),
        camera: [
          { at: { pct: 0 }, center: [114.3, 30.6], widthKm: 1400, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [113.0, 32.0], widthKm: 2800, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: ["beijing", "wuchang", "nanjing", "changsha", "xian"],
        transitionOut: { asset: "asset://official/transition-fade-black", durationSec: 0.45, params: {} },
        motionCards: [
          {
            id: "mc_timeline",
            template: "timeline-axis",
            title: "辛亥百日：从首义到退位",
            subtitle: "1911.10 — 1912.02",
            items: [
              { label: "10.10", detail: "武昌首义，湖北军政府成立", highlight: true },
              { label: "10.22", detail: "湖南、陕西相继响应" },
              { label: "11月", detail: "南方十余省宣布独立" },
              { label: "1912.1.1", detail: "中华民国临时政府成立", highlight: true },
              { label: "2.12", detail: "清帝颁布退位诏书" },
            ],
            anchor: "center",
            backdropDim: 0.42,
            from: { pct: 0.04 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "引文：世界潮流",
        leadSec: 0.15,
        tailSec: 0.35,
        voice: voice(4.8, [
          ["世界潮流，浩浩荡荡", 0.15, 2.2],
          ["顺之则昌，逆之则亡", 2.2, 4.8],
        ]),
        camera: [
          { at: { pct: 0 }, center: [113.0, 32.0], widthKm: 2800, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [112.0, 32.5], widthKm: 3400, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: [],
        motionCards: [
          {
            id: "mc_quote",
            template: "quote-highlight",
            body: "世界潮流，浩浩荡荡，顺之则昌，逆之则亡。",
            kicker: "孙中山",
            footnote: "据 1916 年海宁观潮题词（通行说法）",
            items: [{ label: "浩浩荡荡" }, { label: "顺之则昌" }],
            anchor: "center",
            backdropDim: 0.55,
            from: { pct: 0.03 },
            to: { pct: 1 },
          },
        ],
      },
    ],
  });
}

/* ------------------------------------------------------------------------------------------------
 * 2. 财经数据解读 · 编辑室纸白 + KPI 大数字 + 折线趋势 + 双栏对比
 * ---------------------------------------------------------------------------------------------- */
export function createDataExplainerProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-data-explainer", title: "财经数据解读模板：一杯咖啡里的通胀账本", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-editorial-paper",
    effects: [{ asset: "asset://official/effect-paper-texture", enabled: true, params: { tone: "#f3efe6", grain: 0.5 } }],
    scenes: [
      {
        id: "S01",
        title: "开篇",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.2, [["用四张图，看懂一杯咖啡十年间的价格变化", 0.15, 3.2]]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_open",
            template: "chapter-card",
            kicker: "数据解读 · 01",
            title: "一杯咖啡里的通胀账本",
            subtitle: "用 4 张图看懂过去十年的价格变化（示例数据）",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "关键指标",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          ["先看三个关键数字", 0.1, 1.8],
          ["均价上涨近两成，门店却越开越多", 1.8, 4.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-wipe-left", durationSec: 0.38, params: { accentColor: "#d6402b" } },
        motionCards: [
          {
            id: "mc_kpi",
            template: "kpi-counter",
            title: "2024 年关键指标",
            items: [
              { label: "拿铁均价", value: 32.5, unit: "元", detail: "+18.4% 较 2019" },
              { label: "连锁门店数", value: 21800, unit: "家", detail: "+6,200 家", highlight: true },
              { label: "平均毛利率", value: 61.2, unit: "%", detail: "−3.1 个百分点" },
            ],
            footnote: "数据来源：示例数据，仅用于模板演示",
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "价格走势",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.2, [
          ["十年间价格几乎每年都在上涨", 0.1, 2.4],
          ["2022 年原料成本大涨是最陡的一段", 2.4, 5.2],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_line",
            template: "line-chart",
            title: "拿铁均价走势 2015—2024",
            subtitle: "一线城市连锁门店中杯拿铁",
            unit: "元",
            items: [
              { label: "2015", value: 24.0 },
              { label: "2016", value: 24.5 },
              { label: "2017", value: 25.2 },
              { label: "2018", value: 26.0 },
              { label: "2019", value: 27.4 },
              { label: "2020", value: 27.6, highlight: true, detail: "疫情冲击，涨幅放缓" },
              { label: "2021", value: 28.9 },
              { label: "2022", value: 31.2, highlight: true, detail: "原料成本大涨" },
              { label: "2023", value: 31.9 },
              { label: "2024", value: 32.5 },
            ],
            footnote: "数据来源：示例数据，仅用于模板演示",
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "两种增长逻辑",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.2, [
          ["连锁品牌靠规模压成本", 0.1, 2.4],
          ["精品小店靠体验卖溢价", 2.4, 5.2],
        ]),
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "连锁 vs 精品：两种增长逻辑",
            subtitle: "同样卖咖啡，赚的是完全不同的钱",
            columns: ["连锁品牌", "精品独立店"],
            items: [
              { label: "规模化采购", detail: "单杯原料成本更低", side: "left" },
              { label: "标准化出品", detail: "3 分钟内出杯", side: "left" },
              { label: "低价引流", detail: "券后价 9.9 元起", side: "left", highlight: true },
              { label: "单品溢价", detail: "手冲单价 40 元以上", side: "right", highlight: true },
              { label: "空间体验", detail: "停留时长更长", side: "right" },
              { label: "社群复购", detail: "熟客贡献多数营收", side: "right" },
            ],
            footnote: "示例内容，仅用于模板演示",
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 3. 论文拆解 · 黑板学术蓝 + 极光背景 + 摘要高亮 + 公式 + 双栏对比
 * ---------------------------------------------------------------------------------------------- */
export function createPaperBreakdownProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-paper-breakdown", title: "论文拆解模板：Attention Is All You Need", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-blackboard-math",
    effects: [
      { asset: "asset://official/effect-aurora-gradient", enabled: true, params: { colorA: "#58c4dd", colorB: "#f4d35e", colorC: "#83c167", intensity: 0.32, speed: 0.08 } },
      { asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.32 } },
    ],
    scenes: [
      {
        id: "S01",
        title: "论文封面",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.2, [["今天拆解一篇改变了整个深度学习的论文", 0.15, 3.2]]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-zoom-fade", durationSec: 0.4, params: {} },
        motionCards: [
          {
            id: "mc_cover",
            template: "chapter-card",
            kicker: "Paper 01",
            title: "Attention Is All You Need",
            subtitle: "Vaswani et al. · NeurIPS 2017 · Transformer 的起点",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "摘要精读",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.2, [
          ["摘要里最关键的一句话", 0.1, 2.0],
          ["完全基于注意力机制，彻底抛弃循环与卷积", 2.0, 5.2],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-whip-pan", durationSec: 0.36, params: { direction: "left" } },
        motionCards: [
          {
            id: "mc_abstract",
            template: "quote-highlight",
            title: "Abstract",
            body: "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
            kicker: "Vaswani et al., 2017",
            footnote: "arXiv:1706.03762",
            items: [{ label: "based solely on attention mechanisms" }, { label: "dispensing with recurrence and convolutions" }],
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "核心公式",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.2, [
          ["整篇论文的核心只有这一行公式", 0.1, 2.4],
          ["缩放点积注意力", 2.4, 5.2],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_formula",
            template: "formula-callout",
            title: "Scaled Dot-Product Attention",
            subtitle: "Eq. (1)",
            body: "Attention(Q, K, V) = softmax( Q·Kᵀ / √d_k ) · V",
            items: [
              { label: "Q · Kᵀ", detail: "查询与键的相似度" },
              { label: "÷ √d_k", detail: "防止 softmax 饱和" },
              { label: "· V", detail: "按权重汇聚信息" },
            ],
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "RNN vs Transformer",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.2, [
          ["和循环网络相比", 0.1, 1.8],
          ["Transformer 把最长依赖路径缩短到常数级", 1.8, 5.2],
        ]),
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "为什么 Transformer 更适合并行？",
            columns: ["RNN / LSTM", "Transformer"],
            items: [
              { label: "逐步递推", detail: "第 t 步依赖第 t−1 步", side: "left" },
              { label: "最长路径 O(n)", detail: "长距离依赖易衰减", side: "left" },
              { label: "难以并行", detail: "GPU 利用率受限", side: "left" },
              { label: "全序列并算", detail: "一次矩阵乘法", side: "right" },
              { label: "最长路径 O(1)", detail: "任意两词直接相连", side: "right", highlight: true },
              { label: "高度并行", detail: "训练速度显著提升", side: "right" },
            ],
            anchor: "center",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 4. 9:16 竖屏知识 · 瑞士极简 + 3 秒钩子 + 大数字 + 竖向对比 + 上推转场
 * ---------------------------------------------------------------------------------------------- */
export function createVerticalKnowledgeProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-vertical-knowledge", title: "竖屏知识模板：天空为什么是蓝色的", fps: 30, aspect: "9:16", resolution: [1080, 1920], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-swiss-mono",
    effects: [],
    scenes: [
      {
        id: "S01",
        title: "3 秒钩子",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(2.6, [["天空为什么是蓝色的？", 0.1, 2.6]]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.32, params: {} },
        motionCards: [
          {
            id: "mc_hook",
            template: "chapter-card",
            kicker: "1 分钟科学 · 01",
            title: "天空为什么是蓝色的？",
            subtitle: "答案：瑞利散射，和波长的四次方",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "两种光",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          ["阳光里既有红光也有蓝光", 0.1, 1.8],
          ["蓝光的波长更短", 1.8, 3.6],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.32, params: {} },
        motionCards: [
          {
            id: "mc_waves",
            template: "kpi-counter",
            title: "可见光的波长",
            items: [
              { label: "红光", value: 700, unit: "nm" },
              { label: "蓝光", value: 450, unit: "nm", highlight: true, detail: "更短" },
            ],
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "四次方",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          ["散射强度和波长的四次方成反比", 0.1, 2.0],
          ["蓝光被散射得多得多", 2.0, 3.6],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.32, params: {} },
        motionCards: [
          {
            id: "mc_ratio",
            template: "kpi-counter",
            items: [{ label: "蓝光散射强度约为红光的", value: 5.9, unit: "倍", highlight: true, detail: "(700 ÷ 450)⁴ ≈ 5.86" }],
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "正午 vs 日落",
        leadSec: 0.05,
        tailSec: 0.25,
        voice: voice(4.2, [
          ["那为什么日落是红色的？", 0.1, 1.8],
          ["因为光走的路更长，蓝光早被散射光了", 1.8, 4.2],
        ]),
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "正午 vs 日落",
            columns: ["正午", "日落"],
            items: [
              { label: "光程短", detail: "阳光几乎直射", side: "left" },
              { label: "蓝光充分散射", detail: "满天都是蓝", side: "left", highlight: true },
              { label: "光程长", detail: "斜穿厚厚的大气层", side: "right" },
              { label: "只剩红橙光", detail: "蓝光早已散射殆尽", side: "right", highlight: true },
            ],
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 5. 课程教程 · 课程聚焦套件：局部推镜 + 光标点击 + 快捷键 + 放大镜 + 手绘标注
 * ---------------------------------------------------------------------------------------------- */
export function createCourseTutorialProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-course-tutorial", title: "课程教程模板：用 pandas 读取 CSV", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-gemini-obsidian",
    effects: [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.1, spacing: 64 } }],
    scenes: [
      {
        id: "S01",
        title: "课程开场",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(2.8, [["这一课，我们用三行代码读取一份 CSV 数据", 0.15, 2.8]]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-zoom-fade", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_chapter",
            template: "chapter-card",
            kicker: "第 3 课 · 03",
            title: "用 pandas 读取 CSV 文件",
            subtitle: "三行代码完成数据加载、预览与检查",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "代码讲解：局部推镜 + 光标 + 快捷键",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(6.2, [
          ["先导入 pandas，然后重点看第三行", 0.1, 2.1],
          ["read_csv 一步把文件读成 DataFrame", 2.1, 4.4],
          ["按 Shift + Enter 运行当前单元格", 4.4, 6.2],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-focus-zoom",
            enabled: true,
            params: { x: 0.44, y: 0.425, zoom: 1.75, easeSec: 0.45 },
            from: { sec: 1.6 },
            to: { sec: 4.7 },
          },
        ],
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_code",
            template: "code-card",
            title: "load_sales.py",
            body: [
              "import pandas as pd",
              "",
              'df = pd.read_csv("sales_2024.csv")',
              "print(df.head())",
              "print(df.shape)",
            ].join("\n"),
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_cursor",
            template: "cursor-click",
            points: [
              { x: 0.7, y: 0.72 },
              { x: 0.41, y: 0.43, click: true, label: "read_csv：读取文件" },
            ],
            anchor: "center",
            from: { sec: 1.35 },
            to: { sec: 4.6 },
          },
          {
            id: "mc_keys",
            template: "keystroke-badge",
            kicker: "Jupyter",
            title: "运行当前单元格",
            items: [{ label: "Shift" }, { label: "Enter" }],
            anchor: "lower-third",
            sfx: "click-crisp",
            from: { sec: 4.75 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "数据预览：放大镜 + 手绘圈画",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.4, [
          ["head() 预览前五行数据", 0.1, 2.0],
          ["注意这里有一个缺失值 NaN", 2.0, 5.4],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-magnifier",
            enabled: true,
            params: { x: 0.68, y: 0.479, zoom: 2.6, radius: 0.13, lensX: 0.86, lensY: 0.22, label: "缺失值 NaN" },
            from: { sec: 2.7 },
            to: { pct: 1 },
          },
        ],
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.38, params: {} },
        motionCards: [
          {
            id: "mc_table",
            template: "data-table",
            title: "df.head()",
            columns: ["日期", "门店", "销售额", "备注"],
            items: [
              { label: "2024-01-01", cells: ["上海", "12,480", "—"] },
              { label: "2024-01-02", cells: ["北京", "9,860", "—"] },
              { label: "2024-01-03", cells: ["深圳", "NaN", "待补录"], highlight: true },
              { label: "2024-01-04", cells: ["杭州", "11,020", "—"] },
              { label: "2024-01-05", cells: ["成都", "8,740", "—"] },
            ],
            footnote: "示例数据",
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_pen",
            template: "pen-annotate",
            penShape: "circle",
            points: [
              { x: 0.655, y: 0.457 },
              { x: 0.705, y: 0.501 },
            ],
            anchor: "center",
            from: { sec: 2.0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "本课小结",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(4.2, [
          ["总结一下本课的三个要点", 0.1, 1.8],
          ["第二条是最容易踩坑的地方", 1.8, 4.2],
        ]),
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "mc_summary",
            template: "bullet-list",
            title: "本课要点",
            listStyle: "check",
            items: [
              { label: "pd.read_csv() 读取文件", detail: "返回 DataFrame" },
              { label: "先用 head() 检查缺失值", detail: "NaN 会影响后续计算" },
              { label: "shape 确认行列数量", detail: "行数 × 列数" },
            ],
            anchor: "center",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_arrow",
            template: "pen-annotate",
            penShape: "arrow",
            points: [
              { x: 0.57, y: 0.43 },
              { x: 0.405, y: 0.462 },
            ],
            title: "重点",
            anchor: "center",
            from: { sec: 1.9 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

/** Template asset id → project factory (lets agents & UI instantiate any official template). */
export const OFFICIAL_TEMPLATE_FACTORIES: Readonly<Record<string, () => MappieProject>> = {
  "template-blank-studio": createBlankStudioProject,
  "template-ai-science": createAiScienceDemoProject,
  "template-history-documentary": createHistoryDocumentaryProject,
  "template-data-explainer": createDataExplainerProject,
  "template-paper-breakdown": createPaperBreakdownProject,
  "template-vertical-knowledge": createVerticalKnowledgeProject,
  "template-course-tutorial": createCourseTutorialProject,
};

export function createProjectFromTemplate(templateIdOrUri: string): MappieProject | null {
  const id = templateIdOrUri.replace(/^asset:\/\/official\//i, "").replace(/@.*$/, "").toLowerCase();
  const factory = OFFICIAL_TEMPLATE_FACTORIES[id];
  return factory ? factory() : null;
}
