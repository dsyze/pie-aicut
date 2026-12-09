import type { AssetRecord } from "./assets.js";

export type SfxCategory =
  | "transition"
  | "ui"
  | "accent"
  | "documentary"
  | "data"
  | "glitch"
  | "comedy"
  | "foley";

/**
 * Number of deterministic variants per built-in DSP preset. Variant 0 is the canonical render;
 * repeated uses of the same preset on a timeline rotate through variants to avoid machine-gun repetition.
 */
export const SFX_VARIANT_COUNT = 3;

export type SfxSource = "builtin-dsp" | "local-file";

export const SFX_CATEGORIES: readonly SfxCategory[] = [
  "transition",
  "ui",
  "accent",
  "documentary",
  "data",
  "glitch",
  "comedy",
  "foley",
];

export function isValidSfxCategory(val: string | undefined | null): val is SfxCategory {
  if (!val) return false;
  return (SFX_CATEGORIES as readonly string[]).includes(val.trim().toLowerCase());
}

export interface SfxPresetRecord {
  id: string;
  name: string;
  nameEn: string;
  category: SfxCategory;
  durationSec: number;
  defaultVolume: number;
  description: string;
  tags: readonly string[];
  license: "CC0-1.0";
  source: "builtin-dsp";
}

export interface CustomSfxRecord {
  /** Reference ID usable directly in `sfx` fields, e.g. `asset://local/sfx-applause`. */
  id: string;
  /** Underlying local asset folder id, e.g. `sfx-applause`. */
  assetId: string;
  name: string;
  nameEn: string;
  category: SfxCategory;
  durationSec: number;
  defaultVolume: number;
  description: string;
  tags: readonly string[];
  license: string;
  /** Attribution text required by the asset license (e.g. CC-BY), if any. */
  attribution?: string;
  source: "local-file";
  /** Where the audio file came from: user import, or a pack installed from the official / community registry. */
  origin: "local" | "official" | "community";
  entry?: string;
  sizeBytes?: number;
}

export interface SfxSearchOptions {
  /** English or Chinese keywords (e.g. "转场", "弹出", "盖章", "whoosh", "pop", "drum") */
  q?: string;
  category?: string;
  source?: "all" | SfxSource;
  limit?: number;
  customSfx?: readonly CustomSfxRecord[];
}

export interface SfxSearchResultItem {
  id: string;
  name: string;
  nameEn: string;
  category: SfxCategory;
  durationSec: number;
  defaultVolume: number;
  description: string;
  license: string;
  source: SfxSource;
  origin?: "local" | "official" | "community";
  attribution?: string;
  assetId?: string;
  entry?: string;
}

/**
 * True for an installed audio-file SFX asset: a user import (`local`, tagged `local-sfx`) or a recorded
 * sample from an official / community registry pack (tagged `sfx`/`local-sfx`, or carrying `sfxCategory`).
 */
export function isLocalSfxAssetRecord(asset: AssetRecord): boolean {
  if (asset.kind !== "media" || !asset.entry || asset.installed === false) return false;
  const tags = asset.tags.map((t) => t.toLowerCase());
  if (asset.source === "local") return tags.includes("local-sfx");
  return tags.includes("sfx") || tags.includes("local-sfx") || Boolean(asset.sfxCategory);
}

/** Extract every installed audio-file SFX (user imports + registry packs) as searchable records. */
export function extractLocalSfxRecords(assets: readonly AssetRecord[]): CustomSfxRecord[] {
  const out: CustomSfxRecord[] = [];
  for (const asset of assets) {
    if (!isLocalSfxAssetRecord(asset)) continue;
    const rawCat = asset.sfxCategory?.trim().toLowerCase();
    const catFromTag = asset.tags.find((t) => isValidSfxCategory(t));
    const category: SfxCategory = isValidSfxCategory(rawCat)
      ? rawCat
      : catFromTag && isValidSfxCategory(catFromTag)
        ? (catFromTag.trim().toLowerCase() as SfxCategory)
        : "foley";
    out.push({
      id: asset.uri,
      assetId: asset.id,
      name: asset.name,
      nameEn: asset.name,
      category,
      durationSec: asset.durationSec ?? 1.0,
      defaultVolume: asset.defaultVolume ?? 0.65,
      description: asset.description || (asset.source === "local" ? "本地导入音频音效" : "音效包录音采样"),
      tags: asset.tags,
      license: asset.license || "User Local",
      ...(asset.attribution ? { attribution: asset.attribution } : {}),
      source: "local-file",
      origin: asset.source,
      entry: asset.entry,
      sizeBytes: asset.sizeBytes,
    });
  }
  return out;
}

/**
 * 85 deterministic procedural DSP sound effects shipped with Pie AICut.
 * Zero binary bloat, CC0-1.0 license, identical PCM output in Web Audio preview and FFmpeg export.
 */
