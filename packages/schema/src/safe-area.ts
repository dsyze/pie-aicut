import { z } from "zod";

export const SafeAreaSchema = z.enum(["douyin", "xhs", "wechat-channels", "generic"]);
export type SafeArea = z.infer<typeof SafeAreaSchema>;

export const safeAreaMetaFields = {
  /** Opt-in layout checks on portrait frames only. */
  safeArea: SafeAreaSchema.optional(),
  maxCaptionCharsPerLine: z.number().int().min(1).max(200).optional(),
};
