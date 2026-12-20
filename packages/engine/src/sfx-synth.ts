import { getSfxById, SFX_VARIANT_COUNT, type ResolvedSfxCue } from "@mappie/schema";

export interface SynthesizedSfxPcm {
  sampleRate: number;
  durationSec: number;
  left: Float32Array;
  right: Float32Array;
}

export interface SynthesizeSfxOptions {
  sampleRate?: number;
  pitch?: number;
  durationSec?: number;
  /** Variant index 0..SFX_VARIANT_COUNT-1 (0 = canonical render). */
  variant?: number;
}

/** Per-variant pitch offset; variant 0 is untouched so existing renders stay identical. */
const SFX_VARIANT_PITCH: readonly number[] = [1.0, 1.04, 0.955];

function normalizeVariant(v: number | undefined): number {
  if (v === undefined || !Number.isFinite(v)) return 0;
  const r = Math.round(v) % SFX_VARIANT_COUNT;
  return r < 0 ? r + SFX_VARIANT_COUNT : r;
}

/** Deterministic PRNG (Mulberry32) so preview and offline export are bit-identical. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Andrew Simper Cytomic TPT (Zero-Delay Feedback) State-Variable Filter.
 * Unconditionally stable up to Nyquist at all sample rates (16kHz / 24kHz / 48kHz)
 * even under rapid cutoff modulation.
 */
class SvFilter {
  private ic1eq = 0;
  private ic2eq = 0;

  process(
    input: number,
    cutoffHz: number,
    q: number,
    sampleRate: number,
    mode: "lp" | "bp" | "hp",
  ): number {
    const fc = Math.max(20, Math.min(sampleRate * 0.45, cutoffHz));
    const g = Math.tan((Math.PI * fc) / sampleRate);
    const k = 1 / Math.max(0.5, q);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = input - this.ic2eq;
    const v1 = a1 * this.ic1eq + a2 * v3;
    const v2 = this.ic2eq + a2 * this.ic1eq + a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;
    if (mode === "lp") return v2;
    if (mode === "bp") return v1;
    return input - k * v1 - v2;
  }
}

/** Paul Kellet pink noise generator (warmer and more natural than white noise). */
class PinkNoise {
  private b0 = 0;
  private b1 = 0;
  private b2 = 0;
  private b3 = 0;
  private b4 = 0;
  private b5 = 0;
  private b6 = 0;
  private readonly rand: () => number;

  constructor(seed: number) {
    this.rand = mulberry32(seed);
  }

  white(): number {
    return this.rand() * 2 - 1;
  }

