import { describe, expect, it } from "vitest";
import { createChinaStarterProject } from "@mappie/schema";
import { diagnoseAndRepairProjectJson } from "./ai-project-repair";
import { buildAttributionSummary, scanProjectPolyphones } from "./polyphone-qc";
import {
  attachPhotoAsScenePip,
  CURATED_HISTORICAL_PHOTOS,
  parseWikimediaSearchResponse,
} from "./wikimedia-search";

describe("Milestone 4 core modules", () => {
  it("detects high-risk historical polyphones and builds attribution summary", () => {
    const project = createChinaStarterProject();
    project.scenes[0]!.voice.narration = "武昌起义后，长沙都督宣布独立，重庆与吐蕃亦传檄响应。";
    project.media.push({
      id: "m1",
      file: "/examples/xinhai-imported/media/S36-P01.jpg",
      caption: "清帝退位诏书",
      license: "Public domain",
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Abdication.jpg",
    });

    const hits = scanProjectPolyphones(project);
    const terms = hits.map((h) => h.term);
    expect(terms).toContain("都督");
    expect(terms).toContain("重庆");
    expect(terms).toContain("吐蕃");
    expect(terms).toContain("传檄");

    const credits = buildAttributionSummary(project);
    expect(credits).toContain("清帝退位诏书");
    expect(credits).toContain("Public domain");
    expect(credits).toContain("Mapzen Terrarium");
  });

  it("auto-repairs markdown-wrapped AI JSON with missing fields and invalid hex colors", () => {
    const brokenAiOutput = `好的，这是为您生成的赤壁之战初稿：
\`\`\`json
{
  "meta": { "title": "赤壁之战测试" },
  "factions": {
    "wei": { "name": "曹魏", "fill": "369" }
  },
  "scenes": [
    {
      "title": "南下荆州",
      "voice": { "durationSec": 0, "narration": "建安十三年秋，曹操南下。" },
      "territoryChanges": [
        { "regionId": "hb", "toFaction": "unknown_faction", "at": { "pct": 0.2 } }
      ]
    }
  ]
}
\`\`\`
希望对你有帮助！`;

    const res = diagnoseAndRepairProjectJson(brokenAiOutput);
    expect(res.ok).toBe(true);
    expect(res.project).not.toBeNull();
    expect(res.project!.schemaVersion).toBe(1);
    expect(res.project!.factions.wei!.fill).toBe("#336699");
    expect(res.project!.scenes[0]!.id).toBe("S01");
    expect(res.project!.scenes[0]!.voice.durationSec).toBe(8);
    expect(res.project!.scenes[0]!.territoryChanges[0]!.toFaction).toBe("wei");
    expect(res.repairs.length).toBeGreaterThanOrEqual(4);
  });

  it("parses Wikimedia Commons API response and attaches photo as scene PiP", () => {
    const mockApi = {
      query: {
        pages: {
          "42": {
            pageid: 42,
            title: "File:Wuchang Uprising 1911.jpg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wuchang.jpg",
                thumburl: "https://upload.wikimedia.org/wuchang-thumb.jpg",
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Wuchang_Uprising_1911.jpg",
                width: 1600,
                height: 1000,
                extmetadata: {
                  LicenseShortName: { value: "Public domain" },
                  Artist: { value: "<b>Unknown</b>" },
                  ImageDescription: { value: "<p>1911 Wuchang</p>" },
                },
              },
            ],
          },
          "99": {
            pageid: 99,
            title: "File:Copyrighted.jpg",
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/nope.jpg",
                extmetadata: { LicenseShortName: { value: "All rights reserved" } },
              },
            ],
          },
        },
      },
    };

    const items = parseWikimediaSearchResponse(mockApi);
    expect(items).toHaveLength(1);
    expect(items[0]!.title).toBe("Wuchang Uprising 1911");
    expect(items[0]!.author).toBe("Unknown");

    const project = createChinaStarterProject();
    const updated = attachPhotoAsScenePip(project, project.scenes[0]!.id, CURATED_HISTORICAL_PHOTOS[0]!, "bottom-right");
    expect(updated.media.some((m) => m.id === "wm-1001")).toBe(true);
    expect(updated.scenes[0]!.pip.some((p) => p.mediaId === "wm-1001")).toBe(true);
  });
});
