import type { LightingConfig, StylePreset } from "@mappie/schema";
import {
  abs,
  clamp,
  cos,
  dot,
  float,
  floor,
  Fn,
  fract,
  int,
  Loop,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  ClampToEdgeWrapping,
  DataTexture,
  MeshBasicNodeMaterial,
  NearestFilter,
  RGBAFormat,
  UnsignedByteType,
} from "three/webgpu";
import type { ElevationGrid } from "./elevation.js";

type Node = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface TerrainUniformHandle {
  material: MeshBasicNodeMaterial;
  texture: DataTexture;
  setLighting(lighting: LightingConfig): void;
  setStyle(style: StylePreset): void;
  setElevationParams(exaggeration: number, reliefHeightKm: number, reliefMix: number): void;
  dispose(): void;
}

const STYLE_TO_ID: Record<StylePreset, number> = {
  "mappie-classic-dark": 0,
  "parchment-antique": 1,
  "tactical-slate": 2,
};

export function createTerrainShader(
  grid: ElevationGrid,
  initialLighting: LightingConfig,
  initialStyle: StylePreset,
  initialExaggeration: number,
  initialReliefHeightKm: number,
  initialReliefMix: number,
): TerrainUniformHandle {
  const elevTex = new DataTexture(grid.rgba, grid.width, grid.height, RGBAFormat, UnsignedByteType);
  elevTex.minFilter = NearestFilter;
  elevTex.magFilter = NearestFilter;
  elevTex.wrapS = ClampToEdgeWrapping;
  elevTex.wrapT = ClampToEdgeWrapping;
  elevTex.generateMipmaps = false;
  elevTex.needsUpdate = true;

  const spanXKm = Math.max(1, grid.boundsKm.maxX - grid.boundsKm.minX);
  const spanYKm = Math.max(1, grid.boundsKm.maxY - grid.boundsKm.minY);
  const kmPerTexelX = spanXKm / grid.width;
  const kmPerTexelY = spanYKm / grid.height;

  const uTexSize = uniform(vec2(grid.width, grid.height));
  const uKmPerTexel = uniform(vec2(kmPerTexelX, kmPerTexelY));
  const uExaggeration = uniform(initialExaggeration);
  const uReliefHeightKm = uniform(initialReliefHeightKm);
  const uReliefMix = uniform(initialReliefMix);
  const uSunAzRad = uniform((initialLighting.sunAzimuthDeg * Math.PI) / 180);
  const uSunAltRad = uniform((initialLighting.sunAltitudeDeg * Math.PI) / 180);
  const uShadowSoftness = uniform(initialLighting.shadowSoftness);
  const uAmbientOcclusion = uniform(initialLighting.ambientOcclusion);
  const uStyleId = uniform(STYLE_TO_ID[initialStyle]);

  // Decode exact Terrarium height in meters at integer texel coordinate + manual bilinear
  // This avoids both WebGPU float32-filterable requirement AND packed-byte interpolation glitches.
  const decodeTexel = Fn(([texelUV]: [Node]) => {
    const clampedUV = clamp(texelUV, vec2(0.0001), vec2(0.9999));
    const s = texture(elevTex, clampedUV);
    const meters = s.r.mul(65280.0).add(s.g.mul(255.0)).add(s.b.mul(255.0 / 256.0)).sub(32768.0);
    return meters;
  });

  const sampleHeightBilinear = Fn(([uvCoord]: [Node]) => {
    const px: Node = uvCoord.mul(uTexSize).sub(0.5);
    const base: Node = floor(px);
    const f: Node = fract(px);
    const invSize: Node = vec2(1.0).div(uTexSize);

    const uv00 = base.add(vec2(0.5, 0.5)).mul(invSize);
    const uv10 = base.add(vec2(1.5, 0.5)).mul(invSize);
    const uv01 = base.add(vec2(0.5, 1.5)).mul(invSize);
    const uv11 = base.add(vec2(1.5, 1.5)).mul(invSize);

    const h00 = decodeTexel(uv00);
    const h10 = decodeTexel(uv10);
    const h01 = decodeTexel(uv01);
    const h11 = decodeTexel(uv11);

    const hx0 = mix(h00, h10, f.x);
    const hx1 = mix(h01, h11, f.x);
    return mix(hx0, hx1, f.y);
  });

  const material = new MeshBasicNodeMaterial();

  // Vertex displacement on Y (XZ plane is ground, +Y is up) for 2D <-> 2.5D sculpting
  material.positionNode = Fn(() => {
    const p = positionLocal;
    const h = sampleHeightBilinear(uv());
    const hNorm = clamp(max(h, float(0.0)).div(6500.0), 0.0, 1.35);
    const yDisp = hNorm.mul(uReliefHeightKm).mul(uReliefMix);
    return vec3(p.x, p.y.add(yDisp), p.z);
  })();

  material.colorNode = Fn(() => {
    const coord = uv();
    const invSize = vec2(1.0).div(uTexSize);
    const hCenter = sampleHeightBilinear(coord);

    // 1. Multi-scale Sobel/central-difference surface normal (fine ridge + macro massif)
    const fineStep = invSize.mul(1.1);
    const macroStep = invSize.mul(3.6);

    const hL1 = sampleHeightBilinear(coord.sub(vec2(fineStep.x, 0.0)));
    const hR1 = sampleHeightBilinear(coord.add(vec2(fineStep.x, 0.0)));
    const hD1 = sampleHeightBilinear(coord.sub(vec2(0.0, fineStep.y)));
    const hU1 = sampleHeightBilinear(coord.add(vec2(0.0, fineStep.y)));

    const hL2 = sampleHeightBilinear(coord.sub(vec2(macroStep.x, 0.0)));
    const hR2 = sampleHeightBilinear(coord.add(vec2(macroStep.x, 0.0)));
    const hD2 = sampleHeightBilinear(coord.sub(vec2(0.0, macroStep.y)));
    const hU2 = sampleHeightBilinear(coord.add(vec2(0.0, macroStep.y)));

    // Exaggerate elevation (convert meters to km * exaggeration * visual boost)
    const scaleKm = uExaggeration.mul(0.0065);
    const dx1 = hR1.sub(hL1).mul(scaleKm).div(uKmPerTexel.x.mul(2.2));
    const dy1 = hU1.sub(hD1).mul(scaleKm).div(uKmPerTexel.y.mul(2.2));
    const dx2 = hR2.sub(hL2).mul(scaleKm).div(uKmPerTexel.x.mul(7.2));
    const dy2 = hU2.sub(hD2).mul(scaleKm).div(uKmPerTexel.y.mul(7.2));

    const dx = dx1.mul(0.62).add(dx2.mul(0.38));
    const dy = dy1.mul(0.62).add(dy2.mul(0.38));
    const normal = normalize(vec3(dx.negate(), float(1.0), dy));

    // 2. Sun vector from azimuth (0=N, 90=E, 315=NW) & altitude
    const sunDir2D = vec2(sin(uSunAzRad), cos(uSunAzRad));
    const sunDir = normalize(
      vec3(
        sunDir2D.x.mul(cos(uSunAltRad)),
        sin(uSunAltRad),
        sunDir2D.y.negate().mul(cos(uSunAltRad)),
      ),
    );
    const ndl = clamp(dot(normal, sunDir), 0.0, 1.0);

    // 3. 16-step directional heightfield raymarch soft shadow (emulates Blender Cycles)
    const rayStepUV = vec2(sunDir2D.x.mul(invSize.x), sunDir2D.y.mul(invSize.y)).mul(1.85);
    const rayStepMeters = uKmPerTexel.x.mul(1.85).mul(1000.0);
    const sunSlope = sin(uSunAltRad).div(max(cos(uSunAltRad), float(0.08))).div(max(uExaggeration.mul(3.2), float(1.0)));

    const maxOccl = float(0.0).toVar();
    Loop({ start: int(1), end: int(17), type: "int", condition: "<" }, ({ i }: { i: Node }) => {
      const fi = float(i);
      const sampleUV = coord.add(rayStepUV.mul(fi));
      const hSample = max(sampleHeightBilinear(sampleUV), float(0.0));
      const rayH = max(hCenter, float(0.0)).add(rayStepMeters.mul(fi).mul(sunSlope));
      const diff = hSample.sub(rayH);
      const occ = smoothstep(float(-80.0), float(380.0), diff).mul(float(1.0).sub(fi.div(22.0)));
      maxOccl.assign(max(maxOccl, occ));
    });
    const shadowFactor = float(1.0).sub(maxOccl.mul(mix(float(0.28), float(0.62), uShadowSoftness)));

    // 4. 4-direction valley ambient occlusion (darkens deep gorges & basins)
    const aoStep = invSize.mul(5.0);
    const hAvg = sampleHeightBilinear(coord.add(vec2(aoStep.x, 0.0)))
      .add(sampleHeightBilinear(coord.sub(vec2(aoStep.x, 0.0))))
      .add(sampleHeightBilinear(coord.add(vec2(0.0, aoStep.y))))
      .add(sampleHeightBilinear(coord.sub(vec2(0.0, aoStep.y))))
      .mul(0.25);
    const valleyDepth = max(hAvg.sub(hCenter), float(0.0));
    const ao = float(1.0).sub(clamp(valleyDepth.div(900.0), 0.0, 1.0).mul(uAmbientOcclusion.mul(0.45)));

    // 5. Three curated hypsometric color palettes (land vs ocean)
    const isLand = smoothstep(float(-20.0), float(15.0), hCenter);
    const elevNorm = clamp(max(hCenter, float(0.0)).div(5600.0), 0.0, 1.0);
    const depthNorm = clamp(max(hCenter.negate(), float(0.0)).div(4500.0), 0.0, 1.0);

    // Classic Dark (MapPie signature documentary palette, Linear RGB)
    const classicOcean = mix(vec3(0.0085, 0.024, 0.056), vec3(0.0025, 0.007, 0.017), pow(depthNorm, float(0.65)));
    const classicLow = vec3(0.082, 0.075, 0.048);
    const classicMid = vec3(0.18, 0.135, 0.075);
    const classicHigh = vec3(0.35, 0.26, 0.16);
    const classicPeak = vec3(0.72, 0.67, 0.59);
    const classicLand = mix(
      mix(classicLow, classicMid, smoothstep(float(0.02), float(0.26), elevNorm)),
      mix(classicHigh, classicPeak, smoothstep(float(0.55), float(0.95), elevNorm)),
      smoothstep(float(0.22), float(0.62), elevNorm),
    );

    // Parchment Antique (Linear RGB)
    const parchOcean = mix(vec3(0.49, 0.54, 0.51), vec3(0.31, 0.38, 0.39), pow(depthNorm, float(0.7)));
    const parchLow = vec3(0.74, 0.65, 0.48);
    const parchMid = vec3(0.56, 0.42, 0.24);
    const parchHigh = vec3(0.30, 0.19, 0.10);
    const parchLand = mix(
      mix(parchLow, parchMid, smoothstep(float(0.04), float(0.35), elevNorm)),
      parchHigh,
      smoothstep(float(0.35), float(0.85), elevNorm),
    );

    // Tactical Slate (Linear RGB)
    const slateOcean = mix(vec3(0.005, 0.011, 0.023), vec3(0.0015, 0.003, 0.007), pow(depthNorm, float(0.65)));
    const slateLow = vec3(0.042, 0.052, 0.064);
    const slateMid = vec3(0.095, 0.115, 0.135);
    const slateHigh = vec3(0.27, 0.30, 0.33);
    const slateLand = mix(
      mix(slateLow, slateMid, smoothstep(float(0.03), float(0.35), elevNorm)),
      slateHigh,
      smoothstep(float(0.35), float(0.9), elevNorm),
    );

    const isParch = smoothstep(float(0.5), float(1.5), uStyleId).mul(float(1.0).sub(smoothstep(float(1.5), float(2.5), uStyleId)));
    const isSlate = smoothstep(float(1.5), float(2.5), uStyleId);
    const isClassic = float(1.0).sub(clamp(isParch.add(isSlate), 0.0, 1.0));

    const oceanAlbedo = classicOcean.mul(isClassic).add(parchOcean.mul(isParch)).add(slateOcean.mul(isSlate));
    const landAlbedo = classicLand.mul(isClassic).add(parchLand.mul(isParch)).add(slateLand.mul(isSlate));

    // Combine diffuse + directional shadow + valley AO + subtle rim highlight on steep ridges
    const landLit = landAlbedo.mul(float(0.28).add(ndl.mul(0.95).mul(shadowFactor))).mul(ao);
    const slopeSpec = pow(clamp(float(1.0).sub(abs(normal.y)), 0.0, 1.0), float(2.2)).mul(ndl).mul(shadowFactor).mul(0.06);
    const landFinal = landLit.add(vec3(slopeSpec));

    // Subtle coastal shelf glow
    const coastGlow = expGlow(hCenter, isClassic, isParch, isSlate);
    const oceanFinal = oceanAlbedo.mul(float(0.86).add(ndl.mul(0.14))).add(coastGlow);

    const finalColor = mix(oceanFinal, landFinal, isLand);
    return clamp(finalColor, 0.0, 1.0);
  })();

  function expGlow(hCenter: Node, isClassic: Node, isParch: Node, isSlate: Node): Node {
    const shelf = smoothstep(float(-450.0), float(0.0), hCenter).mul(float(1.0).sub(smoothstep(float(-10.0), float(20.0), hCenter)));
    const glowClassic = vec3(0.014, 0.038, 0.065);
    const glowParch = vec3(0.04, 0.035, 0.025);
    const glowSlate = vec3(0.008, 0.016, 0.026);
    return glowClassic.mul(isClassic).add(glowParch.mul(isParch)).add(glowSlate.mul(isSlate)).mul(shelf).mul(0.55);
  }

  return {
    material,
    texture: elevTex,
    setLighting(lighting) {
      uSunAzRad.value = (lighting.sunAzimuthDeg * Math.PI) / 180;
      uSunAltRad.value = (lighting.sunAltitudeDeg * Math.PI) / 180;
      uShadowSoftness.value = lighting.shadowSoftness;
      uAmbientOcclusion.value = lighting.ambientOcclusion;
    },
    setStyle(style) {
      uStyleId.value = STYLE_TO_ID[style];
    },
    setElevationParams(exaggeration, reliefHeightKm, reliefMix) {
      uExaggeration.value = exaggeration;
      uReliefHeightKm.value = reliefHeightKm;
      uReliefMix.value = reliefMix;
    },
    dispose() {
      material.dispose();
      elevTex.dispose();
    },
  };
}
