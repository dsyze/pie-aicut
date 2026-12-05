import { lonLatToLaeaKm } from "@mappie/geo";
import type { Faction } from "@mappie/schema";
import earcut from "earcut";
import { float, attribute, uniform } from "three/tsl";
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

interface TerritoryMeshEntry {
  regionId: string;
  initialOwner: string;
  mesh: Mesh;
  material: MeshBasicNodeMaterial;
  borderLine: LineSegments;
  borderMat: LineBasicMaterial;
  uColor: any;
  uOpacity: any;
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

      const polygons: number[][][][] =
        feat.geometry.type === "Polygon"
          ? [feat.geometry.coordinates as number[][][]]
          : (feat.geometry.coordinates as number[][][][]);

      const positions: number[] = [];
      const indices: number[] = [];
      const borderPositions: number[] = [];
      let vertexOffset = 0;

      for (const poly of polygons) {
        const flatCoords: number[] = [];
        const holeIndices: number[] = [];

        for (let r = 0; r < poly.length; r++) {
          const ring = poly[r]!;
          if (r > 0) {
            holeIndices.push(flatCoords.length / 2);
          }
          let prevLaea: [number, number] | null = null;
          for (const pt of ring) {
            const [xKm, yKm] = lonLatToLaeaKm(pt[0]!, pt[1]!, lon0, lat0);
            flatCoords.push(xKm, -yKm);
            positions.push(xKm, 0.35, -yKm);
            if (prevLaea) {
              borderPositions.push(prevLaea[0], 0.45, -prevLaea[1], xKm, 0.45, -yKm);
            }
            prevLaea = [xKm, yKm];
          }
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
      const c = new Color(hex);
      const uColor = uniform(c);
      const uOpacity = uniform(ownerId === "nb" || ownerId === "ru" || ownerId === "other" ? 0.10 : ownerId === "qg" ? 0.24 : 0.38);

      const mat = new MeshBasicNodeMaterial();
      mat.side = DoubleSide;
      mat.transparent = true;
      mat.depthWrite = false;
      mat.depthTest = false;
      mat.blending = NormalBlending;
      mat.colorNode = uColor;
      mat.opacityNode = uOpacity;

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
        initialOwner: ownerId,
        mesh,
        material: mat,
        borderLine,
        borderMat,
        uColor,
        uOpacity,
      });
    }
  }

  getRegions(): ReadonlyArray<{ regionId: string; initialOwner: string }> {
    return this.entries.map((e) => ({ regionId: e.regionId, initialOwner: e.initialOwner }));
  }

  updateColors(
    regionColors: Record<string, { hex: string; opacity: number }>,
  ): void {
    for (const entry of this.entries) {
      const target = regionColors[entry.regionId];
      if (target) {
        entry.uColor.value.set(target.hex);
        entry.uOpacity.value = target.opacity;
        entry.mesh.visible = target.opacity > 0.01;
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
