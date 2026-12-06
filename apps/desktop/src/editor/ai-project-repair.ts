import { MappieProjectSchema, type MappieProject } from "@mappie/schema";

export const AI_CO_CREATE_PROMPT_TEMPLATE = `你是一位历史地图纪录片导演。请直接输出一份符合 MapPie Studio schemaVersion=1 规范的纯 JSON（不要输出解释性废话），主题：《【在这里填你的历史主题，例如：赤壁之战 / 楚汉争霸 / 安史之乱】》。

必须严格遵守以下 JSON 结构：
{
  "schemaVersion": 1,
  "meta": {
    "id": "ai-history-project",
    "title": "视频标题",
    "fps": 30,
    "aspect": "16:9",
    "resolution": [1920, 1080],
    "renderMode": "2d"
  },
  "map": {
    "projection": { "type": "laea", "lon0": 105, "lat0": 35 },
    "bounds": [70, 14, 138, 56],
    "elevation": { "source": "terrarium", "exaggeration": 2.4, "reliefHeightKm": 24 },
    "lighting": { "sunAzimuthDeg": 315, "sunAltitudeDeg": 32, "shadowSoftness": 0.45, "ambientOcclusion": 0.6 },
    "stylePreset": "mappie-classic-dark",
    "inset": { "enabled": true, "preset": "south-china-sea", "position": "bottom-left", "linkedRegionId": "zl" }
  },
  "factions": {
    "f1": { "name": "阵营A", "fill": "#b9ae99", "stroke": "#e6d9b8", "legend": true },
    "f2": { "name": "阵营B", "fill": "#3f9a8c", "stroke": "#86d0c2", "legend": true }
  },
  "places": [
    { "id": "city1", "name": "洛阳", "lon": 112.45, "lat": 34.62, "tier": "capital" }
  ],
  "routes": [
    { "id": "r1", "kind": "attack", "faction": "f2", "waypoints": [[112.45, 34.62], [114.31, 30.55]], "widthPx": 5 }
  ],
  "media": [],
  "audio": { "targetLufs": -14.0, "truePeakDb": -1.5 },
  "scenes": [
    {
      "id": "S01",
      "title": "开篇",
      "yearLabel": "208",
      "dateLabel": "建安十三年秋",
      "leadSec": 0.3,
      "tailSec": 0.7,
      "voice": {
        "durationSec": 10,
        "narration": "公元208年秋，曹操率大军南下荆州。",
        "captions": [{ "text": "公元208年秋，曹操率大军南下荆州。", "start": 0.2, "end": 9.5 }]
      },
      "camera": [
        { "at": { "pct": 0 }, "center": [113.5, 32.0], "widthKm": 2200, "pitchDeg": 0, "bearingDeg": 0, "ease": "easeInOutCubic" },
        { "at": { "pct": 1 }, "center": [113.9, 30.2], "widthKm": 1200, "pitchDeg": 15, "bearingDeg": 0, "ease": "easeInOutCubic" }
      ],
      "territoryChanges": [],
      "routeEvents": [{ "routeId": "r1", "from": { "pct": 0.15 }, "to": { "pct": 0.85 } }],
      "visiblePlaces": ["city1"],
      "pip": []
    }
  ]
}`;

export interface AiRepairResult {
  ok: boolean;
  project: MappieProject | null;
  repairs: string[];
  errors: string[];
  rawFormatted: string;
}

function stripJsonFences(raw: string): { text: string; stripped: boolean } {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    return { text: fenceMatch[1].trim(), stripped: true };
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace > 0 && lastBrace > firstBrace) {
    return { text: trimmed.slice(firstBrace, lastBrace + 1), stripped: true };
  }
  return { text: trimmed, stripped: false };
}

