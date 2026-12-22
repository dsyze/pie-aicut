import { z } from "zod";
import { SceneMapKitSchema } from "./map-kit.js";
import { SpeedRampSchema } from "./speed-ramp.js";
import { ThemeOverridesSchema } from "./themes.js";
import { TimeAnchorSchema } from "./time-anchor.js";
import { safeAreaMetaFields } from "./safe-area.js";
import { expandTextClip, HEX_COLOR_ALPHA, TextBoxSchema, TextColorSchema, TextSpanSchema, TextStyleUriSchema } from "./text-style.js";
import {
  Scene3DParamDefSchema,
  Scene3DParamValueSchema,
  Scene3DPostProcessSchema,
  Scene3DStudioPresetSchema,
} from "./scene3d.js";

export { TimeAnchorSchema, type TimeAnchor } from "./time-anchor.js";
export * from "./speed-ramp.js";
export { SafeAreaSchema, type SafeArea } from "./safe-area.js";
export * from "./text-style.js";
export * from "./scene3d.js";

export const ProjectionSchema = z.object({
  type: z.literal("laea").default("laea"),
  lon0: z.number().min(-180).max(180).default(104.5),
  lat0: z.number().min(-90).max(90).default(35.0),
});
export type ProjectionConfig = z.infer<typeof ProjectionSchema>;

export const ElevationConfigSchema = z.object({
  source: z.enum(["terrarium", "copernicus-local"]).default("terrarium"),
  exaggeration: z.number().min(0.1).max(10).default(2.2),
  reliefHeightKm: z.number().min(0).max(120).default(24.0),
});
export type ElevationConfig = z.infer<typeof ElevationConfigSchema>;

export const BakedBasemapSchema = z.object({
  /** Baked basemap image URL, relative path, or asset:// URI (WebP / JPG / PNG). */
  url: z.string().min(1),
  /** Projected LAEA bounds [minX, minY, maxX, maxY] in meters (matches Blender basemap.meta.json). */
  boundsMeters: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  /** Optional projection center check (defaults to project.map.projection). */
  lon0: z.number().min(-180).max(180).optional(),
  lat0: z.number().min(-90).max(90).optional(),
  /** Baked texture kind: full graded Cycles basemap or monochrome Cycles relief shade. */
  mode: z.enum(["cycles-basemap", "cycles-shade"]).default("cycles-basemap"),
});
export type BakedBasemapConfig = z.infer<typeof BakedBasemapSchema>;

export const LightingConfigSchema = z.object({
  sunAzimuthDeg: z.number().min(0).max(360).default(315),
  sunAltitudeDeg: z.number().min(5).max(85).default(36),
  shadowSoftness: z.number().min(0).max(1).default(0.45),
  ambientOcclusion: z.number().min(0).max(1).default(0.55),
});
export type LightingConfig = z.infer<typeof LightingConfigSchema>;

export const StylePresetSchema = z.enum([
  "mappie-classic-dark",
  "parchment-antique",
  "tactical-slate",
]);
export type StylePreset = z.infer<typeof StylePresetSchema>;

export const FactionSchema = z.object({
  name: z.string().min(1),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  stroke: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  /** Territory fill opacity (0..1). Omit for the engine's built-in default. */
  fillOpacity: z.number().min(0).max(1).optional(),
  /** Draw 45° hatch lines over this faction's territory (occupied / disputed land). */
  hatched: z.boolean().optional(),
  /** Hatch line color (default dark red-brown `#3a0e06`). */
  hatchColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  legend: z.boolean().default(true),
});
export type Faction = z.infer<typeof FactionSchema>;

export const LabelOffsetSchema = z.enum(["right", "left", "top", "bottom"]);
export type LabelOffset = z.infer<typeof LabelOffsetSchema>;

export const PlaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  lon: z.number().min(-180).max(180),
  lat: z.number().min(-90).max(90),
  tier: z.enum(["capital", "major", "city", "battle", "region"]).default("city"),
  labelOffset: LabelOffsetSchema.optional(),
  /** Marker shape: `dot` (default), `diamond` (battlefield), `ring` (island / hollow marker). */
  symbol: z.enum(["dot", "diamond", "ring"]).optional(),
  /** Marker color; diamonds default to battle red, everything else to the tier color. */
  symbolColor: z.string().optional(),
});
export type Place = z.infer<typeof PlaceSchema>;

export const RouteSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["attack", "retreat", "dashed", "railway", "blockade", "frontline", "trail"]).default("attack"),
  faction: z.string().min(1),
  waypoints: z.array(z.tuple([z.number(), z.number()])).min(2),
  widthPx: z.number().min(1).max(24).default(5.0),
  /** Arrowhead size multiplier (default 1, 0 = plain line). Railways, front lines and blockades never have one. */
  arrowScale: z.number().min(0).max(3).optional(),
  label: z
    .object({
      text: z.string().min(1),
      at: z.enum(["start", "end"]).default("start"),
      dx: z.number().default(0),
      dy: z.number().default(0),
    })
    .optional(),
});
export type Route = z.infer<typeof RouteSchema>;

export const MediaItemSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  caption: z.string().default(""),
  license: z.string().default("Public domain"),
  sourceUrl: z.string().optional(),
});
export type MediaItem = z.infer<typeof MediaItemSchema>;

export const CameraKeyframeSchema = z.object({
  at: TimeAnchorSchema,
  center: z.tuple([z.number(), z.number()]),
  widthKm: z.number().positive(),
  pitchDeg: z.number().min(0).max(70).default(0),
  bearingDeg: z.number().min(-180).max(180).default(0),
  ease: z.enum(["linear", "easeInOutCubic"]).default("easeInOutCubic"),
});
export type CameraKeyframe = z.infer<typeof CameraKeyframeSchema>;

export const TerritoryChangeSchema = z.object({
  regionId: z.string().min(1),
  toFaction: z.string().min(1),
  at: TimeAnchorSchema,
  durationSec: z.number().min(0).default(0.8),
  mode: z.enum(["fade", "ripple"]).default("ripple"),
});
export type TerritoryChange = z.infer<typeof TerritoryChangeSchema>;

export const RouteEventSchema = z.object({
  routeId: z.string().min(1),
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
  /** Growth pacing: `linear` (default) or `smooth` (quick start, long settle into the target). */
  ease: z.enum(["linear", "smooth"]).optional(),
  /** Keep the drawn route until the END of this later scene ID instead of clearing it with its own scene. */
  until: z.string().min(1).optional(),
  /** Fade the route out over this many seconds after its last scene (default 0 = cut with the scene). */
  fadeOutSec: z.number().min(0).max(5).optional(),
});
export type RouteEvent = z.infer<typeof RouteEventSchema>;

