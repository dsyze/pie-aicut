import { z } from "zod";
import { AssetParamDefSchema, type AssetParamDef } from "./assets.js";

export const Scene3DStudioPresetSchema = z.enum([
  "studio-softbox",
  "golden-rim",
  "cyber-dark",
  "minimal-daylight",
  "none",
]);
export type Scene3DStudioPreset = z.infer<typeof Scene3DStudioPresetSchema>;

export const Scene3DToneMappingSchema = z.enum(["aces", "neutral", "none"]);
export type Scene3DToneMapping = z.infer<typeof Scene3DToneMappingSchema>;

export const Scene3DPostProcessSchema = z.object({
  bloom: z.boolean().optional(),
  bloomStrength: z.number().min(0).max(3).optional(),
  bloomRadius: z.number().min(0).max(2).optional(),
  bloomThreshold: z.number().min(0).max(2).optional(),
  vignette: z.number().min(0).max(1).optional(),
  exposure: z.number().min(0.1).max(4).optional(),
  toneMapping: Scene3DToneMappingSchema.optional(),
});
export type Scene3DPostProcess = z.infer<typeof Scene3DPostProcessSchema>;

export const Scene3DParamDefSchema = AssetParamDefSchema;
export type Scene3DParamDef = AssetParamDef;

export const Scene3DParamValueSchema = z.union([
  z.number().finite(),
  z.string(),
  z.boolean(),
]);
export type Scene3DParamValue = z.infer<typeof Scene3DParamValueSchema>;

export interface Scene3DStudioPresetMeta {
  id: Scene3DStudioPreset;
  name: [string, string];
  desc: [string, string];
  swatch: string;
  defaultBackground: string;
  defaultPost: Required<Scene3DPostProcess>;
}

export const SCENE3D_STUDIO_PRESETS: readonly Scene3DStudioPresetMeta[] = [
  {
    id: "studio-softbox",
    name: ["影棚柔光箱", "Studio Softbox"],
    desc: ["柔和三点光 + 深炭渐变背景，适合产品与通用主视觉", "Soft 3-point lighting with dark charcoal backdrop"],
    swatch: "from-[#11151d] via-[#313b4d] to-[#e7edf7]",
    defaultBackground: "#0d1118",
    defaultPost: {
      bloom: true,
      bloomStrength: 0.28,
      bloomRadius: 0.45,
      bloomThreshold: 0.85,
      vignette: 0.28,
      exposure: 1.08,
      toneMapping: "aces",
    },
  },
  {
    id: "golden-rim",
    name: ["黄昏轮廓光", "Golden Rim"],
    desc: ["暖金主光 + 冷蓝补光，强戏剧张力电影感", "Warm amber key and cool blue rim for cinematic contrast"],
    swatch: "from-[#120e12] via-[#593822] to-[#f7c57c]",
    defaultBackground: "#100c10",
    defaultPost: {
      bloom: true,
      bloomStrength: 0.36,
      bloomRadius: 0.55,
      bloomThreshold: 0.78,
      vignette: 0.36,
      exposure: 1.12,
      toneMapping: "aces",
    },
  },
  {
    id: "cyber-dark",
    name: ["暗调科技", "Cyber Dark"],
    desc: ["深渊蓝黑 + 青品双色轮廓光 + 辉光氛围", "Deep midnight stage with cyan/magenta rims & glow"],
    swatch: "from-[#060913] via-[#0e2d45] to-[#36f1cd]",
    defaultBackground: "#060912",
    defaultPost: {
      bloom: true,
      bloomStrength: 0.55,
      bloomRadius: 0.65,
      bloomThreshold: 0.68,
      vignette: 0.4,
      exposure: 1.1,
      toneMapping: "aces",
    },
  },
  {
    id: "minimal-daylight",
    name: ["极简日光", "Minimal Daylight"],
    desc: ["明亮清爽白灰影棚，适合科普与苹果风讲解", "Clean bright studio suited for minimalist explainers"],
    swatch: "from-[#e9edf3] via-[#d7dee8] to-[#ffffff]",
    defaultBackground: "#e8ecf2",
    defaultPost: {
      bloom: false,
      bloomStrength: 0.12,
      bloomRadius: 0.35,
      bloomThreshold: 0.95,
      vignette: 0.1,
      exposure: 1.0,
      toneMapping: "aces",
    },
  },
  {
    id: "none",
    name: ["自定义空白", "None (Custom)"],
    desc: ["不注入默认灯光与地面，完全由脚本自主控制", "No studio lights or floor; script controls everything"],
    swatch: "from-[#090b10] via-[#1f2430] to-[#394150]",
    defaultBackground: "#000000",
    defaultPost: {
      bloom: false,
      bloomStrength: 0,
      bloomRadius: 0.4,
      bloomThreshold: 0.85,
      vignette: 0,
      exposure: 1.0,
      toneMapping: "aces",
    },
  },
];

