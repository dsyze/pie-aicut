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