export const CaptionWordSchema = z.object({
  text: z.string().min(1),
  /** Seconds relative to voice start (same time base as the cue `start` / `end`). */
  start: z.number().min(0),
  end: z.number().min(0),
});
export type CaptionWord = z.infer<typeof CaptionWordSchema>;

export const PipEventSchema = z.object({
  mediaId: z.string().min(1),
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
  position: z.enum(["top-right", "bottom-right", "top-left"]).default("top-right"),
});
export type PipEvent = z.infer<typeof PipEventSchema>;

export const MotionCardItemSpecSchema = z.object({
  label: z.string().min(1),
  value: z.number().optional(),
  highlight: z.boolean().optional(),
  detail: z.string().optional(),
  /** `compare-split` only: which column this row belongs to. */
  side: z.enum(["left", "right"]).optional(),
  /** Per-item unit, overrides the card-level `unit`. */
  unit: z.string().optional(),
  /** Fixed decimal places when formatting `value` (0..6). Overrides card-level `decimals` and auto-detection. */
  decimals: z.number().int().min(0).max(6).optional(),
  /** Optional SVG icon ID from `icons_search` (e.g. "cpu", "trending-up", "solid-star") or inline `path:...` / `<svg>`. */
  icon: z.string().min(1).optional(),
  /** `data-table` only: remaining cell values for columns 2..N (falls back to splitting `detail` by `|`). */
  cells: z.array(z.string()).optional(),
  /**
   * `kinetic-type` only: when this word / beat starts (scene-local anchor: sec, pct, caption keyword
   * or music `beat`). Omitted items are spread evenly across the card window.
   */
  at: TimeAnchorSchema.optional(),
});
export type MotionCardItemSpec = z.infer<typeof MotionCardItemSpecSchema>;

export const BuiltinMotionTemplateSchema = z.enum([
  // Science pack (v1.0)
  "title-hero",
  "formula-callout",
  "code-card",
  "flow-steps",
  "metric-bars",
  // Editorial pack (official presets wave 1)
  "chapter-card",
  "lower-third",
  "quote-highlight",
  "kpi-counter",
  "compare-split",
  "timeline-axis",
  "line-chart",
  // Editorial pack (official presets wave 2)
  "callout-spotlight",
  "bullet-list",
  "donut-chart",
  "data-table",
  "kinetic-callout",
  // Course focus kit (screen-recording / tutorial annotations)
  "keystroke-badge",
  "cursor-click",
  "pen-annotate",
  // Fast-cut / keynote kinetic typography kit
  "kinetic-type",
]);
export type BuiltinMotionTemplate = z.infer<typeof BuiltinMotionTemplateSchema>;

export const CustomMotionTemplateUriSchema = z
  .string()
  .regex(
    /^asset:\/\/(local\/[a-zA-Z0-9._-]+|community\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+)$/,
    "Custom motion template must be asset://local/<id> or asset://community/<namespace>/<id>",
  );

export const MotionTemplateSchema = z.union([
  BuiltinMotionTemplateSchema,
  CustomMotionTemplateUriSchema,
]);
export type MotionTemplate = z.infer<typeof MotionTemplateSchema>;

export function isCustomMotionTemplateUri(template: string): boolean {
  return CustomMotionTemplateUriSchema.safeParse(template).success;
}

export const MotionAnchorSchema = z.enum([
  "top-right",
  "bottom-right",
  "top-left",
  "bottom-left",
  "center",
  "lower-third",
]);
export type MotionAnchor = z.infer<typeof MotionAnchorSchema>;

export const MediaEaseSchema = z.enum([
  "linear",
  "easeOutCubic",
  "easeInOutCubic",
  "easeOutBack",
  "easeOutExpo",
]);
export type MediaEase = z.infer<typeof MediaEaseSchema>;

export const MediaTransitionKindSchema = z.enum([
  "none",
  /** Hard cut: appear / disappear on the exact frame (alias of "none", reads better in fast-cut edits). */
  "cut",
  "fade",
  "pop",
  "slide-up",
  "slide-down",
  "slide-left",
  "slide-right",
  "zoom-in",
  "zoom-out",
  "wipe-left",
  "wipe-right",
  "wipe-up",
  "tilt-in",
]);
export type MediaTransitionKind = z.infer<typeof MediaTransitionKindSchema>;

export const MediaTransitionObjectSchema = z.object({
  kind: MediaTransitionKindSchema,
  durationSec: z.number().min(0.05).max(3).optional(),
  ease: MediaEaseSchema.optional(),
  /** Slide travel fraction relative to canvas dimension (0.02..1, default 0.14). */
  distance: z.number().min(0.02).max(1).optional(),
});
export const MediaTransitionSpecSchema = z.union([
  MediaTransitionKindSchema,
  MediaTransitionObjectSchema,
]);
export type MediaTransitionSpec = z.infer<typeof MediaTransitionSpecSchema>;

export const KineticTypeModeSchema = z.enum([
  /** One word per beat, full-frame, hard cut between words (keynote / reels word slam). */
  "word-slam",
  /** Headline glyphs (CJK char / Latin word) rise in one after another. */
  "stagger",
  /** Static `title` prefix + rotating `items[].label` words sliding in place ("更快 → 更强 → 更薄"). */
  "swap",
  /** Giant counting hero number (`items[0].value` + `unit`) with label. */
  "hero-number",
  /** Giant knock-out text: backdrop fills the frame and the footage shows through the letters, then zooms through. */
  "mask",
]);
export type KineticTypeMode = z.infer<typeof KineticTypeModeSchema>;

export const KineticBackdropSchema = z.enum([
  /** Transparent (overlay on footage / scene background). */
  "none",
  /** Theme canvas color. */
  "canvas",
  /** Theme accent color (text switches to `onAccent`). */
  "accent",
  /** Inverted: theme text color as background, canvas color as text. */
  "invert",
  /** Alternates canvas / invert on every word (word-slam). */
  "alternate",
]);
export type KineticBackdrop = z.infer<typeof KineticBackdropSchema>;