  pink(): number {
    const w = this.white();
    this.b0 = 0.99886 * this.b0 + w * 0.0555179;
    this.b1 = 0.99332 * this.b1 + w * 0.0750759;
    this.b2 = 0.969 * this.b2 + w * 0.153852;
    this.b3 = 0.8665 * this.b3 + w * 0.3104856;
    this.b4 = 0.55 * this.b4 + w * 0.5329522;
    this.b5 = -0.7616 * this.b5 - w * 0.016898;
    const out = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362;
    this.b6 = w * 0.115926;
    return out * 0.14;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothEnv(u: number, attackFrac: number, releasePower = 1.6): number {
  if (u <= 0 || u >= 1) return 0;
  if (u < attackFrac) return Math.sin((u / attackFrac) * Math.PI * 0.5);
  const r = (u - attackFrac) / Math.max(1e-4, 1 - attackFrac);
  return Math.pow(Math.max(0, 1 - r), releasePower);
}

/** Warm asymmetric tape-style soft saturation (adds even-order analog warmth). */
function softWarm(x: number, drive = 1.15): number {
  const s = x * drive;
  return Math.tanh(s + 0.08 * s * s) / Math.tanh(drive);
}

/**
 * 2-operator decaying-index FM metallic bell / clang generator.
 * Produces authentic bronze/brass/steel attack transients that settle into pure harmonic ring.
 */
function fmMetallic(
  carrierPhase: number,
  modPhase: number,
  modIndex: number,
  indexDecayEnv: number,
): number {
  return Math.sin(carrierPhase + modIndex * indexDecayEnv * Math.sin(modPhase));
}

/**
 * Physical modeling Karplus-Strong fractional-delay waveguide resonator.
 * Creates tactile acoustic wood cavities, marimba bars, plucked strings, and pitch-bent springs.
 */
class KarplusStrong {
  private readonly buf: Float32Array;
  private writeIdx = 0;
  private lpState = 0;
  private readonly sr: number;
  private readonly decay: number;
  private readonly damp: number;

  constructor(minFreqHz: number, sampleRate: number, decay = 0.992, damp = 0.45) {
    this.sr = sampleRate;
    this.decay = clamp(decay, 0.5, 0.997);
    this.damp = clamp(damp, 0.05, 0.92);
    const maxDelay = Math.max(8, Math.ceil(sampleRate / Math.max(30, minFreqHz)) + 4);
    this.buf = new Float32Array(maxDelay);
  }

  tick(freqHz: number, excitation = 0): number {
    const len = this.buf.length;
    const delaySamples = clamp(this.sr / Math.max(30, freqHz), 2, len - 2);
    let readPos = this.writeIdx - delaySamples;
    if (readPos < 0) readPos += len;
    const idx0 = Math.floor(readPos) % len;
    const idx1 = (idx0 + 1) % len;
    const frac = readPos - Math.floor(readPos);
    const delayed = this.buf[idx0]! * (1 - frac) + this.buf[idx1]! * frac;
    this.lpState = (1 - this.damp) * delayed + this.damp * this.lpState;
    const out = excitation + this.lpState * this.decay;
    this.buf[this.writeIdx] = clamp(out, -4, 4);
    this.writeIdx = (this.writeIdx + 1) % len;
    return out;
  }
}

interface ReverbProfile {
  wet: number;
  decay: number;
  damp: number;
  preDelayMs: number;
}

const REVERB_HALL: ReverbProfile = { wet: 0.34, decay: 0.72, damp: 0.42, preDelayMs: 14 };
const REVERB_STUDIO: ReverbProfile = { wet: 0.22, decay: 0.52, damp: 0.54, preDelayMs: 6 };
const REVERB_CHAMBER: ReverbProfile = { wet: 0.26, decay: 0.58, damp: 0.28, preDelayMs: 8 };

const REVERB_PROFILES: Readonly<Record<string, ReverbProfile>> = {
  // Hall / Cinematic depth
  "boom-hit": REVERB_HALL,
  "sub-drop": REVERB_HALL,
  "cinematic-braam": REVERB_HALL,
  "riser-cinematic": REVERB_HALL,
  "war-drum": REVERB_HALL,
  "war-horn": REVERB_HALL,
  "gong-soft": REVERB_HALL,
  "clock-chime": REVERB_HALL,
  "thunder-rumble": REVERB_HALL,
  "mystery-chord": REVERB_HALL,
  "portal-warp": REVERB_HALL,
  // Studio / Foley room air
  "flash-hit": REVERB_STUDIO,
  "whoosh-deep": REVERB_STUDIO,
  "reverse-swell": REVERB_STUDIO,
  "riser-short": REVERB_STUDIO,
  "fire-whoosh": REVERB_STUDIO,
  "sword-unsheathe": REVERB_STUDIO,
  "stock-bell": REVERB_STUDIO,
  "rimshot-punch": REVERB_STUDIO,
  "sad-slide": REVERB_STUDIO,
  "book-close": REVERB_STUDIO,
  "stamp-thud": REVERB_STUDIO,
  "heartbeat-thump": REVERB_STUDIO,
  "wood-knock": { wet: 0.14, decay: 0.38, damp: 0.62, preDelayMs: 3 },
  // Bright Chamber / Bells & Chimes
  "ding-bright": REVERB_CHAMBER,
  "chime-warm": REVERB_CHAMBER,
  "chime-double": REVERB_CHAMBER,
  "success-chord": REVERB_CHAMBER,
  "level-up": REVERB_CHAMBER,
  "glint-sparkle": REVERB_CHAMBER,
  "reveal-shimmer": REVERB_CHAMBER,
  "ping-sonar": REVERB_CHAMBER,
  "correct-dingdong": REVERB_CHAMBER,
  "cash-register": { wet: 0.2, decay: 0.48, damp: 0.32, preDelayMs: 5 },
  "coin-clink": { wet: 0.16, decay: 0.42, damp: 0.28, preDelayMs: 4 },
  "typewriter-return": { wet: 0.16, decay: 0.42, damp: 0.48, preDelayMs: 4 },
  "water-drop": REVERB_CHAMBER,
  "cyber-scan": REVERB_CHAMBER,
  "power-up": REVERB_STUDIO,
};

/**
 * Deterministic Schroeder stereo room reverb (4 damped comb filters + 2 series allpass diffusers
 * per channel with prime-offset L/R delay lengths for wide, natural stereo reflections).
 */
function applyStereoRoomReverb(
  left: Float32Array,
  right: Float32Array,
  sr: number,
  cfg: ReverbProfile,
): void {
  const n = left.length;
  if (n < 32 || cfg.wet <= 0.001) return;

  const combMsL = [29.7, 37.1, 41.1, 43.7];
  const combMsR = [31.3, 38.9, 42.3, 45.1];
  const apMsL = [5.0, 1.7];
  const apMsR = [5.6, 2.1];

  const makeChannel = (combMs: number[], apMs: number[]) => {
    const combs = combMs.map((ms) => ({
      buf: new Float32Array(Math.max(8, Math.round((ms * sr) / 1000))),
      idx: 0,
      lp: 0,
    }));
    const aps = apMs.map((ms) => ({
      buf: new Float32Array(Math.max(4, Math.round((ms * sr) / 1000))),
      idx: 0,
    }));
    return { combs, aps };
  };

  const chL = makeChannel(combMsL, apMsL);
  const chR = makeChannel(combMsR, apMsR);
  const preN = Math.max(1, Math.round((cfg.preDelayMs * sr) / 1000));
  const preL = new Float32Array(preN);
  const preR = new Float32Array(preN);
  let preIdx = 0;

  const fb = clamp(cfg.decay, 0.25, 0.82);
  const damp = clamp(cfg.damp, 0.1, 0.8);
  const dampInv = 1 - damp;
  const wet = clamp(cfg.wet, 0, 0.65);
  const dry = 1 - wet * 0.35;

  const processCh = (
    input: number,
    ch: {
      combs: Array<{ buf: Float32Array; idx: number; lp: number }>;
      aps: Array<{ buf: Float32Array; idx: number }>;
    },
  ): number => {
    let sum = 0;
    for (let c = 0; c < ch.combs.length; c++) {
      const comb = ch.combs[c]!;
      const y = comb.buf[comb.idx]!;
      comb.lp = y * dampInv + comb.lp * damp;
      comb.buf[comb.idx] = input + comb.lp * fb;
      comb.idx = (comb.idx + 1) % comb.buf.length;
      sum += y;
    }
    let out = sum * 0.25;
    for (let a = 0; a < ch.aps.length; a++) {
      const ap = ch.aps[a]!;
      const d = ap.buf[ap.idx]!;
      const v = out + d * 0.5;
      ap.buf[ap.idx] = v;
      ap.idx = (ap.idx + 1) % ap.buf.length;
      out = d - v * 0.5;
    }
    return out;
  };

  for (let i = 0; i < n; i++) {
    const inL = left[i]!;
    const inR = right[i]!;
    const pdL = preL[preIdx]!;
    const pdR = preR[preIdx]!;
    preL[preIdx] = inL * 0.85 + inR * 0.15;
    preR[preIdx] = inR * 0.85 + inL * 0.15;
    preIdx = (preIdx + 1) % preN;

    const wetL = processCh(pdL, chL);
    const wetR = processCh(pdR, chR);
    left[i] = inL * dry + wetL * wet;
    right[i] = inR * dry + wetR * wet;
  }
}

const TWO_PI = Math.PI * 2;

function renderRecipe(
  id: string,
  sr: number,
  dur: number,
  pitch: number,
  variant = 0,
): { left: Float32Array; right: Float32Array } {
  const n = Math.max(64, Math.round(sr * dur));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const seedKey = variant > 0 ? `${id}:v${variant}` : id;
  const noiseL = new PinkNoise(hashSeed(`${seedKey}:L`));
  const noiseR = new PinkNoise(hashSeed(`${seedKey}:R`));
  const fltL = new SvFilter();
  const fltR = new SvFilter();
  const flt2L = new SvFilter();
  const flt2R = new SvFilter();

  let ph1 = 0;
  let ph2 = 0;
  let ph3 = 0;
  let ph4 = 0;

  const setStereo = (i: number, l: number, r = l) => {
    left[i] = l;
    right[i] = r;
  };

  // ---- WHOOSHES / TRANSITIONS ----
  if (
    id === "whoosh-soft" ||
    id === "whoosh-fast" ||
    id === "whoosh-deep" ||
    id === "whip-pan" ||
    id === "swoosh-bright"
  ) {
    const isFast = id === "whoosh-fast";
    const isDeep = id === "whoosh-deep";
    const isWhip = id === "whip-pan";
    const isBright = id === "swoosh-bright";
    const fMin = (isDeep ? 110 : isBright ? 480 : 220) * pitch;
    const fMax = (isDeep ? 1400 : isBright ? 4600 : isWhip ? 3800 : isFast ? 3200 : 2200) * pitch;
    const q = isWhip ? 2.6 : isFast ? 2.1 : isDeep ? 1.4 : 1.7;
    const peakPos = isWhip ? 0.38 : isFast ? 0.42 : 0.48;

    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = smoothEnv(u, peakPos, isFast ? 1.5 : 1.8);
      const bell = Math.pow(Math.sin(Math.PI * Math.pow(u, 0.85)), 1.6);
      const cutoff = fMin + (fMax - fMin) * bell;
      const rawL = isBright ? noiseL.white() * 0.45 + noiseL.pink() * 0.65 : noiseL.pink();
      const rawR = isBright ? noiseR.white() * 0.45 + noiseR.pink() * 0.65 : noiseR.pink();
      let sL = fltL.process(rawL, cutoff, q, sr, "bp");
      let sR = fltR.process(rawR, cutoff * 1.04, q, sr, "bp");
      if (isDeep) {
        const subFreq = (48 + 44 * bell) * pitch;
        ph1 += (TWO_PI * subFreq) / sr;
        const sub = Math.sin(ph1) * 0.45;
        sL += sub;
        sR += sub;
      }
      if (isWhip) {
        // Stereo pan sweep from left to right
        const pan = clamp((u - 0.1) / 0.8, 0, 1);
        const gL = Math.cos(pan * Math.PI * 0.5);
        const gR = Math.sin(pan * Math.PI * 0.5);
        ph1 += (TWO_PI * (240 + 620 * bell) * pitch) / sr;
        const whistle = Math.sin(ph1) * 0.18 * bell;
        sL = (sL + whistle) * (0.45 + 0.85 * gL);
        sR = (sR + whistle) * (0.45 + 0.85 * gR);
      }
      setStereo(i, sL * env, sR * env);
    }
  } else if (id === "sub-drop") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const freq = (92 * Math.exp(-t * 3.8) + 30) * pitch;
      ph1 += (TWO_PI * freq) / sr;
      ph2 += (TWO_PI * freq * 2.0) / sr;
      const env = smoothEnv(u, 0.02, 1.5);
      const click = Math.exp(-t * 95) * noiseL.pink() * 0.45;
      const body = Math.tanh((Math.sin(ph1) * 1.35 + Math.sin(ph2) * 0.22) * env) * 0.9;
      setStereo(i, body + click, body + click * 0.92);
    }
  } else if (id === "boom-hit") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const freq = (135 * Math.exp(-t * 14) + 38) * pitch;
      ph1 += (TWO_PI * freq) / sr;
      ph2 += (TWO_PI * freq * 1.5) / sr;
      const punch = Math.exp(-t * 55) * 0.85;
      const subEnv = smoothEnv(u, 0.012, 1.85);
      const noiseTail = Math.exp(-t * 4.5);
      const nL = fltL.process(noiseL.pink(), (900 * Math.exp(-t * 3.5) + 140) * pitch, 0.9, sr, "lp");
      const nR = fltR.process(noiseR.pink(), (940 * Math.exp(-t * 3.5) + 140) * pitch, 0.9, sr, "lp");
      const tone = Math.sin(ph1) * (0.95 + punch) + Math.sin(ph2) * 0.25 * Math.exp(-t * 9);
      const l = Math.tanh(tone * subEnv * 1.2 + nL * noiseTail * 0.85);
      const r = Math.tanh(tone * subEnv * 1.2 + nR * noiseTail * 0.85);
      setStereo(i, l, r);
    }
  } else if (id === "riser-short" || id === "riser-cinematic") {
    const isLong = id === "riser-cinematic";
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const rise = Math.pow(u, isLong ? 2.2 : 1.9);
      const env = u < 0.96 ? Math.pow(u, 1.4) : (1 - u) / 0.04;
      const f = (160 + (isLong ? 1600 : 1200) * rise) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.502) / sr;
      ph3 += (TWO_PI * f * 2.0) / sr;
      const cutoff = (300 + 5200 * rise) * pitch;
      const airL = fltL.process(noiseL.pink(), cutoff, 2.2, sr, "bp");
      const airR = fltR.process(noiseR.pink(), cutoff * 1.05, 2.2, sr, "bp");
      const pad = (Math.sin(ph1) * 0.4 + Math.sin(ph2) * 0.25 + Math.sin(ph3) * 0.12) * rise;
      setStereo(i, (airL * 0.85 + pad * 0.65) * env, (airR * 0.85 + pad * 0.65) * env);
    }
  } else if (id === "reverse-swell") {
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = u < 0.95 ? Math.pow(u, 3.0) : (1 - u) / 0.05;
      const cutoff = (600 + 5400 * Math.pow(u, 1.8)) * pitch;
      const sL = fltL.process(noiseL.white() * 0.4 + noiseL.pink() * 0.6, cutoff, 1.4, sr, "hp");
      const sR = fltR.process(noiseR.white() * 0.4 + noiseR.pink() * 0.6, cutoff * 1.03, 1.4, sr, "hp");
      ph1 += (TWO_PI * (340 + 480 * u) * pitch) / sr;
      const shimmer = Math.sin(ph1) * 0.22;
      setStereo(i, (sL + shimmer) * env, (sR + shimmer) * env);
    }
  }
  // ---- UI & MOTION ----
  else if (id === "pop-soft" || id === "pop-bubble" || id === "pop-deep") {
    const fStart = (id === "pop-deep" ? 130 : id === "pop-bubble" ? 280 : 220) * pitch;
    const fEnd = (id === "pop-deep" ? 310 : id === "pop-bubble" ? 960 : 580) * pitch;
    const ksWood = id === "pop-deep" ? new KarplusStrong(120 * pitch, sr, 0.985, 0.62) : null;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const sweep = id === "pop-deep" ? Math.exp(-u * 6) : Math.pow(u, 0.55);
      const f = id === "pop-deep" ? fEnd * sweep + fStart * (1 - sweep) : fStart + (fEnd - fStart) * sweep;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2.0) / sr;
      const env = smoothEnv(u, 0.08, 2.4);
      let sig = (Math.sin(ph1) + Math.sin(ph2) * 0.16 * (1 - u)) * env;
      if (ksWood) {
        const exc = t < 0.005 ? noiseL.pink() * (1 - t / 0.005) * 0.75 : 0;
        sig = sig * 0.72 + ksWood.tick(215 * pitch, exc) * Math.exp(-t * 16) * 0.48;
      }
      setStereo(i, sig, sig);
    }
  } else if (id === "click-crisp" || id === "click-soft") {
    const bright = id === "click-crisp";
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const freq = (bright ? 1900 : 950) * Math.exp(-t * 90) * pitch + (bright ? 620 : 320) * pitch;
      ph1 += (TWO_PI * freq) / sr;
      const env = Math.exp(-t * (bright ? 110 : 85));
      const clickN = fltL.process(noiseL.white(), (bright ? 3600 : 1600) * pitch, 1.5, sr, "bp") * Math.exp(-t * 160);
      const sig = (Math.sin(ph1) * 0.7 + clickN * (bright ? 0.7 : 0.35)) * env;
      setStereo(i, sig, sig);
    }
  } else if (id === "switch-snap") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // Two tiny mechanical transients 35ms apart
      const e1 = Math.exp(-t * 160);
      const t2 = Math.max(0, t - 0.036);
      const e2 = t >= 0.036 ? Math.exp(-t2 * 140) * 1.15 : 0;
      ph1 += (TWO_PI * 1250 * pitch) / sr;
      ph2 += (TWO_PI * 1850 * pitch) / sr;
      const n1 = fltL.process(noiseL.white(), 3200 * pitch, 1.8, sr, "bp");
      const sig = (Math.sin(ph1) * 0.55 + n1 * 0.55) * e1 + (Math.sin(ph2) * 0.6 + n1 * 0.5) * e2;
      setStereo(i, sig, sig);
    }
  } else if (id === "tick-counter") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TWO_PI * 2400 * pitch) / sr;
      ph2 += (TWO_PI * 3950 * pitch) / sr;
      const env = Math.exp(-t * 150);
      const sig = (Math.sin(ph1) * 0.65 + Math.sin(ph2) * 0.35 + noiseL.white() * 0.2 * Math.exp(-t * 250)) * env;
      setStereo(i, sig, sig);
    }
  } else if (id === "typewriter-key") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const hit = Math.exp(-t * 130);
      const body = Math.exp(-t * 48);
      ph1 += (TWO_PI * (420 * Math.exp(-t * 40) + 180) * pitch) / sr;
      ph2 += (TWO_PI * 3100 * pitch) / sr;
      const clack = fltL.process(noiseL.white(), 2600 * pitch, 1.6, sr, "bp");
      const sig = clack * hit * 0.9 + Math.sin(ph1) * body * 0.55 + Math.sin(ph2) * hit * 0.28;
      setStereo(i, sig, sig);
    }
  } else if (id === "marker-swipe" || id === "paper-flip" || id === "slide-glide" || id === "ink-brush") {
    const isPaper = id === "paper-flip";
    const isSlide = id === "slide-glide";
    const isInk = id === "ink-brush";
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = smoothEnv(u, isPaper ? 0.22 : isSlide ? 0.3 : 0.25, isPaper ? 2.1 : 1.6);
      // Textured friction modulation
      const tex = isSlide ? 1.0 : 0.72 + 0.28 * Math.sin(u * (isPaper ? 24 : 38));
      const fBase = isPaper ? 2400 : isInk ? 780 : isSlide ? 950 : 1450;
      const fSpan = isPaper ? 1800 : isInk ? 1100 : isSlide ? 1600 : 1350;
      const cutoff = (fBase + fSpan * Math.sin(u * Math.PI)) * pitch;
      const rawL = isPaper ? noiseL.white() * 0.7 + noiseL.pink() * 0.3 : noiseL.pink();
      const rawR = isPaper ? noiseR.white() * 0.7 + noiseR.pink() * 0.3 : noiseR.pink();
      const sL = fltL.process(rawL, cutoff, isSlide ? 1.8 : 2.3, sr, "bp");
      const sR = fltR.process(rawR, cutoff * 1.05, isSlide ? 1.8 : 2.3, sr, "bp");
      const grit = isPaper ? flt2L.process(noiseL.white(), 5200 * pitch, 1.0, sr, "hp") * 0.22 : 0;
      setStereo(i, (sL + grit) * env * tex, (sR + grit) * env * tex);
    }
  }
  // ---- ACCENTS & CHIMES ----
  else if (id === "ding-bright") {
    const f0 = 1046.5 * pitch; // C6 crystalline FM glockenspiel
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TWO_PI * f0) / sr;
      ph2 += (TWO_PI * f0 * 2.756) / sr;
      ph3 += (TWO_PI * f0 * 2.0) / sr;
      const atk = clamp(t / 0.003, 0, 1);
      const fm = fmMetallic(ph1, ph2, 2.4, Math.exp(-t * 18)) * Math.exp(-t * 5.0) * 0.72;
      const harm = Math.sin(ph3) * Math.exp(-t * 8.5) * 0.24;
      const mallet = fltL.process(noiseL.white(), 4200 * pitch, 2.0, sr, "bp") * Math.exp(-t * 160) * 0.35;
      const sig = atk * (fm + harm + mallet);
      setStereo(i, sig, sig * 0.98);
    }
  } else if (id === "chime-warm") {
    const notes = [523.25, 659.25, 783.99, 1174.66]; // C5, E5, G5, D6 (Cadd9)
    const phases = [0, 0, 0, 0];
    const resonators = notes.map((f) => new KarplusStrong(f * pitch * 0.9, sr, 0.994, 0.52));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * 0.032;
        if (dt < 0) continue;
        const f = notes[k]! * pitch;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const env = clamp(dt / 0.005, 0, 1) * Math.exp(-dt * (3.1 + k * 0.42));
        const exc = dt < 0.004 ? noiseL.pink() * (1 - dt / 0.004) * 0.55 : 0;
        const wood = resonators[k]!.tick(f, exc) * Math.exp(-dt * 4.2);
        const body = (Math.sin(phases[k]!) * 0.65 + Math.sin(phases[k]! * 2) * 0.14 * Math.exp(-dt * 9)) * env;
        const val = body + wood * 0.42;
        l += val * (0.85 + 0.15 * (k % 2 === 0 ? 1 : -1));
        r += val * (0.85 + 0.15 * (k % 2 === 0 ? -1 : 1));
      }
      setStereo(i, l * 0.45, r * 0.45);
    }
  } else if (id === "chime-double" || id === "success-chord") {
    const notes = id === "success-chord" ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 987.77];
    const step = id === "success-chord" ? 0.065 : 0.09;
    const phases = notes.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let sumL = 0;
      let sumR = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * step;
        if (dt < 0) continue;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * notes[k]! * pitch) / sr;
        const env = clamp(dt / 0.005, 0, 1) * Math.exp(-dt * (id === "success-chord" ? 4.8 : 6.5));
        const v = (Math.sin(phases[k]!) * 0.8 + Math.sin(phases[k]! * 2) * 0.18 * Math.exp(-dt * 12)) * env;
        const pan = notes.length > 1 ? k / (notes.length - 1) : 0.5;
        sumL += v * (0.7 + 0.3 * (1 - pan));
        sumR += v * (0.7 + 0.3 * pan);
      }
      setStereo(i, sumL * 0.55, sumR * 0.55);
    }
  } else if (id === "error-buzz") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const inFirst = t < 0.13;
      const inSecond = t >= 0.16 && t < 0.32;
      const dt = inFirst ? t : t - 0.16;
      const active = inFirst || inSecond;
      const f = (inFirst ? 210 : 165) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.49) / sr;
      const env = active ? clamp(dt / 0.008, 0, 1) * Math.exp(-dt * 12) : 0;
      const raw = Math.tanh((Math.sin(ph1) + 0.35 * Math.sin(ph2)) * 1.4);
      const sig = fltL.process(raw, 680 * pitch, 0.9, sr, "lp") * env;
      setStereo(i, sig, sig);
    }
  } else if (id === "alert-pulse") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const b1 = t < 0.16 ? clamp(t / 0.005, 0, 1) * Math.exp(-t * 16) : 0;
      const t2 = t - 0.18;
      const b2 = t2 >= 0 ? clamp(t2 / 0.005, 0, 1) * Math.exp(-t2 * 14) : 0;
      const f = (t < 0.17 ? 880 : 1046.5) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2) / sr;
      const sig = (Math.sin(ph1) * 0.8 + Math.sin(ph2) * 0.18) * (b1 + b2);
      setStereo(i, sig, sig);
    }
  } else if (id === "glint-sparkle" || id === "reveal-shimmer") {
    const isGlint = id === "glint-sparkle";
    const freqs = isGlint ? [1567.98, 2093.0, 2637.02, 3135.96] : [523.25, 783.99, 1046.5, 1318.51];
    const phases = freqs.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      let l = 0;
      let r = 0;
      for (let k = 0; k < freqs.length; k++) {
        const dt = t - k * (isGlint ? 0.045 : 0.025);
        if (dt < 0) continue;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * freqs[k]! * pitch) / sr;
        const env = isGlint
          ? clamp(dt / 0.006, 0, 1) * Math.exp(-dt * 7.5)
          : smoothEnv(u, 0.28, 2.0);
        const v = Math.sin(phases[k]!) * env;
        l += v * (k % 2 === 0 ? 1 : 0.65);
        r += v * (k % 2 === 0 ? 0.65 : 1);
      }
      if (!isGlint) {
        const air = fltL.process(noiseL.pink(), (1400 + 2800 * u) * pitch, 1.5, sr, "bp") * smoothEnv(u, 0.3, 2.0) * 0.3;
        l += air;
        r += air;
      }
      setStereo(i, l * 0.4, r * 0.4);
    }
  } else if (id === "ping-sonar") {
    const f = 1180 * pitch;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * (f * 1.004)) / sr;
      const env = clamp(t / 0.008, 0, 1) * Math.exp(-t * 4.8);
      setStereo(i, Math.sin(ph1) * env, Math.sin(ph2) * env);
    }
  } else if (id === "focus-lock") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = (t < 0.06 ? 740 : 1110) * pitch;
      ph1 += (TWO_PI * f) / sr;
      const env = clamp(t / 0.004, 0, 1) * Math.exp(-Math.max(0, t - 0.06) * 26);
      setStereo(i, Math.sin(ph1) * env, Math.sin(ph1) * env);
    }
  }
  // ---- DOCUMENTARY & HISTORY ----
  else if (id === "war-drum") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = (128 * Math.exp(-t * 16) + 54) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.58) / sr; // membrane overtone
      const skin = Math.exp(-t * 42) * fltL.process(noiseL.pink(), 480 * pitch, 1.1, sr, "bp");
      const bodyEnv = clamp(t / 0.004, 0, 1) * Math.exp(-t * 4.2);
      const sig = softWarm((Math.sin(ph1) * 1.1 + Math.sin(ph2) * 0.28 * Math.exp(-t * 10)) * bodyEnv + skin * 1.2, 1.25);
      setStereo(i, sig, sig * 0.96);
    }
  } else if (id === "gong-soft") {
    const ratios = [1.0, 1.38, 1.94, 2.47, 3.12, 4.05];
    const base = 174.6 * pitch;
    const phases = ratios.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.08, 1.7);
      ph1 += (TWO_PI * base * 1.414) / sr;
      const fmDecay = Math.exp(-t * 2.8);
      let l = 0;
      let r = 0;
      for (let k = 0; k < ratios.length; k++) {
        const f = base * ratios[k]!;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const w = (1 / (1 + k * 0.55)) * Math.exp(-t * (1.2 + k * 0.65));
        const mod = 1 + 0.14 * Math.sin(t * (2.5 + k * 1.3));
        const v = fmMetallic(phases[k]!, ph1, k === 0 ? 1.8 : 0.9, fmDecay) * w * mod;
        l += v * (k % 2 === 0 ? 1 : 0.72);
        r += v * (k % 2 === 0 ? 0.72 : 1);
      }
      const shimmer = fltL.process(noiseL.pink(), 1800 * pitch, 1.4, sr, "bp") * Math.exp(-t * 3.5) * 0.22;
      setStereo(i, (l * 0.45 + shimmer) * env, (r * 0.45 + shimmer) * env);
    }
  } else if (id === "stamp-thud") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = (150 * Math.exp(-t * 28) + 52) * pitch;
      ph1 += (TWO_PI * f) / sr;
      const slap = fltL.process(noiseL.white(), 1200 * pitch, 1.0, sr, "lp") * Math.exp(-t * 75);
      const thud = Math.sin(ph1) * Math.exp(-t * 18);
      const sig = Math.tanh((thud * 1.15 + slap * 0.95) * clamp(t / 0.002, 0, 1));
      setStereo(i, sig, sig);
    }
  } else if (id === "camera-shutter") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const c1 = Math.exp(-t * 145);
      const t2 = t - 0.052;
      const c2 = t2 >= 0 ? Math.exp(-t2 * 130) * 0.85 : 0;
      const n1 = fltL.process(noiseL.white(), 3100 * pitch, 1.4, sr, "bp");
      const n2 = flt2L.process(noiseR.white(), 1500 * pitch, 1.2, sr, "bp");
      ph1 += (TWO_PI * 920 * pitch) / sr;
      const sig = (n1 * 0.9 + Math.sin(ph1) * 0.35) * c1 + (n2 * 0.85 + n1 * 0.4) * c2;
      setStereo(i, sig, sig);
    }
  } else if (id === "clock-chime") {
    const base = 293.66 * pitch; // D4 bronze tower bell with FM clapper transient
    const partials = [
      [1.0, 1.0, 2.1],
      [2.0, 0.55, 3.3],
      [2.4, 0.34, 4.6],
      [3.0, 0.22, 6.0],
    ];
    const phases = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const atk = clamp(t / 0.004, 0, 1);
      ph1 += (TWO_PI * base * 2.756) / sr;
      const fmDecay = Math.exp(-t * 14);
      let s = 0;
      for (let k = 0; k < partials.length; k++) {
        const [ratio, amp, dec] = partials[k]!;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * base * ratio!) / sr;
        const val = k === 0 ? fmMetallic(phases[k]!, ph1, 2.5, fmDecay) : Math.sin(phases[k]!);
        s += val * amp! * Math.exp(-t * dec!);
      }
      setStereo(i, s * atk * 0.65, s * atk * 0.64);
    }
  } else if (id === "telegraph-beep") {
    const f = 780 * pitch;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      ph1 += (TWO_PI * f) / sr;
      const env = u < 0.06 ? u / 0.06 : u > 0.88 ? (1 - u) / 0.12 : 1;
      const raw = Math.sin(ph1) + noiseL.pink() * 0.06;
      const sig = fltL.process(raw, 820 * pitch, 2.2, sr, "bp") * env;
      setStereo(i, sig, sig);
    }
  }
  // ---- DATA & FINANCE ----
  else if (id === "chart-rise" || id === "chart-drop") {
    const rising = id === "chart-rise";
    const f0 = (rising ? 330 : 780) * pitch;
    const f1 = (rising ? 880 : 293.66) * pitch;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const curve = u * u * (3 - 2 * u);
      const f = f0 * Math.pow(f1 / f0, curve);
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2) / sr;
      const env = smoothEnv(u, 0.12, 1.6);
      const sig = (Math.sin(ph1) * 0.78 + Math.sin(ph2) * 0.18) * env;
      setStereo(i, sig, sig);
    }
  } else if (id === "coin-clink") {
    const f1 = 2349.3 * pitch;
    const f2 = 3136.0 * pitch;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TWO_PI * f1) / sr;
      ph2 += (TWO_PI * f2) / sr;
      ph3 += (TWO_PI * f1 * 2.71) / sr;
      ph4 += (TWO_PI * f2 * 2.42) / sr;
      const e1 = clamp(t / 0.0015, 0, 1) * Math.exp(-t * 14);
      const t2 = t - 0.055;
      const e2 = t2 >= 0 ? clamp(t2 / 0.0015, 0, 1) * Math.exp(-t2 * 10.5) : 0;
      const strike1 = fmMetallic(ph1, ph3, 3.8, Math.exp(-t * 48)) * 0.72 + Math.sin(ph3) * 0.18;
      const strike2 =
        t2 >= 0
          ? fmMetallic(ph2, ph4, 3.4, Math.exp(-t2 * 42)) * 0.78 + Math.sin(ph4) * 0.18
          : 0;
      const sig = strike1 * e1 + strike2 * e2;
      setStereo(i, sig, sig * 0.97);
    }
  } else if (id === "cinematic-braam") {
    const base = 55 * pitch; // A1
    const detunes = [1.0, 1.006, 0.994, 2.0, 2.008, 3.0];
    const phases = detunes.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.08, 1.45);
      const cutoff = (180 + 1050 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.65)), 1.3)) * pitch;
      let rawL = 0;
      let rawR = 0;
      for (let k = 0; k < detunes.length; k++) {
        const f = base * detunes[k]! * (1 + 0.006 * Math.sin(t * (3.1 + k * 0.7)));
        phases[k] = (phases[k]! + f / sr) % 1;
        // Sawtooth brass wave
        const saw = phases[k]! * 2 - 1;
        const w = k < 3 ? 0.42 : k < 5 ? 0.28 : 0.16;
        rawL += saw * w * (k % 2 === 0 ? 1 : 0.78);
        rawR += saw * w * (k % 2 === 0 ? 0.78 : 1);
      }
      const bL = fltL.process(rawL, cutoff, 1.7, sr, "lp");
      const bR = fltR.process(rawR, cutoff * 1.04, 1.7, sr, "lp");
      ph1 += (TWO_PI * base) / sr;
      const sub = Math.sin(ph1) * 0.55;
      const punch = Math.exp(-t * 24) * noiseL.pink() * 0.45;
      setStereo(i, Math.tanh((bL + sub) * 1.35) * env + punch, Math.tanh((bR + sub) * 1.35) * env + punch);
    }
  } else if (id === "flash-hit") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const subF = (175 * Math.exp(-t * 22) + 46) * pitch;
      ph1 += (TWO_PI * subF) / sr;
      ph2 += (TWO_PI * 3320 * pitch) / sr;
      ph3 += (TWO_PI * 4980 * pitch) / sr;
      const thump = Math.sin(ph1) * Math.exp(-t * 8.5) * 0.95;
      const flashN = fltL.process(noiseL.white(), (4200 * Math.exp(-t * 5) + 900) * pitch, 1.1, sr, "hp") * Math.exp(-t * 11);
      const flashNR = fltR.process(noiseR.white(), (4400 * Math.exp(-t * 5) + 900) * pitch, 1.1, sr, "hp") * Math.exp(-t * 11);
      const glint = (Math.sin(ph2) * 0.3 + Math.sin(ph3) * 0.18) * Math.exp(-t * 14);
      const atk = clamp(u / 0.015, 0, 1);
      setStereo(i, Math.tanh((thump + flashN * 0.85 + glint) * atk * 1.1), Math.tanh((thump + flashNR * 0.85 + glint) * atk * 1.1));
    }
  } else if (id === "air-brake") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      // Pressurized release hiss cutting off abruptly with a valve clunk near 76%
      const hissEnv = u < 0.78 ? clamp(u / 0.05, 0, 1) * (1 - u * 0.45) : Math.max(0, 1 - (u - 0.78) / 0.12);
      const cutoff = (3600 * Math.exp(-u * 1.9) + 650) * pitch;
      const sL = fltL.process(noiseL.white() * 0.75 + noiseL.pink() * 0.35, cutoff, 1.8, sr, "bp") * hissEnv;
      const sR = fltR.process(noiseR.white() * 0.75 + noiseR.pink() * 0.35, cutoff * 1.04, 1.8, sr, "bp") * hissEnv;
      const tStop = t - dur * 0.72;
      const valve =
        tStop >= 0
          ? Math.sin((ph1 += (TWO_PI * (140 * Math.exp(-tStop * 35) + 65) * pitch) / sr)) * Math.exp(-tStop * 36) * 0.85
          : 0;
      setStereo(i, sL * 0.75 + valve, sR * 0.75 + valve);
    }
  } else if (id === "portal-warp") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.46, 1.6);
      const arc = Math.sin(u * Math.PI);
      const f = (190 + 1350 * Math.pow(arc, 1.4)) * pitch;
      const mod = Math.sin(t * 28 * pitch) * 0.45;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.503) / sr;
      const toneL = Math.sin(ph1 + mod) * 0.5 + Math.sin(ph2 - mod) * 0.3;
      const toneR = Math.sin(ph1 - mod) * 0.5 + Math.sin(ph2 + mod) * 0.3;
      const vortexL = fltL.process(noiseL.pink(), (360 + 3200 * arc) * pitch, 2.8, sr, "bp");
      const vortexR = fltR.process(noiseR.pink(), (380 + 3350 * arc) * pitch, 2.8, sr, "bp");
      const pan = 0.5 + 0.42 * Math.sin(u * TWO_PI * 1.5);
      setStereo(i, (toneL * 0.65 + vortexL * 0.7) * env * (1.2 - pan * 0.5), (toneR * 0.65 + vortexR * 0.7) * env * (0.7 + pan * 0.5));
    }
  } else if (id === "mouse-click") {
    // Single microswitch click: sharp press transient + plastic shell body, lighter release 58 ms later
    const tUp = 0.058;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const wn = fltL.process(noiseL.white(), 5000 * pitch, 1.2, sr, "bp");
      ph1 += (TWO_PI * 2650 * pitch) / sr;
      ph2 += (TWO_PI * 180 * pitch) / sr;
      ph3 += (TWO_PI * 3400 * pitch) / sr;
      const down = Math.exp(-t * 240);
      const body = Math.exp(-t * 90);
      const du = t - tUp;
      const up = du >= 0 ? Math.exp(-du * 300) : 0;
      const sig =
        (wn * 0.9 + Math.sin(ph1) * 0.5) * down +
        Math.sin(ph2) * 0.2 * body +
        (wn * 0.6 + Math.sin(ph3) * 0.35) * up * 0.6;
      setStereo(i, sig, sig);
    }
  } else if (id === "mouse-double-click") {
    const clicks = [0.0, 0.082];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let sig = 0;
      const wn = fltL.process(noiseL.white(), 3400 * pitch, 1.6, sr, "bp");
      ph1 += (TWO_PI * 2150 * pitch) / sr;
      ph2 += (TWO_PI * 3100 * pitch) / sr;
      for (let k = 0; k < clicks.length; k++) {
        const dt = t - clicks[k]!;
        if (dt < 0) continue;
        // Down switch + subtle micro up-release 16ms later
        const down = Math.exp(-dt * 190);
        const dtUp = dt - 0.016;
        const up = dtUp >= 0 ? Math.exp(-dtUp * 210) * 0.52 : 0;
        const gain = k === 0 ? 0.92 : 1.05;
        sig += ((Math.sin(ph1) * 0.45 + wn * 0.85) * down + (Math.sin(ph2) * 0.4 + wn * 0.65) * up) * gain;
      }
      setStereo(i, sig, sig);
    }
  } else if (id === "drawer-whoosh") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const slideEnv = smoothEnv(Math.min(1, u / 0.86), 0.25, 1.5);
      const cutoff = (520 + 1350 * Math.sin(Math.min(1, u / 0.86) * Math.PI)) * pitch;
      const sL = fltL.process(noiseL.pink(), cutoff, 1.9, sr, "bp") * slideEnv * 0.8;
      const sR = fltR.process(noiseR.pink(), cutoff * 1.04, 1.9, sr, "bp") * slideEnv * 0.8;
      // Cushioned wooden stop thump near end
      const tEnd = t - dur * 0.78;
      let thud = 0;
      if (tEnd >= 0) {
        ph1 += (TWO_PI * (165 * Math.exp(-tEnd * 35) + 88) * pitch) / sr;
        thud = Math.sin(ph1) * Math.exp(-tEnd * 38) * 0.65;
      }
      setStereo(i, sL + thud, sR + thud);
    }
  } else if (id === "level-up") {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    const phases = notes.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * 0.058;
        if (dt < 0) continue;
        const f = notes[k]! * pitch;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const dec = k === notes.length - 1 ? 4.2 : 9.0;
        const env = clamp(dt / 0.004, 0, 1) * Math.exp(-dt * dec);
        const v = (Math.sin(phases[k]!) * 0.7 + Math.sin(phases[k]! * 2) * 0.25 + Math.sin(phases[k]! * 3) * 0.1 * Math.exp(-dt * 12)) * env;
        const pan = k / (notes.length - 1);
        l += v * (0.85 - 0.3 * pan);
        r += v * (0.55 + 0.3 * pan);
      }
      setStereo(i, l * 0.55, r * 0.55);
    }
  } else if (id === "mystery-chord") {
    // Dark diminished 7th chord (D3, F3, Ab3, B3) with eerie beating
    const freqs = [146.83, 174.61, 207.65, 246.94, 294.5];
    const phases = freqs.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.22, 1.5);
      let l = 0;
      let r = 0;
      for (let k = 0; k < freqs.length; k++) {
        const vib = 1 + 0.004 * Math.sin(t * (2.2 + k * 0.6));
        phases[k] = (phases[k] ?? 0) + (TWO_PI * freqs[k]! * pitch * vib) / sr;
        const w = k === 0 ? 0.5 : 0.32;
        const v = (Math.sin(phases[k]!) + 0.22 * Math.sin(phases[k]! * 2)) * w;
        l += v * (k % 2 === 0 ? 1 : 0.62);
        r += v * (k % 2 === 0 ? 0.62 : 1);
      }
      const air = fltL.process(noiseL.pink(), (340 + 280 * Math.sin(u * Math.PI)) * pitch, 2.0, sr, "bp") * 0.25;
      setStereo(i, (l * 0.45 + air) * env, (r * 0.45 + air) * env);
    }
  } else if (id === "war-horn") {
    const base = 110 * pitch; // A2 ancient war horn
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.16, 1.35);
      // Slight pitch scoop up into target + subtle heroic vibrato
      const pitchEnv = 1 - 0.045 * Math.exp(-t * 9) + 0.006 * Math.sin(t * 5.2 * TWO_PI) * clamp(u * 2, 0, 1);
      const f = base * pitchEnv;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2.0) / sr;
      ph3 += (TWO_PI * f * 3.0) / sr;
      ph4 += (TWO_PI * f * 4.0) / sr;
      const brassRaw =
        Math.sin(ph1) * 0.85 +
        Math.sin(ph2) * 0.58 +
        Math.sin(ph3) * 0.38 +
        Math.sin(ph4) * 0.22 +
        Math.sin(ph1 * 5) * 0.12;
      const cutoff = (320 + 780 * Math.sin(u * Math.PI)) * pitch;
      const bodyL = fltL.process(softWarm(brassRaw, 1.2), cutoff, 1.6, sr, "lp");
      const bodyR = fltR.process(softWarm(brassRaw, 1.2), cutoff * 1.05, 1.6, sr, "lp");
      const breath = flt2L.process(noiseL.pink(), 550 * pitch, 1.3, sr, "bp") * 0.18;
      setStereo(i, (bodyL + breath) * env, (bodyR + breath) * env);
    }
  } else if (id === "scroll-unroll") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.14, 1.35);
      // Parchment fluttering friction modulation
      const flutter = 0.62 + 0.38 * Math.sin(u * 44) * Math.sin(u * 13);
      const cutoff = (1650 + 1850 * Math.pow(u, 0.7)) * pitch;
      const paperL = fltL.process(noiseL.white() * 0.65 + noiseL.pink() * 0.35, cutoff, 2.1, sr, "bp");
      const paperR = fltR.process(noiseR.white() * 0.65 + noiseR.pink() * 0.35, cutoff * 1.06, 2.1, sr, "bp");
      // Subtle wooden roller stop at 82%
      const tRoll = t - dur * 0.8;
      let wood = 0;
      if (tRoll >= 0) {
        ph1 += (TWO_PI * 240 * pitch) / sr;
        wood = Math.sin(ph1) * Math.exp(-tRoll * 32) * 0.48;
      }
      setStereo(i, paperL * env * flutter + wood, paperR * env * flutter + wood * 0.94);
    }
  } else if (id === "typewriter-return") {
    const bellF = 2480 * pitch;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // Crisp FM steel carriage bell at t=0
      ph1 += (TWO_PI * bellF) / sr;
      ph2 += (TWO_PI * bellF * 2.74) / sr;
      ph3 += (TWO_PI * bellF * 2.02) / sr;
      const bellAtk = clamp(t / 0.002, 0, 1);
      const bell =
        bellAtk *
        (fmMetallic(ph1, ph2, 2.4, Math.exp(-t * 26)) * Math.exp(-t * 6.2) * 0.78 +
          Math.sin(ph3) * Math.exp(-t * 11) * 0.24);
      // Ratcheting mechanical carriage zip from 0.13s to 0.42s
      let zip = 0;
      const tz = t - 0.13;
      if (tz >= 0 && tz < 0.28) {
        const uz = tz / 0.28;
        const ratchet = Math.pow(Math.abs(Math.sin(tz * 68 * Math.PI)), 2.5);
        const zEnv = smoothEnv(uz, 0.18, 1.5);
        zip = fltL.process(noiseL.white(), (2100 + 900 * uz) * pitch, 2.0, sr, "bp") * zEnv * (0.45 + 0.55 * ratchet) * 0.85;
      }
      // Final carriage lock clack at 0.39s
      const tl = t - 0.39;
      const clack = tl >= 0 ? flt2L.process(noiseR.white(), 1400 * pitch, 1.4, sr, "bp") * Math.exp(-tl * 85) * 0.7 : 0;
      setStereo(i, bell * 0.8 + zip + clack, bell * 0.8 + zip * 0.92 + clack);
    }
  } else if (id === "radio-tune") {
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = smoothEnv(u, 0.1, 1.4);
      // Sweeping shortwave heterodyne whistle across 2 stations
      const carrier =
        (650 + 2100 * Math.abs(Math.sin(u * Math.PI * 2.35 + 0.3)) + 320 * Math.sin(u * 29)) * pitch;
      ph1 += (TWO_PI * carrier) / sr;
      const whistleEnv = Math.pow(Math.max(0, Math.sin(u * Math.PI * 3.1)), 2);
      const whistle = Math.sin(ph1) * whistleEnv * 0.48;
      const staticN = fltL.process(noiseL.white(), (1400 + 1400 * Math.sin(u * 17)) * pitch, 1.3, sr, "bp");
      const crackle = Math.abs(noiseR.white()) > 0.96 ? noiseR.white() * 0.9 : 0;
      const band = flt2L.process(whistle + staticN * 0.72 + crackle * 0.45, 2200 * pitch, 0.9, sr, "lp");
      setStereo(i, band * env, band * env * 0.95);
    }
  } else if (id === "cash-register") {
    const f1 = 2093.0 * pitch; // C7
    const f2 = 2637.02 * pitch; // E7
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // Mechanical key + drawer pop (0..0.11s)
      const mech = t < 0.14 ? fltL.process(noiseL.white(), 1900 * pitch, 1.6, sr, "bp") * Math.exp(-t * 38) * 0.85 : 0;
      ph3 += (TWO_PI * 320 * pitch) / sr;
      const clunk = Math.sin(ph3) * Math.exp(-t * 42) * 0.55;
      // Iconic "cha-ching" dual FM metallic brass bell at 0.085s and 0.155s
      let bell = 0;
      const t1 = t - 0.085;
      if (t1 >= 0) {
        ph1 += (TWO_PI * f1) / sr;
        bell +=
          fmMetallic(ph1, ph1 * 2.41, 3.2, Math.exp(-t1 * 34)) *
          clamp(t1 / 0.002, 0, 1) *
          Math.exp(-t1 * 8.2) *
          0.82;
      }
      const t2 = t - 0.155;
      if (t2 >= 0) {
        ph2 += (TWO_PI * f2) / sr;
        bell +=
          fmMetallic(ph2, ph2 * 2.38, 3.5, Math.exp(-t2 * 28)) *
          clamp(t2 / 0.002, 0, 1) *
          Math.exp(-t2 * 5.6) *
          0.9;
      }
      setStereo(i, mech + clunk + bell * 0.85, mech * 0.9 + clunk + bell * 0.85);
    }
  } else if (id === "stock-bell") {
    // Rapid metallic FM clapper strikes (NYSE opening bell)
    const strikes = [0.0, 0.072, 0.144, 0.216, 0.288, 0.36];
    const base = 1318.5 * pitch; // E6
    const ratios = [1.0, 1.98, 2.74, 3.62];
    const phases = ratios.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let envSum = 0;
      let clangEnv = 0;
      for (const st of strikes) {
        const dt = t - st;
        if (dt >= 0) {
          envSum += clamp(dt / 0.002, 0, 1) * Math.exp(-dt * 5.4) * 0.45;
          clangEnv += Math.exp(-dt * 45) * 0.6;
        }
      }
      ph1 += (TWO_PI * base * 2.74) / sr;
      let s = 0;
      for (let k = 0; k < ratios.length; k++) {
        phases[k] = (phases[k] ?? 0) + (TWO_PI * base * ratios[k]!) / sr;
        const v = k === 0 ? fmMetallic(phases[k]!, ph1, 3.4, clamp(clangEnv, 0, 1.2)) : Math.sin(phases[k]!);
        s += v * (1 / (1 + k * 0.65));
      }
      const sig = Math.tanh(s * envSum * 0.65);
      setStereo(i, sig, sig * 0.97);
    }
  } else if (id === "bar-grow") {
    const notes = [523.25, 587.33, 659.25, 783.99, 880.0]; // C5 D5 E5 G5 A5 marimba bars
    const step = dur / (notes.length + 0.8);
    const phases = notes.map(() => 0);
    const bars = notes.map((f) => new KarplusStrong(f * pitch * 0.9, sr, 0.991, 0.56));
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * step;
        if (dt < 0) continue;
        const f = notes[k]! * pitch;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const env = clamp(dt / 0.003, 0, 1) * Math.exp(-dt * 13);
        const exc = dt < 0.0035 ? noiseL.pink() * (1 - dt / 0.0035) * 0.65 : 0;
        const malletBar = bars[k]!.tick(f, exc) * Math.exp(-dt * 11);
        const v = (Math.sin(phases[k]!) * 0.65 + Math.sin(phases[k]! * 2) * 0.16) * env + malletBar * 0.45;
        const pan = k / (notes.length - 1);
        l += v * (0.85 - 0.3 * pan);
        r += v * (0.55 + 0.3 * pan);
      }
      setStereo(i, l * 0.65, r * 0.65);
    }
  } else if (id === "scan-complete") {
    const pips = [1100, 1380, 1650, 1980];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let sig = 0;
      if (t < 0.22) {
        const idx = Math.min(pips.length - 1, Math.floor(t / 0.052));
        const localT = t - idx * 0.052;
        ph1 += (TWO_PI * pips[idx]! * pitch) / sr;
        const pEnv = clamp(localT / 0.003, 0, 1) * Math.exp(-localT * 42);
        sig += Math.sin(ph1) * pEnv * 0.65;
      }
      const tc = t - 0.22;
      if (tc >= 0) {
        ph2 += (TWO_PI * 1046.5 * pitch) / sr;
        ph3 += (TWO_PI * 1567.98 * pitch) / sr;
        const cEnv = clamp(tc / 0.004, 0, 1) * Math.exp(-tc * 11);
        sig += (Math.sin(ph2) * 0.55 + Math.sin(ph3) * 0.45) * cEnv;
      }
      setStereo(i, sig, sig);
    }
  }
  // ---- TECH & GLITCH ----
  else if (id === "glitch-zap") {
    let heldL = 0;
    let heldR = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const seg = Math.floor(u * 9);
      const jumpF = ((seg % 3 === 0 ? 480 : seg % 3 === 1 ? 1420 : 860) + (seg * 137) % 600) * pitch;
      ph1 += (TWO_PI * jumpF) / sr;
      ph2 += (TWO_PI * jumpF * 2.73) / sr;
      const fm = Math.sin(ph1 + Math.sin(ph2) * 2.4);
      const crushStride = seg % 2 === 0 ? 6 : 14;
      if (i % crushStride === 0) {
        heldL = Math.round((fm * 0.7 + noiseL.white() * 0.45) * 5) / 5;
        heldR = Math.round((fm * 0.7 + noiseR.white() * 0.45) * 5) / 5;
      }
      const gate = seg === 3 || seg === 6 ? 0.15 : 1.0;
      const env = smoothEnv(u, 0.04, 1.3) * gate;
      setStereo(i, fltL.process(heldL, 4800 * pitch, 1.2, sr, "lp") * env, fltR.process(heldR, 4800 * pitch, 1.2, sr, "lp") * env);
    }
  } else if (id === "static-burst") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const gate = u > 0.34 && u < 0.41 ? 0.12 : 1.0;
      const env = smoothEnv(u, 0.05, 1.1) * gate;
      const hum = 0.8 + 0.2 * Math.sin(TWO_PI * 120 * t);
      const nL = fltL.process(noiseL.white(), (2600 + 1200 * Math.sin(u * 23)) * pitch, 0.9, sr, "bp");
      const nR = fltR.process(noiseR.white(), (2750 + 1200 * Math.cos(u * 23)) * pitch, 0.9, sr, "bp");
      setStereo(i, nL * env * hum, nR * env * hum);
    }
  } else if (id === "tape-stop") {
    // Rich chord decelerating from 1.0x speed down to 0.08x
    const chord = [220, 277.18, 329.63, 440]; // A major
    const phases = chord.map(() => 0);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const speed = Math.max(0.06, Math.pow(1 - u, 1.85));
      const env = u < 0.88 ? 1.0 : (1 - u) / 0.12;
      let raw = 0;
      for (let k = 0; k < chord.length; k++) {
        phases[k] = (phases[k]! + (chord[k]! * pitch * speed) / sr) % 1;
        // Warm triangle/saw hybrid
        const s = Math.sin(phases[k]! * TWO_PI) * 0.65 + (phases[k]! * 2 - 1) * 0.28;
        raw += s * 0.3;
      }
      const cutoff = (320 + 2600 * speed) * pitch;
      const outL = fltL.process(raw, cutoff, 1.2, sr, "lp");
      const outR = fltR.process(raw, cutoff * 1.03, 1.2, sr, "lp");
      const hiss = noiseL.pink() * 0.08 * speed;
      setStereo(i, (outL + hiss) * env, (outR + hiss) * env);
    }
  } else if (id === "rewind-zip") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const speed = 0.25 + 2.4 * Math.pow(u, 1.6);
      const env = smoothEnv(u, 0.12, 1.15);
      // Rapid tape chatter chunks pitched up as tape accelerates
      const f = (320 + 1900 * Math.pow(u, 1.45)) * pitch;
      const mod = Math.sin(t * 95 * speed) * 2.2;
      ph1 += (TWO_PI * f) / sr;
      const chatter = Math.sin(ph1 + mod) * 0.55;
      const hiss = fltL.process(noiseL.white(), (900 + 4200 * u) * pitch, 2.0, sr, "bp") * 0.55;
      setStereo(i, (chatter + hiss) * env, (chatter * 0.94 + hiss) * env);
    }
  } else if (id === "cyber-scan") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.18, 1.5);
      const sweep = 0.5 - 0.5 * Math.cos(u * TWO_PI);
      const f = (460 + 1380 * sweep) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.505) / sr;
      const ringL = 0.65 + 0.35 * Math.sin(TWO_PI * 26 * t);
      const ringR = 0.65 + 0.35 * Math.cos(TWO_PI * 26 * t);
      const sL = (Math.sin(ph1) * 0.6 + Math.sin(ph2) * 0.35) * ringL;
      const sR = (Math.sin(ph1 + 0.35) * 0.6 + Math.sin(ph2 - 0.25) * 0.35) * ringR;
      const air = fltL.process(noiseL.pink(), (1100 + 2600 * sweep) * pitch, 2.4, sr, "bp") * 0.22;
      setStereo(i, (sL + air) * env, (sR + air) * env);
    }
  } else if (id === "laser-sweep") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const f = (3900 * Math.exp(-u * 3.1) + 210) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2.0) / sr;
      const env = smoothEnv(u, 0.04, 1.65);
      const beam = Math.sin(ph1 + Math.sin(ph2) * 0.75) * 0.85;
      const zap = fltL.process(noiseL.white(), f * 1.4, 2.2, sr, "bp") * Math.exp(-t * 18) * 0.45;
      setStereo(i, (beam + zap) * env, (beam + zap * 0.9) * env);
    }
  } else if (id === "power-up") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const curve = Math.pow(u, 1.75);
      const f = (95 + 1060 * curve) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.5) / sr;
      ph3 += (TWO_PI * f * 2.0) / sr;
      const bodyEnv = u < 0.84 ? Math.pow(u / 0.84, 0.8) : Math.exp(-(u - 0.84) * 18);
      const body = (Math.sin(ph1) * 0.55 + Math.sin(ph2) * 0.28 + Math.sin(ph3) * 0.18) * bodyEnv;
      const air = fltL.process(noiseL.pink(), (280 + 3800 * curve) * pitch, 2.1, sr, "bp") * bodyEnv * 0.45;
      // Crisp ready ping at 82%
      const tp = t - dur * 0.8;
      let ping = 0;
      if (tp >= 0) {
        ph4 += (TWO_PI * 1318.5 * pitch) / sr;
        ping = Math.sin(ph4) * clamp(tp / 0.003, 0, 1) * Math.exp(-tp * 14) * 0.65;
      }
      setStereo(i, body + air + ping, body + air * 0.95 + ping);
    }
  } else if (id === "power-down") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const f = (920 * Math.pow(1 - u, 2.1) + 44) * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 1.5) / sr;
      const click = Math.exp(-t * 140) * noiseL.white() * 0.55;
      const env = smoothEnv(u, 0.03, 1.35);
      const raw = Math.sin(ph1) * 0.65 + Math.sin(ph2) * 0.3;
      const out = fltL.process(raw, (180 + 2200 * (1 - u)) * pitch, 1.3, sr, "lp") * env;
      setStereo(i, out + click, out + click * 0.9);
    }
  } else if (id === "signal-lock") {
    const tones = [880, 1396.9, 1174.7, 1760, 2093];
    const step = 0.048;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const idx = Math.min(tones.length - 1, Math.floor(t / step));
      const localT = t - idx * step;
      const isLast = idx === tones.length - 1;
      ph1 += (TWO_PI * tones[idx]! * pitch) / sr;
      const env = isLast
        ? clamp(localT / 0.003, 0, 1) * Math.exp(-localT * 10)
        : clamp(localT / 0.002, 0, 1) * (localT < step * 0.85 ? 1 : 0.1);
      const sig = (Math.sin(ph1) * 0.78 + Math.sin(ph1 * 2) * 0.16) * env;
      setStereo(i, sig, sig);
    }
  }
  // ---- COMEDY & VLOG ----
  else if (id === "record-scratch") {
    for (let i = 0; i < n; i++) {
      const u = i / n;
      // Classic DJ zig-zag scratch speed curve: forward-fast -> reverse-fast -> abrupt brake
      const speed =
        u < 0.35
          ? 2.8 * Math.sin((u / 0.35) * Math.PI)
          : u < 0.72
            ? -3.2 * Math.sin(((u - 0.35) / 0.37) * Math.PI)
            : 1.6 * (1 - (u - 0.72) / 0.28);
      const f = (380 + Math.abs(speed) * 440) * pitch;
      ph1 += (TWO_PI * f * Math.sign(speed || 1)) / sr;
      ph2 += (TWO_PI * f * 2.13 * Math.sign(speed || 1)) / sr;
      const groove = Math.tanh((Math.sin(ph1) + 0.55 * Math.sin(ph2)) * 1.45);
      const grit = flt2L.process(noiseL.white(), 2400 * pitch, 1.5, sr, "bp") * 0.28;
      const env = smoothEnv(u, 0.05, 1.4);
      const out = fltL.process(groove + grit, (750 + Math.abs(speed) * 1100) * pitch, 2.2, sr, "bp") * env;
      setStereo(i, out, out * 0.96);
    }
  } else if (id === "question-boing") {
    // Physical spring waveguide pitch-bent upward with comical wobble
    const spring = new KarplusStrong(150 * pitch, sr, 0.993, 0.34);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const wobble = 1 + 0.12 * Math.sin(t * 21 * TWO_PI) * Math.exp(-t * 3.5);
      const f = (195 + 390 * Math.pow(u, 0.65)) * wobble * pitch;
      ph1 += (TWO_PI * f) / sr;
      const exc = t < 0.008 ? noiseL.white() * (1 - t / 0.008) * 0.9 : 0;
      const wg = spring.tick(f, exc);
      const out = fltL.process(wg, (680 + 1350 * u) * pitch, 2.2, sr, "bp") * 0.85 + Math.sin(ph1) * 0.38;
      const env = smoothEnv(u, 0.04, 1.5);
      setStereo(i, out * env, out * env);
    }
  } else if (id === "sad-slide") {
    // Comical descending muted-trombone "wah-waaah"
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      let f: number;
      let segEnv: number;
      if (u < 0.34) {
        const uu = u / 0.34;
        f = (392 - 22 * uu) * pitch; // G4 -> F#4
        segEnv = smoothEnv(uu, 0.12, 1.4);
      } else {
        const uu = (u - 0.34) / 0.66;
        const vib = 1 + 0.022 * Math.sin(t * 7.5 * TWO_PI) * uu;
        f = (349.23 - 92 * Math.pow(uu, 1.2)) * vib * pitch; // F4 sliding down
        segEnv = smoothEnv(uu, 0.08, 1.4);
      }
      ph1 = (ph1 + f / sr) % 1;
      const saw = ph1 * 2 - 1;
      const brass = fltL.process(saw, (540 + 420 * segEnv) * pitch, 2.6, sr, "bp") + Math.sin(ph1 * TWO_PI) * 0.45;
      setStereo(i, brass * segEnv, brass * segEnv);
    }
  } else if (id === "countdown-beep" || id === "countdown-go") {
    const isGo = id === "countdown-go";
    const f0 = (isGo ? 1760 : 880) * pitch;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      ph1 += (TWO_PI * f0) / sr;
      ph2 += (TWO_PI * f0 * (isGo ? 0.75 : 2.0)) / sr;
      const env = isGo ? smoothEnv(u, 0.03, 1.45) : clamp(t / 0.003, 0, 1) * Math.exp(-t * 16);
      const sig = (Math.sin(ph1) * 0.78 + Math.sin(ph2) * (isGo ? 0.32 : 0.18)) * env;
      setStereo(i, sig, sig);
    }
  } else if (id === "wood-knock") {
    // Dual Karplus-Strong resonant wooden cavities ("knock-knock!")
    const hits = [0.0, 0.135];
    const cav1 = new KarplusStrong(240 * pitch, sr, 0.972, 0.65);
    const cav2 = new KarplusStrong(580 * pitch, sr, 0.96, 0.58);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let exc = 0;
      let tap = 0;
      let f1 = 310 * pitch;
      let f2 = 740 * pitch;
      for (let k = 0; k < hits.length; k++) {
        const dt = t - hits[k]!;
        if (dt < 0) continue;
        if (k === 1) {
          f1 = 345 * pitch;
          f2 = 810 * pitch;
        }
        if (dt < 0.0045) {
          exc += (noiseL.pink() * 0.8 + Math.sin(TWO_PI * f1 * dt) * 0.6) * (1 - dt / 0.0045) * (k === 0 ? 0.92 : 1.0);
        }
        tap += fltL.process(noiseL.white(), 1550 * pitch, 1.8, sr, "bp") * Math.exp(-dt * 135) * 0.52 * (k === 0 ? 0.92 : 1.0);
      }
      const sig = cav1.tick(f1, exc) * 0.82 + cav2.tick(f2, exc * 0.55) * 0.42 + tap;
      setStereo(i, sig, sig * 0.97);
    }
  } else if (id === "heartbeat-thump") {
    // Realistic "lub-dub" double heartbeat
    const beats = [
      { t0: 0.02, fStart: 92, fEnd: 46, amp: 1.0, dec: 12 },
      { t0: 0.22, fStart: 108, fEnd: 54, amp: 0.8, dec: 15 },
    ];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let sig = 0;
      for (const b of beats) {
        const dt = t - b.t0;
        if (dt < 0) continue;
        const f = (b.fEnd + (b.fStart - b.fEnd) * Math.exp(-dt * 24)) * pitch;
        const thump = Math.sin(TWO_PI * f * dt) * clamp(dt / 0.012, 0, 1) * Math.exp(-dt * b.dec);
        const muffle = fltL.process(noiseL.pink(), 130 * pitch, 0.9, sr, "lp") * Math.exp(-dt * 18) * 0.35;
        sig += Math.tanh((thump * 1.25 + muffle) * b.amp);
      }
      setStereo(i, sig, sig);
    }
  } else if (id === "correct-dingdong") {
    // Quiz show "ding-dong!" (C6 -> E6 bright FM glockenspiel)
    const notes = [1046.5, 1318.51];
    const starts = [0.0, 0.14];
    const phases = [0, 0];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      for (let k = 0; k < 2; k++) {
        const dt = t - starts[k]!;
        if (dt < 0) continue;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * notes[k]! * pitch) / sr;
        const env = clamp(dt / 0.0025, 0, 1) * Math.exp(-dt * (k === 0 ? 7.2 : 5.0));
        const v =
          (fmMetallic(phases[k]!, phases[k]! * 2.756, 2.2, Math.exp(-dt * 24)) * 0.78 +
            Math.sin(phases[k]! * 2) * 0.22 * Math.exp(-dt * 12)) *
          env;
        l += v * (k === 0 ? 0.95 : 0.78);
        r += v * (k === 0 ? 0.78 : 0.95);
      }
      setStereo(i, l * 0.75, r * 0.75);
    }
  } else if (id === "rimshot-punch") {
    // Classic comedy "ba-dum-tss!"
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      // 1) "Ba" snare rim at 0.00s
      if (t < 0.14) {
        const snare = Math.sin(TWO_PI * 220 * pitch * t) * Math.exp(-t * 36) * 0.65;
        const crack = fltL.process(noiseL.white(), 2400 * pitch, 1.3, sr, "bp") * Math.exp(-t * 48) * 0.8;
        l += snare + crack;
        r += snare + crack;
      }
      // 2) "Dum" mid tom at 0.115s
      const tTom = t - 0.115;
      if (tTom >= 0 && tTom < 0.22) {
        const fTom = (190 * Math.exp(-tTom * 18) + 105) * pitch;
        ph1 += (TWO_PI * fTom) / sr;
        const tom = Math.sin(ph1) * Math.exp(-tTom * 16) * 0.95;
        l += tom;
        r += tom;
      }
      // 3) "Tss!" splash cymbal at 0.235s
      const tCym = t - 0.235;
      if (tCym >= 0) {
        const cEnv = clamp(tCym / 0.004, 0, 1) * Math.exp(-tCym * 7.2);
        const cL = flt2L.process(noiseL.white(), 5600 * pitch, 0.9, sr, "hp") * cEnv * 0.75;
        const cR = flt2R.process(noiseR.white(), 5900 * pitch, 0.9, sr, "hp") * cEnv * 0.75;
        l += cL;
        r += cR;
      }
      setStereo(i, l, r);
    }
  }
  // ---- FOLEY & TEXTURE ----
  else if (id === "water-drop") {
    // Minnaert resonant bubble upward chirp
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const f = (480 + 1320 * Math.pow(u, 0.75)) * pitch;
      ph1 += (TWO_PI * f) / sr;
      const env = clamp(t / 0.006, 0, 1) * Math.exp(-t * 22);
      const plop = Math.sin(ph1) * env;
      // Subtle micro surface splash right at impact
      const splash = fltL.process(noiseL.white(), 3200 * pitch, 2.0, sr, "bp") * Math.exp(-t * 95) * 0.22;
      setStereo(i, plop + splash, plop + splash * 0.92);
    }
  } else if (id === "fire-whoosh") {
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = smoothEnv(u, 0.28, 1.55);
      const roarL = fltL.process(noiseL.pink(), (170 + 780 * Math.sin(u * Math.PI)) * pitch, 1.1, sr, "bp");
      const roarR = fltR.process(noiseR.pink(), (190 + 820 * Math.sin(u * Math.PI)) * pitch, 1.1, sr, "bp");
      // Deterministic sparse flame crackles
      const wL = noiseL.white();
      const wR = noiseR.white();
      const crackL = Math.abs(wL) > 0.975 ? flt2L.process(wL, 3800 * pitch, 1.2, sr, "hp") * 1.4 : 0;
      const crackR = Math.abs(wR) > 0.975 ? flt2R.process(wR, 4100 * pitch, 1.2, sr, "hp") * 1.4 : 0;
      setStereo(i, (roarL * 1.1 + crackL) * env, (roarR * 1.1 + crackR) * env);
    }
  } else if (id === "thunder-rumble") {
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      // Multi-peaked rolling thunder envelope
      const roll =
        0.55 +
        0.28 * Math.sin(u * Math.PI * 5.2) +
        0.2 * Math.sin(u * Math.PI * 11.7 + 0.8);
      const env = smoothEnv(u, 0.08, 1.45) * Math.max(0.25, roll);
      const lowL = fltL.process(noiseL.pink(), (145 * Math.exp(-u * 1.1) + 58) * pitch, 0.9, sr, "lp");
      const lowR = fltR.process(noiseR.pink(), (155 * Math.exp(-u * 1.1) + 58) * pitch, 0.9, sr, "lp");
      const crack = Math.exp(-t * 9.5) * flt2L.process(noiseL.white(), 620 * pitch, 1.0, sr, "bp") * 0.45;
      setStereo(i, Math.tanh((lowL * 2.2 + crack) * env), Math.tanh((lowR * 2.2 + crack * 0.9) * env));
    }
  } else if (id === "sword-unsheathe") {
    // Sweeping cold metallic FM steel singing edge + sheath friction ("shing!")
    const modes = [1680, 2810, 4260, 6180];
    const phases = modes.map(() => 0);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = i / n;
      const env = smoothEnv(u, 0.24, 1.8);
      const scrapeL = fltL.process(noiseL.white(), (1800 + 3800 * u) * pitch, 3.2, sr, "bp");
      const scrapeR = fltR.process(noiseR.white(), (1920 + 3800 * u) * pitch, 3.2, sr, "bp");
      ph1 += (TWO_PI * (2450 + 1100 * u) * pitch) / sr;
      let ring = 0;
      for (let k = 0; k < modes.length; k++) {
        const f = modes[k]! * (0.94 + 0.1 * u) * pitch;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const modIdx = k === 0 ? 2.8 * Math.exp(-t * 7) : 0;
        const v = modIdx > 0.01 ? fmMetallic(phases[k]!, ph1, modIdx, 1) : Math.sin(phases[k]!);
        ring += v * (0.38 / (k + 1)) * Math.exp(-Math.max(0, t - 0.08) * (3.0 + k * 1.1));
      }
      setStereo(i, (scrapeL * 0.68 + ring * 0.9) * env, (scrapeR * 0.68 + ring * 0.9) * env);
    }
  } else if (id === "arrow-fly") {
    // High-speed Doppler feathered arrow pass (stereo L -> R)
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = smoothEnv(u, 0.32, 1.8);
      const doppler = (3100 * Math.exp(-u * 2.1) + 620) * pitch;
      const flutter = 0.8 + 0.2 * Math.sin(u * 62);
      const airL = fltL.process(noiseL.white() * 0.6 + noiseL.pink() * 0.4, doppler, 2.8, sr, "bp");
      const airR = fltR.process(noiseR.white() * 0.6 + noiseR.pink() * 0.4, doppler * 1.03, 2.8, sr, "bp");
      ph1 += (TWO_PI * doppler * 0.48) / sr;
      const whistle = Math.sin(ph1) * 0.22 * Math.sin(u * Math.PI);
      const pan = clamp((u - 0.08) / 0.84, 0, 1);
      const gL = Math.cos(pan * Math.PI * 0.5);
      const gR = Math.sin(pan * Math.PI * 0.5);
      setStereo(i, (airL + whistle) * env * flutter * (0.35 + 0.9 * gL), (airR + whistle) * env * flutter * (0.35 + 0.9 * gR));
    }
  } else if (id === "book-close") {
    const desk = new KarplusStrong(85 * pitch, sr, 0.96, 0.72);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // Quick page air-puff (0..0.045s) followed by heavy hardcover slap + wooden desk resonance at 0.032s
      const puff = t < 0.06 ? flt2L.process(noiseL.pink(), 1400 * pitch, 1.4, sr, "bp") * smoothEnv(t / 0.06, 0.4, 1.5) * 0.45 : 0;
      const ts = t - 0.032;
      let slam = 0;
      if (ts >= 0) {
        const f = (135 * Math.exp(-ts * 32) + 54) * pitch;
        ph1 += (TWO_PI * f) / sr;
        const thud = Math.sin(ph1) * Math.exp(-ts * 22) * 0.95;
        const slap = fltL.process(noiseL.white(), 980 * pitch, 0.9, sr, "lp") * Math.exp(-ts * 65) * 0.85;
        const deskRes = desk.tick(115 * pitch, ts < 0.006 ? slap * 0.7 : 0) * 0.45;
        slam = softWarm((thud + slap + deskRes) * clamp(ts / 0.002, 0, 1), 1.1);
      }
      setStereo(i, puff + slam, puff + slam * 0.96);
    }
  } else if (id === "keyboard-burst") {
    // 4-keystroke natural mechanical typing burst
    const keys = [
      { t0: 0.0, pitchMul: 1.0 },
      { t0: 0.102, pitchMul: 1.08 },
      { t0: 0.192, pitchMul: 0.95 },
      { t0: 0.304, pitchMul: 1.04 },
    ];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let sigL = 0;
      let sigR = 0;
      const wnL = fltL.process(noiseL.white(), 2900 * pitch, 1.7, sr, "bp");
      const wnR = fltR.process(noiseR.white(), 3100 * pitch, 1.7, sr, "bp");
      for (let k = 0; k < keys.length; k++) {
        const dt = t - keys[k]!.t0;
        if (dt < 0 || dt > 0.09) continue;
        const pm = keys[k]!.pitchMul * pitch;
        const click = Math.exp(-dt * 155);
        const bottom = Math.sin(TWO_PI * (340 * Math.exp(-dt * 45) + 190) * pm * dt) * Math.exp(-dt * 52) * 0.55;
        const clack = Math.sin(TWO_PI * 3350 * pm * dt) * click * 0.25;
        const pan = 0.4 + 0.2 * (k % 2);
        sigL += (wnL * click * 0.85 + bottom + clack) * (1.2 - pan);
        sigR += (wnR * click * 0.85 + bottom + clack) * (0.4 + pan);
      }
      setStereo(i, sigL, sigR);
    }
  } else if (id === "phone-vibrate") {
    // Realistic dual-pulse haptic motor buzz (0..0.165s and 0.235..0.405s)
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const p1 = t < 0.165 ? smoothEnv(t / 0.165, 0.1, 1.1) : 0;
      const t2 = t - 0.235;
      const p2 = t2 >= 0 && t2 < 0.17 ? smoothEnv(t2 / 0.17, 0.1, 1.1) : 0;
      const env = p1 + p2;
      const f = 152 * pitch;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2.0) / sr;
      ph3 += (TWO_PI * f * 3.0) / sr;
      const buzz = Math.sin(ph1) * 0.72 + Math.sin(ph2) * 0.34 + Math.sin(ph3) * 0.18;
      const rattle = fltL.process(noiseL.pink(), 520 * pitch, 1.5, sr, "bp") * 0.24;
      const out = Math.tanh((buzz + rattle) * 1.15) * env;
      setStereo(i, out, out * 0.96);
    }
  } else if (id === "data-blip") {
    const f = 987.77 * pitch;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      ph1 += (TWO_PI * (f + 220 * u * pitch)) / sr;
      const env = smoothEnv(u, 0.1, 2.2);
      const sig = Math.sin(ph1) * env;
      setStereo(i, sig, sig);
    }
  } else {
    // Safe fallback for any unknown custom id
    const f = 880 * pitch;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      ph1 += (TWO_PI * f) / sr;
      const env = smoothEnv(u, 0.1, 2.2);
      const sig = Math.sin(ph1) * env;
      setStereo(i, sig, sig);
    }
  }

  // Optional curated deterministic stereo room reverb for depth & natural acoustic tail
  const rev = REVERB_PROFILES[id];
  if (rev) {
    applyStereoRoomReverb(left, right, sr, rev);
  }

  // Mono-compatible M/S widening for curated realistic presets that render near-mono
  const widen = STEREO_WIDEN_PROFILES[id];
  if (widen !== undefined) {
    applyStereoDecorrelation(left, right, sr, widen);
  }

  // 20 Hz high-pass: removes DC offset and inaudible sub-sonic energy that wastes headroom
  applyHighPass(left, sr, 20);
  applyHighPass(right, sr, 20);

  // Click-free micro fade-in/out
  const fadeInN = Math.min(Math.round(sr * 0.002), Math.floor(n / 4));
  const fadeOutN = Math.min(Math.round(sr * 0.006), Math.floor(n / 3));
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fadeInN) g = i / Math.max(1, fadeInN);
    else if (i >= n - fadeOutN) g = (n - 1 - i) / Math.max(1, fadeOutN);
    left[i] = left[i]! * g;
    right[i] = right[i]! * g;
  }

  // Loudness normalization (K-weighted short-term loudness) with a -1 dBFS true-sample ceiling
  normalizeSfxLoudness(left, right, sr);

  return { left, right };
}

