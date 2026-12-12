import { z } from "zod";
import type { AssetRecord } from "./assets.js";
import { MilIconIdSchema, NatoUnitSizeSchema, NatoUnitTypeSchema } from "./military-icons.js";
import { TimeAnchorSchema } from "./time-anchor.js";

/**
 * Isolated Historical Map Presentation Kit (`pie-map-kit`) schemas & asset catalog.
 * Kept strictly separated from the general-purpose editing catalog so non-map projects
 * and the default Assets Hub remain 100% free of historical-map clutter.
 */

export const MapSafeZonePresetSchema = z.enum(["full", "pip", "chart", "wide"]);
export type MapSafeZonePreset = z.infer<typeof MapSafeZonePresetSchema>;

export const MapShotSpecSchema = z.object({
  /** Scene-relative start fraction (0..1, default 0). */
  at: z.number().min(0).max(1).default(0),
  /** Transition duration in seconds (default 1.5s = 45 frames @ 30fps). */
  durSec: z.number().min(0.1).max(12).optional(),
  /**
   * Semantic camera focus targets: `"wide"` for full-map framing, or an array of
   * place IDs (`"wuchang"`), route IDs (`"r:yangxia"`), or region IDs (`"g:hubei"`).
   */
  focus: z.union([z.literal("wide"), z.array(z.string().min(1)).min(1)]),
  /** Minimum horizontal view coverage in km (prevents over-zooming on single cities). */
  minKm: z.number().min(60).max(12000).default(600),
  /** Fraction of safe rect filled by focus bounding box (default 0.6). */
  fill: z.number().min(0.15).max(0.98).default(0.6),
  /** Safe-zone preset avoiding left year/legend bar, top-right notes, captions, PIP, or chart. */
  safe: z
    .union([
      MapSafeZonePresetSchema,
      z.tuple([z.number(), z.number(), z.number(), z.number()]),
    ])
    .optional(),
  /** Gentle zoom drift factor over the remainder of the scene (default 1.03 = +3% push-in). */
  driftZoom: z.number().min(0.85).max(1.3).default(1.03),
});
export type MapShotSpec = z.infer<typeof MapShotSpecSchema>;

export const MapNoteItemSchema = z.object({
  text: z.string().min(1),
  /** When true, renders as a cold steel-blue dashed 「补注」 aside card. */
  aside: z.boolean().default(false),
  /** Optional scene-relative appearance fraction (0..1); auto-staggered if omitted. */
  at: z.number().min(0).max(1).optional(),
});
export type MapNoteItem = z.infer<typeof MapNoteItemSchema>;

export const MapRippleSpecSchema = z.object({
  /** Place ID to anchor the expanding triple-ring ripple. */
  at: z.string().min(1),
  /** Scene-relative start delay (0..1, default 0). */
  delay: z.number().min(0).max(1).default(0),
  /** Ring color hex (default antique gold `#f0cf7a`). */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#f0cf7a"),
});
export type MapRippleSpec = z.infer<typeof MapRippleSpecSchema>;

export const MapRangeCircleSpecSchema = z.object({
  /** Place ID (or `"r:<routeId>"`) anchoring the range circle center. */
  at: z.string().min(1),
  /** Radius in kilometers. */
  km: z.number().positive(),
  /** Optional radius label (e.g. `"300 km"`). */
  label: z.string().optional(),
  /** Scene-relative draw start (0..1). */
  from: z.number().min(0).max(1).default(0.08),
  /** Scene-relative draw completion (0..1). */
  to: z.number().min(0).max(1).default(0.35),
  /** Optional scene-relative fade-out point (0..1). */
  off: z.number().min(0).max(1).optional(),
  /** Circle stroke/fill tint (default `#f0cf7a`). */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});
export type MapRangeCircleSpec = z.infer<typeof MapRangeCircleSpecSchema>;

export const MapPointerSpecSchema = z.object({
  /** Place ID located outside the current viewport. */
  at: z.string().min(1),
  /** Short directional label shown beside the screen-edge arrow. */
  label: z.string().min(1),
  from: z.number().min(0).max(1).default(0.08),
  to: z.number().min(0).max(1).default(0.92),
});
export type MapPointerSpec = z.infer<typeof MapPointerSpecSchema>;

