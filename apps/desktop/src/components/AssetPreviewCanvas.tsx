import { useEffect, useRef } from "react";
import {
  renderBackgroundEffects,
  renderMotionGraphicsLayer,
  renderPostEffects,
  renderSceneTransitionOverlay,
  type ActiveMotionCard,
} from "@mappie/engine";
import type { AssetRecord, MotionCardItem } from "@mappie/schema";

interface AssetPreviewCanvasProps {
  asset: AssetRecord;
  params?: Record<string, unknown>;
  playing?: boolean;
  /** Manual progress override in [0, 1] (used when scrubbing inside the preview modal). */
  progressOverride?: number | null;
  /** Optional Before/After split position in [0, 1] for effect assets. */
  splitCompare?: number | null;
  width?: number;
  height?: number;
  className?: string;
}

function getDefaultParams(asset: AssetRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (asset.paramsSchema) {
    for (const [k, def] of Object.entries(asset.paramsSchema)) {
      out[k] = def.default;
    }
  }
  return out;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** Stylized cinematic sample scene used as clean input for transition & post-effect previews. */
function drawSampleScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: "A" | "B",
  timeSec: number,
) {
  const s = w / 640;
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (variant === "A") {
    grad.addColorStop(0, "#101b2d");
    grad.addColorStop(0.55, "#192d47");
    grad.addColorStop(1, "#0f1722");
  } else {
    grad.addColorStop(0, "#1e1633");
    grad.addColorStop(0.55, "#2b2149");
    grad.addColorStop(1, "#121622");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft cinematic glow orb
  const orbX = variant === "A" ? w * (0.28 + Math.sin(timeSec * 0.9) * 0.03) : w * 0.72;
  const orbY = h * 0.36;
  const orb = ctx.createRadialGradient(orbX, orbY, 4 * s, orbX, orbY, w * 0.42);
  if (variant === "A") {
    orb.addColorStop(0, "rgba(168, 199, 250, 0.34)");
    orb.addColorStop(0.5, "rgba(63, 154, 140, 0.14)");
    orb.addColorStop(1, "rgba(0, 0, 0, 0)");
  } else {
    orb.addColorStop(0, "rgba(215, 174, 251, 0.36)");
    orb.addColorStop(0.5, "rgba(232, 200, 122, 0.14)");
    orb.addColorStop(1, "rgba(0, 0, 0, 0)");
  }
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, w, h);

  // Stylized terrain/horizon silhouette for clear contrast under color/grain/vignette filters
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let i = 0; i <= 16; i++) {
    const px = (i / 16) * w;
    const wave =
      variant === "A"
        ? Math.sin(i * 0.65) * 28 * s + Math.cos(i * 1.2) * 14 * s
        : Math.cos(i * 0.58) * 30 * s + Math.sin(i * 1.1) * 12 * s;
    ctx.lineTo(px, h * 0.68 - wave);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = variant === "A" ? "rgba(9, 14, 22, 0.75)" : "rgba(16, 12, 26, 0.76)";
  ctx.fill();

  // Sample editorial card badge (positioned below top-left badge zone)
  const cardW = 240 * s;
  const cardH = 84 * s;
  const cx = variant === "A" ? 36 * s : w - cardW - 36 * s;
  const cy = 64 * s;
  drawRoundedRect(ctx, cx, cy, cardW, cardH, 12 * s);
  ctx.fillStyle = "rgba(17, 22, 32, 0.76)";
  ctx.fill();
  ctx.strokeStyle = variant === "A" ? "rgba(168, 199, 250, 0.45)" : "rgba(215, 174, 251, 0.45)";
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  ctx.fillStyle = variant === "A" ? "#a8c7fa" : "#d7aefb";
  ctx.fillRect(cx + 16 * s, cy + 18 * s, 32 * s, 3.5 * s);
  ctx.font = `700 ${Math.round(18 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#f1f5f9";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(variant === "A" ? "SCENE 01" : "SCENE 02", cx + 16 * s, cy + 30 * s);
  ctx.font = `500 ${Math.round(12 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#9aa0a6";
  ctx.fillText(variant === "A" ? "开场画面 · 原始镜头" : "切入画面 · 下一场次", cx + 16 * s, cy + 56 * s);

  // Subtle bottom caption mock
  ctx.font = `600 ${Math.round(14 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "rgba(248, 250, 252, 0.9)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(
    variant === "A" ? "Pie AICut 实时引擎预览画面" : "下一场次无缝衔接示例",
    w * 0.5,
    h - 18 * s,
  );
}

function buildSampleMotionCard(assetId: string): MotionCardItem {
  const base = {
    id: `preview-${assetId}`,
    accentColor: "#a8c7fa",
    backdropDim: 0,
    from: { pct: 0 },
    to: { pct: 1 },
  };
  if (assetId === "motion-title-hero") {
    return {
      ...base,
      template: "title-hero",
      title: "为什么需要多模态剪辑引擎？",
      subtitle: "确定性 WebGPU 渲染 · 零抖动预览",
      items: [],
      anchor: "center",
      accentColor: "#e8c87a",
    };
  }
  if (assetId === "motion-formula-callout") {
    return {
      ...base,
      template: "formula-callout",
      title: "核心缩放点积注意力公式",
      subtitle: "Vaswani et al.",
      body: "Attention(Q,K,V) = softmax(QKᵀ / √d_k) V",
      items: [
        { label: "Q · Kᵀ", detail: "相似度打分" },
        { label: "÷ √d_k", detail: "稳定方差" },
        { label: "× V", detail: "上下文聚合" },
      ],
      anchor: "center",
      accentColor: "#e8c87a",
    };
  }
  if (assetId === "motion-metric-bars") {
    return {
      ...base,
      template: "metric-bars",
      title: "GPU 并行吞吐对比（kTok/s）",
      items: [
        { label: "RNN 串行", value: 18 },
        { label: "CNN 局部", value: 52 },
        { label: "Attention 全局", value: 96, highlight: true },
      ],
      anchor: "center",
      accentColor: "#3f9a8c",
    };
  }
  if (assetId === "motion-code-card") {
    return {
      ...base,
      template: "code-card",
      title: "kernel.ts",
      body: [
        "const scores = matmul(Q, transpose(K));",
        "const scaled = mulScalar(scores, 1 / Math.sqrt(dk));",
        "return matmul(softmax(scaled), V);",
      ].join("\n"),
      items: [],
      anchor: "center",
      accentColor: "#86d0c2",
    };
  }
  return {
    ...base,
    template: "flow-steps",
    title: "实时计算流水线",
    subtitle: "分步高亮动效",
    items: [
      { label: "1. 输入", detail: "词元向量" },
      { label: "2. 投影", detail: "Q / K / V" },
      { label: "3. 权重", detail: "Softmax" },
      { label: "4. 输出", detail: "全局语义" },
    ],
    anchor: "center",
    accentColor: "#86d0c2",
  };
}

function drawGeoPackPreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  ctx.fillStyle = "#0d1622";
  ctx.fillRect(0, 0, w, h);

  // Graticule grid
  ctx.strokeStyle = "rgba(168, 199, 250, 0.08)";
  ctx.lineWidth = 1 * s;
  for (let x = 0; x < w; x += 48 * s) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 48 * s) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Stylized topographic contour rings
  const cx = w * 0.52;
  const cy = h * 0.5;
  const pulse = 1 + Math.sin(p * Math.PI * 2) * 0.025;
  const rings = [
    { rx: 195, ry: 118, fill: "rgba(44, 96, 86, 0.24)", stroke: "rgba(129, 201, 149, 0.4)" },
    { rx: 145, ry: 88, fill: "rgba(63, 128, 108, 0.28)", stroke: "rgba(129, 201, 149, 0.52)" },
    { rx: 95, ry: 58, fill: "rgba(155, 134, 86, 0.28)", stroke: "rgba(232, 200, 122, 0.58)" },
    { rx: 48, ry: 30, fill: "rgba(218, 178, 104, 0.34)", stroke: "rgba(253, 214, 99, 0.72)" },
  ];
  for (const r of rings) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, r.rx * s * pulse, r.ry * s * pulse, -0.18, 0, Math.PI * 2);
    ctx.fillStyle = r.fill;
    ctx.fill();
    ctx.strokeStyle = r.stroke;
    ctx.lineWidth = 1.4 * s;
    ctx.stroke();
  }

  // Animated route vector arc
  ctx.beginPath();
  ctx.moveTo(w * 0.26, h * 0.62);
  ctx.quadraticCurveTo(w * 0.48, h * 0.34, w * 0.7, h * 0.44);
  ctx.strokeStyle = "#e8c87a";
  ctx.lineWidth = 2.4 * s;
  ctx.setLineDash([7 * s, 5 * s]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Coordinate tag
  ctx.font = `600 ${Math.round(12 * s)}px monospace`;
  ctx.fillStyle = "#81c995";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(
    asset.id.includes("east-asia") ? "LAEA · 105°E 35°N · 4K DEM" : "GEOPACK · NATURAL EARTH",
    18 * s,
    16 * s,
  );
}

function drawThemePreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord) {
  const s = w / 640;
  const isParchment = asset.id.includes("parchment");
  const bg = isParchment ? "#221c15" : "#131314";
  const surface = isParchment ? "#32291f" : "#1e1f20";
  const text = isParchment ? "#f4ead5" : "#e3e3e3";
  const swatches = isParchment
    ? ["#e8c87a", "#c98a5b", "#6f8a6e", "#a94a42", "#f4ead5"]
    : ["#4285f4", "#9b72cb", "#d96570", "#81c995", "#a8c7fa"];

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  drawRoundedRect(ctx, 28 * s, 26 * s, w - 56 * s, h - 52 * s, 18 * s);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.strokeStyle = isParchment ? "rgba(232,200,122,0.22)" : "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  ctx.font = `700 ${Math.round(24 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = text;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(asset.name, 52 * s, 52 * s);

  ctx.font = `500 ${Math.round(13 * s)}px monospace`;
  ctx.fillStyle = isParchment ? "#cbbca2" : "#9aa0a6";
  ctx.fillText(isParchment ? "SERIF · WARM ANTIQUE PALETTE" : "SANS · GEMINI DARK SURFACE", 52 * s, 88 * s);

  const swW = (w - 104 * s - 4 * 12 * s) / 5;
  swatches.forEach((col, i) => {
    const sx = 52 * s + i * (swW + 12 * s);
    drawRoundedRect(ctx, sx, 134 * s, swW, 130 * s, 12 * s);
    ctx.fillStyle = col;
    ctx.fill();
  });
}

function drawTemplatePreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  if (asset.id.includes("map") || asset.id.includes("xinhai")) {
    drawGeoPackPreview(ctx, w, h, asset, p);
    return;
  }
  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, w, h);

  if (asset.id.includes("ai-science")) {
    renderBackgroundEffects(
      ctx,
      w,
      h,
      [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.22, spacing: 36 } }],
      p * 3,
    );
    const active: ActiveMotionCard[] = [
      { card: buildSampleMotionCard("motion-flow-steps"), progress: Math.max(0.4, p), opacity: 1 },
    ];
    renderMotionGraphicsLayer(ctx, w, h, active);
    return;
  }

  // Blank Studio Canvas preview
  ctx.strokeStyle = "rgba(168, 199, 250, 0.14)";
  ctx.lineWidth = 1.5 * s;
  ctx.setLineDash([6 * s, 6 * s]);
  drawRoundedRect(ctx, 40 * s, 32 * s, w - 80 * s, h - 64 * s, 16 * s);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `600 ${Math.round(18 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#c4c7c5";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("16:9 纯暗色画布 · 0 地图瓦片", w * 0.5, h * 0.46);
  ctx.font = `500 ${Math.round(12 * s)}px monospace`;
  ctx.fillStyle = "#8e918f";
  ctx.fillText("map.enabled = false · READY FOR AI AGENT", w * 0.5, h * 0.57);
}

function drawMediaPlaceholderPreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, w, h);

  // Subtle waveform bars
  const bars = 28;
  const gap = 8 * s;
  const barW = (w - 96 * s - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const amp = 0.22 + 0.72 * Math.abs(Math.sin(i * 0.42 + p * Math.PI * 2));
    const bh = amp * 130 * s;
    const bx = 48 * s + i * (barW + gap);
    const by = h * 0.52 - bh * 0.5;
    drawRoundedRect(ctx, bx, by, barW, bh, 4 * s);
    ctx.fillStyle = i % 3 === 0 ? "#a8c7fa" : "rgba(168, 199, 250, 0.38)";
    ctx.fill();
  }
  ctx.font = `600 ${Math.round(13 * s)}px monospace`;
  ctx.fillStyle = "#9aa0a6";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(asset.name, w * 0.5, h - 18 * s);
}

function renderAssetFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  asset: AssetRecord,
  mergedParams: Record<string, unknown>,
  progress: number,
  timeSec: number,
  splitCompare: number | null,
) {
  ctx.clearRect(0, 0, w, h);

  if (asset.kind === "transition") {
    const p = Math.max(0, Math.min(1, progress));
    const isCrossfade = asset.id === "transition-crossfade";
    if (isCrossfade) {
      // Blend Scene A and Scene B directly so Crossfade is unmistakably distinct from Dip-to-Black
      drawSampleScene(ctx, w, h, "A", timeSec);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p));
      drawSampleScene(ctx, w, h, "B", timeSec);
      ctx.restore();
      return;
    }
    if (p < 0.5) {
      drawSampleScene(ctx, w, h, "A", timeSec);
      renderSceneTransitionOverlay(
        ctx,
        w,
        h,
        { asset: asset.uri, durationSec: 0.6, params: mergedParams },
        "out",
        p * 2,
        timeSec,
      );
    } else {
      drawSampleScene(ctx, w, h, "B", timeSec);
      renderSceneTransitionOverlay(
        ctx,
        w,
        h,
        { asset: asset.uri, durationSec: 0.6, params: mergedParams },
        "in",
        (p - 0.5) * 2,
        timeSec,
      );
    }
    return;
  }

  if (asset.kind === "effect") {
    const isBgEffect = asset.id === "effect-tech-grid";
    const drawBase = () => {
      if (isBgEffect) {
        ctx.fillStyle = "#131314";
        ctx.fillRect(0, 0, w, h);
      } else {
        drawSampleScene(ctx, w, h, "A", timeSec);
      }
    };
    const drawEffected = () => {
      if (isBgEffect) {
        ctx.fillStyle = "#131314";
        ctx.fillRect(0, 0, w, h);
        renderBackgroundEffects(
          ctx,
          w,
          h,
          [{ asset: asset.uri, enabled: true, params: mergedParams }],
          timeSec,
        );
        // Subtle focal frame so grid contrast is clear
        const s = w / 640;
        drawRoundedRect(ctx, w * 0.24, h * 0.34, w * 0.52, h * 0.32, 12 * s);
        ctx.fillStyle = "rgba(17, 22, 32, 0.72)";
        ctx.fill();
        ctx.strokeStyle = "rgba(168, 199, 250, 0.35)";
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();
        ctx.font = `600 ${Math.round(15 * s)}px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = "#e3e3e3";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("极客科技网格背景层", w * 0.5, h * 0.5);
      } else {
        drawSampleScene(ctx, w, h, "A", timeSec);
        renderPostEffects(
          ctx,
          w,
          h,
          [{ asset: asset.uri, enabled: true, params: mergedParams }],
          timeSec,
        );
      }
    };

    if (splitCompare !== null && splitCompare >= 0 && splitCompare <= 1) {
      const splitX = Math.round(w * splitCompare);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, h);
      ctx.clip();
      drawBase();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, w - splitX, h);
      ctx.clip();
      drawEffected();
      ctx.restore();

      // Split line + labels
      const s = w / 640;
      ctx.strokeStyle = "#a8c7fa";
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, h);
      ctx.stroke();

      ctx.font = `600 ${Math.round(11 * s)}px "Noto Sans SC", sans-serif`;
      ctx.fillStyle = "rgba(19, 19, 20, 0.78)";
      drawRoundedRect(ctx, 12 * s, 12 * s, 54 * s, 22 * s, 11 * s);
      ctx.fill();
      drawRoundedRect(ctx, w - 68 * s, 12 * s, 56 * s, 22 * s, 11 * s);
      ctx.fill();
      ctx.fillStyle = "#c4c7c5";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("原画面", 39 * s, 23 * s);
      ctx.fillStyle = "#a8c7fa";
      ctx.fillText("特效后", w - 40 * s, 23 * s);
    } else {
      drawEffected();
    }
    return;
  }

  if (asset.kind === "motion") {
    ctx.fillStyle = "#131314";
    ctx.fillRect(0, 0, w, h);
    renderBackgroundEffects(
      ctx,
      w,
      h,
      [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.14, spacing: 40 } }],
      timeSec,
    );
    const card = buildSampleMotionCard(asset.id);
    if (typeof mergedParams.accentColor === "string" && mergedParams.accentColor) {
      card.accentColor = mergedParams.accentColor;
    }
    renderMotionGraphicsLayer(ctx, w, h, [{ card, progress: Math.max(0.05, progress), opacity: 1 }]);
    return;
  }

  if (asset.kind === "geopack") {
    drawGeoPackPreview(ctx, w, h, asset, progress);
    return;
  }

  if (asset.kind === "theme") {
    drawThemePreview(ctx, w, h, asset);
    return;
  }

  if (asset.kind === "template") {
    drawTemplatePreview(ctx, w, h, asset, progress);
    return;
  }

  drawMediaPlaceholderPreview(ctx, w, h, asset, progress);
}

