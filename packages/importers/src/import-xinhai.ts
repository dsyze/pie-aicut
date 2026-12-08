import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MappieProjectSchema, type MappieProject, type MediaItem, type Place, type Route, type Scene } from "@mappie/schema";

const XINHAI_PIP_MEDIA: Array<{
  sceneId: string;
  id: string;
  file: string;
  caption: string;
}> = [
  { sceneId: "S03", id: "S03-P01", file: "media/S03-P01.jpg", caption: "孙中山（1905年，东京同盟会成立时期）" },
  { sceneId: "S12", id: "S12-P01", file: "media/S12-P01.jpg", caption: "黎元洪（湖北军政府都督）" },
  { sceneId: "S14", id: "S14-P01", file: "media/S14-P01.jpg", caption: "袁世凯（Hubert Vos 油画，1898）" },
  { sceneId: "S16", id: "S16-P01", file: "media/S16-P01.jpg", caption: "黄兴（战时总司令）" },
  { sceneId: "S21", id: "S21-P01", file: "media/S21-P01.jpg", caption: "上海光复与江南制造局起义军" },
  { sceneId: "S29", id: "S29-P01", file: "media/S29-P01.jpg", caption: "孙中山就任中华民国临时大总统" },
  { sceneId: "S36", id: "S36-P01", file: "media/S36-P01.jpg", caption: "《清帝退位诏书》（1912年2月12日）" },
];

interface RawVoiceEntry {
  narration: string;
  duration: number;
  captions: Array<{ text: string; start: number; end: number }>;
}

interface RawGeoCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties?: Record<string, unknown>;
    geometry: {
      type: string;
      coordinates: unknown;
    } | null;
  }>;
}

const SCENE_CAMERAS: Record<string, { center: [number, number]; widthKm: number; year: string }> = {
  S01: { center: [114.3, 30.55], widthKm: 750, year: "1911" },
  S02: { center: [105.0, 35.0], widthKm: 4300, year: "1911" },
  S03: { center: [122.0, 31.0], widthKm: 3600, year: "1905" },
  S04: { center: [110.0, 25.0], widthKm: 2400, year: "1906" },
  S05: { center: [113.26, 23.13], widthKm: 900, year: "1911" },
  S06: { center: [111.5, 30.5], widthKm: 2400, year: "1911" },
  S07: { center: [104.07, 30.67], widthKm: 1300, year: "1911" },
  S08: { center: [110.0, 30.6], widthKm: 1600, year: "1911" },
  S09: { center: [114.28, 30.58], widthKm: 320, year: "1911" },
  S10: { center: [114.31, 30.55], widthKm: 240, year: "1911" },
  S11: { center: [114.3, 30.55], widthKm: 280, year: "1911" },
  S12: { center: [114.31, 30.55], widthKm: 360, year: "1911" },
  S13: { center: [114.25, 30.55], widthKm: 420, year: "1911" },
  S14: { center: [115.2, 35.0], widthKm: 1700, year: "1911" },
  S15: { center: [114.28, 30.58], widthKm: 260, year: "1911" },
  S16: { center: [114.28, 30.56], widthKm: 320, year: "1911" },
  S17: { center: [114.22, 30.55], widthKm: 340, year: "1911" },
  S18: { center: [114.3, 30.56], widthKm: 460, year: "1911" },
  S19: { center: [110.5, 31.5], widthKm: 1900, year: "1911" },
  S20: { center: [110.5, 30.0], widthKm: 2600, year: "1911" },
  S21: { center: [116.0, 29.0], widthKm: 2400, year: "1911" },
  S22: { center: [114.5, 26.5], widthKm: 2200, year: "1911" },
  S23: { center: [111.0, 33.0], widthKm: 2500, year: "1911" },
  S24: { center: [116.5, 39.2], widthKm: 1500, year: "1911" },
  S25: { center: [118.8, 32.05], widthKm: 650, year: "1911" },
  S26: { center: [108.0, 33.5], widthKm: 3800, year: "1911" },
  S27: { center: [116.4, 39.9], widthKm: 1100, year: "1911" },
  S28: { center: [118.0, 34.5], widthKm: 2000, year: "1911" },
  S29: { center: [119.5, 31.5], widthKm: 2300, year: "1911" },
  S30: { center: [118.8, 32.05], widthKm: 1200, year: "1911" },
  S31: { center: [115.0, 32.0], widthKm: 2600, year: "1912" },
  S32: { center: [116.8, 35.8], widthKm: 1800, year: "1912" },
  S33: { center: [106.9, 46.5], widthKm: 2400, year: "1912" },
  S34: { center: [89.0, 36.0], widthKm: 2600, year: "1912" },
  S35: { center: [117.0, 35.5], widthKm: 2000, year: "1912" },
  S36: { center: [106.0, 35.0], widthKm: 4200, year: "1912" },
  S37: { center: [117.5, 35.5], widthKm: 1700, year: "1912" },
  S38: { center: [116.4, 39.9], widthKm: 1300, year: "1912" },
  S39: { center: [106.0, 35.0], widthKm: 4200, year: "1912" },
};

