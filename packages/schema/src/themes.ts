import { z } from "zod";

/**
 * Pie AICut Theme Token contract.
 *
 * A theme is pure data: every renderer (motion cards, transitions, captions, canvas background)
 * reads colors / fonts / radii from these tokens instead of hard-coding them. This makes
 * `theme × motion component` a multiplicative design space while keeping each component small.
 *
 * All pixel values are expressed at the 1920×1080 reference frame and scaled by the renderer.
 */
export interface ThemeTokens {
  id: string;
  name: string;
  mode: "dark" | "light";

  /** Full-frame canvas color used when the map layer is disabled. */
  canvas: string;
  /** Optional soft ambient glow painted over the canvas ("r, g, b" triplet) or null. */
  canvasGlow: string | null;

  /** Primary card surface. */
  surface: string;
  /** Inset surface inside cards (formula pill, active step). */
  surfaceRaised: string;
  /** Subtle chip / tile background. */
  surfaceChip: string;
  /** Card outline & divider color. */
  hairline: string;
  /** Empty track for bars / progress. */
  track: string;

  text: string;
  textMuted: string;
  textFaint: string;
  /** Text drawn on top of a solid accent fill. */
  onAccent: string;

  /** Default accent when a card does not specify `accentColor`. */
  accent: string;
  /** Secondary accent (comparison "A" side, step connectors, chart secondary). */
  accent2: string;
  positive: string;
  negative: string;
  /** Highlighter marker color behind emphasized phrases. */
  highlight: string;

  /** Backdrop dim scrim base color as "r, g, b". */
  scrim: string;
  shadow: string;
  shadowBlur: number;
  /** Card corner radius at 1080p. */
  radius: number;
  /** Card outline width at 1080p. */
  borderWidth: number;
  /** Global motion-card geometry & layout scale multiplier (0.7..1.5, default 1). */
  cardScale: number;
  /** Additional text size multiplier inside motion cards (0.75..1.5, default 1). */
  fontScale: number;
  /** Bottom subtitle/caption font size multiplier (0.7..1.6, default 1). */
  captionScale: number;

  fontSans: string;
  fontSerif: string;
  fontMono: string;
  /** Font used for hero titles, chapter slates and big numbers. */
  fontDisplay: string;
  displayWeight: number;
  /** Long-form quote body face. */
  quoteFont: "serif" | "sans";

  captionFill: string;
  captionStroke: string;
}

const SANS = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
const SERIF = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", "SimSun", serif`;
const MONO = `"JetBrains Mono", "Cascadia Code", "Consolas", monospace`;
const GROTESK = `"Inter", "Helvetica Neue", "Arial", "Noto Sans SC", "Microsoft YaHei", sans-serif`;
const APPLE_SANS = `"-apple-system", "SF Pro Display", "SF Pro Text", "PingFang SC", "Helvetica Neue", "Noto Sans SC", "Microsoft YaHei", sans-serif`;

/**
 * Default tokens reproduce the pre-theme Pie AICut look 1:1, so projects without a `theme`
 * render exactly as before.
 */
export const DEFAULT_THEME_TOKENS: ThemeTokens = {
  id: "default",
  name: "Pie AICut 默认暗调",
  mode: "dark",
  canvas: "#131314",
  canvasGlow: null,
  surface: "rgba(11, 16, 25, 0.92)",
  surfaceRaised: "rgba(20, 29, 44, 0.95)",
  surfaceChip: "rgba(255, 255, 255, 0.04)",
  hairline: "rgba(255, 255, 255, 0.14)",
  track: "rgba(255, 255, 255, 0.08)",
  text: "#f8fafc",
  textMuted: "#cbd5e1",
  textFaint: "#94a3b8",
  onAccent: "#0b1019",
  accent: "#e8c87a",
  accent2: "#86d0c2",
  positive: "#81c995",
  negative: "#f28b82",
  highlight: "rgba(232, 200, 122, 0.30)",
  scrim: "7, 11, 18",
  shadow: "rgba(0, 0, 0, 0.5)",
  shadowBlur: 24,
  radius: 14,
  borderWidth: 1.5,
  cardScale: 1,
  fontScale: 1,
  captionScale: 1,
  fontSans: SANS,
  fontSerif: SERIF,
  fontMono: MONO,
  fontDisplay: SANS,
  displayWeight: 800,
  quoteFont: "serif",
  captionFill: "#faf6ee",
  captionStroke: "rgba(8, 10, 15, 0.92)",
};