export const MotionCardItemSchema = z.object({
  id: z.string().min(1),
  template: MotionTemplateSchema,
  title: z.string().default(""),
  subtitle: z.string().optional(),
  body: z.string().optional(),
  /** Small eyebrow line: chapter number, speaker tag, quote attribution. */
  kicker: z.string().optional(),
  /** Source / citation line rendered in the card footer. */
  footnote: z.string().optional(),
  /** Unit suffix for numbers (`kpi-counter`, `metric-bars`, `line-chart`, `donut-chart`). */
  unit: z.string().optional(),
  /** Default decimal places for numeric items on this card (0..6). */
  decimals: z.number().int().min(0).max(6).optional(),
  /** Explicit upper axis / bar scale bound (`metric-bars`). */
  maxValue: z.number().positive().optional(),
  /** Column headers (`compare-split`: 2 cols; `data-table`: 2–6 cols). */
  columns: z.array(z.string().min(1)).min(2).max(6).optional(),
  /** `callout-spotlight` only: normalized `[x, y]` focal point on canvas (0..1). */
  target: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
  /** `callout-spotlight` only: normalized spotlight radius as fraction of canvas short edge (0.02..0.45). */
  targetRadius: z.number().min(0.02).max(0.45).optional(),
  /** `bullet-list` only: row marker style (`numbered` default, `check`, or `bullet`). */
  listStyle: z.enum(["bullet", "numbered", "check"]).optional(),
  /**
   * `cursor-click`: ordered cursor waypoints (normalized 0..1, `click` = ripple at that stop, `label` = tooltip).
   * `pen-annotate`: shape geometry — circle/box use points[0..1] as opposite corners (or `target`+`targetRadius`),
   * underline/arrow use points[0] → points[1], check/cross use points[0] as center.
   * Accepts either `{ x, y, click?, label? }` objects or `[x, y]` numeric tuples (auto-normalized to `{ x, y }`).
   */
  points: z
    .array(
      z.preprocess(
        (val) =>
          Array.isArray(val) && val.length >= 2 && typeof val[0] === "number" && typeof val[1] === "number"
            ? { x: val[0], y: val[1] }
            : val,
        z.object({
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          click: z.boolean().optional(),
          label: z.string().optional(),
        }),
      ),
    )
    .max(12)
    .optional(),
  /** `pen-annotate` only: hand-drawn marker shape. */
  penShape: z.enum(["circle", "box", "underline", "arrow", "check", "cross"]).optional(),
  /** Optional card-level SVG icon ID from `icons_search` (e.g. "rocket", "solid-shield") or inline `path:...` / `<svg>`. */
  icon: z.string().min(1).optional(),
  items: z.array(MotionCardItemSpecSchema).default([]),
  anchor: MotionAnchorSchema.default("center"),
  /** Optional card-level geometry scale multiplier (0.6..1.6, multiplies with theme cardScale). */
  scale: z.number().min(0.6).max(1.6).optional(),
  /** Optional: when omitted the active project theme accent is used. */
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  backdropDim: z.number().min(0).max(1).default(0),
  /**
   * Optional card entrance. Omitted = default ~0.3s opacity fade. `"cut"` / `"none"` = hard cut on the
   * exact frame (fast-cut edits); other kinds (pop, slide-*, zoom-*, wipe-*, tilt-in, fade) reuse the media transition set.
   */
  enter: MediaTransitionSpecSchema.optional(),
  /** Optional card exit (same values as `enter`; omitted = default ~0.3s opacity fade). */
  exit: MediaTransitionSpecSchema.optional(),
  /**
   * Internal animation speed multiplier (0.25..4, default 1). Use 1.5–3 when a card is only on screen
   * for 0.3–0.8s so its entrance choreography completes before the next cut.
   */
  tempo: z.number().min(0.25).max(4).optional(),
  /** `kinetic-type` only: typography mode (default `word-slam`). */
  kineticMode: KineticTypeModeSchema.optional(),
  /** `kinetic-type` only: full-frame backdrop behind the type (default `none`; `mask` mode defaults to `canvas`). */
  backdrop: KineticBackdropSchema.optional(),
  /** Layer stacking order across videoClips (0), scene3dClips (5), imageClips (10), motionCards (15), textClips (20), iconStickers (30). Higher draws on top. */
  zIndex: z.number().min(-100).max(100).optional(),
  /** Custom parameters passed to `asset://local/...` or `asset://community/...` custom motion cards. */
  params: z.record(z.string(), z.unknown()).optional(),
  /** Optional SFX ID from `sfx_search` (e.g. "pop-soft", "marker-swipe") triggered when the card enters. */
  sfx: z.string().min(1).optional(),
  sfxVolume: z.number().min(0).max(2).optional(),
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
});
export type MotionCardItem = z.infer<typeof MotionCardItemSchema>;

export const IconStickerAnimationSchema = z.enum([
  "pop",
  "fade",
  "draw",
  "float",
  "pulse",
  "none",
]);
export type IconStickerAnimation = z.infer<typeof IconStickerAnimationSchema>;

export const IconStickerBgShapeSchema = z.enum(["none", "circle", "rounded", "pill"]);
export type IconStickerBgShape = z.infer<typeof IconStickerBgShapeSchema>;

export const IconStickerSchema = z.object({
  id: z.string().min(1),
  /** Built-in icon ID from `icons_search` (e.g. "cpu", "solid-star") or inline `path:...` / `fill:...` / `<svg>...</svg>`. */
  icon: z.string().min(1),
  /** Normalized horizontal center on canvas (0..1). */
  x: z.number().min(0).max(1).default(0.5),
  /** Normalized vertical center on canvas (0..1). */
  y: z.number().min(0).max(1).default(0.5),
  /** Icon size as fraction of canvas short edge (0.02..0.6, default 0.08). */
  size: z.number().min(0.02).max(0.6).default(0.08),
  /** Hex foreground color; omit to inherit active project theme `accent`. */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  /** Optional badge background hex color (or `"theme-surface"` / `"theme-accent"`). */
  bgColor: z.string().min(1).optional(),
  bgShape: IconStickerBgShapeSchema.default("none"),
  strokeWidth: z.number().min(0.5).max(6).default(2),
  rotationDeg: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
  /** Optional short caption rendered beneath the sticker. */
  label: z.string().optional(),
  animation: IconStickerAnimationSchema.default("pop"),
  /** Layer stacking order across videoClips (0), scene3dClips (5), imageClips (10), motionCards (15), textClips (20), iconStickers (30). Higher draws on top. */
  zIndex: z.number().min(-100).max(100).optional(),
  /** Optional SFX ID from `sfx_search` (e.g. "pop-soft", "ding-bright") triggered when the sticker appears. */
  sfx: z.string().min(1).optional(),
  sfxVolume: z.number().min(0).max(2).optional(),
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
});
export type IconSticker = z.infer<typeof IconStickerSchema>;

export const MediaContinuousKindSchema = z.enum([
  "none",
  "ken-burns-in",
  "ken-burns-out",
  "pan-left",
  "pan-right",
  "pan-up",
  "pan-down",
  "float",
  "handheld",
  "pulse",
]);
export type MediaContinuousKind = z.infer<typeof MediaContinuousKindSchema>;