// ---------------------------------------------------------------------------
// Mastering: high-pass, stereo decorrelation, loudness normalization
// ---------------------------------------------------------------------------

/** Target short-term loudness (LUFS, 200 ms window max) every built-in preset is normalized to. */
export const SFX_TARGET_LOUDNESS_LUFS = -12;
/** Sample-peak ceiling (-1 dBFS) that loudness gain may never push a preset past. */
export const SFX_PEAK_CEILING = 0.891;
/** Window for short-term loudness; short clicks are zero-padded to it (perceptual temporal integration). */
const SFX_LOUDNESS_WINDOW_SEC = 0.2;

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function runBiquad(x: Float32Array, c: BiquadCoeffs, out: Float32Array = x): Float32Array {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]!;
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

function highPassCoeffs(sr: number, f0: number, q: number): BiquadCoeffs {
  const w = (TWO_PI * f0) / sr;
  const cosw = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cosw) / 2 / a0,
    b1: -(1 + cosw) / a0,
    b2: (1 + cosw) / 2 / a0,
    a1: (-2 * cosw) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** 2nd-order Butterworth high-pass, in place. */
function applyHighPass(buf: Float32Array, sr: number, f0: number): void {
  runBiquad(buf, highPassCoeffs(sr, f0, Math.SQRT1_2));
}

