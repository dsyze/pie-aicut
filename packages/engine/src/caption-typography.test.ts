import { describe, expect, it, vi } from "vitest";
import { CaptionStyleSchema, findKeywordTime, MappieProjectSchema, type CaptionStyle } from "@mappie/schema";
import { captionTextClip, resolveCaptionStyle } from "./caption-styles.js";
import { renderOverlayChrome } from "./overlay-canvas.js";
import { inspectSafeArea } from "./safe-area.js";

function fixture() {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "captions", title: "Caption track", aspect: "9:16", resolution: [1080, 1920] },
    captionStyle: {
      fontFamily: "思源宋体", fontSize: 58, y: 0.705, color: "#ffffff",
      strokeWidth: 0, shadowColor: "#000000aa", shadowBlur: 8, shadowY: 3,
    },
    scenes: [{
      id: "talk",
      captionStyle: { fontWeight: 600 },
      voice: {
        durationSec: 3,
        captions: [
          { text: "第一句", start: 0, end: 1 },
          { text: "重点句", start: 1, end: 2, color: "#ffda65" },
          {
            text: "占位", start: 2, end: 3, maxCharsPerLine: 3,
            spans: [{ text: "这里" }, { text: "有重点", color: "#ffda65" }],
            words: [{ text: "这里有", start: 2, end: 2.5 }, { text: "重点", start: 2.5, end: 3 }],
          },
        ],
      },
    }],
  });
}

function drawCue(index: number) {
  const project = fixture();
  const scene = project.scenes[0]!;
  const cue = scene.voice.captions[index]!;
  const fills: Array<{ text: string; font: string; color: string; shadow: number }> = [];
  const context = {
    font: "", fillStyle: "", globalAlpha: 1, shadowBlur: 0,
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(),
    strokeText: vi.fn(),
    fillText(text: string) {
      fills.push({ text, font: this.font, color: this.fillStyle, shadow: this.shadowBlur });
    },
    measureText(text: string) {
      const fontSize = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 58);
      return { width: fontSize * [...text].length };
    },
  };
  const box = renderOverlayChrome(context as unknown as CanvasRenderingContext2D, 1080, 1920, {
    project, scene, localSec: cue.start, activeCaption: cue.text, activeCaptionCue: cue,
  })!;
  return { project, scene, context, cue, box, fills };
}

describe("documentary caption typography", () => {
  it("renders an independent caption track with project, scene and cue overrides", () => {
    const first = drawCue(0);
    expect(first.scene.voice.file).toBeUndefined();
    expect(first.fills[0]).toMatchObject({ font: expect.stringContaining('600 58px "思源宋体"'), color: "#ffffff", shadow: 8 });
    expect(first.context.strokeText).not.toHaveBeenCalled();
    expect(first.box.kind).toBe("caption");
    expect((first.box.y + first.box.height / 2) / 1920).toBeCloseTo(0.705, 3);
    expect(drawCue(1).fills[0]?.color).toBe("#ffda65");
  });

  it("wraps across spans without changing the text or keyword timing and reports rendered lines", () => {
    const { scene, cue, box, fills } = drawCue(2);
    expect(cue.text).toBe("这里有重点");
    expect(box.label).toBe("这里有\n重点");
    expect(fills.filter((f) => f.color === "#ffda65").map((f) => f.text).join("")).toBe("有重点");
    expect(findKeywordTime(scene.voice.captions, "重点", 2)).toBe(2.5);
    const diagnostics = inspectSafeArea([box], 1080, 1920, "douyin", 12, scene.captionStyle);
    expect(diagnostics.map((d) => d.code)).toEqual(["CAPTION_MULTILINE"]);
  });

  it("keeps legacy modes on their own rendering paths", () => {
    const cue = { text: "旧字幕", start: 0, end: 1 };
    for (const mode of ["documentary", "karaoke", "word-pop", "none"] satisfies CaptionStyle[]) {
      expect(resolveCaptionStyle(mode, { y: 0.3 })).toBe(mode);
      expect(captionTextClip(mode, cue)).toBeNull();
    }
    expect(captionTextClip("documentary", { ...cue, color: "#ffda65" })?.color).toBe("#ffda65");
  });

  it("passes through text boxes, validates limits, and preserves explicit line breaks", () => {
    const box = { color: "#121212aa", paddingX: 16, radius: 12 };
    const style = CaptionStyleSchema.parse({ box, maxCharsPerLine: 2 });
    const clip = captionTextClip(style, { text: "𠮷乙\n丙丁戊", start: 0, end: 1 })!;
    expect(clip.text).toBe("𠮷乙\n丙丁\n戊");
    expect(clip.box).toEqual(box);
    expect(CaptionStyleSchema.safeParse({ maxCharsPerLine: 0 }).success).toBe(false);
    expect(CaptionStyleSchema.safeParse({ y: 1.1 }).success).toBe(false);
  });
});
