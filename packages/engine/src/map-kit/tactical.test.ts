import { buildSmoothPolyline, lonLatToLaeaKm } from "@mappie/geo";
import {
  computeProjectTimeline,
  DEFAULT_THEME_TOKENS,
  MappieProjectSchema,
  SceneMapKitSchema,
  type MappieProject,
  type Route,
  type TimeAnchor,
} from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { fitWithinEdge } from "../basemap-texture.js";
import { renderOverlay2D, type OverlayRenderState } from "../overlay-canvas.js";
import { buildSharedBorders, territoryFillOpacity, territoryHatchColor } from "../territory-layer.js";
import { computeEquipmentPoses } from "./tactical-equipment.js";
import { wrapBalanced } from "./map-overlays.js";
import { anchorList, resolveMapAnchorKm, routeEase, type TacticalDrawContext } from "./tactical-geo.js";
import { evaluateMapTactics } from "./tactical-state.js";

/** Canvas stand-in recording text and arcs; everything else is a no-op. */
function recorder() {
  const texts: string[] = [];
  const dashes: number[][] = [];
  let polygons = 0;
  const target: Record<string, unknown> = {
    globalAlpha: 1,
    font: "10px serif",
    measureText: (t: string) => ({ width: t.length * 20 }),
    fillText: (t: string) => texts.push(t),
    setLineDash: (d: number[]) => dashes.push(d),
    closePath: () => polygons++,
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  };
  const ctx = new Proxy(target, {
    get: (t, k) => (k in t ? t[k as string] : () => undefined),
    set: (t, k, v) => {
      t[k as string] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts, dashes, polygonCount: () => polygons };
}

function makeProject(mapKits: unknown[], extra: Record<string, unknown> = {}): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "t", title: "T", fps: 30, aspect: "16:9", resolution: [1920, 1080] },
    map: { enabled: true },
    factions: {
      red: { name: "红方", fill: "#c0392b" },
      blue: { name: "蓝方", fill: "#2f6fa8" },
      grey: { name: "中立", fill: "#888888" },
    },
    places: [{ id: "xm", name: "厦门", lon: 118.1, lat: 24.5, tier: "major", labelOffset: "left" }],
    routes: [
      {
        id: "r1",
        faction: "blue",
        kind: "attack",
        waypoints: [
          [118, 24],
          [120, 24],
        ],
      },
    ],
    ...extra,
    scenes: mapKits.map((mapKit, i) => ({
      id: `s${i + 1}`,
      title: `S${i + 1}`,
      leadSec: 0,
      tailSec: 0,
      voice: { durationSec: 10, narration: "n", captions: [] },
      ...(mapKit ? { mapKit } : {}),
    })),
  });
}

const pct = (timed: { durationSec: number }, a: TimeAnchor): number =>
  "pct" in a ? a.pct * timed.durationSec : "sec" in a ? a.sec : 0;

function tacticsAt(project: MappieProject, t: number) {
  const timeline = computeProjectTimeline(project);
  let idx = timeline.scenes.findIndex((s) => t < s.endSec);
  if (idx < 0) idx = timeline.scenes.length - 1;
  return evaluateMapTactics(timeline, t, idx, pct);
}

const { lon0: LON0, lat0: LAT0 } = makeProject([null]).map.projection;
const [CX, CY] = lonLatToLaeaKm(119, 24, LON0, LAT0);
/** 2 px per km, centred on 119E 24N. */
const toScreen = (x: number, y: number): [number, number, boolean] => [960 + (x - CX) * 2, 540 - (y - CY) * 2, true];

function drawCtx(project: MappieProject): TacticalDrawContext {
  return {
    project,
    width: 1920,
    height: 1080,
    scale: 1,
    widthKm: 960,
    toScreen,
    sampleRoute: (r: Route) =>
      buildSmoothPolyline(
        r.waypoints.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, LON0, LAT0)),
        16,
      ),
    labelDirOf: () => null,
  };
}