/** ITU-R BS.1770 K-weighting stage 1 (high-shelf) for an arbitrary sample rate. */
function kShelfCoeffs(sr: number): BiquadCoeffs {
  const f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / sr);
  const vh = Math.pow(10, gainDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

/**
 * Max short-term loudness (LUFS) over a sliding 200 ms window, K-weighted per BS.1770.
 * Clips shorter than the window are measured as if zero-padded to it.
 */
export function measureSfxLoudness(left: Float32Array, right: Float32Array, sr: number): number {
  const n = left.length;
  const shelf = kShelfCoeffs(sr);
  const hp = highPassCoeffs(sr, 38.13547087602444, 0.5003270373238773);
  const kl = runBiquad(runBiquad(left, shelf, new Float32Array(n)), hp);
  const kr = runBiquad(runBiquad(right, shelf, new Float32Array(n)), hp);
  const win = Math.max(1, Math.round(sr * SFX_LOUDNESS_WINDOW_SEC));
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + kl[i]! * kl[i]! + kr[i]! * kr[i]!;
  let maxEnergy = 0;
  if (n <= win) {
    maxEnergy = prefix[n]!;
  } else {
    const hop = Math.max(1, Math.round(sr * 0.005));
    for (let s = 0; s + win <= n; s += hop) {
      const e = prefix[s + win]! - prefix[s]!;
      if (e > maxEnergy) maxEnergy = e;
    }
    const tailE = prefix[n]! - prefix[n - win]!;
    if (tailE > maxEnergy) maxEnergy = tailE;
  }
  const ms = maxEnergy / win;
  return ms > 1e-12 ? -0.691 + 10 * Math.log10(ms) : -120;
}

function normalizeSfxLoudness(left: Float32Array, right: Float32Array, sr: number): void {
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const a = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
    if (a > peak) peak = a;
  }
  if (peak <= 1e-5) return;
  const loud = measureSfxLoudness(left, right, sr);
  const loudGain = Math.pow(10, (SFX_TARGET_LOUDNESS_LUFS - loud) / 20);
  const peakGain = SFX_PEAK_CEILING / peak;
  if (loudGain <= peakGain) {
    for (let i = 0; i < left.length; i++) {
      left[i] = left[i]! * loudGain;
      right[i] = right[i]! * loudGain;
    }
    return;
  }
  // Peak-limited transients (clicks, keystrokes, crackle): recover up to 4 dB of loudness with a
  // tanh soft clipper instead of leaving them far below target. Output never exceeds the ceiling.
  const drive = Math.min(loudGain, peakGain * SFX_MAX_TRANSIENT_DRIVE);
  const c = SFX_PEAK_CEILING;
  for (let i = 0; i < left.length; i++) {
    left[i] = c * Math.tanh((left[i]! * drive) / c);
    right[i] = c * Math.tanh((right[i]! * drive) / c);
  }
}

