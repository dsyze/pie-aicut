import { describe, expect, it } from "vitest";
import {
  BUILTIN_OFFICIAL_ASSETS,
  DEFAULT_THEME_TOKENS,
  MappieProjectSchema,
  MotionTemplateSchema,
  OFFICIAL_TEMPLATE_FACTORIES,
  OFFICIAL_THEME_TOKENS,
  createProjectFromTemplate,
  getIconById,
  getSfxById,
  parseAssetUri,
  resolveThemeTokens,
  upcastV1ToV2,
  type MappieProject,
} from "./index.js";

const builtinByUri = new Map(BUILTIN_OFFICIAL_ASSETS.map((a) => [a.uri, a]));

function collectAssetUris(p: MappieProject): string[] {
  const uris: string[] = [];
  if (p.theme) uris.push(p.theme);
  for (const fx of p.effects ?? []) uris.push(fx.asset);
  for (const sc of p.scenes) {
    if (sc.transitionOut) uris.push(sc.transitionOut.asset);
    for (const fx of sc.effects ?? []) uris.push(fx.asset);
  }
  return uris;
}

describe("official presets wave 1 — catalog integrity", () => {
  it("has unique asset ids and the planned wave-1 volume", () => {
    const ids = BUILTIN_OFFICIAL_ASSETS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    const count = (kind: string) => BUILTIN_OFFICIAL_ASSETS.filter((a) => a.kind === kind).length;
    expect(count("transition")).toBe(10);
    expect(count("effect")).toBe(10);
    expect(count("theme")).toBe(12);
    expect(count("template")).toBe(8);
    expect(count("motion")).toBe(20);
    expect(count("media")).toBe(2);
    expect(BUILTIN_OFFICIAL_ASSETS.length).toBe(63);
  });

  it("maps every editorial motion template (wave 1 + wave 2) to a motion asset via `entry`", () => {
    const entries = new Set(BUILTIN_OFFICIAL_ASSETS.filter((a) => a.kind === "motion").map((a) => a.entry));
    const editorial = MotionTemplateSchema.options.filter(
      (t) => !["title-hero", "formula-callout", "code-card", "flow-steps", "metric-bars"].includes(t),
    );
    expect(editorial).toHaveLength(15);
    for (const t of editorial) expect(entries.has(t), `missing motion asset for ${t}`).toBe(true);
  });

  it("ships real tokens for every official theme asset", () => {
    for (const a of BUILTIN_OFFICIAL_ASSETS.filter((x) => x.kind === "theme")) {
      expect(OFFICIAL_THEME_TOKENS[a.id], `tokens for ${a.id}`).toBeDefined();
      expect(resolveThemeTokens(a.uri).id).toBe(a.id);
    }
  });

  it("has a project factory for every official template asset", () => {
    for (const a of BUILTIN_OFFICIAL_ASSETS.filter((x) => x.kind === "template")) {
      expect(OFFICIAL_TEMPLATE_FACTORIES[a.id], `factory for ${a.id}`).toBeTypeOf("function");
    }
  });
});

describe("official presets wave 1 — templates", () => {
  for (const id of Object.keys(OFFICIAL_TEMPLATE_FACTORIES)) {
    it(`${id} is schema-valid and only references shipped assets`, () => {
      const project = createProjectFromTemplate(`asset://official/${id}`);
      expect(project).not.toBeNull();
      const reparsed = MappieProjectSchema.parse(JSON.parse(JSON.stringify(project)));
      expect(reparsed.scenes.length).toBeGreaterThan(0);
      for (const uri of collectAssetUris(reparsed)) {
        expect(parseAssetUri(uri), `bad uri ${uri}`).not.toBeNull();
        expect(builtinByUri.has(uri), `${id} references unknown asset ${uri}`).toBe(true);
      }
      for (const sc of reparsed.scenes) {
        if (sc.transitionOut?.sfx) {
          expect(getSfxById(sc.transitionOut.sfx), `${id}/${sc.id} unknown transition sfx`).not.toBeNull();
        }
        for (const ev of sc.sfxEvents ?? []) {
          expect(getSfxById(ev.sfx), `${id}/${sc.id} unknown sfxEvent ${ev.sfx}`).not.toBeNull();
        }
        for (const mc of sc.motionCards ?? []) {
          if (mc.icon) expect(getIconById(mc.icon), `${id}/${sc.id} unknown card icon ${mc.icon}`).not.toBeNull();
          if (mc.sfx) expect(getSfxById(mc.sfx), `${id}/${sc.id} unknown card sfx ${mc.sfx}`).not.toBeNull();
        }
        for (const st of sc.iconStickers ?? []) {
          expect(getIconById(st.icon), `${id}/${sc.id} unknown sticker icon ${st.icon}`).not.toBeNull();
          if (st.sfx) expect(getSfxById(st.sfx), `${id}/${sc.id} unknown sticker sfx ${st.sfx}`).not.toBeNull();
        }
      }
    });
  }

  it("vertical template is a true 1080×1920 portrait project", () => {
    const p = createProjectFromTemplate("template-vertical-knowledge")!;
    expect(p.meta.aspect).toBe("9:16");
    expect(p.meta.resolution).toEqual([1080, 1920]);
  });

  it("returns null for unknown templates", () => {
    expect(createProjectFromTemplate("template-does-not-exist")).toBeNull();
  });

  it("preserves editorial card fields through the v2 upcast", () => {
    const v2 = upcastV1ToV2(createProjectFromTemplate("template-history-documentary")!);
    const chapter = v2.tracks.flatMap((t) => t.clips).find((c) => c.id === "mc_S01_mc_chapter");
    expect(chapter?.props.kicker).toBe("第一章 · 01");
    expect(chapter?.props.template).toBe("chapter-card");
  });
});

