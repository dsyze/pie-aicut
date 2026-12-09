import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, HUB_MAP_KIT_REGISTRY_URL, MAP_KIT_REGISTRY_URL } from "@mappie/schema";
import {
  GITHUB_OFFICIAL_ASSET_REGISTRY_FALLBACK_URL,
  HUB_OFFICIAL_ASSET_REGISTRY_URL,
  createLocalAsset,
  fetchRemoteRegistryAssets,
} from "./asset-manager";
import { executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import { createEmptyReviewDoc } from "./review-notes";

describe("asset-manager Hub-primary & static fallback", () => {
  it("uses Hub registry response with CN mirror + fallbackUrls when available", async () => {
    const calledUrls: string[] = [];
    const items = await fetchRemoteRegistryAssets(
      {
        id: "pie-official",
        name: "Pie AICut 官方源",
        url: HUB_OFFICIAL_ASSET_REGISTRY_URL,
        kind: "official",
        enabled: true,
      },
      {
        hubBaseOverride: null,
        fetchFn: async (url) => {
          calledUrls.push(url);
          return {
            schemaVersion: 1,
            registryId: "pie-official",
            name: "Pie AICut 官方资产源",
            assets: [
              {
                schemaVersion: 1,
                id: "font-noto-serif-sc",
                kind: "font",
                name: "思源宋体",
                version: "2.003",
                downloadUrl: "https://api.deskfamiliar.com/downloads/assets/pie-official/font-noto-serif-sc/NotoSerifSC-VF.woff2",
                fallbackUrls: [
                  "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/NotoSerifSC-VF.woff2",
                ],
                sizeBytes: 11032584,
              },
            ],
          };
        },
      },
    );

    expect(calledUrls).toEqual([HUB_OFFICIAL_ASSET_REGISTRY_URL]);
    expect(items).toHaveLength(1);
    expect(items[0]?.downloadUrl).toBe(
      "https://api.deskfamiliar.com/downloads/assets/pie-official/font-noto-serif-sc/NotoSerifSC-VF.woff2",
    );
    expect(items[0]?.fallbackUrls).toEqual([
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/NotoSerifSC-VF.woff2",
    ]);
  });

  it("falls back to static GitHub registry when Hub fails or returns empty", async () => {
    const calledUrls: string[] = [];
    const itemsOnError = await fetchRemoteRegistryAssets(
      {
        id: "pie-official",
        name: "Pie AICut 官方源",
        url: HUB_OFFICIAL_ASSET_REGISTRY_URL,
        kind: "official",
        enabled: true,
      },
      {
        hubBaseOverride: null,
        fetchFn: async (url) => {
          calledUrls.push(url);
          if (url === HUB_OFFICIAL_ASSET_REGISTRY_URL) {
            throw new Error("Hub unreachable");
          }
          return {
            schemaVersion: 1,
            registryId: "pie-official",
            name: "Pie AICut 官方源",
            assets: [
              {
                schemaVersion: 1,
                id: "bgm-impact-prelude",
                kind: "media",
                name: "Impact Prelude",
                version: "1.0.0",
                downloadUrl: "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/impact-prelude.mp3",
              },
            ],
          };
        },
      },
    );
    expect(calledUrls).toEqual([
      HUB_OFFICIAL_ASSET_REGISTRY_URL,
      GITHUB_OFFICIAL_ASSET_REGISTRY_FALLBACK_URL,
    ]);
    expect(itemsOnError[0]?.id).toBe("bgm-impact-prelude");

    const mapCalledUrls: string[] = [];
    const mapItemsOnEmpty = await fetchRemoteRegistryAssets(
      {
        id: "pie-map-kit",
        name: "历史地图套件",
        url: HUB_MAP_KIT_REGISTRY_URL,
        kind: "official",
        enabled: true,
      },
      {
        hubBaseOverride: "http://127.0.0.1:9230",
        fetchFn: async (url) => {
          mapCalledUrls.push(url);
          if (url.startsWith("http://127.0.0.1:9230")) {
            return {
              schemaVersion: 1,
              registryId: "pie-map-kit",
              name: "Empty",
              assets: [],
            };
          }
          return {
            schemaVersion: 1,
            registryId: "pie-map-kit",
            name: "Map Kit",
            assets: [
              {
                schemaVersion: 1,
                id: "geopack-china-cycles-8k",
                kind: "geopack",
                name: "中国全景 Cycles 8K 底图",
                version: "1.0.0",
                downloadUrl: "https://github.com/dsyze/pie-aicut-assets/releases/download/geopack-china-cycles-8k-v1.0.0/basemap.webp",
              },
            ],
          };
        },
      },
    );
    expect(mapCalledUrls).toEqual([
      "http://127.0.0.1:9230/v1/apps/pie-aicut/assets/registries/pie-map-kit.json",
      MAP_KIT_REGISTRY_URL,
    ]);
    expect(mapItemsOnEmpty[0]?.id).toBe("geopack-china-cycles-8k");
  });

  it("validates custom motion specs and code modules fail-fast on assets_create_local / createLocalAsset", async () => {
    await expect(
      createLocalAsset(
        { id: "bad-decl", kind: "motion", name: "Bad Decl", entry: "motion-spec.json", trustLevel: "data" },
        [
          {
            name: "motion-spec.json",
            content: JSON.stringify({ nodes: [{ type: "text", x: 10, y: 10, content: "hi", size: 20 }] }),
          },
        ],
      ),
    ).rejects.toThrow(/size.*fontSize/);

    await expect(
      createLocalAsset(
        { id: "bad-code-import", kind: "motion", name: "Bad Import", entry: "card.mjs", trustLevel: "community-code" },
        [{ name: "card.mjs", content: `import foo from "bar"; export function render() {}` }],
      ),
    ).rejects.toThrow(/import/);

    await expect(
      createLocalAsset(
        { id: "bad-code-norender", kind: "motion", name: "No Render", entry: "card.mjs", trustLevel: "community-code" },
        [{ name: "card.mjs", content: `export function measure() { return { width: 100, height: 100 }; }` }],
      ),
    ).rejects.toThrow(/render/);

    let proj = createBlankStudioProject();
    const doc = createEmptyReviewDoc(proj);
    const createSpy = vi.fn();
    const host: AgentBridgeHost = {
      getProject: () => proj,
      commitProject: (next) => {
        proj = next;
      },
      getAutoAvoidOffsets: () => ({}),
      getCollisionCount: () => 0,
      getReviewDoc: () => doc,
      updateReviewStatus: () => null,
      captureFrameForAgent: () => ({ base64: "", width: 1280, height: 720, collisionCount: 0 }),
      captureStoryboardStrip: () => ({ base64: "", width: 1280, height: 720, timestamps: [] }),
      getCurrentTimeSec: () => 0,
      renderAt: () => 0,
      getAspectMode: () => "16:9",
      getWorkspaceMode: () => "review",
      createLocalAsset: createSpy,
    };

    const bridgeRes = await executeAgentBridgeCommandAsync(
      "assets_create_local",
      {
        manifest: { id: "bad-decl-bridge", kind: "motion", name: "Bad Decl", entry: "motion-spec.json" },
        files: [
          {
            name: "motion-spec.json",
            content: JSON.stringify({
              nodes: [{ type: "repeat", items: "params.bars", children: [] }],
            }),
          },
        ],
      },
      host,
    );
    expect(bridgeRes.ok).toBe(false);
    expect(createSpy).not.toHaveBeenCalled();
    if (!bridgeRes.ok) {
      expect(bridgeRes.error).toContain("from");
    }
  });
});
