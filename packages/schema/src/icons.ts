import { COMPACT_ICON_CATALOG, type CompactIconEntry } from "./icons-data.generated.js";

export type IconStyle = "stroke" | "fill";
export type IconCategory =
  | "tech"
  | "finance"
  | "science"
  | "history"
  | "media"
  | "people"
  | "arrows"
  | "shapes"
  | "general";

export interface IconRecord {
  id: string;
  category: IconCategory;
  style: IconStyle;
  license: "ISC" | "CC0-1.0";
  pack: "lucide" | "cc0-solid";
  paths: readonly string[];
  keywords?: string;
}

export interface IconSearchResultItem {
  id: string;
  category: IconCategory;
  style: IconStyle;
  pack: "lucide" | "cc0-solid";
  license: "ISC" | "CC0-1.0";
}

export interface IconSearchOptions {
  /** Free-text query in English or Chinese (e.g. "cpu", "芯片", "trending", "历史", "arrow") */
  q?: string;
  category?: string;
  style?: "stroke" | "fill" | "all";
  limit?: number;
}

/**
 * Bilingual Chinese -> English stem dictionary so Chinese queries match
 * across all 1,600+ built-in icons without bloating the catalog payload.
 */
const ZH_TO_EN_TERMS: ReadonlyArray<[string, string[]]> = [
  ["芯片", ["cpu", "microchip", "chip", "circuit"]],
  ["处理器", ["cpu", "microchip"]],
  ["算力", ["cpu", "server", "zap", "gauge"]],
  ["人工智能", ["bot", "brain", "sparkles", "cpu"]],
  ["大脑", ["brain"]],
  ["机器人", ["bot"]],
  ["服务器", ["server", "database", "hard-drive"]],
  ["数据库", ["database", "table"]],
  ["代码", ["code", "terminal", "braces", "file-code"]],
  ["编程", ["code", "terminal", "laptop"]],
  ["终端", ["terminal", "command"]],
  ["网络", ["network", "wifi", "globe", "router", "share"]],
  ["云", ["cloud"]],
  ["手机", ["smartphone", "phone"]],
  ["电脑", ["laptop", "monitor", "computer", "pc"]],
  ["屏幕", ["monitor", "tv", "screen"]],
  ["电池", ["battery", "zap"]],
  ["安全", ["shield", "lock", "key", "fingerprint"]],
  ["锁", ["lock", "key"]],
  ["钥匙", ["key"]],
  ["钱", ["dollar", "coin", "wallet", "banknote", "coins", "yen", "yuan"]],
  ["金币", ["coin", "coins", "dollar"]],
  ["货币", ["coin", "dollar", "yen", "euro", "currency", "banknote"]],
  ["财富", ["coin", "gem", "diamond", "piggy-bank", "wallet"]],
  ["银行", ["landmark", "building", "vault"]],
  ["财经", ["trending", "chart", "dollar", "coin", "candlestick"]],
  ["金融", ["landmark", "dollar", "chart", "briefcase", "scale"]],
  ["股票", ["candlestick", "trending-up", "trending-down", "chart-line"]],
  ["增长", ["trending-up", "arrow-up", "rocket", "chart"]],
  ["上升", ["trending-up", "arrow-up", "chevron-up", "triangle-up"]],
  ["上涨", ["trending-up", "arrow-up", "triangle-up"]],
  ["下降", ["trending-down", "arrow-down", "chevron-down", "triangle-down"]],
  ["下跌", ["trending-down", "arrow-down", "triangle-down"]],
  ["趋势", ["trending-up", "trending-down", "chart-line", "activity"]],
  ["图表", ["chart", "bar-chart", "line-chart", "pie-chart", "graph"]],
  ["柱状图", ["bar-chart", "chart-bar", "chart-column"]],
  ["折线图", ["chart-line", "trending-up", "activity"]],
  ["饼图", ["chart-pie", "pie-chart"]],
  ["百分比", ["percent"]],
  ["钻石", ["diamond", "gem"]],
  ["天平", ["scale", "balance"]],
  ["公平", ["scale", "gavel"]],
  ["法律", ["scale", "gavel", "scroll", "book"]],
  ["历史", ["history", "landmark", "scroll", "hourglass", "crown", "castle", "flag"]],
  ["地标", ["landmark", "map-pin", "pin"]],
  ["建筑", ["building", "landmark", "castle", "home"]],
  ["城堡", ["castle"]],
  ["皇冠", ["crown"]],
  ["战争", ["swords", "sword", "shield", "flame", "flag", "target"]],
  ["战斗", ["swords", "sword", "shield"]],
  ["剑", ["sword", "swords"]],
  ["盾牌", ["shield"]],
  ["旗帜", ["flag", "pennant"]],
  ["船", ["ship", "anchor", "sailboat"]],
  ["海军", ["anchor", "ship"]],
  ["火车", ["train", "tram"]],
  ["飞机", ["plane"]],
  ["汽车", ["car", "truck"]],
  ["地图", ["map", "compass", "globe", "navigation", "pin"]],
  ["地球", ["globe", "earth"]],
  ["世界", ["globe", "earth"]],
  ["全球", ["globe", "earth"]],
  ["定位", ["map-pin", "pin", "locate", "navigation"]],
  ["坐标", ["map-pin", "pin", "crosshair", "compass"]],
  ["指南针", ["compass"]],
  ["时间", ["clock", "hourglass", "timer", "history", "calendar"]],
  ["时钟", ["clock", "watch", "alarm"]],
  ["沙漏", ["hourglass"]],
  ["日历", ["calendar"]],
  ["书", ["book", "library", "notebook"]],
  ["文献", ["scroll", "book", "file-text"]],
  ["论文", ["file-text", "scroll", "graduation-cap", "book-open"]],
  ["教育", ["graduation-cap", "school", "book"]],
  ["科学", ["atom", "flask", "microscope", "dna", "telescope"]],
  ["物理", ["atom", "magnet", "orbit", "zap"]],
  ["化学", ["flask", "test-tube", "beaker"]],
  ["生物", ["dna", "microscope", "leaf"]],
  ["医疗", ["stethoscope", "heart-pulse", "pill", "syringe", "hospital"]],
  ["火箭", ["rocket"]],
  ["太空", ["rocket", "orbit", "satellite", "planet", "telescope"]],
  ["闪电", ["zap", "bolt"]],
  ["能量", ["zap", "bolt", "flame", "battery"]],
  ["火", ["flame", "fire"]],
  ["热门", ["flame", "sparkles", "trending-up", "star"]],
  ["灯泡", ["lightbulb", "bulb"]],
  ["灵感", ["lightbulb", "bulb", "sparkles"]],
  ["星星", ["star", "sparkles"]],
  ["闪耀", ["sparkles", "star"]],
  ["奖杯", ["trophy", "award"]],
  ["勋章", ["medal", "award"]],
  ["冠军", ["trophy", "crown", "medal"]],
  ["目标", ["target", "crosshair", "bullseye"]],
  ["对勾", ["check", "check-circle", "check-badge"]],
  ["正确", ["check", "check-badge"]],
  ["叉号", ["x", "cross", "ban"]],
  ["错误", ["x", "cross", "alert", "ban"]],
  ["警告", ["triangle-alert", "alert", "warning", "siren"]],
  ["风险", ["warning", "alert", "shield-alert"]],
  ["信息", ["info", "help"]],
  ["箭头", ["arrow", "chevron", "move"]],
  ["向上", ["arrow-up", "chevron-up", "trending-up", "triangle-up"]],
  ["向下", ["arrow-down", "chevron-down", "trending-down", "triangle-down"]],
  ["向右", ["arrow-right", "chevron-right"]],
  ["向左", ["arrow-left", "chevron-left"]],
  ["播放", ["play", "video", "film"]],
  ["视频", ["video", "film", "clapperboard", "play", "tv"]],
  ["音频", ["audio", "volume", "mic", "headphones", "music"]],
  ["音乐", ["music", "disc", "headphones"]],
  ["相机", ["camera", "aperture", "image"]],
  ["图片", ["image", "camera"]],
  ["人物", ["user", "users", "person"]],
  ["团队", ["users", "handshake"]],
  ["合作", ["handshake", "users", "link"]],
  ["爱心", ["heart"]],
  ["点赞", ["thumbs-up"]],
  ["汗珠", ["droplet", "droplets"]],
  ["无奈", ["annoyed", "meh"]],
  ["眼睛", ["eye"]],
  ["对话", ["message", "speech", "chat", "quote"]],
  ["引号", ["quote"]],
  ["喇叭", ["megaphone", "volume", "speaker"]],
  ["铃铛", ["bell"]],
  ["书签", ["bookmark"]],
  ["标签", ["tag", "bookmark", "badge"]],
  ["搜索", ["search", "scan"]],
  ["放大镜", ["search", "zoom-in"]],
  ["设置", ["settings", "sliders", "wrench", "cog"]],
  ["工具", ["wrench", "hammer", "settings"]],
  ["太阳", ["sun"]],
  ["月亮", ["moon"]],
  ["山", ["mountain"]],
  ["树", ["tree", "trees", "leaf"]],
  ["水", ["droplet", "waves"]],
  ["印章", ["stamp", "seal", "badge-check"]],
  ["爆炸", ["burst", "flame", "zap"]],
];

