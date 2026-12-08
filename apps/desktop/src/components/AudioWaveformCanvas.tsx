import { useEffect, useRef } from "react";
import type { MappieProject, ProjectTimeline } from "@mappie/schema";
import { computeBgmGainAtTime, type DecodedWaveform } from "../editor/audio-preview";

interface SceneWaveformCanvasProps {
  peaks: number[] | null;
  /** Optional slice [startFrac, endFrac] within peaks (0..1), used when displaying a scene slice of global BGM. */
  slice?: [number, number];
  color: string;
  muted?: boolean;
  /** Optional synthetic envelope when real audio hasn't decoded yet. */
  fallbackDensity?: number;
  className?: string;
}

/** High-DPI mirrored waveform bar canvas for a single audio clip or scene slice. */
export function SceneWaveformCanvas({
  peaks,
  slice,
  color,
  muted = false,
  fallbackDensity = 0.25,
  className = "h-full w-full",
}: SceneWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(16, Math.round(rect.width));
      const h = Math.max(8, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const barW = 2;
      const gap = 1;
      const step = barW + gap;
      const numBars = Math.max(4, Math.floor(w / step));
      const midY = h / 2;
      const maxAmp = Math.max(2, h * 0.44);

      const [s0, s1] = slice ?? [0, 1];
      ctx.fillStyle = muted ? "rgba(142, 145, 143, 0.35)" : color;

      for (let i = 0; i < numBars; i++) {
        const u = s0 + ((i + 0.5) / numBars) * (s1 - s0);
        let amp: number;
        if (peaks && peaks.length > 0) {
          const idx = Math.max(0, Math.min(peaks.length - 1, Math.floor(u * peaks.length)));
          amp = peaks[idx] ?? 0;
        } else {
          // Subtle deterministic placeholder ripple while decoding
          amp = fallbackDensity * (0.45 + 0.55 * Math.abs(Math.sin(i * 0.73 + 1.1)));
        }
        const barH = Math.max(2, amp * maxAmp * 2);
        ctx.fillRect(i * step, midY - barH / 2, barW, barH);
      }
    };

    render();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(render) : null;
    ro?.observe(canvas);
    return () => ro?.disconnect();
  }, [peaks, slice?.[0], slice?.[1], color, muted, fallbackDensity]);

  return <canvas ref={canvasRef} className={`block ${className}`} />;
}

interface GlobalVoiceWaveformCanvasProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  getWaveform: (file: string | undefined) => DecodedWaveform | null;
  waveformRev: number;
  muted: boolean;
  viewStartSec?: number;
  viewEndSec?: number;
}

/**
 * Draws every scene's voiceover block + real decoded waveform across `[viewStartSec..viewEndSec]`
 * in a single 60fps high-DPI canvas, showing intro/tail silence gaps cleanly.
 */
export function GlobalVoiceWaveformCanvas({
  timeline,
  getWaveform,
  waveformRev,
  muted,
  viewStartSec,
  viewEndSec,
}: GlobalVoiceWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(32, Math.round(rect.width));
      const h = Math.max(12, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const totalDur = Math.max(0.1, timeline.totalDurationSec);
      const vStart = Math.max(0, Math.min(totalDur, viewStartSec ?? 0));
      const vEnd = Math.max(vStart + 0.05, Math.min(totalDur, viewEndSec ?? totalDur));
      const span = Math.max(0.05, vEnd - vStart);
      const midY = h / 2;

      for (const ts of timeline.scenes) {
        const hasFile = Boolean(ts.scene.voice.file);
        const hasCaptions = ts.scene.voice.captions.length > 0;
        if (!hasFile && !hasCaptions) continue;

        const clipStart = ts.voiceStartSec;
        const clipDur = ts.scene.voice.durationSec;
        const clipEnd = clipStart + clipDur;
        if (clipEnd <= vStart || clipStart >= vEnd) continue;

        const visStart = Math.max(clipStart, vStart);
        const visEnd = Math.min(clipEnd, vEnd);
        const x0 = ((visStart - vStart) / span) * w;
        const bw = Math.max(2, ((visEnd - visStart) / span) * w);

        // Clip pill backdrop
        ctx.fillStyle = muted
          ? "rgba(142, 145, 143, 0.12)"
          : hasFile
            ? "rgba(129, 201, 149, 0.16)"
            : "rgba(168, 199, 250, 0.12)";
        ctx.fillRect(x0, 1, bw, h - 2);

        // Subtle left edge marker (only if clip start is visible)
        if (clipStart >= vStart - 0.01) {
          ctx.fillStyle = muted
            ? "rgba(142, 145, 143, 0.35)"
            : hasFile
              ? "rgba(129, 201, 149, 0.55)"
              : "rgba(168, 199, 250, 0.4)";
          ctx.fillRect(x0, 1, 1, h - 2);
        }

        const wf = getWaveform(ts.scene.voice.file);
        const step = 3;
        const bars = Math.max(1, Math.floor(bw / step));
        ctx.fillStyle = muted
          ? "rgba(142, 145, 143, 0.4)"
          : hasFile
            ? "rgba(129, 201, 149, 0.88)"
            : "rgba(168, 199, 250, 0.5)";

        for (let i = 0; i < bars; i++) {
          const tGlobal = visStart + ((i + 0.5) / bars) * (visEnd - visStart);
          const tInVoice = Math.max(0, tGlobal - clipStart);
          const u = clipDur > 0.001 ? Math.max(0, Math.min(1, tInVoice / clipDur)) : 0;
          let amp: number;
          if (wf && wf.peaks.length > 0) {
            const idx = Math.max(0, Math.min(wf.peaks.length - 1, Math.floor(u * wf.peaks.length)));
            amp = wf.peaks[idx] ?? 0;
          } else if (hasCaptions) {
            // Caption timing envelope fallback while audio decodes
            const speaking = ts.scene.voice.captions.some((c) => tInVoice >= c.start && tInVoice <= c.end);
            amp = speaking ? 0.38 + 0.35 * Math.abs(Math.sin(i * 1.13 + ts.index)) : 0.08;
          } else {
            amp = 0.3 + 0.25 * Math.abs(Math.sin(i * 0.9 + ts.index));
          }
          const barH = Math.max(2, amp * (h - 4));
          ctx.fillRect(x0 + i * step, midY - barH / 2, 2, barH);
        }
      }
    };

    render();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(render) : null;
    ro?.observe(canvas);
    return () => ro?.disconnect();
  }, [timeline, getWaveform, waveformRev, muted, viewStartSec, viewEndSec]);

  return <canvas ref={canvasRef} className="block h-full w-full" />;
}

interface GlobalBgmWaveformCanvasProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  getWaveform: (file: string | undefined) => DecodedWaveform | null;
  waveformRev: number;
  muted: boolean;
  viewStartSec?: number;
  viewEndSec?: number;
}

/**
 * Draws the project's BGM waveform modulated by the automatic ducking envelope
 * (`duckGain` during narration vs `openGain` in pauses) within `[viewStartSec..viewEndSec]`.
 */
export function GlobalBgmWaveformCanvas({
  project,
  timeline,
  getWaveform,
  waveformRev,
  muted,
  viewStartSec,
  viewEndSec,
}: GlobalBgmWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(32, Math.round(rect.width));
      const h = Math.max(10, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const bgm = project.audio?.bgm;
      if (!bgm?.file) return;

      const totalDur = Math.max(0.1, timeline.totalDurationSec);
      const vStart = Math.max(0, Math.min(totalDur, viewStartSec ?? 0));
      const vEnd = Math.max(vStart + 0.05, Math.min(totalDur, viewEndSec ?? totalDur));
      const span = Math.max(0.05, vEnd - vStart);
      const wf = getWaveform(bgm.file);
      const bgmDur = wf?.durationSec && wf.durationSec > 0 ? wf.durationSec : totalDur;
      const midY = h / 2;
      const step = 3;
      const bars = Math.max(4, Math.floor(w / step));

      // Subtle continuous rail
      ctx.fillStyle = muted ? "rgba(142, 145, 143, 0.1)" : "rgba(197, 138, 249, 0.12)";
      const bgmEnd = bgm.loop ? totalDur : Math.min(totalDur, bgmDur);
      if (bgmEnd > vStart) {
        const railW = Math.max(0, ((Math.min(bgmEnd, vEnd) - vStart) / span) * w);
        ctx.fillRect(0, 1, railW, h - 2);
      }

      ctx.fillStyle = muted ? "rgba(142, 145, 143, 0.35)" : "rgba(197, 138, 249, 0.82)";
      for (let i = 0; i < bars; i++) {
        const tSec = vStart + ((i + 0.5) / bars) * span;
        if (!bgm.loop && tSec > bgmDur) break;
        const gain = computeBgmGainAtTime(project, timeline, tSec);
        let amp: number;
        if (wf && wf.peaks.length > 0) {
          const u = ((tSec % bgmDur) + bgmDur) % bgmDur / bgmDur;
          const idx = Math.max(0, Math.min(wf.peaks.length - 1, Math.floor(u * wf.peaks.length)));
          amp = wf.peaks[idx] ?? 0.25;
        } else {
          amp = 0.4 + 0.35 * Math.abs(Math.sin(i * 0.41 + 0.5));
        }
        const scaled = amp * (0.35 + 0.65 * gain);
        const barH = Math.max(2, scaled * (h - 3));
        ctx.fillRect(i * step, midY - barH / 2, 2, barH);
      }
    };

    render();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(render) : null;
    ro?.observe(canvas);
    return () => ro?.disconnect();
  }, [project, timeline, getWaveform, waveformRev, muted, viewStartSec, viewEndSec]);

  return <canvas ref={canvasRef} className="block h-full w-full" />;
}
