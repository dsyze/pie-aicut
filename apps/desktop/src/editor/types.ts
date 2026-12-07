import type { Route } from "@mappie/schema";

export type EditorTool = "select" | "pan" | "place" | "route" | "paint";
export type SampleKey = "blank-studio" | "starter" | "xinhai" | "ai-science" | "blank";
export type QualityPreset = "z5" | "z6" | "z7";

export const QUALITY_CONFIG: Record<QualityPreset, { label: string; zoom: number; width: number; height: number }> = {
  z5: { label: "z5 快速", zoom: 5, width: 1024, height: 640 },
  z6: { label: "z6 3K", zoom: 6, width: 2560, height: 1600 },
  z7: { label: "z7 影视 4K", zoom: 7, width: 4096, height: 2560 },
};

export type SelectionState =
  | { kind: "none" }
  | { kind: "place"; placeId: string }
  | { kind: "route"; routeId: string }
  | { kind: "territory"; sceneId: string; index: number }
  | { kind: "keyframe"; sceneId: string; index: number; aspect: "16:9" | "9:16" };

export interface CoverRenderItem {
  id: "16:9" | "4:3" | "3:4" | "9:16";
  label: string;
  platform: string;
  width: number;
  height: number;
  dataUrl: string;
}

export const ROUTE_KIND_LABELS: Record<Route["kind"], string> = {
  attack: "实线进攻",
  retreat: "虚线撤退",
  dashed: "虚线行军",
  railway: "铁路线",
};
