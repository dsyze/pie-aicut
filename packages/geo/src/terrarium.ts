const MAX_MERCATOR_LAT = 85.05112878;

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

/**
 * Decode Mapzen/AWS Terrarium RGB pixel into elevation in meters.
 * Formula: (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumRGB(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Encode elevation in meters into Terrarium [R, G, B] bytes (0..255).
 * Useful for packing reprojected float elevation into universal RGBA8 textures.
 */
export function encodeTerrariumRGB(meters: number): [number, number, number] {
  const shifted = Math.max(0, Math.min(65535.996, meters + 32768));
  const r = Math.floor(shifted / 256);
  const rem1 = shifted - r * 256;
  const g = Math.floor(rem1);
  const b = Math.max(0, Math.min(255, Math.round((rem1 - g) * 256)));
  return [r, g, b];
}

export function lonLatToTileFloat(lonDeg: number, latDeg: number, zoom: number): [number, number] {
  const n = 2 ** zoom;
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latDeg));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lonDeg + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [x, y];
}

export function tileXYToLonLat(tx: number, ty: number, zoom: number): [number, number] {
  const n = 2 ** zoom;
  const lon = (tx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  return [lon, (latRad * 180) / Math.PI];
}

export function tilesCoveringBounds(
  boundsLonLat: readonly [number, number, number, number],
  zoom: number,
): TileCoord[] {
  const [minLon, minLat, maxLon, maxLat] = boundsLonLat;
  const n = 2 ** zoom;
  const [fx0, fy1] = lonLatToTileFloat(minLon, minLat, zoom);
  const [fx1, fy0] = lonLatToTileFloat(maxLon, maxLat, zoom);

  const xStart = Math.max(0, Math.floor(Math.min(fx0, fx1)));
  const xEnd = Math.min(n - 1, Math.floor(Math.max(fx0, fx1)));
  const yStart = Math.max(0, Math.floor(Math.min(fy0, fy1)));
  const yEnd = Math.min(n - 1, Math.floor(Math.max(fy0, fy1)));

  const tiles: TileCoord[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      tiles.push({ z: zoom, x, y });
    }
  }
  return tiles;
}