function render(project: MappieProject, t: number, extra: Partial<OverlayRenderState> = {}) {
  const timeline = computeProjectTimeline(project);
  const timed = timeline.scenes.find((s) => t < s.endSec)!;
  const rec = recorder();
  const res = renderOverlay2D(
    rec.ctx,
    1920,
    1080,
    {
      project,
      scene: timed.scene,
      localSec: t - timed.startSec,
      widthKm: 960,
      activeRoutes: [],
      tactics: tacticsAt(project, t),
      activeCaption: null,
      showCollisions: false,
      showSafeZone: false,
      theme: DEFAULT_THEME_TOKENS,
      ...extra,
    },
    toScreen,
    () => 0,
  );
  return { ...rec, res };
}

describe("map-kit tactical schema", () => {
  it("accepts fractions and TimeAnchors, and rejects ambiguous areas / equipment", () => {
    const kit = SceneMapKitSchema.parse({
      marks: [
        { kind: "flash", at: ["xm", [118.3, 24.4]], from: { keyword: "开火" } },
        { kind: "unit", at: "xm", faction: "red", text: "第28军", unitSize: "division", from: 0.2 },
      ],
      areas: [{ circle: { at: "xm", km: 20 }, faction: "red" }],
      equipment: [{ icon: "destroyer", on: "r1", count: 3, formation: "column" }],
    });
    expect(kit.marks).toHaveLength(2);
    expect(kit.areas![0]!.fillOpacity).toBe(0.2);
    expect(kit.equipment![0]!.size).toBe(34);

    expect(SceneMapKitSchema.safeParse({ areas: [{ faction: "red" }] }).success).toBe(false);
    expect(SceneMapKitSchema.safeParse({ equipment: [{ icon: "destroyer", at: "xm", on: "r1" }] }).success).toBe(false);
    expect(SceneMapKitSchema.safeParse({ equipment: [{ icon: "spaceship", at: "xm" }] }).success).toBe(false);
  });

  it("treats a two-number tuple as one coordinate, not two anchors", () => {
    expect(anchorList([118, 24])).toEqual([[118, 24]]);
    expect(anchorList(["a", "b"])).toEqual(["a", "b"]);
    expect(
      anchorList([
        [118, 24],
        [119, 25],
      ]),
    ).toHaveLength(2);
  });
});

describe("map-kit tactical timing", () => {
  it("fades marks after their scene and keeps `until` marks through the target scene", () => {
    const project = makeProject([
      {
        marks: [
          { id: "short", kind: "flash", at: "xm", from: 0.1 },
          { id: "long", kind: "unit", at: "xm", from: 0.1, until: "s2" },
        ],
      },
      {},
      {},
    ]);
    const ids = (t: number) => tacticsAt(project, t).marks.map((m) => m.id);
    expect(ids(0.5)).toEqual([]);
    expect(ids(5)).toEqual(["short", "long"]);
    expect(ids(10.5)).toEqual(["short", "long"]);
    expect(ids(15)).toEqual(["long"]);
    expect(ids(20.5)).toEqual(["long"]);
    expect(ids(22)).toEqual([]);
  });

  it("warns about an `until` scene that does not exist", () => {
    const project = makeProject([{ marks: [{ id: "m", kind: "flash", at: "xm", until: "nope" }] }]);
    expect(tacticsAt(project, 5).warnings.map((w) => w.code)).toEqual(["MAP_KIT_UNTIL_INVALID"]);
  });

  it("locks equipment to the route event window when no own window is given", () => {
    const project = makeProject([{ equipment: [{ icon: "destroyer", on: "r1" }] }]);
    project.scenes[0]!.routeEvents = [{ routeId: "r1", from: { sec: 2 }, to: { sec: 6 } }];
    const item = tacticsAt(project, 4).equipment[0]!;
    expect(item).toMatchObject({ fromSec: 2, travelToSec: 6, ridesRouteEvent: true });
    const pose = computeEquipmentPoses(item, drawCtx(project))![0]!;
    const [midX] = toScreen(...lonLatToLaeaKm(119, 24, LON0, LAT0));
    expect(Math.abs(pose.x - midX)).toBeLessThan(3);
    expect(Math.abs(pose.h)).toBeLessThan(0.2);
  });
});

