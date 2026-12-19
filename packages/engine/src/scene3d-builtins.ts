/**
 * Built-in starter 3D ESM scripts showcasing the Pie AICut `scene3d` deterministic contract.
 * Users and AI agents can pick any of these in one click or copy them as a starting point.
 */

export const HERO_SHOWCASE_SOURCE = `import * as THREE from "three";

export const meta = {
  title: "Hero Showcase",
  params: {
    accentColor: { type: "color", label: "主色 / Accent", default: "#4de2c4" },
    secondaryColor: { type: "color", label: "辅色 / Rim", default: "#7c9cff" },
    speed: { type: "number", label: "转速 / Speed", default: 0.7, min: 0, max: 3, step: 0.05 },
    metalness: { type: "number", label: "金属度 / Metal", default: 0.9, min: 0, max: 1, step: 0.02 },
    roughness: { type: "number", label: "粗糙度 / Rough", default: 0.18, min: 0.02, max: 1, step: 0.02 },
    ringCount: { type: "number", label: "光环数 / Rings", default: 2, min: 0, max: 4, step: 1 },
    cameraDistance: { type: "number", label: "镜头距离 / Dist", default: 6.2, min: 2.5, max: 14, step: 0.1 },
    cameraElevation: { type: "number", label: "俯角 / Elev", default: 18, min: -10, max: 65, step: 1 },
    floorVisible: { type: "boolean", label: "显示地面 / Floor", default: true },
  },
};

export function init(ctx) {
  const { scene } = ctx;

  const knotGeo = new THREE.TorusKnotGeometry(1.02, 0.28, 180, 28, 2, 3);
  const knotMat = new THREE.MeshPhysicalMaterial({
    color: "#e6edf8",
    metalness: 0.9,
    roughness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    reflectivity: 1.0,
  });
  const knot = new THREE.Mesh(knotGeo, knotMat);
  knot.position.set(0, 1.85, 0);
  knot.castShadow = true;
  knot.receiveShadow = true;
  scene.add(knot);

  const ringGroup = new THREE.Group();
  ringGroup.position.set(0, 1.85, 0);
  const rings = [];
  for (let i = 0; i < 4; i++) {
    const r = 1.85 + i * 0.34;
    const mat = new THREE.MeshStandardMaterial({
      color: i % 2 === 0 ? "#4de2c4" : "#7c9cff",
      emissive: i % 2 === 0 ? "#4de2c4" : "#7c9cff",
      emissiveIntensity: i % 2 === 0 ? 1.15 : 0.75,
      metalness: 0.6,
      roughness: 0.25,
    });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022 + i * 0.004, 16, 128), mat);
    mesh.rotation.x = Math.PI * (0.36 + i * 0.14);
    mesh.rotation.y = i * 0.7;
    ringGroup.add(mesh);
    rings.push({ mesh, mat, baseTiltX: mesh.rotation.x, baseTiltY: mesh.rotation.y });
  }
  scene.add(ringGroup);

  const count = 90;
  const positions = new Float32Array(count * 3);
  const basePos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = i * 2.3999632;
    const rad = 2.1 + ((i * 37) % 100) / 36;
    const y = 0.5 + ((i * 53) % 100) / 28;
    basePos[i * 3] = Math.cos(a) * rad;
    basePos[i * 3 + 1] = y;
    basePos[i * 3 + 2] = Math.sin(a) * rad;
    positions[i * 3] = basePos[i * 3];
    positions[i * 3 + 1] = basePos[i * 3 + 1];
    positions[i * 3 + 2] = basePos[i * 3 + 2];
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const pMat = new THREE.PointsMaterial({
    color: "#9ef6e4",
    size: 0.06,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
  });
  const dust = new THREE.Points(pGeo, pMat);
  scene.add(dust);

  return { knot, knotMat, rings, dust, pGeo, pMat, basePos, count };
}

export function update(ctx) {
  const { state, params, timeSec, progress, cameraRig, studio } = ctx;
  const speed = Number(params.speed ?? 0.7);
  const ringCount = Math.round(Number(params.ringCount ?? 2));
  const accent = String(params.accentColor ?? "#4de2c4");
  const secondary = String(params.secondaryColor ?? "#7c9cff");
  const dist = Number(params.cameraDistance ?? 6.2);
  const elev = Number(params.cameraElevation ?? 18);

  if (studio) {
    studio.setFloorVisible(Boolean(params.floorVisible ?? true));
    studio.setRimColor(accent);
  }

  state.knotMat.metalness = Number(params.metalness ?? 0.9);
  state.knotMat.roughness = Number(params.roughness ?? 0.18);
  state.knot.rotation.y = timeSec * speed * 0.75;
  state.knot.rotation.x = Math.sin(timeSec * speed * 0.45) * 0.24;
  state.knot.position.y = 1.85 + Math.sin(timeSec * speed * 1.1) * 0.12;

  for (let i = 0; i < state.rings.length; i++) {
    const r = state.rings[i];
    r.mesh.visible = i < ringCount;
    const c = i % 2 === 0 ? accent : secondary;
    r.mat.color.set(c);
    r.mat.emissive.set(c);
    const dir = i % 2 === 0 ? 1 : -1;
    r.mesh.rotation.z = timeSec * speed * (0.4 + i * 0.18) * dir;
    r.mesh.rotation.x = r.baseTiltX + Math.sin(timeSec * 0.5 + i) * 0.12;
  }

  const posAttr = state.pGeo.getAttribute("position");
  for (let i = 0; i < state.count; i++) {
    const bx = state.basePos[i * 3];
    const by = state.basePos[i * 3 + 1];
    const bz = state.basePos[i * 3 + 2];
    const angle = timeSec * speed * 0.16;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    posAttr.setXYZ(i, bx * c - bz * s, by + Math.sin(timeSec * 0.8 + i) * 0.14, bx * s + bz * c);
  }
  posAttr.needsUpdate = true;
  state.pMat.color.set(accent);

  const dollyFactor = 1.12 - cameraRig.ease("easeOutExpo", Math.min(1, progress * 1.3)) * 0.14;
  cameraRig.orbit({
    target: [0, 1.72, 0],
    radius: dist * dollyFactor,
    azimuthDeg: -26 + timeSec * speed * 14,
    elevationDeg: elev,
  });
}
`;

