import {
  computeProjectTimeline,
  resolveSceneAnchorSec,
  type EffectItem,
  type KineticBackdrop,
  type KineticTypeMode,
  type MappieProject,
  type MotionCardItem,
  type MotionCardItemSpec,
  type SfxEvent,
  type TimeAnchor,
} from "@mappie/schema";

/**
 * Fast-cut / keynote editing helpers shared by the agent bridge:
 *  - `buildBeatGrid`         turn a `media_analyze_beats` report into `project.audio.beatGrid`
 *  - `applySetBeatGrid`      `set_beat_grid` patch op (explicit beats or a metronome grid from BPM)
 *  - `applyKineticSequence`  `kinetic_sequence` patch op: one call lays out a beat / word synced
 *                            kinetic-type card + per-word SFX + per-word hit effects
 */

export type BeatGrid = NonNullable<MappieProject["audio"]["beatGrid"]>;

export interface BeatReportLike {
  bpm: number;
  beats: number[];
  downbeats?: number[];
  durationSec?: number;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Shift a report onto the project timeline and optionally loop it up to `totalDurationSec`. */
export function buildBeatGrid(
  report: BeatReportLike,
  opts: { offsetSec?: number; loop?: boolean; totalDurationSec: number; source?: string },
): BeatGrid {
  const offset = opts.offsetSec ?? 0;
  const total = Math.max(0, opts.totalDurationSec);
  const period = opts.loop && report.durationSec && report.durationSec > 1 ? report.durationSec : 0;
  const beats: number[] = [];
  const downbeats: number[] = [];
  for (let k = 0; ; k++) {
    const shift = offset + k * period;
    if (k > 0 && (period <= 0 || shift > total)) break;
    for (const b of report.beats) {
      const t = b + shift;
      if (t >= 0 && t <= total + 0.001) beats.push(r3(t));
    }
    for (const b of report.downbeats ?? []) {
      const t = b + shift;
      if (t >= 0 && t <= total + 0.001) downbeats.push(r3(t));
    }
    if (period <= 0) break;
  }
  beats.sort((a, b) => a - b);
  downbeats.sort((a, b) => a - b);
  return {
    bpm: Math.max(20, Math.min(400, report.bpm || 120)),
    beats: beats.slice(0, 20000),
    ...(downbeats.length > 0 ? { downbeats: downbeats.slice(0, 5000) } : {}),
    ...(opts.source ? { source: opts.source } : {}),
  };
}

export interface SetBeatGridOp {
  op: "set_beat_grid";
  /** Remove the beat grid. */
  clear?: boolean;
  bpm?: number;
  /** Explicit absolute beat times; omitted = metronome grid from `bpm` + `startSec`. */
  beats?: number[];
  downbeats?: number[];
  startSec?: number;
  beatsPerBar?: number;
  source?: string;
}

export function applySetBeatGrid(project: MappieProject, op: SetBeatGridOp): MappieProject | string {
  if (op.clear) {
    const audio = { ...project.audio };
    delete audio.beatGrid;
    return { ...project, audio };
  }
  let beats = Array.isArray(op.beats) ? op.beats.filter((b) => Number.isFinite(b) && b >= 0).map(r3) : [];
  beats.sort((a, b) => a - b);
  let bpm = op.bpm;
  const bpb = Math.max(1, Math.min(16, Math.round(op.beatsPerBar ?? 4)));
  let downbeats = Array.isArray(op.downbeats) ? op.downbeats.filter((b) => Number.isFinite(b) && b >= 0).map(r3) : [];
  if (beats.length === 0) {
    if (!bpm || bpm < 20 || bpm > 400) return "set_beat_grid 需要 beats[] 或 20..400 的 bpm";
    const total = computeProjectTimeline(project).totalDurationSec;
    const period = 60 / bpm;
    const start = Math.max(0, op.startSec ?? 0);
    for (let t = start, i = 0; t <= total + 0.001 && i < 20000; t += period, i++) beats.push(r3(t));
    if (downbeats.length === 0) downbeats = beats.filter((_, i) => i % bpb === 0);
  } else if (!bpm) {
    const ibis = beats.slice(1).map((b, i) => b - beats[i]!).filter((d) => d > 0).sort((a, b) => a - b);
    bpm = ibis.length > 0 ? 60 / ibis[Math.floor(ibis.length / 2)]! : 120;
  }
  beats = beats.slice(0, 20000);
  return {
    ...project,
    audio: {
      ...project.audio,
      beatGrid: {
        bpm: Math.max(20, Math.min(400, bpm!)),
        beats,
        ...(downbeats.length > 0 ? { downbeats: downbeats.slice(0, 5000) } : {}),
        ...(op.source ? { source: op.source } : {}),
      },
    },
  };
}

export type KineticHitEffect = "flash" | "shake" | "zoom-punch" | "strobe";

export interface KineticSequenceWord {
  text: string;
  at?: TimeAnchor;
  highlight?: boolean;
  detail?: string;
  value?: number;
  unit?: string;
  /** Per-word SFX override (`null`-like empty string = none). */
  sfx?: string;
}

export interface KineticSequenceOp {
  op: "kinetic_sequence";
  sceneId: string;
  /** Card id (also prefixes generated SFX ids / effect `params.sequence`). */
  id?: string;
  mode?: KineticTypeMode;
  words: Array<string | KineticSequenceWord>;
  /** `swap`: static prefix; `stagger` / `mask`: headline (defaults to the joined words). */
  title?: string;
  kicker?: string;
  subtitle?: string;
  backdrop?: KineticBackdrop;
  accentColor?: string;
  tempo?: number;
  anchor?: MotionCardItem["anchor"];
  /** Place word i on beat `startBeat + i * beatsPerWord` (needs `audio.beatGrid`). */
  startBeat?: number;
  beatsPerWord?: number;
  /** Window for evenly spaced words (when neither `at` nor beats are given). */
  from?: TimeAnchor;
  to?: TimeAnchor;
  /** SFX fired on every word (e.g. "rimshot-punch", "flash-hit"); omit for none. */
  sfx?: string;
  sfxVolume?: number;
  /** Frame effects fired on every word. */
  hitEffects?: KineticHitEffect[];
  /** Fire hit effects only on every n-th word (default 1 = all). */
  hitEvery?: number;
}

function offsetAnchor(anchor: TimeAnchor, delta: number, resolvedSec: number): TimeAnchor {
  if ("sec" in anchor) return { sec: r3(Math.max(0, anchor.sec + delta)) };
  if ("beat" in anchor) return { beat: anchor.beat, offsetSec: r3((anchor.offsetSec ?? 0) + delta) };
  if ("keyword" in anchor) return { ...anchor, offsetSec: r3((anchor.offsetSec ?? 0) + delta) };
  return { sec: r3(Math.max(0, resolvedSec + delta)) };
}

const HIT_EFFECT_DEFAULTS: Record<KineticHitEffect, { asset: string; params: Record<string, unknown>; durSec: number }> = {
  flash: { asset: "asset://official/effect-flash", params: { intensity: 0.7, decaySec: 0.18 }, durSec: 0.3 },
  shake: { asset: "asset://official/effect-shake", params: { amplitude: 16, frequency: 18 }, durSec: 0.32 },
  "zoom-punch": { asset: "asset://official/effect-zoom-punch", params: { amount: 1.12, releaseSec: 0.3 }, durSec: 0.4 },
  strobe: { asset: "asset://official/effect-strobe", params: { mode: "invert", rateHz: 14 }, durSec: 0.18 },
};

export function applyKineticSequence(project: MappieProject, op: KineticSequenceOp): MappieProject | string {
  const tl = computeProjectTimeline(project);
  const timed = tl.scenes.find((t) => t.scene.id === op.sceneId);
  if (!timed) return `未找到场景: ${op.sceneId}`;
  const words: KineticSequenceWord[] = (op.words ?? [])
    .map((w) => (typeof w === "string" ? { text: w } : w))
    .filter((w) => w && typeof w.text === "string" && (w.text.trim().length > 0 || typeof w.value === "number"));
  if (words.length === 0) return "kinetic_sequence 需要至少 1 个 words";
  const mode: KineticTypeMode = op.mode ?? "word-slam";
  const beatsPer = Math.max(1, Math.round(op.beatsPerWord ?? 1));
  const grid = project.audio.beatGrid?.beats ?? [];
  const useBeats = typeof op.startBeat === "number";
  if (useBeats && grid.length === 0) {
    return "kinetic_sequence 使用 startBeat 需要先设置 audio.beatGrid（media_analyze_beats apply=true 或 set_beat_grid）";
  }
  if (useBeats && op.startBeat! + (words.length - 1) * beatsPer >= grid.length) {
    return `节拍不足：需要 beat ${op.startBeat! + (words.length - 1) * beatsPer}，网格只有 ${grid.length} 拍`;
  }
  const res = (a: TimeAnchor) => resolveSceneAnchorSec(project, timed, a);

  // 1. Anchor + scene-local second of every word.
  const winFrom = op.from ? res(op.from) : 0;
  const winTo = op.to ? res(op.to) : timed.durationSec;
  const anchors: TimeAnchor[] = words.map((w, i) => {
    if (w.at) return w.at;
    if (useBeats) return { beat: op.startBeat! + i * beatsPer };
    return { sec: r3(winFrom + ((winTo - winFrom) * i) / words.length) };
  });
  const secs = anchors.map(res);
  for (let i = 1; i < secs.length; i++) {
    if (secs[i]! < secs[i - 1]! - 1e-6) return `第 ${i + 1} 个词的时间 (${secs[i]!.toFixed(2)}s) 早于前一个词`;
  }

  // 2. Card window.
  const avgGap = secs.length > 1 ? (secs[secs.length - 1]! - secs[0]!) / (secs.length - 1) : Math.max(0.4, winTo - winFrom);
  const cardFrom = anchors[0]!;
  let cardTo: TimeAnchor;
  if (op.to) cardTo = op.to;
  else if (useBeats && op.startBeat! + words.length * beatsPer < grid.length) cardTo = { beat: op.startBeat! + words.length * beatsPer };
  else cardTo = { sec: r3(Math.min(timed.durationSec, secs[secs.length - 1]! + avgGap)) };
  if (res(cardTo) <= secs[0]! + 0.05) return "kinetic_sequence 卡片窗口过短";

  const id = op.id?.trim() || `ks_${op.sceneId}_${((timed.scene.motionCards ?? []).length + 1).toString()}`;
  const items: MotionCardItemSpec[] = words.map((w, i) => ({
    label: w.text,
    ...(w.highlight !== undefined ? { highlight: w.highlight } : {}),
    ...(w.detail ? { detail: w.detail } : {}),
    ...(typeof w.value === "number" ? { value: w.value } : {}),
    ...(w.unit ? { unit: w.unit } : {}),
    ...(mode === "stagger" || mode === "mask" ? {} : { at: anchors[i] }),
  }));
  const card: MotionCardItem = {
    id,
    template: "kinetic-type",
    kineticMode: mode,
    title: op.title ?? (mode === "stagger" || mode === "mask" ? words.map((w) => w.text).join(mode === "mask" ? "\n" : "") : ""),
    ...(op.kicker ? { kicker: op.kicker } : {}),
    ...(op.subtitle ? { subtitle: op.subtitle } : {}),
    ...(op.backdrop ? { backdrop: op.backdrop } : {}),
    ...(op.accentColor ? { accentColor: op.accentColor } : {}),
    ...(op.tempo ? { tempo: op.tempo } : {}),
    items: mode === "stagger" ? items.filter((it) => it.highlight).map(({ at: _at, ...rest }) => rest) : mode === "mask" ? [] : items,
    anchor: op.anchor ?? "center",
    backdropDim: 0,
    enter: "cut",
    exit: "cut",
    from: cardFrom,
    to: cardTo,
  };

  // 3. Per-word SFX + hit effects (tagged so re-running the op replaces them).
  const sfxEvents: SfxEvent[] = [];
  const effects: EffectItem[] = [];
  const every = Math.max(1, Math.round(op.hitEvery ?? 1));
  words.forEach((w, i) => {
    const sfx = w.sfx !== undefined ? w.sfx.trim() : op.sfx?.trim();
    if (sfx) {
      sfxEvents.push({
        id: `${id}_w${i + 1}`,
        sfx,
        at: anchors[i]!,
        ...(op.sfxVolume !== undefined ? { volume: op.sfxVolume } : {}),
      });
    }
    if (i % every !== 0) return;
    for (const kind of op.hitEffects ?? []) {
      const def = HIT_EFFECT_DEFAULTS[kind];
      if (!def) continue;
      effects.push({
        asset: def.asset,
        enabled: true,
        params: { ...def.params, sequence: id },
        from: anchors[i]!,
        to: offsetAnchor(anchors[i]!, def.durSec, secs[i]!),
      });
    }
  });

  return {
    ...project,
    scenes: project.scenes.map((sc) => {
      if (sc.id !== op.sceneId) return sc;
      const cards = (sc.motionCards ?? []).filter((c) => c.id !== id);
      const prefix = `${id}_w`;
      return {
        ...sc,
        motionCards: [...cards, card],
        sfxEvents: [...(sc.sfxEvents ?? []).filter((e) => !e.id.startsWith(prefix)), ...sfxEvents],
        effects: [...(sc.effects ?? []).filter((fx) => (fx.params as Record<string, unknown> | undefined)?.sequence !== id), ...effects],
      };
    }),
  };
}
