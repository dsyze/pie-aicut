import { lonLatToLaeaKm } from "@mappie/geo";
import type { Faction, MapBordersConfig } from "@mappie/schema";
import earcut from "earcut";
import {
  attribute,
  float,
  fract,
  length,
  max,
  mix,
  positionLocal,
  screenCoordinate,
  smoothstep,
  sRGBTransferEOTF,
  sRGBTransferOETF,
  uniform,
  vec2,
  vec3,
  viewportSharedTexture,
} from "three/tsl";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicNodeMaterial,
  MultiplyBlending,
  NormalBlending,
} from "three/webgpu";

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    properties?: Record<string, unknown> | null;
    geometry: {
      type: "Polygon" | "MultiPolygon";
      coordinates: unknown;
    } | null;
  }>;
}

export interface TerritoryHitResult {
  regionId: string;
  name: string;
}

interface TerritoryPolygonKm {
  rings: Array<Array<[number, number]>>;
  bbox: [number, number, number, number];
}

export interface TerritoryColorTarget {
  /** Faction currently owning the region (drives faction-mode borders and the in-view legend). */
  owner?: string;
  hex: string;
  opacity: number;
  /** Hatch line color, or null for a plain fill. */
  hatchHex?: string | null;
  prevHex?: string;
  prevOpacity?: number;
  prevHatchHex?: string | null;
  progress?: number;
  mode?: "fade" | "ripple";
}

const DEFAULT_BORDER_COLOR = "#181614";
const DEFAULT_BORDER_OPACITY = 0.45;
const HATCH_OPACITY = 0.5;

/**
 * Fill opacity of a faction's territory. An explicit `faction.fillOpacity` always wins; otherwise
 * the built-in values (tuned for the bundled Xinhai sample's faction IDs) keep old projects identical.
 */
export function territoryFillOpacity(factionId: string, faction: Faction | undefined, viaChange: boolean): number {
  if (faction?.fillOpacity !== undefined) return faction.fillOpacity;
  if (viaChange) return factionId === "pq" ? 0.2 : 0.42;
  if (factionId === "nb" || factionId === "ru" || factionId === "other") return 0.1;
  return factionId === "qg" ? 0.24 : 0.38;
}

export function territoryHatchColor(faction: Faction | undefined): string | null {
  return faction?.hatched ? (faction.hatchColor ?? "#3a0e06") : null;
}

export interface SharedBorderGroup {
  a: string;
  /** Neighbouring region, or null when the edge only belongs to `a` (coast / outer limit). */
  b: string | null;
  /** Flat x1,y1,x2,y2,… segment list in LAEA km. */
  segments: number[];
}

/**
 * Split region outlines into edges shared by two regions and free edges. Neighbours must use the
 * same vertices along their common border (topology-preserving data); vertices match within ~20 m.
 */
