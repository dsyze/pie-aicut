import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  AssetParamDefSchema,
  resolveScene3DParams,
  type AnchorContext,
  type CaptionCue,
  type MappieProject,
  type Scene3DClip,
  type Scene3DParamDef,
  type Scene3DParamValue,
  type Scene3DStudioPreset,
  type ThemeTokens,
} from "@mappie/schema";
import { drawFramedMediaSource, evaluateMediaMotion, resolveMediaRect } from "./media-motion.js";
import { getBuiltinScene3DSource } from "./scene3d-builtins.js";
import {
  applyStudioPreset,
  buildStudioEnvironmentTexture,
  createCameraRig,
  resolveEffectiveBackground,
  resolveEffectivePost,
  type CameraRigHelper,
  type StudioRigHandle,
} from "./scene3d-studio.js";
import type { VideoUrlResolver } from "./video-layer.js";

const THREE_GLOBAL_KEY = Symbol.for("pie.scene3d.three");
const MAX_SCENE3D_SCRIPT_BYTES = 512 * 1024;
const MAX_RENDER_EDGE_PX = 2560;
const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;

export interface ActiveScene3DClip {
  clip: Scene3DClip;
  elapsedSec: number;
  durationSec: number;
  clipStartSec: number;
  sceneDurationSec: number;
  captions: readonly CaptionCue[];
  leadSec: number;
  anchorCtx?: AnchorContext;
}

export interface RenderedScene3DBounds {
  id: string;
  label: string;
  layout: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  warning?: { code: string; message: string };
}

export interface LoadedModelOptions {
  normalizeSize?: number;
  groundY?: number;
  centerXZ?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface LoadedModelHandle {
  root: THREE.Object3D;
  size: THREE.Vector3;
  center: THREE.Vector3;
  animations: string[];
  mixer: THREE.AnimationMixer | null;
  setAnimationTime(timeSec: number, opts?: { clipIndex?: number; clipName?: string; speed?: number; loop?: boolean }): void;
}

export interface Scene3DInitContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  cameraRig: CameraRigHelper;
  studio: StudioRigHandle | null;
  params: Record<string, Scene3DParamValue>;
  assets: Record<string, string>;
  defaultModel: string | null;
  durationSec: number;
  width: number;
  height: number;
  theme?: ThemeTokens;
  loadModel(pathOrKey: string, opts?: LoadedModelOptions): Promise<LoadedModelHandle>;
  loadTexture(pathOrKey: string): Promise<THREE.Texture>;
}

export interface Scene3DUpdateContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  cameraRig: CameraRigHelper;
  studio: StudioRigHandle | null;
  state: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  params: Record<string, Scene3DParamValue>;
  timeSec: number;
  progress: number;
  durationSec: number;
  width: number;
  height: number;
  theme?: ThemeTokens;
}