function roundCoord(pt: number[]): number[] {
  return [Math.round(pt[0]! * 1e3) / 1e3, Math.round(pt[1]! * 1e3) / 1e3];
}

function ringSpanDeg(ring: number[][]): number {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of ring) {
    if (pt[0]! < minX) minX = pt[0]!;
    if (pt[0]! > maxX) maxX = pt[0]!;
    if (pt[1]! < minY) minY = pt[1]!;
    if (pt[1]! > maxY) maxY = pt[1]!;
  }
  return Math.max(maxX - minX, maxY - minY);
}

function simplifyRing(ring: number[][], minStepDeg: number): number[][] {
  if (ring.length <= 5) return ring.map(roundCoord);
  const out: number[][] = [roundCoord(ring[0]!)];
  let last = ring[0]!;
  for (let i = 1; i < ring.length - 1; i++) {
    const pt = ring[i]!;
    if (Math.hypot(pt[0]! - last[0]!, pt[1]! - last[1]!) >= minStepDeg) {
      out.push(roundCoord(pt));
      last = pt;
    }
  }
  out.push(roundCoord(ring[ring.length - 1]!));
  return out.length >= 4 ? out : ring.map(roundCoord);
}

function simplifyCoords(type: string, coords: unknown, minStepDeg: number, minSpanDeg = 0): unknown {
  if (type === "Polygon") {
    return (coords as number[][][]).map((ring) => simplifyRing(ring, minStepDeg));
  }
  if (type === "MultiPolygon") {
    const polys = coords as number[][][][];
    const filtered = minSpanDeg > 0 ? polys.filter((poly) => ringSpanDeg(poly[0] ?? []) >= minSpanDeg) : polys;
    const kept = filtered.length > 0 ? filtered : [polys[0]!];
    return kept.map((poly) => poly.map((ring) => simplifyRing(ring, minStepDeg)));
  }
  return coords;
}

const MAJOR_CITIES = new Set([
  "nanjing",
  "shanghai",
  "guangzhou",
  "chengdu",
  "xian",
  "changsha",
  "nanchang",
  "kunming",
  "taiyuan",
  "hangzhou",
  "fuzhou",
  "jinan",
  "tianjin",
  "shenyang",
  "chongqing",
  "guiyang",
  "guilin",
  "anqing",
  "lanzhou",
  "hankou",
  "hanyang",
  "suzhou",
]);

export interface ImportResult {
  project: MappieProject;
  territoriesGeoJson: RawGeoCollection;
}

