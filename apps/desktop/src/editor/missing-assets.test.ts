import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, MappieProjectSchema } from "@mappie/schema";
import {
  buildMissingAssetsAiPrompt,
  collectProjectAssetRefs,
  detectMissingProjectAssets,
  isExternalAudioSfxRef,
  replaceProjectAssetPath,
} from "./missing-assets";

function makeSampleProject() {
  const base = createBlankStudioProject();
  return MappieProjectSchema.parse({
    ...base,
    audio: {
      bgm: { file: "assets/bgm.mp3", loop: true, duckGain: 0.3, openGain: 0.6, fadeSec: 0.5 },
    },
    media: [
      { id: "m1", file: "img/map-ref.png", caption: "Reference Image" },
    ],
    scenes: [
      {
        ...base.scenes[0]!,
        id: "sc-1",
        title: "开场",
        voice: { file: "audio/sc1.wav", durationSec: 4, narration: "开场白", captions: [] },
        pip: [{ mediaId: "m1", from: { sec: 0 }, to: { sec: 3 }, position: "top-right" }],
        videoClips: [
          {
            id: "vc-1",
            file: "D:/footage/take1.mp4",
            proxyFile: "D:/cache/take1-proxy.mp4",
            from: { sec: 0 },
            to: { sec: 4 },
            layout: "fullscreen",
          },
          {
            id: "vc-2",
            file: "https://cdn.example.com/remote.mp4",
            from: { sec: 0 },
            to: { sec: 2 },
            layout: "pip-right",
          },
        ],
        imageClips: [
          { id: "ic-1", file: "asset://local/diagram/arch.png", from: { sec: 0 }, to: { sec: 3 }, layout: "center" },
        ],
        sfxEvents: [
          { id: "sfx-builtin", sfx: "whoosh-soft", at: { sec: 0.5 } },
          { id: "sfx-local", sfx: "asset://local/sfx-applause", at: { sec: 1.5 } },
          { id: "sfx-file", sfx: "./sfx/custom-chime.wav", at: { sec: 2.5 } },
        ],
      },
      {
        ...base.scenes[0]!,
        id: "sc-2",
        title: "第二幕",
        voice: { file: "audio/sc1.wav", durationSec: 3, narration: "续", captions: [] },
        videoClips: [
          {
            id: "vc-3",
            file: "D:/footage/take1.mp4",
            from: { sec: 0 },
            to: { sec: 3 },
            layout: "fullscreen",
          },
        ],
      },
    ],
  });
}

