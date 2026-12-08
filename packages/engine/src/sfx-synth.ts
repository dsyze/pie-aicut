import { getSfxById, type ResolvedSfxCue } from "@mappie/schema";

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

const TWO_PI = Math.PI * 2;

function renderRecipe(
  id: string,
  sr: number,
  dur: number,
  pitch: number,
): { left: Float32Array; right: Float32Array } {
  const n = Math.max(64, Math.round(sr * dur));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const noiseL = new PinkNoise(hashSeed(`${id}:L`));
  const noiseR = new PinkNoise(hashSeed(`${id}:R`));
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
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const sweep = id === "pop-deep" ? Math.exp(-u * 6) : Math.pow(u, 0.55);
      const f = id === "pop-deep" ? fEnd * sweep + fStart * (1 - sweep) : fStart + (fEnd - fStart) * sweep;
      ph1 += (TWO_PI * f) / sr;
      ph2 += (TWO_PI * f * 2.0) / sr;
      const env = smoothEnv(u, 0.08, 2.4);
      const sig = (Math.sin(ph1) + Math.sin(ph2) * 0.16 * (1 - u)) * env;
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
    const f0 = 1046.5 * pitch; // C6
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TWO_PI * f0) / sr;
      ph2 += (TWO_PI * f0 * 2.0) / sr;
      ph3 += (TWO_PI * f0 * 2.756) / sr;
      const atk = clamp(t / 0.004, 0, 1);
      const sig =
        atk *
        (Math.sin(ph1) * Math.exp(-t * 5.2) * 0.7 +
          Math.sin(ph2) * Math.exp(-t * 8.5) * 0.28 +
          Math.sin(ph3) * Math.exp(-t * 14) * 0.16);
      setStereo(i, sig, sig);
    }
  } else if (id === "chime-warm") {
    const notes = [523.25, 659.25, 783.99, 1174.66]; // C5, E5, G5, D6 (Cadd9)
    const phases = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let l = 0;
      let r = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * 0.032;
        if (dt < 0) continue;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * notes[k]! * pitch) / sr;
        const env = clamp(dt / 0.006, 0, 1) * Math.exp(-dt * (3.2 + k * 0.45));
        const val = (Math.sin(phases[k]!) * 0.8 + Math.sin(phases[k]! * 2) * 0.15 * Math.exp(-dt * 9)) * env;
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
      const sig = Math.tanh((Math.sin(ph1) * 1.1 + Math.sin(ph2) * 0.28 * Math.exp(-t * 10)) * bodyEnv + skin * 1.2);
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
      let l = 0;
      let r = 0;
      for (let k = 0; k < ratios.length; k++) {
        const f = base * ratios[k]!;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * f) / sr;
        const w = (1 / (1 + k * 0.55)) * Math.exp(-t * (1.2 + k * 0.65));
        const mod = 1 + 0.14 * Math.sin(t * (2.5 + k * 1.3));
        const v = Math.sin(phases[k]!) * w * mod;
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
    const base = 293.66 * pitch; // D4 bronze bell
    const partials = [
      [1.0, 1.0, 2.2],
      [2.0, 0.55, 3.4],
      [2.4, 0.32, 4.8],
      [3.0, 0.22, 6.2],
    ];
    const phases = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const atk = clamp(t / 0.005, 0, 1);
      let s = 0;
      for (let k = 0; k < partials.length; k++) {
        const [ratio, amp, dec] = partials[k]!;
        phases[k] = (phases[k] ?? 0) + (TWO_PI * base * ratio!) / sr;
        s += Math.sin(phases[k]!) * amp! * Math.exp(-t * dec!);
      }
      setStereo(i, s * atk * 0.65, s * atk * 0.65);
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
      const e1 = clamp(t / 0.002, 0, 1) * Math.exp(-t * 14);
      const t2 = t - 0.055;
      const e2 = t2 >= 0 ? clamp(t2 / 0.002, 0, 1) * Math.exp(-t2 * 11) : 0;
      const sig =
        (Math.sin(ph1) * 0.6 + Math.sin(ph3) * 0.25) * e1 +
        (Math.sin(ph2) * 0.65 + Math.sin(ph3) * 0.2) * e2;
      setStereo(i, sig, sig);
    }
  } else {
    // data-blip & safe fallback
    const f = 987.77 * pitch;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      ph1 += (TWO_PI * (f + 220 * u * pitch)) / sr;
      const env = smoothEnv(u, 0.1, 2.2);
      const sig = Math.sin(ph1) * env;
      setStereo(i, sig, sig);
    }
  }

  // Click-free micro fade-in/out + consistent peak normalization (target 0.85)
  const fadeInN = Math.min(Math.round(sr * 0.002), Math.floor(n / 4));
  const fadeOutN = Math.min(Math.round(sr * 0.006), Math.floor(n / 3));
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < fadeInN) g = i / Math.max(1, fadeInN);
    else if (i >= n - fadeOutN) g = (n - 1 - i) / Math.max(1, fadeOutN);
    left[i] = left[i]! * g;
    right[i] = right[i]! * g;
    const a = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
    if (a > peak) peak = a;
  }
  if (peak > 1e-5) {
    const norm = 0.85 / peak;
    for (let i = 0; i < n; i++) {
      left[i] = clamp(left[i]! * norm, -0.98, 0.98);
      right[i] = clamp(right[i]! * norm, -0.98, 0.98);
    }
  }

  return { left, right };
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
  const pitch = clamp(opts.pitch ?? 1.0, 0.5, 2.0);
  const dur = clamp(opts.durationSec ?? preset.durationSec, 0.04, 4.0);
  const key = `${preset.id}|${sr}|${pitch.toFixed(3)}|${dur.toFixed(3)}`;
  const cached = pcmCache.get(key);
  if (cached) return cached;

  const { left, right } = renderRecipe(preset.id, sr, dur, pitch);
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