let iconMapCache: Map<string, IconRecord> | null = null;

function toIconRecord(entry: CompactIconEntry): IconRecord {
  const isFill = entry.s === 1;
  return {
    id: entry.id,
    category: (entry.c as IconCategory) || "general",
    style: isFill ? "fill" : "stroke",
    license: isFill ? "CC0-1.0" : "ISC",
    pack: isFill ? "cc0-solid" : "lucide",
    paths: entry.p,
    keywords: entry.k,
  };
}

function getIconMap(): Map<string, IconRecord> {
  if (!iconMapCache) {
    iconMapCache = new Map();
    for (const entry of COMPACT_ICON_CATALOG) {
      iconMapCache.set(entry.id, toIconRecord(entry));
    }
  }
  return iconMapCache;
}

export function getIconCount(): number {
  return COMPACT_ICON_CATALOG.length;
}

/**
 * Look up a built-in icon by ID. Accepts bare IDs ("cpu", "solid-star")
 * or URI-prefixed IDs ("icon://cpu", "icon://lucide/cpu", "icon://cc0-solid/solid-star").
 */
export function getIconById(rawId: string | undefined | null): IconRecord | null {
  if (!rawId) return null;
  let id = rawId.trim().toLowerCase();
  if (!id) return null;
  if (id.startsWith("icon://")) {
    const rest = id.slice("icon://".length);
    const parts = rest.split("/").filter(Boolean);
    id = parts[parts.length - 1] ?? "";
  }
  return getIconMap().get(id) ?? null;
}

