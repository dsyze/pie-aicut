import { describe, expect, it } from "vitest";
import {
  AssetManifestSchema,
  BUILTIN_OFFICIAL_ASSETS,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  MAP_KIT_ASSETS,
  MappieProjectSchema,
  RegistryIndexSchema,
  createAiScienceDemoProject,
  createBlankStudioProject,
  parseAssetUri,
} from "./index.js";

describe("Asset Management Schema & Optional Map Defaults", () => {
  it("parses asset:// URIs across official, local, and community namespaces", () => {
    expect(parseAssetUri("asset://official/transition-crossfade")).toEqual({
      source: "official",
      id: "transition-crossfade",
      version: undefined,
    });
    expect(parseAssetUri("asset://community/alice/retro-crt@1.2.0")).toEqual({
      source: "community",
      namespace: "alice",
      id: "retro-crt",
      version: "1.2.0",
    });
    expect(parseAssetUri("https://example.com/bad")).toBeNull();
  });

  it("validates built-in official asset catalog and remote registry index", () => {
    expect(BUILTIN_OFFICIAL_ASSETS.length).toBeGreaterThanOrEqual(15);
    for (const item of BUILTIN_OFFICIAL_ASSETS) {
      expect(() => AssetManifestSchema.parse(item)).not.toThrow();
    }
    const idx = RegistryIndexSchema.parse({
      registryId: "community-demo",
      name: "Community Pack",
      assets: [
        {
          ...BUILTIN_OFFICIAL_ASSETS[0],
          downloadUrl: "https://api.deskfamiliar.com/downloads/assets/demo.woff2",
          fallbackUrls: ["https://github.com/dsyze/pie-aicut-assets/releases/download/demo/demo.woff2"],
        },
      ],
    });
    expect(idx.assets).toHaveLength(1);
    expect(idx.assets[0]?.fallbackUrls).toEqual([
      "https://github.com/dsyze/pie-aicut-assets/releases/download/demo/demo.woff2",
    ]);
  });

  it("defaults omitted map to disabled non-map studio canvas and preserves effects/transitions", () => {
    const minimalProject = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "no-map", title: "纯通用视频工程" },
      effects: [{ asset: "asset://official/effect-vignette", params: { strength: 0.4 } }],
      scenes: [
        {
          id: "S01",
          voice: { durationSec: 5 },
          camera: [{ at: { pct: 0 }, center: [0, 0], widthKm: 1000 }],
          transitionOut: { asset: "asset://official/transition-fade-black", durationSec: 0.6 },
        },
      ],
    });
    expect(minimalProject.map.enabled).toBe(false);
    expect(minimalProject.effects?.[0]?.asset).toBe("asset://official/effect-vignette");
    expect(minimalProject.scenes[0]?.transitionOut?.asset).toBe("asset://official/transition-fade-black");

    expect(createBlankStudioProject().map.enabled).toBe(false);
    expect(createAiScienceDemoProject().map.enabled).toBe(false);
  });

  it("validates general downloadable official catalog (SIL OFL fonts & CC-BY BGM) and isolated map-kit catalog", () => {
    expect(DOWNLOADABLE_OFFICIAL_ASSETS).toHaveLength(31);
    const fonts = DOWNLOADABLE_OFFICIAL_ASSETS.filter((a) => a.kind === "font");
    const media = DOWNLOADABLE_OFFICIAL_ASSETS.filter((a) => a.kind === "media");
    const stickers = DOWNLOADABLE_OFFICIAL_ASSETS.filter((a) => a.tags.includes("sticker"));
    const geopacks = DOWNLOADABLE_OFFICIAL_ASSETS.filter((a) => a.kind === "geopack");
    expect(fonts).toHaveLength(6);
    expect(media).toHaveLength(25);
    expect(stickers).toHaveLength(12);
    const lifestyle = media.filter(a => a.tags.includes("lifestyle"));
    expect(lifestyle).toHaveLength(6);
    expect(new Set(lifestyle.map(a => a.sha256)).size).toBe(6);
    for (const track of lifestyle) {
      expect(track.mood).toBeTruthy();
      expect(track.bpm).toBeGreaterThan(0);
      expect(track.attribution).toMatch(/Kevin MacLeod .*isrc=USUAN\d{7}.*creativecommons\.org\/licenses\/by\/4\.0\//);
      expect(track.entry).toBe(track.id.slice(7) + ".mp3");
      expect(track.downloadUrl).toBe("https://incompetech.com/music/royalty-free/mp3-royaltyfree/" +
        encodeURIComponent(track.name.split(" · ")[1]!) + ".mp3");
    }
    expect(geopacks).toHaveLength(0);
    expect(MAP_KIT_ASSETS.length).toBeGreaterThanOrEqual(5);
    expect(MAP_KIT_ASSETS.some((a) => a.id === "geopack-china-cycles-8k")).toBe(true);
    expect(MAP_KIT_ASSETS.some((a) => a.id === "media-xinhai-audio-pack")).toBe(true);
    for (const item of DOWNLOADABLE_OFFICIAL_ASSETS) {
      expect(() => AssetManifestSchema.parse(item)).not.toThrow();
      expect(item.installed).toBe(false);
      expect(item.builtin).toBe(false);
      expect(item.sha256).toMatch(/^[a-f0-9]{64}$/);
      if (!lifestyle.includes(item)) {
        expect(item.downloadUrl).toMatch(/^https:\/\/github\.com\/dsyze\/pie-aicut-assets\/releases\/download\//);
      }
      expect(item.sizeBytes).toBeGreaterThan(0);
      if (item.kind === "font") {
        expect(item.license).toBe("SIL OFL 1.1");
        expect(item.fontFamily).toBeTruthy();
      }
      if (item.kind === "media" && item.tags.includes("sticker")) {
        expect(item.license).toBe("CC0-1.0");
        expect(item.entry).toMatch(/\.png$/);
      } else if (item.kind === "media") {
        expect(item.license).toBe("CC-BY-4.0");
        expect(item.durationSec).toBeGreaterThan(0);
      }
    }
  });
});
