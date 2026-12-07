import {
  computeLaeaBoundsFromLonLat,
  decodeTerrariumRGB,
  tilesCoveringBounds,
  type LaeaBoundsKm,
  type TileCoord,
} from "@mappie/geo";

export interface WaterGeoPack {
  bounds: [number, number, number, number];
  land: number[][][][];
  lakes: number[][][][];
  rivers: Array<{ sr: number; coords: number[][] }>;
}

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
  /** Packed RGBA8 (Terrarium RGB + A = Crisp Vector Water/Land mask 0=water..255=land). */
  rgba: Uint8Array;
  /** Raw meters for CPU-side 2.5D queries & testing. */
  meters: Float32Array;
  sourceStatus: "live-terrarium" | "cached-terrarium" | "offline-fallback" | "baked-cycles";
  tileCount: number;
  zoom: number;
}

export type TileUrlResolver = (z: number, x: number, y: number) => string;

export function defaultTerrariumUrl(z: number, x: number, y: number): string {
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
}

export function localProxyTerrariumUrl(z: number, x: number, y: number): string {
  return `/tile-cache/terrarium/${z}/${x}/${y}.png`;
}

function isWindowsWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Windows/i.test(navigator.userAgent || "");
}

export function tauriTerrariumUrl(z: number, x: number, y: number): string {
  // Tauri v2 custom URI scheme mapping:
  // - Windows (WebView2): http://<scheme>.localhost/<path>
  // - macOS (WKWebView) & Linux (WebKitGTK): <scheme>://localhost/<path>
  if (isWindowsWebView()) {
    return `http://mappie-tile.localhost/terrarium/${z}/${x}/${y}.png`;
  }
  return `mappie-tile://localhost/terrarium/${z}/${x}/${y}.png`;
}

const memoryTileCache = new Map<string, Promise<DecodedTile>>();

