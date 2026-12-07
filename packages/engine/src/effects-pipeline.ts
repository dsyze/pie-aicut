import { parseAssetUri, type EffectItem, type SceneTransition } from "@mappie/schema";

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

function hash01(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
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
 */
export function renderSceneTransitionOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: SceneTransition,
  phase: "out" | "in",
  progress: number,
  timeSec: number,
): void {
  const p = Math.max(0, Math.min(1, progress));
  const id = resolveAssetId(transition.asset);
  const scale = Math.min(width / 1920, height / 1080);

  // Smooth cubic ease
  const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  const veilAlpha = phase === "out" ? eased : 1 - eased;

  ctx.save();

  if (id === "transition-fade-white") {
    ctx.fillStyle = `rgba(255, 255, 255, ${veilAlpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  } else if (id === "transition-wipe-left") {
    const accent = strParam(transition.params, "accentColor", "#a8c7fa");
    const edgeX = phase === "out" ? width * (1 - eased) : width * (1 - eased);
    ctx.fillStyle = "#131314";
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
    ctx.fillStyle = "rgba(19, 19, 20, 0.92)";
    if (phase === "out") {
      ctx.fillRect(width - coverW, 0, coverW, height);
    } else {
      ctx.fillRect(0, 0, coverW, height);
    }
  } else if (id === "transition-glitch-cut") {
    const intensity = Math.max(0.1, Math.min(1, numParam(transition.params, "intensity", 0.7)));
    const peak = Math.sin(p * Math.PI) * intensity;
    ctx.fillStyle = `rgba(19, 19, 20, ${(veilAlpha * 0.85).toFixed(3)})`;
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
    ctx.fillStyle = `rgba(19, 19, 20, ${(veilAlpha * 0.88).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      width * (0.1 + eased * 0.25),
      width * 0.5,
      height * 0.5,
      width * 0.7,
    );
    grad.addColorStop(0, "rgba(168, 199, 250, 0)");
    grad.addColorStop(1, `rgba(168, 199, 250, ${ringAlpha.toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else {
    // Default: transition-crossfade / transition-fade-black
    const baseOpacity = id === "transition-fade-black" ? veilAlpha : veilAlpha * 0.72;
    ctx.fillStyle = `rgba(19, 19, 20, ${baseOpacity.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }

  ctx.restore();
}
