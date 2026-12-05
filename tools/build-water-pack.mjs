#!/usr/bin/env node
/**
 * Build compact Public-Domain Natural Earth coastline, lake & river pack for East Asia.
 * Clips land polygons cleanly to [42, 4, 166, 66] so Eurasia never wraps around LAEA edges.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const defaultNeDir = "E:/mappie-toolkit/shared/geodata/raw/naturalearth";
const neDir = process.env.MAPPIE_NE_DIR || (existsSync(defaultNeDir) ? defaultNeDir : "F:/Video/shared/geodata/raw/naturalearth");
const outPath = resolve(repoRoot, "apps/desktop/public/geodata/asia-water.json");

const CLIP_W = 42;
const CLIP_S = 4;
const CLIP_E = 166;
const CLIP_N = 66;

function round3(v) {
  return Math.round(v * 1e3) / 1e3;
}

function roundPt(pt) {
  return [round3(pt[0]), round3(pt[1])];
}

function clipEdge(pts, insideFn, intersectFn) {
  if (pts.length === 0) return [];
  const out = [];
  let prev = pts[pts.length - 1];
  let prevIn = insideFn(prev);
  for (const cur of pts) {
    const curIn = insideFn(cur);
    if (curIn) {
      if (!prevIn) out.push(intersectFn(prev, cur));
      out.push(cur);
    } else if (prevIn) {
      out.push(intersectFn(prev, cur));
    }
    prev = cur;
    prevIn = curIn;
  }
  return out;
}

function clipRingToBox(ring, w = CLIP_W, s = CLIP_S, e = CLIP_E, n = CLIP_N) {
  if (!ring || ring.length < 3) return [];
  let pts = ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    pts = ring.slice(0, -1);
  }
  if (pts.length < 3) return [];

  pts = clipEdge(
    pts,
    (p) => p[0] >= w,
    (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0] || 1e-12)],
  );
  pts = clipEdge(
    pts,
    (p) => p[0] <= e,
    (a, b) => [e, a[1] + ((b[1] - a[1]) * (e - a[0])) / (b[0] - a[0] || 1e-12)],
  );
  pts = clipEdge(
    pts,
    (p) => p[1] >= s,
    (a, b) => [a[0] + ((b[0] - a[0]) * (s - a[1])) / (b[1] - a[1] || 1e-12), s],
  );
  pts = clipEdge(
    pts,
    (p) => p[1] <= n,
    (a, b) => [a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1] || 1e-12), n],
  );
  if (pts.length < 3) return [];
  return pts;
}

function simplifyClosedRing(pts, minStepDeg) {
  if (pts.length < 3) return [];
  const out = [roundPt(pts[0])];
  let last = pts[0];
  for (let i = 1; i < pts.length; i++) {
    const pt = pts[i];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= minStepDeg) {
      out.push(roundPt(pt));
      last = pt;
    }
  }
  if (out.length < 3) {
    return pts.map(roundPt).concat([roundPt(pts[0])]);
  }
  out.push([out[0][0], out[0][1]]);
  return out.length >= 4 ? out : [];
}

function simplifyLine(pts, minStepDeg) {
  if (pts.length < 2) return [];
  const out = [roundPt(pts[0])];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const pt = pts[i];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= minStepDeg) {
      out.push(roundPt(pt));
      last = pt;
    }
  }
  const end = roundPt(pts[pts.length - 1]);
  if (end[0] !== out[out.length - 1][0] || end[1] !== out[out.length - 1][1]) {
    out.push(end);
  }
  return out.length >= 2 ? out : [];
}

function lineIntersectsBox(pts) {
  for (const [x, y] of pts) {
    if (x >= CLIP_W && x <= CLIP_E && y >= CLIP_S && y <= CLIP_N) return true;
  }
  return false;
}

function extractPolygons(geojsonPath, minStepDeg) {
  const fc = JSON.parse(readFileSync(geojsonPath, "utf-8"));
  const result = [];
  for (const feat of fc.features) {
    if (!feat.geometry) continue;
    const polys =
      feat.geometry.type === "Polygon"
        ? [feat.geometry.coordinates]
        : feat.geometry.type === "MultiPolygon"
          ? feat.geometry.coordinates
          : [];
    for (const poly of polys) {
      if (!poly || poly.length === 0) continue;
      const outerClipped = clipRingToBox(poly[0]);
      if (outerClipped.length < 3) continue;
      const outer = simplifyClosedRing(outerClipped, minStepDeg);
      if (outer.length < 4) continue;
      const rings = [outer];
      for (let h = 1; h < poly.length; h++) {
        const holeClipped = clipRingToBox(poly[h]);
        if (holeClipped.length < 3) continue;
        const hole = simplifyClosedRing(holeClipped, minStepDeg);
        if (hole.length >= 4) rings.push(hole);
      }
      result.push(rings);
    }
  }
  return result;
}

function extractRivers(geojsonPath, maxScalerank, minStepDeg) {
  const fc = JSON.parse(readFileSync(geojsonPath, "utf-8"));
  const rivers = [];
  for (const feat of fc.features) {
    if (!feat.geometry) continue;
    const sr = Number(feat.properties?.scalerank ?? 99);
    if (sr > maxScalerank) continue;
    const lines =
      feat.geometry.type === "LineString"
        ? [feat.geometry.coordinates]
        : feat.geometry.type === "MultiLineString"
          ? feat.geometry.coordinates
          : [];
    for (const line of lines) {
      if (!line || line.length < 2 || !lineIntersectsBox(line)) continue;
      const simplified = simplifyLine(line, minStepDeg);
      if (simplified.length >= 2) {
        rivers.push({ sr, coords: simplified });
      }
    }
  }
  return rivers;
}

const land = extractPolygons(resolve(neDir, "ne_10m_land.geojson"), 0.032);
const lakes = extractPolygons(resolve(neDir, "ne_10m_lakes.geojson"), 0.016);
const rivers = extractRivers(resolve(neDir, "ne_10m_rivers_lake_centerlines.geojson"), 6, 0.032);

const pack = {
  bounds: [CLIP_W, CLIP_S, CLIP_E, CLIP_N],
  land,
  lakes,
  rivers,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(pack), "utf-8");
const bytes = statSync(outPath).size;
console.log(
  `Built ${outPath}\n  land polygons: ${land.length}, lakes: ${lakes.length}, rivers: ${rivers.length}\n  size: ${bytes} bytes (${(bytes / 1024).toFixed(1)} KB)`,
);
