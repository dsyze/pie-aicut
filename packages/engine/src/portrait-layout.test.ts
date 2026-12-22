import { afterEach, describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, TextClipSchema } from "@mappie/schema";
import { MapPieEngine } from "./engine.js";
import { portraitContentRect } from "./portrait-layout.js";

/** Record painted strings (including drawImage copies) without starting a GPU or audio clock. */
function surface(width = 640, height = 360) {
  const canvas = { width, height, style: {}, words: [] as string[], getContext: () => ctx };
  const ctx: Record<string, unknown> = {
    canvas, globalAlpha: 1, letterSpacing: "0px",
    clearRect: () => { canvas.words = []; },
    fillRect: (x: number, y: number, w: number, h: number) => {
      if (!x && !y && w === canvas.width && h === canvas.height) canvas.words = [];
    },
    fillText: (text: string) => canvas.words.push(text),
    drawImage: (src: typeof canvas) => canvas.words.push(...src.words),
    measureText: (text: string) => ({ width: text.length * 10 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  for (const key of ["save", "restore", "translate", "scale", "rotate", "beginPath", "moveTo",
    "lineTo", "closePath", "arcTo", "stroke", "clip", "fill", "rect", "strokeText", "setLineDash", "strokeRect"]) {
    ctx[key] = () => {};
  }
  return canvas;
}

function fixture() {
  vi.stubGlobal("document", { createElement: () => surface() });
  const engine = new MapPieEngine();
  // Map disabled. The engine still requires the renderer's canvas sizing contract.
  Object.assign(engine, { renderer: { setPixelRatio() {}, setSize() {} } });
  const project = createBlankStudioProject();
  project.portraitLayout = { title: "Shoulder", label: "Wide", sceneLabels: { S01: "Detail" }, captionY: 0.7 };
  project.captionStyle = { y: 0.93, fontSize: 36 };
  const scene = project.scenes[0]!;
  scene.motionCards = [];
  scene.textClips = [TextClipSchema.parse({ id: "track", text: "Left", from: { sec: 0 }, to: { sec: 9 } })];
  scene.voice.captions = [{ start: 0, end: 2, text: "A" }, { start: 3, end: 5, text: "B" }];
  engine.resize(640, 360);
  engine.syncProject(project);
  const phone = surface(360, 640);
  engine.setPortraitPreview(phone as unknown as HTMLCanvasElement);
  return { engine, project, phone };
}

afterEach(() => vi.unstubAllGlobals());

describe("embedded landscape composition", () => {
  it("never cuts off the landscape strip, including at the drag limits", () => {
    for (const contentY of [0.16, 0.45, 0.84]) {
      const rect = portraitContentRect(1080, 1920, { contentY });
      expect(rect).toMatchObject({ x: 0, w: 1080, h: 608 });
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.y + rect.h).toBeLessThanOrEqual(1920);
    }
  });

  it("mirrors each seek, including gaps and rewinds, without copying the landscape caption", () => {
    const { engine, project, phone } = fixture();
    engine.renderAt(1);
    expect(phone.words).toEqual(["Left", "Shoulder", "Detail", "A"]);
    engine.renderAt(4);
    expect(phone.words).toEqual(["Left", "Shoulder", "Detail", "B"]);
    engine.renderAt(2.8);
    expect(phone.words).toEqual(["Left", "Shoulder", "Detail"]);
    engine.syncProject({ ...project, portraitLayout: { label: "Default", sceneLabels: { S01: "" } } });
    engine.renderAt(1);
    expect(phone.words).toEqual(["Left", "A"]);
    engine.setPortraitPreview(null);
    engine.renderAt(4);
    expect(phone.words).toEqual(["Left", "A"]);
  });

  it("keeps source annotations inside the strip and moves only the subtitle and extra text", () => {
    const { engine, project } = fixture();
    const dump = (aspect: "16:9" | "9:16") => engine.inspectLayoutAt(1, { aspect, width: 1920 }).elements;
    const landscape = dump("16:9");
    const portrait = dump("9:16");
    expect(landscape.map((e) => e.label)).toEqual(["Left", "A"]);
    expect(portrait.map((e) => e.label)).toEqual(["Left", "Shoulder", "Detail", "A"]);
    const centre = (el: typeof portrait[number]) => el.normBox[1] + el.normBox[3] / 2;
    expect(centre(landscape.at(-1)!)).toBeCloseTo(0.93, 2);
    expect(centre(portrait.at(-1)!)).toBeCloseTo(0.7, 2);
    expect(centre(portrait[0]!)).toBeCloseTo(0.45, 2);
    engine.syncProject({ ...project, portraitLayout: undefined });
    expect(dump("9:16").map((e) => e.label)).toEqual(["Left", "A"]);
    engine.syncProject({ ...project, captionStyle: "none" });
    expect(dump("9:16").some((e) => e.kind === "caption")).toBe(false);
  });

  it("keeps the same subtitle and restores the comparison after an isolated worker frame", async () => {
    const { engine, phone } = fixture();
    engine.setEditorHints({ showSafeZone: true });
    engine.renderAt(1);
    const previous = phone.words.slice();
    expect(previous.length).toBeGreaterThan(4);
    const emitted: string[][] = [];
    const surfaceOwner = engine as unknown as { compositeCanvas: ReturnType<typeof surface> };
    for (const aspect of ["16:9", "9:16"] as const) {
      await engine.streamRenderFramesAsync(4, 4 + 1 / 30, {
        width: aspect === "16:9" ? 640 : 360, height: aspect === "16:9" ? 360 : 640, fps: 30, aspect,
        onFrame: async (_pixels, _index, total, time) => {
          expect(total).toBe(1);
          expect(time).toBe(4);
          expect(phone.words).toEqual(previous);
          emitted.push(surfaceOwner.compositeCanvas.words.slice());
        },
      });
      expect(phone.words).toEqual(previous);
    }
    expect(emitted).toEqual([["Left", "B"], ["Left", "Shoulder", "Detail", "B"]]);
  });
});
