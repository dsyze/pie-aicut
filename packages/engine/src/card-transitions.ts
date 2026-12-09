import type { MotionAnchor, MotionCardItem } from "@mappie/schema";
import { evaluateTransitionDelta, normalizeMediaTransition } from "./media-motion.js";

/**
 * Motion-card entrance / exit choreography (fast-cut kit).
 *
 * Cards without `enter` / `exit` keep the legacy behaviour (linear ~0.3s opacity fade, skipped when
 * the card touches the scene edge). Explicit specs reuse the media transition set, plus `"cut"` for
 * frame-exact hard cuts. Pure function of time so preview == export.
 */
export interface CardTransitionPose {
  dx: number;
  dy: number;
  scale: number;
  rotDeg: number;
  opacity: number;
  wipe?: { side: "left" | "right" | "up"; frac: number };
}

export const IDENTITY_CARD_POSE: CardTransitionPose = { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1 };

function isHardCut(spec: MotionCardItem["enter"]): boolean {
  if (!spec) return false;
  const kind = typeof spec === "string" ? spec : spec.kind;
  return kind === "cut" || kind === "none";
}

/** True when the card should disappear exactly at `to` (end-exclusive) so back-to-back cuts never double up. */
export function cardEndsWithHardCut(card: Pick<MotionCardItem, "exit">): boolean {
  return isHardCut(card.exit);
}

export function evaluateCardTransitionPose(
  card: Pick<MotionCardItem, "enter" | "exit">,
  elapsedSec: number,
  remainSec: number,
  spanSec: number,
  touchesSceneStart: boolean,
  touchesSceneEnd: boolean,
  canvasW: number,
  canvasH: number,
): CardTransitionPose {
  const legacyFade = Math.min(0.3, spanSec * 0.2);

  // Entrance
  let enter: CardTransitionPose = IDENTITY_CARD_POSE;
  if (card.enter === undefined) {
    const a = touchesSceneStart ? 1 : Math.min(1, elapsedSec / Math.max(0.0001, legacyFade));
    enter = { ...IDENTITY_CARD_POSE, opacity: Math.max(0, a) };
  } else {
    const tr = normalizeMediaTransition(card.enter, spanSec, "fade", 0.3);
    const t = tr.durationSec > 0.001 ? Math.max(0, Math.min(1, elapsedSec / tr.durationSec)) : 1;
    enter = evaluateTransitionDelta(tr, t, "enter", canvasW, canvasH);
  }

  // Exit
  let exit: CardTransitionPose = IDENTITY_CARD_POSE;
  if (card.exit === undefined) {
    const a = touchesSceneEnd ? 1 : Math.min(1, remainSec / Math.max(0.0001, legacyFade));
    exit = { ...IDENTITY_CARD_POSE, opacity: Math.max(0, a) };
  } else {
    const tr = normalizeMediaTransition(card.exit, spanSec, "fade", 0.3);
    const t = tr.durationSec > 0.001 ? Math.max(0, Math.min(1, remainSec / tr.durationSec)) : 1;
    exit = evaluateTransitionDelta(tr, t, "exit", canvasW, canvasH);
  }

  let wipe: CardTransitionPose["wipe"];
  if (enter.wipe && enter.wipe.frac < 0.999) wipe = enter.wipe;
  else if (exit.wipe && exit.wipe.frac < 0.999) wipe = exit.wipe;

  return {
    dx: enter.dx + exit.dx,
    dy: enter.dy + exit.dy,
    scale: enter.scale * exit.scale,
    rotDeg: enter.rotDeg + exit.rotDeg,
    opacity: Math.max(0, Math.min(1, enter.opacity * exit.opacity)),
    ...(wipe ? { wipe } : {}),
  };
}

/** Pivot for scale / rotation of a card transition: the region the anchor places the card in. */
export function cardTransitionPivot(anchor: MotionAnchor | undefined, width: number, height: number): [number, number] {
  switch (anchor) {
    case "top-left":
      return [width * 0.22, height * 0.2];
    case "top-right":
      return [width * 0.78, height * 0.2];
    case "bottom-left":
      return [width * 0.22, height * 0.76];
    case "bottom-right":
      return [width * 0.78, height * 0.76];
    case "lower-third":
      return [width * 0.5, height * 0.78];
    default:
      return [width * 0.5, height * 0.48];
  }
}

export function isIdentityPose(p: CardTransitionPose): boolean {
  return (
    Math.abs(p.dx) < 0.01 &&
    Math.abs(p.dy) < 0.01 &&
    Math.abs(p.scale - 1) < 0.0005 &&
    Math.abs(p.rotDeg) < 0.001 &&
    !p.wipe
  );
}