describe("theme token resolution", () => {
  it("falls back to default tokens for missing / unknown themes", () => {
    expect(resolveThemeTokens(undefined)).toBe(DEFAULT_THEME_TOKENS);
    expect(resolveThemeTokens("asset://community/acme/theme-nope")).toBe(DEFAULT_THEME_TOKENS);
  });

  it("accepts versioned URIs and bare ids", () => {
    expect(resolveThemeTokens("asset://official/theme-swiss-mono@1.0.0").id).toBe("theme-swiss-mono");
    expect(resolveThemeTokens("theme-editorial-paper").mode).toBe("light");
    expect(resolveThemeTokens("asset://official/theme-apple-keynote").mode).toBe("light");
    expect(resolveThemeTokens("asset://official/theme-apple-keynote").accent).toBe("#0071e3");
    expect(resolveThemeTokens("theme-apple-pro-dark").mode).toBe("dark");
    expect(resolveThemeTokens("theme-linear-midnight").mode).toBe("dark");
    expect(resolveThemeTokens("theme-notion-warm").mode).toBe("light");
    expect(resolveThemeTokens("theme-vox-journal").mode).toBe("light");
    expect(resolveThemeTokens("theme-cyber-neon").mode).toBe("dark");
  });

  it("applies type-safe overrides and ignores unknown keys", () => {
    const t = resolveThemeTokens("asset://official/theme-documentary-noir", {
      accent: "#ff0000",
      radius: 12,
      bogus: "x",
      shadowBlur: "not-a-number",
      canvasGlow: null,
    });
    expect(t.accent).toBe("#ff0000");
    expect(t.radius).toBe(12);
    expect(t.shadowBlur).toBe(OFFICIAL_THEME_TOKENS["theme-documentary-noir"]!.shadowBlur);
    expect(t.canvasGlow).toBeNull();
    expect((t as unknown as Record<string, unknown>).bogus).toBeUndefined();
  });

  it("keeps old projects valid: accentColor is optional and theme is optional", () => {
    const p = createProjectFromTemplate("template-ai-science")!;
    expect(p.theme).toBeUndefined();
    const card = MappieProjectSchema.shape.scenes.element.shape.motionCards.unwrap().element.parse({
      id: "c",
      template: "kpi-counter",
      from: { pct: 0 },
      to: { pct: 1 },
    });
    expect(card.accentColor).toBeUndefined();
    expect(card.anchor).toBe("center");
  });

  it("validates wave-2 motion component fields (target, targetRadius, listStyle, cells, multi-column)", () => {
    const cardSchema = MappieProjectSchema.shape.scenes.element.shape.motionCards.unwrap().element;
    const spotlight = cardSchema.parse({
      id: "sp1",
      template: "callout-spotlight",
      title: "关键细节",
      target: [0.32, 0.48],
      targetRadius: 0.11,
      from: { sec: 0 },
      to: { sec: 4 },
    });
    expect(spotlight.target).toEqual([0.32, 0.48]);
    expect(spotlight.targetRadius).toBe(0.11);

    const table = cardSchema.parse({
      id: "tb1",
      template: "data-table",
      title: "消融实验对比",
      columns: ["模型", "MMLU", "延迟", "显存"],
      items: [
        { label: "Baseline", cells: ["78.2%", "42ms", "32GB"] },
        { label: "Ours", cells: ["89.4%", "18ms", "24GB"], highlight: true },
      ],
      from: { sec: 0 },
      to: { sec: 5 },
    });
    expect(table.columns).toHaveLength(4);
    expect(table.items[1]?.cells).toEqual(["89.4%", "18ms", "24GB"]);

    const list = cardSchema.parse({
      id: "bl1",
      template: "bullet-list",
      title: "三点核心结论",
      listStyle: "check",
      items: [{ label: "要点一" }, { label: "要点二", highlight: true }],
      from: { sec: 0 },
      to: { sec: 4 },
    });
    expect(list.listStyle).toBe("check");
  });
});
