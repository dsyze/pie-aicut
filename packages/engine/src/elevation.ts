import {
  computeLaeaBoundsFromLonLat,
  decodeTerrariumRGB,
  encodeTerrariumRGB,
  laeaKmToLonLat,
  lonLatToTileFloat,
  tilesCoveringBounds,
  type LaeaBoundsKm,
  type TileCoord,
} from "@mappie/geo";

export interface DecodedTile {
  z: number;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Elevation in meters, row-major top-to-bottom (y=0 north). */
  elev: Float32Array;
}

export interface ElevationGrid {
  boundsKm: LaeaBoundsKm;
  lon0: number;
  lat0: number;
  width: number;
  height: number;
  /** Packed RGBA8 (Terrarium RGB + A = coastal distance/land mask 0..255). */
  rgba: Uint8Array;
  /** Raw meters for CPU-side 2.5D queries & testing. */
  meters: Float32Array;
  sourceStatus: "live-terrarium" | "cached-terrarium" | "offline-fallback";
  tileCount: number;
  zoom: number;
}

export type TileUrlResolver = (z: number, x: number, y: number) => string;

export function defaultTerrariumUrl(z: number, x: number, y: number): string {
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
}

export function tauriTerrariumUrl(z: number, x: number, y: number): string {
  return `http://mappie-tile.localhost/terrarium/${z}/${x}/${y}.png`;
}

const memoryTileCache = new Map<string, Promise<DecodedTile>>();