export const PRODUCT_TURNTABLE_SOURCE = `import * as THREE from "three";

export const meta = {
  title: "Product Turntable",
  params: {
    turntableSpeed: { type: "number", label: "旋转速度 / Spin", default: 28, min: -120, max: 120, step: 2 },
    startAngleDeg: { type: "number", label: "起始角度 / Angle", default: -28, min: -180, max: 180, step: 1 },
    cameraDistance: { type: "number", label: "镜头距离 / Dist", default: 5.4, min: 2, max: 15, step: 0.1 },
    cameraElevation: { type: "number", label: "俯角 / Elev", default: 16, min: -10, max: 70, step: 1 },
    modelScale: { type: "number", label: "模型缩放 / Scale", default: 1.0, min: 0.2, max: 3, step: 0.05 },
    floatAmp: { type: "number", label: "悬浮幅度 / Float", default: 0.08, min: 0, max: 0.5, step: 0.01 },
    floorVisible: { type: "boolean", label: "显示地面 / Floor", default: true },
    keyIntensity: { type: "number", label: "主光强度 / Key", default: 2.6, min: 0, max: 5, step: 0.1 },
    rimColor: { type: "color", label: "轮廓光色 / Rim", default: "#ffbd72" },
    playAnimation: { type: "boolean", label: "播放模型动画 / Anim", default: true },
  },
};

export async function init(ctx) {
  const { scene, defaultModel, loadModel } = ctx;
  const stage = new THREE.Group();
  stage.position.set(0, 0, 0);
  scene.add(stage);

  const plinthGeo = new THREE.CylinderGeometry(1.65, 1.82, 0.22, 64);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: "#1b1f29",
    metalness: 0.45,
    roughness: 0.3,
  });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.y = 0.11;
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  stage.add(plinth);

  const trimGeo = new THREE.TorusGeometry(1.66, 0.015, 12, 96);
  const trimMat = new THREE.MeshStandardMaterial({
    color: "#ffbd72",
    emissive: "#ffbd72",
    emissiveIntensity: 0.8,
    metalness: 0.7,
    roughness: 0.2,
  });
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.rotation.x = Math.PI / 2;
  trim.position.y = 0.22;
  stage.add(trim);

  const holder = new THREE.Group();
  holder.position.y = 0.24;
  stage.add(holder);

  let loaded = null;
  if (defaultModel) {
    loaded = await loadModel(defaultModel, { normalizeSize: 2.2, groundY: 0 });
    holder.add(loaded.root);
  } else {
    // Sleek fallback exhibition sculpture when no .glb is attached yet
    const baseMat = new THREE.MeshPhysicalMaterial({
      color: "#d9e2ec",
      metalness: 0.88,
      roughness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), baseMat);
    core.position.y = 1.25;
    core.castShadow = true;
    core.receiveShadow = true;
    holder.add(core);

    const halo = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.032, 16, 80), trimMat);
    halo.position.y = 1.25;
    halo.rotation.x = Math.PI * 0.42;
    holder.add(halo);
  }

  return { stage, holder, trimMat, loaded };
}

export function update(ctx) {
  const { state, params, timeSec, cameraRig, studio } = ctx;
  const speed = Number(params.turntableSpeed ?? 28);
  const startDeg = Number(params.startAngleDeg ?? -28);
  const modelScale = Number(params.modelScale ?? 1.0);
  const floatAmp = Number(params.floatAmp ?? 0.08);
  const rimColor = String(params.rimColor ?? "#ffbd72");

  state.holder.scale.setScalar(modelScale);
  state.holder.rotation.y = ((startDeg + timeSec * speed) * Math.PI) / 180;
  state.holder.position.y = 0.24 + Math.sin(timeSec * 1.4) * floatAmp;
  state.trimMat.color.set(rimColor);
  state.trimMat.emissive.set(rimColor);

  if (state.loaded && params.playAnimation !== false) {
    state.loaded.setAnimationTime(timeSec);
  }

  if (studio) {
    studio.setFloorVisible(Boolean(params.floorVisible ?? true));
    studio.setKeyIntensity(Number(params.keyIntensity ?? 2.6));
    studio.setRimColor(rimColor);
  }

  cameraRig.orbit({
    target: [0, 1.15, 0],
    radius: Number(params.cameraDistance ?? 5.4),
    azimuthDeg: 0,
    elevationDeg: Number(params.cameraElevation ?? 16),
  });
}
`;