export const BUILTIN_SFX_CATALOG: readonly SfxPresetRecord[] = [
  // ---- Transition (14) ----
  {
    id: "whoosh-soft",
    name: "柔顺转场风声",
    nameEn: "Soft Whoosh",
    category: "transition",
    durationSec: 0.45,
    defaultVolume: 0.55,
    description: "柔和的带通扫频气流声，适合平滑叠化、推进、柔和切场。",
    tags: ["转场", "风声", "柔和", "whoosh", "transition", "soft", "air", "sweep"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "whoosh-fast",
    name: "疾风快切",
    nameEn: "Fast Whoosh",
    category: "transition",
    durationSec: 0.24,
    defaultVolume: 0.62,
    description: "短促有力的快速掠风声，适合快节奏科普、竖屏切镜。",
    tags: ["转场", "快切", "疾风", "风声", "whoosh", "fast", "quick", "cut", "swipe"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "whoosh-deep",
    name: "电影低频扫风",
    nameEn: "Deep Cinematic Whoosh",
    category: "transition",
    durationSec: 0.68,
    defaultVolume: 0.65,
    description: "带低频厚度的电影感扫风，适合大场景、章节与地图拉远。",
    tags: ["转场", "电影", "低频", "大气", "whoosh", "deep", "cinematic", "bass"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "whip-pan",
    name: "甩镜呼啸",
    nameEn: "Whip Pan",
    category: "transition",
    durationSec: 0.28,
    defaultVolume: 0.65,
    description: "立体声左右疾甩呼啸声，完美匹配 transition-whip-pan 甩镜转场。",
    tags: ["甩镜", "转场", "高速", "whip", "pan", "transition", "fast"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "swoosh-bright",
    name: "明亮滑入",
    nameEn: "Bright Swoosh",
    category: "transition",
    durationSec: 0.34,
    defaultVolume: 0.52,
    description: "清亮轻盈的空气滑入声，适合上推、擦除或卡片进场。",
    tags: ["滑入", "轻盈", "转场", "上推", "swoosh", "bright", "slide", "wipe"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "sub-drop",
    name: "低频重击下沉",
    nameEn: "Sub Bass Drop",
    category: "transition",
    durationSec: 0.9,
    defaultVolume: 0.72,
    description: "电影级低音下潜重击，适合大转折、高能揭晓、危机爆发。",
    tags: ["重低音", "下沉", "冲击", "转折", "震撼", "sub", "drop", "bass", "impact"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "boom-hit",
    name: "电影重击",
    nameEn: "Cinematic Boom Hit",
    category: "transition",
    durationSec: 1.0,
    defaultVolume: 0.75,
    description: "瞬态撞击叠加深沉低频余韵，适合大标题落位与关键历史事件爆发。",
    tags: ["重击", "爆炸", "震撼", "爆发", "章节", "boom", "hit", "impact", "cinematic", "slam"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "riser-short",
    name: "短推升张力",
    nameEn: "Short Riser",
    category: "transition",
    durationSec: 0.85,
    defaultVolume: 0.58,
    description: "0.85 秒紧凑推升，引出接下来的反转、揭秘或大数字。",
    tags: ["推升", "悬念", "张力", "引出", "riser", "build", "tension", "swell"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "riser-cinematic",
    name: "电影长推升",
    nameEn: "Cinematic Riser",
    category: "transition",
    durationSec: 1.4,
    defaultVolume: 0.62,
    description: "1.4 秒宏大情绪推升，适合纪录片高潮前奏与章节切换前。",
    tags: ["推升", "电影", "高潮", "蓄力", "riser", "cinematic", "dramatic", "epic"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "reverse-swell",
    name: "倒放吸气拉入",
    nameEn: "Reverse Swell",
    category: "transition",
    durationSec: 0.6,
    defaultVolume: 0.56,
    description: "指数包络反向吸气音，常用于闪白转场或回忆切入。",
    tags: ["倒放", "吸气", "闪白", "转场", "reverse", "swell", "suction", "flash"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "cinematic-braam",
    name: "电影铜管低鸣",
    nameEn: "Cinematic Braam",
    category: "transition",
    durationSec: 1.35,
    defaultVolume: 0.72,
    description: "史诗预告片级低频铜管轰鸣，适合宏大开篇、大事件降临与终局揭晓。",
    tags: ["铜管", "史诗", "预告片", "电影", "低频", "震撼", "转场", "braam", "brass", "epic", "trailer", "cinematic"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "flash-hit",
    name: "闪白冲击",
    nameEn: "Flash Transition Hit",
    category: "transition",
    durationSec: 0.42,
    defaultVolume: 0.68,
    description: "明亮闪光瞬态叠加紧凑低频重击，适合闪白转场与高能节拍卡点。",
    tags: ["闪白", "冲击", "卡点", "转场", "高能", "flash", "hit", "impact", "stinger", "cut"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "air-brake",
    name: "气动急刹",
    nameEn: "Air Brake Stop",
    category: "transition",
    durationSec: 0.38,
    defaultVolume: 0.6,
    description: "干脆利落的泄压骤停气流声，适合画面急停、节奏刹车与突发转折。",
    tags: ["急刹", "刹车", "停顿", "泄压", "转场", "brake", "stop", "halt", "hiss", "air"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "portal-warp",
    name: "空间跃迁",
    nameEn: "Portal Warp",
    category: "transition",
    durationSec: 0.62,
    defaultVolume: 0.6,
    description: "立体声相位螺旋扫频穿梭音，适合时空穿越、跨维度切场与科幻转场。",
    tags: ["跃迁", "穿梭", "科幻", "空间", "穿越", "转场", "portal", "warp", "scifi", "teleport", "swoosh"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- UI & Motion (13) ----
  {
    id: "pop-soft",
    name: "柔和弹出",
    nameEn: "Soft Pop",
    category: "ui",
    durationSec: 0.12,
    defaultVolume: 0.58,
    description: "温润轻巧的弹出音，适合图标贴纸、标注气泡与小卡片出现。",
    tags: ["弹出", "气泡", "贴纸", "卡片", "动效", "pop", "soft", "bubble", "ui", "sticker"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "pop-bubble",
    name: "清脆水泡",
    nameEn: "Bubble Pop",
    category: "ui",
    durationSec: 0.14,
    defaultVolume: 0.58,
    description: "带音高上扬的俏皮水泡声，适合竖屏知识短视频与亮点标记。",
    tags: ["弹出", "水泡", "俏皮", "竖屏", "pop", "bubble", "cute", "bouncy"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "pop-deep",
    name: "沉稳落位",
    nameEn: "Deep Card Pop",
    category: "ui",
    durationSec: 0.16,
    defaultVolume: 0.62,
    description: "偏中低频的质感落位声，适合财经/学术卡片与重要指标登场。",
    tags: ["落位", "弹出", "沉稳", "质感", "卡片", "pop", "deep", "thump", "card"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "click-crisp",
    name: "清脆点击",
    nameEn: "Crisp Click",
    category: "ui",
    durationSec: 0.06,
    defaultVolume: 0.55,
    description: "干净利落的短点击声，适合流程步骤切换与按钮高亮。",
    tags: ["点击", "清脆", "交互", "步骤", "click", "crisp", "tap", "ui"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "click-soft",
    name: "轻柔触碰",
    nameEn: "Soft Click",
    category: "ui",
    durationSec: 0.07,
    defaultVolume: 0.5,
    description: "克制柔和的轻触声，不打断旁白节奏。",
    tags: ["点击", "柔和", "轻触", "click", "soft", "subtle", "tap"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "switch-snap",
    name: "开关切换",
    nameEn: "Switch Snap",
    category: "ui",
    durationSec: 0.1,
    defaultVolume: 0.56,
    description: "机械双瞬态切换声，适合双栏对比、状态切换、模式变更。",
    tags: ["开关", "切换", "对比", "机械", "switch", "snap", "toggle", "compare"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "tick-counter",
    name: "数字滴答",
    nameEn: "Counter Tick",
    category: "ui",
    durationSec: 0.05,
    defaultVolume: 0.48,
    description: "精密机械滴答声，适合 KPI 数字跳动与时间轴节点推进。",
    tags: ["滴答", "计数", "时间轴", "时钟", "数字", "tick", "counter", "clock", "timeline"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "typewriter-key",
    name: "打字机敲击",
    nameEn: "Typewriter Key",
    category: "ui",
    durationSec: 0.08,
    defaultVolume: 0.55,
    description: "清脆按键敲击声，适合代码卡片、文本逐字打出与档案标题。",
    tags: ["打字机", "键盘", "代码", "敲击", "typewriter", "key", "keyboard", "code"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "marker-swipe",
    name: "荧光笔划过",
    nameEn: "Marker Highlight Swipe",
    category: "ui",
    durationSec: 0.36,
    defaultVolume: 0.55,
    description: "纸面笔触摩擦声，完美匹配 quote-highlight 引文荧光笔划重点。",
    tags: ["荧光笔", "划重点", "笔触", "引文", "标注", "marker", "highlight", "pen", "swipe", "quote"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "paper-flip",
    name: "纸张翻页",
    nameEn: "Paper Flip",
    category: "ui",
    durationSec: 0.28,
    defaultVolume: 0.54,
    description: "清爽的书页/文档翻动声，适合编辑室纸白主题与论文拆解。",
    tags: ["翻页", "纸张", "论文", "文档", "书", "paper", "flip", "page", "book", "editorial"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "slide-glide",
    name: "面板滑入",
    nameEn: "Panel Slide Glide",
    category: "ui",
    durationSec: 0.22,
    defaultVolume: 0.5,
    description: "细腻轻滑声，适合 lower-third 身份条或侧边面板擦入。",
    tags: ["滑入", "面板", "身份条", "字幕条", "slide", "glide", "lower-third", "panel"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "mouse-click",
    name: "鼠标单击",
    nameEn: "Mouse Click",
    category: "ui",
    durationSec: 0.12,
    defaultVolume: 0.58,
    description: "清脆真实的鼠标微动开关单击声（按下 + 回弹），适合录屏教程、按钮点击演示与光标高亮。",
    tags: ["鼠标", "单击", "点击", "鼠标点击", "微动", "录屏", "教程", "交互", "mouse", "click", "single", "crisp", "tutorial", "screen", "cursor"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "mouse-double-click",
    name: "鼠标双击",
    nameEn: "Mouse Double Click",
    category: "ui",
    durationSec: 0.18,
    defaultVolume: 0.58,
    description: "清脆干练的微动开关双击声，适合录屏教程、点击演示与局部推镜。",
    tags: ["鼠标", "双击", "点击", "录屏", "教程", "交互", "mouse", "double", "click", "tutorial", "screen"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "drawer-whoosh",
    name: "抽屉弹出",
    nameEn: "Drawer Slide Out",
    category: "ui",
    durationSec: 0.24,
    defaultVolume: 0.52,
    description: "轻盈带阻尼收尾的抽屉滑出声，适合侧边注释卡、代码抽屉与目录展开。",
    tags: ["抽屉", "弹出", "侧边栏", "展开", "面板", "drawer", "slide", "open", "sidebar", "ui"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Accent & Notification (12) ----
  {
    id: "ding-bright",
    name: "清亮提示叮",
    nameEn: "Bright Ding",
    category: "accent",
    durationSec: 0.65,
    defaultVolume: 0.52,
    description: "清澈泛音钟声，适合知识点、灵感灯泡、答案揭晓。",
    tags: ["叮", "提示", "灵感", "重点", "知识", "ding", "bell", "bright", "idea", "tip"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "chime-warm",
    name: "温润和弦提示",
    nameEn: "Warm Chime",
    category: "accent",
    durationSec: 0.85,
    defaultVolume: 0.5,
    description: "柔和优雅的马林巴/电钢琴泛音和弦，适合总结、金句与温暖收尾。",
    tags: ["和弦", "提示", "温润", "总结", "收尾", "chime", "warm", "chord", "gentle"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "chime-double",
    name: "双音轻提醒",
    nameEn: "Double Chime",
    category: "accent",
    durationSec: 0.45,
    defaultVolume: 0.52,
    description: "上行五度两音轻提示，适合新观点切入或小节过渡。",
    tags: ["双音", "提醒", "提示", "消息", "chime", "double", "notify", "ping"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "success-chord",
    name: "达成/增长和弦",
    nameEn: "Success Chord",
    category: "accent",
    durationSec: 0.7,
    defaultVolume: 0.52,
    description: "明快的三和弦上行分解，适合达成目标、业绩增长、验证通过。",
    tags: ["成功", "完成", "通过", "增长", "胜利", "success", "complete", "positive", "win"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "error-buzz",
    name: "否定/误区提示",
    nameEn: "Error / Myth Buzz",
    category: "accent",
    durationSec: 0.34,
    defaultVolume: 0.54,
    description: "克制的双低音否定提示，适合辟谣、反面案例、对比缺点。",
    tags: ["错误", "否定", "辟谣", "缺点", "失败", "error", "wrong", "buzz", "negative", "fail"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "alert-pulse",
    name: "警告脉冲",
    nameEn: "Alert Pulse",
    category: "accent",
    durationSec: 0.42,
    defaultVolume: 0.54,
    description: "紧迫而干净的双脉冲提醒，适合风险警告、关键危机、红框标出。",
    tags: ["警告", "风险", "危机", "注意", "警报", "alert", "warning", "danger", "pulse"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "glint-sparkle",
    name: "闪耀星芒",
    nameEn: "Glint Sparkle",
    category: "accent",
    durationSec: 0.6,
    defaultVolume: 0.48,
    description: "高频晶莹星芒泛音簇，适合 AI 魔法、亮点图标、精选特写。",
    tags: ["闪耀", "星芒", "魔法", "AI", "亮点", "sparkle", "glint", "magic", "shimmer"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "reveal-shimmer",
    name: "揭晓微光",
    nameEn: "Reveal Shimmer",
    category: "accent",
    durationSec: 0.75,
    defaultVolume: 0.5,
    description: "柔光铺开式和声揭晓，适合全景展开、最终结论、核心公式现身。",
    tags: ["揭晓", "展开", "公式", "微光", "reveal", "shimmer", "bloom", "discover"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "ping-sonar",
    name: "雷达坐标轻响",
    nameEn: "Radar / Map Ping",
    category: "accent",
    durationSec: 0.7,
    defaultVolume: 0.52,
    description: "带空间衰减的坐标定位音，适合地图打点、城市高亮、战略定位。",
    tags: ["雷达", "地图", "坐标", "定位", "城市", "ping", "sonar", "radar", "map", "location"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "focus-lock",
    name: "聚焦锁定",
    nameEn: "Focus Lock",
    category: "accent",
    durationSec: 0.18,
    defaultVolume: 0.54,
    description: "利落的双频锁定音，适合镜头推近、目标框选、聚光灯标注。",
    tags: ["锁定", "聚焦", "目标", "推镜", "focus", "lock", "target", "zoom"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "level-up",
    name: "进阶升级",
    nameEn: "Level Up Fanfare",
    category: "accent",
    durationSec: 0.62,
    defaultVolume: 0.54,
    description: "明快上扬的四音阶跃升和弦，适合技能升级、阶段突破与教程通关。",
    tags: ["升级", "突破", "进阶", "通关", "成就", "level", "up", "fanfare", "achievement", "upgrade"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "mystery-chord",
    name: "悬疑暗涌",
    nameEn: "Mystery Suspense Chord",
    category: "accent",
    durationSec: 1.15,
    defaultVolume: 0.54,
    description: "低沉微失谐减七和弦悬疑音，适合抛出谜题、背后真相与悬念留白。",
    tags: ["悬疑", "神秘", "悬念", "真相", "谜题", "暗涌", "mystery", "suspense", "eerie", "chord", "tension"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Documentary & History (11) ----
  {
    id: "war-drum",
    name: "战鼓重击",
    nameEn: "War Drum Hit",
    category: "documentary",
    durationSec: 0.85,
    defaultVolume: 0.72,
    description: "厚重低沉的鼓皮敲击与共鸣，适合历史战役、军情推演与版图变色。",
    tags: ["战鼓", "鼓声", "战争", "战役", "历史", "纪录片", "drum", "war", "battle", "history"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "gong-soft",
    name: "古铜锣轻鸣",
    nameEn: "Soft Bronze Gong",
    category: "documentary",
    durationSec: 1.4,
    defaultVolume: 0.58,
    description: "东方非谐金属铜锣余韵，适合朝代更迭、历史大章节开篇。",
    tags: ["铜锣", "古风", "历史", "朝代", "章节", "gong", "china", "epic", "documentary"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "stamp-thud",
    name: "盖章定格",
    nameEn: "Stamp Thud",
    category: "documentary",
    durationSec: 0.24,
    defaultVolume: 0.68,
    description: "沉实干脆的印章落纸声，适合结论定性、历史文件、官方认证徽章。",
    tags: ["盖章", "印章", "定格", "档案", "结论", "stamp", "thud", "seal", "slam"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "camera-shutter",
    name: "胶片快门",
    nameEn: "Camera Shutter",
    category: "documentary",
    durationSec: 0.14,
    defaultVolume: 0.6,
    description: "机械双帘快门咔嚓声，适合历史老照片画中画（PiP）弹出。",
    tags: ["快门", "拍照", "照片", "画中画", "胶片", "camera", "shutter", "photo", "pip", "snap"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "clock-chime",
    name: "历史钟鸣",
    nameEn: "Clock Bell Toll",
    category: "documentary",
    durationSec: 1.1,
    defaultVolume: 0.56,
    description: "深沉厚重的青铜钟鸣，适合重大历史年份定格与时代转折。",
    tags: ["钟声", "年代", "时间", "历史", "严肃", "clock", "bell", "toll", "year", "history"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "telegraph-beep",
    name: "复古电报滴声",
    nameEn: "Telegraph Beep",
    category: "documentary",
    durationSec: 0.16,
    defaultVolume: 0.52,
    description: "带温润带通滤波的 780Hz 摩尔斯电报短音，适合近代史电文与密报字幕。",
    tags: ["电报", "近代", "密报", "电文", "复古", "telegraph", "morse", "beep", "vintage"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "ink-brush",
    name: "水墨挥毫",
    nameEn: "Ink Brush Sweep",
    category: "documentary",
    durationSec: 0.34,
    defaultVolume: 0.56,
    description: "湿润柔滑的毛笔扫纸声，完美匹配 transition-ink-wash 水墨转场。",
    tags: ["水墨", "毛笔", "国风", "书法", "转场", "ink", "brush", "wash", "chinese"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "war-horn",
    name: "古战号角",
    nameEn: "Ancient War Horn",
    category: "documentary",
    durationSec: 1.35,
    defaultVolume: 0.66,
    description: "苍凉厚重的低沉牛角/青铜号角长鸣，适合大军出征、疆域扩张与史诗叙事。",
    tags: ["号角", "战争", "古风", "史诗", "历史", "出征", "horn", "war", "battle", "epic", "ancient"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "scroll-unroll",
    name: "卷轴展开",
    nameEn: "Scroll Unroll",
    category: "documentary",
    durationSec: 0.44,
    defaultVolume: 0.55,
    description: "宣纸与羊皮卷轴舒展沙沙声，适合古地图铺开、历史年表与典籍引用。",
    tags: ["卷轴", "展开", "古地图", "宣纸", "历史", "典籍", "scroll", "unroll", "parchment", "map", "paper"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "typewriter-return",
    name: "打字机回车叮",
    nameEn: "Typewriter Carriage Return",
    category: "documentary",
    durationSec: 0.46,
    defaultVolume: 0.56,
    description: "机械打字机清脆铃响叠加滑轨归位，适合档案定格、标题换行与年代落版。",
    tags: ["打字机", "回车", "叮", "档案", "记者", "复古", "typewriter", "carriage", "return", "bell", "vintage"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "radio-tune",
    name: "老收音机调频",
    nameEn: "Vintage Radio Tuning",
    category: "documentary",
    durationSec: 0.58,
    defaultVolume: 0.54,
    description: "短波电台调谐外差啸叫与微弱静电底噪，适合近代史广播、时代切换与回忆闪回。",
    tags: ["收音机", "电台", "调频", "广播", "复古", "近代史", "radio", "tune", "static", "vintage", "broadcast"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Data & Finance (8) ----
  {
    id: "chart-rise",
    name: "曲线上扬",
    nameEn: "Chart Rise",
    category: "data",
    durationSec: 0.48,
    defaultVolume: 0.52,
    description: "平滑愉悦的上升音阶滑音，适合折线图攀升、营收暴涨、正向 KPI。",
    tags: ["上涨", "增长", "曲线", "财经", "数据", "上升", "chart", "rise", "up", "growth", "bull"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "chart-drop",
    name: "曲线下跌",
    nameEn: "Chart Drop",
    category: "data",
    durationSec: 0.48,
    defaultVolume: 0.52,
    description: "清晰柔和的下行音阶滑音，适合曲线下滑、暴跌、成本下降对比。",
    tags: ["下跌", "下降", "曲线", "财经", "数据", "下滑", "chart", "drop", "down", "fall", "bear"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "coin-clink",
    name: "金币清响",
    nameEn: "Coin Clink",
    category: "data",
    durationSec: 0.32,
    defaultVolume: 0.52,
    description: "金属高频双撞击清响，适合营收、资金、利润、成本金额出现。",
    tags: ["金币", "钱", "资金", "利润", "财经", "金融", "coin", "money", "finance", "clink"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "data-blip",
    name: "科技数据微鸣",
    nameEn: "Data Blip",
    category: "data",
    durationSec: 0.12,
    defaultVolume: 0.5,
    description: "干净克制的数字遥测微鸣，适合 AI 科普参数、指标与算法节点。",
    tags: ["数据", "科技", "AI", "算法", "参数", "data", "blip", "tech", "telemetry"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "cash-register",
    name: "收银成交叮当",
    nameEn: "Cash Register Cha-Ching",
    category: "data",
    durationSec: 0.52,
    defaultVolume: 0.58,
    description: "机械钱箱弹出叠加清脆双铜铃，适合成交额、商业变现、营收大涨与赚钱场景。",
    tags: ["收银机", "叮当", "成交", "营收", "赚钱", "财经", "利润", "cash", "register", "chaching", "money", "sale"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "stock-bell",
    name: "交易所开市钟",
    nameEn: "Market Opening Bell",
    category: "data",
    durationSec: 0.95,
    defaultVolume: 0.56,
    description: "连续急促的金属敲击开市钟声，适合 IPO 上市、股市开盘与重大财经里程碑。",
    tags: ["开市", "敲钟", "股市", "上市", "IPO", "财经", "金融", "stock", "market", "bell", "trading", "finance"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "bar-grow",
    name: "柱状图升起",
    nameEn: "Bar Chart Grow",
    category: "data",
    durationSec: 0.36,
    defaultVolume: 0.52,
    description: "阶梯式明快攀升音色，适合柱状图/进度条逐格拉升与多指标对比。",
    tags: ["柱状图", "进度条", "上升", "增长", "数据", "图表", "bar", "chart", "grow", "progress", "metric"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "scan-complete",
    name: "数据扫描完成",
    nameEn: "Data Scan Complete",
    category: "data",
    durationSec: 0.42,
    defaultVolume: 0.52,
    description: "高频快速遥测扫描后落定柔和确认音，适合 AI 分析出结果、指标汇总与评测完成。",
    tags: ["扫描", "完成", "诊断", "分析", "数据", "AI", "scan", "complete", "telemetry", "verify", "result"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Tech & Glitch (9) ----
  {
    id: "glitch-zap",
    name: "数字毛刺脉冲",
    nameEn: "Digital Glitch Zap",
    category: "glitch",
    durationSec: 0.22,
    defaultVolume: 0.6,
    description: "比特撕裂与高频电弧脉冲，完美匹配 transition-glitch 故障转场与画面干扰。",
    tags: ["故障", "毛刺", "赛博", "电流", "科技", "转场", "glitch", "zap", "cyber", "bitcrush", "error"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "static-burst",
    name: "电视雪花噪波",
    nameEn: "Static Noise Burst",
    category: "glitch",
    durationSec: 0.28,
    defaultVolume: 0.56,
    description: "短促粗粝的电视雪花与信号断层噪波，适合监控切镜、信号中断与 VHS 风格。",
    tags: ["雪花", "噪波", "信号", "监控", "干扰", "故障", "static", "noise", "burst", "tv", "vhs", "glitch"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "tape-stop",
    name: "磁带降速急停",
    nameEn: "Tape Stop Slowdown",
    category: "glitch",
    durationSec: 0.55,
    defaultVolume: 0.62,
    description: "模拟磁带失速降调骤停，适合剧情急刹车、打断节奏与复古卡带效果。",
    tags: ["磁带", "急停", "降速", "卡带", "打断", "转折", "tape", "stop", "slowdown", "vinyl", "brake"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "rewind-zip",
    name: "高速倒带",
    nameEn: "Fast Rewind Zip",
    category: "glitch",
    durationSec: 0.38,
    defaultVolume: 0.58,
    description: "音高急速倒卷上扬的磁带快倒声，适合“回到刚才”、时间倒流与复盘回溯。",
    tags: ["倒带", "快倒", "回溯", "时间倒流", "复古", "rewind", "zip", "reverse", "tape", "flashback"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "cyber-scan",
    name: "全息扫描",
    nameEn: "Cyber Hologram Scan",
    category: "glitch",
    durationSec: 0.52,
    defaultVolume: 0.54,
    description: "带未来感调制的光束扫描音，适合 HUD 识别框、代码审查与科技产品特写。",
    tags: ["全息", "扫描", "科幻", "赛博", "科技", "HUD", "cyber", "scan", "hologram", "scifi", "tech"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "laser-sweep",
    name: "激光掠过",
    nameEn: "Laser Beam Sweep",
    category: "glitch",
    durationSec: 0.3,
    defaultVolume: 0.56,
    description: "锋利高速下行激光扫频声，适合光效划过、科技感分割线与高能切换。",
    tags: ["激光", "射线", "科幻", "光束", "科技", "laser", "beam", "sweep", "scifi", "zap"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "power-up",
    name: "系统启动充能",
    nameEn: "System Power Up",
    category: "glitch",
    durationSec: 0.65,
    defaultVolume: 0.58,
    description: "电容充能与涡轮升频启动音，适合设备开机、AI 唤醒与项目上线。",
    tags: ["开机", "启动", "充能", "唤醒", "系统", "AI", "power", "up", "boot", "charge", "startup"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "power-down",
    name: "系统断电关机",
    nameEn: "System Power Down",
    category: "glitch",
    durationSec: 0.6,
    defaultVolume: 0.58,
    description: "频率下坠熄灭的断电音，适合系统宕机、停服下线与关机收尾。",
    tags: ["关机", "断电", "宕机", "下线", "熄灭", "系统", "power", "down", "shutdown", "off", "fail"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "signal-lock",
    name: "加密信号接通",
    nameEn: "Encrypted Signal Lock",
    category: "glitch",
    durationSec: 0.34,
    defaultVolume: 0.52,
    description: "快速多音数字握手接通音，适合网络连通、卫星同步与终端上线。",
    tags: ["信号", "接通", "握手", "加密", "网络", "终端", "signal", "lock", "connect", "handshake", "modem"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Comedy & Vlog (9) ----
  {
    id: "record-scratch",
    name: "黑胶刮盘打断",
    nameEn: "Vinyl Record Scratch",
    category: "comedy",
    durationSec: 0.34,
    defaultVolume: 0.64,
    description: "经典 DJ 搓盘急停声，适合口播吐槽、反转打断与“等等不对！”名场面。",
    tags: ["黑胶", "刮盘", "搓盘", "打断", "吐槽", "反转", "口播", "综艺", "record", "scratch", "vinyl", "comedy", "pause"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "question-boing",
    name: "问号弹跳",
    nameEn: "Question Boing",
    category: "comedy",
    durationSec: 0.36,
    defaultVolume: 0.56,
    description: "Q 弹诙谐的弹簧上扬音，适合弹幕问号、疑惑吐槽与趣味科普小梗。",
    tags: ["问号", "疑惑", "弹跳", "弹簧", "搞笑", "综艺", "口播", "question", "boing", "huh", "spring", "comedy"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "sad-slide",
    name: "冷场悲伤滑音",
    nameEn: "Sad Slide Down",
    category: "comedy",
    durationSec: 0.72,
    defaultVolume: 0.56,
    description: "戏谑的下行悲伤滑音（铜管滑音风），适合翻车现场、尴尬冷场与失败吐槽。",
    tags: ["冷场", "尴尬", "悲伤", "翻车", "搞笑", "失败", "口播", "sad", "trombone", "slide", "fail", "comedy", "wah"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "countdown-beep",
    name: "倒计时滴声",
    nameEn: "Countdown Beep",
    category: "comedy",
    durationSec: 0.16,
    defaultVolume: 0.56,
    description: "清晰有力的倒计时单音（连打 3 次再接 countdown-go），适合 3-2-1 倒数与限时挑战。",
    tags: ["倒计时", "滴", "起跑", "限时", "挑战", "口播", "countdown", "beep", "timer", "ready", "race"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "countdown-go",
    name: "倒计时发令音",
    nameEn: "Countdown Go!",
    category: "comedy",
    durationSec: 0.42,
    defaultVolume: 0.58,
    description: "高八度明亮起跑发令长音，与 countdown-beep 配套完成 3-2-1-GO 开场。",
    tags: ["倒计时", "开始", "发令", "起跑", "GO", "开场", "countdown", "go", "start", "race", "horn"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "wood-knock",
    name: "敲黑板重点",
    nameEn: "Chalkboard Wood Knock",
    category: "comedy",
    durationSec: 0.28,
    defaultVolume: 0.64,
    description: "清晰干脆的木质“咚咚”双敲声，适合口播“敲黑板！划重点！”与提醒注意。",
    tags: ["敲黑板", "木头", "敲门", "重点", "注意", "口播", "课程", "knock", "wood", "chalkboard", "attention", "tap"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "heartbeat-thump",
    name: "悬疑心跳",
    nameEn: "Heartbeat Thump",
    category: "comedy",
    durationSec: 0.68,
    defaultVolume: 0.7,
    description: "深沉真实的“扑通-扑通”双搏心跳，适合紧张抉择、公布结果与悬疑铺垫。",
    tags: ["心跳", "紧张", "悬疑", "扑通", "情绪", "heartbeat", "thump", "pulse", "nervous", "suspense"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "correct-dingdong",
    name: "答对叮咚",
    nameEn: "Quiz Correct Ding-Dong",
    category: "comedy",
    durationSec: 0.52,
    defaultVolume: 0.56,
    description: "综艺感清亮大三度“叮咚”正答提示音，适合答题揭晓、知识互动与正确示范。",
    tags: ["答对", "叮咚", "正确", "答题", "综艺", "口播", "科普", "correct", "dingdong", "quiz", "right", "answer"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "rimshot-punch",
    name: "抖包袱鼓点",
    nameEn: "Comedy Rimshot",
    category: "comedy",
    durationSec: 0.58,
    defaultVolume: 0.6,
    description: "经典“咚-哒-呲”综艺抖包袱鼓点，适合口播幽默收尾、冷笑话与趣味反差。",
    tags: ["抖包袱", "鼓点", "冷笑话", "综艺", "幽默", "搞笑", "口播", "rimshot", "badumtss", "joke", "comedy", "drum"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },

  // ---- Foley & Texture (8) ----
  {
    id: "water-drop",
    name: "清澈水滴",
    nameEn: "Water Drop Plop",
    category: "foley",
    durationSec: 0.2,
    defaultVolume: 0.58,
    description: "物理共鸣腔频率上扬的晶莹水滴声，适合自然科普、极简点缀与灵动转场。",
    tags: ["水滴", "滴水", "自然", "清澈", "拟音", "water", "drop", "plop", "drip", "nature", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "fire-whoosh",
    name: "烈焰呼啸",
    nameEn: "Fire Flame Whoosh",
    category: "foley",
    durationSec: 0.62,
    defaultVolume: 0.64,
    description: "炽热低频气流叠加噼啪火花爆裂声，适合高燃开场、能量爆发与热点爆款。",
    tags: ["火焰", "烈焰", "火球", "高燃", "呼啸", "拟音", "fire", "flame", "whoosh", "burn", "hot", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "thunder-rumble",
    name: "远雷低鸣",
    nameEn: "Distant Thunder Rumble",
    category: "foley",
    durationSec: 1.45,
    defaultVolume: 0.68,
    description: "深沉翻滚的远雷低频余震，适合风云突变、危机预警与厚重氛围铺底。",
    tags: ["雷声", "打雷", "暴雨", "风暴", "自然", "震撼", "拟音", "thunder", "rumble", "storm", "weather", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "sword-unsheathe",
    name: "利刃出鞘",
    nameEn: "Sword Unsheathe",
    category: "foley",
    durationSec: 0.48,
    defaultVolume: 0.58,
    description: "冷冽高频金属刮擦泛音，适合历史交锋、商战对决与硬核亮剑时刻。",
    tags: ["拔剑", "出鞘", "金属", "兵器", "对决", "亮剑", "拟音", "sword", "unsheathe", "blade", "metal", "shing", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "arrow-fly",
    name: "箭矢破空",
    nameEn: "Arrow Fly By",
    category: "foley",
    durationSec: 0.3,
    defaultVolume: 0.6,
    description: "立体声高速尾羽破风掠过声，适合地图进攻箭头、路线飞射与精准出击。",
    tags: ["箭矢", "射箭", "破空", "箭头", "飞行", "战争", "拟音", "arrow", "fly", "bow", "whoosh", "projectile", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "book-close",
    name: "书本合上",
    nameEn: "Book Close Thud",
    category: "foley",
    durationSec: 0.24,
    defaultVolume: 0.62,
    description: "厚重书页与硬壳封面合拢闷响，适合章节收官、书评总结与论文结语。",
    tags: ["合书", "书本", "收官", "总结", "论文", "拟音", "book", "close", "thud", "slam", "editorial", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "keyboard-burst",
    name: "机械键盘连敲",
    nameEn: "Mechanical Keyboard Burst",
    category: "foley",
    durationSec: 0.46,
    defaultVolume: 0.56,
    description: "节奏利落的四连击机械轴敲击声，适合写代码、命令行输入与搜索演示。",
    tags: ["键盘", "打字", "机械键盘", "代码", "编程", "拟音", "keyboard", "typing", "burst", "mechanical", "code", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
  {
    id: "phone-vibrate",
    name: "手机消息震动",
    nameEn: "Phone Vibrate Buzz",
    category: "foley",
    durationSec: 0.44,
    defaultVolume: 0.56,
    description: "贴近真实的双段马达低频嗡鸣，适合手机消息卡片弹出、通知提醒与突发新闻。",
    tags: ["手机", "震动", "通知", "消息", "弹窗", "拟音", "phone", "vibrate", "buzz", "notification", "mobile", "foley"],
    license: "CC0-1.0",
    source: "builtin-dsp",
  },
];

let sfxMapCache: Map<string, SfxPresetRecord> | null = null;

function getSfxMap(): Map<string, SfxPresetRecord> {
  if (!sfxMapCache) {
    sfxMapCache = new Map();
    for (const item of BUILTIN_SFX_CATALOG) {
      sfxMapCache.set(item.id, item);
    }
  }
  return sfxMapCache;
}

export function getSfxCount(): number {
  return BUILTIN_SFX_CATALOG.length;
}

/**
 * Look up a built-in SFX preset by ID (accepts bare ID or `sfx://...` URI).
 */
export function getSfxById(rawId: string | undefined | null): SfxPresetRecord | null {
  if (!rawId) return null;
  let id = rawId.trim().toLowerCase();
  if (!id) return null;
  if (id.startsWith("sfx://")) {
    const parts = id.slice("sfx://".length).split("/").filter(Boolean);
    id = parts[parts.length - 1] ?? "";
  } else if (id.startsWith("asset://official/")) {
    id = id.slice("asset://official/".length).split(/[/?#]/)[0] ?? "";
  }
  const map = getSfxMap();
  const direct = map.get(id);
  if (direct) return direct;
  if (id.startsWith("sfx-")) {
    return map.get(id.slice(4)) ?? null;
  }
  return null;
}

export function listSfxCategories(
  customSfx: readonly CustomSfxRecord[] = [],
): Array<{ category: SfxCategory; count: number }> {
  const counts = new Map<SfxCategory, number>();
  for (const item of BUILTIN_SFX_CATALOG) {
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  }
  for (const item of customSfx) {
    counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([category, count]) => ({ category, count }));
}

export function searchSfx(opts: SfxSearchOptions = {}): {
  totalCatalog: number;
  matched: number;
  categories: Array<{ category: SfxCategory; count: number }>;
  sfx: SfxSearchResultItem[];
} {
  const limit = Math.max(1, Math.min(200, Math.round(opts.limit ?? 15)));
  const catFilter = opts.category?.trim().toLowerCase() || "";
  const sourceFilter = opts.source && opts.source !== "all" ? opts.source : "";
  const rawQ = opts.q?.trim().toLowerCase() ?? "";
  const tokens = rawQ ? rawQ.split(/[\s,，、/|]+/).filter(Boolean) : [];
  const customSfx = opts.customSfx ?? [];
  const combined: ReadonlyArray<SfxPresetRecord | CustomSfxRecord> = [
    ...customSfx,
    ...BUILTIN_SFX_CATALOG,
  ];

  const scored: Array<{ item: SfxPresetRecord | CustomSfxRecord; score: number; idx: number }> = [];

  for (let idx = 0; idx < combined.length; idx++) {
    const item = combined[idx]!;
    if (sourceFilter && item.source !== sourceFilter) continue;
    if (catFilter && item.category !== catFilter) continue;
    if (tokens.length === 0) {
      scored.push({ item, score: 10, idx });
      continue;
    }

    const idLower = item.id.toLowerCase();
    const assetIdLower = item.source === "local-file" ? item.assetId.toLowerCase() : "";
    const nameLower = item.name.toLowerCase();
    const nameEnLower = item.nameEn.toLowerCase();
    const hay = `${idLower} ${assetIdLower} ${nameLower} ${nameEnLower} ${item.description.toLowerCase()} ${item.tags.join(" ").toLowerCase()}`;
    let score = 0;
    if (idLower === rawQ || (assetIdLower && assetIdLower === rawQ)) score += 200;
    else if (idLower.includes(rawQ) || (assetIdLower && assetIdLower.includes(rawQ))) score += 90;

    for (const tok of tokens) {
      if (idLower === tok || (assetIdLower && assetIdLower === tok)) score += 120;
      else if (idLower.includes(tok) || (assetIdLower && assetIdLower.includes(tok))) score += 65;
      else if (item.tags.some((t) => t.toLowerCase() === tok)) score += 80;
      else if (item.tags.some((t) => t.toLowerCase().includes(tok))) score += 50;
      else if (nameLower.includes(tok) || nameEnLower.includes(tok)) score += 45;
      else if (/[一-鿿]/.test(tok)) {
        // Unsegmented Chinese query (e.g. "鼠标点击"): credit tags it contains ("鼠标", "点击")
        const hits = item.tags.filter((t) => t.length >= 2 && tok.includes(t.toLowerCase())).length;
        if (hits > 0) score += Math.min(3, hits) * 30;
      }
      else if (hay.includes(tok)) score += 25;

      // Additive boost when the keyword also appears directly in the display name
      if (nameLower.includes(tok) || nameEnLower.includes(tok)) score += 15;
    }

    if (score > 0) {
      scored.push({ item, score, idx });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  return {
    totalCatalog: combined.length,
    matched: scored.length,
    categories: listSfxCategories(customSfx),
    sfx: scored.slice(0, limit).map(({ item }) => ({
      id: item.id,
      name: item.name,
      nameEn: item.nameEn,
      category: item.category,
      durationSec: item.durationSec,
      defaultVolume: item.defaultVolume,
      description: item.description,
      license: item.license,
      source: item.source,
      ...(item.source === "local-file"
        ? {
            origin: item.origin,
            assetId: item.assetId,
            entry: item.entry,
            ...(item.attribution ? { attribution: item.attribution } : {}),
          }
        : {}),
    })),
  };
}
