import { describe, expect, it } from "vitest";
import { EffectItemSchema } from "@mappie/schema";
import { collectActiveFlashes } from "./beat-effects.js";
import { filterEffectsAtProjectTime } from "./effects-pipeline.js";
import {
  collectActiveFocusEffects,
  computeFocusZoomViewport,
  computeMagnifierGeometry,
  isFocusEffect,
} from "./focus-effects.js";
import { buildPenStrokes, computeCursorSchedule, formatKeyLabel } from "./motion-templates-course.js";

const W = 1920;
const H = 1080;

it("continues absolute flashes and shakes across a scene boundary", () => {
  const effects = ["flash", "shake", "letterbox"].map((asset) => EffectItemSchema.parse({
    asset: `asset://official/effect-${asset}`, from: { abs: 1.75 }, to: { abs: 2.25 },
  }));
  for (const [time, start] of [[1.875, 0], [2.125, 2]] as const) {
    const selected = filterEffectsAtProjectTime(effects, time);
    const resolve = (anchor: { abs: number } | object) => "abs" in anchor ? Number(anchor.abs) - start : 0;
    expect(collectActiveFlashes(selected, time - start, 2, resolve)[0]?.elapsedSec).toBe(time - 1.75);
    expect(collectActiveFocusEffects(selected, time - start, 2, resolve)[0]?.elapsedSec).toBe(time - 1.75);
    expect(selected).toHaveLength(3);
  }
  expect(filterEffectsAtProjectTime(effects, 2.25)).toHaveLength(0);
});

describe("focus-effects: focus zoom viewport", () => {
  const params = { x: 0.8, y: 0.2, zoom: 2, easeSec: 0.5 };

  it("is the identity at the very start and end of the window", () => {
    for (const [el, re] of [
      [0, 4],
      [4, 0],
    ] as const) {
      const vp = computeFocusZoomViewport(W, H, params, el, re, 4);
      expect(vp.zoom).toBeCloseTo(1, 5);
      expect(vp.sx).toBeCloseTo(0, 3);
      expect(vp.sw).toBeCloseTo(W, 3);
    }
  });

  it("reaches the target zoom while held and never samples outside the frame", () => {
    const vp = computeFocusZoomViewport(W, H, { ...params, x: 0.99, y: 0.01 }, 2, 2, 4);
    expect(vp.zoom).toBeCloseTo(2, 5);
    expect(vp.sw).toBeCloseTo(W / 2, 3);
    expect(vp.sx).toBeGreaterThanOrEqual(0);
    expect(vp.sy).toBeGreaterThanOrEqual(0);
    expect(vp.sx + vp.sw).toBeLessThanOrEqual(W + 1e-6);
    expect(vp.sy + vp.sh).toBeLessThanOrEqual(H + 1e-6);
  });

  it("pans toward toX/toY during the hold", () => {
    const a = computeFocusZoomViewport(W, H, { x: 0.3, y: 0.5, toX: 0.7, toY: 0.5, zoom: 2, easeSec: 0.5 }, 0.6, 5.4, 6);
    const b = computeFocusZoomViewport(W, H, { x: 0.3, y: 0.5, toX: 0.7, toY: 0.5, zoom: 2, easeSec: 0.5 }, 5.4, 0.6, 6);
    expect(b.sx).toBeGreaterThan(a.sx);
  });
});

describe("focus-effects: magnifier geometry", () => {
  it("centers the lens on the sampled point and samples a (2r/zoom) square", () => {
    const g = computeMagnifierGeometry(W, H, { x: 0.5, y: 0.5, zoom: 2, radius: 0.2 }, 2, 2, 4);
    expect(g.cx).toBeCloseTo(W / 2, 3);
    expect(g.detailBubble).toBe(false);
    expect(g.ss).toBeCloseTo((2 * g.r) / 2, 3);
    expect(g.alpha).toBe(1);
  });

  it("supports detail-bubble mode and clamps the sample square inside the frame", () => {
    const g = computeMagnifierGeometry(W, H, { x: 0.0, y: 1.0, lensX: 0.8, lensY: 0.3, zoom: 3 }, 2, 2, 4);
    expect(g.detailBubble).toBe(true);
    expect(g.cx).toBeCloseTo(0.8 * W, 3);
    expect(g.sx).toBeGreaterThanOrEqual(0);
    expect(g.sy + g.ss).toBeLessThanOrEqual(H + 1e-6);
  });

  it("fades in at the start of the window", () => {
    expect(computeMagnifierGeometry(W, H, {}, 0, 4, 4).alpha).toBe(0);
  });
});

describe("focus-effects: activation windows", () => {
  const resolve = (a: { sec?: number; pct?: number }) => ("sec" in a && a.sec !== undefined ? a.sec : (a.pct ?? 0) * 10);
  const effects = [
    { asset: "asset://official/effect-magnifier", enabled: true, params: {}, from: { sec: 2 }, to: { sec: 5 } },
    { asset: "asset://official/effect-focus-zoom", enabled: true, params: {} },
    { asset: "asset://official/effect-vignette", enabled: true, params: {} },
    { asset: "asset://official/effect-magnifier", enabled: false, params: {} },
  ];

  it("recognises only enabled focus effects", () => {
    expect(effects.map(isFocusEffect)).toEqual([true, true, false, false]);
  });

  it("respects from/to and defaults to the whole scene", () => {
    const at1 = collectActiveFocusEffects(effects, 1, 10, resolve as never);
    expect(at1.map((e) => e.id)).toEqual(["effect-focus-zoom"]);
    const at3 = collectActiveFocusEffects(effects, 3, 10, resolve as never);
    expect(at3.map((e) => e.id)).toEqual(["effect-magnifier", "effect-focus-zoom"]);
    expect(at3[0]!.elapsedSec).toBeCloseTo(1);
    expect(at3[0]!.remainSec).toBeCloseTo(2);
  });
});

describe("course cards helpers", () => {
  it("maps common key names to glyphs", () => {
    expect(formatKeyLabel("cmd")).toBe("⌘");
    expect(formatKeyLabel("shift")).toBe("⇧ Shift");
    expect(formatKeyLabel("p")).toBe("P");
    expect(formatKeyLabel("Ctrl")).toBe("Ctrl");
  });

  it("schedules cursor arrivals in order within the card window", () => {
    const { arrive, leave } = computeCursorSchedule(3, 6);
    expect(arrive[0]).toBeLessThan(arrive[1]!);
    expect(arrive[1]).toBeLessThan(arrive[2]!);
    expect(arrive[2]!).toBeLessThan(6);
    expect(leave[0]!).toBeLessThan(arrive[1]!);
  });

  it("builds deterministic hand-drawn strokes for every pen shape", () => {
    const shapes = ["circle", "box", "underline", "arrow", "check", "cross"] as const;
    for (const sh of shapes) {
      const a = buildPenStrokes(sh, [[400, 300], [700, 420]], 60, "seed");
      const b = buildPenStrokes(sh, [[400, 300], [700, 420]], 60, "seed");
      expect(a.length).toBeGreaterThan(0);
      expect(a).toEqual(b);
      for (const st of a) expect(st.length).toBeGreaterThanOrEqual(2);
    }
    expect(buildPenStrokes("arrow", [[0, 0], [100, 0]], 40, "x")).toHaveLength(3);
    expect(buildPenStrokes("box", [[0, 0], [100, 100]], 40, "x")).toHaveLength(4);
  });
});