export const MediaMotionObjectSchema = z.object({
  kind: MediaContinuousKindSchema,
  /** Relative amplitude multiplier (0..2, default 1). */
  intensity: z.number().min(0).max(2).optional(),
  /** Frequency / speed multiplier for periodic motions (0.1..4, default 1). */
  speed: z.number().min(0.1).max(4).optional(),
});
export const MediaMotionSpecSchema = z.union([
  MediaContinuousKindSchema,
  MediaMotionObjectSchema,
]);
export type MediaMotionSpec = z.infer<typeof MediaMotionSpecSchema>;

export const MediaKeyframeSchema = z.object({
  /** Anchor for this keyframe: `sec`/`pct` relative to clip start; `keyword` aligns to scene caption and maps into clip time. */
  at: TimeAnchorSchema,
  /** Normalized horizontal offset relative to base rect (-1..1). */
  x: z.number().min(-1).max(1).optional(),
  /** Normalized vertical offset relative to base rect (-1..1). */
  y: z.number().min(-1).max(1).optional(),
  /** Scale multiplier around frame center (0.05..6). */
  scale: z.number().min(0.05).max(6).optional(),
  /** Rotation angle in degrees (-360..360). */
  rotationDeg: z.number().min(-360).max(360).optional(),
  /** Multiplicative opacity (0..1). */
  opacity: z.number().min(0).max(1).optional(),
  /** Local Gaussian blur radius in reference px (0..40). */
  blurPx: z.number().min(0).max(40).optional(),
  /** Easing curve used when interpolating from the previous keyframe into this one. */
  ease: MediaEaseSchema.optional(),
});
export type MediaKeyframe = z.infer<typeof MediaKeyframeSchema>;

export const MediaMaskSchema = z.enum(["rect", "rounded", "circle"]);
export type MediaMask = z.infer<typeof MediaMaskSchema>;

const MEDIA_MOTION_AND_STYLE_FIELDS = {
  /** Layer stacking order across videoClips (default 0), scene3dClips (default 5), imageClips (default 10), motionCards (default 15), textClips (default 20), iconStickers (default 30). Higher draws on top. */
  zIndex: z.number().min(-100).max(100).optional(),
  /** Declarative entrance animation (shorthand string like "pop" / "slide-up" or object with durationSec/ease). */
  enter: MediaTransitionSpecSchema.optional(),
  /** Declarative exit animation (shorthand string or object; defaults to smooth fadeSec when omitted). */
  exit: MediaTransitionSpecSchema.optional(),
  /** Continuous deterministic motion across the clip window (e.g. "ken-burns-in", "float", "handheld", "pan-left"). */
  motion: MediaMotionSpecSchema.optional(),
  /** Keyframe animation track supporting sec / pct / caption keyword alignment (e.g. Punch-in zoom on emphasis word). */
  keyframes: z.array(MediaKeyframeSchema).optional(),
  /** Clipping mask shape ("rect" | "rounded" | "circle"). */
  mask: MediaMaskSchema.optional(),
  /** Corner radius in 1080p reference px (0..200). */
  radius: z.number().min(0).max(200).optional(),
  /** Draw a soft drop shadow behind the media frame or transparent PNG silhouette. */
  shadow: z.boolean().optional(),
  /** Optional frame border color: hex "#rrggbb", "theme-accent", "theme-hairline", or "none". */
  borderColor: z.string().min(1).optional(),
  /** Border stroke width in 1080p reference px (0..16). */
  borderWidth: z.number().min(0).max(16).optional(),
  /** Static local Gaussian blur in 1080p reference px (0..40). */
  blurPx: z.number().min(0).max(40).optional(),
  /** Local brightness multiplier (0..2.5, default 1). */
  brightness: z.number().min(0).max(2.5).optional(),
  /** Local contrast multiplier (0..2.5, default 1). */
  contrast: z.number().min(0).max(2.5).optional(),
  /** Local color saturation multiplier (0..2.5, default 1). */
  saturate: z.number().min(0).max(2.5).optional(),
  /** Optional SFX ID from `sfx_search` triggered when the clip appears. */
  sfx: z.string().min(1).optional(),
  sfxVolume: z.number().min(0).max(2).optional(),
};

/**
 * Clip-local smooth camera push-in / pan window (e.g. screen-recording zoom onto a UI button).
 * Applied strictly inside the video clip's clipped frame so overlay motion cards, captions,
 * and camera PiP are NEVER zoomed or distorted.
 */
export const VideoZoomTrackSchema = z.object({
  startSec: z.number().min(0),
  endSec: z.number().positive(),
  /** Target normalized focal point X after sourceRotate (0..1). */
  x: z.number().min(0).max(1).default(0.5),
  /** Target normalized focal point Y after sourceRotate (0..1). */
  y: z.number().min(0).max(1).default(0.5),
  /** Optional end focal X while held (pan during zoom). Defaults to `x`. */
  toX: z.number().min(0).max(1).optional(),
  /** Optional end focal Y while held (pan during zoom). Defaults to `y`. */
  toY: z.number().min(0).max(1).optional(),
  /** Zoom factor (1 = identity, 1.5..3.0 typical for screen recordings, max 5). */
  zoom: z.number().min(1).max(5).default(1.8),
  /** Ease-in / ease-out duration in seconds (0.05..3, default 0.35). */
  easeSec: z.number().min(0.05).max(3).default(0.35),
  /**
   * Timebase of `startSec` / `endSec`:
   * - `"media"` (default): matches source video timestamp (`mediaTimeSec`), stays aligned across jump cuts.
   * - `"clip"`: relative to clip elapsed time (`0..clipDuration`).
   */
  timebase: z.enum(["media", "clip"]).default("media"),
});
export type VideoZoomTrack = z.infer<typeof VideoZoomTrackSchema>;

/**
 * Native screen-recording cursor renderer backed by `pie-recorder`'s `events.jsonl`
 * (mouse_move, mouse_down, mouse_up, cursor_shape). Drawn inside the clip coordinate space
 * so it tracks `zoomTracks` with sub-pixel accuracy in both live preview and final MP4 export.
 */
export const VideoCursorTrackSchema = z.object({
  /** Path to recording `events.jsonl` (relative to project dir or absolute). */
  file: z.string().min(1),
  /** Cursor visual style. */
  style: z.enum(["macos", "windows", "dot"]).default("macos"),
  /** Cursor size multiplier (0.4..3.0, default 1.0). */
  scale: z.number().min(0.4).max(3).default(1),
  /** Draw expanding click ripple on `mouse_down` events (default true). */
  clickRipple: z.boolean().default(true),
  /** Optional hex color for click ripples (falls back to active theme accent). */
  rippleColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  /** Temporal smoothing window in milliseconds to remove hand jitter (0..250, default 45). */
  smoothMs: z.number().min(0).max(250).default(45),
  /** Hide cursor after N seconds without movement/clicks (0 = always visible). */
  hideIdleSec: z.number().min(0).max(30).default(0),
  /** Optional time offset added when querying `events.jsonl` (seconds, default 0). */
  timeOffsetSec: z.number().default(0),
});
export type VideoCursorTrack = z.infer<typeof VideoCursorTrackSchema>;

