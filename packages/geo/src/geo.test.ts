import { describe, expect, it } from "vitest";
import {
  buildSmoothPolyline,
  decodeTerrariumRGB,
  detectLayoutCollisions,
  encodeTerrariumRGB,
  interpolateCameraKeyframes,
  laeaKmToLonLat,
  lonLatToLaeaKm,
  slicePolylineByProgress,
  solveAutoAvoidLabelDirections,
  tilesCoveringBounds,
  type LabelAnchorInput,
} from "./index.js";

describe("@mappie/geo", () => {
  it("round-trips spherical LAEA coordinates accurately across China", () => {
    const samples: Array<[number, number]> = [
      [114.3, 30.55], // Wuchang
      [116.4, 39.9], // Beijing
      [87.6, 43.8], // Urumqi
      [121.47, 31.23], // Shanghai
      [104.07, 30.67], // Chengdu
    ];
    for (const [lon, lat] of samples) {
      const [x, y] = lonLatToLaeaKm(lon, lat, 104, 35);
      const [lon2, lat2] = laeaKmToLonLat(x, y, 104, 35);
      expect(Math.abs(lon2 - lon)).toBeLessThan(1e-6);
      expect(Math.abs(lat2 - lat)).toBeLessThan(1e-6);
    }
  });

  it("decodes and re-encodes Terrarium elevation accurately", () => {
    expect(decodeTerrariumRGB(128, 0, 0)).toBeCloseTo(0, 4);
    expect(decodeTerrariumRGB(162, 144, 0)).toBeCloseTo(8848, 2); // Everest approx
    expect(decodeTerrariumRGB(85, 108, 0)).toBeCloseTo(-10900, 2); // Mariana approx

    for (const h of [-4200.5, 0, 325.25, 4850.75, 8848.86]) {
      const [r, g, b] = encodeTerrariumRGB(h);
      const decoded = decodeTerrariumRGB(r, g, b);
      expect(Math.abs(decoded - h)).toBeLessThan(0.01);
    }
  });

  it("computes tile coverage for China bounds at zoom 5", () => {
    const tiles = tilesCoveringBounds([73, 18, 135, 54], 5);
    expect(tiles.length).toBeGreaterThan(15);
    expect(tiles.length).toBeLessThan(80);
  });

  it("interpolates camera width logarithmically at midpoint", () => {
    const pose = interpolateCameraKeyframes(
      [
        { atSec: 0, center: [100, 30], widthKm: 4000, pitchDeg: 0, bearingDeg: 0, ease: "linear" },
        { atSec: 10, center: [110, 32], widthKm: 1000, pitchDeg: 40, bearingDeg: 0, ease: "linear" },
      ],
      5,
    );
    expect(pose.widthKm).toBeCloseTo(2000, 4); // sqrt(4000 * 1000)
    expect(pose.center[0]).toBeCloseTo(105, 5);
    expect(pose.pitchDeg).toBeCloseTo(20, 5);
  });

  it("builds monotonic smooth splines and detects AABB collisions", () => {
    const poly = buildSmoothPolyline([
      [0, 0],
      [10, 5],
      [20, 0],
    ]);
    for (let i = 1; i < poly.cumDist.length; i++) {
      expect(poly.cumDist[i]!).toBeGreaterThanOrEqual(poly.cumDist[i - 1]!);
    }
    const sliced = slicePolylineByProgress(poly, 0.5);
    expect(sliced.points.length).toBeGreaterThan(2);
    expect(Math.hypot(sliced.tangent[0], sliced.tangent[1])).toBeCloseTo(1, 5);

    const cols = detectLayoutCollisions([
      { id: "a", label: "武昌", kind: "label", x: 100, y: 100, width: 60, height: 24 },
      { id: "b", label: "汉口", kind: "label", x: 130, y: 110, width: 60, height: 24 },
      { id: "c", label: "北京", kind: "label", x: 500, y: 500, width: 60, height: 24 },
    ]);
    expect(cols).toHaveLength(1);
    expect(cols[0]!.a.id).toBe("a");
    expect(cols[0]!.b.id).toBe("b");
  });

  it("resolves 3-city Wuhan cluster collisions with 4-direction auto-avoid solver", () => {
    const anchors: LabelAnchorInput[] = [
      { id: "place:wuchang", label: "武昌", sx: 500, sy: 500, radius: 5, width: 46, height: 24, currentDir: "right" },
      { id: "place:hankou", label: "汉口", sx: 497, sy: 494, radius: 4, width: 40, height: 22, currentDir: "right" },
      { id: "place:hanyang", label: "汉阳", sx: 494, sy: 500, radius: 4, width: 40, height: 22, currentDir: "right" },
    ];
    const resolved = solveAutoAvoidLabelDirections(anchors, [], 6, 2);
    const dirs = new Set(Object.values(resolved));
    expect(dirs.size).toBeGreaterThanOrEqual(2);
    // Verify 0 remaining collisions
    const boxes = anchors.map((a) => {
      const dir = resolved[a.id]!;
      const off = a.radius + 6;
      if (dir === "left") return { id: a.id, label: a.label, kind: "label" as const, x: a.sx - off - a.width, y: a.sy - a.height / 2, width: a.width, height: a.height };
      if (dir === "top") return { id: a.id, label: a.label, kind: "label" as const, x: a.sx - a.width / 2, y: a.sy - off - a.height, width: a.width, height: a.height };
      if (dir === "bottom") return { id: a.id, label: a.label, kind: "label" as const, x: a.sx - a.width / 2, y: a.sy + off, width: a.width, height: a.height };
      return { id: a.id, label: a.label, kind: "label" as const, x: a.sx + off, y: a.sy - a.height / 2, width: a.width, height: a.height };
    });
    expect(detectLayoutCollisions(boxes, 2)).toHaveLength(0);
  });
});