describe("missing-assets detector and path relinker", () => {
  it("distinguishes built-in DSP SFX IDs from external asset URIs and local audio files", () => {
    expect(isExternalAudioSfxRef("whoosh-soft")).toBe(false);
    expect(isExternalAudioSfxRef("ui-click")).toBe(false);
    expect(isExternalAudioSfxRef("asset://local/sfx-applause")).toBe(true);
    expect(isExternalAudioSfxRef("./sfx/chime.wav")).toBe(true);
    expect(isExternalAudioSfxRef("bell.mp3")).toBe(true);
  });

  it("collects and deduplicates local/asset refs across all kinds while skipping remote/DSP refs", () => {
    const proj = makeSampleProject();
    const refs = collectProjectAssetRefs(proj, {
      projectFilePath: "D:/proj/demo.mappie.json",
      isTauri: true,
    });

    const keys = refs.map((r) => r.key);
    expect(keys).toContain("voice::audio/sc1.wav");
    expect(keys).toContain("video::D:/footage/take1.mp4");
    expect(keys).toContain("image::asset://local/diagram/arch.png");
    expect(keys).toContain("image::img/map-ref.png");
    expect(keys).toContain("bgm::assets/bgm.mp3");
    expect(keys).toContain("sfx::asset://local/sfx-applause");
    expect(keys).toContain("sfx::./sfx/custom-chime.wav");
    expect(keys.some((k) => k.includes("remote.mp4"))).toBe(false);
    expect(keys.some((k) => k.includes("whoosh-soft"))).toBe(false);

    const sharedVideo = refs.find((r) => r.key === "video::D:/footage/take1.mp4");
    expect(sharedVideo?.checkMode).toBe("disk");
    expect(sharedVideo?.sceneIds).toEqual(["sc-1", "sc-2"]);

    const voice = refs.find((r) => r.key === "voice::audio/sc1.wav");
    expect(voice?.checkTarget).toBe("D:/proj/audio/sc1.wav");
    expect(voice?.sceneIds).toEqual(["sc-1", "sc-2"]);

    const webSampleRefs = collectProjectAssetRefs(proj, {
      mediaBaseUrl: "/examples/xinhai-imported",
      isTauri: false,
      resolveAssetUrl: (uri) => `/asset-store/${uri.replace("asset://", "")}`,
    });
    expect(webSampleRefs.find((r) => r.key === "voice::audio/sc1.wav")?.checkTarget).toBe(
      "/examples/xinhai-imported/audio/sc1.wav",
    );
    expect(webSampleRefs.find((r) => r.key === "sfx::asset://local/sfx-applause")?.checkMode).toBe("http");
  });

  it("detects missing disk & http assets via batched checks", async () => {
    const proj = makeSampleProject();
    const checkDiskFiles = vi.fn(async (paths: string[]) =>
      paths.map((p) => ({
        raw: p,
        resolvedPath: p,
        exists: p !== "D:/footage/take1.mp4" && p !== "asset://local/sfx-applause",
      })),
    );
    const missing = await detectMissingProjectAssets(proj, {
      projectFilePath: "D:/proj/demo.mappie.json",
      isTauri: true,
      checkDiskFiles,
    });

    expect(checkDiskFiles).toHaveBeenCalledTimes(1);
    expect(missing.map((m) => m.rawPath)).toEqual([
      "D:/footage/take1.mp4",
      "asset://local/sfx-applause",
    ]);

    const prompt = buildMissingAssetsAiPrompt(proj, missing, "D:/proj/demo.mappie.json");
    expect(prompt).toContain("检测到 2 个缺失资产文件");
    expect(prompt).toContain("D:/footage/take1.mp4");
    expect(prompt).toContain("sc-1, sc-2");
  });

  it("replaces asset paths across all fields and clears stale proxy when relinking video master", () => {
    const proj = makeSampleProject();
    const relinkedVideo = replaceProjectAssetPath(proj, "D:/footage/take1.mp4", "E:/media/take1-new.mp4");
    expect(relinkedVideo.scenes[0]!.videoClips![0]!.file).toBe("E:/media/take1-new.mp4");
    expect(relinkedVideo.scenes[0]!.videoClips![0]!.proxyFile).toBeUndefined();
    expect(relinkedVideo.scenes[1]!.videoClips![0]!.file).toBe("E:/media/take1-new.mp4");

    const relinkedBgm = replaceProjectAssetPath(relinkedVideo, "assets/bgm.mp3", "E:/music/bgm.wav");
    expect(relinkedBgm.audio?.bgm?.file).toBe("E:/music/bgm.wav");

    const relinkedVoice = replaceProjectAssetPath(relinkedBgm, "audio/sc1.wav", "E:/voice/sc1.wav");
    expect(relinkedVoice.scenes[0]!.voice.file).toBe("E:/voice/sc1.wav");
    expect(relinkedVoice.scenes[1]!.voice.file).toBe("E:/voice/sc1.wav");

    const relinkedSfx = replaceProjectAssetPath(relinkedVoice, "./sfx/custom-chime.wav", "E:/sfx/chime.wav");
    expect(relinkedSfx.scenes[0]!.sfxEvents![2]!.sfx).toBe("E:/sfx/chime.wav");
  });

  it("collects and relinks local scene3d script and model files while skipping builtin:// scripts", () => {
    const base = createBlankStudioProject();
    const proj = MappieProjectSchema.parse({
      ...base,
      scenes: [
        {
          ...base.scenes[0]!,
          id: "s3d-scene",
          scene3dClips: [
            {
              id: "builtin-clip",
              script: "builtin://hero-showcase",
              from: { sec: 0 },
              to: { sec: 2 },
            },
            {
              id: "custom-clip",
              script: "./scenes/hero.mjs",
              modelFile: "./models/gadget.glb",
              from: { sec: 0 },
              to: { sec: 3 },
            },
          ],
        },
      ],
    });
    const refs = collectProjectAssetRefs(proj, { projectFilePath: "D:/proj/p.mappie.json", isTauri: true });
    expect(refs.some((r) => r.rawPath === "builtin://hero-showcase")).toBe(false);
    expect(refs.some((r) => r.kind === "scene3d" && r.rawPath === "./scenes/hero.mjs")).toBe(true);
    expect(refs.some((r) => r.kind === "scene3d" && r.rawPath === "./models/gadget.glb")).toBe(true);

    const relinked = replaceProjectAssetPath(proj, "./models/gadget.glb", "E:/assets/gadget-v2.glb");
    expect(relinked.scenes[0]!.scene3dClips![1]!.modelFile).toBe("E:/assets/gadget-v2.glb");
  });
});
