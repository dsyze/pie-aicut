import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_OFFICIAL_ASSETS,
  BuiltinMotionTemplateSchema,
  DEFAULT_THEME_TOKENS,
  LabelOffsetSchema,
  MappieProjectSchema,
  MapRiversConfigSchema,
  MotionCardItemSchema,
  MotionTemplateSchema,
  OFFICIAL_TEMPLATE_FACTORIES,
  OFFICIAL_THEME_TOKENS,
  PlaceSchema,
  RouteSchema,
  StylePresetSchema,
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
    expect(count("transition")).toBe(14);
    expect(count("effect")).toBe(14);
    expect(count("theme")).toBe(12);
    expect(count("template")).toBe(9);
    expect(count("motion")).toBe(26);
    expect(count("media")).toBe(2);
    expect(count("textStyle")).toBe(6);
    expect(BUILTIN_OFFICIAL_ASSETS.length).toBe(84);
  });

  it("maps every single motion template (science + wave 1 + wave 2 + course) to an individual documented motion asset", () => {
    const motionByEntry = new Map(
      BUILTIN_OFFICIAL_ASSETS.filter((a) => a.kind === "motion" && a.entry).map((a) => [a.entry!, a]),
    );
    expect(BuiltinMotionTemplateSchema.options).toHaveLength(21);
    for (const t of BuiltinMotionTemplateSchema.options) {
      const asset = motionByEntry.get(t);
      expect(asset, `missing individual motion asset for ${t}`).toBeDefined();
      expect(asset!.description.trim().length, `empty description for ${t}`).toBeGreaterThan(20);
      expect(asset!.paramsSchema?.scale, `missing scale param for ${t}`).toBeDefined();
    }
  });

  it("widens MotionTemplateSchema for asset://local and asset://community custom motion URIs", () => {
    expect(MotionTemplateSchema.safeParse("metric-bars").success).toBe(true);
    expect(MotionTemplateSchema.safeParse("asset://local/motion-custom-chart").success).toBe(true);
    expect(MotionTemplateSchema.safeParse("asset://community/pie/radial-gauge_v2").success).toBe(true);
    expect(MotionTemplateSchema.safeParse("template-unknown").success).toBe(false);
    expect(MotionTemplateSchema.safeParse("asset://local/../escape").success).toBe(false);
    expect(MotionTemplateSchema.safeParse("https://evil.com/card.mjs").success).toBe(false);

    const parsed = MotionCardItemSchema.parse({
      id: "custom1",
      template: "asset://local/motion-custom-chart",
      title: "Custom Bars",
      params: { barColor: "#22d3ee", decimals: 2 },
      from: { sec: 0 },
      to: { sec: 4 },
    });
    expect(parsed.params).toEqual({ barColor: "#22d3ee", decimals: 2 });
  });

  it("exposes themeOverrides defaults (including cardScale/fontScale/captionScale) on every theme asset", () => {
    for (const a of BUILTIN_OFFICIAL_ASSETS.filter((x) => x.kind === "theme")) {
      expect(a.paramsSchema, `paramsSchema missing for ${a.id}`).toBeDefined();
      expect(a.paramsSchema!.canvas?.type).toBe("color");
      expect(a.paramsSchema!.accent?.type).toBe("color");
      expect(a.paramsSchema!.cardScale?.default).toBe(1);
      expect(a.paramsSchema!.fontScale?.default).toBe(1);
      expect(a.paramsSchema!.captionScale?.default).toBe(1);
    }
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

  it("resolves and clamps cardScale, fontScale, and captionScale overrides", () => {
    expect(DEFAULT_THEME_TOKENS.cardScale).toBe(1);
    expect(DEFAULT_THEME_TOKENS.fontScale).toBe(1);
    expect(DEFAULT_THEME_TOKENS.captionScale).toBe(1);

    const scaled = resolveThemeTokens("asset://official/theme-apple-keynote", {
      cardScale: 1.25,
      fontScale: 1.15,
      captionScale: 1.3,
    });
    expect(scaled.cardScale).toBe(1.25);
    expect(scaled.fontScale).toBe(1.15);
    expect(scaled.captionScale).toBe(1.3);

    const clamped = resolveThemeTokens("theme-apple-keynote", {
      cardScale: 99,
      fontScale: 0.1,
      captionScale: -5,
    });
    expect(clamped.cardScale).toBe(1.5);
    expect(clamped.fontScale).toBe(0.75);
    expect(clamped.captionScale).toBe(0.7);
  });

  it("allows omitting map and scene.camera (or passing map:{enabled:false}) for non-map projects", () => {
    const minimal = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "no-map", title: "无地图工程" },
      map: { enabled: false },
      scenes: [
        {
          id: "S01",
          voice: { durationSec: 3.0 },
          motionCards: [
            {
              id: "mc1",
              template: "code-card",
              title: "app.ts",
              body: "console.log('hi');",
              scale: 1.25,
              from: { sec: 0 },
              to: { sec: 2.5 },
            },
          ],
        },
      ],
    });
    expect(minimal.map.enabled).toBe(false);
    expect(minimal.map.projection.type).toBe("laea");
    expect(minimal.scenes[0]!.camera).toHaveLength(1);
    expect(minimal.scenes[0]!.motionCards![0]!.scale).toBe(1.25);

    const omittedMap = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "no-map-2", title: "省略地图字段" },
      scenes: [{ id: "S01", voice: { durationSec: 2.0 } }],
    });
    expect(omittedMap.map.enabled).toBe(false);
    expect(omittedMap.scenes[0]!.camera).toHaveLength(1);
  });

  it("keeps the minimal .mappie.json example in docs/AGENT_API_CONTRACT.md strictly schema-valid", () => {
    const contractPath = resolve(import.meta.dirname, "../../../docs/AGENT_API_CONTRACT.md");
    const md = readFileSync(contractPath, "utf-8");
    const match = md.match(
      /<!-- minimal-mappie-project-example:start -->\s*```json\s*([\s\S]*?)```\s*<!-- minimal-mappie-project-example:end -->/,
    );
    expect(match, "minimal .mappie.json block missing from docs/AGENT_API_CONTRACT.md").not.toBeNull();
    const parsed = MappieProjectSchema.parse(JSON.parse(match![1]!));
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.scenes.length).toBeGreaterThanOrEqual(1);
    expect(parsed.themeOverrides?.cardScale).toBe(1.15);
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

  it("documents all map route kinds, place tiers, labelOffset, stylePreset, and rivers fields in docs/AGENT_API_CONTRACT.md", () => {
    const contractPath = resolve(import.meta.dirname, "../../../docs/AGENT_API_CONTRACT.md");
    const md = readFileSync(contractPath, "utf-8");

    for (const kind of RouteSchema.shape.kind.removeDefault().options) {
      expect(md, `missing route.kind "${kind}" in AGENT_API_CONTRACT.md`).toContain(`"${kind}"`);
    }
    for (const tier of PlaceSchema.shape.tier.removeDefault().options) {
      expect(md, `missing place.tier "${tier}" in AGENT_API_CONTRACT.md`).toContain(`"${tier}"`);
    }
    for (const offset of LabelOffsetSchema.options) {
      expect(md, `missing labelOffset "${offset}" in AGENT_API_CONTRACT.md`).toContain(`"${offset}"`);
    }
    for (const preset of StylePresetSchema.options) {
      expect(md, `missing stylePreset "${preset}" in AGENT_API_CONTRACT.md`).toContain(`"${preset}"`);
    }
    expect(md).toContain("labelOffset");
    expect(md).toContain("minScaleRank");
    expect(md).toContain("map.rivers");
    expect(md).toContain("custom");
  });

  it("validates extended map.rivers config with custom river paths and labels", () => {
    const parsed = MapRiversConfigSchema.parse({
      enabled: true,
      minScaleRank: 3,
      color: "#4489b5",
      opacity: 0.85,
      widthScale: 1.2,
      custom: [
        {
          id: "chishui-river",
          name: "赤水河",
          waypoints: [
            [105.12, 27.62],
            [105.78, 28.08],
            [105.84, 28.81],
          ],
          widthPx: 3.6,
          label: { text: "赤水河", at: "middle" },
        },
      ],
    });
    expect(parsed.minScaleRank).toBe(3);
    expect(parsed.custom).toHaveLength(1);
    expect(parsed.custom?.[0]?.label?.at).toBe("middle");
  });
});
