import { z } from "zod";

export const AssetKindSchema = z.enum([
  "template",
  "geopack",
  "motion",
  "transition",
  "effect",
  "media",
  "theme",
]);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const AssetSourceSchema = z.enum(["official", "local", "community"]);
export type AssetSource = z.infer<typeof AssetSourceSchema>;

export const AssetParamDefSchema = z.object({
  type: z.enum(["number", "string", "boolean", "color", "select"]),
  label: z.string().min(1),
  default: z.union([z.number(), z.string(), z.boolean()]),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  options: z.array(z.string()).optional(),
});
export type AssetParamDef = z.infer<typeof AssetParamDefSchema>;

export const AssetManifestSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i, "Asset id must be alphanumeric with . _ -"),
  kind: AssetKindSchema,
  name: z.string().min(1),
  version: z.string().min(1).default("1.0.0"),
  description: z.string().default(""),
  author: z.string().default("Community"),
  license: z.string().default("GPL-3.0-or-later"),
  attribution: z.string().optional(),
  entry: z.string().optional(),
  tags: z.array(z.string()).default([]),
  trustLevel: z.enum(["builtin", "data", "community-code"]).default("data"),
  paramsSchema: z.record(z.string(), AssetParamDefSchema).optional(),
  previewUrl: z.string().optional(),
  sha256: z.string().optional(),
  downloadUrl: z.string().optional(),
});
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

export const AssetRecordSchema = AssetManifestSchema.extend({
  source: AssetSourceSchema,
  uri: z.string().min(1),
  installed: z.boolean().default(true),
  builtin: z.boolean().default(false),
  registryId: z.string().optional(),
  localPath: z.string().optional(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const RegistrySourceConfigSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i),
  name: z.string().min(1),
  url: z.string().url(),
  kind: z.enum(["official", "community"]).default("community"),
  enabled: z.boolean().default(true),
});
export type RegistrySourceConfig = z.infer<typeof RegistrySourceConfigSchema>;

export const RegistryIndexSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  registryId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  updatedAt: z.string().optional(),
  assets: z.array(AssetManifestSchema).default([]),
});
export type RegistryIndex = z.infer<typeof RegistryIndexSchema>;

export interface ParsedAssetUri {
  source: AssetSource;
  namespace?: string;
  id: string;
  version?: string;
}

export function parseAssetUri(uri: string): ParsedAssetUri | null {
  const m = uri.trim().match(/^asset:\/\/(official|local|community)\/([a-z0-9._/-]+?)(?:@([a-z0-9._-]+))?$/i);
  if (!m) return null;
  const source = m[1]!.toLowerCase() as AssetSource;
  const rawPath = m[2]!;
  const version = m[3];
  const parts = rawPath.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length >= 2) {
    return { source, namespace: parts[0], id: parts.slice(1).join("/"), version };
  }
  return { source, id: parts[0]!, version };
}

export function buildAssetUri(source: AssetSource, id: string, namespace?: string): string {
  return namespace ? `asset://${source}/${namespace}/${id}` : `asset://${source}/${id}`;
}

/**
 * Built-in Official Asset Catalog shipped with Pie AICut core (transitions, effects, motion, geopacks, themes, templates).
 */
