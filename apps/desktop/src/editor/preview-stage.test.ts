import { describe, expect, it } from "vitest";
import { fitPreviewStage } from "./preview-stage";

describe("preview stage", () => {
  it.each([[1440, 500], [780, 620], [400, 490]])("fits a synchronized pair inside %d × %d", (w, h) => {
    const pair = fitPreviewStage(w, h, "16:9", true);
    expect(pair.width + pair.portraitWidth + 12).toBeLessThanOrEqual(w);
    expect(pair.height).toBeLessThanOrEqual(h);
    expect(Math.abs(pair.width - pair.height * 16 / 9)).toBeLessThan(1);
    expect(Math.abs(pair.portraitWidth - pair.height * 9 / 16)).toBeLessThan(1);
  });

  it("returns all of the space to either single view", () => {
    expect(fitPreviewStage(1280, 720, "16:9", false)).toEqual({ width: 1280, height: 720, portraitWidth: 0 });
    expect(fitPreviewStage(1280, 720, "9:16", false)).toEqual({ width: 405, height: 720, portraitWidth: 0 });
  });
});
