import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Scene3DClipSchema } from "@mappie/schema";
import {
  BUILTIN_SCENE3D_SOURCES,
  createCameraRig,
  resolveEffectiveBackground,
  resolveEffectivePost,
  Scene3DLayerManager,
  transformScene3DModuleSource,
} from "./index.js";

function nodeDataUrlLoader(code: string): Promise<unknown> {
  const b64 = Buffer.from(code, "utf8").toString("base64");
  return import(/* @vite-ignore */ `data:text/javascript;base64,${b64}`);
}

describe("scene3d module transformer & runtime", () => {
  it("rewrites namespace and named three imports while rejecting unsupported external imports", () => {
    const okNs = transformScene3DModuleSource(
      `import * as THREE from "three";\nexport function init() { return new THREE.Group(); }`,
    );
    expect(okNs.ok).toBe(true);
    if (okNs.ok) {
      expect(okNs.code).toContain('Symbol.for("pie.scene3d.three")');
      expect(okNs.code).not.toMatch(/^\s*import\s/m);
    }

    const okNamed = transformScene3DModuleSource(
      `import { Group, BoxGeometry as Box } from "three";\nexport const ok = [Group, Box];`,
    );
    expect(okNamed.ok).toBe(true);
    if (okNamed.ok) {
      expect(okNamed.code).toContain("BoxGeometry: Box");
    }

    const bad = transformScene3DModuleSource(`import gsap from "gsap";\nexport function init() {}`);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe("SCENE3D_UNSUPPORTED_IMPORT");
    }

    const empty = transformScene3DModuleSource("   ");
    expect(empty.ok).toBe(false);
  });

  it("executes all built-in starter scripts deterministically and exposes paramsSchema", async () => {
    const mgr = new Scene3DLayerManager({ moduleLoader: nodeDataUrlLoader });
    for (const uri of Object.keys(BUILTIN_SCENE3D_SOURCES)) {
      const clip = Scene3DClipSchema.parse({
        id: `test_${uri.replace(/\W+/g, "_")}`,
        script: uri,
        studio: "studio-softbox",
        from: { sec: 0 },
        to: { sec: 4 },
      });
      const slot = mgr.ensureClipSlot(clip);
      await slot.loadPromise;
      const insp = mgr.getClipInspection(clip);
      expect(insp.status, `${uri}: ${insp.error?.message ?? ""}`).toBe("ready");
      expect(Object.keys(insp.paramsSchema).length).toBeGreaterThan(2);

      const eval1 = mgr.evaluateClipAt(
        {
          clip,
          elapsedSec: 1.5,
          durationSec: 4,
          clipStartSec: 0,
          sceneDurationSec: 4,
          captions: [],
          leadSec: 0,
        },
        640,
        360,
      );
      expect(eval1.ok).toBe(true);
    }
    mgr.dispose();
  });

  it("isolates runtime errors from invalid user scripts", async () => {
    const mgr = new Scene3DLayerManager({ moduleLoader: nodeDataUrlLoader });
    const clip = Scene3DClipSchema.parse({
      id: "broken",
      code: `import foo from "nonexistent-pkg"; export function init() {}`,
      from: { sec: 0 },
      to: { sec: 3 },
    });
    const slot = mgr.ensureClipSlot(clip);
    await slot.loadPromise;
    const insp = mgr.getClipInspection(clip);
    expect(insp.status).toBe("error");
    expect(insp.error?.code).toBe("SCENE3D_UNSUPPORTED_IMPORT");
    mgr.dispose();
  });

  it("computes deterministic cameraRig orbit, dolly, and crane poses and studio defaults", () => {
    const cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
    const rig = createCameraRig(cam);

    rig.orbit({ target: [0, 1, 0], radius: 5, azimuthDeg: 0, elevationDeg: 0 });
    expect(cam.position.x).toBeCloseTo(0, 4);
    expect(cam.position.y).toBeCloseTo(1, 4);
    expect(cam.position.z).toBeCloseTo(5, 4);

    rig.dolly({ from: [0, 0, 10], to: [0, 0, 2], progress: 1, ease: "linear" });
    expect(cam.position.z).toBeCloseTo(2, 4);

    rig.crane({ radius: 4, azimuthDeg: 90, fromY: 1, toY: 5, progress: 0.5, ease: "linear" });
    expect(cam.position.x).toBeCloseTo(4, 4);
    expect(cam.position.y).toBeCloseTo(3, 4);

    expect(resolveEffectiveBackground("cyber-dark", undefined)).toBe("#060912");
    expect(resolveEffectiveBackground("cyber-dark", "transparent")).toBe("transparent");
    expect(resolveEffectivePost("cyber-dark", { bloomStrength: 0.9 }).bloomStrength).toBe(0.9);
  });
});