export const BUILTIN_OFFICIAL_ASSETS: readonly AssetRecord[] = [
  // Transitions
  {
    schemaVersion: 1,
    id: "transition-crossfade",
    kind: "transition",
    name: "平滑叠化 (Crossfade)",
    version: "1.0.0",
    description: "场次之间柔和淡入淡出过渡，适用于绝大多数叙事与科普场景。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["fade", "dissolve", "classic"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-crossfade",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-fade-black",
    kind: "transition",
    name: "淡黑转场 (Dip to Black)",
    version: "1.0.0",
    description: "画面先沉入深黑再淡出到下一场，适合章节大段落切换。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["black", "chapter", "documentary"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-fade-black",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-fade-white",
    kind: "transition",
    name: "闪白转场 (Flash White)",
    version: "1.0.0",
    description: "高光闪白切场，适合回忆闪回或高能转折瞬间。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["flash", "white", "impact"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-fade-white",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-slide-left",
    kind: "transition",
    name: "向左推入 (Slide Left)",
    version: "1.0.0",
    description: "横向平滑推拉切镜，常用于科普步骤与时间线推进。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["slide", "push", "motion"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-slide-left",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-wipe-left",
    kind: "transition",
    name: "横向擦除 (Wipe Left)",
    version: "1.0.0",
    description: "带发光扫线的横向擦除转场，适合前后对比演示。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["wipe", "compare", "science"],
    trustLevel: "builtin",
    paramsSchema: {
      accentColor: { type: "color", label: "扫线颜色", default: "#a8c7fa" },
    },
    source: "official",
    uri: "asset://official/transition-wipe-left",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-zoom-fade",
    kind: "transition",
    name: "缩放推进 (Zoom Fade)",
    version: "1.0.0",
    description: "镜头微幅放大并叠化切入下一场，节奏感更紧凑。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["zoom", "punch", "dynamic"],
    trustLevel: "builtin",
    paramsSchema: {
      scale: { type: "number", label: "推进幅度", default: 0.14, min: 0.04, max: 0.4, step: 0.02 },
    },
    source: "official",
    uri: "asset://official/transition-zoom-fade",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-glitch-cut",
    kind: "transition",
    name: "故障闪切 (Glitch Cut)",
    version: "1.0.0",
    description: "RGB 色偏与切片抖动瞬切，适合科技、AI 与赛博题材。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["glitch", "tech", "cyber"],
    trustLevel: "builtin",
    paramsSchema: {
      intensity: { type: "number", label: "抖动强度", default: 0.7, min: 0.1, max: 1.0, step: 0.1 },
    },
    source: "official",
    uri: "asset://official/transition-glitch-cut",
    installed: true,
    builtin: true,
  },

  // Effects & Grading
  {
    schemaVersion: 1,
    id: "effect-vignette",
    kind: "effect",
    name: "电影暗角 (Vignette)",
    version: "1.0.0",
    description: "柔和四周压暗，聚拢观众视觉焦点至画面中心。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["vignette", "cinematic", "grading"],
    trustLevel: "builtin",
    paramsSchema: {
      strength: { type: "number", label: "暗角强度", default: 0.38, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-vignette",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-tech-grid",
    kind: "effect",
    name: "极客科技网格背景 (Tech Grid)",
    version: "1.0.0",
    description: "为纯暗色无地图画布叠加细腻点阵网格与微光氛围，适合 AI 与技术科普。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["grid", "tech", "ai", "background"],
    trustLevel: "builtin",
    paramsSchema: {
      opacity: { type: "number", label: "网格透明度", default: 0.16, min: 0.02, max: 0.6, step: 0.02 },
      spacing: { type: "number", label: "网格间距(px)", default: 56, min: 24, max: 120, step: 4 },
      color: { type: "color", label: "网格色调", default: "#a8c7fa" },
    },
    source: "official",
    uri: "asset://official/effect-tech-grid",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-film-grain",
    kind: "effect",
    name: "确定性胶片颗粒 (Film Grain)",
    version: "1.0.0",
    description: "基于帧时间确定性生成的细腻胶片噪点，预览与导出完全一致。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["grain", "film", "documentary"],
    trustLevel: "builtin",
    paramsSchema: {
      intensity: { type: "number", label: "颗粒强度", default: 0.22, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-film-grain",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-warm-vintage",
    kind: "effect",
    name: "历史胶片暖调 (Warm Vintage)",
    version: "1.0.0",
    description: "为近代史或档案画面增添柔和暖棕胶片色温与轻暗角。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["vintage", "warm", "history", "lut"],
    trustLevel: "builtin",
    paramsSchema: {
      amount: { type: "number", label: "色调浓度", default: 0.3, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-warm-vintage",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-rgb-glitch",
    kind: "effect",
    name: "赛博色差扫描线 (RGB Glitch)",
    version: "1.0.0",
    description: "模拟 CRT 扫描线与局部青红边缘色散。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["glitch", "crt", "scanline"],
    trustLevel: "builtin",
    paramsSchema: {
      amount: { type: "number", label: "色散强度", default: 0.45, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-rgb-glitch",
    installed: true,
    builtin: true,
  },

  // Motion Graphics Pack
  {
    schemaVersion: 1,
    id: "motion-science-pack",
    kind: "motion",
    name: "AI 科普五大动效组件包",
    version: "1.0.0",
    description: "包含 title-hero、flow-steps、formula-callout、metric-bars、code-card 五类高可读动效卡片。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["motion", "science", "formula", "code"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/motion-science-pack",
    installed: true,
    builtin: true,
  },

  // Geopack (opt-in map data pack, NOT forced on non-map projects)
  {
    schemaVersion: 1,
    id: "geopack-east-asia",
    kind: "geopack",
    name: "东亚高程与水系地理包",
    version: "1.0.0",
    description: "按需启用的东亚 Terrarium 高程预设、Natural Earth 岸线湖泊掩码与南海附图组件。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    attribution: "Natural Earth (Public Domain) · Mapzen Terrarium DEM",
    tags: ["map", "east-asia", "dem", "history"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/geopack-east-asia",
    installed: true,
    builtin: true,
  },

  // Templates
  {
    schemaVersion: 1,
    id: "template-blank-studio",
    kind: "template",
    name: "空白通用画布模板",
    version: "1.0.0",
    description: "纯暗色无地图 1080p 画布，0 瓦片毫秒级启动，适合 AI 从零构建任何视频。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["blank", "general", "fast"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/template-blank-studio",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "template-ai-science",
    kind: "template",
    name: "AI 科普动效演示模板",
    version: "1.0.0",
    description: "无地图纯科技网格画布，内置流程图、公式、柱状图、代码卡片与转场特效演示。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["ai", "science", "motion", "transitions"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/template-ai-science",
    installed: true,
    builtin: true,
  },

  // Themes
  {
    schemaVersion: 1,
    id: "theme-gemini-obsidian",
    kind: "theme",
    name: "Gemini 极客暗调主题",
    version: "1.0.0",
    description: "黑曜石底色 #131314 + 柔蓝强调色 #a8c7fa，适合 AI 与技术科普视频。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["gemini", "dark", "tech"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/theme-gemini-obsidian",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "theme-parchment-antique",
    kind: "theme",
    name: "羊皮纸古图主题",
    version: "1.0.0",
    description: "暖羊皮纸与墨棕晕渲配色，适合古代史与地理纪录片。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["parchment", "history", "antique"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/theme-parchment-antique",
    installed: true,
    builtin: true,
  },
];
