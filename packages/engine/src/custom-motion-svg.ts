import { DEFAULT_THEME_TOKENS, type MotionCardItem, type ThemeTokens } from "@mappie/schema";
import {
  clamp01,
  drawCardSurface,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  resolveCardBox,
  scaledWidthCap,
  setFont,
  withAlpha,
  type MotionFrame,
} from "./motion-kit.js";
import { interpolateTemplateString, resolveNumberExpr } from "./custom-motion-expr.js";

/**
 * Track A2: Sanitized frame-driven SVG custom motion card renderer (`trustLevel: "data"`).
 * Evaluates `{{expr}}` placeholders and `data-pie-anim="..."` attributes per frame,
 * then rasterizes the resulting SVG deterministically to an offscreen bitmap.
 */

export interface ParsedCustomMotionSvg {
  rawSvg: string;
  width: number;
  height: number;
}

export interface RenderedSvgCardBounds {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SvgBitmapLike = CanvasImageSource & { close?: () => void };

export type SvgRasterizer = (svgMarkup: string, width: number, height: number) => Promise<SvgBitmapLike | null>;

const FORBIDDEN_SVG_TAGS_RE =
  /<\s*(script|foreignObject|iframe|object|embed|applet|meta|base|link)\b/i;
const FORBIDDEN_EVENT_ATTR_RE = /(?:^|[\s"'/;])on[a-z0-9_-]+\s*=/i;
const FORBIDDEN_PROTOCOL_RE = /(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i;
const REF_ATTR_RE = /(?:^|\s)(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')|(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;

function isExternalReferenceUrl(raw: string): boolean {
  const val = raw.trim().toLowerCase();
  if (!val || val.startsWith("#")) return false;
  if (val.startsWith("data:image/")) return false;
  return (
    val.startsWith("http://") ||
    val.startsWith("https://") ||
    val.startsWith("//") ||
    val.startsWith("file://") ||
    val.startsWith("javascript:") ||
    val.startsWith("vbscript:") ||
    val.startsWith("data:")
  );
}

export function sanitizeCustomMotionSvg(rawSvg: string): ParsedCustomMotionSvg {
  const trimmed = rawSvg.trim();
  if (!trimmed || !/<\s*svg\b/i.test(trimmed)) {
    throw new Error("自定义 SVG 动效卡片缺少根 <svg> 标签");
  }
  if (FORBIDDEN_SVG_TAGS_RE.test(trimmed)) {
    throw new Error("自定义 SVG 禁止包含 <script>、<foreignObject>、<iframe>、<object> 等不安全标签");
  }
  if (FORBIDDEN_EVENT_ATTR_RE.test(trimmed)) {
    throw new Error("自定义 SVG 禁止包含 onload/onclick/onerror 等内联事件脚本属性");
  }
  if (FORBIDDEN_PROTOCOL_RE.test(trimmed)) {
    throw new Error("自定义 SVG 禁止包含 javascript:/vbscript: 危险协议");
  }

  REF_ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = REF_ATTR_RE.exec(trimmed)) !== null) {
    const val = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
    if (isExternalReferenceUrl(val)) {
      throw new Error(`自定义 SVG 禁止引用外部或非安全 URL: ${val}`);
    }
  }
  CSS_URL_RE.lastIndex = 0;
  while ((m = CSS_URL_RE.exec(trimmed)) !== null) {
    const val = m[1] ?? m[2] ?? m[3] ?? "";
    if (isExternalReferenceUrl(val)) {
      throw new Error(`自定义 SVG url() 禁止引用外部或非安全地址: ${val}`);
    }
  }

  const openTagMatch = trimmed.match(/<svg\b([^>]*)>/i);
  const attrs = openTagMatch?.[1] ?? "";
  let width = 680;
  let height = 340;

  const vbMatch = attrs.match(/\bviewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (vbMatch) {
    const parts = (vbMatch[1] ?? vbMatch[2] ?? "")
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2]! > 0 && Number.isFinite(parts[3]) && parts[3]! > 0) {
      width = parts[2]!;
      height = parts[3]!;
    }
  }
  const wAttr = attrs.match(/\bwidth\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  const hAttr = attrs.match(/\bheight\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (wAttr && !String(wAttr[1] ?? wAttr[2]).includes("{{")) {
    const n = parseFloat(String(wAttr[1] ?? wAttr[2] ?? ""));
    if (Number.isFinite(n) && n > 0) width = n;
  }
  if (hAttr && !String(hAttr[1] ?? hAttr[2]).includes("{{")) {
    const n = parseFloat(String(hAttr[1] ?? hAttr[2] ?? ""));
    if (Number.isFinite(n) && n > 0) height = n;
  }

  return { rawSvg: trimmed, width, height };
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function applyEaseByName(name: string, t: number): number {
  const c = clamp01(t);
  switch (name.trim()) {
    case "easeInOutCubic":
      return easeInOutCubic(c);
    case "easeOutBack":
      return easeOutBack(c);
    case "easeOutExpo":
      return easeOutExpo(c);
    case "linear":
      return c;
    case "easeOutCubic":
    default:
      return easeOutCubic(c);
  }
}

function interpolateValueRange(fromStr: string, toStr: string, easedT: number, scope: Record<string, unknown>): string {
  const fromClean = fromStr.trim();
  const toClean = toStr.trim();
  const fromNum = Number(fromClean);
  const toNum = Number(toClean);
  if (Number.isFinite(fromNum) && Number.isFinite(toNum)) {
    const val = fromNum + (toNum - fromNum) * easedT;
    return Number.isInteger(fromNum) && Number.isInteger(toNum) && Math.abs(easedT - 1) < 1e-6
      ? String(toNum)
      : val.toFixed(3).replace(/\.?0+$/, "");
  }

  // Evaluate expressions when numeric strings don't parse directly (e.g. "0 -> params.maxW")
  const evalFrom = resolveNumberExpr(fromClean, scope, Number.NaN);
  const evalTo = resolveNumberExpr(toClean, scope, Number.NaN);
  if (Number.isFinite(evalFrom) && Number.isFinite(evalTo)) {
    const val = evalFrom + (evalTo - evalFrom) * easedT;
    return val.toFixed(3).replace(/\.?0+$/, "");
  }

  // Interpolate embedded numeric slots identically formatted (e.g. translate(0, 24) -> translate(0, 0))
  const fromNums: number[] = [];
  const toNums: number[] = [];
  const NUM_RE = /-?\d+(?:\.\d+)?/g;
  const fromTemplate = fromClean.replace(NUM_RE, (s) => {
    fromNums.push(Number(s));
    return "\u0000";
  });
  const toTemplate = toClean.replace(NUM_RE, (s) => {
    toNums.push(Number(s));
    return "\u0000";
  });
  if (fromTemplate === toTemplate && fromNums.length > 0 && fromNums.length === toNums.length) {
    let idx = 0;
    return fromTemplate.replace(/\u0000/g, () => {
      const a = fromNums[idx]!;
      const b = toNums[idx]!;
      idx += 1;
      const v = a + (b - a) * easedT;
      return v.toFixed(3).replace(/\.?0+$/, "");
    });
  }

  return easedT >= 0.5 ? toClean : fromClean;
}

function applyDataPieAnimAttr(
  openTag: string,
  animSpec: string,
  progress: number,
  scope: Record<string, unknown>,
): string {
  const rules = animSpec
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  let tag = openTag.replace(/\sdata-pie-anim\s*=\s*(?:"[^"]*"|'[^']*')/i, "");

  for (const rule of rules) {
    // Supported syntax: "width: 0 -> 260, ease: easeOutCubic, start: 0.1, end: 0.85"
    const segments = rule.split(",").map((s) => s.trim()).filter(Boolean);
    if (segments.length === 0) continue;
    const main = segments[0]!;
    const colonIdx = main.indexOf(":");
    if (colonIdx <= 0) continue;
    const attrName = main.slice(0, colonIdx).trim();
    if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attrName) || /^on/i.test(attrName)) continue;
    const rangeExpr = main.slice(colonIdx + 1).trim();
    const arrowIdx = rangeExpr.indexOf("->");
    if (arrowIdx < 0) continue;
    const fromVal = rangeExpr.slice(0, arrowIdx).trim();
    const toVal = rangeExpr.slice(arrowIdx + 2).trim();

    let easeName = "easeOutCubic";
    let startFrac = 0;
    let endFrac = 1;
    for (let i = 1; i < segments.length; i++) {
      const kv = segments[i]!;
      const eq = kv.indexOf(":");
      if (eq <= 0) continue;
      const k = kv.slice(0, eq).trim().toLowerCase();
      const v = kv.slice(eq + 1).trim();
      if (k === "ease") easeName = v;
      else if (k === "start") {
        const n = Number(v);
        if (Number.isFinite(n)) startFrac = clamp01(n);
      } else if (k === "end") {
        const n = Number(v);
        if (Number.isFinite(n)) endFrac = clamp01(n);
      }
    }

    const localT = clamp01((progress - startFrac) / Math.max(0.0001, endFrac - startFrac));
    const eased = applyEaseByName(easeName, localT);
    const interpolated = interpolateValueRange(fromVal, toVal, eased, scope);

    const existingAttrRe = new RegExp(`(\\s${attrName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=\\s*)(?:"[^"]*"|'[^']*')`, "i");
    if (existingAttrRe.test(tag)) {
      tag = tag.replace(existingAttrRe, `$1"${escapeXml(interpolated)}"`);
    } else if (tag.endsWith("/>")) {
      tag = `${tag.slice(0, -2)} ${attrName}="${escapeXml(interpolated)}"/>`;
    } else if (tag.endsWith(">")) {
      tag = `${tag.slice(0, -1)} ${attrName}="${escapeXml(interpolated)}">`;
    }
  }
  return tag;
}

export function renderSvgTemplateFrameMarkup(
  parsed: ParsedCustomMotionSvg,
  card: MotionCardItem,
  state: { progress: number; elapsedSec: number; durationSec: number; scale: number },
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): string {
  const effectiveTheme: ThemeTokens = card.accentColor
    ? { ...theme, accent: card.accentColor }
    : theme;
  const scope: Record<string, unknown> = {
    progress: clamp01(state.progress),
    elapsedSec: Math.max(0, state.elapsedSec),
    durationSec: Math.max(0.01, state.durationSec),
    scale: state.scale,
    width: parsed.width,
    height: parsed.height,
    card,
    params: card.params ?? {},
    items: card.items ?? [],
    count: (card.items ?? []).length,
    theme: effectiveTheme,
  };

  let markup = interpolateTemplateString(parsed.rawSvg, scope, escapeXml);
  markup = markup.replace(
    /<([a-zA-Z][a-zA-Z0-9_.:-]*)\b([^>]*\bdata-pie-anim\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*)>/gi,
    (fullTag, _tagName, _attrs, dq: string | undefined, sq: string | undefined) => {
      const animSpec = dq ?? sq ?? "";
      return applyDataPieAnimAttr(fullTag, animSpec, clamp01(state.progress), scope);
    },
  );
  return markup;
}

export function resolveSvgCardDimensions(
  f: MotionFrame,
  parsed: ParsedCustomMotionSvg,
  anchor: MotionCardItem["anchor"],
): { x: number; y: number; width: number; height: number } {
  const scale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
  const maxW = scaledWidthCap(f, 0.92);
  const rawW = parsed.width * scale;
  const cardW = Math.max(40, Math.round(Math.min(maxW, rawW)));
  const ratio = parsed.width > 0 ? cardW / parsed.width : scale;
  const cardH = Math.max(32, Math.round(parsed.height * ratio));
  const [x, y] = resolveCardBox(f, anchor, cardW, cardH);
  return { x, y, width: cardW, height: cardH };
}

export const defaultBrowserSvgRasterizer: SvgRasterizer = async (svgMarkup, width, height) => {
  if (typeof Blob === "undefined" || typeof Image === "undefined" || typeof URL === "undefined") {
    return null;
  }
  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolveImg, rejectImg) => {
      const el = new Image(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
      el.onload = () => resolveImg(el);
      el.onerror = () => rejectImg(new Error("SVG rasterize failed"));
      el.src = url;
    });
    if (typeof createImageBitmap === "function") {
      return await createImageBitmap(img);
    }
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
};

export function drawCustomSvgCardBitmap(
  f: MotionFrame,
  card: MotionCardItem,
  parsed: ParsedCustomMotionSvg,
  bitmap: SvgBitmapLike | null | undefined,
): RenderedSvgCardBounds {
  const { ctx, theme } = f;
  const box = resolveSvgCardDimensions(f, parsed, card.anchor);
  if (bitmap) {
    ctx.drawImage(bitmap, box.x, box.y, box.width, box.height);
  } else {
    drawCardSurface(f, box.x, box.y, box.width, box.height, {
      stroke: withAlpha(card.accentColor || theme.accent, 0.45),
      shadow: theme.mode === "light",
    });
    setFont(ctx, 600, Math.max(12, Math.round(16 * f.s)), theme.fontSans);
    ctx.fillStyle = withAlpha(theme.text, 0.85);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(card.title || card.template, box.x + box.width / 2, box.y + box.height / 2, Math.max(40, box.width - 24));
  }
  return {
    id: card.id,
    template: card.template,
    title: card.title,
    anchor: card.anchor,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
  };
}