export function convertXinhaiProject(sourceDir: string): ImportResult {
  const voicePath = join(sourceDir, "src", "data", "voiceover.json");
  const placesPath = join(sourceDir, "data", "places.geojson");
  const routesPath = join(sourceDir, "data", "routes.geojson");
  const zonesPath = join(sourceDir, "data", "zones.geojson");
  const seedsPath = join(sourceDir, "data", "regions-seeds.geojson");

  if (!existsSync(voicePath) || !existsSync(placesPath) || !existsSync(routesPath) || !existsSync(zonesPath)) {
    throw new Error(`Missing expected xinhai-revolution files under: ${sourceDir}`);
  }

  const voiceRaw = JSON.parse(readFileSync(voicePath, "utf-8")) as Record<string, RawVoiceEntry>;
  const placesRaw = JSON.parse(readFileSync(placesPath, "utf-8")) as RawGeoCollection;
  const routesRaw = JSON.parse(readFileSync(routesPath, "utf-8")) as RawGeoCollection;
  const zonesRaw = JSON.parse(readFileSync(zonesPath, "utf-8")) as RawGeoCollection;
  const seedsRaw = existsSync(seedsPath)
    ? (JSON.parse(readFileSync(seedsPath, "utf-8")) as RawGeoCollection)
    : null;

  // Map initial owners & historical ownership changes by province base ID (e.g., hb0000 -> hb)
  const initialOwners = new Map<string, string>();
  const sceneChanges = new Map<string, Array<{ regionId: string; toFaction: string; pct: number }>>();
  if (seedsRaw) {
    for (const f of seedsRaw.features) {
      const p = f.properties ?? {};
      const fullId = String(p["id"] ?? "");
      const baseId = fullId.replace(/\d+$/, "");
      if (!baseId || baseId === "rest") continue;
      if (!initialOwners.has(baseId)) {
        const rawInit = String(p["initial"] ?? "qg");
        initialOwners.set(baseId, rawInit === "qgf" ? "qg" : rawInit);
      }
      const history = (p["history"] as Array<{ scene: string; owner?: string; to?: string; at?: number }> | undefined) ?? [];
      for (const h of history) {
        const list = sceneChanges.get(h.scene) ?? [];
        const toFaction = String(h.owner ?? h.to ?? "gm");
        if (!list.some((item) => item.regionId === baseId && item.toFaction === toFaction)) {
          list.push({ regionId: baseId, toFaction, pct: typeof h.at === "number" ? h.at : 0.45 });
        }
        sceneChanges.set(h.scene, list);
      }
    }
  }

  // Simplify territories geojson (skip 'rest' ocean polygon)
  const territoriesGeoJson: RawGeoCollection = {
    type: "FeatureCollection",
    features: zonesRaw.features
      .filter((f) => f.geometry && String(f.properties?.["id"] ?? "") !== "rest")
      .map((f) => {
        const id = String(f.properties?.["id"] ?? "");
        return {
          type: "Feature",
          properties: {
            ...f.properties,
            initialOwner: initialOwners.get(id) ?? (id === "tw" ? "jpl" : "qg"),
          },
          geometry: {
            type: f.geometry!.type,
            coordinates: simplifyCoords(
              f.geometry!.type,
              f.geometry!.coordinates,
              id === "nb" || id === "ru" ? 0.14 : 0.06,
              id === "nb" ? 0.35 : 0,
            ),
          },
        };
      }),
  };

  // Convert places
  const places: Place[] = [];
  for (const f of placesRaw.features) {
    if (!f.geometry || f.geometry.type !== "Point") continue;
    const p = f.properties ?? {};
    const kind = String(p["kind"] ?? "city");
    if (kind === "camp") continue;
    const coords = f.geometry.coordinates as [number, number];
    const id = String(p["id"] ?? `p_${places.length}`);
    const tier: Place["tier"] =
      id === "beijing" || id === "wuchang"
        ? "capital"
        : MAJOR_CITIES.has(id)
          ? "major"
          : kind === "battle"
            ? "battle"
            : kind === "sea"
              ? "region"
              : "city";
    places.push({
      id,
      name: String(p["name"] ?? ""),
      lon: coords[0],
      lat: coords[1],
      tier,
    });
  }

  // Convert routes and associate with scenes
  const routes: Route[] = [];
  const sceneRouteMap = new Map<string, Array<{ routeId: string; fromPct: number; toPct: number }>>();
  for (const f of routesRaw.features) {
    if (!f.geometry || f.geometry.type !== "LineString") continue;
    const p = f.properties ?? {};
    const id = String(p["id"] ?? `r_${routes.length}`);
    const sceneId = String(p["scene"] ?? "S01");
    const faction = String(p["owner"] ?? "gm");
    const win = (p["win"] as [number, number] | undefined) ?? [0.2, 0.8];
    const coords = f.geometry.coordinates as Array<[number, number]>;
    if (coords.length < 2) continue;

    const kind: Route["kind"] = id.startsWith("rail")
      ? "railway"
      : id.startsWith("dash") || id.startsWith("line")
        ? "dashed"
        : "attack";
    routes.push({ id, kind, faction, waypoints: coords, widthPx: 4.5 });

    const list = sceneRouteMap.get(sceneId) ?? [];
    list.push({ routeId: id, fromPct: win[0], toPct: win[1] });
    sceneRouteMap.set(sceneId, list);
  }

  const sceneIds = Object.keys(voiceRaw).sort();
  const scenes: Scene[] = sceneIds.map((sid, idx) => {
    const vo = voiceRaw[sid]!;
    const camDef = SCENE_CAMERAS[sid] ?? { center: [108, 33], widthKm: 2800, year: "1911" };
    const nextCam = SCENE_CAMERAS[sceneIds[idx + 1] ?? sid] ?? camDef;

    const leadSec = sid === "S01" ? 1.0 : 0.3;
    const tailSec = sid === "S39" ? 2.0 : 0.7;

    return {
      id: sid,
      title: `${sid} · 辛亥革命`,
      yearLabel: camDef.year,
      dateLabel: "",
      leadSec,
      tailSec,
      voice: {
        file: `asset://official/media-xinhai-audio-pack/${sid}.mp3`,
        durationSec: vo.duration,
        narration: vo.narration,
        captions: vo.captions,
      },
      camera: [
        { at: { pct: 0.0 }, center: camDef.center, widthKm: camDef.widthKm, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
        {
          at: { pct: 1.0 },
          center: [
            camDef.center[0] * 0.7 + nextCam.center[0] * 0.3,
            camDef.center[1] * 0.7 + nextCam.center[1] * 0.3,
          ],
          widthKm: camDef.widthKm * 0.92,
          pitchDeg: 0,
          bearingDeg: 0,
          ease: "easeInOutCubic",
        },
      ],
      territoryChanges: (sceneChanges.get(sid) ?? []).map((tc) => ({
        regionId: tc.regionId,
        toFaction: tc.toFaction,
        at: { pct: Math.max(0.02, Math.min(0.95, tc.pct)) },
        durationSec: 0.7,
        mode: "ripple" as const,
      })),
      routeEvents: (sceneRouteMap.get(sid) ?? []).map((re) => ({
        routeId: re.routeId,
        from: { pct: re.fromPct },
        to: { pct: re.toPct },
      })),
      visiblePlaces: places.filter((pl) => pl.tier === "capital" || pl.tier === "major").map((pl) => pl.id),
      pip: XINHAI_PIP_MEDIA.filter((m) => m.sceneId === sid).map((m) => ({
        mediaId: m.id,
        from: { pct: 0.15 },
        to: { pct: 0.85 },
        position: "bottom-right" as const,
      })),
    };
  });

  const media: MediaItem[] = XINHAI_PIP_MEDIA.map((m) => ({
    id: m.id,
    file: m.file,
    caption: m.caption,
    license: "Public domain (Wikimedia Commons)",
  }));

  const project = MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "xinhai-revolution-imported",
      title: "辛亥革命全景：从武昌起义到清帝退位（1911–1912）",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      geopack: "asset://official/geopack-china-cycles-8k",
      bakedBasemap: {
        url: "asset://official/geopack-china-cycles-8k/basemap.webp",
        boundsMeters: [-3800000.0, -2288806.484679719, 3800000.0, 2511193.515320281],
        lon0: 104.0,
        lat0: 35.0,
        mode: "cycles-basemap",
      },
      projection: { type: "laea", lon0: 104.0, lat0: 35.0 },
      bounds: [73.0, 18.0, 135.0, 54.0],
      elevation: { source: "terrarium", exaggeration: 4.0, reliefHeightKm: 26.0 },
      lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 30, shadowSoftness: 0.45, ambientOcclusion: 0.65 },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: true, minScaleRank: 7 },
      inset: { enabled: true, preset: "south-china-sea", position: "bottom-left", linkedRegionId: "zl" },
    },
    factions: {
      qg: { name: "清朝", fill: "#b9ae99", stroke: "#e6d9b8", legend: true },
      qj: { name: "清军 · 北洋军", fill: "#8a7f68", stroke: "#c4b89c", legend: true },
      gm: { name: "革命方（宣布独立各省）", fill: "#3f9a8c", stroke: "#86d0c2", legend: true },
      pq: { name: "清帝退位以后", fill: "#cfc8ba", stroke: "#e6e0d4", legend: false },
      jpl: { name: "日本统治（台湾）", fill: "#d9508a", stroke: "#f090b8", legend: true },
      ru: { name: "俄国", fill: "#6a9be0", legend: false },
      nb: { name: "邻国", fill: "#6f7d86", legend: false },
    },
    places,
    routes,
    media,
    scenes,
    audio: {
      bgm: {
        file: "asset://official/media-xinhai-audio-pack/bgm-crusade.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.42,
        fadeSec: 1.0,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });

  return { project, territoriesGeoJson };
}

export function writeImportedXinhai(sourceDir: string, outDir: string): ImportResult {
  const res = convertXinhaiProject(sourceDir);
  mkdirSync(join(outDir, "geo"), { recursive: true });
  mkdirSync(join(outDir, "media"), { recursive: true });
  for (const m of XINHAI_PIP_MEDIA) {
    const srcImg = join(sourceDir, "public", m.file);
    if (existsSync(srcImg)) {
      copyFileSync(srcImg, join(outDir, m.file));
    }
  }
  writeFileSync(join(outDir, "project.mappie.json"), JSON.stringify(res.project, null, 2) + "\n", "utf-8");
  writeFileSync(join(outDir, "geo", "territories.geojson"), JSON.stringify(res.territoriesGeoJson) + "\n", "utf-8");
  return res;
}