export function AssetPreviewCanvas({
  asset,
  params,
  playing = false,
  progressOverride = null,
  splitCompare = null,
  width = 384,
  height = 216,
  className = "",
}: AssetPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const isVideoUrl = Boolean(asset.previewUrl && /\.(mp4|webm)(\?|$)/i.test(asset.previewUrl));
  const isImageUrl = Boolean(asset.previewUrl && !isVideoUrl);

  useEffect(() => {
    if (isImageUrl || isVideoUrl) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const mergedParams = { ...getDefaultParams(asset), ...(params ?? {}) };
    const defaultRestProgress =
      asset.kind === "transition"
        ? asset.id === "transition-crossfade"
          ? 0.5
          : 0.28
        : asset.kind === "motion"
          ? 0.72
          : 0.35;

    if (progressOverride !== null && progressOverride !== undefined) {
      renderAssetFrame(ctx, width, height, asset, mergedParams, progressOverride, progressOverride * 2.4, splitCompare);
      return;
    }

    if (!playing) {
      renderAssetFrame(ctx, width, height, asset, mergedParams, defaultRestProgress, 1.2, splitCompare);
      return;
    }

    let rafId = 0;
    const t0 = performance.now();
    const cycleMs = asset.kind === "transition" ? 1800 : 2800;

    const tick = (now: number) => {
      const elapsedSec = (now - t0) / 1000;
      const p = ((now - t0) % cycleMs) / cycleMs;
      renderAssetFrame(ctx, width, height, asset, mergedParams, p, elapsedSec, splitCompare);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [asset, params, playing, progressOverride, splitCompare, width, height, isImageUrl, isVideoUrl]);

  if (isVideoUrl && asset.previewUrl) {
    return (
      <video
        src={asset.previewUrl}
        muted
        loop
        playsInline
        autoPlay={playing}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  if (isImageUrl && asset.previewUrl) {
    return (
      <img
        src={asset.previewUrl}
        alt={asset.name}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={`block h-full w-full ${className}`}
    />
  );
}
