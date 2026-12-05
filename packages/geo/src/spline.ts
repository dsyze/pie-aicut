export type Vec2 = [number, number];

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  const x =
    0.5 *
    (2 * p1[0] +
      (-p0[0] + p2[0]) * t +
      (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
      (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
  const y =
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  return [x, y];
}

export interface SampledPolyline {
  points: Vec2[];
  cumDist: number[];
  totalLength: number;
}

/**
 * Smooth a polyline with Catmull-Rom splines and build cumulative arc-length table.
 */
export function buildSmoothPolyline(waypoints: readonly Vec2[], subdivisionsPerSeg = 16): SampledPolyline {
  if (waypoints.length < 2) {
    const pt = waypoints[0] ?? [0, 0];
    return { points: [[pt[0], pt[1]]], cumDist: [0], totalLength: 0 };
  }

  const pts: Vec2[] = [];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const p0 = waypoints[Math.max(0, i - 1)]!;
    const p1 = waypoints[i]!;
    const p2 = waypoints[i + 1]!;
    const p3 = waypoints[Math.min(waypoints.length - 1, i + 2)]!;
    const steps = i === waypoints.length - 2 ? subdivisionsPerSeg : subdivisionsPerSeg;
    for (let s = 0; s < steps; s++) {
      pts.push(catmullRom(p0, p1, p2, p3, s / subdivisionsPerSeg));
    }
  }
  const last = waypoints[waypoints.length - 1]!;
  pts.push([last[0], last[1]]);

  const cumDist: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i]![0] - pts[i - 1]![0];
    const dy = pts[i]![1] - pts[i - 1]![1];
    total += Math.hypot(dx, dy);
    cumDist.push(total);
  }
  return { points: pts, cumDist, totalLength: total };
}

export interface SlicedPolyline {
  points: Vec2[];
  tip: Vec2;
  tangent: Vec2;
}

/**
 * Slice a sampled polyline to progress in [0, 1], returning exact interpolated tip and unit tangent.
 */
export function slicePolylineByProgress(poly: SampledPolyline, progress: number): SlicedPolyline {
  const p = Math.max(0, Math.min(1, progress));
  if (poly.points.length < 2 || poly.totalLength <= 1e-9) {
    const pt = poly.points[0] ?? [0, 0];
    return { points: [pt], tip: pt, tangent: [1, 0] };
  }
  const target = p * poly.totalLength;
  const out: Vec2[] = [poly.points[0]!];
  for (let i = 1; i < poly.points.length; i++) {
    const d0 = poly.cumDist[i - 1]!;
    const d1 = poly.cumDist[i]!;
    const a = poly.points[i - 1]!;
    const b = poly.points[i]!;
    if (d1 >= target) {
      const seg = Math.max(1e-9, d1 - d0);
      const t = Math.max(0, Math.min(1, (target - d0) / seg));
      const tip: Vec2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      out.push(tip);
      const len = Math.max(1e-9, Math.hypot(b[0] - a[0], b[1] - a[1]));
      return { points: out, tip, tangent: [(b[0] - a[0]) / len, (b[1] - a[1]) / len] };
    }
    out.push(b);
  }
  const last = poly.points[poly.points.length - 1]!;
  const prev = poly.points[poly.points.length - 2]!;
  const len = Math.max(1e-9, Math.hypot(last[0] - prev[0], last[1] - prev[1]));
  return { points: out, tip: last, tangent: [(last[0] - prev[0]) / len, (last[1] - prev[1]) / len] };
}
