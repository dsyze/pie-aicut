import { describe, expect, it } from "vitest";
import { BUILTIN_OFFICIAL_ASSETS, TextClipSchema, updateSpanText } from "./index.js";

const base = { id: "t", from: { sec: 0 }, to: { sec: 1 } };

describe("rich text and official styles", () => {
  it("shares canonical text when saving, editing and reparsing spans", () => {
    const spans = [{ text: "前" }, { text: "关键词", color: "#ffae33", fontWeight: 800 }];
    const clip = TextClipSchema.parse({ ...base, text: "过期文字", spans });
    expect(clip.text).toBe("前关键词");
    const edited = updateSpanText(clip.spans!, 1, "高亮");
    expect(edited).toEqual({ spans: [spans[0], { ...spans[1], text: "高亮" }], text: "前高亮" });
    expect(TextClipSchema.parse({ ...base, spans: edited.spans }).text).toBe(edited.text);
    expect(clip.text).toBe("前关键词");
  });

  it("resolves all six textStyle assets before defaults, preserving explicit fields", () => {
    const styles = BUILTIN_OFFICIAL_ASSETS.filter((asset) => asset.kind === "textStyle");
    expect(styles).toHaveLength(6);
    for (const { uri } of styles) {
      const clip = TextClipSchema.parse({ ...base, text: "样式", style: uri });
      expect(clip.fontSize).not.toBe(72);
      expect(TextClipSchema.parse(clip)).toEqual(clip);
    }
    const clip = TextClipSchema.parse({
      ...base, text: "标签", style: "asset://official/textstyle-cream", fontSize: 77, box: { radius: 0 },
    });
    expect(clip).toMatchObject({ fontSize: 77, box: { radius: 0, paddingX: 34, color: "#fff2d8" } });
    expect(TextClipSchema.safeParse({ ...clip, style: "unknown" }).success).toBe(false);
    expect(TextClipSchema.safeParse({ ...clip, spans: [{ text: "a", fontSize: -1 }] }).success).toBe(false);
  });
});