export function listIconCategories(): Array<{ category: IconCategory; count: number }> {
  const counts = new Map<IconCategory, number>();
  for (const entry of COMPACT_ICON_CATALOG) {
    const cat = (entry.c as IconCategory) || "general";
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Expand a user/agent query (English or Chinese) into weighted search tokens.
 */
function expandQueryTokens(raw: string): string[] {
  const clean = raw.trim().toLowerCase();
  if (!clean) return [];
  const tokens = new Set<string>();
  for (const part of clean.split(/[\s,，、/|]+/).filter(Boolean)) {
    tokens.add(part);
    for (const [zh, enList] of ZH_TO_EN_TERMS) {
      if (part.includes(zh) || zh.includes(part)) {
        for (const en of enList) tokens.add(en);
      }
    }
  }
  return Array.from(tokens);
}

/**
 * Search the built-in 1,600+ SVG icon catalog by English/Chinese keywords,
 * category, and style ("stroke" | "fill"). Returns compact metadata only
 * (no path strings) so LLM/Agent context stays small.
 */
export function searchIcons(opts: IconSearchOptions = {}): {
  totalCatalog: number;
  matched: number;
  categories: Array<{ category: IconCategory; count: number }>;
  icons: IconSearchResultItem[];
} {
  const limit = Math.max(1, Math.min(50, Math.round(opts.limit ?? 15)));
  const categoryFilter = opts.category?.trim().toLowerCase() || "";
  const styleFilter = opts.style && opts.style !== "all" ? opts.style : "";
  const rawQuery = opts.q?.trim().toLowerCase() ?? "";
  const tokens = expandQueryTokens(rawQuery);

  const scored: Array<{ entry: CompactIconEntry; score: number }> = [];

  for (const entry of COMPACT_ICON_CATALOG) {
    if (categoryFilter && entry.c !== categoryFilter) continue;
    if (styleFilter === "fill" && entry.s !== 1) continue;
    if (styleFilter === "stroke" && entry.s !== 0) continue;

    if (tokens.length === 0) {
      // Without a query, prefer curated solid icons & short canonical IDs
      const score = (entry.s === 1 ? 30 : 10) - entry.id.length * 0.2;
      scored.push({ entry, score });
      continue;
    }

    const idLow = entry.id.toLowerCase();
    const idParts = idLow.split("-");
    const kwLow = (entry.k ?? "").toLowerCase();
    let score = 0;

    if (idLow === rawQuery) score += 200;
    else if (idLow.startsWith(rawQuery)) score += 90;
    else if (idLow.includes(rawQuery)) score += 45;

    for (const tok of tokens) {
      if (idLow === tok) {
        score += 120;
      } else if (idParts.includes(tok)) {
        score += 65;
      } else if (idLow.startsWith(tok)) {
        score += 50;
      } else if (idLow.includes(tok)) {
        score += 28;
      }
      if (kwLow && kwLow.includes(tok)) {
        score += 55;
      }
      if (entry.c === tok) {
        score += 25;
      }
    }

    if (score > 0) {
      // Slight preference for concise, iconic names over overly specific variants
      score -= entry.id.length * 0.15;
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  const icons: IconSearchResultItem[] = scored.slice(0, limit).map(({ entry }) => {
    const isFill = entry.s === 1;
    return {
      id: entry.id,
      category: (entry.c as IconCategory) || "general",
      style: isFill ? "fill" : "stroke",
      pack: isFill ? "cc0-solid" : "lucide",
      license: isFill ? "CC0-1.0" : "ISC",
    };
  });

  return {
    totalCatalog: COMPACT_ICON_CATALOG.length,
    matched: scored.length,
    categories: listIconCategories(),
    icons,
  };
}

export interface IconBrowseOptions {
  q?: string;
  category?: string;
  style?: "stroke" | "fill" | "all";
  offset?: number;
  limit?: number;
}

/**
 * Full UI browser query for human users in Assets Hub.
 * Supports pagination and returns drawable `paths` directly.
 */
export function browseIcons(opts: IconBrowseOptions = {}): {
  totalCatalog: number;
  matched: number;
  categories: Array<{ category: IconCategory; count: number }>;
  icons: IconRecord[];
} {
  const offset = Math.max(0, Math.round(opts.offset ?? 0));
  const limit = Math.max(1, Math.min(2000, Math.round(opts.limit ?? 120)));
  const categoryFilter = opts.category?.trim().toLowerCase() || "";
  const styleFilter = opts.style && opts.style !== "all" ? opts.style : "";
  const rawQuery = opts.q?.trim().toLowerCase() ?? "";
  const tokens = expandQueryTokens(rawQuery);

  const scored: Array<{ entry: CompactIconEntry; score: number }> = [];

  for (const entry of COMPACT_ICON_CATALOG) {
    if (categoryFilter && entry.c !== categoryFilter) continue;
    if (styleFilter === "fill" && entry.s !== 1) continue;
    if (styleFilter === "stroke" && entry.s !== 0) continue;

    if (tokens.length === 0) {
      const score = (entry.s === 1 ? 30 : 10) - entry.id.length * 0.2;
      scored.push({ entry, score });
      continue;
    }

    const idLow = entry.id.toLowerCase();
    const idParts = idLow.split("-");
    const kwLow = (entry.k ?? "").toLowerCase();
    let score = 0;

    if (idLow === rawQuery) score += 200;
    else if (idLow.startsWith(rawQuery)) score += 90;
    else if (idLow.includes(rawQuery)) score += 45;

    for (const tok of tokens) {
      if (idLow === tok) score += 120;
      else if (idParts.includes(tok)) score += 65;
      else if (idLow.startsWith(tok)) score += 50;
      else if (idLow.includes(tok)) score += 28;
      if (kwLow && kwLow.includes(tok)) score += 55;
      if (entry.c === tok) score += 25;
    }

    if (score > 0) {
      score -= entry.id.length * 0.15;
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  return {
    totalCatalog: COMPACT_ICON_CATALOG.length,
    matched: scored.length,
    categories: listIconCategories(),
    icons: scored.slice(offset, offset + limit).map(({ entry }) => toIconRecord(entry)),
  };
}

/**
 * Parse custom inline SVG markup or `path:...` into normalized drawable paths.
 * Lets users/Agents drop in any external CC0 SVG without needing a build step.
 */
export function parseInlineSvgSpec(
  raw: string,
): { paths: string[]; viewBox: [number, number, number, number]; style: IconStyle } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("path:")) {
    const d = trimmed.slice("path:".length).trim();
    if (!d) return null;
    return { paths: [d], viewBox: [0, 0, 24, 24], style: "stroke" };
  }

  if (trimmed.startsWith("fill:")) {
    const d = trimmed.slice("fill:".length).trim();
    if (!d) return null;
    return { paths: [d], viewBox: [0, 0, 24, 24], style: "fill" };
  }

  if (trimmed.startsWith("<svg")) {
    let viewBox: [number, number, number, number] = [0, 0, 24, 24];
    const vbMatch = trimmed.match(/viewBox=["']([^"']+)["']/i);
    if (vbMatch) {
      const nums = vbMatch[1]!.trim().split(/[\s,]+/).map(Number);
      if (nums.length === 4 && nums.every((n) => Number.isFinite(n)) && nums[2]! > 0 && nums[3]! > 0) {
        viewBox = [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
      }
    }
    const paths: string[] = [];
    const pathRe = /<path\b[^>]*\bd=["']([^"']+)["'][^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = pathRe.exec(trimmed)) !== null) {
      if (m[1]) paths.push(m[1].trim());
    }
    if (paths.length === 0) return null;
    const isStroke = /stroke=["'](?!none)/i.test(trimmed) && /fill=["']none["']/i.test(trimmed);
    return { paths, viewBox, style: isStroke ? "stroke" : "fill" };
  }

  return null;
}