async function loadImageRGBA(
  url: string,
  timeoutMs = 8000,
): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let resp: Response;
  try {
    resp = await fetch(url, { mode: "cors", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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
    let raw: { width: number; height: number; data: Uint8ClampedArray } | null = null;
    let lastErr: unknown = null;
    try {
      raw = await loadImageRGBA(resolveUrl(coord.z, coord.x, coord.y), 8000);
    } catch (err) {
      lastErr = err;
      if (fallbackUrl) {
        try {
          raw = await loadImageRGBA(fallbackUrl(coord.z, coord.x, coord.y), 6000);
        } catch (fbErr) {
          lastErr = fbErr;
        }
      }
    }
    if (!raw) throw lastErr ?? new Error(`Failed tile ${key}`);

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
  const w = tile.width;
  const h = tile.height;
  const lx = Math.max(0, Math.min(w - 1.001, (fx - tile.x) * w));
  const ly = Math.max(0, Math.min(h - 1.001, (fy - tile.y) * h));
  const x0 = lx | 0;
  const y0 = ly | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : w - 1;
  const y1 = y0 + 1 < h ? y0 + 1 : h - 1;
  const tx = lx - x0;
  const ty = ly - y0;

  const elev = tile.elev;
  const r0 = y0 * w;
  const r1 = y1 * w;
  const h00 = elev[r0 + x0]!;
  const h10 = elev[r0 + x1]!;
  const h01 = elev[r1 + x0]!;
  const h11 = elev[r1 + x1]!;
  const h0 = h00 + (h10 - h00) * tx;
  const h1 = h01 + (h11 - h01) * tx;
  return h0 + (h1 - h0) * ty;
}

function fallbackElevationMeters(lon: number, lat: number): number {
  const tibet = Math.exp(-(((lon - 88) / 14) ** 2 + ((lat - 33) / 6.5) ** 2)) * 4900;
  const ridge = Math.sin(lon * 0.45) * Math.cos(lat * 0.6) * 320;
  const coastDrop = lon > 121 && lat < 39 ? -800 : 0;
  return Math.max(-3500, tibet + ridge + 350 + coastDrop);
}

/**
 * Rasterize vector land & lakes pack directly into an orientation-matched (row 0 = south) grayscale mask.
 * Matches compose_basemap.py (ocean & lakes only; rivers omitted so high-altitude valleys never scar).
 */
function rasterizeWaterMask(
  waterGeo: WaterGeoPack,
  boundsKm: LaeaBoundsKm,
  lon0Deg: number,
  lat0Deg: number,
  width: number,
  height: number,
): Uint8ClampedArray | null {
  let canvas: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(width, height);
  } else if (typeof document !== "undefined") {
    const el = document.createElement("canvas");
    el.width = width;
    el.height = height;
    canvas = el;
  } else {
    return null;
  }

  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;

  const spanX = Math.max(1e-6, boundsKm.maxX - boundsKm.minX);
  const spanY = Math.max(1e-6, boundsKm.maxY - boundsKm.minY);
  const scaleX = (width - 1) / spanX;
  const scaleY = (height - 1) / spanY;

  const R = 6371.0;
  const D2R = Math.PI / 180;
  const phi0 = lat0Deg * D2R;
  const lam0 = lon0Deg * D2R;
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);

  const projectLonLatToCanvasX = (lonDeg: number, latDeg: number): [number, number] => {
    const phi = latDeg * D2R;
    const dLam = lonDeg * D2R - lam0;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);
    const cosDLam = Math.cos(dLam);
    const denom = 1 + sinPhi0 * sinPhi + cosPhi0 * cosPhi * cosDLam;
    const k = denom > 1e-12 ? Math.sqrt(2 / denom) : 0;
    const xKm = R * k * cosPhi * Math.sin(dLam);
    const yKm = R * k * (cosPhi0 * sinPhi - sinPhi0 * cosPhi * cosDLam);
    return [(xKm - boundsKm.minX) * scaleX, (yKm - boundsKm.minY) * scaleY];
  };

  // Water = black (0), Land = white (255)
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, width, height);

  const drawPolygonList = (polys: number[][][][], fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (const rings of polys) {
      for (const ring of rings) {
        if (ring.length < 3) continue;
        const [sx, sy] = projectLonLatToCanvasX(ring[0]![0]!, ring[0]![1]!);
        ctx.moveTo(sx, sy);
        for (let i = 1; i < ring.length; i++) {
          const [px, py] = projectLonLatToCanvasX(ring[i]![0]!, ring[i]![1]!);
          ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
    }
    ctx.fill("evenodd");
  };

  drawPolygonList(waterGeo.land, "#ffffff");
  drawPolygonList(waterGeo.lakes, "#000000");

  return ctx.getImageData(0, 0, width, height).data;
}

export interface BuildElevationOptions {
  boundsLonLat: readonly [number, number, number, number];
  lon0: number;
  lat0: number;
  gridWidth?: number;
  gridHeight?: number;
  zoom?: number;
  isTauri?: boolean;
  waterGeo?: WaterGeoPack | null;
  drawRivers?: boolean;
  onProgress?: (loaded: number, total: number) => void;
}

export async function buildLaeaElevationGrid(opts: BuildElevationOptions): Promise<ElevationGrid> {
  const width = opts.gridWidth ?? 4096;
  const height = opts.gridHeight ?? 2560;
  const zoom = opts.zoom ?? 7;
  const boundsKm = computeLaeaBoundsFromLonLat(opts.boundsLonLat, opts.lon0, opts.lat0);
  const tiles = tilesCoveringBounds(opts.boundsLonLat, zoom);

  const isLocalHttpServer =
    typeof window !== "undefined" &&
    window.location?.protocol === "http:" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const primaryResolver: TileUrlResolver = isLocalHttpServer
    ? localProxyTerrariumUrl
    : opts.isTauri
      ? tauriTerrariumUrl
      : defaultTerrariumUrl;
  const fallbackResolver: TileUrlResolver | undefined = isLocalHttpServer
    ? opts.isTauri
      ? tauriTerrariumUrl
      : defaultTerrariumUrl
    : opts.isTauri
      ? defaultTerrariumUrl
      : undefined;

  let loadedCount = 0;
  const tileMap = new Map<string, DecodedTile>();
  let sourceStatus: ElevationGrid["sourceStatus"] = "live-terrarium";

  await mapWithConcurrency(tiles, 20, async (coord) => {
    try {
      const tile = await fetchAndDecodeTile(coord, primaryResolver, fallbackResolver);
      tileMap.set(`${tile.z}/${tile.x}/${tile.y}`, tile);
    } catch {
      // Skip individual failed tile cleanly rather than failing the whole grid
    } finally {
      loadedCount++;
      opts.onProgress?.(loadedCount, tiles.length);
    }
  });

  if (tileMap.size === 0) {
    sourceStatus = "offline-fallback";
  }

  // Dense 2D tile grid index (zero string allocations inside 10.48M pixel loop)
  let minTx = Infinity;
  let maxTx = -Infinity;
  let minTy = Infinity;
  let maxTy = -Infinity;
  for (const c of tiles) {
    if (c.x < minTx) minTx = c.x;
    if (c.x > maxTx) maxTx = c.x;
    if (c.y < minTy) minTy = c.y;
    if (c.y > maxTy) maxTy = c.y;
  }
  const spanTx = Math.max(1, maxTx - minTx + 1);
  const spanTy = Math.max(1, maxTy - minTy + 1);
  const tileGrid = new Array<DecodedTile | undefined>(spanTx * spanTy);
  for (const t of tileMap.values()) {
    const gx = t.x - minTx;
    const gy = t.y - minTy;
    if (gx >= 0 && gx < spanTx && gy >= 0 && gy < spanTy) {
      tileGrid[gy * spanTx + gx] = t;
    }
  }

  const waterMaskRgba = opts.waterGeo
    ? rasterizeWaterMask(
        opts.waterGeo,
        boundsKm,
        opts.lon0,
        opts.lat0,
        width,
        height,
      )
    : null;

  const meters = new Float32Array(width * height);
  const rgba = new Uint8Array(width * height * 4);
  const minXKm = boundsKm.minX;
  const minYKm = boundsKm.minY;
  const spanX = boundsKm.maxX - boundsKm.minX;
  const spanY = boundsKm.maxY - boundsKm.minY;
  const invW1 = 1 / Math.max(1, width - 1);
  const invH1 = 1 / Math.max(1, height - 1);

  const R = 6371.0;
  const D2R = Math.PI / 180;
  const R2D = 180 / Math.PI;
  const phi0 = opts.lat0 * D2R;
  const lam0 = opts.lon0 * D2R;
  const sinPhi0 = Math.sin(phi0);
  const cosPhi0 = Math.cos(phi0);
  const nZoom = 2 ** zoom;
  const inv2Pi = 1 / (2 * Math.PI);
  const inv360 = 1 / 360;
  const hasTiles = tileMap.size > 0;

  for (let row = 0; row < height; row++) {
    if (row > 0 && (row & 127) === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    const v = row * invH1;
    const yKm = minYKm + v * spanY;
    const rowBase = row * width;

    for (let col = 0; col < width; col++) {
      const u = col * invW1;
      const xKm = minXKm + u * spanX;

      // Inline spherical LAEA inverse
      let lonDeg = opts.lon0;
      let latDeg = opts.lat0;
      const rho = Math.hypot(xKm, yKm);
      if (rho >= 1e-12) {
        const arg = rho / (2 * R);
        const c = 2 * Math.asin(arg > 1 ? 1 : arg);
        const sinC = Math.sin(c);
        const cosC = Math.cos(c);
        let sinPhi = cosC * sinPhi0 + (yKm * sinC * cosPhi0) / rho;
        if (sinPhi > 1) sinPhi = 1;
        else if (sinPhi < -1) sinPhi = -1;
        const phi = Math.asin(sinPhi);
        const lam = lam0 + Math.atan2(xKm * sinC, rho * cosPhi0 * cosC - yKm * sinPhi0 * sinC);
        lonDeg = lam * R2D;
        latDeg = phi * R2D;
      }

      let h = 0;
      if (hasTiles) {
        const latClamped = latDeg < -85.0511 ? -85.0511 : latDeg > 85.0511 ? 85.0511 : latDeg;
        const latRad = latClamped * D2R;
        const fx = (lonDeg + 180) * inv360 * nZoom;
        const fy = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) * inv2Pi * 2) * 0.5 * nZoom;
        const tx = Math.floor(fx);
        const ty = Math.floor(fy);
        const gx = tx - minTx;
        const gy = ty - minTy;
        const tile = gx >= 0 && gx < spanTx && gy >= 0 && gy < spanTy ? tileGrid[gy * spanTx + gx] : undefined;
        h = tile ? sampleTileBilinear(tile, fx, fy) : fallbackElevationMeters(lonDeg, latDeg);
      } else {
        h = fallbackElevationMeters(lonDeg, latDeg);
      }

      const idx = rowBase + col;
      meters[idx] = h;

      // Inline Terrarium RGB encoding: (R * 256 + G + B / 256) - 32768
      const shifted = h + 32768;
      const clampedShift = shifted < 0 ? 0 : shifted > 65535.996 ? 65535.996 : shifted;
      const rByte = (clampedShift / 256) | 0;
      const rem1 = clampedShift - rByte * 256;
      const gByte = rem1 | 0;
      const bRaw = Math.round((rem1 - gByte) * 256);
      const bByte = bRaw < 0 ? 0 : bRaw > 255 ? 255 : bRaw;

      const p = idx * 4;
      rgba[p] = rByte;
      rgba[p + 1] = gByte;
      rgba[p + 2] = bByte;
      rgba[p + 3] = waterMaskRgba
        ? waterMaskRgba[p]!
        : Math.round(Math.max(0, Math.min(1, (h + 10) / 20)) * 255);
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
