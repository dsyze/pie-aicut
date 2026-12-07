import type { LightingConfig, StylePreset } from "@mappie/schema";
import {
  clamp,
  cos,
  dot,
  exp,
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
  tan,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  MeshBasicNodeMaterial,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  Texture,
  UnsignedByteType,
} from "three/webgpu";
import type { ElevationGrid } from "./elevation.js";

type Node = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface TerrainUniformHandle {
  material: MeshBasicNodeMaterial;
  texture: DataTexture | Texture;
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

function cRgb(r: number, g: number, b: number): Node {
  return vec3(r / 255, g / 255, b / 255);
}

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

  // Fast 1-tap decode returning meters in x, land/water mask in y
  const decodeSample = Fn(([texelUV]: [Node]) => {
    const clampedUV = clamp(texelUV, vec2(0.0001), vec2(0.9999));
    const s = texture(elevTex, clampedUV);
    const meters = s.r.mul(65280.0).add(s.g.mul(255.0)).add(s.b.mul(255.0 / 256.0)).sub(32768.0);
    return vec2(meters, s.a);
  });

  const decodeTexel = Fn(([texelUV]: [Node]) => {
    return decodeSample(texelUV).x;
  });

  const sampleBilinear = Fn(([uvCoord]: [Node]) => {
    const px: Node = uvCoord.mul(uTexSize).sub(0.5);
    const base: Node = floor(px);
    const f: Node = fract(px);
    const invSize: Node = vec2(1.0).div(uTexSize);

    const s00 = decodeSample(base.add(vec2(0.5, 0.5)).mul(invSize));
    const s10 = decodeSample(base.add(vec2(1.5, 0.5)).mul(invSize));
    const s01 = decodeSample(base.add(vec2(0.5, 1.5)).mul(invSize));
    const s11 = decodeSample(base.add(vec2(1.5, 1.5)).mul(invSize));

    const sx0 = mix(s00, s10, f.x);
    const sx1 = mix(s01, s11, f.x);
    return mix(sx0, sx1, f.y);
  });

  const material = new MeshBasicNodeMaterial();

  // Vertex displacement on Y (XZ plane is ground, +Y is up) for 2D <-> 2.5D sculpting
  material.positionNode = Fn(() => {
    const p = positionLocal;
    const sample = sampleBilinear(uv());
    const hLand = max(sample.x, float(0.0)).mul(sample.y);
    const hNorm = clamp(hLand.div(6500.0), 0.0, 1.35);
    const yDisp = hNorm.mul(uReliefHeightKm).mul(uReliefMix);
    return vec3(p.x, p.y.add(yDisp), p.z);
  })();

  material.colorNode = Fn(() => {
    const coord = uv();
    const invSize = vec2(1.0).div(uTexSize);
    const meterPerTexelX = uKmPerTexel.x.mul(1000.0);
    const meterPerTexelY = uKmPerTexel.y.mul(1000.0);

    const centerSample = sampleBilinear(coord);
    const hCenter = centerSample.x;
    const landMask = clamp(centerSample.y, 0.0, 1.0);
    const hLandCenter = max(hCenter, float(0.0));

    // 1. Knife-sharp 3x3 Scharr gradient normal on land (sea clamped at 0 m, matching prep_dem.py;
    //    do NOT zero out inland lakes before gradient so high-altitude lake basins never get fake cliff walls)
    const stepX = invSize.x;
    const stepY = invSize.y;
    const sL = sampleBilinear(coord.sub(vec2(stepX, 0.0)));
    const sR = sampleBilinear(coord.add(vec2(stepX, 0.0)));
    const sB = sampleBilinear(coord.sub(vec2(0.0, stepY)));
    const sT = sampleBilinear(coord.add(vec2(0.0, stepY)));
    const sTL = sampleBilinear(coord.add(vec2(stepX.negate(), stepY)));
    const sTR = sampleBilinear(coord.add(vec2(stepX, stepY)));
    const sBL = sampleBilinear(coord.add(vec2(stepX.negate(), stepY.negate())));
    const sBR = sampleBilinear(coord.add(vec2(stepX, stepY.negate())));

    const lL = max(sL.x, float(0.0));
    const lR = max(sR.x, float(0.0));
    const lB = max(sB.x, float(0.0));
    const lT = max(sT.x, float(0.0));
    const lTL = max(sTL.x, float(0.0));
    const lTR = max(sTR.x, float(0.0));
    const lBL = max(sBL.x, float(0.0));
    const lBR = max(sBR.x, float(0.0));

    // Scharr weights (3, 10, 3) / 32 across 2*meterPerTexel
    const dhdx = lTR.mul(3.0).add(lR.mul(10.0)).add(lBR.mul(3.0)).sub(lTL.mul(3.0).add(lL.mul(10.0)).add(lBL.mul(3.0))).div(32.0);
    const dhdy = lTL.mul(3.0).add(lT.mul(10.0)).add(lTR.mul(3.0)).sub(lBL.mul(3.0).add(lB.mul(10.0)).add(lBR.mul(3.0))).div(32.0);

    const landSlopeBoost = uExaggeration;
    const gx = dhdx.mul(landSlopeBoost).div(meterPerTexelX.mul(2.0));
    const gy = dhdy.mul(landSlopeBoost).div(meterPerTexelY.mul(2.0));
    const normal = normalize(vec3(gx.negate(), float(1.0), gy));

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

    // 3. 32-step accelerating soft-penumbra heightfield raymarch shadow (Cycles sun.angle emulation)
    const stepMetersPerUnit = sqrt(
      sunDir2D.x.mul(meterPerTexelX).pow(2.0).add(sunDir2D.y.mul(meterPerTexelY).pow(2.0)),
    );
    const raySlope = tan(max(uSunAltRad, float(0.05)));
    const sunSpread = mix(float(0.018), float(0.085), uShadowSoftness);
    const originH = hLandCenter.mul(uExaggeration);

    const maxOccl = float(0.0).toVar();
    Loop({ start: int(1), end: int(33), type: "int", condition: "<" }, ({ i }: { i: Node }) => {
      const fi = float(i);
      const tDist = fi.mul(float(1.0).add(fi.mul(0.045)));
      const sampleUV = coord.add(vec2(sunDir2D.x.mul(invSize.x), sunDir2D.y.mul(invSize.y)).mul(tDist));
      const hBlocker = max(decodeTexel(sampleUV), float(0.0)).mul(uExaggeration);
      const dMeters = tDist.mul(stepMetersPerUnit);
      const rayH = originH.add(dMeters.mul(raySlope));
      const penumbra = max(float(90.0), dMeters.mul(sunSpread));
      const occ = smoothstep(penumbra.negate(), penumbra, hBlocker.sub(rayH)).mul(float(1.0).sub(fi.div(38.0)));
      maxOccl.assign(max(maxOccl, occ));
    });
    const shadowFactor = float(1.0).sub(maxOccl.mul(0.72));

    // 4. 8-direction x 2-ring Horizon Sky Visibility (HBAO, Cycles diffuse world bounce)
    const dirOccSum = float(0.0).toVar();
    const dirs: Array<[number, number]> = [
      [1, 0],
      [0.7071, 0.7071],
      [0, 1],
      [-0.7071, 0.7071],
      [-1, 0],
      [-0.7071, -0.7071],
      [0, -1],
      [0.7071, -0.7071],
    ];
    for (const [dx, dy] of dirs) {
      const dVec = vec2(dx, dy);
      const dmUnit = sqrt(
        float(dx).mul(meterPerTexelX).pow(2.0).add(float(dy).mul(meterPerTexelY).pow(2.0)),
      );
      const hR1 = max(decodeTexel(coord.add(dVec.mul(invSize).mul(2.0))), float(0.0)).mul(uExaggeration);
      const hR2 = max(decodeTexel(coord.add(dVec.mul(invSize).mul(7.0))), float(0.0)).mul(uExaggeration);
      const s1 = max(hR1.sub(originH).div(dmUnit.mul(2.0)), float(0.0));
      const s2 = max(hR2.sub(originH).div(dmUnit.mul(7.0)), float(0.0));
      const bestSlope = max(s1, s2);
      const sinHoriz = bestSlope.div(sqrt(float(1.0).add(bestSlope.mul(bestSlope))));
      dirOccSum.addAssign(sinHoriz);
    }
    const avgOcc = dirOccSum.div(8.0);
    const skyVis = clamp(float(1.0).sub(avgOcc.mul(uAmbientOcclusion).mul(1.15)), 0.18, 1.0);

    // 5. Exact render_relief.py Cycles shade with white-clay multi-bounce GI floor & compose_basemap.py normalization
    const sunEnergy = float(4.0);
    const skyEnergy = float(0.42).mul(mix(float(0.70), float(1.30), uAmbientOcclusion));
    const flatRef = sunEnergy.mul(sin(uSunAltRad)).add(skyEnergy);
    const rawShade = sunEnergy
      .mul(ndl)
      .mul(shadowFactor)
      .add(skyEnergy.mul(skyVis).mul(float(0.5).add(normal.y.mul(0.5))));
    const shadeN = clamp(rawShade.div(max(flatRef, float(0.05))), 0.18, 1.65);
    const shadeClassic = pow(shadeN, float(1.35));
    const shadeParch = pow(shadeN, float(1.10));

    // 6. Three curated hypsometric + bathymetric palettes (in sRGB 0..1 space matching compose_basemap.py)
    const hPos = max(hCenter, float(0.0));
    const depth = max(hCenter.negate(), float(0.0));

    // Classic Dark exact 7-stop HYPSO & 5-stop BATHY
    let classicLand = cRgb(50, 56, 43);
    classicLand = mix(classicLand, cRgb(60, 63, 47), clamp(hPos.div(200.0), 0.0, 1.0));
    classicLand = mix(classicLand, cRgb(78, 73, 55), clamp(hPos.sub(200.0).div(400.0), 0.0, 1.0));
    classicLand = mix(classicLand, cRgb(96, 85, 67), clamp(hPos.sub(600.0).div(900.0), 0.0, 1.0));
    classicLand = mix(classicLand, cRgb(114, 102, 88), clamp(hPos.sub(1500.0).div(1500.0), 0.0, 1.0));
    classicLand = mix(classicLand, cRgb(134, 128, 122), clamp(hPos.sub(3000.0).div(1500.0), 0.0, 1.0));
    classicLand = mix(classicLand, cRgb(192, 192, 197), clamp(hPos.sub(4500.0).div(1500.0), 0.0, 1.0));

    let classicOcean = cRgb(29, 46, 63);
    classicOcean = mix(classicOcean, cRgb(26, 42, 59), clamp(depth.div(150.0), 0.0, 1.0));
    classicOcean = mix(classicOcean, cRgb(20, 34, 50), clamp(depth.sub(150.0).div(850.0), 0.0, 1.0));
    classicOcean = mix(classicOcean, cRgb(15, 26, 40), clamp(depth.sub(1000.0).div(3000.0), 0.0, 1.0));
    classicOcean = mix(classicOcean, cRgb(10, 19, 31), clamp(depth.sub(4000.0).div(3000.0), 0.0, 1.0));

    // Parchment Antique (sRGB)
    let parchLand = cRgb(218, 206, 180);
    parchLand = mix(parchLand, cRgb(204, 186, 152), clamp(hPos.div(600.0), 0.0, 1.0));
    parchLand = mix(parchLand, cRgb(182, 158, 122), clamp(hPos.sub(600.0).div(1400.0), 0.0, 1.0));
    parchLand = mix(parchLand, cRgb(156, 134, 108), clamp(hPos.sub(2000.0).div(2200.0), 0.0, 1.0));
    parchLand = mix(parchLand, cRgb(212, 204, 194), clamp(hPos.sub(4200.0).div(1800.0), 0.0, 1.0));

    let parchOcean = cRgb(166, 180, 178);
    parchOcean = mix(parchOcean, cRgb(144, 162, 164), clamp(depth.div(800.0), 0.0, 1.0));
    parchOcean = mix(parchOcean, cRgb(122, 142, 148), clamp(depth.sub(800.0).div(4200.0), 0.0, 1.0));

    // Tactical Slate (sRGB)
    let slateLand = cRgb(46, 52, 58);
    slateLand = mix(slateLand, cRgb(62, 68, 74), clamp(hPos.div(800.0), 0.0, 1.0));
    slateLand = mix(slateLand, cRgb(88, 94, 100), clamp(hPos.sub(800.0).div(1800.0), 0.0, 1.0));
    slateLand = mix(slateLand, cRgb(142, 148, 156), clamp(hPos.sub(2600.0).div(2800.0), 0.0, 1.0));

    let slateOcean = cRgb(20, 30, 44);
    slateOcean = mix(slateOcean, cRgb(14, 22, 34), clamp(depth.div(1000.0), 0.0, 1.0));
    slateOcean = mix(slateOcean, cRgb(8, 14, 24), clamp(depth.sub(1000.0).div(4000.0), 0.0, 1.0));

    const isParch = smoothstep(float(0.5), float(1.5), uStyleId).mul(
      float(1.0).sub(smoothstep(float(1.5), float(2.5), uStyleId)),
    );
    const isSlate = smoothstep(float(1.5), float(2.5), uStyleId);
    const isClassic = float(1.0).sub(clamp(isParch.add(isSlate), 0.0, 1.0));

    const landBase = classicLand.mul(isClassic).add(parchLand.mul(isParch)).add(slateLand.mul(isSlate));
    const seaBase = classicOcean.mul(isClassic).add(parchOcean.mul(isParch)).add(slateOcean.mul(isSlate));
    const shadeApplied = mix(shadeClassic, shadeParch, isParch);
    const landLit = clamp(landBase.mul(shadeApplied), 0.0, 1.0);

    // 7. Underwater 2x bathymetry hillshade (modulates ocean shelves & trenches, leaves lakes smooth)
    const seaL = min(sL.x, float(0.0));
    const seaR = min(sR.x, float(0.0));
    const seaB = min(sB.x, float(0.0));
    const seaT = min(sT.x, float(0.0));
    const seaGx = seaR.sub(seaL).div(meterPerTexelX);
    const seaGy = seaT.sub(seaB).div(meterPerTexelY);
    const seaNormal = normalize(vec3(seaGx.negate(), float(1.0), seaGy));
    const seaNdl = clamp(dot(seaNormal, normalize(vec3(float(-0.579), float(0.5736), float(-0.579)))), 0.0, 1.0);
    const bathyMod = clamp(float(1.0).add(float(0.4).mul(seaNdl.div(0.5736).sub(1.0))), 0.85, 1.15);
    const seaModScale = smoothstep(float(5.0), float(40.0), depth);
    const seaLit = seaBase.mul(mix(float(1.0), bathyMod, seaModScale));

    // Blend land vs water using Crisp Anti-Aliased Vector Water/Land Mask
    const rgb: Node = mix(seaLit, landLit, landMask);

    // 8. Exact compose_basemap.py 3-step cinematic grading (desat 0.85 + filmic tone curve 1.6 + cool shadow lift)
    const lum = rgb.x.add(rgb.y).add(rgb.z).div(3.0);
    const desat: Node = mix(vec3(lum), rgb, mix(float(0.85), float(0.95), isParch));
    const filmic: Node = vec3(1.0).sub(exp(desat.mul(-1.6))).div(float(1.0 - Math.exp(-1.6)));
    const graded: Node = mix(filmic, desat, isParch.mul(0.55));
    const blueLift = float(4.0 / 255.0).mul(float(1.0).sub(lum)).mul(float(1.0).sub(isParch));
    const srgbOut = clamp(vec3(graded.x, graded.y, graded.z.add(blueLift)), 0.0, 1.0);

    // Convert final sRGB 0..1 to Linear RGB for Three.js WebGPURenderer output encoding
    return pow(srgbOut, vec3(2.2));
  })();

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

/**
 * Renders a pre-baked Blender Cycles basemap (WebP/JPG/PNG) directly on the LAEA terrain plane.
 * Preserves 100% Cycles path-traced lighting while keeping instant style tint switching.
 */
export function createBakedBasemapShader(
  image: ImageBitmap,
  initialStyle: StylePreset,
): TerrainUniformHandle {
  const tex = new Texture(image);
  tex.flipY = false;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.anisotropy = 8;
  tex.needsUpdate = true;

  const uStyleId = uniform(STYLE_TO_ID[initialStyle]);
  const material = new MeshBasicNodeMaterial();

  material.colorNode = Fn(() => {
    // PlaneGeometry rotated -PI/2 around X has uv.y=1 at North (-Z) and uv.y=0 at South (+Z).
    // Standard image row 0 is North (top), so sample with (u, 1 - v) when flipY=false.
    const sampleUV = vec2(uv().x, float(1.0).sub(uv().y));
    const linearRgb: Node = texture(tex, sampleUV).rgb;

    const isParch = smoothstep(float(0.5), float(1.5), uStyleId).mul(
      float(1.0).sub(smoothstep(float(1.5), float(2.5), uStyleId)),
    );
    const isSlate = smoothstep(float(1.5), float(2.5), uStyleId);

    // Classic dark: 100% original Cycles basemap untouched.
    // Parchment / Slate: gentle non-destructive grading preserving Cycles GI detail.
    const lum = linearRgb.x.mul(0.2126).add(linearRgb.y.mul(0.7152)).add(linearRgb.z.mul(0.0722));
    const parchRgb = clamp(
      mix(vec3(lum), linearRgb, float(0.45)).mul(vec3(2.35, 2.08, 1.65)).add(vec3(0.18, 0.14, 0.09)),
      0.0,
      1.0,
    );
    const slateRgb = clamp(
      mix(vec3(lum), linearRgb, float(0.35)).mul(vec3(0.86, 0.94, 1.08)),
      0.0,
      1.0,
    );

    const out1 = mix(linearRgb, parchRgb, isParch);
    return mix(out1, slateRgb, isSlate);
  })();

  return {
    material,
    texture: tex,
    setLighting() {
      // Lighting is baked into the Cycles texture.
    },
    setStyle(style) {
      uStyleId.value = STYLE_TO_ID[style];
    },
    setElevationParams() {
      // Flat baked Cycles basemap (2D).
    },
    dispose() {
      material.dispose();
      tex.dispose();
      image.close();
    },
  };
}