export const VideoSourceRotationSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export type VideoSourceRotation = z.infer<typeof VideoSourceRotationSchema>;

/** Full-canvas cover from the same decoded frame, behind a video clip. */
export const VideoBackdropSchema = z.object({
  kind: z.literal("blur"),
  /** Gaussian radius at a 1080px short edge, before downsampling. */
  blurPx: z.number().min(0).max(120).default(48),
  brightness: z.number().min(0).max(2.5).default(0.55),
  /** Centered magnification on top of cover sizing. */
  scale: z.number().min(1).max(3).default(1),
});
export type VideoBackdrop = z.infer<typeof VideoBackdropSchema>;

export const VideoClipOverlaySchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  /** Optional 720p short-GOP proxy path (from media_ensure_proxy) used for smooth preview scrubbing; export always uses `file`. */
  proxyFile: z.string().min(1).optional(),
  caption: z.string().optional(),
  layout: z.enum(["fullscreen", "pip-right", "pip-left", "split-right", "split-left"]).default("pip-right"),
  rect: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().positive().max(1), z.number().positive().max(1)]).optional(),
  fit: z.enum(["cover", "contain", "fill"]).default("cover"),
  /** Clockwise correction of decoded pixels, before zoom and fit. Omit for no extra rotation. */
  sourceRotate: VideoSourceRotationSchema.optional(),
  backdrop: VideoBackdropSchema.optional(),
  trimInSec: z.number().min(0).default(0),
  playbackRate: z.number().min(0.05).max(16).default(1),
  speedRamp: SpeedRampSchema.optional(),
  volume: z.number().min(0).max(2).default(1),
  muted: z.boolean().default(false),
  fadeSec: z.number().min(0).max(2).optional(),
  /** Anti-click audio edge micro-fade in seconds on jump cuts (0..0.5, default 0.03). */
  audioFadeSec: z.number().min(0).max(0.5).optional(),
  opacity: z.number().min(0).max(1).default(1),
  /** Optional clip-local push-in / pan zoom segments (never zooms external motion cards or captions). */
  zoomTracks: z.array(VideoZoomTrackSchema).optional(),
  /** Optional native screen-recording cursor overlay backed by `events.jsonl`. */
  cursorTrack: VideoCursorTrackSchema.optional(),
  ...MEDIA_MOTION_AND_STYLE_FIELDS,
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
});
export type VideoClipOverlay = z.infer<typeof VideoClipOverlaySchema>;

export const ImageClipLayoutSchema = z.enum([
  "fullscreen",
  "center",
  "pip-right",
  "pip-left",
  "top-right",
  "top-left",
  "split-right",
  "split-left",
]);
export type ImageClipLayout = z.infer<typeof ImageClipLayoutSchema>;

export const ImageClipOverlaySchema = z.object({
  id: z.string().min(1),
  /** Local image path (PNG/JPG/WebP/GIF/SVG/AVIF, relative to project dir or absolute) or URL/data URI. */
  file: z.string().min(1),
  caption: z.string().optional(),
  layout: ImageClipLayoutSchema.default("center"),
  rect: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().positive().max(1), z.number().positive().max(1)]).optional(),
  /** Fit mode: "contain" preserves PNG cutouts & screenshots intact; "cover" fills box; "scroll-y" smoothly scrolls tall screenshots top-to-bottom. */
  fit: z.enum(["cover", "contain", "fill", "scroll-y"]).default("contain"),
  fadeSec: z.number().min(0).max(2).optional(),
  opacity: z.number().min(0).max(1).default(1),
  ...MEDIA_MOTION_AND_STYLE_FIELDS,
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
});
export type ImageClipOverlay = z.infer<typeof ImageClipOverlaySchema>;

/** Free-form text: any font, position and letter spacing, unlike the fixed layouts of `motionCards`. */
export const TextClipSchema = z.preprocess(expandTextClip, z.object({
  id: z.string().min(1),
  style: TextStyleUriSchema.optional(),
  spans: z.array(TextSpanSchema).min(1).optional(),
  box: TextBoxSchema.optional(),
  /** `\n` starts a new line. */
  text: z.string(),
  /** Anchor point on the canvas (0..1). `align` / `valign` choose which side of the text sits on it. */
  x: z.number().min(-1).max(2).default(0.5),
  y: z.number().min(-1).max(2).default(0.5),
  align: z.enum(["left", "center", "right"]).default("center"),
  valign: z.enum(["top", "middle", "bottom"]).default("middle"),
  /** Any installed font family, or "theme-display" / "theme-sans" / "theme-serif" / "theme-mono". */
  fontFamily: z.string().min(1).default("theme-display"),
  /** All px values below assume a frame whose short edge is 1080. */
  fontSize: z.number().min(8).max(1000).default(72),
  fontWeight: z.number().int().min(100).max(900).default(600),
  italic: z.boolean().default(false),
  /** Extra space between characters in em (0.1 = a tenth of the font size). */
  letterSpacing: z.number().min(-0.3).max(3).default(0),
  /** Line height as a multiple of the font size. */
  lineHeight: z.number().min(0.5).max(4).default(1.3),
  /** Wrap width as a fraction of the canvas width; omit to break only at `\n`. */
  maxWidth: z.number().min(0.02).max(2).optional(),
  /** "#rrggbb", "#rrggbbaa", "theme-text" or "theme-accent". */
  color: TextColorSchema.default("#ffffff"),
  strokeColor: TextColorSchema.default("#000000"),
  strokeWidth: z.number().min(0).max(60).default(0),
  shadowColor: z.string().regex(HEX_COLOR_ALPHA).default("#000000b3"),
  shadowBlur: z.number().min(0).max(200).default(0),
  shadowX: z.number().min(-200).max(200).default(0),
  shadowY: z.number().min(-200).max(200).default(0),
  rotationDeg: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
  fadeSec: z.number().min(0).max(2).optional(),
  /** Layer stacking order (default 20: above images and motion cards, below icon stickers). */
  zIndex: MEDIA_MOTION_AND_STYLE_FIELDS.zIndex,
  enter: MEDIA_MOTION_AND_STYLE_FIELDS.enter,
  exit: MEDIA_MOTION_AND_STYLE_FIELDS.exit,
  motion: MEDIA_MOTION_AND_STYLE_FIELDS.motion,
  keyframes: MEDIA_MOTION_AND_STYLE_FIELDS.keyframes,
  blurPx: MEDIA_MOTION_AND_STYLE_FIELDS.blurPx,
  sfx: MEDIA_MOTION_AND_STYLE_FIELDS.sfx,
  sfxVolume: MEDIA_MOTION_AND_STYLE_FIELDS.sfxVolume,
  from: TimeAnchorSchema,
  to: TimeAnchorSchema,
}));
export type TextClip = z.infer<typeof TextClipSchema>;

