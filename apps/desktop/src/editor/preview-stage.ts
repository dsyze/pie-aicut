import type { MappieProject } from "@mappie/schema";

/** Leave native portrait projects and authored map cameras alone unless explicitly configured. */
export function usesEmbeddedPortrait(project: MappieProject): boolean {
  return !!project.portraitLayout || (project.meta.aspect === "16:9" && !project.map.enabled
    && !project.scenes.some((s) => s.camera916?.length));
}

/** Fit a landscape frame and an optional full-height phone side by side, without cropping. */
export function fitPreviewStage(
  availableWidth: number, availableHeight: number, aspect: "16:9" | "9:16", dual: boolean,
) {
  const gap = dual ? 12 : 0;
  const ratio = aspect === "16:9" ? 16 / 9 : 9 / 16;
  const pairRatio = ratio + (dual ? 9 / 16 : 0);
  const height = Math.max(1, Math.floor(Math.min(availableHeight, (availableWidth - gap) / pairRatio)));
  return {
    width: Math.max(1, Math.floor(height * ratio)),
    height,
    portraitWidth: dual ? Math.max(1, Math.floor(height * 9 / 16)) : 0,
  };
}
