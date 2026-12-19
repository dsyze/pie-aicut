import * as THREE from "three";
import {
  getScene3DStudioPresetMeta,
  type Scene3DPostProcess,
  type Scene3DStudioPreset,
} from "@mappie/schema";

export type CameraEaseName =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "easeInOutCubic"
  | "easeOutExpo";

export function evaluateCameraEase(name: CameraEaseName | undefined, tRaw: number): number {
  const t = Math.max(0, Math.min(1, tRaw));
  switch (name) {
    case "easeIn":
      return t * t;
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeInOut":
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    case "easeInOutCubic":
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case "easeOutExpo":
      return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
    case "linear":
    default:
      return t;
  }
}

export interface CameraOrbitOpts {
  target?: [number, number, number];
  radius: number;
  azimuthDeg: number;
  elevationDeg: number;
  rollDeg?: number;
}

export interface CameraDollyOpts {
  from: [number, number, number];
  to: [number, number, number];
  target?: [number, number, number];
  progress: number;
  ease?: CameraEaseName;
}

export interface CameraCraneOpts {
  target?: [number, number, number];
  radius: number;
  azimuthDeg: number;
  fromY: number;
  toY: number;
  progress: number;
  ease?: CameraEaseName;
}

export interface CameraRigHelper {
  readonly camera: THREE.PerspectiveCamera;
  orbit(opts: CameraOrbitOpts): void;
  dolly(opts: CameraDollyOpts): void;
  crane(opts: CameraCraneOpts): void;
  lookAt(x: number, y: number, z: number): void;
  ease(name: CameraEaseName, t: number): number;
}

export function createCameraRig(camera: THREE.PerspectiveCamera): CameraRigHelper {
  return {
    camera,
    ease(name, t) {
      return evaluateCameraEase(name, t);
    },
    lookAt(x, y, z) {
      camera.lookAt(x, y, z);
    },
    orbit({ target = [0, 0, 0], radius, azimuthDeg, elevationDeg, rollDeg = 0 }) {
      const r = Math.max(0.01, radius);
      const az = (azimuthDeg * Math.PI) / 180;
      const el = (Math.max(-85, Math.min(85, elevationDeg)) * Math.PI) / 180;
      const cosEl = Math.cos(el);
      const x = target[0] + r * cosEl * Math.sin(az);
      const y = target[1] + r * Math.sin(el);
      const z = target[2] + r * cosEl * Math.cos(az);
      camera.position.set(x, y, z);
      camera.up.set(0, 1, 0);
      camera.lookAt(target[0], target[1], target[2]);
      if (rollDeg !== 0) {
        camera.rotateZ((rollDeg * Math.PI) / 180);
      }
    },
    dolly({ from, to, target = [0, 0, 0], progress, ease = "easeInOutCubic" }) {
      const k = evaluateCameraEase(ease, progress);
      camera.position.set(
        from[0] + (to[0] - from[0]) * k,
        from[1] + (to[1] - from[1]) * k,
        from[2] + (to[2] - from[2]) * k,
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(target[0], target[1], target[2]);
    },
    crane({ target = [0, 0, 0], radius, azimuthDeg, fromY, toY, progress, ease = "easeInOutCubic" }) {
      const k = evaluateCameraEase(ease, progress);
      const az = (azimuthDeg * Math.PI) / 180;
      const y = fromY + (toY - fromY) * k;
      camera.position.set(
        target[0] + radius * Math.sin(az),
        y,
        target[2] + radius * Math.cos(az),
      );
      camera.up.set(0, 1, 0);
      camera.lookAt(target[0], target[1], target[2]);
    },
  };
}

export interface StudioRigHandle {
  preset: Scene3DStudioPreset;
  group: THREE.Group;
  defaultBackground: string;
  defaultPost: Required<Scene3DPostProcess>;
  floor: THREE.Mesh | null;
  lights: {
    hemi: THREE.HemisphereLight | null;
    key: THREE.DirectionalLight | null;
    fill: THREE.DirectionalLight | null;
    rim: THREE.DirectionalLight | null;
  };
  setBackground(colorOrTransparent: string): void;
  setFog(color: string, density: number): void;
  setKeyColor(hex: string): void;
  setKeyIntensity(intensity: number): void;
  setRimColor(hex: string): void;
  setRimIntensity(intensity: number): void;
  setFloorVisible(visible: boolean): void;
  dispose(): void;
}

function makeLightPanel(
  color: number,
  intensity: number,
  w: number,
  h: number,
  pos: [number, number, number],
  lookTarget: [number, number, number] = [0, 0, 0],
): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(intensity),
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.lookAt(lookTarget[0], lookTarget[1], lookTarget[2]);
  return mesh;
}

/**
 * Offline procedural PMREM softbox environment generator (no external HDR fetch required).
 */