/** Max extra gain (≈ +4 dB) a peak-limited transient preset may get through soft clipping. */
const SFX_MAX_TRANSIENT_DRIVE = Math.pow(10, 4 / 20);

/**
 * Side-channel widening amount for realistic / foley presets whose recipes render near-mono.
 * UI clicks and beeps stay mono-centred on purpose.
 */
const STEREO_WIDEN_PROFILES: Readonly<Record<string, number>> = {
  "cash-register": 0.32,
  "coin-clink": 0.3,
  "stock-bell": 0.28,
  "camera-shutter": 0.24,
  "record-scratch": 0.26,
  "tape-stop": 0.28,
  "rewind-zip": 0.28,
  "typewriter-return": 0.26,
  "radio-tune": 0.3,
  "wood-knock": 0.2,
  "laser-sweep": 0.3,
  "power-down": 0.28,
  "phone-vibrate": 0.18,
};

/**
 * Mono-compatible stereo decorrelation: adds a decorrelated (allpass-diffused, low-cut) copy of the
 * mid signal to the side channel. L+R is unchanged, so mono fold-down is bit-for-bit the same.
 */
function applyStereoDecorrelation(left: Float32Array, right: Float32Array, sr: number, amount: number): void {
  const n = left.length;
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = (left[i]! + right[i]!) * 0.5;
  for (const [delayMs, g] of [
    [4.7, 0.62],
    [7.9, -0.58],
    [12.3, 0.55],
  ] as const) {
    const m = Math.max(1, Math.round((sr * delayMs) / 1000));
    const buf = new Float32Array(m);
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const delayed = buf[idx]!;
      const x = d[i]!;
      const y = -g * x + delayed;
      buf[idx] = x + g * y;
      d[i] = y;
      idx = (idx + 1) % m;
    }
  }
  // Keep the low end centred: only widen above ~250 Hz
  runBiquad(d, highPassCoeffs(sr, 250, Math.SQRT1_2));
  for (let i = 0; i < n; i++) {
    const s = d[i]! * amount;
    left[i] = left[i]! + s;
    right[i] = right[i]! - s;
  }
}

