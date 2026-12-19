import { describe, expect, it } from "vitest";
import {
  collectProjectSfxCues,
  createBlankStudioProject,
  MappieProjectSchema,
  resolveScene3DParams,
  SCENE3D_BUILTIN_SCRIPTS,
  SCENE3D_STUDIO_PRESETS,
  Scene3DClipSchema,
  upcastV1ToV2,
} from "./index.js";

describe("scene3d schema", () => {
  it("validates script/code/modelFile requirement and applies defaults", () => {
    const valid = Scene3DClipSchema.parse({
      id: "hero",
      script: "builtin://hero-showcase",
      from: { sec: 0 },
      to: { sec: 4 },
    });
    expect(valid.studio).toBe("studio-softbox");
    expect(valid.fov).toBe(40);
    expect(valid.layout).toBe("fullscreen");
    expect(valid.fit).toBe("contain");
    expect(valid.opacity).toBe(1);

    const modelOnly = Scene3DClipSchema.parse({
      id: "turntable",
      modelFile: "./models/product.glb",
      from: { sec: 0 },
      to: { sec: 5 },
    });
    expect(modelOnly.modelFile).toBe("./models/product.glb");

    const invalid = Scene3DClipSchema.safeParse({
      id: "empty",
      from: { sec: 0 },
      to: { sec: 3 },
    });
    expect(invalid.success).toBe(false);
  });

  it("exposes studio presets and built-in scripts metadata", () => {
    expect(SCENE3D_STUDIO_PRESETS.map((p) => p.id)).toEqual([
      "studio-softbox",
      "golden-rim",
      "cyber-dark",
      "minimal-daylight",
      "none",
    ]);
    expect(SCENE3D_BUILTIN_SCRIPTS.map((s) => s.uri)).toEqual([
      "builtin://hero-showcase",
      "builtin://product-turntable",
      "builtin://data-sculpture",
    ]);
  });

  it("merges and clamps paramsSchema defaults with overrides", () => {
    const schema = {
      speed: { type: "number" as const, label: "Speed", default: 1, min: 0, max: 3, step: 0.1 },
      accent: { type: "color" as const, label: "Accent", default: "#4de2c4" },
      mode: { type: "select" as const, label: "Mode", default: "a", options: ["a", "b"] },
      floor: { type: "boolean" as const, label: "Floor", default: true },
    };
    const resolved = resolveScene3DParams(schema, {
      speed: 99,
      accent: "#ff8800",
      mode: "invalid",
      floor: false,
      extra: "kept",
    });
    expect(resolved).toEqual({
      speed: 3,
      accent: "#ff8800",
      mode: "a",
      floor: false,
      extra: "kept",
    });
  });

  it("includes scene3dClips in SFX cue collection and Schema v2 upcast", () => {
    const base = createBlankStudioProject();
    const project = MappieProjectSchema.parse({
      ...base,
      scenes: [
        {
          ...base.scenes[0]!,
          scene3dClips: [
            {
              id: "s3d-1",
              title: "Intro 3D",
              script: "builtin://hero-showcase",
              studio: "golden-rim",
              sfx: "whoosh-soft",
              from: { sec: 1 },
              to: { sec: 4 },
            },
          ],
        },
      ],
    });
    const cues = collectProjectSfxCues(project);
    expect(cues.some((c) => c.origin === "scene3d-clip" && c.sfx === "whoosh-soft")).toBe(true);

    const v2 = upcastV1ToV2(project);
    const s3dClip = v2.tracks.flatMap((t) => t.clips).find((c) => c.layerKind === "scene3d");
    expect(s3dClip).toBeDefined();
    expect(s3dClip?.props.studio).toBe("golden-rim");
  });
});