export function buildStudioEnvironmentTexture(
  renderer: THREE.WebGLRenderer,
  preset: Scene3DStudioPreset,
): THREE.Texture | null {
  if (preset === "none") return null;
  const envScene = new THREE.Scene();
  const roomMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: 0x0b0e14 });
  const room = new THREE.Mesh(new THREE.BoxGeometry(24, 16, 24), roomMat);

  if (preset === "studio-softbox") {
    roomMat.color.setHex(0x131722);
    envScene.add(room);
    envScene.add(makeLightPanel(0xffffff, 3.2, 9, 5, [0, 7.2, 1.5]));
    envScene.add(makeLightPanel(0xdbeafe, 2.4, 6, 8, [-9, 2.5, 4]));
    envScene.add(makeLightPanel(0xfff1dc, 2.0, 5, 6, [8.5, 2.0, -3]));
    envScene.add(makeLightPanel(0x94a3b8, 0.9, 10, 4, [0, -6.5, 0]));
  } else if (preset === "golden-rim") {
    roomMat.color.setHex(0x140e12);
    envScene.add(room);
    envScene.add(makeLightPanel(0xffcb80, 4.0, 7, 5, [7.5, 3.5, -5.5]));
    envScene.add(makeLightPanel(0xff9f50, 2.2, 6, 4, [-2, 6.8, -3]));
    envScene.add(makeLightPanel(0x74a9ff, 2.2, 7, 7, [-8.5, 2.0, 5]));
    envScene.add(makeLightPanel(0x2a1f24, 0.6, 10, 4, [0, -6.5, 0]));
  } else if (preset === "cyber-dark") {
    roomMat.color.setHex(0x060a14);
    envScene.add(room);
    envScene.add(makeLightPanel(0x22f3d6, 4.2, 2.2, 9, [-8.5, 2.5, -2]));
    envScene.add(makeLightPanel(0xf43f9b, 3.8, 2.2, 9, [8.5, 2.5, -2]));
    envScene.add(makeLightPanel(0xe2e8f0, 2.4, 7, 1.4, [0, 7.2, 2]));
    envScene.add(makeLightPanel(0x0ea5e9, 1.4, 8, 2, [0, -6.0, 3]));
  } else {
    // minimal-daylight
    roomMat.color.setHex(0xdce3ec);
    envScene.add(room);
    envScene.add(makeLightPanel(0xffffff, 2.6, 12, 8, [0, 7.2, 0]));
    envScene.add(makeLightPanel(0xf8fafc, 1.8, 9, 6, [-9, 3, 4]));
    envScene.add(makeLightPanel(0xfff7eb, 1.5, 8, 6, [9, 3, 3]));
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();

  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      const mat = obj.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    }
  });
  return rt.texture;
}

export function resolveEffectiveBackground(
  preset: Scene3DStudioPreset,
  explicitBg: string | undefined,
): string {
  const trimmed = explicitBg?.trim();
  if (trimmed) return trimmed;
  return getScene3DStudioPresetMeta(preset).defaultBackground;
}

export function resolveEffectivePost(
  preset: Scene3DStudioPreset,
  override: Scene3DPostProcess | undefined,
): Required<Scene3DPostProcess> {
  const base = getScene3DStudioPresetMeta(preset).defaultPost;
  return {
    bloom: override?.bloom ?? base.bloom,
    bloomStrength: override?.bloomStrength ?? base.bloomStrength,
    bloomRadius: override?.bloomRadius ?? base.bloomRadius,
    bloomThreshold: override?.bloomThreshold ?? base.bloomThreshold,
    vignette: override?.vignette ?? base.vignette,
    exposure: override?.exposure ?? base.exposure,
    toneMapping: override?.toneMapping ?? base.toneMapping,
  };
}