export const MapCounterSpecSchema = z.object({
  label: z.string().min(1),
  fromValue: z.number(),
  toValue: z.number(),
  unit: z.string().optional(),
  from: z.number().min(0).max(1).default(0.1),
  to: z.number().min(0).max(1).default(0.85),
});
export type MapCounterSpec = z.infer<typeof MapCounterSpecSchema>;

export const MapToneSpecSchema = z.object({
  /** Nighttime blue/dark tint intensity over basemap only (0..1). */
  night: z.number().min(0).max(1).default(0),
  /** Warm dust/haze atmosphere intensity over basemap only (0..1). */
  haze: z.number().min(0).max(1).default(0),
});
export type MapToneSpec = z.infer<typeof MapToneSpecSchema>;

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/**
 * Time inside the scene: a bare `0..1` fraction (like the other map-kit fields) or a full
 * `TimeAnchor` (`{ sec }`, `{ pct }`, `{ keyword }`, `{ beat }`). Keywords land on the spoken word.
 */
export const MapTimeSchema = z.union([z.number().min(0).max(1), TimeAnchorSchema]);
export type MapTime = z.infer<typeof MapTimeSchema>;

/**
 * Map position: a place ID, `"r:<routeId>"` (route end), `"r:<routeId>@0.4"` (fraction along the
 * route) or a raw `[lon, lat]` pair.
 */
export const MapAnchorSchema = z.union([
  z.string().min(1),
  z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
]);
export type MapAnchor = z.infer<typeof MapAnchorSchema>;

export const MapMarkKindSchema = z.enum([
  "unit",
  "flash",
  "siege",
  "cross",
  "fort",
  "occupied",
  "ring",
  "dot",
  "mine",
  "break",
  "whiteflag",
  "doubtful",
]);
export type MapMarkKind = z.infer<typeof MapMarkKindSchema>;

export const MapMarkSpecSchema = z.object({
  id: z.string().min(1).optional(),
  /**
   * `unit` NATO-style unit box + designation text · `flash` pulsing battle point · `siege` closing
   * encirclement ring · `cross` red X · `fort` faction diamond · `occupied` faction ring around a
   * city · `ring` gold ring · `dot` small faction dot · `mine` naval mines · `break` cut railway ·
   * `whiteflag` surrender · `doubtful` dashed, fading "unconfirmed" circle.
   */
  kind: MapMarkKindSchema,
  /** One anchor, or several that appear one after another (0.2 s apart). */
  at: z.union([MapAnchorSchema, z.array(MapAnchorSchema).min(1)]),
  /** Faction ID driving the color (and the legend entry for `unit`). */
  faction: z.string().min(1).optional(),
  /** Explicit color; overrides `faction`. */
  color: HexColorSchema.optional(),
  /** `unit`: designation / strength text beside the box. */
  text: z.string().min(1).optional(),
  /** `unit`: NATO branch symbol inside the box (default `infantry`). */
  unitType: NatoUnitTypeSchema.optional(),
  /** `unit`: NATO echelon mark above the box. */
  unitSize: NatoUnitSizeSchema.optional(),
  /** `unit`: which side of the anchor the box sits on. Omit to use the side opposite the place label. */
  side: z.enum(["left", "right", "center"]).optional(),
  /** Screen-pixel offset (1080p reference). */
  dx: z.number().min(-600).max(600).optional(),
  dy: z.number().min(-600).max(600).optional(),
  /** Symbol size multiplier (default 1). */
  scale: z.number().min(0.4).max(3).optional(),
  /** Appearance time (default 0.1). */
  from: MapTimeSchema.optional(),
  /** Optional fade-out time inside the scene. */
  to: MapTimeSchema.optional(),
  /** Keep the mark until the END of this later scene ID instead of fading with its own scene. */
  until: z.string().min(1).optional(),
});
export type MapMarkSpec = z.infer<typeof MapMarkSpecSchema>;

