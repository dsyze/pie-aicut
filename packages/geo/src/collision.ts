export interface LayoutBox {
  id: string;
  label: string;
  kind: "label" | "marker" | "pip" | "hud" | "route";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CollisionPair {
  a: LayoutBox;
  b: LayoutBox;
  overlapArea: number;
}

export type LabelDirection = "right" | "left" | "top" | "bottom";

export interface LabelAnchorInput {
  id: string;
  label: string;
  sx: number;
  sy: number;
  radius: number;
  width: number;
  height: number;
  currentDir: LabelDirection;
}

const DIRECTIONS: readonly LabelDirection[] = ["right", "left", "top", "bottom"];

export function detectLayoutCollisions(boxes: readonly LayoutBox[], paddingPx = 2): CollisionPair[] {
  const collisions: CollisionPair[] = [];
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i]!;
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j]!;
      const xOverlap = Math.min(a.x + a.width + paddingPx, b.x + b.width + paddingPx) - Math.max(a.x, b.x);
      const yOverlap = Math.min(a.y + a.height + paddingPx, b.y + b.height + paddingPx) - Math.max(a.y, b.y);
      if (xOverlap > 0 && yOverlap > 0) {
        collisions.push({ a, b, overlapArea: xOverlap * yOverlap });
      }
    }
  }
  return collisions;
}

export function computeLabelBoxForDirection(
  anchor: LabelAnchorInput,
  dir: LabelDirection,
  gapPx = 6,
): LayoutBox {
  const xOffset = anchor.radius + gapPx;
  // Vertical placement clears horizontal left/right labels cleanly at any font scale
  const yOffset = anchor.radius + Math.max(gapPx, anchor.height * 0.68);
  let x = anchor.sx + xOffset;
  let y = anchor.sy - anchor.height / 2;

  if (dir === "left") {
    x = anchor.sx - xOffset - anchor.width;
  } else if (dir === "top") {
    x = anchor.sx - anchor.width / 2;
    y = anchor.sy - yOffset - anchor.height;
  } else if (dir === "bottom") {
    x = anchor.sx - anchor.width / 2;
    y = anchor.sy + yOffset;
  }

  return {
    id: anchor.id,
    label: anchor.label,
    kind: "label",
    x,
    y,
    width: anchor.width,
    height: anchor.height,
  };
}

function overlapAreaWithOthers(
  candidate: LayoutBox,
  others: readonly LayoutBox[],
  paddingPx: number,
): number {
  let total = 0;
  for (const b of others) {
    if (b.id === candidate.id) continue;
    const xOverlap =
      Math.min(candidate.x + candidate.width + paddingPx, b.x + b.width + paddingPx) -
      Math.max(candidate.x, b.x);
    const yOverlap =
      Math.min(candidate.y + candidate.height + paddingPx, b.y + b.height + paddingPx) -
      Math.max(candidate.y, b.y);
    if (xOverlap > 0 && yOverlap > 0) {
      total += xOverlap * yOverlap;
    }
  }
  return total;
}

/**
 * Greedy 4-direction label auto-avoidance solver.
 * Moves colliding labels among right/left/top/bottom until overlap is eliminated or minimized.
 */
export function solveAutoAvoidLabelDirections(
  anchors: readonly LabelAnchorInput[],
  staticObstacles: readonly LayoutBox[] = [],
  gapPx = 6,
  paddingPx = 2,
): Record<string, LabelDirection> {
  const dirById: Record<string, LabelDirection> = {};
  for (const a of anchors) {
    dirById[a.id] = a.currentDir;
  }
  if (anchors.length === 0) return dirById;

  const anchorMap = new Map(anchors.map((a) => [a.id, a]));
  const buildBoxes = () => anchors.map((a) => computeLabelBoxForDirection(a, dirById[a.id]!, gapPx));

  for (let pass = 0; pass < 4; pass++) {
    const boxes = buildBoxes();
    const allBoxes = staticObstacles.length > 0 ? [...boxes, ...staticObstacles] : boxes;
    const pairs = detectLayoutCollisions(allBoxes, paddingPx);
    if (pairs.length === 0) break;

    const collidingIds = new Set<string>();
    for (const pair of pairs) {
      if (anchorMap.has(pair.a.id)) collidingIds.add(pair.a.id);
      if (anchorMap.has(pair.b.id)) collidingIds.add(pair.b.id);
    }

    let changed = false;
    for (const id of collidingIds) {
      const anchor = anchorMap.get(id)!;
      const otherBoxes = [
        ...anchors.filter((a) => a.id !== id).map((a) => computeLabelBoxForDirection(a, dirById[a.id]!, gapPx)),
        ...staticObstacles,
      ];
      let bestDir: LabelDirection = dirById[id]!;
      let bestOverlap = overlapAreaWithOthers(
        computeLabelBoxForDirection(anchor, bestDir, gapPx),
        otherBoxes,
        paddingPx,
      );

      for (const candidateDir of DIRECTIONS) {
        if (candidateDir === bestDir) continue;
        const area = overlapAreaWithOthers(
          computeLabelBoxForDirection(anchor, candidateDir, gapPx),
          otherBoxes,
          paddingPx,
        );
        if (area + 0.01 < bestOverlap) {
          bestOverlap = area;
          bestDir = candidateDir;
        }
      }

      if (bestDir !== dirById[id]) {
        dirById[id] = bestDir;
        changed = true;
      }
    }

    if (!changed) break;
  }

  return dirById;
}