describe("map-kit tactical geometry", () => {
  it("resolves place, route-fraction and coordinate anchors", () => {
    const project = makeProject([null]);
    const { sampleRoute } = drawCtx(project);
    const at = (a: Parameters<typeof resolveMapAnchorKm>[0]) => resolveMapAnchorKm(a, project, sampleRoute)?.km;
    expect(at("xm")).toEqual(lonLatToLaeaKm(118.1, 24.5, LON0, LAT0));
    expect(at([118, 24])).toEqual(lonLatToLaeaKm(118, 24, LON0, LAT0));
    const start = at([118, 24])!;
    const end = at("r:r1")!;
    const half = at("r:r1@0.5")!;
    expect(end[0]).toBeCloseTo(lonLatToLaeaKm(120, 24, LON0, LAT0)[0], 3);
    expect(half[0]).toBeCloseTo((start[0] + end[0]) / 2, 3);
    expect(at("missing")).toBeUndefined();
    expect(at("r:missing")).toBeUndefined();
  });

  it("stops moving at its fate and trails a column behind the leader", () => {
    const project = makeProject([
      {
        equipment: [
          { icon: "destroyer", on: "r1", from: 0, to: 1, count: 3, formation: "column", fate: { at: 0.5, kind: "sink" } },
        ],
      },
    ]);
    const d = drawCtx(project);
    const at5 = computeEquipmentPoses(tacticsAt(project, 5).equipment[0]!, d)!;
    const at8 = computeEquipmentPoses(tacticsAt(project, 8).equipment[0]!, d)!;
    expect(at8).toEqual(at5);
    expect(at5[0]!.x).toBeGreaterThan(at5[1]!.x);
    expect(at5[1]!.x - at5[2]!.x).toBeCloseTo(34 * 1.15, 0);
  });

  it("pairs shared edges between neighbours and leaves coasts unpaired", () => {
    const groups = buildSharedBorders([
      { regionId: "a", rings: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
      { regionId: "b", rings: [[[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]]] },
    ]);
    const count = (a: string, b: string | null) =>
      (groups.find((g) => g.a === a && g.b === b)?.segments.length ?? 0) / 4;
    expect(count("a", "b")).toBe(1);
    expect(count("a", null)).toBe(3);
    expect(count("b", null)).toBe(3);
  });

  it("honours faction.fillOpacity / hatched and keeps legacy defaults otherwise", () => {
    const f = { name: "x", fill: "#000000", legend: true };
    expect(territoryFillOpacity("qg", f, false)).toBe(0.24);
    expect(territoryFillOpacity("pq", f, true)).toBe(0.2);
    expect(territoryFillOpacity("any", f, true)).toBe(0.42);
    expect(territoryFillOpacity("qg", { ...f, fillOpacity: 0 }, false)).toBe(0);
    expect(territoryHatchColor(f)).toBeNull();
    expect(territoryHatchColor({ ...f, hatched: true })).toBe("#3a0e06");
  });

  it("fits oversized basemaps into the texture limit", () => {
    expect(fitWithinEdge(20480, 10240, 16384)).toEqual([16384, 8192]);
    expect(fitWithinEdge(8192, 4096, 8192)).toEqual([8192, 4096]);
  });
});

describe("map-kit tactical rendering", () => {
  it("puts the unit box opposite the place label and reports its layout box", () => {
    const project = makeProject([
      { marks: [{ id: "u28", kind: "unit", at: "xm", faction: "red", text: "第28军", from: 0 }] },
    ]);
    const { res, texts } = render(project, 5);
    expect(texts).toContain("第28军");
    const mark = res.elements.find((e) => e.id === "u28")!;
    const [dotX] = res.placeScreenPos["xm"]!;
    expect(mark.kind).toBe("map-mark");
    // The label is on the left, so the box goes right.
    expect(mark.x).toBeGreaterThan(dotX);
  });

  it("lists only on-screen factions in map-kit scenes and all of them elsewhere", () => {
    const withKit = makeProject([{ marks: [{ kind: "unit", at: "xm", faction: "red", from: 0 }] }]);
    const kitTexts = render(withKit, 5, { territoryFactionsInView: new Set(["blue"]) }).texts;
    expect(kitTexts).toContain("红方");
    expect(kitTexts).toContain("蓝方");
    expect(kitTexts).not.toContain("中立");

    const plain = render(makeProject([null]), 5).texts;
    expect(plain).toEqual(expect.arrayContaining(["红方", "蓝方", "中立"]));
  });

  it("surfaces unresolved anchors as warnings instead of failing", () => {
    const project = makeProject([
      { marks: [{ id: "bad", kind: "flash", at: "ghost", from: 0 }], equipment: [{ id: "e", icon: "truck", on: "none" }] },
    ]);
    const codes = render(project, 5).res.mapWarnings.map((w) => w.code);
    expect(codes).toEqual(["MAP_KIT_ANCHOR_NOT_FOUND", "MAP_KIT_ROUTE_NOT_FOUND"]);
  });

  it("draws front lines and blockades without an arrowhead", () => {
    const polygons = (kind: Route["kind"]) => {
      const project = makeProject([null]);
      const route = { ...project.routes[0]!, kind };
      project.routes = [route];
      return render(project, 5, { activeRoutes: [{ route, progress: 1 }] }).polygonCount();
    };
    const base = polygons("railway");
    expect(polygons("attack")).toBe(base + 1);
    expect(polygons("frontline")).toBe(base);
    expect(polygons("blockade")).toBe(base);
  });

  it("shows the map title only inside its window and reports its box", () => {
    const project = makeProject([{ title: { text: "金门炮战", sub: "1958", from: { sec: 2 }, to: { sec: 6 } } }]);
    const mid = render(project, 4);
    expect(mid.texts).toEqual(expect.arrayContaining(["金门炮战", "1958"]));
    expect(mid.res.elements.some((e) => e.kind === "map-mark" && e.label === "金门炮战")).toBe(true);
    expect(render(project, 1).texts).not.toContain("金门炮战");
    expect(render(project, 7).texts).not.toContain("金门炮战");
  });

  it("wraps long notes evenly without splitting numbers or orphaning punctuation", () => {
    const width = (t: string) => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 2 : 1), 0);
    expect(wrapBalanced(width, "短句", 30)).toEqual(["短句"]);
    const text = "1958.8.23 17:30 · 厦门、围头、莲河 459 门火炮万弹齐发金门";
    const lines = wrapBalanced(width, text, 40);
    expect(lines).toHaveLength(2);
    expect(Math.abs(width(lines[0]!) - width(lines[1]!))).toBeLessThan(10);
    expect(lines.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    for (const l of lines) expect(l).not.toMatch(/^[，、。」]/);
    expect(lines.some((l) => l.includes("459"))).toBe(true);
  });

  it("paces route growth monotonically and keeps linear as the default", () => {
    expect(routeEase(undefined, 0.3)).toBe(0.3);
    const ys = [0, 0.1, 0.25, 0.5, 0.75, 1].map((t) => routeEase("smooth", t));
    expect(ys[0]).toBe(0);
    expect(ys[5]).toBe(1);
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThan(ys[i - 1]!);
    expect(ys[3]!).toBeGreaterThan(0.7);
  });
});