export interface Scene3DBuiltinScriptMeta {
  uri: `builtin://${string}`;
  name: [string, string];
  desc: [string, string];
  recommendedStudio: Scene3DStudioPreset;
}

export const SCENE3D_BUILTIN_SCRIPTS: readonly Scene3DBuiltinScriptMeta[] = [
  {
    uri: "builtin://hero-showcase",
    name: ["主视觉雕塑", "Hero Showcase"],
    desc: ["金属清漆扭结 + 轨道光环 + 漂浮微粒", "Clearcoat torus knot with orbital rings & floating dust"],
    recommendedStudio: "studio-softbox",
  },
  {
    uri: "builtin://product-turntable",
    name: ["产品展台", "Product Turntable"],
    desc: ["自动居中展示 .glb 模型，无模型时显示几何展品", "Auto-frames any .glb model with smooth turntable motion"],
    recommendedStudio: "golden-rim",
  },
  {
    uri: "builtin://data-sculpture",
    name: ["立体数据雕塑", "Data Sculpture"],
    desc: ["波浪式升起的 3D 发光柱体阵列", "Animated 3D extruded bar sculpture with emissive caps"],
    recommendedStudio: "cyber-dark",
  },
];

export function getScene3DStudioPresetMeta(preset: Scene3DStudioPreset | undefined): Scene3DStudioPresetMeta {
  const id = preset ?? "studio-softbox";
  return SCENE3D_STUDIO_PRESETS.find((p) => p.id === id) ?? SCENE3D_STUDIO_PRESETS[0]!;
}

/**
 * Merge `paramsSchema` defaults with user `overrides`, clamping finite numeric values to `[min, max]`.
 */
export function resolveScene3DParams(
  schema: Record<string, Scene3DParamDef> | undefined,
  overrides: Record<string, Scene3DParamValue> | undefined,
): Record<string, Scene3DParamValue> {
  const out: Record<string, Scene3DParamValue> = {};
  if (schema) {
    for (const [k, def] of Object.entries(schema)) {
      out[k] = def.default;
    }
  }
  if (overrides) {
    for (const [k, raw] of Object.entries(overrides)) {
      const def = schema?.[k];
      if (!def) {
        out[k] = raw;
        continue;
      }
      if (def.type === "number" && typeof raw === "number" && Number.isFinite(raw)) {
        let v = raw;
        if (typeof def.min === "number" && Number.isFinite(def.min)) v = Math.max(def.min, v);
        if (typeof def.max === "number" && Number.isFinite(def.max)) v = Math.min(def.max, v);
        out[k] = v;
      } else if (def.type === "boolean" && typeof raw === "boolean") {
        out[k] = raw;
      } else if ((def.type === "string" || def.type === "color") && typeof raw === "string") {
        out[k] = raw;
      } else if (def.type === "select" && typeof raw === "string") {
        out[k] = !def.options?.length || def.options.includes(raw) ? raw : def.default;
      } else {
        out[k] = def.default;
      }
    }
  }
  return out;
}
