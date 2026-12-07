import type { MotionCardItem } from "@mappie/schema";

export interface ActiveMotionCard {
  card: MotionCardItem;
  progress: number;
  opacity: number;
}

export interface RenderedCardBounds {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
const MONO_FONT = `"JetBrains Mono", "Cascadia Code", "Consolas", monospace`;

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - (1 - c) ** 3;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function resolveCardBox(
  anchor: MotionCardItem["anchor"],
  cardW: number,
  cardH: number,
  width: number,
  height: number,
  scale: number,
): [number, number] {
  const padX = Math.round(52 * scale);
  const padTop = Math.round(54 * scale);
  const padBottom = Math.round(height > width ? height * 0.22 : 126 * scale);

  if (anchor === "top-left") return [padX, padTop];
  if (anchor === "top-right") return [width - padX - cardW, padTop];
  if (anchor === "bottom-right") return [width - padX - cardW, height - padBottom - cardH];
  if (anchor === "lower-third") return [(width - cardW) / 2, height - padBottom - cardH];
  return [(width - cardW) / 2, Math.max(padTop, (height - padBottom - cardH) * 0.48)];
}

export function renderMotionGraphicsLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cards: readonly ActiveMotionCard[],
): RenderedCardBounds[] {
  if (cards.length === 0) return [];
  const scale = Math.min(width / 1920, height / 1080);
  const renderedBounds: RenderedCardBounds[] = [];

  // Draw at most one shared backdrop dim scrim if any card specifies backdropDim > 0
  let maxDim = 0;
  for (const item of cards) {
    maxDim = Math.max(maxDim, (item.card.backdropDim ?? 0) * item.opacity);
  }
  if (maxDim > 0.01) {
    ctx.save();
    ctx.fillStyle = `rgba(7, 11, 18, ${maxDim.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  for (const active of cards) {
    const { card, progress, opacity } = active;
    if (opacity <= 0.01) continue;
    const accent = card.accentColor || "#e8c87a";
    const enter = easeOutCubic(Math.min(1, progress * 3.5));
    const liftY = (1 - enter) * 18 * scale;

    ctx.save();
    ctx.globalAlpha = opacity;

    if (card.template === "title-hero") {
      const cardW = Math.round(Math.min(width * 0.62, 820 * scale));
      const cardH = Math.round(176 * scale);
      const [cx, cy0] = resolveCardBox(card.anchor, cardW, cardH, width, height, scale);
      const cy = cy0 + liftY;
      renderedBounds.push({
        id: card.id,
        template: card.template,
        title: card.title,
        anchor: card.anchor,
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        opacity,
      });

      drawRoundedRect(ctx, cx, cy, cardW, cardH, 14 * scale);
      ctx.fillStyle = "rgba(11, 16, 25, 0.92)";
      ctx.fill();
      ctx.strokeStyle = `${accent}99`;
      ctx.lineWidth = 2 * scale;
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.fillRect(cx + 28 * scale, cy + 28 * scale, 56 * scale, 4 * scale);

      ctx.font = `800 ${Math.round(34 * scale)}px ${SANS_FONT}`;
      ctx.fillStyle = "#f8f4ec";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(card.title, cx + 28 * scale, cy + 44 * scale, cardW - 56 * scale);

      if (card.subtitle) {
        ctx.font = `500 ${Math.round(19 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(card.subtitle, cx + 28 * scale, cy + 104 * scale, cardW - 56 * scale);
      }
    } else if (card.template === "formula-callout") {
      const cardW = Math.round(Math.min(width * 0.66, 940 * scale));
      const cardH = Math.round((card.items.length > 0 ? 310 : 230) * scale);
      const [cx, cy0] = resolveCardBox(card.anchor, cardW, cardH, width, height, scale);
      const cy = cy0 + liftY;
      renderedBounds.push({
        id: card.id,
        template: card.template,
        title: card.title,
        anchor: card.anchor,
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        opacity,
      });

      ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
      ctx.shadowBlur = 24 * scale;
      drawRoundedRect(ctx, cx, cy, cardW, cardH, 14 * scale);
      ctx.fillStyle = "rgba(11, 16, 25, 0.94)";
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1.5 * scale;
      ctx.stroke();

      // Top accent stripe
      ctx.fillStyle = accent;
      ctx.fillRect(cx + 24 * scale, cy + 22 * scale, 4 * scale, 22 * scale);

      ctx.font = `700 ${Math.round(20 * scale)}px ${SANS_FONT}`;
      ctx.fillStyle = accent;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(card.title, cx + 38 * scale, cy + 33 * scale);

      if (card.subtitle) {
        ctx.font = `500 ${Math.round(14 * scale)}px ${MONO_FONT}`;
        ctx.fillStyle = "#94a3b8";
        ctx.textAlign = "right";
        ctx.fillText(card.subtitle, cx + cardW - 26 * scale, cy + 33 * scale);
      }

      // Main Formula Pill
      const eqY = cy + 68 * scale;
      const eqH = Math.round(92 * scale);
      drawRoundedRect(ctx, cx + 24 * scale, eqY, cardW - 48 * scale, eqH, 10 * scale);
      ctx.fillStyle = "rgba(20, 29, 44, 0.95)";
      ctx.fill();
      ctx.strokeStyle = `${accent}66`;
      ctx.lineWidth = 1.2 * scale;
      ctx.stroke();

      ctx.font = `700 ${Math.round(27 * scale)}px ${MONO_FONT}`;
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(card.body ?? "", cx + cardW / 2, eqY + eqH / 2, cardW - 76 * scale);

      // Breakdown chips
      if (card.items.length > 0) {
        const gap = 14 * scale;
        const itemW = (cardW - 48 * scale - gap * (card.items.length - 1)) / card.items.length;
        const itemY = eqY + eqH + 18 * scale;
        const itemH = Math.round(96 * scale);
        card.items.forEach((it, idx) => {
          const reveal = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.14) * 3)));
          ctx.save();
          ctx.globalAlpha = opacity * reveal;
          const ix = cx + 24 * scale + idx * (itemW + gap);
          drawRoundedRect(ctx, ix, itemY, itemW, itemH, 8 * scale);
          ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
          ctx.fill();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
          ctx.stroke();

          ctx.font = `700 ${Math.round(18 * scale)}px ${MONO_FONT}`;
          ctx.fillStyle = accent;
          ctx.textAlign = "center";
          ctx.fillText(it.label, ix + itemW / 2, itemY + 34 * scale, itemW - 16 * scale);

          if (it.detail) {
            ctx.font = `500 ${Math.round(15 * scale)}px ${SANS_FONT}`;
            ctx.fillStyle = "#cbd5e1";
            ctx.fillText(it.detail, ix + itemW / 2, itemY + 68 * scale, itemW - 16 * scale);
          }
          ctx.restore();
        });
      }
    } else if (card.template === "flow-steps") {
      const steps = card.items;
      const cardW = Math.round(Math.min(width * 0.84, 1340 * scale));
      const cardH = Math.round(310 * scale);
      const [cx, cy0] = resolveCardBox(card.anchor, cardW, cardH, width, height, scale);
      const cy = cy0 + liftY;
      renderedBounds.push({
        id: card.id,
        template: card.template,
        title: card.title,
        anchor: card.anchor,
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        opacity,
      });

      drawRoundedRect(ctx, cx, cy, cardW, cardH, 16 * scale);
      ctx.fillStyle = "rgba(11, 16, 25, 0.92)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1.5 * scale;
      ctx.stroke();

      ctx.font = `800 ${Math.round(24 * scale)}px ${SANS_FONT}`;
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(card.title, cx + 32 * scale, cy + 26 * scale);

      if (card.subtitle) {
        ctx.font = `500 ${Math.round(15 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#86d0c2";
        ctx.fillText(card.subtitle, cx + 32 * scale, cy + 62 * scale);
      }

      if (steps.length > 0) {
        const gap = 34 * scale;
        const boxW = (cardW - 64 * scale - gap * (steps.length - 1)) / steps.length;
        const boxH = Math.round(158 * scale);
        const boxY = cy + 110 * scale;
        const activeIdx = Math.min(steps.length - 1, Math.floor(progress * steps.length));

        steps.forEach((step, idx) => {
          const sx = cx + 32 * scale + idx * (boxW + gap);
          const isReached = idx <= activeIdx;
          const isCurrent = idx === activeIdx;

          drawRoundedRect(ctx, sx, boxY, boxW, boxH, 12 * scale);
          ctx.fillStyle = isCurrent
            ? "rgba(63, 154, 140, 0.25)"
            : isReached
              ? "rgba(255, 255, 255, 0.06)"
              : "rgba(255, 255, 255, 0.02)";
          ctx.fill();
          ctx.strokeStyle = isCurrent ? accent : isReached ? "#3f9a8c" : "rgba(255, 255, 255, 0.12)";
          ctx.lineWidth = (isCurrent ? 2.5 : 1.5) * scale;
          ctx.stroke();

          ctx.font = `700 ${Math.round(19 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = isCurrent ? accent : "#f1f5f9";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(step.label, sx + boxW / 2, boxY + 56 * scale, boxW - 22 * scale);

          if (step.detail) {
            ctx.font = `500 ${Math.round(15 * scale)}px ${SANS_FONT}`;
            ctx.fillStyle = "#cbd5e1";
            ctx.fillText(step.detail, sx + boxW / 2, boxY + 106 * scale, boxW - 22 * scale);
          }

          if (idx < steps.length - 1) {
            const ax0 = sx + boxW + 6 * scale;
            const ax1 = sx + boxW + gap - 6 * scale;
            const ay = boxY + boxH / 2;
            ctx.beginPath();
            ctx.moveTo(ax0, ay);
            ctx.lineTo(ax1, ay);
            ctx.strokeStyle = idx < activeIdx ? "#86d0c2" : "rgba(255, 255, 255, 0.25)";
            ctx.lineWidth = 2.5 * scale;
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(ax1 - 6 * scale, ay - 5 * scale);
            ctx.lineTo(ax1, ay);
            ctx.lineTo(ax1 - 6 * scale, ay + 5 * scale);
            ctx.stroke();
          }
        });
      }
    } else if (card.template === "metric-bars") {
      const items = card.items;
      const cardW = Math.round(Math.min(width * 0.44, 680 * scale));
      const rowH = Math.round(74 * scale);
      const cardH = Math.round(92 * scale + items.length * rowH);
      const [cx, cy0] = resolveCardBox(card.anchor, cardW, cardH, width, height, scale);
      const cy = cy0 + liftY;
      renderedBounds.push({
        id: card.id,
        template: card.template,
        title: card.title,
        anchor: card.anchor,
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        opacity,
      });

      drawRoundedRect(ctx, cx, cy, cardW, cardH, 14 * scale);
      ctx.fillStyle = "rgba(11, 16, 25, 0.93)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1.5 * scale;
      ctx.stroke();

      ctx.font = `700 ${Math.round(20 * scale)}px ${SANS_FONT}`;
      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(card.title, cx + 26 * scale, cy + 24 * scale, cardW - 52 * scale);

      const maxVal = Math.max(1, ...items.map((it) => it.value ?? 0));
      const grow = easeOutCubic(Math.min(1, progress * 2.2));
      items.forEach((it, idx) => {
        const ry = cy + 72 * scale + idx * rowH;
        const barWMax = cardW - 52 * scale;
        const val = it.value ?? 0;
        const fillW = Math.max(8 * scale, barWMax * (val / maxVal) * grow);
        const barColor = it.highlight ? "#e8c87a" : accent;

        ctx.font = `600 ${Math.round(16 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = it.highlight ? "#fde68a" : "#e2e8f0";
        ctx.textAlign = "left";
        ctx.fillText(it.label, cx + 26 * scale, ry);

        ctx.font = `700 ${Math.round(16 * scale)}px ${MONO_FONT}`;
        ctx.fillStyle = barColor;
        ctx.textAlign = "right";
        ctx.fillText(`${Math.round(val * grow)}`, cx + cardW - 26 * scale, ry);

        const trackY = ry + 28 * scale;
        const trackH = Math.round(18 * scale);
        drawRoundedRect(ctx, cx + 26 * scale, trackY, barWMax, trackH, 6 * scale);
        ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
        ctx.fill();

        drawRoundedRect(ctx, cx + 26 * scale, trackY, fillW, trackH, 6 * scale);
        ctx.fillStyle = barColor;
        ctx.fill();
      });
    } else if (card.template === "code-card") {
      const lines = (card.body ?? "").split("\n");
      const cardW = Math.round(Math.min(width * 0.48, 760 * scale));
      const cardH = Math.round((110 + Math.max(3, lines.length) * 38) * scale);
      const [cx, cy0] = resolveCardBox(card.anchor, cardW, cardH, width, height, scale);
      const cy = cy0 + liftY;
      renderedBounds.push({
        id: card.id,
        template: card.template,
        title: card.title || "snippet.ts",
        anchor: card.anchor,
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        opacity,
      });

      drawRoundedRect(ctx, cx, cy, cardW, cardH, 12 * scale);
      ctx.fillStyle = "rgba(10, 14, 22, 0.95)";
      ctx.fill();
      ctx.strokeStyle = `${accent}88`;
      ctx.lineWidth = 1.5 * scale;
      ctx.stroke();

      // Window header bar + traffic dots
      ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
      ctx.fillRect(cx + 1, cy + 1, cardW - 2, 40 * scale);
      const dotColors = ["#ef4444", "#f59e0b", "#10b981"];
      dotColors.forEach((col, i) => {
        ctx.beginPath();
        ctx.arc(cx + (22 + i * 18) * scale, cy + 21 * scale, 5 * scale, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      });

      ctx.font = `600 ${Math.round(14 * scale)}px ${MONO_FONT}`;
      ctx.fillStyle = "#cbd5e1";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(card.title || "snippet.ts", cx + 82 * scale, cy + 21 * scale);

      // Typewriter reveal across lines
      const fullText = card.body ?? "";
      const visibleChars = Math.max(1, Math.round(fullText.length * Math.min(1, progress * 1.45)));
      let remaining = visibleChars;
      ctx.font = `500 ${Math.round(19 * scale)}px ${MONO_FONT}`;
      ctx.textBaseline = "top";
      lines.forEach((ln, idx) => {
        if (remaining <= 0) return;
        const chunk = ln.slice(0, remaining);
        remaining -= ln.length + 1;
        const ly = cy + (62 + idx * 36) * scale;

        ctx.fillStyle = "#475569";
        ctx.fillText(String(idx + 1).padStart(2, " "), cx + 20 * scale, ly);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(chunk, cx + 62 * scale, ly, cardW - 84 * scale);
      });
    }

    ctx.restore();
  }
  return renderedBounds;
}
