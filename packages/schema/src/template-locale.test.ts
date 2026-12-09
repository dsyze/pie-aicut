import { describe, expect, it } from "vitest";
import {
  MappieProjectSchema,
  OFFICIAL_TEMPLATE_FACTORIES,
  createProjectFromTemplate,
  joinNarration,
  normalizeTemplateLocale,
} from "./index.js";

const CJK = /[　-〿㐀-鿿＀-￯]/;
/** Chinese-only by design. */
const ZH_ONLY = new Set(["template-history-documentary"]);

function collectStrings(value: unknown, path: string, out: Array<[string, string]>): void {
  if (typeof value === "string") out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => collectStrings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collectStrings(v, `${path}.${k}`, out);
  }
}

describe("template locale", () => {
  it("normalizes locale tags", () => {
    expect(normalizeTemplateLocale("en-US")).toBe("en");
    expect(normalizeTemplateLocale("EN")).toBe("en");
    expect(normalizeTemplateLocale("zh-CN")).toBe("zh");
    expect(normalizeTemplateLocale(undefined)).toBe("zh");
    expect(normalizeTemplateLocale("fr")).toBe("zh");
  });

  it("joins narration with spaces only between Latin cues", () => {
    expect(joinNarration(["第一句，", "第二句"])).toBe("第一句，第二句");
    expect(joinNarration(["First line,", "second line."])).toBe("First line, second line.");
  });

  for (const id of Object.keys(OFFICIAL_TEMPLATE_FACTORIES)) {
    if (ZH_ONLY.has(id)) continue;

    it(`${id}: Chinese stays the default`, () => {
      expect(createProjectFromTemplate(id)).toEqual(createProjectFromTemplate(id, { locale: "zh" }));
    });

    it(`${id}: English version is schema-valid, fully translated and structurally identical`, () => {
      const zh = createProjectFromTemplate(id, { locale: "zh" })!;
      const en = createProjectFromTemplate(id, { locale: "en" })!;
      MappieProjectSchema.parse(JSON.parse(JSON.stringify(en)));
      const strings: Array<[string, string]> = [];
      collectStrings(en, "", strings);
      const leftovers = strings.filter(([, s]) => CJK.test(s));
      expect(leftovers, `untranslated: ${JSON.stringify(leftovers.slice(0, 5))}`).toEqual([]);
      // Same scenes, timing and anchors: only copy differs.
      expect(en.scenes.map((s) => [s.id, s.leadSec, s.tailSec, s.voice.durationSec])).toEqual(
        zh.scenes.map((s) => [s.id, s.leadSec, s.tailSec, s.voice.durationSec]),
      );
      expect(en.scenes.map((s) => (s.motionCards ?? []).map((c) => [c.id, c.from, c.to]))).toEqual(
        zh.scenes.map((s) => (s.motionCards ?? []).map((c) => [c.id, c.from, c.to])),
      );
      expect(en.scenes.map((s) => (s.voice.captions ?? []).length)).toEqual(zh.scenes.map((s) => (s.voice.captions ?? []).length));
    });
  }

  it("keeps the history documentary template Chinese-only", () => {
    expect(createProjectFromTemplate("template-history-documentary", { locale: "en" })).toEqual(
      createProjectFromTemplate("template-history-documentary"),
    );
  });

  it("fast-cut stagger highlights still match the English headline", () => {
    const en = createProjectFromTemplate("template-fast-cut-launch", { locale: "en" })!;
    for (const sc of en.scenes) {
      for (const c of sc.motionCards ?? []) {
        if (c.kineticMode !== "stagger") continue;
        for (const it of c.items ?? []) expect(c.title.includes(it.label), `${c.id}: "${it.label}"`).toBe(true);
      }
    }
  });
});
