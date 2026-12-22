import {
  PORTRAIT_LAYOUT_DEFAULTS as defaults,
  TextClipSchema,
  type CaptionCue,
  type MappieProject,
  type PortraitLayout,
  type Scene,
  type TextClip,
  type ThemeTokens,
} from "@mappie/schema";
import { captionTextClip, resolveCaptionStyle } from "./caption-styles.js";
import type { LayoutElementBox } from "./overlay-canvas.js";
import { drawTextClip } from "./text-layer.js";

/** The strip always contains the entire landscape composition, including its tracking marks. */
export function portraitContentRect(width: number, height: number, layout: PortraitLayout) {
  const w = Math.min(width, Math.round(height * 16 / 9));
  const h = Math.round(w * 9 / 16);
  const cy = (layout.contentY ?? defaults.contentY) * height;
  return { x: Math.round((width - w) / 2), y: Math.max(0, Math.min(height - h, Math.round(cy - h / 2))), w, h };
}

interface PortraitFrame {
  project: MappieProject;
  scene: Scene;
  theme: ThemeTokens;
  cue: CaptionCue | null;
  base: HTMLCanvasElement | null;
  overlay: HTMLCanvasElement;
  /** Only the primary output needs a hit-test / layout report. */
  elements?: LayoutElementBox[];
}

/** Shared by the live companion, portrait-only playback, agent captures and export workers. */
export function drawPortraitFrame(ctx: CanvasRenderingContext2D, frame: PortraitFrame): LayoutElementBox[] {
  const { project, scene, theme, cue, base, overlay } = frame;
  const layout = project.portraitLayout ?? {};
  const { width, height } = ctx.canvas;
  const strip = portraitContentRect(width, height, layout);
  const elements = (frame.elements ?? []).map((el): LayoutElementBox => {
    const [nx, ny, nw, nh] = el.normBox;
    const x = strip.x + nx * strip.w;
    const y = strip.y + ny * strip.h;
    const w = nw * strip.w;
    const h = nh * strip.h;
    return {
      ...el, x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h),
      normBox: [x / width, y / height, w / width, h / height],
    };
  });

  ctx.save();
  ctx.fillStyle = layout.background ?? defaults.background;
  ctx.fillRect(0, 0, width, height);
  if (base) ctx.drawImage(base, strip.x, strip.y, strip.w, strip.h);
  ctx.drawImage(overlay, strip.x, strip.y, strip.w, strip.h);
  const style = resolveCaptionStyle(scene.captionStyle, project.captionStyle);
  const fontFamily = (typeof style === "object" && style.fontFamily) || "theme-sans";
  const draw = (clip: TextClip, kind: "text-clip" | "caption") => {
    const box = drawTextClip(ctx, width, height, {
      clip, elapsedSec: 0.5, durationSec: 1, clipStartSec: 0, sceneDurationSec: 1, captions: [], leadSec: 0,
    }, theme);
    if (!box) return;
    const { x, y, width: w, height: h } = box;
    elements.push({
      id: clip.id, kind, label: box.lines.join("\n"), anchor: "center", opacity: box.opacity,
      x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h),
      normBox: [x / width, y / height, w / width, h / height],
      zIndex: 100, drawOrder: elements.length, warning: box.warning,
    });
  };
  const title = layout.title?.trim();
  const label = (layout.sceneLabels && Object.hasOwn(layout.sceneLabels, scene.id)
    ? layout.sceneLabels[scene.id] : layout.label)?.trim();
  const common = {
    from: { sec: 0 }, to: { sec: 1 }, fadeSec: 0, fontFamily, color: "#F5F5F7",
    shadowColor: "#00000090", shadowBlur: 12, shadowY: 2, strokeWidth: 0,
  };
  if (title) draw(TextClipSchema.parse({
    ...common, id: "portrait-title", text: title, x: 0.5, y: layout.titleY ?? defaults.titleY,
    fontSize: layout.titleSize ?? defaults.titleSize, fontWeight: 700, maxWidth: 0.92,
  }), "text-clip");
  if (label) draw(TextClipSchema.parse({
    ...common, id: "portrait-label", text: label, x: 0.47, y: layout.labelY ?? defaults.labelY,
    fontSize: layout.labelSize ?? defaults.labelSize, fontWeight: 600, maxWidth: 0.76,
    box: { color: "#252528ED", radius: 24, paddingX: 28, paddingY: 15 },
  }), "text-clip");
  if (cue && style !== "none") {
    // Keep the source words, emphasis and timestamps. Only the portrait typography is independent.
    const clip = captionTextClip(typeof style === "object" ? style : common, {
      ...cue, x: 0.47, y: layout.captionY ?? defaults.captionY, fontSize: layout.captionSize ?? defaults.captionSize,
      maxWidth: 0.81, maxCharsPerLine: project.meta.maxCaptionCharsPerLine ?? 16,
    });
    if (clip) draw(clip, "caption");
  }
  ctx.restore();
  return elements;
}
