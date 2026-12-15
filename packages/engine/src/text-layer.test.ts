import { describe, expect, it, vi } from "vitest";
import { TextClipSchema, type TextClip } from "@mappie/schema";
import { drawTextClip, type ActiveTextClip } from "./text-layer.js";

/** Every glyph is as wide as the font size; letter spacing is added after each glyph, as in browsers. */
function fakeCtx(nativeSpacing = true) {
  const fills: Array<{ text: string; x: number; y: number }> = [];
  const ctx = {
    font: "10px sans",
    ...(nativeSpacing ? { letterSpacing: "0px" } : {}),
    globalAlpha: 1,
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    strokeText: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    moveTo: vi.fn(),
    arcTo: vi.fn(),
    closePath: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fillText: (text: string, x: number, y: number) => fills.push({ text, x, y }),
    measureText(text: string) {
      const px = Number(/([\d.]+)px/.exec(this.font)![1]);
      const spacing = nativeSpacing ? Number.parseFloat((this as { letterSpacing?: string }).letterSpacing!) : 0;
      return { width: [...text].length * (px + spacing) };
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
}

function active(patch: Partial<TextClip>): ActiveTextClip {
  return {
    clip: TextClipSchema.parse({ id: "t", text: "影子", fadeSec: 0, from: { sec: 0 }, to: { sec: 2 }, ...patch }),
    elapsedSec: 1,
    durationSec: 2,
    clipStartSec: 0,
    sceneDurationSec: 2,
    captions: [],
    leadSec: 0,
  };
}

describe("text clips", () => {
  it("centres mixed sizes as one line and includes padding and the border in layout bounds", () => {
    const { ctx, fills } = fakeCtx();
    const box = drawTextClip(ctx, 1080, 1920, active({
      fontSize: 100, lineHeight: 1, letterSpacing: 0.1,
      spans: [{ text: "甲" }, { text: "乙", fontSize: 60, strokeWidth: 3, color: "#ffdd44" }],
      box: { color: "#000000", paddingX: 20, paddingY: 10, radius: 9, borderWidth: 4, borderColor: "#ffffff" },
    }))!;
    expect(box).toMatchObject({ text: "甲乙", width: 214, height: 124, x: 433, y: 898 });
    expect(fills.map((fill) => fill.x)).toEqual([-85, 25]);
    expect(ctx.strokeText).toHaveBeenCalledExactlyOnceWith("乙", 25, 0);
    expect(ctx.fillStyle).toBe("#ffdd44");
    expect(ctx.fill).toHaveBeenCalledOnce();
    expect(ctx.stroke).toHaveBeenCalledOnce();
  });

  it("wraps by measured span width across inline style changes and explicit line breaks", () => {
    const { ctx } = fakeCtx();
    const layout = drawTextClip(ctx, 1080, 1920, active({
      fontSize: 100, lineHeight: 1, maxWidth: 0.15,
      spans: [{ text: "一" }, { text: "二三\n四", fontSize: 60 }],
    }))!;
    expect(layout.lines).toEqual(["一二", "三", "四"]);
    expect(layout.width).toBe(160);
    expect(layout.height).toBe(220);
  });

  it("sizes text by the short edge, so 16:9 and 9:16 match", () => {
    const wide = drawTextClip(fakeCtx().ctx, 1920, 1080, active({ fontSize: 100 }))!;
    const tall = drawTextClip(fakeCtx().ctx, 1080, 1920, active({ fontSize: 100 }))!;
    expect(wide.width).toBeCloseTo(200);
    expect(tall.width).toBeCloseTo(200);
  });

  it.each([true, false])("centres spaced text without the trailing gap (native letterSpacing: %s)", (native) => {
    const { ctx, fills } = fakeCtx(native);
    const box = drawTextClip(ctx, 1080, 1920, active({ fontSize: 100, letterSpacing: 0.5 }))!;
    expect(box.width).toBeCloseTo(250); // 100 + 50 + 100
    expect(box.x + box.width / 2).toBeCloseTo(540);
    expect(fills[0]!.x).toBeCloseTo(-125);
    expect(fills).toHaveLength(native ? 1 : 2);
  });

  it("puts the chosen corner of the block on the anchor", () => {
    const box = drawTextClip(
      fakeCtx().ctx, 1080, 1920,
      active({ fontSize: 100, lineHeight: 1, text: "一\n二三", x: 0.1, y: 0.9, align: "left", valign: "bottom" }),
    )!;
    expect(box.x).toBeCloseTo(108);
    expect(box.y + box.height).toBeCloseTo(1728);
    expect(box.width).toBeCloseTo(200);
    expect(box.height).toBeCloseTo(200);
  });

  it("wraps at maxWidth", () => {
    const { ctx, fills } = fakeCtx();
    drawTextClip(ctx, 1000, 2000, active({ fontSize: 108, text: "一二三四五", maxWidth: 0.35 }));
    expect(fills.map((f) => f.text)).toEqual(["一二三", "四五"]);
  });

  it("draws nothing for blank text and fully faded text", () => {
    expect(drawTextClip(fakeCtx().ctx, 1080, 1920, active({ text: " \n " }))).toBeNull();
    expect(drawTextClip(fakeCtx().ctx, 1080, 1920, active({ opacity: 0 }))).toBeNull();
  });

  it("warns when the font is not installed", () => {
    const box = drawTextClip(fakeCtx().ctx, 1080, 1920, active({ fontFamily: "No Such Font" }))!;
    expect(box.warning?.code).toBe("font-missing");
    expect(drawTextClip(fakeCtx().ctx, 1080, 1920, active({}))!.warning).toBeUndefined();
  });
});