export const MapAreaSpecSchema = z
  .object({
    id: z.string().min(1).optional(),
    /** Polygon ring in `[lon, lat]` (closed automatically). Give either `ring` or `circle`. */
    ring: z
      .array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]))
      .min(3)
      .max(4000)
      .optional(),
    /** True geographic circle. */
    circle: z.object({ at: MapAnchorSchema, km: z.number().positive() }).optional(),
    /** Faction ID driving the color and the legend entry. */
    faction: z.string().min(1).optional(),
    /** Explicit color; overrides `faction` (default gold). */
    color: HexColorSchema.optional(),
    /** Fill opacity (default 0.2; 0 = outline only). */
    fillOpacity: z.number().min(0).max(1).default(0.2),
    /** 45° hatch lines clipped to the area. */
    hatched: z.boolean().default(false),
    outline: z.boolean().default(true),
    dashed: z.boolean().default(false),
    /** Smooth the ring into a closed curve (good for hand-written pockets). */
    smooth: z.boolean().default(false),
    label: z.string().min(1).optional(),
    /** Label position; defaults to the area centre. */
    labelAt: MapAnchorSchema.optional(),
    from: MapTimeSchema.optional(),
    to: MapTimeSchema.optional(),
    /** Keep the area until the END of this later scene ID. */
    until: z.string().min(1).optional(),
  })
  .refine((a) => Boolean(a.ring) !== Boolean(a.circle), {
    message: "map area needs exactly one of `ring` or `circle`",
  });
export type MapAreaSpec = z.infer<typeof MapAreaSpecSchema>;

export const MapEquipmentSpecSchema = z
  .object({
    id: z.string().min(1).optional(),
    /** Military silhouette ID (see `MIL_ICON_IDS`), e.g. `tank_ww2`, `destroyer`, `bomber_ww2`. */
    icon: MilIconIdSchema,
    faction: z.string().min(1).optional(),
    color: HexColorSchema.optional(),
    /** Parked at this anchor … */
    at: MapAnchorSchema.optional(),
    /** … or travelling along this route ID. A route without a `routeEvent` acts as an invisible track. */
    on: z.string().min(1).optional(),
    /**
     * Visible window (parked) or travel window (moving). When `on` has a `routeEvent` in the same
     * scene the default is that event's window, so the icon rides exactly on the arrow tip.
     */
    from: MapTimeSchema.optional(),
    to: MapTimeSchema.optional(),
    /** Disappear at this time (default: scene end). */
    gone: MapTimeSchema.optional(),
    /** Only travel this fraction range of the route. */
    along: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
    count: z.number().int().min(1).max(24).default(1),
    formation: z.enum(["line", "vee", "column"]).optional(),
    /** `sink` (ships), `down` (aircraft), `burn` (vehicles) at the given time; movement stops there. */
    fate: z.object({ at: MapTimeSchema, kind: z.enum(["sink", "down", "burn"]) }).optional(),
    /** Icon size in px at 1080p (default 34, hero 48). */
    size: z.number().min(16).max(160).default(34),
    dx: z.number().min(-600).max(600).optional(),
    dy: z.number().min(-600).max(600).optional(),
    /** Move beside the drawn route instead of on top of it. */
    routeSide: z.enum(["left", "right"]).optional(),
    /** Per-unit names in formation order (`""` = no label). */
    names: z.array(z.string()).max(24).optional(),
    labelPos: z.enum(["right", "left", "above", "below"]).optional(),
  })
  .refine((e) => Boolean(e.at) !== Boolean(e.on), {
    message: "map equipment needs exactly one of `at` or `on`",
  });
export type MapEquipmentSpec = z.infer<typeof MapEquipmentSpecSchema>;

export const MapTitleSpecSchema = z.object({
  text: z.string().min(1),
  sub: z.string().optional(),
  /** `big` (default) = film title in gold; otherwise a smaller centered statement. */
  big: z.boolean().default(true),
  from: MapTimeSchema.default(0.1),
  to: MapTimeSchema.default(0.6),
  /** Vertical offset from the frame center in 1080p pixels (negative = up). */
  dy: z.number().default(0),
});
export type MapTitleSpec = z.infer<typeof MapTitleSpecSchema>;

