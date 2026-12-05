import { MappieProjectSchema, type MappieProject } from "./index.js";

/**
 * Built-in 16-second 2-scene starter project covering East Asia / China.
 * Uses real LAEA projection + Terrarium DEM + animated march routes so
 * MapPie Studio launches immediately with a live documentary map.
 */
export function createChinaStarterProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "china-relief-starter",
      title: "历史地图演示：长江与中原山河推镜（实时 WebGPU DEM）",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      projection: {
        type: "laea",
        lon0: 104.0,
        lat0: 35.0,
      },
      bounds: [73.0, 18.0, 135.0, 54.0],
      elevation: {
        source: "terrarium",
        exaggeration: 4.0,
        reliefHeightKm: 28.0,
      },
      lighting: {
        sunAzimuthDeg: 315,
        sunAltitudeDeg: 30,
        shadowSoftness: 0.45,
        ambientOcclusion: 0.65,
      },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: true, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {
      qg: { name: "清朝 / 旧秩序", fill: "#8a7f68", stroke: "#c4b89c", legend: true },
      gm: { name: "革命方 / 推进路线", fill: "#3f9a8c", stroke: "#86d0c2", legend: true },
      qj: { name: "北洋南下路线", fill: "#b85c4f", stroke: "#e49d92", legend: true },
    },
    places: [
      { id: "beijing", name: "北京", lon: 116.4, lat: 39.9, tier: "capital" },
      { id: "xian", name: "西安", lon: 108.94, lat: 34.26, tier: "major" },
      { id: "chengdu", name: "成都", lon: 104.07, lat: 30.67, tier: "major" },
      { id: "wuchang", name: "武昌", lon: 114.31, lat: 30.55, tier: "capital" },
      { id: "nanjing", name: "南京", lon: 118.8, lat: 32.05, tier: "major" },
      { id: "shanghai", name: "上海", lon: 121.47, lat: 31.23, tier: "major" },
      { id: "changsha", name: "长沙", lon: 112.94, lat: 28.23, tier: "city" },
      { id: "guangzhou", name: "广州", lon: 113.26, lat: 23.13, tier: "major" },
    ],
    routes: [
      {
        id: "r_yangtze_east",
        kind: "attack",
        faction: "gm",
        waypoints: [
          [114.31, 30.55],
          [115.9, 29.7],
          [117.2, 31.2],
          [118.8, 32.05],
        ],
        widthPx: 5.5,
      },
      {
        id: "r_north_south",
        kind: "attack",
        faction: "qj",
        waypoints: [
          [116.4, 39.9],
          [114.5, 36.6],
          [113.65, 34.75],
          [114.28, 30.6],
        ],
        widthPx: 5.0,
      },
      {
        id: "r_canton_hunan",
        kind: "dashed",
        faction: "gm",
        waypoints: [
          [113.26, 23.13],
          [113.1, 25.8],
          [112.94, 28.23],
          [114.31, 30.55],
        ],
        widthPx: 4.5,
      },
    ],
    media: [],
    scenes: [
      {
        id: "S01",
        title: "全境山河与三大地理走廊",
        yearLabel: "1911",
        dateLabel: "1911年10月",
        leadSec: 0.4,
        tailSec: 0.6,
        voice: {
          durationSec: 7.0,
          narration: "山脉与河流塑造了中国南北战略走廊，从高原到长江中下游平原，地形高低一目了然。",
          captions: [
            { text: "山脉与河流塑造了南北战略走廊", start: 0.0, end: 3.4 },
            { text: "从第一阶梯高原到长江中下游平原", start: 3.4, end: 7.0 },
          ],
        },
        camera: [
          { at: { pct: 0.0 }, center: [104.5, 35.0], widthKm: 4300, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1.0 }, center: [112.5, 32.2], widthKm: 2300, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        territoryChanges: [],
        routeEvents: [
          { routeId: "r_north_south", from: { pct: 0.2 }, to: { pct: 0.85 } },
          { routeId: "r_canton_hunan", from: { pct: 0.35 }, to: { pct: 0.95 } },
        ],
        visiblePlaces: ["beijing", "xian", "chengdu", "wuchang", "nanjing", "shanghai", "changsha", "guangzhou"],
        pip: [],
      },
      {
        id: "S02",
        title: "顺江东下：武昌到南京",
        yearLabel: "1911–1912",
        dateLabel: "1911年11月–12月",
        leadSec: 0.4,
        tailSec: 0.6,
        voice: {
          durationSec: 7.0,
          narration: "镜头推近长江中下游，水网与江岸地形串联起武昌、南京与上海三个关键节点。",
          captions: [
            { text: "镜头推近长江中下游水网走廊", start: 0.0, end: 3.5 },
            { text: "串联起武昌、南京与上海关键节点", start: 3.5, end: 7.0 },
          ],
        },
        camera: [
          { at: { pct: 0.0 }, center: [112.5, 32.2], widthKm: 2300, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1.0 }, center: [116.8, 31.1], widthKm: 1150, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        territoryChanges: [],
        routeEvents: [{ routeId: "r_yangtze_east", from: { keyword: "武昌" }, to: { pct: 0.92 } }],
        visiblePlaces: ["wuchang", "nanjing", "shanghai", "changsha", "xian"],
        pip: [],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}
