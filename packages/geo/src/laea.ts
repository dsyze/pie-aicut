const EARTH_RADIUS_KM = 6371.0;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

export interface LaeaBoundsKm {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Forward Spherical Lambert Azimuthal Equal-Area (LAEA) projection.
 * Matches `+proj=laea +lat_0=lat0 +lon_0=lon0 +R=6371000 +units=m`.
 * Returns [xKm, yKm] where +x is East, +y is North.
 */
export function lonLatToLaeaKm(
  lonDeg: number,
  latDeg: number,
  lon0Deg: number,
  lat0Deg: number,
): [number, number] {
  const lam = lonDeg * DEG2RAD;
  const phi = latDeg * DEG2RAD;
  const lam0 = lon0Deg * DEG2RAD;
  const phi0 = lat0Deg * DEG2RAD;

  const dLam = lam - lam0;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);
  const cosDLam = Math.cos(dLam);

  const denom = 1 + sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosDLam;
  if (denom <= 1e-12) {
    return [0, 0];
  }
  const k = Math.sqrt(2 / denom);
  const x = EARTH_RADIUS_KM * k * cosPhi * Math.sin(dLam);
  const y = EARTH_RADIUS_KM * k * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosDLam);
  return [x, y];
}

/**
 * Exact inverse Spherical LAEA projection from [xKm, yKm] back to [lonDeg, latDeg].
 */
export function laeaKmToLonLat(
  xKm: number,
  yKm: number,
  lon0Deg: number,
  lat0Deg: number,
): [number, number] {
  const rho = Math.hypot(xKm, yKm);
  if (rho < 1e-12) {
    return [lon0Deg, lat0Deg];
  }
  const phi0 = lat0Deg * DEG2RAD;
  const lam0 = lon0Deg * DEG2RAD;
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);

  const ratio = Math.min(1, rho / (2 * EARTH_RADIUS_KM));
  const c = 2 * Math.asin(ratio);
  const sinC = Math.sin(c);
  const cosC = Math.cos(c);

  const phi = Math.asin(Math.max(-1, Math.min(1, cosC * sinPhi0 + (yKm * sinC * cosPhi0) / rho)));
  const lam = lam0 + Math.atan2(xKm * sinC, rho * cosPhi0 * cosC - yKm * sinPhi0 * sinC);

  let lonDeg = lam * RAD2DEG;
  while (lonDeg > 180) lonDeg -= 360;
  while (lonDeg < -180) lonDeg += 360;
  return [lonDeg, phi * RAD2DEG];
}

export function computeLaeaBoundsFromLonLat(
  boundsLonLat: readonly [number, number, number, number],
  lon0: number,
  lat0: number,
): LaeaBoundsKm {
  const [minLon, minLat, maxLon, maxLat] = boundsLonLat;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lon = minLon + (maxLon - minLon) * t;
    const lat = minLat + (maxLat - minLat) * t;
    const samples: Array<[number, number]> = [
      [lon, minLat],
      [lon, maxLat],
      [minLon, lat],
      [maxLon, lat],
    ];
    for (const [sLon, sLat] of samples) {
      const [x, y] = lonLatToLaeaKm(sLon, sLat, lon0, lat0);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, minY, maxX, maxY };
}