export const SceneMapKitSchema = z.object({
  /** Semantic camera shot list (focus + safe-zone avoidance + multi-shot relay + 3% drift). */
  shots: z.array(MapShotSpecSchema).optional(),
  /** Top-right documentary bullet notes & cold-blue dashed 「补注」 asides. */
  notes: z.array(MapNoteItemSchema).optional(),
  /** Golden triple-ring expanding ripples anchored to map places. */
  ripples: z.array(MapRippleSpecSchema).optional(),
  /** Dashed range / control radius circles with km labels. */
  ranges: z.array(MapRangeCircleSpecSchema).optional(),
  /** Screen-edge directional arrows pointing toward off-screen places. */
  pointers: z.array(MapPointerSpecSchema).optional(),
  /** Map-anchored tactical marks: NATO unit boxes, battle flashes, encirclements, forts… */
  marks: z.array(MapMarkSpecSchema).max(80).optional(),
  /** Overlay areas (fire zones, pockets, occupied zones) drawn above rivers and below routes. */
  areas: z.array(MapAreaSpecSchema).max(40).optional(),
  /** Military silhouettes parked on the map or travelling along routes in formation. */
  equipment: z.array(MapEquipmentSpecSchema).max(40).optional(),
  /** Animated numeric counter badge (e.g. independent provinces, troop counts). */
  counter: MapCounterSpecSchema.optional(),
  /** Basemap-only night/haze atmosphere tint (vectors and labels stay bright). */
  tone: MapToneSpecSchema.optional(),
  /** Large centered title over the live map (gold serif, with an optional smaller line above it). */
  title: MapTitleSpecSchema.optional(),
  /** Darken the bottom of the frame behind the captions. */
  captionScrim: z.boolean().optional(),
  /** Per-scene label direction by place ID; overrides `place.labelOffset` (framing differs per scene). */
  labelOffsets: z.record(z.string(), z.enum(["right", "left", "top", "bottom"])).optional(),
  /** Optional brand eyebrow above the top-left rolling year counter. */
  brandLabel: z.string().optional(),
});
export type SceneMapKit = z.infer<typeof SceneMapKitSchema>;

export const MAP_KIT_REGISTRY_ID = "pie-map-kit";
export const HUB_MAP_KIT_REGISTRY_URL =
  "https://api.deskfamiliar.com/v1/apps/pie-aicut/assets/registries/pie-map-kit.json";
export const MAP_KIT_REGISTRY_URL =
  "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/map-kit.json";

/**
 * Isolated Historical Map Presentation Kit (`pie-map-kit`) official asset catalog.
 * Shown ONLY when the user or AI Agent enables the Historical Map Kit source,
 * keeping the default general-purpose Assets Hub completely clean.
 */
