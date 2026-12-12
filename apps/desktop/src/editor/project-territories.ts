import type { GeoJsonFeatureCollection } from "@mappie/engine";

/** `geo/territories.geojson` beside a project file. */
export function territoriesPathFor(projectFilePath: string): string {
  const normalized = projectFilePath.trim().replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  return `${slash >= 0 ? normalized.slice(0, slash) : "."}/geo/territories.geojson`;
}

/**
 * Load the territory polygons that belong to a project file. Without a sidecar file, territories
 * already in memory are kept only when the same project is being reopened, so one project's
 * regions never leak into another.
 */
export async function loadProjectTerritories(
  projectFilePath: string,
  readText: (path: string) => Promise<string>,
  current: { geoJson: GeoJsonFeatureCollection | null; projectId: string; nextProjectId: string },
): Promise<GeoJsonFeatureCollection | null> {
  const geoPath = territoriesPathFor(projectFilePath);
  let text: string;
  try {
    text = await readText(geoPath);
  } catch {
    return current.projectId === current.nextProjectId ? current.geoJson : null;
  }
  const parsed = JSON.parse(text) as GeoJsonFeatureCollection;
  if (parsed?.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
    throw new Error(`领土文件不是 GeoJSON FeatureCollection: ${geoPath}`);
  }
  return parsed;
}
