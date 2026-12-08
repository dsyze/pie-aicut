import { describe, expect, it } from "vitest";
import {
  buildRecordingStartPayload,
  computeCapsuleWindowSize,
  formatCapsuleTimer,
  shortenDeviceName,
} from "./RecorderCapsuleBar";

describe("RecorderCapsuleBar helpers", () => {
  it("formats recording timers cleanly under and over 1 hour", () => {
    expect(formatCapsuleTimer(0)).toBe("00:00");
    expect(formatCapsuleTimer(42.8)).toBe("00:42");
    expect(formatCapsuleTimer(125)).toBe("02:05");
    expect(formatCapsuleTimer(3661)).toBe("01:01:01");
  });

  it("maps disabled mic/system audio/camera to clean OBS payload values", () => {
    const muted = buildRecordingStartPayload({
      outputRoot: "C:\\Videos\\Rec",
      selectedDisplay: "DISPLAY1",
      cameraEnabled: false,
      selectedCamera: "cam-1",
      micEnabled: false,
      selectedMic: "mic-1",
      sysAudioEnabled: false,
      selectedSysAudio: "sys-1",
      stripCursor: true,
      cameraMirrored: true,
      fps: 60,
    });
    expect((muted.camera as { enabled: boolean; deviceId: string })).toMatchObject({
      enabled: false,
      deviceId: "",
    });
    expect((muted.audio as { micDeviceId: string; systemAudioDeviceId: string })).toMatchObject({
      micDeviceId: "none",
      systemAudioDeviceId: "none",
    });
    expect((muted.screen as { captureCursor: boolean; fps: number })).toMatchObject({
      captureCursor: false,
      fps: 60,
    });

    const active = buildRecordingStartPayload({
      outputRoot: "",
      selectedDisplay: "DISPLAY2",
      cameraEnabled: true,
      selectedCamera: "USB Camera",
      micEnabled: true,
      selectedMic: "mic-usb",
      sysAudioEnabled: true,
      selectedSysAudio: "spk-1",
      stripCursor: false,
      cameraMirrored: false,
      fps: 30,
    });
    expect(active.outputRoot).toBeUndefined();
    expect((active.camera as { enabled: boolean; deviceId: string; mirrored: boolean })).toMatchObject({
      enabled: true,
      deviceId: "USB Camera",
      mirrored: false,
    });
    expect((active.audio as { micDeviceId: string; systemAudioDeviceId: string })).toMatchObject({
      micDeviceId: "mic-usb",
      systemAudioDeviceId: "spk-1",
    });
    expect((active.screen as { captureCursor: boolean; fps: number })).toMatchObject({
      captureCursor: true,
      fps: 30,
    });
  });

  it("expands floating window height only when a popover, preview, or error is visible", () => {
    const idleCompact = computeCapsuleWindowSize("idle", null, false, false);
    const idleWithPreview = computeCapsuleWindowSize("idle", null, false, true);
    const idlePopover = computeCapsuleWindowSize("idle", "mic", false, false);
    const idleSettings = computeCapsuleWindowSize("idle", "settings", false, false);
    const recordingPill = computeCapsuleWindowSize("recording", null, false, false);
    const readyCard = computeCapsuleWindowSize("ready", null, false, false);

    expect(idleCompact.height).toBeLessThan(100);
    expect(idleWithPreview.height).toBeGreaterThan(200);
    expect(idlePopover.height).toBeGreaterThan(250);
    expect(idleSettings.height).toBeGreaterThan(idlePopover.height);
    expect(recordingPill.width).toBeLessThan(idleCompact.width);
    expect(readyCard.height).toBeGreaterThan(120);
  });

  it("shortens long device names cleanly", () => {
    expect(shortenDeviceName("USB Camera", 20)).toBe("USB Camera");
    expect(shortenDeviceName("Microphone (HECATE G1500 BAR Very Long Name)", 16)).toBe("Microphone (HEC…");
  });
});