const pcmCache = new Map<string, SynthesizedSfxPcm>();

/**
 * Deterministically synthesize a built-in SFX preset into 48kHz stereo float32 PCM.
 */
export function synthesizeSfxPcm(
  sfxId: string,
  opts: SynthesizeSfxOptions = {},
): SynthesizedSfxPcm | null {
  const preset = getSfxById(sfxId);
  if (!preset) return null;
  const sr = opts.sampleRate ?? 48000;
  const variant = normalizeVariant(opts.variant);
  const pitch = clamp((opts.pitch ?? 1.0) * SFX_VARIANT_PITCH[variant]!, 0.5, 2.0);
  const dur = clamp(opts.durationSec ?? preset.durationSec, 0.04, 4.0);
  const key = `${preset.id}|${sr}|${pitch.toFixed(3)}|${dur.toFixed(3)}|v${variant}`;
  const cached = pcmCache.get(key);
  if (cached) return cached;

  const { left, right } = renderRecipe(preset.id, sr, dur, pitch, variant);
  const result: SynthesizedSfxPcm = { sampleRate: sr, durationSec: dur, left, right };
  if (pcmCache.size < 256) pcmCache.set(key, result);
  return result;
}

/**
 * Encode stereo float32 PCM into a standard 16-bit stereo RIFF WAV byte array.
 */
