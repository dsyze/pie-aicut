export type SfxCategory = "transition" | "ui" | "accent" | "documentary" | "data";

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

export interface SfxSearchOptions {
  /** English or Chinese keywords (e.g. "转场", "弹出", "盖章", "whoosh", "pop", "drum") */
  q?: string;
  category?: string;
  limit?: number;
}

export interface SfxSearchResultItem {
  id: string;
  name: string;
  nameEn: string;
  category: SfxCategory;
  durationSec: number;
  defaultVolume: number;
  description: string;
  license: "CC0-1.0";
  source: "builtin-dsp";
}

/**
 * 42 deterministic procedural DSP sound effects shipped with Pie AICut.
 * Zero binary bloat, CC0-1.0 license, identical PCM output in Web Audio preview and FFmpeg export.
 */
export const BUILTIN_SFX_CATALOG: readonly SfxPresetRecord[] = [
  // ---- Transition (10) ----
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

  // ---- UI & Motion (11) ----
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

  // ---- Accent & Notification (10) ----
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

  // ---- Documentary & History (7) ----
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

  // ---- Data & Finance (4) ----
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
  }
  return getSfxMap().get(id) ?? null;
}

export function listSfxCategories(): Array<{ category: SfxCategory; count: number }> {
  const counts = new Map<SfxCategory, number>();
  for (const item of BUILTIN_SFX_CATALOG) {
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
  const limit = Math.max(1, Math.min(50, Math.round(opts.limit ?? 15)));
  const catFilter = opts.category?.trim().toLowerCase() || "";
  const rawQ = opts.q?.trim().toLowerCase() ?? "";
  const tokens = rawQ ? rawQ.split(/[\s,，、/|]+/).filter(Boolean) : [];

  const scored: Array<{ item: SfxPresetRecord; score: number }> = [];

  for (const item of BUILTIN_SFX_CATALOG) {
    if (catFilter && item.category !== catFilter) continue;
    if (tokens.length === 0) {
      scored.push({ item, score: 10 });
      continue;
    }

    const hay = `${item.id} ${item.name} ${item.nameEn} ${item.description} ${item.tags.join(" ")}`.toLowerCase();
    let score = 0;
    if (item.id === rawQ) score += 200;
    else if (item.id.includes(rawQ)) score += 90;

    for (const tok of tokens) {
      if (item.id === tok) score += 120;
      else if (item.id.includes(tok)) score += 65;
      else if (item.tags.some((t) => t.toLowerCase() === tok)) score += 80;
      else if (item.tags.some((t) => t.toLowerCase().includes(tok))) score += 50;
      else if (item.name.toLowerCase().includes(tok) || item.nameEn.toLowerCase().includes(tok)) score += 45;
      else if (hay.includes(tok)) score += 25;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));

  return {
    totalCatalog: BUILTIN_SFX_CATALOG.length,
    matched: scored.length,
    categories: listSfxCategories(),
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
    })),
  };
}
