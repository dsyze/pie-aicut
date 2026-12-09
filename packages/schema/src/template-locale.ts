/**
 * Language of the copy an official template is generated with. Templates are localized once, at
 * creation time: the resulting project is user data and never re-translates when the UI language
 * changes afterwards.
 */
export type TemplateLocale = "zh" | "en";

export interface TemplateOptions {
  locale?: TemplateLocale;
}

/** Accepts "zh", "zh-CN", "en", "en-US", … ; anything else falls back to Chinese. */
export function normalizeTemplateLocale(value: unknown): TemplateLocale {
  return typeof value === "string" && value.trim().toLowerCase().startsWith("en") ? "en" : "zh";
}

/** `const L = localePicker(locale); L("中文", "English")` */
export function localePicker(locale: TemplateLocale | undefined): <T>(zh: T, en: T) => T {
  const en = locale === "en";
  return <T>(zh: T, enValue: T): T => (en ? enValue : zh);
}

const CJK_RE = /[　-〿㐀-鿿＀-￯]/;

/** Joins caption cues into a narration: no separator for CJK, a space for Latin text. */
export function joinNarration(parts: readonly string[]): string {
  let out = "";
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (out && !CJK_RE.test(out.slice(-1)) && !CJK_RE.test(t[0]!)) out += " ";
    out += t;
  }
  return out;
}
