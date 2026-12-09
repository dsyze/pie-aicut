import { describe, expect, it } from "vitest";
import { MappieProjectSchema } from "@mappie/schema";
import {
  buildDraftProjectFromRecordingBundle,
  normalizeBundlePath,
  parseRecordingBundleJson,
  parseRecordingEventsJsonl,
} from "./recording-bundle";

describe("recording-bundle", () => {
  it("normalizes bundle file vs directory paths cleanly", () => {
    expect(normalizeBundlePath("D:/videos/rec-01")).toEqual({
      bundleJsonPath: "D:/videos/rec-01/bundle.json",
      bundleDir: "D:/videos/rec-01",
    });
    expect(normalizeBundlePath("D:\\videos\\rec-01\\bundle.json")).toEqual({
      bundleJsonPath: "D:\\videos\\rec-01\\bundle.json",
      bundleDir: "D:\\videos\\rec-01",
    });
  });

  it("parses bundle.json + events.jsonl and produces schema-valid draft project with zoom, hotkeys & review notes", () => {
    const rawBundle = JSON.stringify({
      schemaVersion: 1,
      bundleId: "rec-20261208-150000",
      title: "Demo Capture",
      createdAt: "2026-12-08T15:00:00Z",
      durationSec: 12.5,
      status: "ready",
      recorder: {
        pluginId: "pie-recorder",
        version: "0.1.0-alpha.1",
        obsVersion: "33.0.3",
        platform: "windows",
        arch: "x64",
      },
      clock: { originMonotonicNs: 123456789, timebase: "obs_monotonic_ns" },
      display: {
        captureMode: "display",
        displayId: "DISPLAY1",
        appName: "VS Code",
        boundsPx: { x: 0, y: 0, width: 1920, height: 1080 },
        scaleFactor: 1.0,
        cursorBakedIn: false,
      },
      tracks: {
        screen: { file: "screen.mp4", width: 1920, height: 1080, fps: 60, codec: "h264", startOffsetSec: 0 },
        camera: { file: "camera.mp4", width: 1280, height: 720, fps: 30, codec: "h264", startOffsetSec: 0.02 },
        mic: { file: "mic.m4a", sampleRate: 48000, channels: 1, codec: "aac", startOffsetSec: 0.01 },
        systemAudio: { file: "system.m4a", sampleRate: 48000, channels: 2, codec: "aac", startOffsetSec: 0.01 },
      },
      events: { file: "events.jsonl", format: "jsonl", schemaVersion: 1 },
    });

    const rawEvents = [
      JSON.stringify({ tSec: 2.0, tNs: 2_000_000_000, type: "mouse_down", x: 0.42, y: 0.38, button: "left", inBounds: true }),
      JSON.stringify({ tSec: 2.6, tNs: 2_600_000_000, type: "mouse_down", x: 0.44, y: 0.40, button: "left", inBounds: true }),
      JSON.stringify({ tSec: 5.5, tNs: 5_500_000_000, type: "hotkey", key: "S", displayCombo: "Ctrl + S" }),
      JSON.stringify({ tSec: 7.2, tNs: 7_200_000_000, type: "marker", label: "这里重录一句" }),
    ].join("\n");

    const bundle = parseRecordingBundleJson(rawBundle);
    const events = parseRecordingEventsJsonl(rawEvents);
    const { project, reviewDoc, summary } = buildDraftProjectFromRecordingBundle(
      bundle,
      "D:/videos/rec-20261208-150000",
      events,
    );

    expect(() => MappieProjectSchema.parse(project)).not.toThrow();
    expect(project.map.enabled).toBe(false);
    expect(project.scenes[0]!.videoClips).toHaveLength(2);
    expect(project.scenes[0]!.videoClips![0]!.file).toBe("D:/videos/rec-20261208-150000/screen.mp4");
    expect(project.scenes[0]!.videoClips![0]!.zoomTracks).toHaveLength(1);
    expect(project.scenes[0]!.videoClips![0]!.cursorTrack).toMatchObject({
      file: "D:/videos/rec-20261208-150000/events.jsonl",
      style: "windows",
      clickRipple: true,
    });
    expect(project.scenes[0]!.videoClips![1]!.layout).toBe("pip-right");
    expect(project.scenes[0]!.voice.file).toBe("D:/videos/rec-20261208-150000/mic.m4a");
    expect(project.scenes[0]!.effects ?? []).toEqual([]);
    expect(project.scenes[0]!.motionCards?.[0]?.template).toBe("keystroke-badge");
    expect(reviewDoc.notes).toHaveLength(1);
    expect(reviewDoc.notes[0]!.comment).toContain("这里重录一句");
    expect(summary.clickCount).toBe(2);
    expect(summary.focusZooms).toHaveLength(1);
    expect(summary.hotkeys).toHaveLength(1);
  });
});
