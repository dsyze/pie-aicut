import { describe, expect, it } from "vitest";
import {
  getIconById,
  getIconCount,
  IconStickerSchema,
  listIconCategories,
  MotionCardItemSchema,
  parseInlineSvgSpec,
  searchIcons,
} from "./index.js";

describe("SVG Icon Catalog & Search", () => {
  it("contains over 1,500 built-in icons across both Lucide stroke and CC0 solid packs", () => {
    expect(getIconCount()).toBeGreaterThan(1500);
    const cats = listIconCategories();
    expect(cats.length).toBeGreaterThanOrEqual(8);

    const cpu = getIconById("cpu");
    expect(cpu).not.toBeNull();
    expect(cpu?.style).toBe("stroke");
    expect(cpu?.pack).toBe("lucide");
    expect(cpu?.paths.length).toBeGreaterThan(0);

    const star = getIconById("solid-star");
    expect(star).not.toBeNull();
    expect(star?.style).toBe("fill");
    expect(star?.pack).toBe("cc0-solid");
    expect(star?.license).toBe("CC0-1.0");

    // URI prefix normalization
    expect(getIconById("icon://lucide/cpu")?.id).toBe("cpu");
    expect(getIconById("icon://solid-star")?.id).toBe("solid-star");
  });

  it("supports bilingual Chinese and English search with style/category filtering", () => {
    const zhCpu = searchIcons({ q: "芯片", limit: 10 });
    expect(zhCpu.icons.some((i) => i.id === "cpu")).toBe(true);

    const zhWar = searchIcons({ q: "战争", limit: 10 });
    expect(zhWar.icons.some((i) => i.id === "solid-swords" || i.id === "swords" || i.id === "solid-shield")).toBe(true);

    const fillOnly = searchIcons({ q: "star", style: "fill", limit: 10 });
    expect(fillOnly.icons.length).toBeGreaterThan(0);
    expect(fillOnly.icons.every((i) => i.style === "fill")).toBe(true);

    // Search results stay compact (no raw path strings leaked to agent context)
    for (const item of zhCpu.icons) {
      expect("paths" in item).toBe(false);
    }
  });

  it("parses inline CC0 SVG markup and path:/fill: shorthands", () => {
    const p1 = parseInlineSvgSpec("path:M0 0L24 24");
    expect(p1?.style).toBe("stroke");
    expect(p1?.paths).toEqual(["M0 0L24 24"]);

    const p2 = parseInlineSvgSpec("fill:M12 2L22 22H2Z");
    expect(p2?.style).toBe("fill");

    const svg = parseInlineSvgSpec(`<svg viewBox="0 0 32 32"><path d="M4 4h24v24H4z"/></svg>`);
    expect(svg?.viewBox).toEqual([0, 0, 32, 32]);
    expect(svg?.paths).toEqual(["M4 4h24v24H4z"]);
  });

  it("validates icon fields on MotionCardItem and standalone IconSticker", () => {
    const card = MotionCardItemSchema.parse({
      id: "mc_icon_test",
      template: "flow-steps",
      title: "Pipeline",
      icon: "cpu",
      items: [{ label: "Step 1", icon: "rocket" }],
      from: { pct: 0 },
      to: { pct: 1 },
    });
    expect(card.icon).toBe("cpu");
    expect(card.items[0]?.icon).toBe("rocket");

    const sticker = IconStickerSchema.parse({
      id: "st_1",
      icon: "solid-star",
      x: 0.85,
      y: 0.2,
      size: 0.1,
      bgShape: "circle",
      bgColor: "theme-surface",
      animation: "pop",
      label: "重点",
      from: { sec: 0 },
      to: { sec: 5 },
    });
    expect(sticker.icon).toBe("solid-star");
    expect(sticker.bgShape).toBe("circle");
  });
});
