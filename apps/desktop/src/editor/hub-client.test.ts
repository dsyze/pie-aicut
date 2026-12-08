import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bucketFromInstallHash,
  buildTelemetryPayload,
  DEFAULT_HUB_PREFS,
  dismissNoticeId,
  fetchBootstrap,
  hasSentTelemetryToday,
  isHubOfflineEffective,
  loadDismissedNoticeIds,
  loadHubPrefs,
  markTelemetrySentToday,
  normalizeEncoderKind,
  saveHubPrefs,
  sendTelemetryPing,
  sha256Hex,
  type BootstrapData,
} from "./hub-client";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe("hub-client", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", new MemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hashes UUIDs to 64-char lowercase hex and derives deterministic 0..99 bucket", async () => {
    const hash = await sha256Hex("550e8400-e29b-41d4-a716-446655440000");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const b1 = bucketFromInstallHash(hash);
    const b2 = bucketFromInstallHash(hash);
    expect(b1).toBe(b2);
    expect(b1).toBeGreaterThanOrEqual(0);
    expect(b1).toBeLessThan(100);
  });

  it("normalizes encoder names into the strict telemetry whitelist", () => {
    expect(normalizeEncoderKind("h264_nvenc", true)).toBe("h264_nvenc");
    expect(normalizeEncoderKind("h264_videotoolbox", true)).toBe("h264_videotoolbox");
    expect(normalizeEncoderKind("h264_amf", true)).toBe("h264_amf");
    expect(normalizeEncoderKind("h264_qsv", true)).toBe("h264_qsv");
    expect(normalizeEncoderKind("libx264", true)).toBe("libx264");
    expect(normalizeEncoderKind("h264_nvenc", false)).toBe("none");
    expect(normalizeEncoderKind("browser-preview", true)).toBe("unknown");
  });

  it("persists hub preferences and respects PIE_AICUT_OFFLINE env override", () => {
    expect(loadHubPrefs()).toEqual(DEFAULT_HUB_PREFS);
    saveHubPrefs({ networkMode: "offline", updateChannel: "patch", telemetryEnabled: false });
    const loaded = loadHubPrefs();
    expect(loaded).toEqual({
      networkMode: "offline",
      updateChannel: "patch",
      telemetryEnabled: false,
    });
    expect(isHubOfflineEffective(DEFAULT_HUB_PREFS, true)).toBe(true);
    expect(isHubOfflineEffective(DEFAULT_HUB_PREFS, false)).toBe(false);
    expect(isHubOfflineEffective(loaded, false)).toBe(true);
  });

  it("persists dismissed notice IDs and daily telemetry sent flag", () => {
    expect(loadDismissedNoticeIds()).toEqual([]);
    expect(dismissNoticeId(12)).toEqual([12]);
    expect(dismissNoticeId(12)).toEqual([12]);
    expect(dismissNoticeId(19)).toEqual([12, 19]);

    const today = new Date("2026-12-07T10:00:00Z");
    const tomorrow = new Date("2026-12-08T10:00:00Z");
    expect(hasSentTelemetryToday(today)).toBe(false);
    markTelemetrySentToday(today);
    expect(hasSentTelemetryToday(today)).toBe(true);
    expect(hasSentTelemetryToday(tomorrow)).toBe(false);
  });

  it("calls bootstrap endpoint with expected query params and omits bucket when stateless", async () => {
    const sampleData: BootstrapData = {
      app_id: "pie-aicut",
      current_version: "0.1.0",
      policy: "stable",
      has_update: true,
      update_level: "recommended",
      min_supported_version: null,
      latest_release: {
        version: "0.2.0",
        channel: "stable",
        published_at: "2026-12-10T08:00:00Z",
        notes: "New release",
        release_page_url: "https://github.com/dsyze/mappie-studio/releases/tag/v0.2.0",
        artifact: {
          target: "windows-x86_64",
          preferred_url: "https://mirror.deskfamiliar.com/pie-aicut/v0.2.0/setup.exe",
          primary_url: "https://github.com/dsyze/mappie-studio/releases/download/v0.2.0/setup.exe",
          mirror_url: "https://mirror.deskfamiliar.com/pie-aicut/v0.2.0/setup.exe",
          sha256: "abc",
          file_size: 26214400,
          updater_ready: true,
        },
      },
      notices: [],
      telemetry_enabled: true,
    };

    const calls: string[] = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({ success: true, code: "ok", message: null, data: sampleData }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const stateless = await fetchBootstrap({
      version: "0.1.0",
      os: "windows",
      arch: "x86_64",
      policy: "patch",
      lang: "zh-CN",
      baseUrl: "http://127.0.0.1:9230",
      fetchImpl: fakeFetch,
    });
    expect(stateless?.has_update).toBe(true);
    expect(calls[0]).toContain("/v1/apps/pie-aicut/bootstrap?");
    expect(calls[0]).toContain("policy=patch");
    expect(calls[0]).not.toContain("bucket=");

    await fetchBootstrap({
      version: "0.1.0",
      os: "windows",
      arch: "x86_64",
      bucket: 42,
      baseUrl: "http://127.0.0.1:9230",
      fetchImpl: fakeFetch,
    });
    expect(calls[1]).toContain("bucket=42");
  });

  it("sends zero-PII telemetry ping and handles network/HTTP errors silently", async () => {
    const hash = await sha256Hex("random-local-uuid-test");
    const payload = buildTelemetryPayload({
      installHash: hash,
      appVersion: "0.1.0",
      channel: "stable",
      os: "windows",
      arch: "x86_64",
      locale: "zh-CN",
      renderer: "webgpu",
      hasFfmpeg: true,
      encoder: "h264_nvenc",
      mcpBridgeUsed: true,
      installedPlugins: ["pie-recorder"],
    });

    let sentBody = "";
    const okFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      sentBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({ success: true, code: "ok", message: null, data: { accepted: true } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    expect(await sendTelemetryPing({ payload, fetchImpl: okFetch })).toBe(true);
    const parsed = JSON.parse(sentBody);
    expect(parsed.install_hash).toBe(hash);
    expect(parsed.renderer).toBe("webgpu");
    expect(parsed.metrics.encoder).toBe("h264_nvenc");
    expect(parsed.metrics.mcp_bridge_used).toBe(true);

    const errFetch = vi.fn(async () => new Response("forbidden", { status: 403 })) as unknown as typeof fetch;
    expect(await sendTelemetryPing({ payload, fetchImpl: errFetch })).toBe(false);
  });
});