export interface Scene3DCompiledModule {
  meta?: {
    title?: string;
    description?: string;
    params?: Record<string, Scene3DParamDef>;
  };
  paramsSchema?: Record<string, Scene3DParamDef>;
  init?: (ctx: Scene3DInitContext) => unknown | Promise<unknown>;
  update?: (ctx: Scene3DUpdateContext) => void;
  dispose?: (state: any, scene: THREE.Scene) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface Scene3DClipInspection {
  status: "loading" | "ready" | "error";
  sourceKind: "builtin" | "file" | "inline" | "model-default";
  paramsSchema: Record<string, Scene3DParamDef>;
  resolvedParams: Record<string, Scene3DParamValue>;
  studio: Scene3DStudioPreset;
  error?: { code: string; message: string };
  warnings?: string[];
  modelAnimations: string[];
}

export type Scene3DModuleLoader = (transformedSource: string, debugName: string) => Promise<unknown>;

export interface Scene3DTransformResult {
  ok: true;
  code: string;
}
export interface Scene3DTransformError {
  ok: false;
  code: string;
  message: string;
}

function installThreeGlobal(): void {
  const g = globalThis as Record<PropertyKey, unknown>;
  if (!g[THREE_GLOBAL_KEY]) {
    g[THREE_GLOBAL_KEY] = THREE;
  }
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Pure static source normalizer for `scene3d` ESM modules:
 * - Caps script size to 512 KB
 * - Rewrites `import * as X from "three"` and `import { ... } from "three"` to use the host-bundled Three.js
 * - Rejects unsupported external imports with a clear diagnostic error
 */
export function transformScene3DModuleSource(rawCode: string): Scene3DTransformResult | Scene3DTransformError {
  if (!rawCode || !rawCode.trim()) {
    return { ok: false, code: "SCENE3D_EMPTY_SCRIPT", message: "3D 场景脚本为空" };
  }
  if (rawCode.length > MAX_SCENE3D_SCRIPT_BYTES) {
    return {
      ok: false,
      code: "SCENE3D_SCRIPT_TOO_LARGE",
      message: `3D 场景脚本超过 ${Math.round(MAX_SCENE3D_SCRIPT_BYTES / 1024)} KB 限制`,
    };
  }

  let transformed = rawCode;
  const headerBindings: string[] = [];
  let hasThreeBinding = false;
  const threeRef = "globalThis[Symbol.for(\"pie.scene3d.three\")]";

  // Rewrite `import * as THREE from "three";`
  transformed = transformed.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+["']three["']\s*;?\s*$/gm,
    (_m, ident: string) => {
      hasThreeBinding = true;
      headerBindings.push(`const ${ident} = ${threeRef};`);
      return "";
    },
  );

  // Rewrite `import THREE from "three";`
  transformed = transformed.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+["']three["']\s*;?\s*$/gm,
    (_m, ident: string) => {
      hasThreeBinding = true;
      headerBindings.push(`const ${ident} = ${threeRef};`);
      return "";
    },
  );

  // Rewrite `import { Mesh, BoxGeometry as Box } from "three";`
  transformed = transformed.replace(
    /^\s*import\s+\{([^}]+)\}\s+from\s+["']three["']\s*;?\s*$/gm,
    (_m, specList: string) => {
      hasThreeBinding = true;
      const pairs = specList
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((spec) => {
          const parts = spec.split(/\s+as\s+/);
          const imported = parts[0]!.trim();
          const local = (parts[1] ?? parts[0]!).trim();
          return imported === local ? imported : `${imported}: ${local}`;
        });
      if (pairs.length > 0) {
        headerBindings.push(`const { ${pairs.join(", ")} } = ${threeRef};`);
      }
      return "";
    },
  );

  // Reject any remaining static `import ... from "..."` statements
  const unsupportedImport = transformed.match(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/m);
  if (unsupportedImport) {
    return {
      ok: false,
      code: "SCENE3D_UNSUPPORTED_IMPORT",
      message: `不支持的外部 import: "${unsupportedImport[1]}"（仅内置支持 "three"，外部模型/贴图请用 ctx.loadModel / ctx.loadTexture）`,
    };
  }

  if (hasThreeBinding || headerBindings.length > 0) {
    transformed = `${headerBindings.join("\n")}\n${transformed}`;
  }
  return { ok: true, code: transformed };
}

function validateParamDefs(raw: unknown): {
  schema: Record<string, Scene3DParamDef>;
  warnings: string[];
} {
  const schema: Record<string, Scene3DParamDef> = {};
  const warnings: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { schema, warnings };
  }
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = AssetParamDefSchema.safeParse(val);
    if (parsed.success) {
      schema[key] = parsed.data;
    } else {
      warnings.push(`参数 "${key}" 定义无效，已忽略`);
    }
  }
  return { schema, warnings };
}

/**
 * Accepts named exports (`init`/`setup`, `update`/`render`, `dispose`, `meta`, `paramsSchema`)
 * or a default exported object with the same shape.
 */
export function normalizeScene3DModule(rawMod: unknown): {
  module: Scene3DCompiledModule;
  paramsSchema: Record<string, Scene3DParamDef>;
  warnings: string[];
} {
  const modObj = (rawMod && typeof rawMod === "object" ? rawMod : {}) as Record<string, unknown>;
  const defObj =
    modObj.default && typeof modObj.default === "object"
      ? (modObj.default as Record<string, unknown>)
      : null;

  const pick = <T>(key: string): T | undefined => {
    if (modObj[key] !== undefined) return modObj[key] as T;
    if (defObj && defObj[key] !== undefined) return defObj[key] as T;
    return undefined;
  };

  const meta = pick<Scene3DCompiledModule["meta"]>("meta");
  const rawSchema = pick("paramsSchema") ?? meta?.params;
  const { schema: paramsSchema, warnings } = validateParamDefs(rawSchema);

  const init = pick<Scene3DCompiledModule["init"]>("init") ?? pick<Scene3DCompiledModule["init"]>("setup");
  const update = pick<Scene3DCompiledModule["update"]>("update") ?? pick<Scene3DCompiledModule["update"]>("render");
  const dispose = pick<Scene3DCompiledModule["dispose"]>("dispose");

  return {
    module: {
      meta,
      paramsSchema,
      init: typeof init === "function" ? init : undefined,
      update: typeof update === "function" ? update : undefined,
      dispose: typeof dispose === "function" ? dispose : undefined,
    },
    paramsSchema,
    warnings,
  };
}

function defaultBrowserModuleLoader(transformedSource: string, _debugName: string): Promise<unknown> {
  const blob = new Blob([transformedSource], { type: "text/javascript" });
  const blobUrl = URL.createObjectURL(blob);
  return import(/* @vite-ignore */ blobUrl).finally(() => {
    URL.revokeObjectURL(blobUrl);
  });
}