/** Deterministic Three.js 3D scene clip rendered offscreen and composited into the unified zIndex stack (default zIndex 5). */
export const Scene3DClipSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().optional(),
    /** ESM script path (relative to project dir or absolute) or `builtin://...` starter URI. */
    script: z.string().min(1).optional(),
    /** Optional inline ESM module code (overrides `script` when set). */
    code: z.string().min(1).optional(),
    /** Optional local `.glb` / `.gltf` model path passed to the script as `ctx.defaultModel`. */
    modelFile: z.string().min(1).optional(),
    /** Named asset file bindings (`.glb`, `.gltf`, textures) resolved relative to project dir. */
    assets: z.record(z.string(), z.string().min(1)).optional(),
    /** Built-in studio lighting & IBL preset. */
    studio: Scene3DStudioPresetSchema.default("studio-softbox"),
    /** Background hex color (`"#0d1118"`) or `"transparent"` to composite cleanly over video/map layers. */
    background: z.string().min(1).optional(),
    /** Tone mapping, exposure, bloom & vignette overrides on top of the studio preset. */
    post: Scene3DPostProcessSchema.optional(),
    /** Perspective camera vertical field of view in degrees. */
    fov: z.number().min(10).max(120).default(40),
    /** Offscreen WebGL render resolution multiplier relative to target frame box. */
    renderScale: z.number().min(0.25).max(2).default(1),
    /** User-tuned parameter overrides mapped to the script's `paramsSchema`. */
    params: z.record(z.string(), Scene3DParamValueSchema).optional(),
    /** Optional declared parameter schema (merged with script-exported `meta.params` / `paramsSchema`). */
    paramsSchema: z.record(z.string(), Scene3DParamDefSchema).optional(),
    layout: ImageClipLayoutSchema.default("fullscreen"),
    rect: z
      .tuple([
        z.number().min(0).max(1),
        z.number().min(0).max(1),
        z.number().positive().max(1),
        z.number().positive().max(1),
      ])
      .optional(),
    fit: z.enum(["cover", "contain", "fill"]).default("contain"),
    fadeSec: z.number().min(0).max(2).optional(),
    opacity: z.number().min(0).max(1).default(1),
    ...MEDIA_MOTION_AND_STYLE_FIELDS,
    from: TimeAnchorSchema,
    to: TimeAnchorSchema,
  })
  .refine(
    (c) => Boolean(c.script?.trim() || c.code?.trim() || c.modelFile?.trim()),
    { message: "scene3dClip requires at least one of script, code, or modelFile" },
  );
export type Scene3DClip = z.infer<typeof Scene3DClipSchema>;

export const TransformSpecSchema = z.object({
  x: z.number().default(0),
  y: z.number().default(0),
  scale: z.number().min(0.1).max(10).default(1),
  rotationDeg: z.number().min(-360).max(360).default(0),
  opacity: z.number().min(0).max(1).default(1),
});
export type TransformSpec = z.infer<typeof TransformSpecSchema>;

export const SfxEventSchema = z.object({
  id: z.string().min(1),
  /** Built-in SFX ID from `sfx_search` (e.g. "boom-hit", "whoosh-fast") or external audio file path. */
  sfx: z.string().min(1),
  /** Exact trigger point on the scene timeline (supports sec, pct, or caption keyword alignment!). */
  at: TimeAnchorSchema,
  /** Relative gain multiplier (default uses preset's balanced defaultVolume ~0.55). */
  volume: z.number().min(0).max(2).optional(),
  /** Optional pitch multiplier for built-in DSP sounds (0.5..2.0, default 1.0). */
  pitch: z.number().min(0.5).max(2).optional(),
  /** Optional custom duration override in seconds for built-in DSP sounds (0.04..4.0). */
  durationSec: z.number().min(0.04).max(4).optional(),
  /** Optional fixed variant (1..3) for built-in DSP sounds; omitted = auto-rotate on repeated use. */
  variant: z.number().int().min(1).max(3).optional(),
});
export type SfxEvent = z.infer<typeof SfxEventSchema>;

export const SceneTransitionSchema = z.object({
  asset: z.string().min(1).default("asset://official/transition-crossfade"),
  durationSec: z.number().min(0.05).max(4).default(0.5),
  params: z.record(z.string(), z.unknown()).default({}),
  /** Optional SFX ID from `sfx_search` (e.g. "whoosh-fast", "whip-pan", "ink-brush") aligned to the transition. */
  sfx: z.string().min(1).optional(),
  sfxVolume: z.number().min(0).max(2).optional(),
});
export type SceneTransition = z.infer<typeof SceneTransitionSchema>;

export const EffectAnchorSchema = z.union([TimeAnchorSchema, z.object({ abs: z.number().min(0) })]);
export type EffectAnchor = z.infer<typeof EffectAnchorSchema>;

export const EffectItemSchema = z.object({
  asset: z.string().min(1),
  enabled: z.boolean().default(true),
  params: z.record(z.string(), z.unknown()).default({}),
  /**
   * Relative anchors resolve within the scene. Absolute anchors use the project clock.
   */
  from: EffectAnchorSchema.optional(),
  to: EffectAnchorSchema.optional(),
});
export type EffectItem = z.infer<typeof EffectItemSchema>;

/** Optional typography for documentary captions. Values in px scale with the 1080 short edge. */
export const CaptionTypographySchema = z.object({
  fontFamily: z.string().min(1).optional(),
  fontSize: z.number().min(8).max(1000).optional(),
  fontWeight: z.number().int().min(100).max(900).optional(),
  italic: z.boolean().optional(),
  letterSpacing: z.number().min(-0.3).max(3).optional(),
  lineHeight: z.number().min(0.5).max(4).optional(),
  /** Normalized centre of the entire caption block. */
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  maxWidth: z.number().min(0.02).max(1).optional(),
  maxCharsPerLine: z.number().int().min(1).max(200).optional(),
  color: TextColorSchema.optional(),
  strokeColor: TextColorSchema.optional(),
  strokeWidth: z.number().min(0).max(60).optional(),
  shadowColor: z.string().regex(HEX_COLOR_ALPHA).optional(),
  shadowBlur: z.number().min(0).max(200).optional(),
  shadowX: z.number().min(-200).max(200).optional(),
  shadowY: z.number().min(-200).max(200).optional(),
  box: TextBoxSchema.optional(),
});
export type CaptionTypography = z.infer<typeof CaptionTypographySchema>;

