import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { generateRanges, schemaRows, toolRows } from "./generate-agent-ranges.mjs";

describe("agent numeric reference", () => {
  it("keeps the published ranges in sync with validated fields and builtin tool schemas", () => {
    const committed = readFileSync(new URL("../docs/AGENT_NUMERIC_RANGES.md", import.meta.url), "utf8");
    expect(committed.replaceAll("\r\n", "\n"), "Run pnpm exec tsx tools/generate-agent-ranges.mjs").toBe(generateRanges());
  });

  it("indexes optional, wrapped, tuple, literal, shared, and recursive Zod fields", () => {
    const { rows, anchors } = schemaRows();
    const video = "project.scenes[].videoClips[]";
    expect(rows).toContainEqual([video + ".sourceRotate", "枚举", "0、90、180、270", "—"]);
    expect(rows).toContainEqual([video + ".rect[2]", "数值", "(0, 1]", "—"]);
    expect(rows).toContainEqual([video + ".keyframes[].x", "数值", "[-1, 1]", "—"]);
    expect(rows).toContainEqual([video + ".backdrop.blurPx", "数值", "[0, 120]", 48]);
    expect(rows).toContainEqual(["project.scenes[].textClips[].spans[].fontWeight", "整数", "[100, 900]", "—"]);
    expect(rows).toContainEqual(["project.scenes[].voice.captions[].box.radius", "数值", "[0, 1000]", "—"]);
    expect(rows).toContainEqual(["motion.nodes[][type=line].dash[]", "数值", "≥ 0", "—"]);
    expect(rows).toContainEqual(["TimeAnchor.occurrence", "整数", "≥ 1", "—"]);
    expect(anchors).toContain(video + ".keyframes[].at");
    expect(anchors).toContain("project.scenes[].imageClips[].keyframes[].at");
  });

  it("does not confuse asset parameter defaults with tool input bounds", () => {
    expect(toolRows()).toContainEqual(["audio_qc_check.minBgmUnderVoiceDb", "数值", "≥ 0", 12]);
    expect(toolRows()).toContainEqual(["tasks_config.maxConcurrentExports", "整数", "[1, 3]", "—"]);
    expect(generateRanges()).toContain("`theme-swiss-mono.captionScale` | 数值 | [0.7, 1.6]");
  });
});