export function applyStudioPreset(
  scene: THREE.Scene,
  preset: Scene3DStudioPreset,
  opts?: { background?: string; envTexture?: THREE.Texture | null },
): StudioRigHandle {
  const meta = getScene3DStudioPresetMeta(preset);
  const group = new THREE.Group();
  group.name = `__studio_rig_${preset}`;
  const disposables: Array<{ dispose(): void }> = [];

  let hemi: THREE.HemisphereLight | null = null;
  let key: THREE.DirectionalLight | null = null;
  let fill: THREE.DirectionalLight | null = null;
  let rim: THREE.DirectionalLight | null = null;
  let floor: THREE.Mesh | null = null;

  const setBackground = (bg: string) => {
    if (bg.toLowerCase() === "transparent") {
      scene.background = null;
      scene.fog = null;
    } else {
      try {
        scene.background = new THREE.Color(bg);
      } catch {
        scene.background = new THREE.Color(meta.defaultBackground);
      }
    }
  };

  const initBg = resolveEffectiveBackground(preset, opts?.background);
  const isTransparent = initBg.toLowerCase() === "transparent";
  setBackground(initBg);

  if (opts?.envTexture) {
    scene.environment = opts.envTexture;
  }

  if (preset !== "none") {
    const cfg =
      preset === "studio-softbox"
        ? {
            hemiSky: 0xdbeafe,
            hemiGround: 0x1e2430,
            hemiInt: 0.65,
            keyColor: 0xfff8ee,
            keyInt: 2.35,
            keyPos: [5.5, 8.0, 5.5] as [number, number, number],
            fillColor: 0xaecbff,
            fillInt: 0.9,
            fillPos: [-6.0, 3.5, 4.0] as [number, number, number],
            rimColor: 0xd8e8ff,
            rimInt: 1.5,
            rimPos: [-3.5, 5.0, -6.5] as [number, number, number],
            floorColor: 0x141923,
            floorRough: 0.42,
            floorMetal: 0.2,
            fogColor: 0x0d1118,
            fogDensity: 0.032,
          }
        : preset === "golden-rim"
          ? {
              hemiSky: 0xffd2a1,
              hemiGround: 0x1d1620,
              hemiInt: 0.55,
              keyColor: 0xffbf72,
              keyInt: 2.8,
              keyPos: [6.0, 5.5, 3.8] as [number, number, number],
              fillColor: 0x6ea8ff,
              fillInt: 0.95,
              fillPos: [-6.0, 3.2, 4.5] as [number, number, number],
              rimColor: 0xff9f45,
              rimInt: 2.2,
              rimPos: [-4.5, 4.2, -6.0] as [number, number, number],
              floorColor: 0x171218,
              floorRough: 0.36,
              floorMetal: 0.28,
              fogColor: 0x100c10,
              fogDensity: 0.034,
            }
          : preset === "cyber-dark"
            ? {
                hemiSky: 0x2dd4bf,
                hemiGround: 0x0b0f1c,
                hemiInt: 0.48,
                keyColor: 0x67f8e0,
                keyInt: 2.2,
                keyPos: [-5.5, 6.0, 4.5] as [number, number, number],
                fillColor: 0x60a5fa,
                fillInt: 0.95,
                fillPos: [5.0, 3.0, 5.0] as [number, number, number],
                rimColor: 0xf43f9b,
                rimInt: 2.5,
                rimPos: [5.5, 4.5, -5.5] as [number, number, number],
                floorColor: 0x090e1a,
                floorRough: 0.24,
                floorMetal: 0.45,
                fogColor: 0x060912,
                fogDensity: 0.036,
              }
            : {
                // minimal-daylight
                hemiSky: 0xffffff,
                hemiGround: 0xcbd5e1,
                hemiInt: 1.05,
                keyColor: 0xffffff,
                keyInt: 1.85,
                keyPos: [6.0, 9.0, 6.0] as [number, number, number],
                fillColor: 0xe2e8f0,
                fillInt: 0.85,
                fillPos: [-6.0, 4.0, 4.5] as [number, number, number],
                rimColor: 0xffffff,
                rimInt: 0.9,
                rimPos: [-3.0, 5.0, -6.5] as [number, number, number],
                floorColor: 0xe8ecf2,
                floorRough: 0.72,
                floorMetal: 0.04,
                fogColor: 0xe8ecf2,
                fogDensity: 0.022,
              };

    hemi = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiInt);
    group.add(hemi);

    key = new THREE.DirectionalLight(cfg.keyColor, cfg.keyInt);
    key.position.set(...cfg.keyPos);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 35;
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.bias = -0.0005;
    key.shadow.radius = 3;
    group.add(key);

    fill = new THREE.DirectionalLight(cfg.fillColor, cfg.fillInt);
    fill.position.set(...cfg.fillPos);
    group.add(fill);

    rim = new THREE.DirectionalLight(cfg.rimColor, cfg.rimInt);
    rim.position.set(...cfg.rimPos);
    group.add(rim);

    const floorGeo = new THREE.CircleGeometry(28, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = isTransparent
      ? new THREE.ShadowMaterial({ opacity: 0.28 })
      : new THREE.MeshStandardMaterial({
          color: cfg.floorColor,
          roughness: cfg.floorRough,
          metalness: cfg.floorMetal,
        });
    disposables.push(floorGeo, floorMat);
    floor = new THREE.Mesh(floorGeo, floorMat);
    floor.position.y = 0;
    floor.receiveShadow = true;
    floor.name = "__studio_floor";
    group.add(floor);

    if (!isTransparent) {
      scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    }
  }

  scene.add(group);

  return {
    preset,
    group,
    defaultBackground: meta.defaultBackground,
    defaultPost: { ...meta.defaultPost },
    floor,
    lights: { hemi, key, fill, rim },
    setBackground,
    setFog(color, density) {
      if (density <= 0) scene.fog = null;
      else scene.fog = new THREE.FogExp2(color, density);
    },
    setKeyColor(hex) {
      if (key) key.color.set(hex);
    },
    setKeyIntensity(intensity) {
      if (key) key.intensity = intensity;
    },
    setRimColor(hex) {
      if (rim) rim.color.set(hex);
    },
    setRimIntensity(intensity) {
      if (rim) rim.intensity = intensity;
    },
    setFloorVisible(visible) {
      if (floor) floor.visible = visible;
    },
    dispose() {
      scene.remove(group);
      for (const d of disposables) d.dispose();
    },
  };
}
