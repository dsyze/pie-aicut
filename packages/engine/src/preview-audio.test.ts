import { afterEach, describe, expect, it, vi } from "vitest";

function makeElement(): HTMLMediaElement {
  let volume = 1;
  return {
    get volume() { return volume; },
    set volume(value: number) {
      if (value > 1 || value < 0) throw new RangeError("Invalid media volume");
      volume = value;
    },
    muted: false,
  } as HTMLMediaElement;
}

class FakeAudioContext {
  state = "running";
  currentTime = 2;
  destination = {};
  resume = vi.fn(async () => {});
  createGain = vi.fn(() => ({
    context: this,
    gain: { value: 1, setTargetAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createMediaElementSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
}

describe("preview amplification", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("uses native volume until boosted and reuses one independent gain per pooled element", async () => {
    const { ensurePreviewAudioContext, setPreviewMediaGain, releasePreviewMediaGain } = await import("./preview-audio.js");
    vi.stubGlobal("window", { AudioContext: FakeAudioContext });
    const ctx = ensurePreviewAudioContext() as unknown as FakeAudioContext;
    const voice = makeElement();
    const video = makeElement();
    setPreviewMediaGain(voice, 0.7);
    expect(voice.volume).toBe(0.7);
    setPreviewMediaGain(voice, 1);
    expect(ctx.createGain).not.toHaveBeenCalled();

    setPreviewMediaGain(voice, 1.5);
    setPreviewMediaGain(video, 4);
    const [first, second] = ctx.createGain.mock.results.map((result) => result.value);
    const source = ctx.createMediaElementSource.mock.results[0]!.value;
    expect(source.connect).toHaveBeenCalledWith(first);
    expect(first.connect).toHaveBeenCalledWith(ctx.destination);
    expect(first.gain.value).toBe(1.5);
    expect(second.gain.value).toBe(4);
    expect(voice.volume).toBe(1);
    for (const level of [2, 2, 0.3, 0, 1]) {
      setPreviewMediaGain(voice, level);
      expect(voice.muted).toBe(level === 0);
      expect(first.gain.setTargetAtTime).toHaveBeenLastCalledWith(level, ctx.currentTime, expect.any(Number));
    }
    expect(first.gain.setTargetAtTime).toHaveBeenCalledTimes(4);
    expect(second.gain.setTargetAtTime).not.toHaveBeenCalled();
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(2);
    releasePreviewMediaGain(voice);
    expect(source.disconnect).toHaveBeenCalledOnce();
    expect(first.disconnect).toHaveBeenCalledOnce();
    expect(second.disconnect).not.toHaveBeenCalled();
  });

  it("keeps native playback if Web Audio is missing, suspended or cannot bind the element", async () => {
    const { ensurePreviewAudioContext, setPreviewMediaGain } = await import("./preview-audio.js");
    const element = makeElement();
    setPreviewMediaGain(element, 2);
    expect(element.volume).toBe(1);
    vi.stubGlobal("window", { AudioContext: FakeAudioContext });
    const ctx = ensurePreviewAudioContext() as unknown as FakeAudioContext;
    ctx.state = "suspended";
    setPreviewMediaGain(element, 2);
    expect(ctx.createMediaElementSource).not.toHaveBeenCalled();
    ctx.state = "running";
    ctx.createMediaElementSource.mockImplementation(() => { throw new Error("Unavailable"); });
    setPreviewMediaGain(element, 2);
    setPreviewMediaGain(element, 1.5);
    expect(element.volume).toBe(1);
    expect(ctx.createMediaElementSource).toHaveBeenCalledOnce();
    expect(ctx.createGain.mock.results[0]!.value.disconnect).toHaveBeenCalledOnce();
    setPreviewMediaGain(element, 0.5);
    expect(element.volume).toBe(0.5);
  });
});