function resolveFileUrl(file: string, urlResolver: VideoUrlResolver): string {
  if (typeof urlResolver === "function") return urlResolver(file);
  const prefix = urlResolver.replace(/\/+$/, "");
  if (
    file.startsWith("http") ||
    file.startsWith("/") ||
    file.startsWith("blob:") ||
    file.startsWith("data:") ||
    !prefix
  ) {
    return file;
  }
  return `${prefix}/${file}`;
}

interface ClipSlot {
  clipId: string;
  signature: string;
  status: "loading" | "ready" | "error";
  sourceKind: "builtin" | "file" | "inline" | "model-default";
  studioPreset: Scene3DStudioPreset;
  backgroundSpec?: string;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  cameraRig: CameraRigHelper;
  studioRig: StudioRigHandle | null;
  module: Scene3DCompiledModule | null;
  scriptParamsSchema: Record<string, Scene3DParamDef>;
  userState: unknown;
  mixers: THREE.AnimationMixer[];
  modelAnimations: string[];
  disposableTextures: THREE.Texture[];
  error?: { code: string; message: string };
  warnings: string[];
  loadPromise?: Promise<void>;
  epoch: number;
}

const VIGNETTE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0.25 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float strength;
    varying vec2 vUv;
    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      vec2 centered = vUv - vec2(0.5);
      float dist = length(centered) * 1.4142;
      float vig = 1.0 - smoothstep(0.45, 1.15, dist) * clamp(strength, 0.0, 1.0);
      gl_FragColor = vec4(col.rgb * vig, col.a);
    }
  `,
};

function disposeObjectTree(obj: THREE.Object3D, sharedTextures?: ReadonlySet<THREE.Texture | null>): void {
  obj.traverse((child) => {
    const anyChild = child as THREE.Mesh;
    if (anyChild.geometry && typeof anyChild.geometry.dispose === "function") {
      anyChild.geometry.dispose();
    }
    const mat = anyChild.material;
    if (mat) {
      const mats = Array.isArray(mat) ? mat : [mat];
      for (const m of mats) {
        if (m && typeof m.dispose === "function") {
          const rec = m as unknown as Record<string, unknown>;
          for (const key of [
            "map",
            "normalMap",
            "roughnessMap",
            "metalnessMap",
            "emissiveMap",
            "aoMap",
            "alphaMap",
            "envMap",
          ]) {
            const tex = rec[key];
            if (
              tex &&
              typeof (tex as THREE.Texture).dispose === "function" &&
              !sharedTextures?.has(tex as THREE.Texture)
            ) {
              (tex as THREE.Texture).dispose();
            }
          }
          m.dispose();
        }
      }
    }
  });
}

export interface Scene3DLayerManagerOptions {
  onAsyncReady?: () => void;
  onMetadataChange?: () => void;
  moduleLoader?: Scene3DModuleLoader;
}

export class Scene3DLayerManager {
  private slots = new Map<string, ClipSlot>();
  private renderer: THREE.WebGLRenderer | null = null;
  private rendererFailed = false;
  private envTextures = new Map<Scene3DStudioPreset, THREE.Texture | null>();
  private composer: EffectComposer | null = null;
  private composerSize = { w: 0, h: 0 };
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private vignettePass: ShaderPass | null = null;
  private gltfLoader: GLTFLoader | null = null;
  private textureLoader: THREE.TextureLoader | null = null;
  private readonly onAsyncReady?: () => void;
  private onMetadataChange?: () => void;
  private readonly moduleLoader: Scene3DModuleLoader;
  private lastUrlResolver: VideoUrlResolver = "";
  private lastTheme?: ThemeTokens;

  constructor(opts: Scene3DLayerManagerOptions = {}) {
    this.onAsyncReady = opts.onAsyncReady;
    this.onMetadataChange = opts.onMetadataChange;
    this.moduleLoader = opts.moduleLoader ?? defaultBrowserModuleLoader;
    installThreeGlobal();
  }

  setOnMetadataChange(cb?: () => void): void {
    this.onMetadataChange = cb;
  }

  private ensureRenderer(width: number, height: number): THREE.WebGLRenderer | null {
    if (this.rendererFailed || typeof document === "undefined") return null;
    if (!this.renderer) {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(2, width);
        canvas.height = Math.max(2, height);
        const r = new THREE.WebGLRenderer({
          canvas,
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: true,
          powerPreference: "high-performance",
        });
        r.setPixelRatio(1);
        r.shadowMap.enabled = true;
        r.shadowMap.type = THREE.PCFSoftShadowMap;
        r.outputColorSpace = THREE.SRGBColorSpace;
        r.toneMapping = THREE.ACESFilmicToneMapping;
        r.toneMappingExposure = 1.08;
        r.setSize(canvas.width, canvas.height, false);
        this.renderer = r;
      } catch (err) {
        this.rendererFailed = true;
        console.warn("[scene3d] Failed to initialize offscreen WebGLRenderer:", err);
        return null;
      }
    }
    return this.renderer;
  }

  private getEnvTexture(renderer: THREE.WebGLRenderer, preset: Scene3DStudioPreset): THREE.Texture | null {
    if (preset === "none") return null;
    if (this.envTextures.has(preset)) return this.envTextures.get(preset) ?? null;
    try {
      const tex = buildStudioEnvironmentTexture(renderer, preset);
      this.envTextures.set(preset, tex);
      return tex;
    } catch {
      this.envTextures.set(preset, null);
      return null;
    }
  }

  private ensureComposer(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    w: number,
    h: number,
  ): EffectComposer {
    if (!this.composer) {
      const composer = new EffectComposer(renderer);
      const renderPass = new RenderPass(scene, camera);
      const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.45, 0.85);
      const outputPass = new OutputPass();
      const vignettePass = new ShaderPass(VIGNETTE_SHADER);
      composer.addPass(renderPass);
      composer.addPass(bloomPass);
      composer.addPass(outputPass);
      composer.addPass(vignettePass);
      this.composer = composer;
      this.renderPass = renderPass;
      this.bloomPass = bloomPass;
      this.outputPass = outputPass;
      this.vignettePass = vignettePass;
      this.composerSize = { w, h };
    } else if (this.composerSize.w !== w || this.composerSize.h !== h) {
      this.composer.setSize(w, h);
      this.bloomPass?.resolution.set(w, h);
      this.composerSize = { w, h };
    }
    if (this.renderPass) {
      this.renderPass.scene = scene;
      this.renderPass.camera = camera;
    }
    return this.composer;
  }

  private computeClipSignature(clip: Scene3DClip, urlResolver: VideoUrlResolver): {
    signature: string;
    sourceKind: ClipSlot["sourceKind"];
    effectiveScript?: string;
    resolvedModelUrl: string | null;
    resolvedAssets: Record<string, string>;
  } {
    const resolvedAssets: Record<string, string> = {};
    for (const [k, v] of Object.entries(clip.assets ?? {})) {
      resolvedAssets[k] = resolveFileUrl(v, urlResolver);
    }
    const resolvedModelUrl = clip.modelFile ? resolveFileUrl(clip.modelFile, urlResolver) : null;

    let sourceKind: ClipSlot["sourceKind"];
    let scriptSig: string;
    let effectiveScript: string | undefined;

    if (clip.code?.trim()) {
      sourceKind = "inline";
      scriptSig = `inline:${hashString(clip.code)}`;
    } else if (clip.script?.trim()) {
      effectiveScript = clip.script.trim();
      if (effectiveScript.startsWith("builtin://")) {
        sourceKind = "builtin";
        scriptSig = effectiveScript;
      } else {
        sourceKind = "file";
        scriptSig = `file:${resolveFileUrl(effectiveScript, urlResolver)}`;
      }
    } else {
      sourceKind = "model-default";
      effectiveScript = "builtin://product-turntable";
      scriptSig = `model-default:${effectiveScript}`;
    }

    const bgSig = resolveEffectiveBackground(clip.studio, clip.background);
    const sig = [
      scriptSig,
      `studio:${clip.studio}`,
      `bg:${bgSig.toLowerCase() === "transparent" ? "transparent" : "opaque"}`,
      `model:${resolvedModelUrl ?? ""}`,
      `assets:${JSON.stringify(resolvedAssets)}`,
    ].join("|");

    return { signature: sig, sourceKind, effectiveScript, resolvedModelUrl, resolvedAssets };
  }

  private disposeSlot(slot: ClipSlot): void {
    slot.epoch += 1;
    try {
      slot.module?.dispose?.(slot.userState, slot.scene);
    } catch {
      // ignore user dispose errors
    }
    for (const m of slot.mixers) {
      m.stopAllAction();
    }
    slot.mixers = [];
    slot.studioRig?.dispose();
    slot.studioRig = null;
    for (const t of slot.disposableTextures) {
      t.dispose();
    }
    slot.disposableTextures = [];
    disposeObjectTree(slot.scene, new Set(this.envTextures.values()));
    slot.scene.clear();
  }

  private async loadAndInitSlot(
    slot: ClipSlot,
    clip: Scene3DClip,
    effectiveScript: string | undefined,
    resolvedModelUrl: string | null,
    resolvedAssets: Record<string, string>,
    urlResolver: VideoUrlResolver,
    theme?: ThemeTokens,
  ): Promise<void> {
    const epoch = slot.epoch;
    const isStale = () => slot.epoch !== epoch;

    try {
      let rawSource = "";
      if (clip.code?.trim()) {
        rawSource = clip.code;
      } else if (effectiveScript?.startsWith("builtin://")) {
        const builtin = getBuiltinScene3DSource(effectiveScript);
        if (!builtin) {
          throw Object.assign(new Error(`未知的内置 3D 模板: ${effectiveScript}`), {
            code: "SCENE3D_BUILTIN_NOT_FOUND",
          });
        }
        rawSource = builtin;
      } else if (effectiveScript) {
        const scriptUrl = resolveFileUrl(effectiveScript, urlResolver);
        const resp = await fetch(scriptUrl, { cache: "no-store" });
        if (!resp.ok) {
          throw Object.assign(new Error(`无法读取 3D 脚本 (${resp.status}): ${effectiveScript}`), {
            code: "SCENE3D_SCRIPT_FETCH_FAILED",
          });
        }
        rawSource = await resp.text();
      }

      if (isStale()) return;

      const transformed = transformScene3DModuleSource(rawSource);
      if (!transformed.ok) {
        throw Object.assign(new Error(transformed.message), { code: transformed.code });
      }

      installThreeGlobal();
      const rawMod = await this.moduleLoader(transformed.code, clip.script ?? clip.id);
      if (isStale()) return;

      const { module, paramsSchema, warnings } = normalizeScene3DModule(rawMod);
      slot.module = module;
      slot.scriptParamsSchema = paramsSchema;
      slot.warnings = warnings;

      // Setup studio lighting & environment
      const envTex = this.renderer ? this.getEnvTexture(this.renderer, clip.studio) : null;
      slot.studioRig = applyStudioPreset(slot.scene, clip.studio, {
        background: clip.background,
        envTexture: envTex,
      });

      const mergedSchema = { ...paramsSchema, ...(clip.paramsSchema ?? {}) };
      const params = resolveScene3DParams(mergedSchema, clip.params);

      const loadModel = async (pathOrKey: string, opts: LoadedModelOptions = {}): Promise<LoadedModelHandle> => {
        const mapped = resolvedAssets[pathOrKey] ?? pathOrKey;
        const modelUrl =
          /^(https?:|blob:|data:)/i.test(mapped) || mapped.startsWith("/api/media/file")
            ? mapped
            : resolveFileUrl(mapped, urlResolver);
        if (!this.gltfLoader) this.gltfLoader = new GLTFLoader();
        const gltf = await this.gltfLoader.loadAsync(modelUrl);
        const root = gltf.scene || gltf.scenes[0];
        if (!root) {
          throw new Error(`GLTF 模型不包含场景节点: ${pathOrKey}`);
        }
        const wrapper = new THREE.Group();
        wrapper.add(root);

        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        if (opts.centerXZ !== false) {
          root.position.x -= center.x;
          root.position.z -= center.z;
        }
        if (typeof opts.normalizeSize === "number" && opts.normalizeSize > 0) {
          const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
          const s = opts.normalizeSize / maxDim;
          wrapper.scale.setScalar(s);
          wrapper.updateMatrixWorld(true);
        }
        if (typeof opts.groundY === "number") {
          const groundBox = new THREE.Box3().setFromObject(wrapper);
          if (Number.isFinite(groundBox.min.y)) {
            wrapper.position.y += opts.groundY - groundBox.min.y;
          }
        }
        const castShadow = opts.castShadow !== false;
        const receiveShadow = opts.receiveShadow !== false;
        wrapper.traverse((node) => {
          if (node instanceof THREE.Mesh) {
            node.castShadow = castShadow;
            node.receiveShadow = receiveShadow;
          }
        });

        const finalBox = new THREE.Box3().setFromObject(wrapper);
        const finalSize = new THREE.Vector3();
        const finalCenter = new THREE.Vector3();
        finalBox.getSize(finalSize);
        finalBox.getCenter(finalCenter);

        const animNames = gltf.animations.map((a) => a.name);
        let mixer: THREE.AnimationMixer | null = null;
        const actions: THREE.AnimationAction[] = [];
        if (gltf.animations.length > 0) {
          mixer = new THREE.AnimationMixer(root);
          for (const anim of gltf.animations) {
            actions.push(mixer.clipAction(anim));
          }
          if (actions[0]) actions[0].play();
          slot.mixers.push(mixer);
          for (const n of animNames) {
            if (!slot.modelAnimations.includes(n)) slot.modelAnimations.push(n);
          }
        }

        const handle: LoadedModelHandle = {
          root: wrapper,
          size: finalSize,
          center: finalCenter,
          animations: animNames,
          mixer,
          setAnimationTime(timeSec, animOpts) {
            if (!mixer || gltf.animations.length === 0) return;
            const speed = animOpts?.speed ?? 1;
            const targetIdx = animOpts?.clipName
              ? Math.max(0, gltf.animations.findIndex((a) => a.name === animOpts.clipName))
              : Math.max(0, Math.min(gltf.animations.length - 1, animOpts?.clipIndex ?? 0));
            const targetClip = gltf.animations[targetIdx];
            const targetAction = actions[targetIdx];
            if (!targetClip || !targetAction) return;
            for (let i = 0; i < actions.length; i++) {
              const a = actions[i]!;
              if (i === targetIdx) {
                if (!a.isRunning()) a.play();
              } else if (a.isRunning()) {
                a.stop();
              }
            }
            const rawT = Math.max(0, timeSec * speed);
            const dur = Math.max(1e-4, targetClip.duration);
            const evalT = animOpts?.loop === false ? Math.min(dur, rawT) : rawT % dur;
            mixer.setTime(evalT);
          },
        };
        return handle;
      };

      const loadTexture = async (pathOrKey: string): Promise<THREE.Texture> => {
        const mapped = resolvedAssets[pathOrKey] ?? pathOrKey;
        const texUrl =
          /^(https?:|blob:|data:)/i.test(mapped) || mapped.startsWith("/api/media/file")
            ? mapped
            : resolveFileUrl(mapped, urlResolver);
        if (!this.textureLoader) this.textureLoader = new THREE.TextureLoader();
        this.textureLoader.setCrossOrigin("anonymous");
        const tex = await this.textureLoader.loadAsync(texUrl);
        tex.colorSpace = THREE.SRGBColorSpace;
        slot.disposableTextures.push(tex);
        return tex;
      };

      const initCtx: Scene3DInitContext = {
        THREE,
        scene: slot.scene,
        camera: slot.camera,
        cameraRig: slot.cameraRig,
        studio: slot.studioRig,
        params,
        assets: resolvedAssets,
        defaultModel: resolvedModelUrl,
        durationSec: 5,
        width: 1280,
        height: 720,
        theme,
        loadModel,
        loadTexture,
      };

      if (module.init) {
        slot.userState = await module.init(initCtx);
      } else {
        slot.userState = {};
      }
      if (isStale()) return;

      slot.status = "ready";
      slot.error = undefined;
      this.onMetadataChange?.();
      this.onAsyncReady?.();
    } catch (err) {
      if (isStale()) return;
      const errObj = err as { code?: string; message?: string };
      slot.status = "error";
      slot.error = {
        code: typeof errObj?.code === "string" ? errObj.code : "SCENE3D_INIT_ERROR",
        message: errObj?.message ?? String(err),
      };
      this.onMetadataChange?.();
      this.onAsyncReady?.();
    }
  }

  ensureClipSlot(clip: Scene3DClip, urlResolver: VideoUrlResolver = this.lastUrlResolver, theme?: ThemeTokens): ClipSlot {
    const info = this.computeClipSignature(clip, urlResolver);
    const existing = this.slots.get(clip.id);
    if (existing && existing.signature === info.signature) {
      return existing;
    }
    if (existing) {
      this.disposeSlot(existing);
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(clip.fov ?? 40, 16 / 9, 0.05, 500);
    camera.position.set(0, 2, 6);
    camera.lookAt(0, 0, 0);

    const slot: ClipSlot = {
      clipId: clip.id,
      signature: info.signature,
      status: "loading",
      sourceKind: info.sourceKind,
      studioPreset: clip.studio,
      backgroundSpec: clip.background,
      scene,
      camera,
      cameraRig: createCameraRig(camera),
      studioRig: null,
      module: null,
      scriptParamsSchema: {},
      userState: {},
      mixers: [],
      modelAnimations: [],
      disposableTextures: [],
      warnings: [],
      epoch: (existing?.epoch ?? 0) + 1,
    };
    this.slots.set(clip.id, slot);

    slot.loadPromise = this.loadAndInitSlot(
      slot,
      clip,
      info.effectiveScript,
      info.resolvedModelUrl,
      info.resolvedAssets,
      urlResolver,
      theme,
    );
    return slot;
  }

  async preload(
    project: MappieProject,
    urlResolver: VideoUrlResolver = "",
    theme?: ThemeTokens,
  ): Promise<void> {
    this.lastUrlResolver = urlResolver;
    this.lastTheme = theme;
    const clips: Scene3DClip[] = [];
    for (const sc of project.scenes) {
      for (const s3 of sc.scene3dClips ?? []) {
        clips.push(s3);
      }
    }
    const activeIds = new Set(clips.map((c) => c.id));
    for (const [id, slot] of Array.from(this.slots.entries())) {
      if (!activeIds.has(id)) {
        this.disposeSlot(slot);
        this.slots.delete(id);
      }
    }
    if (clips.length === 0) return;

    // Ensure WebGL renderer is created before init so PMREM env textures are available
    this.ensureRenderer(640, 360);

    await Promise.all(
      clips.map((c) => this.ensureClipSlot(c, urlResolver, theme).loadPromise ?? Promise.resolve()),
    );
  }

  async prepareForClips(
    clips: readonly Scene3DClip[],
    urlResolver: VideoUrlResolver = this.lastUrlResolver,
    theme: ThemeTokens | undefined = this.lastTheme,
  ): Promise<void> {
    if (clips.length === 0) return;
    this.lastUrlResolver = urlResolver;
    this.lastTheme = theme;
    this.ensureRenderer(640, 360);
    await Promise.all(
      clips.map((c) => this.ensureClipSlot(c, urlResolver, theme).loadPromise ?? Promise.resolve()),
    );
  }

  invalidateClip(clipId: string): void {
    const slot = this.slots.get(clipId);
    if (!slot) return;
    this.disposeSlot(slot);
    this.slots.delete(clipId);
  }

  invalidateAll(): void {
    for (const slot of this.slots.values()) {
      this.disposeSlot(slot);
    }
    this.slots.clear();
  }

  getClipInspection(clip: Scene3DClip): Scene3DClipInspection {
    const slot = this.slots.get(clip.id);
    const scriptSchema = slot?.scriptParamsSchema ?? {};
    const paramsSchema = { ...scriptSchema, ...(clip.paramsSchema ?? {}) };
    const resolvedParams = resolveScene3DParams(paramsSchema, clip.params);
    return {
      status: slot?.status ?? "loading",
      sourceKind: slot?.sourceKind ?? (clip.code ? "inline" : clip.script?.startsWith("builtin://") ? "builtin" : clip.script ? "file" : "model-default"),
      paramsSchema,
      resolvedParams,
      studio: clip.studio,
      ...(slot?.error ? { error: slot.error } : {}),
      ...(slot?.warnings.length ? { warnings: slot.warnings } : {}),
      modelAnimations: slot?.modelAnimations ?? [],
    };
  }

  /**
   * Synchronously evaluate a `scene3d` clip at `active.elapsedSec` (pure function for preview & export).
   * Returns `false` if the clip is not yet ready or errored.
   */
  evaluateClipAt(
    active: ActiveScene3DClip,
    renderW: number,
    renderH: number,
    theme?: ThemeTokens,
  ): { ok: true; slot: ClipSlot } | { ok: false; slot: ClipSlot; error?: { code: string; message: string } } {
    const { clip } = active;
    const slot = this.ensureClipSlot(clip, this.lastUrlResolver, theme);
    if (slot.status !== "ready" || !slot.module) {
      return { ok: false, slot, error: slot.error };
    }

    const mergedSchema = { ...slot.scriptParamsSchema, ...(clip.paramsSchema ?? {}) };
    const params = resolveScene3DParams(mergedSchema, clip.params);

    const bg = resolveEffectiveBackground(clip.studio, clip.background);
    slot.studioRig?.setBackground(bg);

    slot.camera.fov = clip.fov ?? 40;
    slot.camera.aspect = renderW / Math.max(1, renderH);
    slot.camera.updateProjectionMatrix();

    const progress = Math.max(0, Math.min(1, active.elapsedSec / Math.max(0.001, active.durationSec)));
    try {
      slot.module.update?.({
        THREE,
        scene: slot.scene,
        camera: slot.camera,
        cameraRig: slot.cameraRig,
        studio: slot.studioRig,
        state: slot.userState,
        params,
        timeSec: active.elapsedSec,
        progress,
        durationSec: active.durationSec,
        width: renderW,
        height: renderH,
        theme,
      });
      return { ok: true, slot };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      slot.error = { code: "SCENE3D_RUNTIME_ERROR", message: msg };
      return { ok: false, slot, error: slot.error };
    }
  }

  drawSingleClip(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    active: ActiveScene3DClip,
    theme?: ThemeTokens,
  ): RenderedScene3DBounds | null {
    const { clip } = active;
    const baseRect = resolveMediaRect(clip.layout, clip.rect, width, height);
    const isFullscreen = clip.layout === "fullscreen" && !clip.rect;

    const pose = evaluateMediaMotion({
      elapsedSec: active.elapsedSec,
      durationSec: active.durationSec,
      baseRect,
      canvasW: width,
      canvasH: height,
      isFullscreen,
      rect: clip.rect,
      baseOpacity: clip.opacity,
      fadeSec: clip.fadeSec,
      enter: clip.enter,
      exit: clip.exit,
      motion: clip.motion,
      keyframes: clip.keyframes,
      baseBlurPx: clip.blurPx,
      clipStartSec: active.clipStartSec,
      sceneDurationSec: active.sceneDurationSec,
      captions: active.captions,
      leadSec: active.leadSec,
      anchorCtx: active.anchorCtx,
    });

    if (pose.opacity <= 0.01) return null;

    const targetW = Math.max(2, Math.min(MAX_RENDER_EDGE_PX, Math.round(pose.bounds.width * (clip.renderScale ?? 1))));
    const targetH = Math.max(2, Math.min(MAX_RENDER_EDGE_PX, Math.round(pose.bounds.height * (clip.renderScale ?? 1))));

    const evalRes = this.evaluateClipAt(active, targetW, targetH, theme);
    const renderer = evalRes.ok ? this.ensureRenderer(targetW, targetH) : null;

    let renderedCanvas: HTMLCanvasElement | null = null;
    let warning: { code: string; message: string } | undefined = evalRes.ok ? undefined : evalRes.error;

    if (evalRes.ok && renderer) {
      try {
        if (evalRes.slot.studioPreset !== "none" && !evalRes.slot.scene.environment) {
          evalRes.slot.scene.environment = this.getEnvTexture(renderer, evalRes.slot.studioPreset);
        }
        const size = renderer.getSize(new THREE.Vector2());
        if (size.x !== targetW || size.y !== targetH) {
          renderer.setSize(targetW, targetH, false);
        }

        const bg = resolveEffectiveBackground(clip.studio, clip.background);
        const isTransparent = bg.toLowerCase() === "transparent";
        const post = resolveEffectivePost(clip.studio, clip.post);

        renderer.toneMapping =
          post.toneMapping === "none"
            ? THREE.NoToneMapping
            : post.toneMapping === "neutral"
              ? THREE.NeutralToneMapping
              : THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = post.exposure;

        const useComposer = !isTransparent && (post.bloom || post.vignette > 0.001);
        if (useComposer) {
          const composer = this.ensureComposer(renderer, evalRes.slot.scene, evalRes.slot.camera, targetW, targetH);
          if (this.bloomPass) {
            this.bloomPass.enabled = post.bloom && post.bloomStrength > 0.001;
            this.bloomPass.strength = post.bloomStrength;
            this.bloomPass.radius = post.bloomRadius;
            this.bloomPass.threshold = post.bloomThreshold;
          }
          if (this.vignettePass) {
            this.vignettePass.enabled = post.vignette > 0.001;
            this.vignettePass.uniforms.strength!.value = post.vignette;
          }
          composer.render();
        } else {
          if (isTransparent) {
            renderer.setClearColor(0x000000, 0);
          } else {
            renderer.setClearColor(new THREE.Color(bg), 1);
          }
          renderer.render(evalRes.slot.scene, evalRes.slot.camera);
        }
        renderedCanvas = renderer.domElement;
      } catch (err) {
        warning = {
          code: "SCENE3D_RENDER_ERROR",
          message: err instanceof Error ? err.message : String(err),
        };
      }
    } else if (evalRes.ok && !renderer && this.rendererFailed) {
      warning = {
        code: "SCENE3D_NO_WEBGL",
        message: "当前环境无法创建 WebGL 渲染上下文",
      };
    }

    drawFramedMediaSource(
      ctx,
      renderedCanvas,
      renderedCanvas ? renderedCanvas.width : 0,
      renderedCanvas ? renderedCanvas.height : 0,
      pose,
      width,
      height,
      {
        fit: clip.fit,
        isFullscreen,
        opaqueContainMatte: false,
        mask: clip.mask,
        radius: clip.radius,
        shadow: clip.shadow,
        borderColor: clip.borderColor,
        borderWidth: clip.borderWidth,
        brightness: clip.brightness,
        contrast: clip.contrast,
        saturate: clip.saturate,
        caption: clip.title,
        theme,
      },
      (lx, ly, lw, lh, scale) => {
        const isError = Boolean(warning);
        ctx.fillStyle = isError ? "#1d1314" : "#111622";
        ctx.fillRect(lx, ly, lw, lh);
        ctx.strokeStyle = isError ? "rgba(242, 139, 130, 0.7)" : "rgba(167, 139, 250, 0.55)";
        ctx.lineWidth = Math.max(1.5, 2 * scale);
        ctx.strokeRect(lx + 1, ly + 1, Math.max(0, lw - 2), Math.max(0, lh - 2));

        ctx.font = `700 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = isError ? "#f28b82" : "#c4b5fd";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(
          isError ? `SCENE3D ERROR · ${warning!.code}` : `SCENE3D · ${clip.id}`,
          lx + 16 * scale,
          ly + 16 * scale,
          Math.max(40, lw - 32 * scale),
        );

        ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = isError ? "#f6d6d3" : "#f4efe6";
        ctx.fillText(
          isError ? (warning!.message || "3D 场景运行出错") : (clip.title ?? "正在加载 3D 场景…"),
          lx + 16 * scale,
          ly + 46 * scale,
          Math.max(40, lw - 32 * scale),
        );
      },
    );

    return {
      id: clip.id,
      label: clip.title ?? clip.script ?? clip.modelFile ?? clip.id,
      layout: clip.layout,
      x: pose.bounds.x,
      y: pose.bounds.y,
      width: pose.bounds.width,
      height: pose.bounds.height,
      opacity: pose.opacity,
      ...(warning ? { warning } : {}),
    };
  }

  dispose(): void {
    this.invalidateAll();
    for (const tex of this.envTextures.values()) {
      tex?.dispose();
    }
    this.envTextures.clear();
    this.composer?.dispose();
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.vignettePass = null;
    this.renderer?.dispose();
    this.renderer = null;
  }
}
