import { collectProjectSfxCues, type MappieProject } from "@mappie/schema";
import { checkMediaFilesExist, type MediaFileCheckItemDto } from "../tauri-bridge";

export type ProjectAssetRefKind = "video" | "image" | "scene3d" | "voice" | "bgm" | "sfx" | "basemap";

export interface ProjectAssetRef {
  key: string;
  rawPath: string;
  kind: ProjectAssetRefKind;
  checkMode: "disk" | "http";
  checkTarget: string;
  sceneIds: string[];
  labels: string[];
  officialAssetId?: string;
}

export interface MissingAssetEntry extends ProjectAssetRef {
  resolvedPath?: string | null;
}

export interface CollectAssetRefsOptions {
  projectFilePath?: string;
  mediaBaseUrl?: string;
  isTauri?: boolean;
  resolveAssetUrl?: (uri: string) => string;
}

export interface DetectMissingAssetsOptions extends CollectAssetRefsOptions {
  checkDiskFiles?: (paths: string[]) => Promise<MediaFileCheckItemDto[]>;
  checkHttpUrl?: (url: string) => Promise<boolean>;
}

export function resolveAssetDiskPath(file: string, projectFilePath?: string): string {
  const trimmed = file.trim();
  if (!trimmed) return "";
  if (/^([a-zA-Z]:[\\/]|\/|https?:\/\/|blob:|data:|asset:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  const normProj = projectFilePath ? projectFilePath.replace(/\\/g, "/") : "";
  const baseDir = normProj.includes("/") ? normProj.slice(0, normProj.lastIndexOf("/")) : "";
  if (!baseDir) return trimmed;
  return `${baseDir}/${trimmed.replace(/^\.\//, "")}`;
}

export function isExternalAudioSfxRef(sfx: string): boolean {
  const trimmed = sfx.trim();
  if (!trimmed) return false;
  if (/^asset:\/\//i.test(trimmed)) return true;
  if (trimmed.includes("/") || trimmed.includes("\\")) return true;
  return /\.(wav|mp3|ogg|m4a|flac|aac)$/i.test(trimmed);
}

function isRemoteOrInlineUrl(raw: string): boolean {
  return /^(https?:\/\/|blob:|data:)/i.test(raw);
}

function isAbsoluteDiskPath(raw: string): boolean {
  return /^([a-zA-Z]:[\\/]|\/)/.test(raw);
}

function extractOfficialAssetId(raw: string): string | undefined {
  const m = raw.trim().match(/^asset:\/\/official\/([^/?#]+)/i);
  return m?.[1] || undefined;
}

function defaultHttpUrlChecker(url: string): Promise<boolean> {
  if (typeof fetch !== "function") return Promise.resolve(true);
  return (async () => {
    try {
      const head = await fetch(url, { method: "HEAD" });
      if (head.ok) return true;
      if (head.status === 405 || head.status === 501) {
        const probe = await fetch(url, {
          method: "GET",
          headers: { Range: "bytes=0-0" },
        });
        return probe.ok || probe.status === 206;
      }
      return false;
    } catch {
      return false;
    }
  })();
}

export function collectProjectAssetRefs(
  project: MappieProject,
  opts: CollectAssetRefsOptions = {},
): ProjectAssetRef[] {
  const refsByKey = new Map<string, ProjectAssetRef>();
  const mediaBaseUrl = opts.mediaBaseUrl?.trim() ?? "";

  const pushRef = (
    kind: ProjectAssetRefKind,
    rawInput: string | undefined,
    sceneId?: string,
    label?: string,
  ) => {
    const rawPath = rawInput?.trim() ?? "";
    if (!rawPath || isRemoteOrInlineUrl(rawPath)) return;

    let checkMode: "disk" | "http";
    let checkTarget: string;
    if (/^asset:\/\//i.test(rawPath)) {
      if (opts.isTauri) {
        checkMode = "disk";
        checkTarget = rawPath;
      } else {
        checkMode = "http";
        checkTarget = opts.resolveAssetUrl ? opts.resolveAssetUrl(rawPath) : rawPath;
      }
    } else if (rawPath.startsWith("/")) {
      checkMode = "http";
      checkTarget = rawPath;
    } else if (
      !isAbsoluteDiskPath(rawPath) &&
      mediaBaseUrl &&
      (/^(\/|https?:)/i.test(mediaBaseUrl))
    ) {
      checkMode = "http";
      checkTarget = `${mediaBaseUrl.replace(/\/+$/, "")}/${rawPath.replace(/^\.\//, "")}`;
    } else {
      checkMode = "disk";
      checkTarget = resolveAssetDiskPath(rawPath, opts.projectFilePath);
    }

    if (!checkTarget) return;

    const key = `${kind}::${rawPath}`;
    const existing = refsByKey.get(key);
    if (existing) {
      if (sceneId && !existing.sceneIds.includes(sceneId)) {
        existing.sceneIds.push(sceneId);
      }
      if (label && !existing.labels.includes(label)) {
        existing.labels.push(label);
      }
      return;
    }

    refsByKey.set(key, {
      key,
      rawPath,
      kind,
      checkMode,
      checkTarget,
      sceneIds: sceneId ? [sceneId] : [],
      labels: label ? [label] : [],
      officialAssetId: extractOfficialAssetId(rawPath),
    });
  };

  // Map mediaId -> sceneIds referencing via PiP events
  const mediaScenes = new Map<string, string[]>();
  for (const sc of project.scenes) {
    for (const pip of sc.pip ?? []) {
      const list = mediaScenes.get(pip.mediaId) ?? [];
      if (!list.includes(sc.id)) list.push(sc.id);
      mediaScenes.set(pip.mediaId, list);
    }
    if (sc.voice.file) {
      pushRef("voice", sc.voice.file, sc.id, sc.title || sc.id);
    }
    for (const vc of sc.videoClips ?? []) {
      pushRef("video", vc.file, sc.id, vc.caption || vc.id);
    }
    for (const ic of sc.imageClips ?? []) {
      pushRef("image", ic.file, sc.id, ic.caption || ic.id);
    }
    for (const s3 of sc.scene3dClips ?? []) {
      if (s3.script && !s3.script.trim().startsWith("builtin://")) {
        pushRef("scene3d", s3.script, sc.id, s3.title || s3.id);
      }
      if (s3.modelFile) {
        pushRef("scene3d", s3.modelFile, sc.id, s3.title || s3.id);
      }
      for (const assetPath of Object.values(s3.assets ?? {})) {
        if (assetPath) pushRef("scene3d", assetPath, sc.id, s3.title || s3.id);
      }
    }
  }

  for (const m of project.media ?? []) {
    const refScenes = mediaScenes.get(m.id) ?? [];
    if (refScenes.length === 0) {
      pushRef("image", m.file, undefined, m.caption || m.id);
    } else {
      for (const sid of refScenes) {
        pushRef("image", m.file, sid, m.caption || m.id);
      }
    }
  }

  if (project.audio?.bgm?.file) {
    pushRef("bgm", project.audio.bgm.file, undefined, "BGM");
  }

  for (const cue of collectProjectSfxCues(project)) {
    if (isExternalAudioSfxRef(cue.sfx)) {
      pushRef("sfx", cue.sfx, cue.sceneId, cue.sfx);
    }
  }

  if (project.map.enabled !== false && project.map.bakedBasemap?.url) {
    pushRef("basemap", project.map.bakedBasemap.url, undefined, "地图底图");
  }

  return Array.from(refsByKey.values());
}

export async function detectMissingProjectAssets(
  project: MappieProject,
  opts: DetectMissingAssetsOptions = {},
): Promise<MissingAssetEntry[]> {
  const refs = collectProjectAssetRefs(project, opts);
  if (refs.length === 0) return [];

  const diskRefs = refs.filter((r) => r.checkMode === "disk");
  const httpRefs = refs.filter((r) => r.checkMode === "http");
  const missing: MissingAssetEntry[] = [];

  if (diskRefs.length > 0 && (opts.isTauri || opts.checkDiskFiles)) {
    const checker = opts.checkDiskFiles ?? checkMediaFilesExist;
    const uniqueTargets = Array.from(new Set(diskRefs.map((r) => r.checkTarget)));
    const results = await checker(uniqueTargets);
    const resultMap = new Map(results.map((item) => [item.raw, item]));
    for (const ref of diskRefs) {
      const hit = resultMap.get(ref.checkTarget);
      if (!hit || !hit.exists) {
        missing.push({
          ...ref,
          resolvedPath: hit?.resolvedPath ?? null,
        });
      }
    }
  }

  if (httpRefs.length > 0) {
    const httpChecker = opts.checkHttpUrl ?? defaultHttpUrlChecker;
    const uniqueUrls = Array.from(new Set(httpRefs.map((r) => r.checkTarget)));
    const checked = await Promise.all(
      uniqueUrls.map(async (url) => [url, await httpChecker(url)] as const),
    );
    const urlOkMap = new Map(checked);
    for (const ref of httpRefs) {
      if (!urlOkMap.get(ref.checkTarget)) {
        missing.push({
          ...ref,
          resolvedPath: null,
        });
      }
    }
  }

  return missing;
}

export function replaceProjectAssetPath(
  project: MappieProject,
  rawOldPath: string,
  newPath: string,
): MappieProject {
  const target = rawOldPath.trim();
  const replacement = newPath.trim();
  if (!target || !replacement || target === replacement) return project;

  const replaceIfMatch = (value?: string): string | undefined => {
    if (!value) return value;
    return value.trim() === target ? replacement : value;
  };

  return {
    ...project,
    map: project.map.bakedBasemap
      ? {
          ...project.map,
          bakedBasemap: {
            ...project.map.bakedBasemap,
            url: replaceIfMatch(project.map.bakedBasemap.url) ?? project.map.bakedBasemap.url,
          },
        }
      : project.map,
    audio: project.audio?.bgm
      ? {
          ...project.audio,
          bgm: {
            ...project.audio.bgm,
            file: replaceIfMatch(project.audio.bgm.file) ?? project.audio.bgm.file,
          },
        }
      : project.audio,
    media: project.media.map((m) =>
      m.file.trim() === target ? { ...m, file: replacement } : m,
    ),
    scenes: project.scenes.map((sc) => ({
      ...sc,
      voice:
        sc.voice.file && sc.voice.file.trim() === target
          ? { ...sc.voice, file: replacement }
          : sc.voice,
      videoClips: sc.videoClips?.map((vc) => {
        const masterMatched = vc.file.trim() === target;
        const proxyMatched = vc.proxyFile?.trim() === target;
        if (!masterMatched && !proxyMatched) return vc;
        return {
          ...vc,
          file: masterMatched ? replacement : vc.file,
          proxyFile: proxyMatched
            ? replacement
            : masterMatched
              ? undefined
              : vc.proxyFile,
        };
      }),
      imageClips: sc.imageClips?.map((ic) =>
        ic.file.trim() === target ? { ...ic, file: replacement } : ic,
      ),
      scene3dClips: sc.scene3dClips?.map((s3) => {
        const scriptMatch = s3.script?.trim() === target;
        const modelMatch = s3.modelFile?.trim() === target;
        let assetsChanged = false;
        const nextAssets = s3.assets
          ? Object.fromEntries(
              Object.entries(s3.assets).map(([k, v]) => {
                if (v.trim() === target) {
                  assetsChanged = true;
                  return [k, replacement];
                }
                return [k, v];
              }),
            )
          : undefined;
        if (!scriptMatch && !modelMatch && !assetsChanged) return s3;
        return {
          ...s3,
          ...(scriptMatch ? { script: replacement } : {}),
          ...(modelMatch ? { modelFile: replacement } : {}),
          ...(assetsChanged ? { assets: nextAssets } : {}),
        };
      }),
      sfxEvents: sc.sfxEvents?.map((ev) =>
        ev.sfx.trim() === target ? { ...ev, sfx: replacement } : ev,
      ),
      motionCards: sc.motionCards?.map((card) =>
        card.sfx && card.sfx.trim() === target ? { ...card, sfx: replacement } : card,
      ),
      iconStickers: sc.iconStickers?.map((st) =>
        st.sfx && st.sfx.trim() === target ? { ...st, sfx: replacement } : st,
      ),
      transitionOut:
        sc.transitionOut?.sfx && sc.transitionOut.sfx.trim() === target
          ? { ...sc.transitionOut, sfx: replacement }
          : sc.transitionOut,
    })),
  };
}

const KIND_ZH: Record<ProjectAssetRefKind, string> = {
  video: "视频素材",
  image: "图片素材",
  scene3d: "3D 场景/模型",
  voice: "场景旁白",
  bgm: "背景音乐",
  sfx: "本地音效",
  basemap: "地图底图",
};

export function buildMissingAssetsAiPrompt(
  project: MappieProject,
  missing: readonly MissingAssetEntry[],
  projectFilePath?: string,
): string {
  const lines = [
    `当前 Pie AICut 工程「${project.meta.title}」(ID: ${project.meta.id}) 检测到 ${missing.length} 个缺失资产文件。`,
  ];
  if (projectFilePath) {
    lines.push(`工程文件：${projectFilePath}`);
  }
  lines.push("请帮我定位或恢复这些文件，或通过 project_apply_patch 更新为正确路径：", "");
  missing.forEach((item, idx) => {
    const scenesStr = item.sceneIds.length > 0 ? ` · 场景 ${item.sceneIds.join(", ")}` : "";
    lines.push(`${idx + 1}. [${KIND_ZH[item.kind]}${scenesStr}] ${item.rawPath}`);
    if (item.resolvedPath && item.resolvedPath !== item.rawPath) {
      lines.push(`   解析路径：${item.resolvedPath}`);
    }
  });
  return lines.join("\n");
}