export const CaptionCueSchema = CaptionTypographySchema.extend({
  text: z.string(),
  start: z.number().min(0),
  end: z.number().min(0),
  /** Optional ASR word times drive keyword anchors, karaoke and word-pop. */
  words: z.array(CaptionWordSchema).optional(),
  spans: z.array(TextSpanSchema).min(1).optional(),
}).transform((cue) => {
  // Keep the plain text used by keyword anchors in sync with the displayed spans.
  if (cue.spans?.length) cue.text = cue.spans.map((span) => span.text).join("");
  return cue;
});
export type CaptionCue = z.infer<typeof CaptionCueSchema>;

const CaptionModeSchema = z.enum([
  /** Classic single-line documentary subtitle (default). */
  "documentary",
  /** Full line with a word-by-word accent sweep (uses cue `words`, else estimated per glyph). */
  "karaoke",
  /** Short-video style: only the current 1–3 word chunk, big, popping in on each word. */
  "word-pop",
  /** Hide bottom captions (captions still drive keyword anchors). */
  "none",
]);
export const CaptionStyleSchema = z.union([CaptionModeSchema, CaptionTypographySchema]);
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>;

const portraitFontSize = z.number().min(8).max(256);
const portraitPosition = z.number().min(0).max(1);

/** Optional portrait composition of the shared 16:9 frame. Sizes use a 1920px tall canvas, Y values are normalized centres. */
export const PortraitLayoutSchema = z.object({
  title: z.string().optional(),
  titleSize: portraitFontSize.optional(),
  titleY: portraitPosition.optional(),
  label: z.string().optional(),
  labelSize: portraitFontSize.optional(),
  labelY: portraitPosition.optional(),
  /** A missing entry inherits label. An empty string hides it for that scene. */
  sceneLabels: z.record(z.string(), z.string()).optional(),
  captionSize: portraitFontSize.optional(),
  captionY: portraitPosition.optional(),
  // A full-width 16:9 frame occupies 81/256 of a 9:16 canvas.
  contentY: z.number().min(0.16).max(0.84).optional(),
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});
export type PortraitLayout = z.infer<typeof PortraitLayoutSchema>;

export const PORTRAIT_LAYOUT_DEFAULTS = {
  title: "", titleSize: 64, titleY: 0.205,
  label: "", labelSize: 36, labelY: 0.627,
  captionSize: 46, captionY: 0.72,
  contentY: 0.45, background: "#000000",
} as const satisfies PortraitLayout;

const HexOrThemeColor = z
  .string()
  .regex(/^(#[0-9a-fA-F]{6}|theme-(canvas|accent|accent2|text|surface))$/, "Use #rrggbb or theme-canvas|theme-accent|theme-accent2|theme-text|theme-surface");

export const SceneBackgroundSchema = z.union([
  HexOrThemeColor,
  z.object({
    /** 1–3 colors (`#rrggbb` or theme token). One color = solid fill. */
    colors: z.array(HexOrThemeColor).min(1).max(3),
    kind: z.enum(["linear", "radial"]).default("linear"),
    /** Linear gradient angle in degrees (0 = left→right, 90 = top→bottom). */
    angleDeg: z.number().min(-360).max(360).default(90),
  }),
]);
export type SceneBackground = z.infer<typeof SceneBackgroundSchema>;

const DEFAULT_STATIC_CAMERA: CameraKeyframe[] = [
  { at: { pct: 0 }, center: [104.5, 35.0], widthKm: 3600, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
];

export const SceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().default(""),
  yearLabel: z.string().default(""),
  dateLabel: z.string().default(""),
  leadSec: z.number().min(0).default(0.3),
  tailSec: z.number().min(0).default(0.7),
  voice: z.object({
    file: z.string().optional(),
    durationSec: z.number().positive(),
    narration: z.string().default(""),
    captions: z.array(CaptionCueSchema).default([]),
  }),
  camera: z.array(CameraKeyframeSchema).min(1).default(DEFAULT_STATIC_CAMERA),
  camera916: z.array(CameraKeyframeSchema).optional(),
  territoryChanges: z.array(TerritoryChangeSchema).default([]),
  routeEvents: z.array(RouteEventSchema).default([]),
  visiblePlaces: z.array(z.string()).default([]),
  pip: z.array(PipEventSchema).default([]),
  motionCards: z.array(MotionCardItemSchema).optional(),
  iconStickers: z.array(IconStickerSchema).optional(),
  sfxEvents: z.array(SfxEventSchema).optional(),
  videoClips: z.array(VideoClipOverlaySchema).optional(),
  scene3dClips: z.array(Scene3DClipSchema).optional(),
  imageClips: z.array(ImageClipOverlaySchema).optional(),
  textClips: z.array(TextClipSchema).optional(),
  transform: TransformSpecSchema.optional(),
  transitionOut: SceneTransitionSchema.optional(),
  effects: z.array(EffectItemSchema).optional(),
  /** Optional per-scene full-frame background (solid / gradient) painted under all overlay layers (keynote black↔white flips). */
  background: SceneBackgroundSchema.optional(),
  /** Optional per-scene caption style override (falls back to `project.captionStyle`). */
  captionStyle: CaptionStyleSchema.optional(),
  /** Optional Historical Map Presentation Kit (`pie-map-kit`) semantic shots, notes, ripples, ranges & tone. */
  mapKit: SceneMapKitSchema.optional(),
});
export type Scene = z.infer<typeof SceneSchema>;

export const AudioConfigSchema = z.object({
  bgm: z
    .object({
      file: z.string().min(1),
      loop: z.boolean().default(true),
      duckGain: z.number().min(0).max(1).default(0.32),
      openGain: z.number().min(0).max(1).default(0.65),
      fadeSec: z.number().min(0).default(0.6),
    })
    .optional(),
  targetLufs: z.number().min(-30).max(-5).default(-14.0),
  truePeakDb: z.number().min(-6).max(0).default(-1.5),
  /** Optional music beat grid (from `media_analyze_beats`) enabling `{ beat: n }` time anchors. */
  beatGrid: z
    .object({
      bpm: z.number().min(20).max(400),
      /** Beat times in absolute project-timeline seconds (ascending). */
      beats: z.array(z.number().min(0)).max(20000),
      /** Optional bar downbeat times (absolute seconds). */
      downbeats: z.array(z.number().min(0)).max(5000).optional(),
      /** Analysed source file (informational). */
      source: z.string().optional(),
    })
    .optional(),
  /** Project-level TTS pronunciation overrides (`term` -> `spokenAlias` or `"ipa:<kokoro phonemes>"`). */
  pronunciations: z.record(z.string(), z.string()).optional(),
});
export type AudioConfig = z.infer<typeof AudioConfigSchema>;

export const CustomRiverSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  waypoints: z.array(z.tuple([z.number(), z.number()])).min(2),
  widthPx: z.number().min(0.5).max(20).default(3.2),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  smooth: z.boolean().default(true),
  label: z
    .object({
      text: z.string().min(1),
      at: z.enum(["start", "middle", "end"]).default("middle"),
      dx: z.number().default(0),
      dy: z.number().default(0),
    })
    .optional(),
});
export type CustomRiver = z.infer<typeof CustomRiverSchema>;

