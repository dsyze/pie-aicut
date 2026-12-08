import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  compareSemver,
  hasPluginUpdate,
  isPluginCompatibleWithApp,
  isValidNonZeroSha256,
  mergePluginCatalog,
  syncPluginCatalog,
} from "./plugin-manager";
import { DEFAULT_HUB_PREFS } from "./hub-client";

vi.mock("../tauri-bridge", async () => {
  const actual = await vi.importActual<typeof import("../tauri-bridge")>("../tauri-bridge");
  return {
    ...actual,
    pluginsListInstalled: vi.fn(async () => [
      {
        pluginId: "pie-recorder",
        version: "0.1.0-alpha.1",
        sha256: "a".repeat(64),
        entrypoint: "bin/pie-recorder.exe",
        source: "hub",
        trustLevel: "official",
        installedAtMs: 1000,
        localPath: "C:/Users/demo/.pie-aicut/plugins/pie-recorder",
        entrypointPath: "C:/Users/demo/.pie-aicut/plugins/pie-recorder/bin/pie-recorder.exe",
        entrypointExists: true,
        manifest: {},
        runtime: { pluginId: "pie-recorder", running: false },
      },
    ]),
    pluginsListRegistries: vi.fn(async () => []),
    pluginsFetchRegistry: vi.fn(async () => ({
      schemaVersion: 1,
      plugins: [
        {
          id: "pie-recorder",
          name: "Pie Recorder",
          version: "0.2.0",
          kind: "recorder",
          license: "GPL-3.0-or-later",
          minPieAicutVersion: "0.5.0",
          platforms: {
            "windows-x64": {
              entrypoint: "bin/pie-recorder.exe",
              archiveUrl: "https://github.com/dsyze/pie-aicut-plugins/releases/download/v0.2.0/pie-recorder-windows-x64.zip",
              sha256: "b".repeat(64),
              sizeBytes: 123456,
            },
          },
        },
      ],
    })),
  };
});

describe("plugin-manager", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares semver with prereleases and checks app compatibility", () => {
    expect(compareSemver("0.1.0", "0.1.0-beta.1")).toBeGreaterThan(0);
    expect(compareSemver("0.1.0-beta.2", "0.1.0-alpha.1")).toBeGreaterThan(0);
    expect(hasPluginUpdate("0.1.0-alpha.1", "0.1.0")).toBe(true);
    expect(hasPluginUpdate("0.2.0", "0.1.9")).toBe(false);

    expect(isPluginCompatibleWithApp("0.5.0", "0.5.0", null)).toBe(true);
    expect(isPluginCompatibleWithApp("0.4.9", "0.5.0", null)).toBe(false);
    expect(isPluginCompatibleWithApp("1.0.0", "0.5.0", "0.9.9")).toBe(false);

    expect(isValidNonZeroSha256("0".repeat(64))).toBe(false);
    expect(isValidNonZeroSha256("f".repeat(64))).toBe(true);
  });

  it("merges Hub catalog with installed plugins and detects updates", () => {
    const items = mergePluginCatalog({
      installed: [
        {
          pluginId: "pie-recorder",
          version: "0.1.0-alpha.1",
          sha256: "a".repeat(64),
          entrypoint: "bin/pie-recorder.exe",
          source: "hub",
          trustLevel: "official",
          installedAtMs: 1000,
          localPath: "/tmp/pie-recorder",
          entrypointPath: "/tmp/pie-recorder/bin/pie-recorder.exe",
          entrypointExists: true,
          manifest: {},
          runtime: { pluginId: "pie-recorder", running: true, port: 17431 },
        },
      ],
      hubCatalog: {
        app_id: "pie-aicut",
        target: "windows-x86_64",
        platform_alias: "windows-x64",
        policy: "stable",
        plugins: [
          {
            plugin_id: "pie-recorder",
            app_id: "pie-aicut",
            name: "Pie Recorder",
            name_en: "Pie Recorder",
            name_zh: "Pie Recorder",
            summary: "Multi-track capture",
            description: "Multi-track capture",
            kind: "recorder",
            trust_level: "official",
            author: "Pie AICut Team",
            license: "GPL-3.0-or-later",
            homepage_url: null,
            repo_url: null,
            icon_url: null,
            capabilities: ["screen-capture-cursorless"],
            protocol: { transport: "http-jsonrpc+sse", apiVersion: "1.0", defaultPort: 17431 },
            featured: true,
            sort_order: 10,
            compatible: true,
            latest_release: {
              version: "0.2.0",
              channel: "stable",
              published_at: "2026-12-08T10:00:00Z",
              min_app_version: "0.5.0",
              max_app_version: null,
              compatible: true,
              notes: "Ready",
              release_page_url: null,
              artifact: {
                target: "windows-x86_64",
                entrypoint: "bin/pie-recorder.exe",
                archive_format: "zip",
                preferred_url: "https://mirror.deskfamiliar.com/pie-recorder.zip",
                primary_url: "https://github.com/dsyze/pie-aicut-plugins/releases/download/v0.2.0/pie-recorder.zip",
                mirror_url: "https://mirror.deskfamiliar.com/pie-recorder.zip",
                sha256: "c".repeat(64),
                file_size: 4096,
              },
            },
          },
        ],
      },
      remoteRegistries: [],
      appVersion: "0.5.0",
      os: "windows",
      arch: "x86_64",
    });

    expect(items).toHaveLength(1);
    expect(items[0]!.installed).toBe(true);
    expect(items[0]!.hasUpdate).toBe(true);
    expect(items[0]!.runtime?.running).toBe(true);
    expect(items[0]!.artifact?.preferredUrl).toBe("https://mirror.deskfamiliar.com/pie-recorder.zip");
    expect(items[0]!.artifact?.fallbackUrls).toEqual([
      "https://github.com/dsyze/pie-aicut-plugins/releases/download/v0.2.0/pie-recorder.zip",
    ]);
  });

  it("makes zero remote network calls when offline mode is enabled", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const res = await syncPluginCatalog({
      hubPrefs: { ...DEFAULT_HUB_PREFS, networkMode: "offline" },
      offlineEnv: false,
      appVersion: "0.5.0",
      os: "windows",
      arch: "x86_64",
      lang: "zh-CN",
    });

    expect(res.offline).toBe(true);
    expect(res.hubReachable).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.items.map((i) => i.pluginId)).toEqual(["pie-recorder"]);
  });

  it("falls back to static official registry when Hub is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503 })),
    );

    const res = await syncPluginCatalog({
      hubPrefs: DEFAULT_HUB_PREFS,
      offlineEnv: false,
      appVersion: "0.5.0",
      os: "windows",
      arch: "x86_64",
      lang: "zh-CN",
    });

    expect(res.offline).toBe(false);
    expect(res.hubReachable).toBe(false);
    expect(res.items[0]!.source).toBe("fallback-official");
    expect(res.items[0]!.latestVersion).toBe("0.2.0");
    expect(res.items[0]!.hasUpdate).toBe(true);
  });
});