/**
 * Compute normalized peak amplitude bars (0..1) for waveform preview cards in Assets Hub.
 */
export function getSfxWaveformPeaks(sfxId: string, bars = 40): number[] {
  const key = `${sfxId}|${bars}`;
  const cached = waveformCache.get(key);
  if (cached) return cached;

  const pcm = synthesizeSfxPcm(sfxId, { sampleRate: 16000 });
  if (!pcm) return Array.from({ length: bars }, () => 0.1);

  const n = pcm.left.length;
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    const i0 = Math.floor((b * n) / bars);
    const i1 = Math.max(i0 + 1, Math.floor(((b + 1) * n) / bars));
    let pk = 0;
    for (let i = i0; i < i1 && i < n; i++) {
      const a = Math.max(Math.abs(pcm.left[i]!), Math.abs(pcm.right[i]!));
      if (a > pk) pk = a;
    }
    out.push(Number(clamp(pk / 0.85, 0.06, 1).toFixed(3)));
  }
  waveformCache.set(key, out);
  return out;
}

/**
 * Zero-latency Web Audio player for auditioning built-in SFX in Assets Hub
 * and firing timeline SFX cues during live Studio playback.
 */
export class SfxLivePlayer {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();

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
    opts?: { pitch?: number; durationSec?: number },
  ): AudioBuffer | null {
    const preset = getSfxById(sfxId);
    if (!preset) return null;
    const pitch = clamp(opts?.pitch ?? 1.0, 0.5, 2.0);
    const dur = clamp(opts?.durationSec ?? preset.durationSec, 0.04, 4.0);
    const key = `${preset.id}|${ctx.sampleRate}|${pitch.toFixed(3)}|${dur.toFixed(3)}`;
    const cached = this.bufferCache.get(key);
    if (cached) return cached;

    const pcm = synthesizeSfxPcm(preset.id, {
      sampleRate: ctx.sampleRate,
      pitch,
      durationSec: dur,
    });
    if (!pcm) return null;
    const buf = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
    buf.copyToChannel(new Float32Array(pcm.left), 0);
    buf.copyToChannel(new Float32Array(pcm.right), 1);
    this.bufferCache.set(key, buf);
    return buf;
  }

  /**
   * Synchronously create/resume Web Audio context inside a user gesture (Play click / Space key)
   * so subsequent `requestAnimationFrame` timeline SFX triggers are never blocked by autoplay policy.
   */
  unlock(): void {
    this.ensureContext();
  }

  /** Play a single SFX immediately (used for Assets Hub audition & timeline cue trigger). */
  play(
    sfxId: string,
    opts?: { volume?: number; pitch?: number; durationSec?: number },
  ): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    const preset = getSfxById(sfxId);
    if (!preset) return false;
    const buf = this.getBuffer(ctx, preset.id, opts);
    if (!buf) return false;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = clamp(opts?.volume ?? preset.defaultVolume, 0, 1.5);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    return true;
  }

  /**
   * Fire any built-in SFX cues whose `timeSec` falls in `(prevSec, nextSec]` during playback.
   */
  triggerWindow(prevSec: number, nextSec: number, cues: readonly ResolvedSfxCue[]): void {
    if (nextSec <= prevSec || cues.length === 0) return;
    // Ignore huge jumps (e.g. scrubbing or wraparound)
    if (nextSec - prevSec > 0.35) return;
    for (const cue of cues) {
      if (!cue.builtin) continue;
      const hit =
        prevSec === 0
          ? cue.timeSec >= 0 && cue.timeSec <= nextSec
          : cue.timeSec > prevSec && cue.timeSec <= nextSec;
      if (hit) {
        this.play(cue.sfx, {
          volume: cue.volume,
          pitch: cue.pitch,
          durationSec: cue.durationSec,
        });
      }
    }
  }
}

export const sharedSfxPlayer = new SfxLivePlayer();