async function loadImageRGBA(url: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const resp = await fetch(url, { mode: "cors" });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} for tile ${url}`);
  }
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("Failed to acquire 2D context for tile decoding");
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height, data: imgData.data };
}

async function fetchAndDecodeTile(
  coord: TileCoord,
  resolveUrl: TileUrlResolver,
  fallbackUrl?: TileUrlResolver,
): Promise<DecodedTile> {
  const key = `${coord.z}/${coord.x}/${coord.y}`;
  const existing = memoryTileCache.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<DecodedTile> => {
    let raw: { width: number; height: number; data: Uint8ClampedArray };
    try {
      raw = await loadImageRGBA(resolveUrl(coord.z, coord.x, coord.y));
    } catch (err) {
      if (fallbackUrl) {
        raw = await loadImageRGBA(fallbackUrl(coord.z, coord.x, coord.y));
      } else {
        throw err;
      }
    }
    const { width, height, data } = raw;
    const elev = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      elev[i] = decodeTerrariumRGB(data[idx]!, data[idx + 1]!, data[idx + 2]!);
    }
    return { z: coord.z, x: coord.x, y: coord.y, width, height, elev };
  })();

  memoryTileCache.set(key, promise);
  return promise.catch((err) => {
    memoryTileCache.delete(key);
    throw err;
  });
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return results;
}

function sampleTileBilinear(tile: DecodedTile, fx: number, fy: number): number {
  const lx = Math.max(0, Math.min(tile.width - 1.001, (fx - tile.x) * tile.width));
  const ly = Math.max(0, Math.min(tile.height - 1.001, (fy - tile.y) * tile.height));
  const x0 = Math.floor(lx);
  const y0 = Math.floor(ly);
  const x1 = Math.min(tile.width - 1, x0 + 1);
  const y1 = Math.min(tile.height - 1, y0 + 1);
  const tx = lx - x0;
  const ty = ly - y0;

  const h00 = tile.elev[y0 * tile.width + x0]!;
  const h10 = tile.elev[y0 * tile.width + x1]!;
  const h01 = tile.elev[y1 * tile.width + x0]!;
  const h11 = tile.elev[y1 * tile.width + x1]!;
  const h0 = h00 + (h10 - h00) * tx;
  const h1 = h01 + (h11 - h01) * tx;
  return h0 + (h1 - h0) * ty;
}

/**
 * Fallback deterministic pseudo-terrain only used when completely offline with empty cache.
 */
function fallbackElevationMeters(lon: number, lat: number): number {
  const tibet = Math.exp(-(((lon - 88) / 14) ** 2 + ((lat - 33) / 6.5) ** 2)) * 4900;
  const ridge = Math.sin(lon * 0.45) * Math.cos(lat * 0.6) * 320;
  const coastDrop = lon > 121 && lat < 39 ? -800 : 0;
  return Math.max(-3500, tibet + ridge + 350 + coastDrop);
}

export interface BuildElevationOptions {
  boundsLonLat: readonly [number, number, number, number];
  lon0: number;
  lat0: number;
  gridWidth?: number;
  gridHeight?: number;
  zoom?: number;
  isTauri?: boolean;
  onProgress?: (loaded: number, total: number) => void;
}

export async function buildLaeaElevationGrid(opts: BuildElevationOptions): Promise<ElevationGrid> {
  const width = opts.gridWidth ?? 1024;
  const height = opts.gridHeight ?? 640;
  const zoom = opts.zoom ?? 5;
  const boundsKm = computeLaeaBoundsFromLonLat(opts.boundsLonLat, opts.lon0, opts.lat0);
  const tiles = tilesCoveringBounds(opts.boundsLonLat, zoom);

  const primaryResolver: TileUrlResolver = opts.isTauri ? tauriTerrariumUrl : defaultTerrariumUrl;
  const fallbackResolver: TileUrlResolver | undefined = opts.isTauri ? defaultTerrariumUrl : undefined;

  let loadedCount = 0;
  const tileMap = new Map<string, DecodedTile>();
  let sourceStatus: ElevationGrid["sourceStatus"] = "live-terrarium";

  try {
    const decoded = await mapWithConcurrency(tiles, 6, async (coord) => {
      const tile = await fetchAndDecodeTile(coord, primaryResolver, fallbackResolver);
      loadedCount++;
      opts.onProgress?.(loadedCount, tiles.length);
      return tile;
    });
    for (const t of decoded) {
      tileMap.set(`${t.z}/${t.x}/${t.y}`, t);
    }
  } catch {
    sourceStatus = "offline-fallback";
  }

  const meters = new Float32Array(width * height);
  const rgba = new Uint8Array(width * height * 4);
  const spanX = boundsKm.maxX - boundsKm.minX;
  const spanY = boundsKm.maxY - boundsKm.minY;

  for (let row = 0; row < height; row++) {
    // row 0 = bottom (south) in WebGL/WebGPU DataTexture UV.y = 0, row height-1 = top (north)
    const v = row / Math.max(1, height - 1);
    const yKm = boundsKm.minY + v * spanY;
    for (let col = 0; col < width; col++) {
      const u = col / Math.max(1, width - 1);
      const xKm = boundsKm.minX + u * spanX;
      const [lon, lat] = laeaKmToLonLat(xKm, yKm, opts.lon0, opts.lat0);

      let h = 0;
      if (tileMap.size > 0) {
        const [fx, fy] = lonLatToTileFloat(lon, lat, zoom);
        const tx = Math.floor(fx);
        const ty = Math.floor(fy);
        const tile = tileMap.get(`${zoom}/${tx}/${ty}`);
        h = tile ? sampleTileBilinear(tile, fx, fy) : fallbackElevationMeters(lon, lat);
      } else {
        h = fallbackElevationMeters(lon, lat);
      }

      const idx = row * width + col;
      meters[idx] = h;
      const [r, g, b] = encodeTerrariumRGB(h);
      const p = idx * 4;
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      // Smooth land probability stored in Alpha (helps anti-alias coastal transition)
      const land = Math.max(0, Math.min(1, (h + 15) / 30));
      rgba[p + 3] = Math.round(land * 255);
    }
  }

  return {
    boundsKm,
    lon0: opts.lon0,
    lat0: opts.lat0,
    width,
    height,
    rgba,
    meters,
    sourceStatus,
    tileCount: tileMap.size,
    zoom,
  };
}
