import { z } from "zod";

export const TimeAnchorSchema = z.union([
  z.object({ sec: z.number().min(0) }),
  z.object({ pct: z.number().min(0).max(1) }),
  z.object({
    keyword: z.string().min(1),
    offsetSec: z.number().optional(),
    /** 1-based match index when the keyword appears several times in the scene captions (default 1). */
    occurrence: z.number().int().min(1).optional(),
  }),
  z.object({
    /**
     * 0-based index into the project music beat grid (`audio.beatGrid.beats`, absolute timeline
     * seconds). Resolved into scene-local time, so cards / SFX / effects land exactly on the beat.
     */
    beat: z.number().int().min(0),
    offsetSec: z.number().optional(),
  }),
]);
export type TimeAnchor = z.infer<typeof TimeAnchorSchema>;