/** Official theme tokens keyed by asset id (`asset://official/<id>`). */
export const OFFICIAL_THEME_TOKENS: Readonly<Record<string, ThemeTokens>> = {
  "theme-gemini-obsidian": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-gemini-obsidian",
    name: "Gemini 极客暗调",
    canvas: "#131314",
    canvasGlow: "66, 133, 244",
    surface: "rgba(30, 31, 32, 0.94)",
    surfaceRaised: "rgba(40, 42, 44, 0.96)",
    surfaceChip: "rgba(168, 199, 250, 0.06)",
    hairline: "rgba(168, 199, 250, 0.16)",
    track: "rgba(255, 255, 255, 0.07)",
    text: "#e3e3e3",
    textMuted: "#c4c7c5",
    textFaint: "#8e918f",
    onAccent: "#062e6f",
    accent: "#a8c7fa",
    accent2: "#d7aefb",
    positive: "#81c995",
    negative: "#f28b82",
    highlight: "rgba(168, 199, 250, 0.26)",
    scrim: "19, 19, 20",
    radius: 20,
  },
  "theme-parchment-antique": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-parchment-antique",
    name: "羊皮纸古图",
    canvas: "#221c15",
    canvasGlow: "201, 138, 91",
    surface: "rgba(50, 41, 31, 0.93)",
    surfaceRaised: "rgba(64, 53, 40, 0.96)",
    surfaceChip: "rgba(232, 200, 122, 0.06)",
    hairline: "rgba(232, 200, 122, 0.24)",
    track: "rgba(244, 234, 213, 0.08)",
    text: "#f4ead5",
    textMuted: "#cbbca2",
    textFaint: "#9c8d74",
    onAccent: "#221c15",
    accent: "#e8c87a",
    accent2: "#c98a5b",
    positive: "#9fb88a",
    negative: "#d7836f",
    highlight: "rgba(232, 200, 122, 0.28)",
    scrim: "26, 20, 14",
    radius: 6,
    fontDisplay: SERIF,
    displayWeight: 900,
    captionFill: "#f4ead5",
    captionStroke: "rgba(26, 20, 14, 0.92)",
  },
  "theme-editorial-paper": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-editorial-paper",
    name: "编辑室纸白",
    mode: "light",
    canvas: "#f3efe6",
    canvasGlow: null,
    surface: "rgba(255, 253, 248, 0.97)",
    surfaceRaised: "rgba(243, 239, 230, 1)",
    surfaceChip: "rgba(26, 26, 26, 0.04)",
    hairline: "rgba(26, 26, 26, 0.16)",
    track: "rgba(26, 26, 26, 0.08)",
    text: "#161616",
    textMuted: "#4a4a48",
    textFaint: "#8a8780",
    onAccent: "#fffdf8",
    accent: "#d6402b",
    accent2: "#1f4e79",
    positive: "#2e7d4f",
    negative: "#c0392b",
    highlight: "rgba(255, 214, 92, 0.62)",
    scrim: "243, 239, 230",
    shadow: "rgba(60, 48, 30, 0.16)",
    shadowBlur: 30,
    radius: 4,
    borderWidth: 1,
    fontDisplay: SERIF,
    displayWeight: 900,
    quoteFont: "serif",
    captionFill: "#161616",
    captionStroke: "rgba(255, 253, 248, 0.94)",
  },
  "theme-documentary-noir": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-documentary-noir",
    name: "纪录片暗金",
    canvas: "#0d0b09",
    canvasGlow: "201, 164, 92",
    surface: "rgba(18, 15, 11, 0.90)",
    surfaceRaised: "rgba(30, 25, 18, 0.95)",
    surfaceChip: "rgba(201, 164, 92, 0.06)",
    hairline: "rgba(201, 164, 92, 0.32)",
    track: "rgba(243, 234, 216, 0.08)",
    text: "#f3ead8",
    textMuted: "#c2b59b",
    textFaint: "#8a7e68",
    onAccent: "#0d0b09",
    accent: "#c9a45c",
    accent2: "#a23b2e",
    positive: "#a3b18a",
    negative: "#c4553f",
    highlight: "rgba(201, 164, 92, 0.30)",
    scrim: "8, 6, 4",
    shadow: "rgba(0, 0, 0, 0.6)",
    shadowBlur: 32,
    radius: 2,
    borderWidth: 1,
    fontDisplay: SERIF,
    displayWeight: 900,
    quoteFont: "serif",
    captionFill: "#f3ead8",
    captionStroke: "rgba(8, 6, 4, 0.92)",
  },
  "theme-blackboard-math": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-blackboard-math",
    name: "黑板学术蓝",
    canvas: "#15191e",
    canvasGlow: "88, 196, 221",
    surface: "rgba(24, 30, 37, 0.92)",
    surfaceRaised: "rgba(32, 40, 50, 0.96)",
    surfaceChip: "rgba(88, 196, 221, 0.06)",
    hairline: "rgba(236, 233, 225, 0.16)",
    track: "rgba(236, 233, 225, 0.08)",
    text: "#ece9e1",
    textMuted: "#b9c2c9",
    textFaint: "#7b8793",
    onAccent: "#0e1418",
    accent: "#58c4dd",
    accent2: "#f4d35e",
    positive: "#83c167",
    negative: "#fc6255",
    highlight: "rgba(244, 211, 94, 0.30)",
    scrim: "12, 15, 19",
    radius: 10,
    fontDisplay: SERIF,
    displayWeight: 700,
    quoteFont: "serif",
  },
  "theme-swiss-mono": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-swiss-mono",
    name: "瑞士极简",
    mode: "light",
    canvas: "#ffffff",
    canvasGlow: null,
    surface: "rgba(255, 255, 255, 1)",
    surfaceRaised: "rgba(242, 242, 242, 1)",
    surfaceChip: "rgba(0, 0, 0, 0.035)",
    hairline: "rgba(0, 0, 0, 0.9)",
    track: "rgba(0, 0, 0, 0.08)",
    text: "#0a0a0a",
    textMuted: "#3d3d3d",
    textFaint: "#8c8c8c",
    onAccent: "#ffffff",
    accent: "#e30613",
    accent2: "#0a0a0a",
    positive: "#0a7d3b",
    negative: "#e30613",
    highlight: "rgba(227, 6, 19, 0.16)",
    scrim: "255, 255, 255",
    shadow: "rgba(0, 0, 0, 0)",
    shadowBlur: 0,
    radius: 0,
    borderWidth: 2,
    fontSans: GROTESK,
    fontDisplay: GROTESK,
    displayWeight: 900,
    quoteFont: "sans",
    captionFill: "#0a0a0a",
    captionStroke: "rgba(255, 255, 255, 0.96)",
  },
  "theme-apple-keynote": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-apple-keynote",
    name: "Apple 发布会亮白",
    mode: "light",
    canvas: "#f5f5f7",
    canvasGlow: "0, 113, 227",
    surface: "rgba(255, 255, 255, 0.96)",
    surfaceRaised: "rgba(245, 245, 247, 1)",
    surfaceChip: "rgba(0, 0, 0, 0.04)",
    hairline: "rgba(0, 0, 0, 0.09)",
    track: "rgba(0, 0, 0, 0.07)",
    text: "#1d1d1f",
    textMuted: "#515154",
    textFaint: "#86868b",
    onAccent: "#ffffff",
    accent: "#0071e3",
    accent2: "#6e6e73",
    positive: "#248a3d",
    negative: "#d70015",
    highlight: "rgba(0, 113, 227, 0.16)",
    scrim: "245, 245, 247",
    shadow: "rgba(0, 0, 0, 0.10)",
    shadowBlur: 36,
    radius: 22,
    borderWidth: 1,
    fontSans: APPLE_SANS,
    fontDisplay: APPLE_SANS,
    displayWeight: 700,
    quoteFont: "sans",
    captionFill: "#1d1d1f",
    captionStroke: "rgba(255, 255, 255, 0.96)",
  },
  "theme-apple-pro-dark": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-apple-pro-dark",
    name: "Apple Pro 暗黑",
    mode: "dark",
    canvas: "#000000",
    canvasGlow: "41, 151, 255",
    surface: "rgba(29, 29, 31, 0.92)",
    surfaceRaised: "rgba(44, 44, 46, 0.96)",
    surfaceChip: "rgba(255, 255, 255, 0.06)",
    hairline: "rgba(255, 255, 255, 0.12)",
    track: "rgba(255, 255, 255, 0.10)",
    text: "#f5f5f7",
    textMuted: "#a1a1a6",
    textFaint: "#6e6e73",
    onAccent: "#ffffff",
    accent: "#2997ff",
    accent2: "#bf5af2",
    positive: "#30d158",
    negative: "#ff453a",
    highlight: "rgba(41, 151, 255, 0.28)",
    scrim: "0, 0, 0",
    shadow: "rgba(0, 0, 0, 0.65)",
    shadowBlur: 38,
    radius: 22,
    borderWidth: 1,
    fontSans: APPLE_SANS,
    fontDisplay: APPLE_SANS,
    displayWeight: 700,
    quoteFont: "sans",
    captionFill: "#f5f5f7",
    captionStroke: "rgba(0, 0, 0, 0.94)",
  },
  "theme-linear-midnight": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-linear-midnight",
    name: "Linear 极客暗夜",
    mode: "dark",
    canvas: "#09090b",
    canvasGlow: "129, 140, 248",
    surface: "rgba(18, 18, 22, 0.93)",
    surfaceRaised: "rgba(28, 28, 35, 0.96)",
    surfaceChip: "rgba(129, 140, 248, 0.08)",
    hairline: "rgba(255, 255, 255, 0.10)",
    track: "rgba(255, 255, 255, 0.07)",
    text: "#f4f4f5",
    textMuted: "#a1a1aa",
    textFaint: "#71717a",
    onAccent: "#09090b",
    accent: "#818cf8",
    accent2: "#c084fc",
    positive: "#34d399",
    negative: "#fb7185",
    highlight: "rgba(129, 140, 248, 0.28)",
    scrim: "9, 9, 11",
    shadow: "rgba(0, 0, 0, 0.60)",
    shadowBlur: 28,
    radius: 14,
    borderWidth: 1,
    fontSans: GROTESK,
    fontDisplay: GROTESK,
    displayWeight: 700,
    quoteFont: "sans",
    captionFill: "#f4f4f5",
    captionStroke: "rgba(9, 9, 11, 0.94)",
  },
  "theme-notion-warm": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-notion-warm",
    name: "Notion 暖白笔记",
    mode: "light",
    canvas: "#fbfbfa",
    canvasGlow: null,
    surface: "rgba(255, 255, 255, 0.98)",
    surfaceRaised: "rgba(243, 242, 238, 1)",
    surfaceChip: "rgba(55, 53, 47, 0.05)",
    hairline: "rgba(55, 53, 47, 0.14)",
    track: "rgba(55, 53, 47, 0.08)",
    text: "#37352f",
    textMuted: "#6b6860",
    textFaint: "#9b9a97",
    onAccent: "#ffffff",
    accent: "#e16259",
    accent2: "#2f80ed",
    positive: "#0f7b6c",
    negative: "#d44c47",
    highlight: "rgba(251, 243, 219, 0.92)",
    scrim: "251, 251, 250",
    shadow: "rgba(55, 53, 47, 0.10)",
    shadowBlur: 22,
    radius: 10,
    borderWidth: 1,
    fontSans: SANS,
    fontDisplay: SANS,
    displayWeight: 700,
    quoteFont: "serif",
    captionFill: "#37352f",
    captionStroke: "rgba(251, 251, 250, 0.96)",
  },
  "theme-vox-journal": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-vox-journal",
    name: "Vox 信息图杂志",
    mode: "light",
    canvas: "#f7f4eb",
    canvasGlow: null,
    surface: "rgba(255, 254, 250, 0.98)",
    surfaceRaised: "rgba(240, 235, 221, 1)",
    surfaceChip: "rgba(20, 20, 20, 0.05)",
    hairline: "rgba(20, 20, 20, 0.22)",
    track: "rgba(20, 20, 20, 0.10)",
    text: "#141414",
    textMuted: "#45433e",
    textFaint: "#7d7970",
    onAccent: "#141414",
    accent: "#f4d03f",
    accent2: "#2b6cb0",
    positive: "#1e7e5c",
    negative: "#c53030",
    highlight: "rgba(244, 208, 63, 0.68)",
    scrim: "247, 244, 235",
    shadow: "rgba(20, 20, 20, 0.14)",
    shadowBlur: 20,
    radius: 4,
    borderWidth: 1.5,
    fontSans: GROTESK,
    fontDisplay: GROTESK,
    displayWeight: 900,
    quoteFont: "sans",
    captionFill: "#141414",
    captionStroke: "rgba(247, 244, 235, 0.96)",
  },
  "theme-cyber-neon": {
    ...DEFAULT_THEME_TOKENS,
    id: "theme-cyber-neon",
    name: "霓虹数据科技",
    mode: "dark",
    canvas: "#070b18",
    canvasGlow: "0, 240, 255",
    surface: "rgba(12, 18, 36, 0.92)",
    surfaceRaised: "rgba(18, 28, 54, 0.96)",
    surfaceChip: "rgba(0, 240, 255, 0.08)",
    hairline: "rgba(0, 240, 255, 0.28)",
    track: "rgba(255, 255, 255, 0.09)",
    text: "#eef6ff",
    textMuted: "#a8c0dd",
    textFaint: "#677c9c",
    onAccent: "#070b18",
    accent: "#00f0ff",
    accent2: "#ff2e93",
    positive: "#00f5a0",
    negative: "#ff3864",
    highlight: "rgba(0, 240, 255, 0.25)",
    scrim: "7, 11, 24",
    shadow: "rgba(0, 240, 255, 0.20)",
    shadowBlur: 30,
    radius: 12,
    borderWidth: 1.5,
    fontSans: GROTESK,
    fontDisplay: GROTESK,
    displayWeight: 800,
    quoteFont: "sans",
    captionFill: "#eef6ff",
    captionStroke: "rgba(7, 11, 24, 0.94)",
  },
};

