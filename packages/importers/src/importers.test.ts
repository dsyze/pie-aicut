import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computeProjectTimeline } from "@mappie/schema";
import { convertXinhaiProject } from "./import-xinhai.js";

const XINHAI_SRC = "E:\\mappie-toolkit\\examples\\xinhai-revolution";

describe("@mappie/importers", () => {
  it.skipIf(!existsSync(XINHAI_SRC))("converts 071-xinhai-revolution cleanly into validated v1 schema", () => {
    const { project, territoriesGeoJson } = convertXinhaiProject(XINHAI_SRC);
    expect(project.scenes).toHaveLength(39);
    expect(project.places.length).toBeGreaterThanOrEqual(70);
    expect(project.routes.length).toBeGreaterThanOrEqual(25);
    expect(territoriesGeoJson.features.length).toBeGreaterThanOrEqual(25);

    const tl = computeProjectTimeline(project);
    expect(tl.totalDurationSec).toBeGreaterThan(780);
    expect(tl.totalFrames).toBeGreaterThan(23000);
  });
});
