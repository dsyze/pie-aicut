import { MappieProjectSchema, type MappieProject } from "./index.js";
import { createAiScienceDemoProject, createBlankStudioProject, createChinaStarterProject } from "./starter.js";
import { createFastCutLaunchProject } from "./presets-fast-cut.js";

export { createFastCutLaunchProject, FAST_CUT_TEMPLATE_BEATS } from "./presets-fast-cut.js";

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
        transitionOut: { asset: "asset://official/transition-ink-wash", durationSec: 0.55, sfx: "ink-brush", params: {} },
        sfxEvents: [
          { id: "sfx_hist_drum", sfx: "war-drum", at: { sec: 0.25 }, volume: 0.65 },
        ],
        motionCards: [
          {
            id: "mc_chapter",
            template: "chapter-card",
            kicker: "第一章 · 01",
            title: "风起武昌",
            subtitle: "1911 年 10 月 10 日夜，一声枪响改写了两千年帝制的走向",
            anchor: "center",
            sfx: "gong-soft",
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
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.4, sfx: "whoosh-deep", params: {} },
        sfxEvents: [
          { id: "sfx_hist_telegraph", sfx: "telegraph-beep", at: { pct: 0.35 }, volume: 0.45 },
        ],
        motionCards: [
          {
            id: "mc_place",
            template: "lower-third",
            kicker: "地点",
            title: "武昌 · 湖北新军工程营",
            subtitle: "北纬 30.5° · 长江与汉水交汇处",
            anchor: "lower-third",
            sfx: "stamp-thud",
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
        transitionOut: { asset: "asset://official/transition-fade-black", durationSec: 0.45, sfx: "whoosh-soft", params: {} },
        sfxEvents: [
          { id: "sfx_hist_clock", sfx: "clock-chime", at: { pct: 0.55 }, volume: 0.5 },
        ],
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
            sfx: "paper-flip",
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
        sfxEvents: [
          { id: "sfx_hist_outro", sfx: "gong-soft", at: { pct: 0.68 }, volume: 0.5 },
        ],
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
            sfx: "ink-brush",
            from: { pct: 0.03 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.42,
        fadeSec: 0.8,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 2. 财经数据解读 · 编辑室纸白示例模板：5 场有声（KPI + 甜甜圈成本拆解 + 折线推镜 + 双栏对比 + 大字金句 + 图标 + DSP 音效）
 * ---------------------------------------------------------------------------------------------- */
export function createDataExplainerProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-data-explainer", title: "财经数据解读示例模板：一杯咖啡里的通胀账本", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-editorial-paper",
    effects: [{ asset: "asset://official/effect-paper-texture", enabled: true, params: { tone: "#f3efe6", grain: 0.45 } }],
    scenes: [
      {
        id: "S01",
        title: "开篇引入",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.4, [
          ["一杯 32.5 元的拿铁里，藏着过去十年的商业账本", 0.12, 3.4],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.36, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_coffee",
            icon: "coffee",
            x: 0.86,
            y: 0.22,
            size: 0.085,
            color: "#d6402b",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "float",
            sfx: "pop-soft",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
          {
            id: "ic_trend",
            icon: "trending-up",
            x: 0.14,
            y: 0.22,
            size: 0.075,
            color: "#1f6f5b",
            bgColor: "theme-surface",
            bgShape: "rounded",
            animation: "pop",
            from: { pct: 0.2 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_open",
            template: "chapter-card",
            icon: "trending-up",
            kicker: "财经数据解读 · 01",
            title: "一杯咖啡里的通胀账本",
            subtitle: "KPI · 成本占比 · 十年趋势 · 商业模式一次看透（示例数据）",
            anchor: "center",
            sfx: "paper-flip",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "关键指标 + 手绘圈重点",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          ["先看三个核心数字：均价上涨近两成", 0.1, 2.2],
          ["但真正惊人的是连锁门店突破两万一千家", 2.2, 4.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-wipe-left", durationSec: 0.36, sfx: "swoosh-bright", params: { accentColor: "#d6402b" } },
        sfxEvents: [
          { id: "sfx_coin", sfx: "coin-clink", at: { sec: 1.0 }, volume: 0.5 },
          { id: "sfx_circle", sfx: "marker-swipe", at: { sec: 2.35 }, volume: 0.65 },
        ],
        motionCards: [
          {
            id: "mc_kpi",
            template: "kpi-counter",
            icon: "badge-percent",
            title: "2024 年关键指标",
            items: [
              { label: "拿铁均价", value: 32.5, unit: "元", detail: "+18.4% 较 2019" },
              { label: "连锁门店数", value: 21800, unit: "家", detail: "+6,200 家", highlight: true },
              { label: "平均毛利率", value: 61.2, unit: "%", detail: "−3.1 个百分点" },
            ],
            footnote: "数据来源：示例数据，仅用于模板演示",
            anchor: "center",
            sfx: "tick-counter",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
          {
            id: "mc_pen_kpi",
            template: "pen-annotate",
            penShape: "circle",
            points: [
              { x: 0.39, y: 0.36 },
              { x: 0.61, y: 0.63 },
            ],
            accentColor: "#d6402b",
            anchor: "center",
            from: { sec: 2.3 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "成本结构拆解（甜甜圈图）",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          ["把这 32.5 元切开看：咖啡豆和鲜奶只占不到四分之一", 0.1, 2.5],
          ["真正的大头，是商圈房租与人工成本", 2.5, 4.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.36, sfx: "paper-flip", params: {} },
        iconStickers: [
          {
            id: "ic_banknote",
            icon: "banknote",
            x: 0.88,
            y: 0.18,
            size: 0.07,
            color: "#d6402b",
            bgColor: "theme-surface",
            bgShape: "pill",
            label: "单杯拆解",
            animation: "pop",
            sfx: "pop-soft",
            from: { pct: 0.08 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_donut",
            template: "donut-chart",
            kicker: "成本结构 · 32.5 元 / 杯",
            title: "一杯拿铁的钱都花在哪了？",
            unit: "%",
            items: [
              { label: "房租与人工", value: 42, highlight: true, detail: "一线商圈核心支出" },
              { label: "咖啡豆与鲜奶", value: 24, detail: "原材料与包材" },
              { label: "营销与平台扣点", value: 19, detail: "外卖补贴与投放" },
              { label: "税前净利", value: 15, detail: "规模化摊薄结果" },
            ],
            footnote: "数据来源：示例测算，仅用于模板演示",
            anchor: "center",
            sfx: "chart-rise",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "十年走势 + 拐点局部推镜",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.2, [
          ["拉长到十年看，价格几乎每年稳步上移", 0.1, 2.3],
          ["聚焦 2022 年：国际生豆暴涨拉出最陡的一段斜率", 2.3, 5.2],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-focus-zoom",
            enabled: true,
            params: { x: 0.72, y: 0.44, zoom: 1.48, easeSec: 0.45 },
            from: { sec: 2.35 },
            to: { sec: 4.8 },
          },
        ],
        sfxEvents: [
          { id: "sfx_zoom", sfx: "focus-lock", at: { sec: 2.35 }, volume: 0.6 },
        ],
        transitionOut: { asset: "asset://official/transition-whip-pan", durationSec: 0.34, sfx: "whip-pan", params: { direction: "left" } },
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
            sfx: "chart-rise",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: "两种增长逻辑 + 结论冲击",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.8, [
          ["连锁品牌靠规模压成本，精品小店靠体验卖溢价", 0.1, 3.3],
          ["同样卖咖啡，本质上是两门完全不同的生意", 3.3, 5.8],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_end_hit", sfx: "boom-hit", at: { sec: 3.4 }, volume: 0.55 },
        ],
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "连锁 vs 精品：两种增长逻辑",
            subtitle: "同样卖咖啡，赚的是完全不同的钱",
            columns: ["连锁品牌", "精品独立店"],
            items: [
              { label: "规模化采购", detail: "单杯原料成本更低", side: "left" },
              { label: "标准化出品", detail: "3 分钟内极速出杯", side: "left" },
              { label: "低价引流", detail: "券后价 9.9 元起", side: "left", highlight: true },
              { label: "单品溢价", detail: "手冲单价 40 元以上", side: "right", highlight: true },
              { label: "空间体验", detail: "第三空间停留时长", side: "right" },
              { label: "社群复购", detail: "熟客贡献多数营收", side: "right" },
            ],
            footnote: "示例内容，仅用于模板演示",
            anchor: "center",
            sfx: "slide-glide",
            from: { pct: 0.02 },
            to: { sec: 3.35 },
          },
          {
            id: "mc_punchline",
            template: "kinetic-callout",
            kicker: "核心结论",
            title: "规模吃透效率 · 体验收割溢价",
            subtitle: "定价权的背后，永远是成本结构的选择",
            anchor: "center",
            backdropDim: 0.12,
            from: { sec: 3.35 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.18,
        openGain: 0.45,
        fadeSec: 0.8,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 3. 论文拆解 · 黑板学术蓝示例模板：5 场有声（极光背景 + 导读身份条 + 荧光笔摘要 + 公式推镜 + 消融表 + 对比）
 * ---------------------------------------------------------------------------------------------- */
export function createPaperBreakdownProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-paper-breakdown", title: "论文拆解示例模板：Attention Is All You Need", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-blackboard-math",
    effects: [
      { asset: "asset://official/effect-aurora-gradient", enabled: true, params: { colorA: "#58c4dd", colorB: "#f4d35e", colorC: "#83c167", intensity: 0.34, speed: 0.08 } },
      { asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.32 } },
    ],
    scenes: [
      {
        id: "S01",
        title: "论文封面 + 导读条",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.6, [
          ["今天用四张卡片，拆透改变深度学习格局的奠基论文", 0.12, 3.6],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-zoom-fade", durationSec: 0.38, sfx: "whoosh-deep", params: {} },
        iconStickers: [
          {
            id: "ic_brain",
            icon: "brain-circuit",
            x: 0.86,
            y: 0.21,
            size: 0.09,
            color: "#58c4dd",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "float",
            sfx: "glint-sparkle",
            from: { pct: 0.12 },
            to: { pct: 0.96 },
          },
          {
            id: "ic_sparkles",
            icon: "sparkles",
            x: 0.14,
            y: 0.21,
            size: 0.07,
            color: "#f4d35e",
            bgShape: "none",
            animation: "pulse",
            from: { pct: 0.18 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_cover",
            template: "chapter-card",
            icon: "book-open",
            kicker: "PAPER BREAKDOWN · 01",
            title: "Attention Is All You Need",
            subtitle: "Vaswani et al. · NeurIPS 2017 · 现代大模型的架构起点",
            anchor: "center",
            sfx: "reveal-shimmer",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_meta_bar",
            template: "lower-third",
            kicker: "引用量 140,000+",
            title: "Google Brain & Google Research",
            subtitle: "arXiv:1706.03762 · Transformer 原始论文",
            anchor: "lower-third",
            sfx: "pop-soft",
            from: { sec: 0.85 },
            to: { pct: 0.96 },
          },
        ],
      },
      {
        id: "S02",
        title: "摘要荧光笔精读",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.0, [
          ["摘要里最锋利的一句宣言", 0.1, 1.9],
          ["完全基于注意力机制，彻底抛弃循环与卷积", 1.9, 5.0],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_hl2", sfx: "marker-swipe", at: { sec: 2.35 }, volume: 0.6 },
        ],
        transitionOut: { asset: "asset://official/transition-whip-pan", durationSec: 0.34, sfx: "whip-pan", params: { direction: "left" } },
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
            sfx: "marker-swipe",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "核心公式 + 推镜下划线",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.4, [
          ["整篇论文的心脏只有这一行公式：缩放点积注意力", 0.1, 2.5],
          ["关键在于除以根号 dk，防止内积过大让梯度消失", 2.5, 5.4],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-focus-zoom",
            enabled: true,
            params: { x: 0.56, y: 0.45, zoom: 1.55, easeSec: 0.45 },
            from: { sec: 2.4 },
            to: { sec: 4.9 },
          },
        ],
        sfxEvents: [
          { id: "sfx_lock", sfx: "focus-lock", at: { sec: 2.4 }, volume: 0.6 },
          { id: "sfx_ul", sfx: "marker-swipe", at: { sec: 2.95 }, volume: 0.55 },
        ],
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.36, sfx: "slide-glide", params: {} },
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
            sfx: "data-blip",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
          {
            id: "mc_pen_dk",
            template: "pen-annotate",
            penShape: "underline",
            points: [
              { x: 0.54, y: 0.49 },
              { x: 0.66, y: 0.49 },
            ],
            accentColor: "#f4d35e",
            anchor: "center",
            from: { sec: 2.85 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "实验结果数据表（Table 2）",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          ["在 WMT 2014 英德翻译基准上，Transformer Big 刷出 28.4 BLEU", 0.1, 2.7],
          ["同时训练算力成本只有以往卷积模型的几分之一", 2.7, 4.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.36, sfx: "whoosh-soft", params: {} },
        motionCards: [
          {
            id: "mc_table_wmt",
            template: "data-table",
            kicker: "TABLE 2 · WMT 2014 EN-DE",
            title: "效果登顶，训练算力反而大幅下降",
            columns: ["模型架构", "EN-DE BLEU", "EN-FR BLEU", "训练 FLOPs"],
            items: [
              { label: "GNMT + RL (RNN)", cells: ["24.6", "39.9", "2.3 × 10²⁰"] },
              { label: "ConvS2S (CNN)", cells: ["25.2", "40.5", "9.6 × 10¹⁸"] },
              { label: "Transformer Base", cells: ["27.3", "38.1", "3.3 × 10¹⁸"] },
              { label: "Transformer Big", cells: ["28.4 ★", "41.8 ★", "2.3 × 10¹⁹"], highlight: true },
            ],
            footnote: "Source: Vaswani et al., NeurIPS 2017 Table 2",
            anchor: "center",
            sfx: "chart-rise",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: "RNN vs Transformer 终极对比",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.0, [
          ["和循环网络相比，Transformer 把最长依赖路径缩短到 O(1)", 0.1, 2.8],
          ["这才真正释放了现代 GPU 的大规模并行算力", 2.8, 5.0],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_done", sfx: "success-chord", at: { sec: 3.1 }, volume: 0.55 },
        ],
        iconStickers: [
          {
            id: "ic_bolt",
            icon: "solid-bolt",
            x: 0.87,
            y: 0.2,
            size: 0.075,
            color: "#f4d35e",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pulse",
            from: { pct: 0.15 },
            to: { pct: 0.98 },
          },
        ],
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "为什么 Transformer 能引爆大模型时代？",
            columns: ["RNN / LSTM", "Transformer"],
            items: [
              { label: "逐步递推", detail: "第 t 步必须等第 t−1 步", side: "left" },
              { label: "最长路径 O(n)", detail: "长距离语义易衰减", side: "left" },
              { label: "难以并行", detail: "GPU 算力利用率受限", side: "left" },
              { label: "全序列并算", detail: "一次矩阵乘法完成", side: "right" },
              { label: "最长路径 O(1)", detail: "任意两词直接建连", side: "right", highlight: true },
              { label: "Scaling Laws", detail: "万卡集群线性扩展", side: "right", highlight: true },
            ],
            anchor: "center",
            sfx: "pop-deep",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.42,
        fadeSec: 0.8,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 4. 9:16 竖屏知识 · 瑞士极简示例模板：5 场高能卡点（无底框冲击钩子 + 波长手绘圈 + 四次方爆发 + 正午日落对比 + 带走清单）
 * ---------------------------------------------------------------------------------------------- */
export function createVerticalKnowledgeProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-vertical-knowledge", title: "竖屏知识示例模板：天空为什么是蓝色的", fps: 30, aspect: "9:16", resolution: [1080, 1920], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-swiss-mono",
    effects: [],
    scenes: [
      {
        id: "S01",
        title: "3 秒强冲击钩子",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(2.8, [
          ["天空为什么是蓝色的，而不是紫色的？", 0.08, 2.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.3, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_atom",
            icon: "atom",
            x: 0.5,
            y: 0.24,
            size: 0.12,
            color: "#e63946",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "float",
            sfx: "glint-sparkle",
            from: { pct: 0.05 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_hook",
            template: "kinetic-callout",
            kicker: "15 秒硬核物理 · 01",
            title: "天空为什么是蓝的？",
            subtitle: "秘密藏在「瑞利散射」与波长的四次方里",
            anchor: "center",
            sfx: "boom-hit",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: "红光 vs 蓝光波长 + 手绘圈",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          ["阳光里既有红光也有蓝光", 0.08, 1.7],
          ["但蓝光的波长短了一大截", 1.7, 3.6],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_pen", sfx: "marker-swipe", at: { sec: 1.8 }, volume: 0.65 },
        ],
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.3, sfx: "whoosh-fast", params: {} },
        motionCards: [
          {
            id: "mc_waves",
            template: "kpi-counter",
            kicker: "STEP 01 · 可见光波长",
            title: "蓝光波长更短",
            items: [
              { label: "红光波长", value: 700, unit: "nm", detail: "长波 · 穿透强" },
              { label: "蓝光波长", value: 450, unit: "nm", highlight: true, detail: "短波 · 极易散射" },
            ],
            anchor: "center",
            sfx: "tick-counter",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_pen_blue",
            template: "pen-annotate",
            penShape: "box",
            points: [
              { x: 0.14, y: 0.50 },
              { x: 0.86, y: 0.66 },
            ],
            accentColor: "#e63946",
            anchor: "center",
            from: { sec: 1.75 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "四次方定律爆发数字",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          ["散射强度与波长的四次方成反比", 0.08, 1.9],
          ["蓝光被大气散射出接近红光六倍的亮度", 1.9, 3.6],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.3, sfx: "swoosh-bright", params: {} },
        iconStickers: [
          {
            id: "ic_v_bolt",
            icon: "solid-bolt",
            x: 0.5,
            y: 0.25,
            size: 0.11,
            color: "#e63946",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pulse",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_ratio",
            template: "kpi-counter",
            kicker: "STEP 02 · 瑞利散射 I ∝ 1 / λ⁴",
            items: [{ label: "蓝光散射强度约为红光的", value: 5.9, unit: "倍", highlight: true, detail: "(700 ÷ 450)⁴ ≈ 5.86" }],
            anchor: "center",
            sfx: "sub-drop",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "正午 vs 日落竖向对比",
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(4.2, [
          ["那为什么日落反而变成红橙色？", 0.08, 1.8],
          ["因为斜穿厚大气，蓝光半路就被散射光了", 1.8, 4.2],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-up", durationSec: 0.3, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_sun",
            icon: "sun",
            x: 0.26,
            y: 0.21,
            size: 0.08,
            color: "#2563eb",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pop",
            from: { pct: 0.08 },
            to: { pct: 0.96 },
          },
          {
            id: "ic_sunset",
            icon: "sunset",
            x: 0.74,
            y: 0.21,
            size: 0.08,
            color: "#e63946",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pop",
            from: { pct: 0.22 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: "正午蓝天 vs 落日余晖",
            columns: ["正午", "日落"],
            items: [
              { label: "光程短", detail: "阳光近乎直射", side: "left" },
              { label: "蓝光满天散射", detail: "仰头全是蓝光", side: "left", highlight: true },
              { label: "光程暴增", detail: "斜穿厚厚大气层", side: "right" },
              { label: "只剩红橙光", detail: "蓝光半路耗尽", side: "right", highlight: true },
            ],
            anchor: "center",
            sfx: "slide-glide",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: "三句话带走结论",
        leadSec: 0.05,
        tailSec: 0.3,
        voice: voice(3.6, [
          ["记住三句话：蓝光波长短、散射强六倍、人眼更敏感", 0.08, 3.6],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_v_done", sfx: "success-chord", at: { sec: 2.2 }, volume: 0.55 },
        ],
        motionCards: [
          {
            id: "mc_takeaway",
            template: "bullet-list",
            kicker: "15 秒记牢",
            title: "为什么天空是蓝色的？",
            listStyle: "check",
            items: [
              { label: "短波优先散射", detail: "蓝光 450nm 散射强度 ≈ 红光 5.9 倍", highlight: true },
              { label: "人眼对紫光不敏感", detail: "紫光更短但视锥细胞接收弱" },
              { label: "日落光程更长", detail: "蓝光耗尽后只剩红橙色直达视野" },
            ],
            anchor: "center",
            sfx: "pop-soft",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.42,
        fadeSec: 0.6,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 5. 课程教程 · 录屏聚焦套件示例模板：5 场有声（保持 S01–S04 验收坐标 + 全链路 DSP 音效 + 图标 + S05 实操避坑）
 * ---------------------------------------------------------------------------------------------- */
export function createCourseTutorialProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-course-tutorial", title: "课程教程示例模板：用 pandas 读取与清洗 CSV", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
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
        transitionOut: { asset: "asset://official/transition-zoom-fade", durationSec: 0.38, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_term",
            icon: "terminal",
            x: 0.86,
            y: 0.22,
            size: 0.08,
            color: "#a8c7fa",
            bgColor: "theme-surface",
            bgShape: "rounded",
            animation: "pop",
            sfx: "pop-soft",
            from: { pct: 0.12 },
            to: { pct: 0.95 },
          },
        ],
        motionCards: [
          {
            id: "mc_chapter",
            template: "chapter-card",
            icon: "code",
            kicker: "第 3 课 · PYTHON 数据分析",
            title: "用 pandas 读取 CSV 文件",
            subtitle: "三行代码完成数据加载、预览、排雷与清洗",
            anchor: "center",
            sfx: "reveal-shimmer",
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
        sfxEvents: [
          { id: "sfx_c_zoom", sfx: "focus-lock", at: { sec: 1.65 }, volume: 0.6 },
          { id: "sfx_c_click", sfx: "click-soft", at: { sec: 2.5 }, volume: 0.65 },
        ],
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.38, sfx: "slide-glide", params: {} },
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
            sfx: "typewriter-key",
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
        sfxEvents: [
          { id: "sfx_pen_nan", sfx: "marker-swipe", at: { sec: 2.05 }, volume: 0.65 },
          { id: "sfx_mag_lock", sfx: "focus-lock", at: { sec: 2.72 }, volume: 0.6 },
        ],
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.38, sfx: "whoosh-soft", params: {} },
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
            sfx: "data-blip",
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
        title: "本课小结 + 手绘箭头",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.2, [
          ["总结一下本课的三个要点", 0.1, 1.8],
          ["第二条是最容易踩坑的地方", 1.8, 4.2],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_arr", sfx: "marker-swipe", at: { sec: 1.92 }, volume: 0.65 },
        ],
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.35, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_check",
            icon: "badge-check",
            x: 0.87,
            y: 0.2,
            size: 0.08,
            color: "#81c995",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pop",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_summary",
            template: "bullet-list",
            title: "本课要点",
            listStyle: "check",
            items: [
              { label: "pd.read_csv() 读取文件", detail: "返回 DataFrame" },
              { label: "先用 head() 检查缺失值", detail: "NaN 会影响后续计算", highlight: true },
              { label: "shape 确认行列数量", detail: "行数 × 列数" },
            ],
            anchor: "center",
            sfx: "pop-soft",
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
      {
        id: "S05",
        title: "实战加餐：一行代码清理 NaN",
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(4.2, [
          ["发现缺失值后，用 fillna 或 dropna 一行就能安全清洗", 0.1, 2.5],
          ["下一课我们直接做分组聚合分析", 2.5, 4.2],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_course_end", sfx: "success-chord", at: { sec: 2.55 }, volume: 0.55 },
        ],
        motionCards: [
          {
            id: "mc_clean_code",
            template: "code-card",
            title: "clean_missing.py",
            subtitle: "缺失值安全处理",
            body: [
              'print(df.isna().sum())          # 定位每列缺失数',
              'df["销售额"] = df["销售额"].fillna(0)  # 填充默认值',
              'print("清洗完成，可安全聚合！")',
            ].join("\n"),
            anchor: "center",
            sfx: "typewriter-key",
            from: { pct: 0 },
            to: { sec: 2.45 },
          },
          {
            id: "mc_outro",
            template: "kinetic-callout",
            kicker: "LESSON 03 COMPLETE",
            title: "先看数据，再写计算",
            subtitle: "下一课：groupby 分组聚合与透视表",
            anchor: "center",
            from: { sec: 2.48 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.15,
        openGain: 0.36,
        fadeSec: 0.6,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/* ------------------------------------------------------------------------------------------------
 * 6. 实拍 / 口播精剪（含 NG 剔除推荐流程）· 5 场有声示例模板：
 *    3 秒钩子 → 三路预处理去 NG → 1.15× 景别推镜藏剪口 → B-roll/聚光灯盖剪口 → 音频质检交付
 * ---------------------------------------------------------------------------------------------- */
export function createTalkingHeadProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "tpl-talking-head",
      title: "实拍口播精剪示例模板：去 NG 气口、跳切推镜与 B-roll 叠画",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: MAPLESS,
    theme: "asset://official/theme-gemini-obsidian",
    effects: [
      { asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.08, spacing: 72 } },
      { asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.28 } },
    ],
    scenes: [
      {
        id: "S01",
        title: "3 秒黄金钩子（已掐片头试音/气口）",
        leadSec: 0.08,
        tailSec: 0.16,
        voice: voice(3.4, [
          ["30 分钟带口误和 NG 的实拍口播，怎样 3 分钟精剪成片？", 0.08, 3.4],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-slide-left", durationSec: 0.3, sfx: "whoosh-fast", params: {} },
        iconStickers: [
          {
            id: "ic_th_mic",
            icon: "mic",
            x: 0.87,
            y: 0.19,
            size: 0.08,
            color: "#a8c7fa",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "float",
            sfx: "pop-soft",
            from: { pct: 0.08 },
            to: { pct: 0.96 },
          },
          {
            id: "ic_th_scissors",
            icon: "scissors",
            x: 0.13,
            y: 0.19,
            size: 0.072,
            color: "#fdd663",
            bgColor: "theme-surface",
            bgShape: "rounded",
            animation: "pop",
            from: { pct: 0.18 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_th_hook",
            template: "kinetic-callout",
            kicker: "实拍 / 口播精剪 SOP · 01",
            title: "废片 30 分钟 → 精剪 3 分钟",
            subtitle: "自动去 NG · 剔长气口 · 推镜藏剪口 · 音画同帧质检",
            anchor: "center",
            sfx: "boom-hit",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_th_speaker",
            template: "lower-third",
            kicker: "主讲人",
            title: "A-Roll 口播主轨 · 16:9 实拍范式",
            subtitle: "替换 videoClips[].file 即可直读工作目录原片 MP4",
            anchor: "lower-third",
            sfx: "pop-soft",
            from: { sec: 0.8 },
            to: { pct: 0.96 },
          },
        ],
      },
      {
        id: "S02",
        title: "Step 1：三路预处理与 NG 识别剔除",
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.2, [
          ["严禁盲听 30 分钟长片，先并行探测、转录文字稿并快扫气口", 0.08, 2.7],
          ["遇到口误重录的 NG 句，直接保留同句最后一遍最顺畅的 Take", 2.7, 5.2],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_th_circle", sfx: "marker-swipe", at: { sec: 2.75 }, volume: 0.65 },
        ],
        transitionOut: { asset: "asset://official/transition-wipe-left", durationSec: 0.34, sfx: "swoosh-bright", params: { accentColor: "#a8c7fa" } },
        motionCards: [
          {
            id: "mc_th_sop",
            template: "flow-steps",
            kicker: "NG 剔除推荐流水线",
            title: "文字驱动去废片 4 步法",
            subtitle: "1 轮读完 compactScript 即可定剪，前后各留 0.08–0.12s 自然气口",
            items: [
              { label: "1. media_probe", detail: "确认画幅、帧率与音轨" },
              { label: "2. media_transcribe", detail: "拿带词级时间戳文字稿" },
              { label: "3. detect_silences", detail: "秒扫 0.45s+ 长气口空洞" },
              { label: "4. 语义去重删 NG", detail: "同句重说只留最后一遍 Take", highlight: true },
            ],
            anchor: "center",
            sfx: "data-blip",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
          {
            id: "mc_th_pen",
            template: "pen-annotate",
            penShape: "box",
            points: [
              { x: 0.69, y: 0.42 },
              { x: 0.91, y: 0.67 },
            ],
            accentColor: "#fdd663",
            anchor: "center",
            from: { sec: 2.7 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S03",
        title: "Step 2：藏剪口绝招 #1 — 1.15× 景别推镜跳切",
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.2, [
          ["剪掉 NG 后最怕同景别硬切跳帧", 0.08, 2.2],
          ["开启 autoJumpCutZoom 1.15 与 35ms 音频淡化，剪口瞬间隐形", 2.2, 5.2],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-focus-zoom",
            enabled: true,
            params: { x: 0.68, y: 0.5, zoom: 1.18, easeSec: 0.22 },
            from: { sec: 2.3 },
            to: { sec: 4.9 },
          },
        ],
        sfxEvents: [
          { id: "sfx_th_zoom", sfx: "focus-lock", at: { sec: 2.3 }, volume: 0.55 },
        ],
        transitionOut: { asset: "asset://official/transition-whip-pan", durationSec: 0.32, sfx: "whip-pan", params: { direction: "left" } },
        motionCards: [
          {
            id: "mc_th_jumpcut",
            template: "compare-split",
            title: "NG 剪口处理：硬切跳帧 vs 景别跳切",
            subtitle: "调用 assemble_talking_head_cut 一次生成全部跳剪段",
            columns: ["直接硬切（易跳帧）", "推荐方案（无缝藏剪口）"],
            items: [
              { label: "同景别 1.0× 硬拼", detail: "人头瞬移、观感生硬", side: "left" },
              { label: "音频零淡化切口", detail: "容易出现底噪咔哒爆音", side: "left" },
              { label: "1.0× ↔ 1.15× 交替", detail: "景别变化自然遮掩跳剪", side: "right", highlight: true },
              { label: "35ms 音频交叉淡化", detail: "audioCrossfadeSec 消除爆音", side: "right", highlight: true },
            ],
            anchor: "center",
            sfx: "slide-glide",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: "Step 3：藏剪口绝招 #2 — B-Roll / 聚光灯 / 大数字盖剪口",
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.0, [
          ["遇到大幅度删改的 NG 拼接点，直接用 B-Roll 或数据卡盖住画面", 0.08, 2.7],
          ["人声照常 J-cut 衔接，节奏紧凑的同时信息密度翻倍", 2.7, 5.0],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.34, sfx: "whoosh-soft", params: {} },
        iconStickers: [
          {
            id: "ic_th_layers",
            icon: "layers",
            x: 0.87,
            y: 0.19,
            size: 0.075,
            color: "#81c995",
            bgColor: "theme-surface",
            bgShape: "pill",
            label: "B-Roll 盖剪口",
            animation: "pop",
            sfx: "pop-soft",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_th_kpi",
            template: "kpi-counter",
            kicker: "实测口播精剪效率",
            title: "用 B-Roll、聚光灯与大数字打破视觉疲劳",
            items: [
              { label: "原始粗片时长", value: 30, unit: "min", detail: "含 NG / 卡顿 / 长气口" },
              { label: "去 NG 精剪成片", value: 3.2, unit: "min", highlight: true, detail: "只保留最佳 Take" },
              { label: "节奏提纯率", value: 89, unit: "%", detail: "信息密度显著提升" },
            ],
            footnote: "搭配 upsert_image_clip (zIndex=10) 或 callout-spotlight 覆盖大剪口",
            anchor: "center",
            sfx: "tick-counter",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: "Step 4：质检与交付铁律",
        leadSec: 0.08,
        tailSec: 0.35,
        voice: voice(4.6, [
          ["交付人类审片前必走三步质检：听音体检、短片抽检、响度混音", 0.08, 2.7],
          ["所有改动自动进撤销栈，人类满意后一键硬件导出", 2.7, 4.6],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_th_done", sfx: "success-chord", at: { sec: 2.75 }, volume: 0.55 },
        ],
        iconStickers: [
          {
            id: "ic_th_ok",
            icon: "badge-check",
            x: 0.87,
            y: 0.19,
            size: 0.08,
            color: "#81c995",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pop",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_th_qc",
            template: "bullet-list",
            kicker: "DELIVERY CHECKLIST",
            title: "口播成片交付前 3 步质检",
            listStyle: "check",
            items: [
              { label: "audio_qc_check 音频体检", detail: "排查削波、1.2–2.2kHz 哨音与残留长静音", highlight: true },
              { label: "render_preview_clip 抽检跳剪点", detail: "核对口型同步、1.15× 推镜与字幕折行" },
              { label: "-14 LUFS + BGM 自动压低导出", detail: "duckGain 0.16 保证人声清晰通透" },
            ],
            anchor: "center",
            sfx: "pop-soft",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.4,
        fadeSec: 0.7,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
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
  "template-talking-head": createTalkingHeadProject,
  "template-fast-cut-launch": createFastCutLaunchProject,
};

export function createProjectFromTemplate(templateIdOrUri: string): MappieProject | null {
  const id = templateIdOrUri.replace(/^asset:\/\/official\//i, "").replace(/@.*$/, "").toLowerCase();
  const factory = OFFICIAL_TEMPLATE_FACTORIES[id];
  return factory ? factory() : null;
}
