import { lonLatToLaeaKm } from "@mappie/geo";
import type { Faction } from "@mappie/schema";
import earcut from "earcut";
import { attribute, float, length, max, mix, positionLocal, smoothstep, uniform, vec2, vec3 } from "three/tsl";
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
  hex: string;
  opacity: number;
  prevHex?: string;
  prevOpacity?: number;
  progress?: number;
  mode?: "fade" | "ripple";
}

interface TerritoryMeshEntry {
  regionId: string;
  name: string;
  initialOwner: string;
  polygonsKm: TerritoryPolygonKm[];
  mesh: Mesh;
  material: MeshBasicNodeMaterial;
  borderLine: LineSegments;
  borderMat: LineBasicMaterial;
  uPrevColor: any;
  uColor: any;
  uPrevOpacity: any;
  uOpacity: any;
  uProgress: any;
  uMode: any;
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
      const initOpacity = ownerId === "nb" || ownerId === "ru" || ownerId === "other" ? 0.10 : ownerId === "qg" ? 0.24 : 0.38;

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

      const mat = new MeshBasicNodeMaterial();
      mat.side = DoubleSide;
      mat.transparent = true;
      mat.depthWrite = false;
      mat.depthTest = false;
      mat.blending = NormalBlending;
      mat.colorNode = mix(uPrevColor, uColor, blendT).add(vec3(0.22, 0.19, 0.08).mul(edgeGlow));
      mat.opacityNode = mix(uPrevOpacity, uOpacity, blendT);

      const mesh = new Mesh(geo, mat);
      mesh.renderOrder = 2;
      this.group.add(mesh);

      const borderGeo = new BufferGeometry();
      borderGeo.setAttribute("position", new BufferAttribute(new Float32Array(borderPositions), 3));
      const borderMat = new LineBasicMaterial({
        color: 0x181614,
        transparent: true,
        opacity: 0.45,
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
        borderLine,
        borderMat,
        uPrevColor,
        uColor,
        uPrevOpacity,
        uOpacity,
        uProgress,
        uMode,
      });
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
  }
}

export { attribute, float, MultiplyBlending };
