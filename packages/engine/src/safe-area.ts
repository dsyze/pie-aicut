import type { CaptionStyle, SafeArea } from "@mappie/schema";
import type { LayoutElementBox } from "./overlay-canvas.js";

// Editorial estimates, not platform specifications. Douyin starts from the original
// 1080x1920 preview guide. Allow extra room for device chrome and changing UI layouts.
const profiles = {
  douyin: { top: 0.11, bottom: 0.19, right: 100 / 1080, buttonsStart: 0.42 },
  xhs: { top: 0.12, bottom: 0.2, right: 0.1, buttonsStart: 0.45 },
  "wechat-channels": { top: 0.1, bottom: 0.21, right: 0.1, buttonsStart: 0.45 },
  generic: { top: 0.12, bottom: 0.22, right: 0.12, buttonsStart: 0.4 },
} satisfies Record<SafeArea, object>;

export function safeAreaZones(profile: SafeArea, width: number, height: number) {
  const p = profiles[profile];
  const top = Math.round(p.top * height);
  const bottom = height - Math.round(p.bottom * height);
  const right = width - Math.round(p.right * width);
  const buttonsStart = Math.round(p.buttonsStart * height);
  return [
    { zone: "top", x: 0, y: 0, width, height: top, label: "顶部状态避让区" },
    { zone: "right", x: right, y: buttonsStart, width: width - right, height: bottom - buttonsStart, label: "点赞/评论" },
    { zone: "bottom", x: 0, y: bottom, width, height: height - bottom, label: "底部字幕 / 文案避让区" },
  ] as const;
}

export interface SafeAreaDiagnostic {
  code: "SAFE_AREA_VIOLATION" | "CAPTION_TOO_LONG" | "CAPTION_MULTILINE" | "CAPTION_POSITION";
  elementId: string;
  severity: "warning" | "info";
  message: string;
  zone?: "top" | "right" | "bottom";
  overlapRatio?: number;
}

export function inspectSafeArea(
  elements: readonly LayoutElementBox[],
  width: number,
  height: number,
  profile: SafeArea,
  maxChars = 12,
  captionStyle: CaptionStyle = "documentary",
): SafeAreaDiagnostic[] {
  const diagnostics: SafeAreaDiagnostic[] = [];
  if (height <= width) return diagnostics;
  const zones = safeAreaZones(profile, width, height);
  for (const el of elements) {
    if (el.kind !== "text-clip" && el.kind !== "motion-card" && el.kind !== "caption") continue;
    if (el.opacity <= 0.01 || el.width <= 0 || el.height <= 0) continue;
    const elementId = el.id;
    for (const z of zones) {
      const dx = Math.min(el.x + el.width, z.x + z.width) - Math.max(el.x, z.x);
      const dy = Math.min(el.y + el.height, z.y + z.height) - Math.max(el.y, z.y);
      if (dx <= 0 || dy <= 0) continue;
      const overlapRatio = (dx * dy) / (el.width * el.height);
      diagnostics.push({
        code: "SAFE_AREA_VIOLATION", elementId, severity: "warning", zone: z.zone,
        overlapRatio: Number(overlapRatio.toFixed(4)),
        message: `${profile} ${z.label}覆盖元素 ${(100 * overlapRatio).toFixed(1)}%`,
      });
    }
    if (el.kind !== "caption") continue;
    const lines = el.label.split(/\r\n?|\n/u);
    const longest = Math.max(...lines.map((line) => Array.from(line.trim()).length));
    if (longest > maxChars) {
      diagnostics.push({
        code: "CAPTION_TOO_LONG", elementId, severity: "warning",
        message: `字幕最长一行 ${longest} 字，超过 ${maxChars} 字`,
      });
    }
    if (lines.length > 1 || el.width > width * 0.92) {
      diagnostics.push({
        code: "CAPTION_MULTILINE", elementId, severity: "warning",
        message: lines.length > 1 ? "字幕含多行文字" : "字幕超过单行建议宽度（92%），存在换行或裁切风险",
      });
    }
    const center = (el.y + el.height / 2) / height;
    if ((captionStyle === "documentary" || typeof captionStyle === "object") && (center < 0.65 || center > 0.75)) {
      diagnostics.push({
        code: "CAPTION_POSITION", elementId, severity: "info",
        message: `常规字幕中心位于画面高度的 ${(center * 100).toFixed(1)}%，建议放在 65%–75%`,
      });
    }
  }
  return diagnostics;
}