export function encodePcmToWavBytes(pcm: SynthesizedSfxPcm): Uint8Array {
  const numFrames = pcm.left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const dataBytes = numFrames * numChannels * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.round(clamp(pcm.left[i]!, -1, 1) * 32767);
    const r = Math.round(clamp(pcm.right[i]!, -1, 1) * 32767);
    view.setInt16(offset, l, true);
    view.setInt16(offset + 2, r, true);
    offset += 4;
  }
  return new Uint8Array(buf);
}

export function encodePcmToWavBase64(pcm: SynthesizedSfxPcm): string {
  const bytes = encodePcmToWavBytes(pcm);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

const waveformCache = new Map<string, number[]>();

/** Return cached normalized peak bars without running synthesis, or null on miss. */
export function getCachedSfxWaveformPeaks(sfxId: string, bars = 40): number[] | null {
  return waveformCache.get(`${sfxId}|${bars}`) ?? null;
}

/**
 * Compute normalized peak amplitude bars (0..1) for waveform preview cards in Assets Hub.
 * Synthesizes at 12kHz directly without polluting the 48kHz playback PCM cache.
 */
export function getSfxWaveformPeaks(sfxId: string, bars = 40): number[] {
  const key = `${sfxId}|${bars}`;
  const cached = waveformCache.get(key);
  if (cached) return cached;

  const preset = getSfxById(sfxId);
  if (!preset) return Array.from({ length: bars }, () => 0.1);

  const dur = clamp(preset.durationSec, 0.04, 4.0);
  const { left, right } = renderRecipe(preset.id, 12000, dur, 1.0);
  const n = left.length;
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    const i0 = Math.floor((b * n) / bars);
    const i1 = Math.max(i0 + 1, Math.floor(((b + 1) * n) / bars));
    let pk = 0;
    for (let i = i0; i < i1 && i < n; i++) {
      const a = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      if (a > pk) pk = a;
    }
    out.push(Number(clamp(pk / 0.85, 0.06, 1).toFixed(3)));
  }
  waveformCache.set(key, out);
  return out;
}

