import { MappieProjectSchema, type MappieProject } from "./index.js";
import { createAiScienceDemoProject, createBlankStudioProject, createChinaStarterProject } from "./starter.js";
import { createFastCutLaunchProject } from "./presets-fast-cut.js";
import { joinNarration, localePicker, normalizeTemplateLocale, type TemplateOptions } from "./template-locale.js";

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
    narration: joinNarration(captions.map((c) => c[0])),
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
export function createDataExplainerProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-data-explainer", title: L("财经数据解读示例模板：一杯咖啡里的通胀账本", "Data Explainer Template: The Inflation Ledger in a Cup of Coffee"), fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-editorial-paper",
    effects: [{ asset: "asset://official/effect-paper-texture", enabled: true, params: { tone: "#f3efe6", grain: 0.45 } }],
    scenes: [
      {
        id: "S01",
        title: L("开篇引入", "Opening"),
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.4, [
          [L("一杯 32.5 元的拿铁里，藏着过去十年的商业账本", "A ¥32.5 latte holds a decade of business math"), 0.12, 3.4],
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
            kicker: L("财经数据解读 · 01", "DATA EXPLAINER · 01"),
            title: L("一杯咖啡里的通胀账本", "The Inflation Ledger in a Cup"),
            subtitle: L("KPI · 成本占比 · 十年趋势 · 商业模式一次看透（示例数据）", "KPIs · cost mix · 10-year trend · business models (sample data)"),
            anchor: "center",
            sfx: "paper-flip",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: L("关键指标 + 手绘圈重点", "Key metrics + pen circle"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          [L("先看三个核心数字：均价上涨近两成", "Three numbers first: prices are up nearly 20%"), 0.1, 2.2],
          [L("但真正惊人的是连锁门店突破两万一千家", "But the real shock: chains passed 21,000 stores"), 2.2, 4.8],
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
            title: L("2024 年关键指标", "Key Metrics 2024"),
            items: [
              { label: L("拿铁均价", "Avg. latte price"), value: 32.5, unit: L("元", "CNY"), detail: L("+18.4% 较 2019", "+18.4% vs 2019") },
              { label: L("连锁门店数", "Chain stores"), value: 21800, unit: L("家", ""), detail: L("+6,200 家", "+6,200 stores"), highlight: true },
              { label: L("平均毛利率", "Avg. gross margin"), value: 61.2, unit: "%", detail: L("−3.1 个百分点", "−3.1 pts") },
            ],
            footnote: L("数据来源：示例数据，仅用于模板演示", "Source: sample data, for template demo only"),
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
        title: L("成本结构拆解（甜甜圈图）", "Cost breakdown (donut)"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          [L("把这 32.5 元切开看：咖啡豆和鲜奶只占不到四分之一", "Slice the ¥32.5 open: beans and milk are under a quarter"), 0.1, 2.5],
          [L("真正的大头，是商圈房租与人工成本", "The big slice is prime-location rent and labor"), 2.5, 4.8],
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
            label: L("单杯拆解", "Per cup"),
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
            kicker: L("成本结构 · 32.5 元 / 杯", "COST MIX · ¥32.5 / CUP"),
            title: L("一杯拿铁的钱都花在哪了？", "Where does a latte's money go?"),
            unit: "%",
            items: [
              { label: L("房租与人工", "Rent & labor"), value: 42, highlight: true, detail: L("一线商圈核心支出", "Core cost in prime districts") },
              { label: L("咖啡豆与鲜奶", "Beans & milk"), value: 24, detail: L("原材料与包材", "Ingredients & packaging") },
              { label: L("营销与平台扣点", "Marketing & platform fees"), value: 19, detail: L("外卖补贴与投放", "Delivery subsidies & ads") },
              { label: L("税前净利", "Pre-tax profit"), value: 15, detail: L("规模化摊薄结果", "Spread thin by scale") },
            ],
            footnote: L("数据来源：示例测算，仅用于模板演示", "Source: sample estimate, for template demo only"),
            anchor: "center",
            sfx: "chart-rise",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: L("十年走势 + 拐点局部推镜", "10-year trend + focus zoom"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.2, [
          [L("拉长到十年看，价格几乎每年稳步上移", "Over ten years, prices climbed almost every year"), 0.1, 2.3],
          [L("聚焦 2022 年：国际生豆暴涨拉出最陡的一段斜率", "Zoom into 2022: a coffee-bean spike drew the steepest slope"), 2.3, 5.2],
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
            title: L("拿铁均价走势 2015—2024", "Avg. Latte Price 2015–2024"),
            subtitle: L("一线城市连锁门店中杯拿铁", "Medium latte at tier-1 city chains"),
            unit: L("元", "CNY"),
            items: [
              { label: "2015", value: 24.0 },
              { label: "2016", value: 24.5 },
              { label: "2017", value: 25.2 },
              { label: "2018", value: 26.0 },
              { label: "2019", value: 27.4 },
              { label: "2020", value: 27.6, highlight: true, detail: L("疫情冲击，涨幅放缓", "Pandemic slowed the rise") },
              { label: "2021", value: 28.9 },
              { label: "2022", value: 31.2, highlight: true, detail: L("原料成本大涨", "Ingredient costs surged") },
              { label: "2023", value: 31.9 },
              { label: "2024", value: 32.5 },
            ],
            footnote: L("数据来源：示例数据，仅用于模板演示", "Source: sample data, for template demo only"),
            anchor: "center",
            sfx: "chart-rise",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: L("两种增长逻辑 + 结论冲击", "Two growth models + punchline"),
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.8, [
          [L("连锁品牌靠规模压成本，精品小店靠体验卖溢价", "Chains win on scale; specialty shops sell the experience"), 0.1, 3.3],
          [L("同样卖咖啡，本质上是两门完全不同的生意", "Same coffee, two completely different businesses"), 3.3, 5.8],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_end_hit", sfx: "boom-hit", at: { sec: 3.4 }, volume: 0.55 },
        ],
        motionCards: [
          {
            id: "mc_compare",
            template: "compare-split",
            title: L("连锁 vs 精品：两种增长逻辑", "Chain vs Specialty: Two Growth Models"),
            subtitle: L("同样卖咖啡，赚的是完全不同的钱", "Same coffee, very different money"),
            columns: [L("连锁品牌", "Chains"), L("精品独立店", "Specialty shops")],
            items: [
              { label: L("规模化采购", "Bulk sourcing"), detail: L("单杯原料成本更低", "Lower cost per cup"), side: "left" },
              { label: L("标准化出品", "Standardized output"), detail: L("3 分钟内极速出杯", "Served in under 3 min"), side: "left" },
              { label: L("低价引流", "Low-price traffic"), detail: L("券后价 9.9 元起", "From ¥9.9 with coupons"), side: "left", highlight: true },
              { label: L("单品溢价", "Premium pricing"), detail: L("手冲单价 40 元以上", "Pour-overs at ¥40+"), side: "right", highlight: true },
              { label: L("空间体验", "Third-place space"), detail: L("第三空间停留时长", "Longer dwell time"), side: "right" },
              { label: L("社群复购", "Community loyalty"), detail: L("熟客贡献多数营收", "Regulars drive most revenue"), side: "right" },
            ],
            footnote: L("示例内容，仅用于模板演示", "Sample content, for template demo only"),
            anchor: "center",
            sfx: "slide-glide",
            from: { pct: 0.02 },
            to: { sec: 3.35 },
          },
          {
            id: "mc_punchline",
            template: "kinetic-callout",
            kicker: L("核心结论", "THE TAKEAWAY"),
            title: L("规模吃透效率 · 体验收割溢价", "Scale wins efficiency · Experience wins margin"),
            subtitle: L("定价权的背后，永远是成本结构的选择", "Pricing power is always a cost-structure choice"),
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
export function createPaperBreakdownProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-paper-breakdown", title: L("论文拆解示例模板：Attention Is All You Need", "Paper Breakdown Template: Attention Is All You Need"), fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-blackboard-math",
    effects: [
      { asset: "asset://official/effect-aurora-gradient", enabled: true, params: { colorA: "#58c4dd", colorB: "#f4d35e", colorC: "#83c167", intensity: 0.34, speed: 0.08 } },
      { asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.32 } },
    ],
    scenes: [
      {
        id: "S01",
        title: L("论文封面 + 导读条", "Paper cover + intro bar"),
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(3.6, [
          [L("今天用四张卡片，拆透改变深度学习格局的奠基论文", "Four cards to unpack the paper that reshaped deep learning"), 0.12, 3.6],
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
            subtitle: L("Vaswani et al. · NeurIPS 2017 · 现代大模型的架构起点", "Vaswani et al. · NeurIPS 2017 · where modern LLMs began"),
            anchor: "center",
            sfx: "reveal-shimmer",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_meta_bar",
            template: "lower-third",
            kicker: L("引用量 140,000+", "140,000+ CITATIONS"),
            title: "Google Brain & Google Research",
            subtitle: L("arXiv:1706.03762 · Transformer 原始论文", "arXiv:1706.03762 · the original Transformer paper"),
            anchor: "lower-third",
            sfx: "pop-soft",
            from: { sec: 0.85 },
            to: { pct: 0.96 },
          },
        ],
      },
      {
        id: "S02",
        title: L("摘要荧光笔精读", "Abstract highlight"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.0, [
          [L("摘要里最锋利的一句宣言", "The sharpest line in the abstract:"), 0.1, 1.9],
          [L("完全基于注意力机制，彻底抛弃循环与卷积", "Attention only. No recurrence, no convolutions."), 1.9, 5.0],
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
        title: L("核心公式 + 推镜下划线", "Core formula + zoom underline"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.4, [
          [L("整篇论文的心脏只有这一行公式：缩放点积注意力", "The paper's heart is one line: scaled dot-product attention"), 0.1, 2.5],
          [L("关键在于除以根号 dk，防止内积过大让梯度消失", "Dividing by √dk keeps large dot products from killing gradients"), 2.5, 5.4],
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
              { label: "Q · Kᵀ", detail: L("查询与键的相似度", "Query–key similarity") },
              { label: "÷ √d_k", detail: L("防止 softmax 饱和", "Keeps softmax unsaturated") },
              { label: "· V", detail: L("按权重汇聚信息", "Weighted sum of values") },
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
        title: L("实验结果数据表（Table 2）", "Results table (Table 2)"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.8, [
          [L("在 WMT 2014 英德翻译基准上，Transformer Big 刷出 28.4 BLEU", "On WMT 2014 EN-DE, Transformer Big hit 28.4 BLEU"), 0.1, 2.7],
          [L("同时训练算力成本只有以往卷积模型的几分之一", "At a fraction of earlier models' training compute"), 2.7, 4.8],
        ]),
        camera: STATIC_CAMERA,
        transitionOut: { asset: "asset://official/transition-crossfade", durationSec: 0.36, sfx: "whoosh-soft", params: {} },
        motionCards: [
          {
            id: "mc_table_wmt",
            template: "data-table",
            kicker: "TABLE 2 · WMT 2014 EN-DE",
            title: L("效果登顶，训练算力反而大幅下降", "Best scores, far less training compute"),
            columns: [L("模型架构", "Model"), "EN-DE BLEU", "EN-FR BLEU", L("训练 FLOPs", "Training FLOPs")],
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
        title: L("RNN vs Transformer 终极对比", "RNN vs Transformer"),
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(5.0, [
          [L("和循环网络相比，Transformer 把最长依赖路径缩短到 O(1)", "Versus RNNs, Transformers cut the longest path to O(1)"), 0.1, 2.8],
          [L("这才真正释放了现代 GPU 的大规模并行算力", "That finally unleashed massive GPU parallelism"), 2.8, 5.0],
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
            title: L("为什么 Transformer 能引爆大模型时代？", "Why did Transformers spark the LLM era?"),
            columns: ["RNN / LSTM", "Transformer"],
            items: [
              { label: L("逐步递推", "Step-by-step recurrence"), detail: L("第 t 步必须等第 t−1 步", "Step t waits for step t−1"), side: "left" },
              { label: L("最长路径 O(n)", "Longest path O(n)"), detail: L("长距离语义易衰减", "Long-range meaning fades"), side: "left" },
              { label: L("难以并行", "Hard to parallelize"), detail: L("GPU 算力利用率受限", "GPUs sit underused"), side: "left" },
              { label: L("全序列并算", "Whole sequence at once"), detail: L("一次矩阵乘法完成", "One matrix multiply"), side: "right" },
              { label: L("最长路径 O(1)", "Longest path O(1)"), detail: L("任意两词直接建连", "Any two tokens connect directly"), side: "right", highlight: true },
              { label: "Scaling Laws", detail: L("万卡集群线性扩展", "Scales to 10k-GPU clusters"), side: "right", highlight: true },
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
export function createVerticalKnowledgeProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-vertical-knowledge", title: L("竖屏知识示例模板：天空为什么是蓝色的", "Vertical Explainer Template: Why Is the Sky Blue?"), fps: 30, aspect: "9:16", resolution: [1080, 1920], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-swiss-mono",
    effects: [],
    scenes: [
      {
        id: "S01",
        title: L("3 秒强冲击钩子", "3-second hook"),
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(2.8, [
          [L("天空为什么是蓝色的，而不是紫色的？", "Why is the sky blue, not violet?"), 0.08, 2.8],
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
            kicker: L("15 秒硬核物理 · 01", "15-SECOND PHYSICS · 01"),
            title: L("天空为什么是蓝的？", "Why is the sky blue?"),
            subtitle: L("秘密藏在「瑞利散射」与波长的四次方里", "The secret: Rayleigh scattering and wavelength⁴"),
            anchor: "center",
            sfx: "boom-hit",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: L("红光 vs 蓝光波长 + 手绘圈", "Red vs blue wavelength + pen circle"),
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          [L("阳光里既有红光也有蓝光", "Sunlight carries both red and blue"), 0.08, 1.7],
          [L("但蓝光的波长短了一大截", "But blue's wavelength is much shorter"), 1.7, 3.6],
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
            kicker: L("STEP 01 · 可见光波长", "STEP 01 · VISIBLE WAVELENGTHS"),
            title: L("蓝光波长更短", "Blue is shorter"),
            items: [
              { label: L("红光波长", "Red light"), value: 700, unit: "nm", detail: L("长波 · 穿透强", "Long wave · travels far") },
              { label: L("蓝光波长", "Blue light"), value: 450, unit: "nm", highlight: true, detail: L("短波 · 极易散射", "Short wave · scatters easily") },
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
              { x: 0.095, y: 0.463 },
              { x: 0.49, y: 0.607 },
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
        title: L("四次方定律爆发数字", "Fourth-power law number"),
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(3.6, [
          [L("散射强度与波长的四次方成反比", "Scattering goes as 1 / wavelength⁴"), 0.08, 1.9],
          [L("蓝光被大气散射出接近红光六倍的亮度", "So air scatters blue almost six times more than red"), 1.9, 3.6],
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
            kicker: L("STEP 02 · 瑞利散射 I ∝ 1 / λ⁴", "STEP 02 · RAYLEIGH I ∝ 1 / λ⁴"),
            items: [{ label: L("蓝光散射强度约为红光的", "Blue scatters more than red by"), value: 5.9, unit: L("倍", "×"), highlight: true, detail: "(700 ÷ 450)⁴ ≈ 5.86" }],
            anchor: "center",
            sfx: "sub-drop",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S04",
        title: L("正午 vs 日落竖向对比", "Noon vs sunset comparison"),
        leadSec: 0.05,
        tailSec: 0.15,
        voice: voice(4.2, [
          [L("那为什么日落反而变成红橙色？", "So why are sunsets red and orange?"), 0.08, 1.8],
          [L("因为斜穿厚大气，蓝光半路就被散射光了", "Light slants through thick air and blue scatters away"), 1.8, 4.2],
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
            title: L("正午蓝天 vs 落日余晖", "Noon Blue vs Sunset Glow"),
            columns: [L("正午", "Noon"), L("日落", "Sunset")],
            items: [
              { label: L("光程短", "Short light path"), detail: L("阳光近乎直射", "Sun nearly overhead"), side: "left" },
              { label: L("蓝光满天散射", "Blue fills the sky"), detail: L("仰头全是蓝光", "Blue wherever you look"), side: "left", highlight: true },
              { label: L("光程暴增", "Much longer path"), detail: L("斜穿厚厚大气层", "Slanting through thick air"), side: "right" },
              { label: L("只剩红橙光", "Only red-orange left"), detail: L("蓝光半路耗尽", "Blue is used up en route"), side: "right", highlight: true },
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
        title: L("三句话带走结论", "Three-line takeaway"),
        leadSec: 0.05,
        tailSec: 0.3,
        voice: voice(3.6, [
          [L("记住三句话：蓝光波长短、散射强六倍、人眼更敏感", "Remember: shorter waves, 6× more scattering, eyes favor blue"), 0.08, 3.6],
        ]),
        camera: STATIC_CAMERA,
        sfxEvents: [
          { id: "sfx_v_done", sfx: "success-chord", at: { sec: 2.2 }, volume: 0.55 },
        ],
        motionCards: [
          {
            id: "mc_takeaway",
            template: "bullet-list",
            kicker: L("15 秒记牢", "REMEMBER IN 15S"),
            title: L("为什么天空是蓝色的？", "Why is the sky blue?"),
            listStyle: "check",
            items: [
              { label: L("短波优先散射", "Short waves scatter first"), detail: L("蓝光 450nm 散射强度 ≈ 红光 5.9 倍", "Blue 450nm scatters ≈ 5.9× more than red"), highlight: true },
              { label: L("人眼对紫光不敏感", "Eyes barely see violet"), detail: L("紫光更短但视锥细胞接收弱", "Violet is shorter, but cones respond weakly") },
              { label: L("日落光程更长", "Sunset light travels farther"), detail: L("蓝光耗尽后只剩红橙色直达视野", "Blue runs out; red-orange reaches your eyes") },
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
export function createCourseTutorialProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "tpl-course-tutorial", title: L("课程教程示例模板：用 pandas 读取与清洗 CSV", "Course Tutorial Template: Read & Clean a CSV with pandas"), fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
    map: MAPLESS,
    theme: "asset://official/theme-gemini-obsidian",
    effects: [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.1, spacing: 64 } }],
    scenes: [
      {
        id: "S01",
        title: L("课程开场", "Course intro"),
        leadSec: 0.1,
        tailSec: 0.2,
        voice: voice(2.8, [[L("这一课，我们用三行代码读取一份 CSV 数据", "In this lesson, we load a CSV in three lines of code"), 0.15, 2.8]]),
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
            kicker: L("第 3 课 · PYTHON 数据分析", "LESSON 3 · PYTHON DATA ANALYSIS"),
            title: L("用 pandas 读取 CSV 文件", "Read a CSV with pandas"),
            subtitle: L("三行代码完成数据加载、预览、排雷与清洗", "Load, preview, spot problems and clean in three lines"),
            anchor: "center",
            sfx: "reveal-shimmer",
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S02",
        title: L("代码讲解：局部推镜 + 光标 + 快捷键", "Code walk-through: zoom + cursor + shortcut"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(6.2, [
          [L("先导入 pandas，然后重点看第三行", "Import pandas, then focus on line three"), 0.1, 2.1],
          [L("read_csv 一步把文件读成 DataFrame", "read_csv turns the file into a DataFrame"), 2.1, 4.4],
          [L("按 Shift + Enter 运行当前单元格", "Press Shift + Enter to run the cell"), 4.4, 6.2],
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
              { x: 0.41, y: 0.43, click: true, label: L("read_csv：读取文件", "read_csv: load the file") },
            ],
            anchor: "center",
            from: { sec: 1.35 },
            to: { sec: 4.6 },
          },
          {
            id: "mc_keys",
            template: "keystroke-badge",
            kicker: "Jupyter",
            title: L("运行当前单元格", "Run the current cell"),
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
        title: L("数据预览：放大镜 + 手绘圈画", "Data preview: magnifier + pen circle"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(5.4, [
          [L("head() 预览前五行数据", "head() previews the first five rows"), 0.1, 2.0],
          [L("注意这里有一个缺失值 NaN", "Notice the missing value here: NaN"), 2.0, 5.4],
        ]),
        camera: STATIC_CAMERA,
        effects: [
          {
            asset: "asset://official/effect-magnifier",
            enabled: true,
            params: { x: 0.68, y: 0.479, zoom: 2.6, radius: 0.13, lensX: 0.86, lensY: 0.22, label: L("缺失值 NaN", "Missing: NaN") },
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
            columns: [L("日期", "Date"), L("门店", "Store"), L("销售额", "Sales"), L("备注", "Note")],
            items: [
              { label: "2024-01-01", cells: [L("上海", "Shanghai"), "12,480", "—"] },
              { label: "2024-01-02", cells: [L("北京", "Beijing"), "9,860", "—"] },
              { label: "2024-01-03", cells: [L("深圳", "Shenzhen"), "NaN", L("待补录", "To fill")], highlight: true },
              { label: "2024-01-04", cells: [L("杭州", "Hangzhou"), "11,020", "—"] },
              { label: "2024-01-05", cells: [L("成都", "Chengdu"), "8,740", "—"] },
            ],
            footnote: L("示例数据", "Sample data"),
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
        title: L("本课小结 + 手绘箭头", "Recap + pen arrow"),
        leadSec: 0.1,
        tailSec: 0.25,
        voice: voice(4.2, [
          [L("总结一下本课的三个要点", "Three key points from this lesson"), 0.1, 1.8],
          [L("第二条是最容易踩坑的地方", "The second is where most people slip"), 1.8, 4.2],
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
            title: L("本课要点", "Key Points"),
            listStyle: "check",
            items: [
              { label: L("pd.read_csv() 读取文件", "pd.read_csv() loads the file"), detail: L("返回 DataFrame", "Returns a DataFrame") },
              { label: L("先用 head() 检查缺失值", "Check for NaN with head() first"), detail: L("NaN 会影响后续计算", "NaN breaks later math"), highlight: true },
              { label: L("shape 确认行列数量", "shape confirms the size"), detail: L("行数 × 列数", "rows × columns") },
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
            title: L("重点", "Key"),
            anchor: "center",
            from: { sec: 1.9 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: L("实战加餐：一行代码清理 NaN", "Bonus: clean NaN in one line"),
        leadSec: 0.1,
        tailSec: 0.35,
        voice: voice(4.2, [
          [L("发现缺失值后，用 fillna 或 dropna 一行就能安全清洗", "Found missing values? fillna or dropna cleans them in one line"), 0.1, 2.5],
          [L("下一课我们直接做分组聚合分析", "Next lesson: grouping and aggregation"), 2.5, 4.2],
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
            subtitle: L("缺失值安全处理", "Handle missing values safely"),
            body: [
              L('print(df.isna().sum())          # 定位每列缺失数', 'print(df.isna().sum())          # count NaN per column'),
              L('df["销售额"] = df["销售额"].fillna(0)  # 填充默认值', 'df["Sales"] = df["Sales"].fillna(0)  # fill a default'),
              L('print("清洗完成，可安全聚合！")', 'print("Clean! Safe to aggregate.")'),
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
            title: L("先看数据，再写计算", "Look at the data, then compute"),
            subtitle: L("下一课：groupby 分组聚合与透视表", "Next: groupby aggregation & pivot tables"),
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
export function createTalkingHeadProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "tpl-talking-head",
      title: L("实拍口播精剪示例模板：去 NG 气口、跳切推镜与 B-roll 叠画", "Talking-Head Template: Retake Removal, Jump-Cut Zoom & B-roll"),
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
        title: L("3 秒黄金钩子（已掐片头试音/气口）", "3-second hook (pre-roll & breaths trimmed)"),
        leadSec: 0.08,
        tailSec: 0.16,
        voice: voice(3.4, [
          [L("30 分钟带口误和 NG 的实拍口播，怎样 3 分钟精剪成片？", "30 minutes of flubs and retakes—how do you cut it to 3?"), 0.08, 3.4],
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
            kicker: L("实拍 / 口播精剪 SOP · 01", "TALKING-HEAD SOP · 01"),
            title: L("废片 30 分钟 → 精剪 3 分钟", "30 min raw → 3 min cut"),
            subtitle: L("自动去 NG · 剔长气口 · 推镜藏剪口 · 音画同帧质检", "Drop retakes · trim pauses · hide cuts · sync QC"),
            anchor: "center",
            sfx: "boom-hit",
            from: { pct: 0 },
            to: { pct: 1 },
          },
          {
            id: "mc_th_speaker",
            template: "lower-third",
            kicker: L("主讲人", "HOST"),
            title: L("A-Roll 口播主轨 · 16:9 实拍范式", "A-roll main track · 16:9 live action"),
            subtitle: L("替换 videoClips[].file 即可直读工作目录原片 MP4", "Swap videoClips[].file to use your own MP4 in place"),
            anchor: "lower-third",
            sfx: "pop-soft",
            from: { sec: 0.8 },
            to: { pct: 0.96 },
          },
        ],
      },
      {
        id: "S02",
        title: L("Step 1：三路预处理与 NG 识别剔除", "Step 1: three-way prep & retake removal"),
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.2, [
          [L("严禁盲听 30 分钟长片，先并行探测、转录文字稿并快扫气口", "Never scrub 30 minutes blind: probe, transcribe and scan pauses in parallel"), 0.08, 2.7],
          [L("遇到口误重录的 NG 句，直接保留同句最后一遍最顺畅的 Take", "When a line is retaken, keep the last, smoothest take"), 2.7, 5.2],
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
            kicker: L("NG 剔除推荐流水线", "RETAKE REMOVAL PIPELINE"),
            title: L("文字驱动去废片 4 步法", "4-Step Transcript-Driven Cut"),
            subtitle: L("1 轮读完 compactScript 即可定剪，前后各留 0.08–0.12s 自然气口", "Read compactScript once to decide cuts; keep 0.08–0.12s of breath"),
            items: [
              { label: "1. media_probe", detail: L("确认画幅、帧率与音轨", "Check frame, fps & audio") },
              { label: "2. media_transcribe", detail: L("拿带词级时间戳文字稿", "Word-timed transcript") },
              { label: "3. detect_silences", detail: L("秒扫 0.45s+ 长气口空洞", "Find 0.45s+ pauses in seconds") },
              { label: L("4. 语义去重删 NG", "4. Dedupe retakes"), detail: L("同句重说只留最后一遍 Take", "Keep only the last take"), highlight: true },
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
              { x: 0.668, y: 0.368 },
              { x: 0.845, y: 0.556 },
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
        title: L("Step 2：藏剪口绝招 #1 — 1.15× 景别推镜跳切", "Step 2: hide cuts #1 — 1.15× punch-in jump cut"),
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.2, [
          [L("剪掉 NG 后最怕同景别硬切跳帧", "Same-size hard cuts make the head jump"), 0.08, 2.2],
          [L("开启 autoJumpCutZoom 1.15 与 35ms 音频淡化，剪口瞬间隐形", "autoJumpCutZoom 1.15 plus a 35ms audio fade makes cuts vanish"), 2.2, 5.2],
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
            title: L("NG 剪口处理：硬切跳帧 vs 景别跳切", "Hard Cut vs Punch-In Jump Cut"),
            subtitle: L("调用 assemble_talking_head_cut 一次生成全部跳剪段", "assemble_talking_head_cut builds every segment in one call"),
            columns: [L("直接硬切（易跳帧）", "Hard cut (jumpy)"), L("推荐方案（无缝藏剪口）", "Recommended (seamless)")],
            items: [
              { label: L("同景别 1.0× 硬拼", "Same 1.0× framing"), detail: L("人头瞬移、观感生硬", "Head teleports, feels harsh"), side: "left" },
              { label: L("音频零淡化切口", "No audio fade"), detail: L("容易出现底噪咔哒爆音", "Clicks and pops at the cut"), side: "left" },
              { label: L("1.0× ↔ 1.15× 交替", "Alternate 1.0× ↔ 1.15×"), detail: L("景别变化自然遮掩跳剪", "Framing change hides the jump"), side: "right", highlight: true },
              { label: L("35ms 音频交叉淡化", "35ms audio crossfade"), detail: L("audioCrossfadeSec 消除爆音", "audioCrossfadeSec kills pops"), side: "right", highlight: true },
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
        title: L("Step 3：藏剪口绝招 #2 — B-Roll / 聚光灯 / 大数字盖剪口", "Step 3: hide cuts #2 — B-roll, spotlight & big numbers"),
        leadSec: 0.08,
        tailSec: 0.2,
        voice: voice(5.0, [
          [L("遇到大幅度删改的 NG 拼接点，直接用 B-Roll 或数据卡盖住画面", "Cover heavy edits with B-roll or a data card"), 0.08, 2.7],
          [L("人声照常 J-cut 衔接，节奏紧凑的同时信息密度翻倍", "The voice carries on as a J-cut: tighter pace, twice the information"), 2.7, 5.0],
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
            label: L("B-Roll 盖剪口", "B-roll cover"),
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
            kicker: L("实测口播精剪效率", "MEASURED EDIT EFFICIENCY"),
            title: L("用 B-Roll、聚光灯与大数字打破视觉疲劳", "Break visual fatigue with B-roll & big numbers"),
            items: [
              { label: L("原始粗片时长", "Raw footage"), value: 30, unit: "min", detail: L("含 NG / 卡顿 / 长气口", "Retakes, stalls, long pauses") },
              { label: L("去 NG 精剪成片", "Final cut"), value: 3.2, unit: "min", highlight: true, detail: L("只保留最佳 Take", "Best takes only") },
              { label: L("节奏提纯率", "Trimmed away"), value: 89, unit: "%", detail: L("信息密度显著提升", "Much denser pacing") },
            ],
            footnote: L("搭配 upsert_image_clip (zIndex=10) 或 callout-spotlight 覆盖大剪口", "Cover big cuts with upsert_image_clip (zIndex=10) or callout-spotlight"),
            anchor: "center",
            sfx: "tick-counter",
            from: { pct: 0.02 },
            to: { pct: 1 },
          },
        ],
      },
      {
        id: "S05",
        title: L("Step 4：质检与交付铁律", "Step 4: QC & delivery rules"),
        leadSec: 0.08,
        tailSec: 0.35,
        voice: voice(4.6, [
          [L("交付人类审片前必走三步质检：听音体检、短片抽检、响度混音", "Before human review, run three checks: audio QC, spot clips, loudness"), 0.08, 2.7],
          [L("所有改动自动进撤销栈，人类满意后一键硬件导出", "Every edit is undoable; once approved, export in one click"), 2.7, 4.6],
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
            title: L("口播成片交付前 3 步质检", "3 QC Checks Before Delivery"),
            listStyle: "check",
            items: [
              { label: L("audio_qc_check 音频体检", "audio_qc_check audio scan"), detail: L("排查削波、1.2–2.2kHz 哨音与残留长静音", "Clipping, 1.2–2.2kHz whistle, leftover silence"), highlight: true },
              { label: L("render_preview_clip 抽检跳剪点", "render_preview_clip spot-checks cuts"), detail: L("核对口型同步、1.15× 推镜与字幕折行", "Lip sync, 1.15× zoom & caption wraps") },
              { label: L("-14 LUFS + BGM 自动压低导出", "-14 LUFS export with BGM ducking"), detail: L("duckGain 0.16 保证人声清晰通透", "duckGain 0.16 keeps the voice clear") },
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
/**
 * Official template factories. Every factory accepts `{ locale }` ("zh" default, or "en"); the
 * history documentary template is Chinese-only and ignores it.
 */
export const OFFICIAL_TEMPLATE_FACTORIES: Readonly<Record<string, (opts?: TemplateOptions) => MappieProject>> = {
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

export function createProjectFromTemplate(templateIdOrUri: string, opts: TemplateOptions = {}): MappieProject | null {
  const id = templateIdOrUri.replace(/^asset:\/\/official\//i, "").replace(/@.*$/, "").toLowerCase();
  const factory = OFFICIAL_TEMPLATE_FACTORIES[id];
  return factory ? factory({ locale: normalizeTemplateLocale(opts.locale) }) : null;
}