function normalizeHex(input: unknown, fallback: string): { hex: string; fixed: boolean } {
  if (typeof input !== "string") return { hex: fallback, fixed: true };
  const s = input.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return { hex: s, fixed: false };
  if (/^[0-9a-fA-F]{6}$/.test(s)) return { hex: `#${s}`, fixed: true };
  const m3 = s.match(/^#?([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/);
  if (m3) {
    return { hex: `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`, fixed: true };
  }
  return { hex: fallback, fixed: true };
}

export function diagnoseAndRepairProjectJson(rawText: string): AiRepairResult {
  const repairs: string[] = [];
  const { text, stripped } = stripJsonFences(rawText);
  if (stripped) {
    repairs.push("已自动剥离 Markdown 代码块包裹与前后说明文字");
  }

  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        project: null,
        repairs,
        errors: ["JSON 根节点必须是对象（{ ... }）"],
        rawFormatted: text,
      };
    }
    obj = structuredClone(parsed) as Record<string, unknown>;
  } catch (err) {
    return {
      ok: false,
      project: null,
      repairs,
      errors: [`JSON 语法解析失败：${err instanceof Error ? err.message : String(err)}`],
      rawFormatted: text,
    };
  }

  if (obj.schemaVersion !== 1) {
    obj.schemaVersion = 1;
    repairs.push("补齐 schemaVersion = 1");
  }

  // Meta defaults
  const meta = (obj.meta && typeof obj.meta === "object" ? obj.meta : {}) as Record<string, unknown>;
  if (!obj.meta || typeof obj.meta !== "object") {
    repairs.push("补齐缺失的 meta 基础元信息（1920×1080 @ 30fps）");
  }
  if (typeof meta.id !== "string" || !meta.id.trim()) {
    meta.id = `ai-proj-${Date.now().toString(36)}`;
    repairs.push(`补齐缺失的 meta.id = ${meta.id}`);
  }
  if (typeof meta.title !== "string" || !meta.title.trim()) {
    meta.title = "AI 生成历史地图工程";
    repairs.push("补齐默认工程标题");
  }
  if (typeof meta.fps !== "number" || meta.fps < 15 || meta.fps > 120) meta.fps = 30;
  if (meta.aspect !== "16:9" && meta.aspect !== "9:16" && meta.aspect !== "4:3" && meta.aspect !== "3:4") {
    meta.aspect = meta.aspectRatio === "9:16" ? "9:16" : "16:9";
  }
  if (!Array.isArray(meta.resolution) || meta.resolution.length !== 2) {
    meta.resolution = [
      typeof meta.width === "number" && meta.width >= 320 ? Math.round(meta.width) : 1920,
      typeof meta.height === "number" && meta.height >= 320 ? Math.round(meta.height) : 1080,
    ];
  }
  if (meta.renderMode !== "2d" && meta.renderMode !== "2.5d") meta.renderMode = "2d";
  obj.meta = meta;

  // Map defaults
  if (!obj.map || typeof obj.map !== "object") {
    obj.map = {
      projection: { type: "laea", lon0: 105, lat0: 35 },
      bounds: [70, 14, 138, 56],
      elevation: { source: "terrarium", exaggeration: 2.2, reliefHeightKm: 24 },
      lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 36, shadowSoftness: 0.45, ambientOcclusion: 0.55 },
      stylePreset: "mappie-classic-dark",
      inset: { enabled: true, preset: "south-china-sea", position: "bottom-left", linkedRegionId: "zl" },
    };
    repairs.push("补齐缺失的 map LAEA 投影、范围与光照默认配置");
  } else {
    const mapObj = obj.map as Record<string, unknown>;
    if (!mapObj.projection || typeof mapObj.projection !== "object") {
      mapObj.projection = { type: "laea", lon0: 105, lat0: 35 };
      repairs.push("补齐 map.projection (LAEA 105°E, 35°N)");
    }
    if (!Array.isArray(mapObj.bounds) || mapObj.bounds.length !== 4) {
      mapObj.bounds = [70, 14, 138, 56];
      repairs.push("补齐东亚默认经纬度范围 map.bounds");
    }
    if (!mapObj.elevation || typeof mapObj.elevation !== "object") {
      mapObj.elevation = { source: "terrarium", exaggeration: 2.2, reliefHeightKm: 24 };
    }
    if (!mapObj.lighting || typeof mapObj.lighting !== "object") {
      mapObj.lighting = { sunAzimuthDeg: 315, sunAltitudeDeg: 36, shadowSoftness: 0.45, ambientOcclusion: 0.55 };
    }
    if (
      mapObj.stylePreset !== "mappie-classic-dark" &&
      mapObj.stylePreset !== "parchment-antique" &&
      mapObj.stylePreset !== "tactical-slate"
    ) {
      mapObj.stylePreset = "mappie-classic-dark";
    }
    if (!mapObj.inset || typeof mapObj.inset !== "object") {
      mapObj.inset = { enabled: true, preset: "south-china-sea", position: "bottom-left", linkedRegionId: "zl" };
    }
  }

  // Factions normalization
  if (!obj.factions || typeof obj.factions !== "object" || Object.keys(obj.factions as object).length === 0) {
    obj.factions = {
      f1: { name: "默认阵营", fill: "#3f9a8c", stroke: "#86d0c2", legend: true },
    };
    repairs.push("补齐至少 1 个默认阵营（f1）");
  } else {
    const factions = obj.factions as Record<string, Record<string, unknown>>;
    for (const [fid, f] of Object.entries(factions)) {
      if (!f || typeof f !== "object") continue;
      if (typeof f.name !== "string" || !f.name.trim()) f.name = fid;
      const fillNorm = normalizeHex(f.fill, "#3f9a8c");
      if (fillNorm.fixed) {
        f.fill = fillNorm.hex;
        repairs.push(`规范化阵营 ${fid} 的 fill 色值为 ${fillNorm.hex}`);
      }
      if (f.stroke !== undefined) {
        const strokeNorm = normalizeHex(f.stroke, "#e6d9b8");
        if (strokeNorm.fixed) {
          f.stroke = strokeNorm.hex;
          repairs.push(`规范化阵营 ${fid} 的 stroke 色值为 ${strokeNorm.hex}`);
        }
      }
    }
  }
  const factionIds = Object.keys(obj.factions as Record<string, unknown>);
  const firstFaction = factionIds[0] ?? "f1";

  if (!Array.isArray(obj.places)) obj.places = [];
  if (!Array.isArray(obj.routes)) obj.routes = [];
  if (!Array.isArray(obj.media)) obj.media = [];
  if (!obj.audio || typeof obj.audio !== "object") {
    obj.audio = { targetLufs: -14.0, truePeakDb: -1.5 };
  }

  // Routes faction check
  for (const r of obj.routes as Array<Record<string, unknown>>) {
    if (typeof r.faction !== "string" || !factionIds.includes(r.faction)) {
      r.faction = firstFaction;
      repairs.push(`修正路线 ${String(r.id ?? "?")} 的未知阵营为 ${firstFaction}`);
    }
  }

  // Scenes repair
  if (!Array.isArray(obj.scenes) || obj.scenes.length === 0) {
    obj.scenes = [
      {
        id: "S01",
        title: "默认场次",
        yearLabel: "1911",
        dateLabel: "",
        leadSec: 0.3,
        tailSec: 0.7,
        voice: { durationSec: 8, narration: "", captions: [] },
        camera: [{ at: { pct: 0 }, center: [105, 35], widthKm: 4200, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" }],
        territoryChanges: [],
        routeEvents: [],
        visiblePlaces: [],
        pip: [],
      },
    ];
    repairs.push("补齐缺失的默认场次 S01");
  } else {
    (obj.scenes as Array<Record<string, unknown>>).forEach((sc, idx) => {
      if (typeof sc.id !== "string" || !sc.id.trim()) {
        sc.id = `S${String(idx + 1).padStart(2, "0")}`;
        repairs.push(`为第 ${idx + 1} 场补齐 id=${sc.id}`);
      }
      if (!sc.voice || typeof sc.voice !== "object") {
        sc.voice = { durationSec: 8, narration: "", captions: [] };
        repairs.push(`为场次 ${sc.id} 补齐默认 voice 时长（8s）`);
      } else {
        const v = sc.voice as Record<string, unknown>;
        if (typeof v.durationSec !== "number" || v.durationSec <= 0) {
          v.durationSec = 8;
          repairs.push(`修正场次 ${sc.id} 非法 voice.durationSec 为 8s`);
        }
        if (!Array.isArray(v.captions)) v.captions = [];
        if (typeof v.narration !== "string") v.narration = "";
      }
      if (!Array.isArray(sc.camera) || sc.camera.length === 0) {
        sc.camera = [
          { at: { pct: 0 }, center: [105, 35], widthKm: 4200, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
        ];
        repairs.push(`为场次 ${sc.id} 补齐默认全景运镜关键帧`);
      }
      if (Array.isArray(sc.territoryChanges)) {
        for (const tc of sc.territoryChanges as Array<Record<string, unknown>>) {
          if (typeof tc.toFaction !== "string" || !factionIds.includes(tc.toFaction)) {
            tc.toFaction = firstFaction;
            repairs.push(`修正场次 ${sc.id} 疆域变色未知阵营为 ${firstFaction}`);
          }
        }
      }
    });
  }

  const validated = MappieProjectSchema.safeParse(obj);
  if (!validated.success) {
    const errors = validated.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    return {
      ok: false,
      project: null,
      repairs,
      errors,
      rawFormatted: JSON.stringify(obj, null, 2),
    };
  }

  return {
    ok: true,
    project: validated.data,
    repairs,
    errors: [],
    rawFormatted: JSON.stringify(validated.data, null, 2),
  };
}
