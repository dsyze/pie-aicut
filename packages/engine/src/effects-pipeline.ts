import {
  DEFAULT_THEME_TOKENS,
  parseAssetUri,
  type EffectItem,
  type SceneTransition,
  type ThemeTokens,
} from "@mappie/schema";

function numParam(params: Record<string, unknown> | undefined, key: string, fallback: number): number {
  const v = params?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function strParam(params: Record<string, unknown> | undefined, key: string, fallback: string): string {
  const v = params?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : fallback;
}

function resolveAssetId(uri: string): string {
  const parsed = parseAssetUri(uri);
  return (parsed?.id ?? uri).toLowerCase();
}

export function filterEffectsAtProjectTime(effects: readonly EffectItem[], timeSec: number): EffectItem[] {
  return effects.filter(({ from, to }) =>
    (!from || !("abs" in from) || timeSec >= from.abs) &&
    (!to || !("abs" in to) || timeSec < to.abs),
  );
}

function hash01(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function hexToRgbTriplet(hex: string, fallback: string): string {
  const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return fallback;
  const n = parseInt(m[1]!, 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

function colorToRgbTriplet(color: string, fallback: string): string {
  const rgb = color.trim().match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgb) return `${rgb[1]}, ${rgb[2]}, ${rgb[3]}`;
  return hexToRgbTriplet(color, fallback);
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
let paperCache: { key: string; canvas: AnyCanvas } | null = null;

function createScratchCanvas(w: number, h: number): AnyCanvas | null {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

/** Deterministic, static paper stock (cached per size/tone so it costs one drawImage per frame). */
function getPaperTexture(width: number, height: number, tone: string, grain: number): AnyCanvas | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const key = `${w}x${h}|${tone}|${grain.toFixed(2)}`;
  if (paperCache?.key === key) return paperCache.canvas;
  const canvas = createScratchCanvas(w, h);
  if (!canvas) return null;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | null;
  if (!ctx) return null;
  const scale = Math.min(w / 1920, h / 1080);
  ctx.fillStyle = tone;
  ctx.fillRect(0, 0, w, h);

  // Fine tooth specks
  const specks = Math.round(2600 * grain * (w * h) / (1920 * 1080));
  for (let i = 0; i < specks; i++) {
    const sx = hash01(i * 3.17 + 1) * w;
    const sy = hash01(i * 7.31 + 2) * h;
    const dark = hash01(i * 1.93 + 3) > 0.42;
    const a = (0.025 + hash01(i * 5.11 + 4) * 0.06) * grain;
    ctx.fillStyle = dark ? `rgba(70, 52, 30, ${a.toFixed(3)})` : `rgba(255, 255, 255, ${(a * 1.4).toFixed(3)})`;
    const sz = Math.max(1, (1 + hash01(i * 2.7 + 5) * 1.6) * scale);
    ctx.fillRect(sx, sy, sz, sz);
  }
  // Long soft fibers
  const fibers = Math.round(160 * grain);
  ctx.lineCap = "round";
  for (let i = 0; i < fibers; i++) {
    const fx = hash01(i * 9.7 + 11) * w;
    const fy = hash01(i * 4.3 + 13) * h;
    const ang = hash01(i * 6.1 + 17) * Math.PI;
    const len = (14 + hash01(i * 8.9 + 19) * 46) * scale;
    ctx.strokeStyle = `rgba(110, 86, 52, ${((0.03 + hash01(i * 2.2 + 23) * 0.05) * grain).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, 0.9 * scale);
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.quadraticCurveTo(
      fx + Math.cos(ang) * len * 0.5 + (hash01(i + 29) - 0.5) * 10 * scale,
      fy + Math.sin(ang) * len * 0.5,
      fx + Math.cos(ang) * len,
      fy + Math.sin(ang) * len,
    );
    ctx.stroke();
  }
  // Warm edge falloff
  const vg = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.35, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.62);
  vg.addColorStop(0, "rgba(120, 92, 54, 0)");
  vg.addColorStop(1, `rgba(120, 92, 54, ${(0.16 * grain).toFixed(3)})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);

  paperCache = { key, canvas };
  return canvas;
}

/**
 * Background atmospheric effects drawn BEFORE foreground motion cards & overlays (e.g., tech-grid).
 */
export function renderBackgroundEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effects: readonly EffectItem[],
  timeSec: number,
): void {
  const scale = Math.min(width / 1920, height / 1080);

  for (const fx of effects) {
    if (fx.enabled === false) continue;
    const id = resolveAssetId(fx.asset);

    if (id === "effect-paper-texture") {
      const tone = strParam(fx.params, "tone", "#f3efe6");
      const grain = Math.max(0, Math.min(1, numParam(fx.params, "grain", 0.5)));
      const opacity = Math.max(0, Math.min(1, numParam(fx.params, "opacity", 1)));
      if (opacity <= 0.01) continue;
      const tex = getPaperTexture(width, height, tone, grain);
      ctx.save();
      ctx.globalAlpha *= opacity;
      if (tex) {
        ctx.drawImage(tex as CanvasImageSource, 0, 0, width, height);
      } else {
        ctx.fillStyle = tone;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
      continue;
    }

    if (id === "effect-aurora-gradient") {
      const intensity = Math.max(0, Math.min(1, numParam(fx.params, "intensity", 0.55)));
      if (intensity <= 0.01) continue;
      const speed = Math.max(0, Math.min(1, numParam(fx.params, "speed", 0.12)));
      const colA = hexToRgbTriplet(strParam(fx.params, "colorA", "#4285f4"), "66, 133, 244");
      const colB = hexToRgbTriplet(strParam(fx.params, "colorB", "#9b72cb"), "155, 114, 203");
      const colC = hexToRgbTriplet(strParam(fx.params, "colorC", "#d96570"), "217, 101, 112");
      const t = timeSec * speed * Math.PI * 2;
      const blobs: Array<[number, number, number, string, number]> = [
        [0.28 + Math.sin(t * 0.7) * 0.08, 0.32 + Math.cos(t * 0.5) * 0.08, 0.62, colA, 0.34],
        [0.74 + Math.cos(t * 0.6 + 1.3) * 0.08, 0.38 + Math.sin(t * 0.8 + 0.4) * 0.1, 0.55, colB, 0.3],
        [0.52 + Math.sin(t * 0.45 + 2.1) * 0.12, 0.86 + Math.cos(t * 0.55 + 2.7) * 0.06, 0.6, colC, 0.22],
      ];
      ctx.save();
      for (const [bx, by, br, col, a] of blobs) {
        const r = Math.max(width, height) * br;
        const g = ctx.createRadialGradient(width * bx, height * by, 0, width * bx, height * by, r);
        g.addColorStop(0, `rgba(${col}, ${(a * intensity).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${col}, ${(a * intensity * 0.35).toFixed(3)})`);
        g.addColorStop(1, `rgba(${col}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
      continue;
    }

    if (id !== "effect-tech-grid") continue;

    const opacity = Math.max(0.02, Math.min(0.8, numParam(fx.params, "opacity", 0.16)));
    const spacing = Math.max(20, Math.round(numParam(fx.params, "spacing", 56) * scale));
    const color = strParam(fx.params, "color", "#a8c7fa");

    ctx.save();
    // Subtle Gemini ambient radial glow in background
    const glow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.36,
      width * 0.04,
      width * 0.5,
      height * 0.45,
      width * 0.65,
    );
    glow.addColorStop(0, "rgba(66, 133, 244, 0.10)");
    glow.addColorStop(0.45, "rgba(155, 114, 203, 0.05)");
    glow.addColorStop(1, "rgba(19, 19, 20, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Subtle crisp grid lines
    ctx.strokeStyle = color;
    ctx.globalAlpha = opacity * 0.45;
    ctx.lineWidth = Math.max(1, scale);
    ctx.beginPath();
    for (let x = spacing * 0.5; x < width; x += spacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = spacing * 0.5; y < height; y += spacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Subtle intersection dots pulsing deterministically with time
    ctx.fillStyle = color;
    ctx.globalAlpha = opacity * (0.75 + 0.25 * Math.sin(timeSec * 1.4));
    const r = Math.max(1.2, 1.8 * scale);
    for (let x = spacing * 0.5; x < width; x += spacing * 2) {
      for (let y = spacing * 0.5; y < height; y += spacing * 2) {
        ctx.fillRect(x - r * 0.5, y - r * 0.5, r, r);
      }
    }
    ctx.restore();
  }
}

function resolveLetterboxBarPx(width: number, height: number, fx: EffectItem): number {
  if (fx.enabled === false) return 0;
  if (resolveAssetId(fx.asset) !== "effect-letterbox") return 0;
  const ratioStr = strParam(fx.params, "ratio", "2.35:1");
  const m = ratioStr.match(/^([\d.]+)\s*:\s*([\d.]+)$/);
  const ratio = m ? Number(m[1]) / Math.max(0.01, Number(m[2])) : 2.35;
  const visibleH = width / Math.max(1, ratio);
  if (visibleH >= height) return 0;
  const amount = Math.max(0, Math.min(1, numParam(fx.params, "amount", 1)));
  return ((height - visibleH) / 2) * amount;
}

/**
 * Maximum top/bottom letterbox bar height in pixels for the active landscape effects
 * (0 in portrait or when no letterbox effect is active).
 */
export function computeLetterboxBarHeight(
  width: number,
  height: number,
  effects: readonly EffectItem[],
): number {
  if (height > width) return 0;
  let maxBarH = 0;
  for (const fx of effects) {
    const barH = resolveLetterboxBarPx(width, height, fx);
    if (barH > maxBarH) maxBarH = barH;
  }
  return maxBarH;
}

/**
 * Letterbox bars are composited BEFORE captions so subtitles stay readable on top of the bars
 * (cinema convention). Called from the overlay pass; `renderPostEffects` skips it.
 */
export function renderLetterboxEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effects: readonly EffectItem[],
  timeSec: number,
): void {
  void timeSec;
  if (height > width) return;
  for (const fx of effects) {
    const barH = resolveLetterboxBarPx(width, height, fx);
    if (barH <= 0) continue;
    ctx.save();
    ctx.fillStyle = strParam(fx.params, "color", "#000000");
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);
    ctx.restore();
  }
}

/**
 * Foreground post-processing effects applied over the rendered frame (deterministic for preview & export).
 */
export function renderPostEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effects: readonly EffectItem[],
  timeSec: number,
): void {
  const scale = Math.min(width / 1920, height / 1080);

  for (const fx of effects) {
    if (fx.enabled === false) continue;
    const id = resolveAssetId(fx.asset);

    if (id === "effect-vignette") {
      const strength = Math.max(0, Math.min(1, numParam(fx.params, "strength", 0.38)));
      if (strength <= 0.01) continue;
      ctx.save();
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.hypot(width, height) * 0.56,
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, `rgba(0,0,0,${(strength * 0.85).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (id === "effect-warm-vintage") {
      const amount = Math.max(0, Math.min(1, numParam(fx.params, "amount", 0.3)));
      if (amount <= 0.01) continue;
      ctx.save();
      ctx.fillStyle = `rgba(186, 134, 68, ${(amount * 0.24).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
      const vGrad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.3,
        width * 0.5,
        height * 0.5,
        Math.hypot(width, height) * 0.58,
      );
      vGrad.addColorStop(0, "rgba(0,0,0,0)");
      vGrad.addColorStop(1, `rgba(42, 26, 12, ${(amount * 0.45).toFixed(3)})`);
      ctx.fillStyle = vGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    } else if (id === "effect-film-grain") {
      const intensity = Math.max(0, Math.min(1, numParam(fx.params, "intensity", 0.22)));
      if (intensity <= 0.01) continue;
      const frameIdx = Math.floor(timeSec * 30);
      const count = Math.round(180 * intensity);
      ctx.save();
      for (let i = 0; i < count; i++) {
        const s = frameIdx * 997 + i * 31;
        const gx = hash01(s) * width;
        const gy = hash01(s + 13) * height;
        const bright = hash01(s + 29) > 0.5;
        const alpha = (0.04 + hash01(s + 47) * 0.12) * intensity;
        ctx.fillStyle = bright
          ? `rgba(255,255,255,${alpha.toFixed(3)})`
          : `rgba(0,0,0,${alpha.toFixed(3)})`;
        const sz = Math.max(1.5, 2.5 * scale);
        ctx.fillRect(gx, gy, sz, sz);
      }
      ctx.restore();
    } else if (id === "effect-rgb-glitch") {
      const amount = Math.max(0, Math.min(1, numParam(fx.params, "amount", 0.45)));
      if (amount <= 0.01) continue;
      const frameIdx = Math.floor(timeSec * 24);
      ctx.save();
      // Subtle CRT scanlines
      ctx.fillStyle = `rgba(0, 0, 0, ${(amount * 0.16).toFixed(3)})`;
      const step = Math.max(3, Math.round(4 * scale));
      for (let y = 0; y < height; y += step * 2) {
        ctx.fillRect(0, y, width, Math.max(1, step * 0.5));
      }
      // Deterministic horizontal RGB chromatic bars
      const barCount = Math.max(2, Math.round(amount * 6));
      for (let i = 0; i < barCount; i++) {
        const seed = frameIdx * 173 + i * 53;
        const y = hash01(seed) * height;
        const h = (4 + hash01(seed + 7) * 16) * scale;
        ctx.fillStyle =
          i % 2 === 0
            ? `rgba(66, 133, 244, ${(amount * 0.16).toFixed(3)})`
            : `rgba(217, 101, 112, ${(amount * 0.14).toFixed(3)})`;
        ctx.fillRect(0, y, width, h);
      }
      ctx.restore();
    }
  }
}

/**
 * Deterministic scene boundary transition overlay (fade-out at scene end / fade-in at next scene start).
 * `phase`: "out" (progress 0 -> 1 leaving scene) or "in" (progress 0 -> 1 entering scene).
 * The veil color follows the active theme canvas so light themes get light transitions.
 */
export function renderSceneTransitionOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: SceneTransition,
  phase: "out" | "in",
  progress: number,
  timeSec: number,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  const p = Math.max(0, Math.min(1, progress));
  const id = resolveAssetId(transition.asset);
  const scale = Math.min(width / 1920, height / 1080);
  const veil = colorToRgbTriplet(theme.canvas, "19, 19, 20");
  const glow = theme.canvasGlow ?? "168, 199, 250";

  // Smooth cubic ease
  const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  const veilAlpha = phase === "out" ? eased : 1 - eased;

  ctx.save();

  if (id === "transition-fade-white") {
    ctx.fillStyle = `rgba(255, 255, 255, ${veilAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  } else if (id === "transition-wipe-left") {
    const accent = strParam(transition.params, "accentColor", "#a8c7fa");
    const edgeX = width * (1 - eased);
    ctx.fillStyle = `rgb(${veil})`;
    if (phase === "out") {
      ctx.fillRect(edgeX, 0, width - edgeX, height);
    } else {
      ctx.fillRect(0, 0, edgeX, height);
    }
    // Glowing scan beam along wipe edge
    const beamW = Math.max(3, 6 * scale);
    ctx.fillStyle = accent;
    ctx.globalAlpha = Math.sin(p * Math.PI) * 0.9;
    ctx.fillRect(edgeX - beamW * 0.5, 0, beamW, height);
  } else if (id === "transition-slide-left") {
    const coverW = phase === "out" ? width * eased : width * (1 - eased);
    ctx.fillStyle = `rgba(${veil}, 0.92)`;
    if (phase === "out") {
      ctx.fillRect(width - coverW, 0, coverW, height);
    } else {
      ctx.fillRect(0, 0, coverW, height);
    }
  } else if (id === "transition-slide-up") {
    // Panel rises from the bottom, then continues upward to reveal the next scene (9:16 friendly).
    const coverH = phase === "out" ? height * eased : height * (1 - eased);
    const edgeY = phase === "out" ? height - coverH : coverH;
    ctx.fillStyle = `rgb(${veil})`;
    if (phase === "out") ctx.fillRect(0, edgeY, width, coverH);
    else ctx.fillRect(0, 0, width, coverH);
    if (coverH > 1 && coverH < height - 1) {
      const shadeH = 60 * scale;
      const dir = phase === "out" ? -1 : 1;
      const g = ctx.createLinearGradient(0, edgeY, 0, edgeY + shadeH * dir);
      g.addColorStop(0, `rgba(0, 0, 0, ${theme.mode === "light" ? 0.08 : 0.28})`);
      g.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, Math.min(edgeY, edgeY + shadeH * dir), width, shadeH);
      const accent = strParam(transition.params, "accentColor", theme.accent);
      ctx.fillStyle = accent;
      ctx.globalAlpha = Math.sin(p * Math.PI) * 0.85;
      ctx.fillRect(0, edgeY - 2 * scale, width, 4 * scale);
    }
  } else if (id === "transition-whip-pan") {
    // Fast camera whip: directional streaks peaking at the cut point.
    const dir = strParam(transition.params, "direction", "left") === "right" ? 1 : -1;
    const intensity = phase === "out" ? eased : 1 - eased;
    const streakRgb = theme.mode === "light" ? "20, 20, 20" : "255, 255, 255";
    ctx.fillStyle = `rgba(${veil}, ${Math.min(1, intensity ** 1.6 * 1.05).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    const travel = (phase === "out" ? p : 1 + p) * width * 1.8 * dir;
    const bands = 34;
    for (let i = 0; i < bands; i++) {
      const by = hash01(i * 13.7 + 3) * height;
      const bh = (2 + hash01(i * 7.9 + 5) * 22) * scale;
      const bw = width * (0.35 + hash01(i * 3.3 + 7) * 0.6);
      const speed = 0.6 + hash01(i * 5.1 + 9) * 0.9;
      let bx = (hash01(i * 2.9 + 11) * width + travel * speed) % (width + bw);
      if (bx < 0) bx += width + bw;
      bx -= bw;
      const a = (0.06 + hash01(i * 4.4 + 13) * 0.22) * Math.sin(Math.min(1, intensity) * Math.PI * 0.5);
      const g = ctx.createLinearGradient(bx, 0, bx + bw, 0);
      g.addColorStop(0, `rgba(${streakRgb}, 0)`);
      g.addColorStop(0.5, `rgba(${streakRgb}, ${a.toFixed(3)})`);
      g.addColorStop(1, `rgba(${streakRgb}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(bx, by, bw, bh);
    }
  } else if (id === "transition-ink-wash") {
    // Organic ink blooms spreading from seeded points until the frame is fully inked.
    const ink = hexToRgbTriplet(strParam(transition.params, "inkColor", "#0d0b09"), "13, 11, 9");
    const coverage = phase === "out" ? eased : 1 - eased;
    if (coverage >= 0.985) {
      ctx.fillStyle = `rgb(${ink})`;
      ctx.fillRect(0, 0, width, height);
    } else if (coverage > 0.002) {
      const maxR = Math.hypot(width, height) * 0.62;
      const seeds = 7;
      for (let i = 0; i < seeds; i++) {
        const cx = width * (0.12 + hash01(i * 17.3 + 1) * 0.76);
        const cy = height * (0.14 + hash01(i * 23.9 + 2) * 0.72);
        const delay = hash01(i * 5.7 + 3) * 0.35;
        const local = Math.max(0, Math.min(1, (coverage - delay) / (1 - delay)));
        if (local <= 0) continue;
        const r = maxR * (0.55 + hash01(i * 3.1 + 4) * 0.55) * (local ** 0.85);
        // Feathered bleed: several translucent rings outside a dense core read as wet ink.
        for (const [rMul, alpha] of [
          [1.3, 0.07],
          [1.18, 0.12],
          [1.09, 0.22],
          [1.03, 0.42],
          [1.0, 0.95],
        ] as const) {
          ctx.beginPath();
          const verts = 120;
          for (let v = 0; v <= verts; v++) {
            const ang = (v / verts) * Math.PI * 2;
            const wobble =
              1 +
              0.08 * Math.sin(ang * 3 + i * 1.7) +
              0.05 * Math.sin(ang * 7 + i * 2.3 + coverage * 2) +
              0.03 * Math.sin(ang * 17 + i * 0.9 + rMul * 5) +
              0.018 * Math.sin(ang * 41 + i * 3.7 + rMul * 11);
            const rr = r * rMul * wobble;
            const px = cx + Math.cos(ang) * rr;
            const py = cy + Math.sin(ang) * rr;
            if (v === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = `rgba(${ink}, ${alpha})`;
          ctx.fill();
        }
        // Satellite droplets thrown off the bloom edge
        for (let d = 0; d < 9; d++) {
          const ang = hash01(i * 31 + d * 7.7) * Math.PI * 2;
          const dist = r * (1.2 + hash01(i * 13 + d * 3.3) * 0.45);
          const dr = Math.max(1, r * (0.015 + hash01(i * 5 + d) * 0.035));
          ctx.beginPath();
          ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, dr, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${ink}, ${(0.35 + hash01(i + d * 9) * 0.4).toFixed(3)})`;
          ctx.fill();
        }
      }
    }
  } else if (id === "transition-glitch-cut") {
    const intensity = Math.max(0.1, Math.min(1, numParam(transition.params, "intensity", 0.7)));
    const peak = Math.sin(p * Math.PI) * intensity;
    ctx.fillStyle = `rgba(${veil}, ${(veilAlpha * 0.85).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    const slices = 10;
    const frameSeed = Math.floor(timeSec * 60);
    for (let i = 0; i < slices; i++) {
      const sy = (i / slices) * height;
      const sh = height / slices;
      const jitter = (hash01(frameSeed * 37 + i * 19) - 0.5) * 48 * peak * scale;
      ctx.fillStyle =
        i % 2 === 0
          ? `rgba(66, 133, 244, ${(peak * 0.35).toFixed(3)})`
          : `rgba(217, 101, 112, ${(peak * 0.32).toFixed(3)})`;
      ctx.fillRect(jitter, sy, width, sh * 0.45);
    }
  } else if (id === "transition-zoom-fade") {
    const ringAlpha = Math.sin(p * Math.PI) * 0.25;
    ctx.fillStyle = `rgba(${veil}, ${(veilAlpha * 0.88).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * (0.1 + eased * 0.25),
      width * 0.5,
      height * 0.5,
      width * 0.7,
    );
    grad.addColorStop(0, `rgba(${glow}, 0)`);
    grad.addColorStop(1, `rgba(${glow}, ${ringAlpha.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else if (id === "transition-fade-black") {
    ctx.fillStyle = `rgba(${theme.mode === "light" ? "10, 10, 10" : veil}, ${veilAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Default: transition-crossfade
    ctx.fillStyle = `rgba(${veil}, ${(veilAlpha * 0.72).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.restore();
}
