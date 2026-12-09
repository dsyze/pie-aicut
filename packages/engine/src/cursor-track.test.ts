import { describe, expect, it } from "vitest";
import {
  computeClipZoomViewport,
  evaluateCursorAtTime,
  parseCursorTrackJsonl,
  projectCursorIntoContentRect,
} from "./cursor-track.js";

describe("cursor-track & clip-local zoomTracks", () => {
  it("parses events.jsonl and interpolates smoothed cursor position, shape, and click ripples", () => {
    const jsonl = [
      JSON.stringify({ tSec: 0.0, type: "mouse_move", x: 0.1, y: 0.2, inBounds: true }),
      JSON.stringify({ tSec: 0.5, type: "cursor_shape", shape: "pointer" }),
      JSON.stringify({ tSec: 1.0, type: "mouse_move", x: 0.5, y: 0.6, inBounds: true }),
      JSON.stringify({ tSec: 1.0, type: "mouse_down", x: 0.5, y: 0.6, button: "left", inBounds: true }),
      JSON.stringify({ tSec: 2.0, type: "mouse_move", x: 0.9, y: 0.8, inBounds: true }),
    ].join("\n");

    const track = parseCursorTrackJsonl(jsonl);
    expect(track.moves.length).toBe(4);
    expect(track.clicks.length).toBe(1);
    expect(track.shapes.length).toBe(1);

    const mid = evaluateCursorAtTime(track, 1.1, { smoothMs: 0, clickRipple: true });
    expect(mid).not.toBeNull();
    expect(mid!.visible).toBe(true);
    expect(mid!.shape).toBe("pointer");
    expect(mid!.pressed).toBe(true);
    expect(mid!.ripples.length).toBe(1);
    expect(mid!.ripples[0]!.progress).toBeGreaterThan(0.15);
    expect(mid!.ripples[0]!.progress).toBeLessThan(0.35);

    const later = evaluateCursorAtTime(track, 1.8, { smoothMs: 45, clickRipple: true });
    expect(later).not.toBeNull();
    expect(later!.pressed).toBe(false);
    expect(later!.ripples.length).toBe(0);
  });

  it("computes clamped clip-local zoom viewport and projects cursor accurately inside zoomed crop", () => {
    const vp = computeClipZoomViewport(
      [
        {
          startSec: 1.0,
          endSec: 4.0,
          x: 0.85,
          y: 0.2,
          zoom: 2.0,
          easeSec: 0.4,
          timebase: "media",
        },
      ],
      2.5, // fully held mid-window
      2.5,
      1920,
      1080,
    );
    expect(vp).not.toBeNull();
    expect(vp!.zoom).toBeCloseTo(2.0, 2);
    expect(vp!.sw).toBeCloseTo(960, 1);
    expect(vp!.sh).toBeCloseTo(540, 1);
    // Clamped inside [0, 1920-960] and [0, 1080-540]
    expect(vp!.sx).toBeGreaterThanOrEqual(0);
    expect(vp!.sx + vp!.sw).toBeLessThanOrEqual(1920.01);
    expect(vp!.sy).toBeGreaterThanOrEqual(0);
    expect(vp!.sy + vp!.sh).toBeLessThanOrEqual(1080.01);

    // Cursor at crop center must project to destRect center
    const centerNormX = (vp!.sx + vp!.sw / 2) / 1920;
    const centerNormY = (vp!.sy + vp!.sh / 2) / 1080;
    const pt = projectCursorIntoContentRect(centerNormX, centerNormY, 1920, 1080, vp, {
      dx: -500,
      dy: -280,
      dw: 1000,
      dh: 560,
    });
    expect(pt.px).toBeCloseTo(0, 1);
    expect(pt.py).toBeCloseTo(0, 1);
  });
});
