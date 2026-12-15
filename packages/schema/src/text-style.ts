import { z } from "zod";

export const HEX_COLOR_ALPHA = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const TextColorSchema = z.union([z.string().regex(HEX_COLOR_ALPHA), z.enum(["theme-text", "theme-accent"])]);
export const TextSpanSchema = z.object({
  text: z.string(),
  color: TextColorSchema.optional(),
  fontSize: z.number().min(8).max(1000).optional(),
  fontWeight: z.number().int().min(100).max(900).optional(),
  strokeColor: TextColorSchema.optional(),
  strokeWidth: z.number().min(0).max(60).optional(),
});
export type TextSpan = z.infer<typeof TextSpanSchema>;

export const TextBoxSchema = z.object({
  color: TextColorSchema,
  paddingX: z.number().min(0).max(500).optional(),
  paddingY: z.number().min(0).max(500).optional(),
  radius: z.number().min(0).max(1000).optional(),
  borderColor: TextColorSchema.optional(),
  borderWidth: z.number().min(0).max(60).optional(),
});
export type TextBox = z.infer<typeof TextBoxSchema>;

export function updateSpanText(spans: readonly TextSpan[], index: number, text: string) {
  const next = spans.map((span, i) => i === index ? { ...span, text } : span);
  return { spans: next, text: next.map((span) => span.text).join("") };
}

export const OFFICIAL_TEXT_STYLES = [
  {
    id: "textstyle-white-shadow", name: "白字柔影", description: "白字无描边，柔和黑色阴影，适合日常口播字幕。",
    fields: { fontSize: 58, fontWeight: 600, color: "#ffffff", strokeWidth: 0, shadowBlur: 9, shadowY: 4 },
  },
  {
    id: "textstyle-gold", name: "金色强调", description: "暖金粗字配深棕描边，突出句中重点。",
    fields: { fontSize: 84, fontWeight: 800, color: "#ffda65", strokeColor: "#583716", strokeWidth: 4 },
  },
  {
    id: "textstyle-cream", name: "奶油标签", description: "可可色文字配奶油圆角底框，适合生活分享和亲子内容。",
    fields: { fontSize: 56, fontWeight: 700, color: "#5d402d", box: { color: "#fff2d8", paddingX: 34, paddingY: 10, radius: 100 } },
  },
  {
    id: "textstyle-show", name: "综艺黄字", description: "高对比黄字、黑色粗描边与硬阴影，适合反应花字。",
    fields: { fontSize: 96, fontWeight: 900, color: "#ffea2c", strokeColor: "#111111", strokeWidth: 7, shadowX: 5, shadowY: 6 },
  },
  {
    id: "textstyle-ink", name: "墨色题签", description: "米白宋体配半透明墨色底框，适合引文和知识讲解。",
    fields: { fontFamily: "theme-serif", fontSize: 62, fontWeight: 500, color: "#fff8e8",
      box: { color: "#121922d9", paddingX: 26, paddingY: 12, radius: 10 } },
  },
  {
    id: "textstyle-mint", name: "薄荷提示", description: "深绿粗字配薄荷色描边底框，适合提示和步骤标记。",
    fields: { fontSize: 56, fontWeight: 700, color: "#0b4e40",
      box: { color: "#defff3", paddingX: 24, paddingY: 8, radius: 18, borderColor: "#24947c", borderWidth: 3 } },
  },
] as const;

const byUri = new Map<string, typeof OFFICIAL_TEXT_STYLES[number]>(
  OFFICIAL_TEXT_STYLES.map((style) => [`asset://official/${style.id}`, style]),
);
export const TextStyleUriSchema = z.string().refine((uri) => byUri.has(uri), "Unknown official text style");

/** Apply the preset before Zod's field defaults so explicit values, including 0, always win. */
export function expandTextClip(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const input = value as Record<string, unknown>;
  const preset = typeof input.style === "string" ? byUri.get(input.style)?.fields : undefined;
  if (!preset && !input.spans) return value;
  const result: Record<string, unknown> = { ...preset, ...input };
  if (preset && "box" in preset && input.box && typeof input.box === "object" && !Array.isArray(input.box)) {
    result.box = { ...preset.box, ...input.box };
  }
  if (Array.isArray(input.spans) && input.spans.every((span) => typeof span?.text === "string")) {
    result.text = input.spans.map((span) => span.text).join("");
  }
  return result;
}
