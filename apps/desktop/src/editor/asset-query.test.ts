import { AssetRecordSchema, createBlankStudioProject } from "@mappie/schema";
import { describe, expect, it, vi } from "vitest";
import { executeAgentBridgeCommand, executeAgentBridgeCommandAsync, type AgentBridgeHost } from "./agent-bridge";
import { createEmptyReviewDoc } from "./review-notes";

const p = createBlankStudioProject();
const host = { getProject: () => p, getReviewDoc: () => createEmptyReviewDoc(p) } as AgentBridgeHost;

describe("agent asset search", () => {
  it("matches media roles and manifest mood without treating every audio result as BGM", async () => {
    const assets = [
      { id: "bgm-tea", mood: "温馨", bpm: 98, durationSec: 35 },
      { id: "moments", tags: ["BGM", "温馨"] },
      { id: "bell", sfxCategory: "ui", mood: "温馨" },
      { id: "video", mood: "温馨" },
    ].map(item => AssetRecordSchema.parse({
      kind: "media", name: item.id, source: "local", uri: "asset://local/" + item.id, ...item,
    }));
    const listAssets = vi.fn(async () => assets);
    const search = (params: Record<string, unknown>) =>
      executeAgentBridgeCommandAsync("assets_list", params, { ...host, listAssets });
    expect(await search({ kind: "bgm", source: "local", q: "温馨" })).toMatchObject({
      ok: true, data: { count: 2, assets: assets.slice(0, 2) },
    });
    expect(listAssets).toHaveBeenCalledWith({ kind: "media", source: "local" });
    expect(await search({ kind: "sfx", query: "BELL" })).toMatchObject({
      ok: true, data: { count: 1, assets: [assets[2]] },
    });
  });

  it("lists official BGM, sticker, and style assets without a running Studio", () => {
    for (const kind of ["bgm", "sticker", "textStyle"]) {
      const r = executeAgentBridgeCommand("assets_list", { kind }, host);
      expect(r.ok && (r.data as { count: number }).count).toBeGreaterThan(0);
    }
    const sweat = executeAgentBridgeCommand("assets_list", { kind: "sticker", q: "汗珠" }, host);
    expect(sweat).toMatchObject({ ok: true, data: { count: 2 } });
  });

  it("returns credited, downloadable music for a warm talking-head cut", () => {
    const r = executeAgentBridgeCommand("assets_list", { kind: "bgm", q: "温馨" }, host);
    expect(r).toMatchObject({ ok: true, data: { count: 2, assets: [
      { id: "bgm-km-light-thought-var-1", mood: "温馨", bpm: 133, license: "CC-BY-4.0" },
      { id: "bgm-km-laid-back-guitars", mood: "温馨", bpm: 85, license: "CC-BY-4.0" },
    ] } });
  });

  it.each(["无奈", "汗珠", "点赞"])("finds recolorable SVG reactions for %s", q => {
    const r = executeAgentBridgeCommand("icons_search", { q }, host);
    expect(r.ok && (r.data as { matched: number }).matched).toBeGreaterThan(0);
  });
});
