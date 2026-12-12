import { describe, expect, it } from "vitest";
import { loadProjectTerritories, territoriesPathFor } from "./project-territories.js";

const fc = { type: "FeatureCollection" as const, features: [] };
const missing = async (): Promise<string> => {
  throw new Error("not found");
};

describe("project territories sidecar", () => {
  it("derives the sidecar path on Windows and POSIX", () => {
    expect(territoriesPathFor("F:\\v\\ep\\project.mappie.json")).toBe("F:/v/ep/geo/territories.geojson");
    expect(territoriesPathFor("/v/ep/project.mappie.json")).toBe("/v/ep/geo/territories.geojson");
  });

  it("loads the project's own file", async () => {
    const own = await loadProjectTerritories("/v/b.json", async () => JSON.stringify(fc), {
      geoJson: null,
      projectId: "a",
      nextProjectId: "b",
    });
    expect(own).toEqual(fc);
  });

  it("never leaks another project's territories, but keeps them when reopening the same project", async () => {
    const load = (nextProjectId: string) =>
      loadProjectTerritories("/v/b.json", missing, { geoJson: fc, projectId: "a", nextProjectId });
    expect(await load("b")).toBeNull();
    expect(await load("a")).toBe(fc);
  });

  it("rejects a malformed sidecar", async () => {
    await expect(
      loadProjectTerritories("/v/b.json", async () => `{"type":"Feature"}`, {
        geoJson: null,
        projectId: "a",
        nextProjectId: "b",
      }),
    ).rejects.toThrow(/FeatureCollection/);
  });
});