export const DATA_SCULPTURE_SOURCE = `import * as THREE from "three";

export const meta = {
  title: "Data Sculpture",
  params: {
    barCount: { type: "number", label: "柱体数量 / Bars", default: 12, min: 4, max: 20, step: 1 },
    accentColor: { type: "color", label: "高亮色 / Accent", default: "#36f1cd" },
    baseColor: { type: "color", label: "柱体色 / Base", default: "#1e293b" },
    revealSpeed: { type: "number", label: "动效速率 / Speed", default: 1.0, min: 0.2, max: 3, step: 0.1 },
    cameraOrbitDeg: { type: "number", label: "环绕角 / Orbit", default: 34, min: -120, max: 120, step: 1 },
    cameraElevation: { type: "number", label: "俯角 / Elev", default: 24, min: 5, max: 65, step: 1 },
    floorVisible: { type: "boolean", label: "显示地面 / Floor", default: true },
  },
};

const MAX_BARS = 20;

export function init(ctx) {
  const { scene } = ctx;
  const group = new THREE.Group();
  scene.add(group);

  const barGeo = new THREE.BoxGeometry(0.28, 1, 0.28);
  barGeo.translate(0, 0.5, 0);
  const capGeo = new THREE.BoxGeometry(0.29, 0.06, 0.29);

  const baseMat = new THREE.MeshStandardMaterial({
    color: "#1e293b",
    metalness: 0.65,
    roughness: 0.25,
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: "#36f1cd",
    emissive: "#36f1cd",
    emissiveIntensity: 1.35,
    metalness: 0.4,
    roughness: 0.18,
  });

  const bars = [];
  for (let i = 0; i < MAX_BARS; i++) {
    const col = new THREE.Group();
    const mesh = new THREE.Mesh(barGeo, baseMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const cap = new THREE.Mesh(capGeo, capMat);
    col.add(mesh, cap);
    group.add(col);
    bars.push({ col, mesh, cap, seed: 0.55 + Math.abs(Math.sin(i * 1.17)) * 2.1 });
  }

  return { bars, baseMat, capMat };
}

export function update(ctx) {
  const { state, params, timeSec, progress, cameraRig, studio } = ctx;
  const count = Math.max(4, Math.min(MAX_BARS, Math.round(Number(params.barCount ?? 12))));
  const speed = Number(params.revealSpeed ?? 1.0);
  const accent = String(params.accentColor ?? "#36f1cd");
  const baseColor = String(params.baseColor ?? "#1e293b");
  const orbitDeg = Number(params.cameraOrbitDeg ?? 34);
  const elev = Number(params.cameraElevation ?? 24);

  state.baseMat.color.set(baseColor);
  state.capMat.color.set(accent);
  state.capMat.emissive.set(accent);

  if (studio) {
    studio.setFloorVisible(Boolean(params.floorVisible ?? true));
    studio.setKeyColor(accent);
  }

  const spacing = 0.44;
  const startX = -((count - 1) * spacing) / 2;

  for (let i = 0; i < MAX_BARS; i++) {
    const b = state.bars[i];
    if (i >= count) {
      b.col.visible = false;
      continue;
    }
    b.col.visible = true;
    b.col.position.x = startX + i * spacing;
    const delay = (i / Math.max(1, count - 1)) * 0.35;
    const intro = cameraRig.ease("easeOutExpo", Math.max(0, Math.min(1, (progress * speed * 1.6 - delay) / 0.6)));
    const pulse = 1 + Math.sin(timeSec * speed * 2.0 - i * 0.55) * 0.14;
    const h = Math.max(0.08, b.seed * intro * pulse);
    b.mesh.scale.y = h;
    b.cap.position.y = h + 0.03;
  }

  cameraRig.orbit({
    target: [0, 1.15, 0],
    radius: Math.max(5.2, count * 0.52),
    azimuthDeg: orbitDeg - 12 + progress * 24,
    elevationDeg: elev,
  });
}
`;

export const BUILTIN_SCENE3D_SOURCES: Readonly<Record<string, string>> = {
  "builtin://hero-showcase": HERO_SHOWCASE_SOURCE,
  "builtin://product-turntable": PRODUCT_TURNTABLE_SOURCE,
  "builtin://data-sculpture": DATA_SCULPTURE_SOURCE,
};

export function getBuiltinScene3DSource(uri: string): string | null {
  return BUILTIN_SCENE3D_SOURCES[uri.trim()] ?? null;
}