export const MAP_KIT_ASSETS: readonly AssetRecord[] = [
  {
    schemaVersion: 1,
    id: "geopack-china-cycles-8k",
    kind: "geopack",
    name: "中国全景 Cycles 8K 烘焙底图",
    version: "1.0.0",
    description:
      "Blender Cycles 路径追踪离线烘焙的中国及东亚全景 8K 地形光影底图（8192×5174 WebP，5.87 MB，LAEA 104°E/35°N 像素级对齐）。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    attribution: "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    entry: "basemap.webp",
    previewUrl: "/geodata/china-cycles-8k-preview.webp",
    sizeBytes: 6151782,
    tags: ["map-kit", "map", "china", "east-asia", "cycles", "8k", "baked", "history"],
    trustLevel: "data",
    sha256: "9194dcae5d692c27640546abbe151acbde18515f2f321c28f3f9fd2f1bd8d9d4",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-china-cycles-8k-v1.0.0/basemap.webp",
    source: "official",
    uri: "asset://official/geopack-china-cycles-8k",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: false,
    builtin: false,
  },
  {
    "schemaVersion": 1,
    "id": "geopack-east-china-cycles-8k",
    "kind": "geopack",
    "name": "中国中东部 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的中国中东部（华东/华中/台海）8K 地形光影底图（8192×5735 WebP，4.17 MB，LAEA 118°E/31.5°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 4374784,
    "tags": [
      "map-kit",
      "map",
      "china",
      "east-china",
      "taiwan-strait",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "4c90eb9a32264fe9c49f9c3dc7289cdb0a76b462010ddba9808680486327bb96",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-east-china-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-east-china-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-europe-cycles-8k",
    "kind": "geopack",
    "name": "欧洲全境 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的欧洲全境及地中海沿岸 8K 地形光影底图（8192×4608 WebP，1.72 MB，LAEA 19°E/50°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 1799402,
    "tags": [
      "map-kit",
      "map",
      "europe",
      "mediterranean",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "f29d93fb515969d18975079dab05ae41de36c350f0134f51e7d848404cd8a129",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-europe-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-europe-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-russia-ussr-cycles-8k",
    "kind": "geopack",
    "name": "俄罗斯与苏联西中部 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的东欧平原至中亚、高加索 8K 地形光影底图（8192×4612 WebP，2.76 MB，LAEA 47°E/50°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 2893262,
    "tags": [
      "map-kit",
      "map",
      "russia",
      "ussr",
      "eastern-europe",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "a3c87e4e0ddf5951e817e231aadd7045fe0664f5434e62509abba69149f12173",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-russia-ussr-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-russia-ussr-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-korea-east-sea-cycles-8k",
    "kind": "geopack",
    "name": "朝鲜半岛与黄渤海 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的朝鲜半岛、黄渤海、日本列岛及东北亚 8K 地形光影底图（8192×4608 WebP，3.31 MB，LAEA 123°E/34°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 3466038,
    "tags": [
      "map-kit",
      "map",
      "korea",
      "east-asia",
      "yellow-sea",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "cbc4abd837d81ce8beaab4fc6ccfde2bfbf1af5d74ed24252998adebaff39def",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-korea-east-sea-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-korea-east-sea-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-pacific-cycles-8k",
    "kind": "geopack",
    "name": "太平洋与亚太战区 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的亚太、西太平洋群岛至夏威夷全景 8K 地形光影底图（8192×4608 WebP，1.44 MB，LAEA 146°E/21°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 1514070,
    "tags": [
      "map-kit",
      "map",
      "pacific",
      "asia-pacific",
      "oceania",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "b5f8771e5723b6d061fc5e1a6c364496bbd0df7108329916c6cf8aaa81a18fbc",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-pacific-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-pacific-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-us-east-cycles-8k",
    "kind": "geopack",
    "name": "美国中东部 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的美国中东部（五大湖至墨西哥湾、大西洋沿岸）8K 地形光影底图（8192×5390 WebP，1.92 MB，LAEA 84.5°W/34.5°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 2017838,
    "tags": [
      "map-kit",
      "map",
      "usa",
      "north-america",
      "atlantic",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "dffa935df8058e6928bac906ca7c42c4e2926f66d6a36d765c6b468f6e41c6cb",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-us-east-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-us-east-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-ukraine-cycles-8k",
    "kind": "geopack",
    "name": "乌克兰全境 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的乌克兰全境、黑海北岸及第聂伯河流域 8K 地形光影底图（8192×4603 WebP，2.25 MB，LAEA 31.5°E/48.8°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 2361118,
    "tags": [
      "map-kit",
      "map",
      "ukraine",
      "black-sea",
      "eastern-europe",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "296effe778d09aad8967ce2412e24ea51f6664af0045f6401f9fe5184580822e",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-ukraine-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-ukraine-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    "schemaVersion": 1,
    "id": "geopack-middle-east-cycles-8k",
    "kind": "geopack",
    "name": "中东与波斯湾 Cycles 8K 烘焙底图",
    "version": "1.0.0",
    "description": "Blender Cycles 路径追踪离线烘焙的中东（两河流域、波斯湾、伊朗高原及红海北端）8K 地形光影底图（8192×4600 WebP，2.31 MB，LAEA 44.5°E/30.8°N 像素级对齐）。",
    "author": "Pie AICut Official",
    "license": "GPL-3.0-or-later",
    "attribution": "Copernicus GLO-30/90 · Natural Earth · Blender Cycles Baked",
    "entry": "basemap.webp",
    "sizeBytes": 2418124,
    "tags": [
      "map-kit",
      "map",
      "middle-east",
      "persian-gulf",
      "cycles",
      "8k",
      "baked",
      "history"
    ],
    "trustLevel": "data",
    "sha256": "ccddf484ef691515b78bc9e56c7e3c53fdf8dc47b86bb2c4c6364f9c1abe6320",
    "downloadUrl": "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-middle-east-cycles-8k-v1.0.0/basemap.webp",
    "source": "official",
    "uri": "asset://official/geopack-middle-east-cycles-8k",
    "registryId": MAP_KIT_REGISTRY_ID,
    "installed": false,
    "builtin": false
  },
  {
    schemaVersion: 1,
    id: "media-xinhai-audio-pack",
    kind: "media",
    name: "《辛亥革命》39 场完整旁白 + 纪录片配乐包",
    version: "1.0.0",
    description:
      "《辛亥革命全景》39 场中文旁白（S01–S39.mp3）与 Kevin MacLeod 经典纪录片配乐《Crusade - Heavy Industry》（CC-BY 4.0）完整音频包，下载后自动解压到资产目录。",
    author: "Pie AICut Official & Kevin MacLeod",
    license: "CC-BY-4.0",
    attribution:
      "Narration: Pie AICut Sample · BGM: Crusade - Heavy Industry by Kevin MacLeod (incompetech.com) — CC BY 4.0",
    entry: "S01.mp3",
    durationSec: 794,
    sizeBytes: 23596714,
    tags: ["map-kit", "xinhai", "voiceover", "narration", "bgm", "history", "documentary"],
    trustLevel: "data",
    sha256: "dfce8cca6bb38b68205ef942e21b2c8b6c87aea12e7728a48063619c982cad9e",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/media-xinhai-audio-pack-v1.0.0/xinhai-audio-pack.zip",
    source: "official",
    uri: "asset://official/media-xinhai-audio-pack",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "map-camera-semantic",
    kind: "motion",
    name: "历史地图语义运镜（焦点 + 安全区 + 多机位）",
    version: "1.0.0",
    description:
      "按城市/路线/省份语义焦点自动构图，自动避开左栏年份图例、右上补注、底部字幕与画中画，支持场内多 shots 接力与 3% 呼吸微推。",
    author: "Pie AICut Map Kit",
    license: "GPL-3.0-or-later",
    tags: ["map-kit", "camera", "semantic", "safe-zone", "history"],
    trustLevel: "data",
    source: "official",
    uri: "asset://official/map-camera-semantic",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "map-ui-year-notes-legend",
    kind: "motion",
    name: "历史地图 UI 套件（年份牌 / 补注 / 动态图例）",
    version: "1.0.0",
    description:
      "包含左上角指数滚动大年份、右上角史料要点与冷蓝虚线「补注」徽章、以及仅列出当前视口可见势力的动态在屏图例。",
    author: "Pie AICut Map Kit",
    license: "GPL-3.0-or-later",
    tags: ["map-kit", "ui", "year", "notes", "aside", "legend", "history"],
    trustLevel: "data",
    source: "official",
    uri: "asset://official/map-ui-year-notes-legend",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "map-tactical-effects",
    kind: "effect",
    name: "历史地图战术图层（涟漪 / 航程圈 / 夜景沙尘）",
    version: "1.0.0",
    description:
      "锚定底图并按 1/z 反向缩放保持屏幕等大的金色三圈扩散涟漪、虚线航程控制圈、画外方向指示箭头与换场平滑过渡的夜景/沙尘氛围层。",
    author: "Pie AICut Map Kit",
    license: "GPL-3.0-or-later",
    tags: ["map-kit", "ripple", "range-circle", "pointer", "night", "haze", "tactical"],
    trustLevel: "data",
    source: "official",
    uri: "asset://official/map-tactical-effects",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "map-tactical-marks",
    kind: "effect",
    name: "历史地图战术标记（兵力框 / 交火点 / 叠加区 / 装备）",
    version: "1.0.0",
    description:
      "北约式兵力框与番号、交火闪点、包围圈、火力区与占领区（填充 / 斜线 / 虚线描边），以及 84 种军事装备剪影沿路线行进、编队、沉没与坠落。全部锚定经纬度，时间可对齐旁白关键词。",
    author: "Pie AICut Map Kit",
    license: "GPL-3.0-or-later",
    tags: ["map-kit", "unit", "nato", "battle", "area", "siege", "ship", "aircraft", "tactical"],
    trustLevel: "data",
    source: "official",
    uri: "asset://official/map-tactical-marks",
    registryId: MAP_KIT_REGISTRY_ID,
    installed: true,
    builtin: true,
  },
];