export const MapRiversConfigSchema = z.object({
  enabled: z.boolean().default(true),
  minScaleRank: z.number().int().min(1).max(12).default(7),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  opacity: z.number().min(0).max(1).optional(),
  widthScale: z.number().min(0.25).max(4).optional(),
  custom: z.array(CustomRiverSchema).optional(),
});
export type MapRiversConfig = z.infer<typeof MapRiversConfigSchema>;

/**
 * Territory border lines. `"all"` (default) outlines every region; `"faction"` only draws a line
 * where the two neighbouring regions currently belong to different factions, so one faction's
 * land reads as a single block (neighbours must share identical border vertices). `"none"` hides borders.
 */
export const MapBordersConfigSchema = z.object({
  mode: z.enum(["all", "faction", "none"]).default("all"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  opacity: z.number().min(0).max(1).optional(),
});
export type MapBordersConfig = z.infer<typeof MapBordersConfigSchema>;

/** Vector lakes painted above territory fills, so faction colors never tint open water. */
export const MapLakesConfigSchema = z.object({
  enabled: z.boolean().default(true),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  opacity: z.number().min(0).max(1).optional(),
});
export type MapLakesConfig = z.infer<typeof MapLakesConfigSchema>;

const MapLayerConfigSchema = z.object({
  enabled: z.boolean().default(true),
  geopack: z.string().optional(),
  bakedBasemap: BakedBasemapSchema.optional(),
  projection: ProjectionSchema.default({ type: "laea", lon0: 104.5, lat0: 35.0 }),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]).default([72, 16, 136, 54]),
  elevation: ElevationConfigSchema.default({ source: "terrarium", exaggeration: 2.0, reliefHeightKm: 20.0 }),
  lighting: LightingConfigSchema.default({
    sunAzimuthDeg: 315,
    sunAltitudeDeg: 35,
    shadowSoftness: 0.45,
    ambientOcclusion: 0.55,
  }),
  stylePreset: StylePresetSchema.default("mappie-classic-dark"),
  rivers: MapRiversConfigSchema.default({ enabled: true, minScaleRank: 7 }),
  /** Place-name size multiplier (default 1; documentary maps with few labels read well at 1.25). */
  labelScale: z.number().min(0.6).max(2).optional(),
  lakes: MapLakesConfigSchema.optional(),
  borders: MapBordersConfigSchema.optional(),
  /**
   * Color space in which territory fills are composited over the basemap. `linear` (default) keeps
   * the existing look; `srgb` matches CSS / SVG / Photoshop opacity, so a `fillOpacity` tuned there
   * gives the same color here (linear blending lifts the fill hue in dark relief).
   */
  territoryBlend: z.enum(["linear", "srgb"]).optional(),
  inset: z
    .object({
      enabled: z.boolean().default(false),
      preset: z.enum(["south-china-sea", "custom"]).default("south-china-sea"),
      position: z.enum(["bottom-left", "bottom-right"]).default("bottom-left"),
      linkedRegionId: z.string().optional(),
    })
    .default({ enabled: false, preset: "south-china-sea", position: "bottom-left" }),
});

const DEFAULT_DISABLED_MAP = {
  enabled: false,
  projection: { type: "laea" as const, lon0: 104.5, lat0: 35.0 },
  bounds: [72, 16, 136, 54] as [number, number, number, number],
  elevation: { source: "terrarium" as const, exaggeration: 2.0, reliefHeightKm: 20.0 },
  lighting: {
    sunAzimuthDeg: 315,
    sunAltitudeDeg: 35,
    shadowSoftness: 0.45,
    ambientOcclusion: 0.55,
  },
  stylePreset: "mappie-classic-dark" as const,
  rivers: { enabled: false, minScaleRank: 7 },
  inset: { enabled: false, preset: "south-china-sea" as const, position: "bottom-left" as const },
};

export const MappieProjectSchema = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({
    ...safeAreaMetaFields,
    id: z.string().min(1),
    title: z.string().min(1),
    fps: z.number().int().min(15).max(120).default(30),
    aspect: z.enum(["16:9", "9:16", "4:3", "3:4"]).default("16:9"),
    resolution: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([1920, 1080]),
    renderMode: z.enum(["2d", "2.5d"]).default("2d"),
  }),
  map: MapLayerConfigSchema.default(DEFAULT_DISABLED_MAP),
  factions: z.record(z.string(), FactionSchema).default({}),
  places: z.array(PlaceSchema).default([]),
  routes: z.array(RouteSchema).default([]),
  media: z.array(MediaItemSchema).default([]),
  /** Visual theme asset URI, e.g. `asset://official/theme-editorial-paper`. */
  theme: z.string().min(1).optional(),
  /** Partial theme token overrides (accent, fonts, radius...). */
  themeOverrides: ThemeOverridesSchema.optional(),
  effects: z.array(EffectItemSchema).optional(),
  /** Bottom caption style for every scene (default `documentary`). */
  captionStyle: CaptionStyleSchema.optional(),
  /** Omit to retain native aspect rendering. An empty object enables the default embedded layout. */
  portraitLayout: PortraitLayoutSchema.optional(),
  scenes: z.array(SceneSchema).min(1),
  audio: AudioConfigSchema.default({ targetLufs: -14.0, truePeakDb: -1.5 }),
});

export type MappieProject = z.infer<typeof MappieProjectSchema>;

export * from "./assets.js";
export * from "./map-kit.js";
export * from "./military-icons.js";
export * from "./icons.js";
export * from "./sfx.js";
export * from "./themes.js";
export * from "./timing.js";
export * from "./starter.js";
export * from "./presets.js";
export * from "./template-locale.js";
export * from "./v2.js";