export function buildSharedBorders(
  regions: ReadonlyArray<{ regionId: string; rings: ReadonlyArray<ReadonlyArray<[number, number]>> }>,
): SharedBorderGroup[] {
  const q = (p: readonly [number, number]) => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)}`;
  const edges = new Map<string, { a: string; b: string | null; p0: [number, number]; p1: [number, number] }>();
  for (const region of regions) {
    for (const ring of region.rings) {
      for (let i = 1; i < ring.length; i++) {
        const k0 = q(ring[i - 1]!);
        const k1 = q(ring[i]!);
        if (k0 === k1) continue;
        const key = k0 < k1 ? `${k0}|${k1}` : `${k1}|${k0}`;
        const seen = edges.get(key);
        if (!seen) edges.set(key, { a: region.regionId, b: null, p0: ring[i - 1]!, p1: ring[i]! });
        else if (seen.a !== region.regionId) seen.b ??= region.regionId;
      }
    }
  }
  const groups = new Map<string, SharedBorderGroup>();
  for (const e of edges.values()) {
    const key = e.b === null ? `${e.a}|` : e.a < e.b ? `${e.a}|${e.b}` : `${e.b}|${e.a}`;
    let g = groups.get(key);
    if (!g) {
      g = { a: e.a, b: e.b, segments: [] };
      groups.set(key, g);
    }
    g.segments.push(e.p0[0], e.p0[1], e.p1[0], e.p1[1]);
  }
  return [...groups.values()];
}

interface FactionBorderEntry {
  a: string;
  b: string | null;
  line: LineSegments;
}

interface TerritoryMeshEntry {
  regionId: string;
  name: string;
  initialOwner: string;
  polygonsKm: TerritoryPolygonKm[];
  mesh: Mesh;
  material: MeshBasicNodeMaterial;
  setSrgbBlend: (srgb: boolean) => void;
  borderLine: LineSegments;
  borderMat: LineBasicMaterial;
  uPrevColor: any;
  uColor: any;
  uPrevOpacity: any;
  uOpacity: any;
  uProgress: any;
  uMode: any;
  uPrevHatch: any;
  uHatch: any;
  uPrevHatchColor: any;
  uHatchColor: any;
}

function pointInRing(x: number, y: number, ring: ReadonlyArray<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0];
    const yi = ring[i]![1];
    const xj = ring[j]![0];
    const yj = ring[j]![1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export class TerritoryLayerManager {
  readonly group = new Group();
  private entries: TerritoryMeshEntry[] = [];
  /** Shared-edge lines, built on first use of `borders.mode: "faction"`. */
  private factionBorders: FactionBorderEntry[] | null = null;
  private factionBorderMat: LineBasicMaterial | null = null;
  private srgbBlend = false;
  /** Hatch line spacing / width in physical pixels. */
  private readonly uHatchPeriod = uniform(7 * Math.SQRT2);
  private readonly uHatchWidth = uniform(2 * Math.SQRT2);

  loadGeoJson(
    fc: GeoJsonFeatureCollection | null | undefined,
    lon0: number,
    lat0: number,
    initialFactions: Record<string, Faction>,
    defaultOwners: Record<string, string>,
  ): void {
    this.clear();
    if (!fc) return;

    for (const feat of fc.features) {
      if (!feat.geometry) continue;
      const props = feat.properties ?? {};
      const regionId = String(props["id"] ?? props["regionId"] ?? "");
      if (!regionId) continue;
      const name = String(props["name"] ?? regionId);

      const polygons: number[][][][] =
        feat.geometry.type === "Polygon"
          ? [feat.geometry.coordinates as number[][][]]
          : (feat.geometry.coordinates as number[][][][]);

      const positions: number[] = [];
      const indices: number[] = [];
      const borderPositions: number[] = [];
      const polygonsKm: TerritoryPolygonKm[] = [];
      let vertexOffset = 0;

      for (const poly of polygons) {
        const flatCoords: number[] = [];
        const holeIndices: number[] = [];
        const ringsKm: Array<Array<[number, number]>> = [];
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;

        for (let r = 0; r < poly.length; r++) {
          const ring = poly[r]!;
          if (r > 0) {
            holeIndices.push(flatCoords.length / 2);
          }
          const ringKm: Array<[number, number]> = [];
          let prevLaea: [number, number] | null = null;
          for (const pt of ring) {
            const [xKm, yKm] = lonLatToLaeaKm(pt[0]!, pt[1]!, lon0, lat0);
            flatCoords.push(xKm, -yKm);
            positions.push(xKm, 0.35, -yKm);
            ringKm.push([xKm, yKm]);
            if (xKm < minX) minX = xKm;
            if (xKm > maxX) maxX = xKm;
            if (yKm < minY) minY = yKm;
            if (yKm > maxY) maxY = yKm;
            if (prevLaea) {
              borderPositions.push(prevLaea[0], 0.45, -prevLaea[1], xKm, 0.45, -yKm);
            }
            prevLaea = [xKm, yKm];
          }
          ringsKm.push(ringKm);
        }

        if (ringsKm.length > 0 && Number.isFinite(minX)) {
          polygonsKm.push({ rings: ringsKm, bbox: [minX, minY, maxX, maxY] });
        }

        const tris = earcut(flatCoords, holeIndices.length > 0 ? holeIndices : undefined, 2);
        for (const triIdx of tris) {
          indices.push(vertexOffset + triIdx);
        }
        vertexOffset += flatCoords.length / 2;
      }

      if (indices.length === 0) continue;

      const geo = new BufferGeometry();
      geo.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
      geo.setIndex(indices);

      const ownerId = defaultOwners[regionId] ?? String(props["initialOwner"] ?? props["owner"] ?? "qg");
      const hex = initialFactions[ownerId]?.fill ?? "#8a7f68";
      const initOpacity = territoryFillOpacity(ownerId, initialFactions[ownerId], false);

      // Compute LAEA centroid & max radius for radial ripple transitions
      let sumX = 0;
      let sumY = 0;
      let ptCount = 0;
      for (const pKm of polygonsKm) {
        for (const pt of pKm.rings[0] ?? []) {
          sumX += pt[0];
          sumY += pt[1];
          ptCount++;
        }
      }
      const cxKm = ptCount > 0 ? sumX / ptCount : 0;
      const cyKm = ptCount > 0 ? sumY / ptCount : 0;
      let maxRadiusKm = 40;
      for (const pKm of polygonsKm) {
        for (const pt of pKm.rings[0] ?? []) {
          const d = Math.hypot(pt[0] - cxKm, pt[1] - cyKm);
          if (d > maxRadiusKm) maxRadiusKm = d;
        }
      }

      const uPrevColor = uniform(new Color(hex));
      const uColor = uniform(new Color(hex));
      const uPrevOpacity = uniform(initOpacity);
      const uOpacity = uniform(initOpacity);
      const uProgress = uniform(1.0);
      const uMode = uniform(1.0);
      const uOriginKm = uniform(vec2(cxKm, cyKm));
      const uMaxRadiusKm = uniform(maxRadiusKm);

      const distNorm = length(
        vec2(positionLocal.x.sub(uOriginKm.x), positionLocal.z.negate().sub(uOriginKm.y)),
      ).div(max(uMaxRadiusKm, float(1.0)));
      const rippleMask = smoothstep(distNorm.sub(0.16), distNorm.add(0.04), uProgress.mul(1.18));
      const fadeMask = smoothstep(float(0.0), float(1.0), uProgress);
      const blendT = mix(fadeMask, rippleMask, uMode);
      const edgeGlow = rippleMask
        .mul(float(1.0).sub(rippleMask))
        .mul(4.0)
        .mul(uMode)
        .mul(float(1.0).sub(smoothstep(float(0.92), float(1.0), uProgress)));

      // 45° screen-space hatch composited over the fill, so it follows the same ripple / fade mask.
      const uPrevHatch = uniform(0);
      const uHatch = uniform(0);
      const uPrevHatchColor = uniform(new Color("#3a0e06"));
      const uHatchColor = uniform(new Color("#3a0e06"));
      const hatchPos = fract(screenCoordinate.x.add(screenCoordinate.y).div(this.uHatchPeriod));
      const hatchDist = hatchPos.sub(0.5).abs().mul(this.uHatchPeriod);
      const hatchHalf = this.uHatchWidth.mul(0.5);
      const hatchLine = float(1.0).sub(smoothstep(hatchHalf.sub(0.7), hatchHalf.add(0.7), hatchDist));
      const hatchAlpha = mix(uPrevHatch, uHatch, blendT).mul(HATCH_OPACITY).mul(hatchLine);
      const fillColor = mix(uPrevColor, uColor, blendT).add(vec3(0.22, 0.19, 0.08).mul(edgeGlow));
      const fillAlpha = mix(uPrevOpacity, uOpacity, blendT);
      const outAlpha = hatchAlpha.add(fillAlpha.mul(float(1.0).sub(hatchAlpha)));

      const mat = new MeshBasicNodeMaterial();
      mat.side = DoubleSide;
      mat.transparent = true;
      mat.depthWrite = false;
      mat.depthTest = false;
      mat.blending = NormalBlending;
      const linearColor = mix(
        fillColor,
        mix(uPrevHatchColor, uHatchColor, blendT),
        hatchAlpha.div(max(outAlpha, float(0.0001))),
      );
      const setSrgbBlend = (srgb: boolean): void => {
        if (srgb) {
          // The framebuffer is linear, so mix with the pixels already drawn in sRGB and write the result.
          const below = sRGBTransferOETF(viewportSharedTexture().rgb) as typeof linearColor;
          const above = sRGBTransferOETF(linearColor) as typeof linearColor;
          mat.colorNode = sRGBTransferEOTF(mix(below, above, outAlpha)) as typeof linearColor;
          mat.opacityNode = float(1);
        } else {
          mat.colorNode = linearColor;
          mat.opacityNode = outAlpha;
        }
        mat.needsUpdate = true;
      };
      setSrgbBlend(this.srgbBlend);

      const mesh = new Mesh(geo, mat);
      mesh.renderOrder = 2;
      this.group.add(mesh);

      const borderGeo = new BufferGeometry();
      borderGeo.setAttribute("position", new BufferAttribute(new Float32Array(borderPositions), 3));
      const borderMat = new LineBasicMaterial({
        color: DEFAULT_BORDER_COLOR,
        transparent: true,
        opacity: DEFAULT_BORDER_OPACITY,
        depthWrite: false,
        depthTest: false,
      });
      const borderLine = new LineSegments(borderGeo, borderMat);
      borderLine.renderOrder = 3;
      this.group.add(borderLine);

      this.entries.push({
        regionId,
        name,
        initialOwner: ownerId,
        polygonsKm,
        mesh,
        material: mat,
        setSrgbBlend,
        borderLine,
        borderMat,
        uPrevColor,
        uColor,
        uPrevOpacity,
        uOpacity,
        uProgress,
        uMode,
        uPrevHatch,
        uHatch,
        uPrevHatchColor,
        uHatchColor,
      });
    }
  }

  get hasRegions(): boolean {
    return this.entries.length > 0;
  }

  /** Keep hatch spacing constant in 1080p-reference pixels at any preview / export resolution. */
  /** Composite fills over the basemap in sRGB (CSS-like opacity) instead of linear light. */
  setBlend(mode: "linear" | "srgb" | undefined): void {
    const srgb = mode === "srgb";
    if (srgb === this.srgbBlend) return;
    this.srgbBlend = srgb;
    for (const entry of this.entries) entry.setSrgbBlend(srgb);
  }

  setHatchScale(physicalPxPerRefPx: number): void {
    this.uHatchPeriod.value = 7 * Math.SQRT2 * physicalPxPerRefPx;
    // x + y grows by √2 per perpendicular pixel, so a 2 px line spans 2√2 in that coordinate.
    this.uHatchWidth.value = 2 * Math.SQRT2 * physicalPxPerRefPx;
  }

  /** Factions owning at least one visible region whose polygons touch the LAEA view rectangle. */
  factionsInView(
    view: readonly [number, number, number, number],
    regionColors: Record<string, TerritoryColorTarget>,
  ): Set<string> {
    const out = new Set<string>();
    for (const entry of this.entries) {
      const target = regionColors[entry.regionId];
      if (!target?.owner || out.has(target.owner) || target.opacity <= 0.01) continue;
      const hit = entry.polygonsKm.some(
        ({ bbox }) => bbox[0] < view[2] && bbox[2] > view[0] && bbox[1] < view[3] && bbox[3] > view[1],
      );
      if (hit) out.add(target.owner);
    }
    return out;
  }

  private ensureFactionBorders(): FactionBorderEntry[] {
    if (this.factionBorders) return this.factionBorders;
    const mat = new LineBasicMaterial({ transparent: true, depthWrite: false, depthTest: false });
    this.factionBorderMat = mat;
    this.factionBorders = buildSharedBorders(
      this.entries.map((e) => ({ regionId: e.regionId, rings: e.polygonsKm.flatMap((p) => p.rings) })),
    ).map((g) => {
      const pos = new Float32Array((g.segments.length / 2) * 3);
      for (let i = 0, o = 0; i < g.segments.length; i += 2) {
        pos[o++] = g.segments[i]!;
        pos[o++] = 0.45;
        pos[o++] = -g.segments[i + 1]!;
      }
      const geo = new BufferGeometry();
      geo.setAttribute("position", new BufferAttribute(pos, 3));
      const line = new LineSegments(geo, mat);
      line.renderOrder = 3;
      this.group.add(line);
      return { a: g.a, b: g.b, line };
    });
    return this.factionBorders;
  }

  /** Apply `project.map.borders`. Call after `updateColors`. */
  updateBorders(config: MapBordersConfig | undefined, regionColors: Record<string, TerritoryColorTarget>): void {
    const mode = config?.mode ?? "all";
    const color = config?.color ?? DEFAULT_BORDER_COLOR;
    const opacity = config?.opacity ?? DEFAULT_BORDER_OPACITY;
    for (const entry of this.entries) {
      entry.borderLine.visible = mode === "all" && entry.mesh.visible;
      entry.borderMat.color.set(color);
      entry.borderMat.opacity = opacity;
    }
    if (mode !== "faction") {
      for (const b of this.factionBorders ?? []) b.line.visible = false;
      return;
    }
    const ownerOf = (id: string | null): string | null => {
      const t = id === null ? undefined : regionColors[id];
      return t && Math.max(t.opacity, t.prevOpacity ?? 0) > 0.01 ? (t.owner ?? id) : null;
    };
    for (const b of this.ensureFactionBorders()) b.line.visible = ownerOf(b.a) !== ownerOf(b.b);
    if (this.factionBorderMat) {
      this.factionBorderMat.color.set(color);
      this.factionBorderMat.opacity = opacity;
    }
  }

  getRegions(): ReadonlyArray<{ regionId: string; name: string; initialOwner: string }> {
    return this.entries.map((e) => ({ regionId: e.regionId, name: e.name, initialOwner: e.initialOwner }));
  }

  getRegionName(regionId: string): string {
    return this.entries.find((e) => e.regionId === regionId)?.name ?? regionId;
  }

  hitTestLaea(xKm: number, yKm: number): TerritoryHitResult | null {
    let fallbackHit: TerritoryHitResult | null = null;
    for (const entry of this.entries) {
      let matched = false;
      for (const poly of entry.polygonsKm) {
        const [minX, minY, maxX, maxY] = poly.bbox;
        if (xKm < minX || xKm > maxX || yKm < minY || yKm > maxY) continue;
        const outer = poly.rings[0];
        if (!outer || !pointInRing(xKm, yKm, outer)) continue;
        let inHole = false;
        for (let r = 1; r < poly.rings.length; r++) {
          if (pointInRing(xKm, yKm, poly.rings[r]!)) {
            inHole = true;
            break;
          }
        }
        if (!inHole) {
          matched = true;
          break;
        }
      }
      if (!matched) continue;
      if (entry.regionId !== "nb" && entry.regionId !== "ru") {
        return { regionId: entry.regionId, name: entry.name };
      }
      fallbackHit = { regionId: entry.regionId, name: entry.name };
    }
    return fallbackHit;
  }

  updateColors(regionColors: Record<string, TerritoryColorTarget>): void {
    for (const entry of this.entries) {
      const target = regionColors[entry.regionId];
      if (target) {
        entry.uPrevColor.value.set(target.prevHex ?? target.hex);
        entry.uColor.value.set(target.hex);
        entry.uPrevOpacity.value = target.prevOpacity ?? target.opacity;
        entry.uOpacity.value = target.opacity;
        entry.uProgress.value = target.progress ?? 1.0;
        entry.uMode.value = target.mode === "fade" ? 0.0 : 1.0;
        const hatch = target.hatchHex ?? null;
        const prevHatch = target.prevHatchHex === undefined ? hatch : target.prevHatchHex;
        entry.uHatch.value = hatch ? 1 : 0;
        entry.uPrevHatch.value = prevHatch ? 1 : 0;
        // Fading to / from a plain fill keeps the hatch hue instead of blending through a default.
        entry.uHatchColor.value.set(hatch ?? prevHatch ?? "#3a0e06");
        entry.uPrevHatchColor.value.set(prevHatch ?? hatch ?? "#3a0e06");
        entry.mesh.visible = Math.max(target.opacity, target.prevOpacity ?? 0) > 0.01;
        entry.borderLine.visible = entry.mesh.visible;
      } else {
        entry.mesh.visible = false;
        entry.borderLine.visible = false;
      }
    }
  }

  clear(): void {
    for (const e of this.entries) {
      e.mesh.geometry.dispose();
      e.material.dispose();
      this.group.remove(e.mesh);
      e.borderLine.geometry.dispose();
      e.borderMat.dispose();
      this.group.remove(e.borderLine);
    }
    this.entries = [];
    for (const b of this.factionBorders ?? []) {
      b.line.geometry.dispose();
      this.group.remove(b.line);
    }
    this.factionBorderMat?.dispose();
    this.factionBorders = null;
    this.factionBorderMat = null;
  }
}

export { attribute, float, MultiplyBlending };