export type ExternalSfxUrlResolver = (sfxRef: string) => string;

/**
 * Downsample a decoded Web Audio `AudioBuffer` into normalized waveform peak bars (0..1).
 */
export function extractAudioBufferWaveformPeaks(buf: AudioBuffer, bars = 34): number[] {
  const n = buf.length;
  if (n === 0) return Array.from({ length: bars }, () => 0.1);
  const ch0 = buf.getChannelData(0);
  const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
  let globalPeak = 1e-4;
  const raw: number[] = new Array(bars);
  for (let b = 0; b < bars; b++) {
    const i0 = Math.floor((b * n) / bars);
    const i1 = Math.max(i0 + 1, Math.floor(((b + 1) * n) / bars));
    const stride = Math.max(1, Math.floor((i1 - i0) / 128));
    let pk = 0;
    for (let i = i0; i < i1 && i < n; i += stride) {
      const a = Math.max(Math.abs(ch0[i]!), Math.abs(ch1[i]!));
      if (a > pk) pk = a;
    }
    raw[b] = pk;
    if (pk > globalPeak) globalPeak = pk;
  }
  return raw.map((pk) => Number(clamp(pk / globalPeak, 0.06, 1).toFixed(3)));
}

/**
 * Zero-latency Web Audio player for auditioning built-in DSP SFX & imported local audio SFX
 * in Assets Hub and firing timeline SFX cues during live Studio playback.
 */
export class SfxLivePlayer {
  private ctx: AudioContext | null = null;
  private timelineVolume = 1;
  private timelineGain: GainNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private externalBufferCache = new Map<string, AudioBuffer>();
  private externalPending = new Map<string, Promise<AudioBuffer | null>>();
  private externalPeaksCache = new Map<string, number[]>();
  private externalUrlResolver: ExternalSfxUrlResolver = (ref) => ref;

  /** Register a resolver that turns `asset://local/...` or relative project paths into playable URLs. */
  setExternalUrlResolver(resolver: ExternalSfxUrlResolver): void {
    this.externalUrlResolver = resolver;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private getBuffer(
    ctx: AudioContext,
    sfxId: string,
    opts?: { pitch?: number; durationSec?: number; variant?: number },
  ): AudioBuffer | null {
    const preset = getSfxById(sfxId);
    if (!preset) return null;
    const pitch = clamp(opts?.pitch ?? 1.0, 0.5, 2.0);
    const dur = clamp(opts?.durationSec ?? preset.durationSec, 0.04, 4.0);
    const variant = normalizeVariant(opts?.variant);
    const key = `${preset.id}|${ctx.sampleRate}|${pitch.toFixed(3)}|${dur.toFixed(3)}|v${variant}`;
    const cached = this.bufferCache.get(key);
    if (cached) return cached;

    const pcm = synthesizeSfxPcm(preset.id, {
      sampleRate: ctx.sampleRate,
      pitch,
      durationSec: dur,
      variant,
    });
    if (!pcm) return null;
    const buf = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
    buf.copyToChannel(new Float32Array(pcm.left), 0);
    buf.copyToChannel(new Float32Array(pcm.right), 1);
    this.bufferCache.set(key, buf);
    return buf;
  }

  /** Fetch and decode an external/local SFX audio file into a cached Web Audio AudioBuffer. */
  async loadExternalBuffer(url: string): Promise<AudioBuffer | null> {
    if (!url) return null;
    const cached = this.externalBufferCache.get(url);
    if (cached) return cached;
    const inflight = this.externalPending.get(url);
    if (inflight) return inflight;

    const task = (async (): Promise<AudioBuffer | null> => {
      try {
        const ctx = this.ensureContext();
        if (!ctx) return null;
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const ab = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(ab.slice(0));
        if (this.externalBufferCache.size > 128) {
          const oldest = this.externalBufferCache.keys().next().value;
          if (oldest) this.externalBufferCache.delete(oldest);
        }
        this.externalBufferCache.set(url, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.externalPending.delete(url);
      }
    })();

    this.externalPending.set(url, task);
    return task;
  }

  /** Preload decoded buffers for all non-builtin (local/external) SFX cues in a project. */
  preloadExternalCues(cues: readonly ResolvedSfxCue[]): void {
    const seen = new Set<string>();
    for (const cue of cues) {
      if (cue.builtin) continue;
      const url = this.externalUrlResolver(cue.sfx);
      if (!url || seen.has(url) || this.externalBufferCache.has(url)) continue;
      seen.add(url);
      void this.loadExternalBuffer(url);
    }
  }

  /** Decode and cache normalized waveform peaks for an external/local audio URL. */
  async getExternalWaveformPeaks(url: string, bars = 34): Promise<number[]> {
    const key = `${url}|${bars}`;
    const cached = this.externalPeaksCache.get(key);
    if (cached) return cached;
    const buf = await this.loadExternalBuffer(url);
    if (!buf) return Array.from({ length: bars }, () => 0.14);
    const peaks = extractAudioBufferWaveformPeaks(buf, bars);
    this.externalPeaksCache.set(key, peaks);
    return peaks;
  }

  /** Drop cached external buffer/peaks (e.g. when a local SFX is overwritten or removed). */
  invalidateExternalUrl(url: string): void {
    this.externalBufferCache.delete(url);
    for (const key of Array.from(this.externalPeaksCache.keys())) {
      if (key.startsWith(`${url}|`)) this.externalPeaksCache.delete(key);
    }
  }

  /**
   * Synchronously create/resume Web Audio context inside a user gesture (Play click / Space key)
   * so subsequent `requestAnimationFrame` timeline SFX triggers are never blocked by autoplay policy.
   */
  unlock(): void {
    this.ensureContext();
  }

  /** A shared gain keeps active cues in sync with the preview mixer while auditions bypass it. */
  setTimelineVolume(linear: number): void {
    const volume = clamp(Number.isFinite(linear) ? linear : 1, 0, 1);
    if (volume === this.timelineVolume) return;
    this.timelineVolume = volume;
    if (this.timelineGain) {
      this.timelineGain.gain.setTargetAtTime(volume, this.timelineGain.context.currentTime, 0.005);
    }
  }

  private startDecodedBuffer(
    ctx: AudioContext,
    buf: AudioBuffer,
    volume: number,
    playbackRate = 1.0,
    timeline = false,
  ): void {
    let output: AudioNode = ctx.destination;
    if (timeline) {
      // An external cue may have finished decoding after the track was muted.
      if (this.timelineVolume === 0) return;
      if (!this.timelineGain) {
        this.timelineGain = ctx.createGain();
        this.timelineGain.gain.value = this.timelineVolume;
        this.timelineGain.connect(ctx.destination);
      }
      output = this.timelineGain;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clamp(playbackRate, 0.5, 2.0);
    const gain = ctx.createGain();
    gain.gain.value = clamp(volume, 0, 1.5);
    src.connect(gain);
    gain.connect(output);
    src.start();
  }

  /** Play an external or imported local SFX URL via Web Audio API (supports pitch/speed & volume). */
  playUrl(url: string, opts?: { volume?: number; pitch?: number; timeline?: boolean }): boolean {
    const ctx = this.ensureContext();
    if (!ctx || !url) return false;
    const volume = opts?.volume ?? 0.65;
    const pitch = opts?.pitch ?? 1.0;
    const cached = this.externalBufferCache.get(url);
    if (cached) {
      this.startDecodedBuffer(ctx, cached, volume, pitch, opts?.timeline);
      return true;
    }
    void this.loadExternalBuffer(url).then((buf) => {
      if (!buf) return;
      const liveCtx = this.ensureContext();
      if (liveCtx) {
        this.startDecodedBuffer(liveCtx, buf, volume, pitch, opts?.timeline);
      }
    });
    return true;
  }

  /** Play a single SFX immediately (used for Assets Hub audition & timeline cue trigger). */
  play(
    sfxId: string,
    opts?: { volume?: number; pitch?: number; durationSec?: number; variant?: number; timeline?: boolean },
  ): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    const preset = getSfxById(sfxId);
    if (!preset) {
      const url = this.externalUrlResolver(sfxId);
      if (url) return this.playUrl(url, opts);
      return false;
    }
    const buf = this.getBuffer(ctx, preset.id, opts);
    if (!buf) return false;
    this.startDecodedBuffer(ctx, buf, opts?.volume ?? preset.defaultVolume, 1.0, opts?.timeline);
    return true;
  }

  /**
   * Fire any built-in or local/external SFX cues whose `timeSec` falls in `(prevSec, nextSec]` during playback.
   */
  triggerWindow(
    prevSec: number,
    nextSec: number,
    cues: readonly ResolvedSfxCue[],
    masterVolume = 1,
  ): void {
    const mv = Math.max(0, Math.min(1, Number.isFinite(masterVolume) ? masterVolume : 1));
    if (this.timelineVolume === 0 || mv <= 0.001 || nextSec <= prevSec || cues.length === 0) return;
    // Ignore huge jumps (e.g. scrubbing or wraparound)
    if (nextSec - prevSec > 0.35) return;
    for (const cue of cues) {
      const hit =
        prevSec === 0
          ? cue.timeSec >= 0 && cue.timeSec <= nextSec
          : cue.timeSec > prevSec && cue.timeSec <= nextSec;
      if (!hit) continue;
      this.play(cue.sfx, {
        volume: cue.volume * mv,
        pitch: cue.pitch,
        durationSec: cue.durationSec,
        variant: cue.variant,
        timeline: true,
      });
    }
  }
}

export const sharedSfxPlayer = new SfxLivePlayer();