/** Partial per-project token overrides (e.g. swap accent without authoring a new theme asset). */
export const ThemeOverridesSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));
export type ThemeOverrides = z.infer<typeof ThemeOverridesSchema>;

function themeIdFromUri(uri: string): string {
  const m = uri.trim().match(/^asset:\/\/(?:official|local|community)\/(?:[a-z0-9._-]+\/)?([a-z0-9._-]+?)(?:@[a-z0-9._-]+)?$/i);
  return (m ? m[1]! : uri.trim()).toLowerCase();
}

/**
 * Resolve the effective theme tokens for a project.
 * Unknown theme URIs fall back to the default tokens (never throws during rendering).
 */
export function resolveThemeTokens(themeUri?: string | null, overrides?: ThemeOverrides | null): ThemeTokens {
  const base = themeUri ? (OFFICIAL_THEME_TOKENS[themeIdFromUri(themeUri)] ?? DEFAULT_THEME_TOKENS) : DEFAULT_THEME_TOKENS;
  if (!overrides) return base;
  const merged: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (!(k in base) || k === "id") continue;
    const cur = (base as unknown as Record<string, unknown>)[k];
    if (k === "canvasGlow") merged[k] = typeof v === "string" ? v : null;
    else if (k === "mode") merged[k] = v === "light" ? "light" : "dark";
    else if (k === "quoteFont") merged[k] = v === "sans" ? "sans" : "serif";
    else if (k === "cardScale") {
      if (typeof v === "number" && Number.isFinite(v)) merged[k] = Math.max(0.7, Math.min(1.5, v));
    } else if (k === "fontScale") {
      if (typeof v === "number" && Number.isFinite(v)) merged[k] = Math.max(0.75, Math.min(1.5, v));
    } else if (k === "captionScale") {
      if (typeof v === "number" && Number.isFinite(v)) merged[k] = Math.max(0.7, Math.min(1.6, v));
    } else if (typeof v === typeof cur && v !== null) merged[k] = v;
  }
  return merged as unknown as ThemeTokens;
}

export function listOfficialThemeIds(): string[] {
  return Object.keys(OFFICIAL_THEME_TOKENS);
}
