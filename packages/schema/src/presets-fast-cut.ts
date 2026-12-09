import { localePicker, type TemplateOptions } from "./template-locale.js";
import { MappieProjectSchema, type EffectItem, type MappieProject, type MotionCardItem, type SfxEvent, type TimeAnchor } from "./index.js";

/**
 * Official template · 快切发布会：如何使用 Pie AICut (`template-fast-cut-launch`).
 *
 * A 16:9 keynote-style fast cut that showcases the whole fast-cut kit end-to-end:
 *  - kinetic-type in all five modes (word-slam / mask / stagger / swap / hero-number)
 *  - every word, SFX, hit effect and scene boundary anchored to the real beat grid of the bundled
 *    BGM ("Heroic Age", 130.4 BPM, detected by `media_analyze_beats`) via `{ beat: n }`
 *  - beat effects (flash / shake / zoom-punch / strobe), real-motion transitions (flash-cut,
 *    zoom-through, whip-blur, spin-blur), per-scene backgrounds and karaoke captions
 * Copy is distilled from the README. Swap the BGM → re-run `media_analyze_beats(apply=true)` and
 * every beat anchor follows the new grid.
 */

const BGM_FILE = "asset://official/bgm-km-heroic-age/heroic-age.mp3";

/** Beat grid of "Heroic Age" (Kevin MacLeod, CC-BY 4.0) as detected by `media_analyze_beats`. */
export const FAST_CUT_TEMPLATE_BEATS: readonly number[] = [
  0.962, 1.432, 1.904, 2.348, 2.849, 3.276, 3.754, 4.214, 4.68, 5.132, 5.579, 6.054, 6.53, 6.996, 7.449, 7.913, 8.372,
  8.832, 9.291, 9.763, 10.21, 10.667, 11.119, 11.583, 12.062, 12.526, 12.983, 13.472, 13.924, 14.378, 14.858, 15.281,
  15.767, 16.213, 16.704, 17.139, 17.592, 18.048, 18.495, 18.944, 19.439, 19.904, 20.374, 20.821, 21.296, 21.749,
  22.219, 22.664, 23.14, 23.586, 24.078, 24.525, 24.967, 25.429, 25.89, 26.392, 26.829, 27.292, 27.754, 28.212, 28.664,
  29.139, 29.6, 30.062, 30.519, 30.987, 31.447, 31.912, 32.361, 32.834, 33.292, 33.76, 34.21, 34.679, 35.137, 35.597,
  36.055, 36.525, 36.982, 37.448, 37.901, 38.381, 38.83, 39.306, 39.746, 40.235, 40.682, 41.134, 41.597, 42.06, 42.518,
  42.978, 43.438, 43.914,
];
const DOWNBEATS = FAST_CUT_TEMPLATE_BEATS.filter((_, i) => i % 4 === 0);

const STATIC_CAMERA = [
  { at: { pct: 0 }, center: [104.5, 35.0] as [number, number], widthKm: 3600, pitchDeg: 0, ease: "easeInOutCubic" as const },
];

const MAPLESS = {
  enabled: false,
  projection: { type: "laea" as const, lon0: 104.5, lat0: 35.0 },
  bounds: [72, 16, 136, 54] as [number, number, number, number],
  elevation: { source: "terrarium" as const, exaggeration: 2.0, reliefHeightKm: 20 },
  lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 35, shadowSoftness: 0.45, ambientOcclusion: 0.55 },
  stylePreset: "mappie-classic-dark" as const,
  rivers: { enabled: false, minScaleRank: 7 },
  inset: { enabled: false, preset: "south-china-sea" as const, position: "bottom-left" as const },
};

const beat = (n: number, offsetSec?: number): TimeAnchor => (offsetSec ? { beat: n, offsetSec } : { beat: n });
/** Scene length between two beats of the grid (scenes start/end exactly on downbeats). */
const span = (fromBeat: number, toBeat: number) => Number((FAST_CUT_TEMPLATE_BEATS[toBeat]! - (fromBeat < 0 ? 0 : FAST_CUT_TEMPLATE_BEATS[fromBeat]!)).toFixed(3));

type Hit = "flash" | "shake" | "zoom-punch" | "strobe";
const HIT: Record<Hit, { asset: string; params: Record<string, unknown>; dur: number }> = {
  flash: { asset: "asset://official/effect-flash", params: { intensity: 0.75, decaySec: 0.18 }, dur: 0.3 },
  shake: { asset: "asset://official/effect-shake", params: { amplitude: 18, frequency: 18 }, dur: 0.34 },
  "zoom-punch": { asset: "asset://official/effect-zoom-punch", params: { amount: 1.1, releaseSec: 0.3 }, dur: 0.4 },
  strobe: { asset: "asset://official/effect-strobe", params: { mode: "invert", rateHz: 14 }, dur: 0.2 },
};

function hits(b: number, kinds: Hit[]): EffectItem[] {
  return kinds.map((k) => ({
    asset: HIT[k].asset,
    enabled: true,
    params: { ...HIT[k].params },
    from: beat(b),
    to: beat(b, HIT[k].dur),
  }));
}

interface SlamWord {
  text: string;
  beat: number;
  highlight?: boolean;
  detail?: string;
  sfx?: string;
  fx?: Hit[];
}

/** Hand-written equivalent of the `kinetic_sequence` patch op (template data must be static). */
function slam(
  id: string,
  words: SlamWord[],
  opts: { endBeat?: number; backdrop?: MotionCardItem["backdrop"]; kicker?: string; sfx?: string; fx?: Hit[] },
): { card: MotionCardItem; sfx: SfxEvent[]; effects: EffectItem[] } {
  const card: MotionCardItem = {
    id,
    template: "kinetic-type",
    kineticMode: "word-slam",
    title: "",
    ...(opts.kicker ? { kicker: opts.kicker } : {}),
    backdrop: opts.backdrop ?? "none",
    items: words.map((w) => ({
      label: w.text,
      at: beat(w.beat),
      ...(w.highlight ? { highlight: true } : {}),
      ...(w.detail ? { detail: w.detail } : {}),
    })),
    anchor: "center",
    backdropDim: 0,
    enter: "cut",
    exit: "cut",
    from: beat(words[0]!.beat),
    to: opts.endBeat !== undefined ? beat(opts.endBeat) : { pct: 1 },
  };
  const sfx: SfxEvent[] = [];
  const effects: EffectItem[] = [];
  words.forEach((w, i) => {
    const s = w.sfx ?? opts.sfx;
    if (s) sfx.push({ id: `${id}_w${i + 1}`, sfx: s, at: beat(w.beat), volume: w.highlight ? 0.8 : 0.55 });
    effects.push(...hits(w.beat, w.fx ?? opts.fx ?? []));
  });
  return { card, sfx, effects };
}

export function createFastCutLaunchProject(opts: TemplateOptions = {}): MappieProject {
  const L = localePicker(opts.locale);
  // S01 · Hook: one word per beat, black ↔ white alternating. Words 5 and 8 are the hits.
  const hookWords = L(
    ["剪视频", "还在", "复制", "粘贴", "提示词？", "让 AI", "自己", "动手"],
    ["Still", "copy-", "pasting", "your", "prompts?", "Let", "AI", "cut it."],
  );
  const s01 = slam(
    "kt_hook",
    hookWords.map((text, i): SlamWord =>
      i === 4
        ? { text, beat: i, highlight: true, sfx: "boom-hit", fx: ["flash", "shake"] }
        : i === 7
          ? { text, beat: i, highlight: true, sfx: "boom-hit", fx: ["flash", "zoom-punch"] }
          : { text, beat: i },
    ),
    { backdrop: "alternate", sfx: "click-crisp", fx: ["zoom-punch"] },
  );

  // S06 · 3 steps, one per downbeat, with karaoke captions underneath.
  const s06 = slam(
    "kt_steps",
    [
      { text: L("① 启动", "① Launch"), beat: 40, detail: L("本机端口 127.0.0.1:17420 自动就绪", "Local port 127.0.0.1:17420 comes up on its own") },
      { text: L("② 连接 AI", "② Connect AI"), beat: 44, detail: L("顶部「连接 AI」复制一句话接入提示词", "Copy one prompt from the Connect AI button") },
      { text: L("③ 审片", "③ Review"), beat: 48, detail: L("B 键红框批注 · AI 改完标绿待验", "Press B to draw a red box · AI fixes it and marks it green") },
      { text: L("一键导出", "Export"), beat: 52, highlight: true, detail: L("NVENC / VideoToolbox / AMF 硬件编码", "NVENC / VideoToolbox / AMF hardware encoding"), fx: ["flash", "zoom-punch"] },
    ],
    { backdrop: "canvas", kicker: L("3 步开始协作", "3 STEPS TO START"), sfx: "boom-hit", fx: ["zoom-punch"] },
  );

  // S07 · Capability machine-gun: two beats per word, alternating backdrop.
  const caps = L(
    ["WebGPU 渲染", "所见即所得", "-14 LUFS 混音", "本地 ASR 字幕", "Qwen2.5-VL 视觉", "Kokoro 配音", "资产库", "插件生态"],
    ["WebGPU render", "WYSIWYG", "-14 LUFS mix", "Local ASR", "Qwen2.5-VL vision", "Kokoro voice", "Asset library", "Plugins"],
  );
  const s07 = slam(
    "kt_caps",
    caps.map((text, i) => ({ text, beat: 56 + i * 2, ...(i === caps.length - 1 ? { highlight: true, fx: ["strobe", "zoom-punch"] as Hit[] } : {}) })),
    { backdrop: "alternate", kicker: L("内置能力", "BUILT IN"), sfx: "click-crisp", fx: ["zoom-punch"] },
  );

  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "tpl-fast-cut-launch",
      title: L("快切发布会模板：如何使用 Pie AICut", "Fast-Cut Launch Template: How to Use Pie AICut"),
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: MAPLESS,
    theme: "asset://official/theme-apple-pro-dark",
    captionStyle: "karaoke",
    effects: [{ asset: "asset://official/effect-vignette", enabled: true, params: { strength: 0.28 } }],
    scenes: [
      {
        id: "S01",
        title: L("钩子：一拍一词", "Hook: one word per beat"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(-1, 8), narration: L("剪视频还在复制粘贴提示词？让 AI 自己动手。", "Still copy-pasting your prompts? Let AI cut it."), captions: [] },
        camera: STATIC_CAMERA,
        motionCards: [s01.card],
        sfxEvents: s01.sfx,
        effects: s01.effects,
        transitionOut: { asset: "asset://official/transition-flash-cut", durationSec: 0.24, sfx: "flash-hit", params: {} },
      },
      {
        id: "S02",
        title: L("揭幕：镂空大字穿梭", "Reveal: knockout title fly-through"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(8, 16), narration: "Pie AICut", captions: [] },
        camera: STATIC_CAMERA,
        background: { colors: ["#2997ff", "#bf5af2", "#ff375f"], kind: "linear", angleDeg: 35 },
        motionCards: [
          {
            id: "kt_reveal",
            template: "kinetic-type",
            kineticMode: "mask",
            backdrop: "canvas",
            title: "PIE\nAICUT",
            subtitle: L("给你的 AI 装上手、眼、耳", "Give your AI hands, eyes and ears"),
            items: [],
            anchor: "center",
            backdropDim: 0,
            enter: "cut",
            from: beat(8),
            to: { pct: 1 },
          },
        ],
        sfxEvents: [
          { id: "sfx_reveal_drop", sfx: "sub-drop", at: beat(8), volume: 0.8 },
          { id: "sfx_reveal_shimmer", sfx: "reveal-shimmer", at: beat(10), volume: 0.5 },
          { id: "sfx_reveal_riser", sfx: "riser-short", at: beat(14), volume: 0.6 },
        ],
        effects: [...hits(8, ["flash", "shake"]), ...hits(12, ["zoom-punch"])],
        transitionOut: { asset: "asset://official/transition-zoom-through", durationSec: 0.5, sfx: "whoosh-deep", params: { amount: 3.2 } },
      },
      {
        id: "S03",
        title: L("定位：我们不做 AI", "Positioning: we don't build AI"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(16, 24), narration: L("我们不做 AI，只为 AI 提供最好用的剪辑工具。", "We don't build AI. We build the best editing tools for it."), captions: [] },
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "kt_position",
            template: "kinetic-type",
            kineticMode: "stagger",
            kicker: "POSITIONING",
            title: L("我们不做 AI，\n只为 AI 提供最好用的剪辑工具", "We don't build AI.\nWe build the best editing tools for it."),
            subtitle: L("不内置大模型 · 不收 API Key · 不卖 Token", "No bundled model · no API keys · no tokens sold"),
            items: L([{ label: "不做 AI" }, { label: "最好用" }], [{ label: "don't build AI" }, { label: "best" }]),
            anchor: "center",
            backdropDim: 0,
            enter: "cut",
            tempo: 1.4,
            from: beat(16),
            to: { pct: 1 },
          },
        ],
        sfxEvents: [
          { id: "sfx_pos_in", sfx: "swoosh-bright", at: beat(16), volume: 0.55 },
          { id: "sfx_pos_hit", sfx: "click-crisp", at: beat(20), volume: 0.5 },
        ],
        effects: [...hits(16, ["zoom-punch"]), ...hits(20, ["zoom-punch"])],
        transitionOut: {
          asset: "asset://official/transition-whip-blur",
          durationSec: 0.36,
          sfx: "whip-pan",
          params: { direction: "left" },
        },
      },
      {
        id: "S04",
        title: L("轮换词：让 AI ___", "Swap: Let AI ___"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(24, 32), narration: L("让 AI 看画面、听混音、改工程、出成片。", "Let AI see the frame, hear the mix, edit the project and ship the video."), captions: [] },
        camera: STATIC_CAMERA,
        background: { colors: ["#1d1d1f", "#000000"], kind: "radial", angleDeg: 90 },
        motionCards: [
          {
            id: "kt_swap",
            template: "kinetic-type",
            kineticMode: "swap",
            kicker: L("手 · 眼 · 耳", "HANDS · EYES · EARS"),
            title: L("让 AI", "Let AI"),
            items: [
              { label: L("看画面", "see"), at: beat(24), detail: "render_frame_at · render_strip · layout_dump" },
              { label: L("听混音", "hear"), at: beat(26), detail: "render_audio_clip · audio_qc_check" },
              { label: L("改工程", "edit"), at: beat(28), detail: L("project_apply_patch · Ctrl+Z 撤销栈", "project_apply_patch · Ctrl+Z undo") },
              { label: L("出成片", "ship"), at: beat(30), detail: L("project_export_video · EBU R128 混音", "project_export_video · EBU R128 mix") },
            ],
            anchor: "center",
            backdropDim: 0,
            enter: "cut",
            from: beat(24),
            to: { pct: 1 },
          },
        ],
        sfxEvents: [24, 26, 28, 30].map((b, i) => ({ id: `sfx_swap_${i + 1}`, sfx: "swoosh-bright", at: beat(b), volume: 0.5 })),
        effects: [24, 26, 28, 30].flatMap((b) => hits(b, ["zoom-punch"])),
        transitionOut: {
          asset: "asset://official/transition-spin-blur",
          durationSec: 0.4,
          sfx: "whoosh-fast",
          params: { direction: "cw", degrees: 28 },
        },
      },
      {
        id: "S05",
        title: L("巨型数字", "Hero numbers"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(32, 40), narration: L("32 项本地工具，0 份素材副本。", "32 local tools, zero copies of your media."), captions: [] },
        camera: STATIC_CAMERA,
        motionCards: [
          {
            id: "kt_numbers",
            template: "kinetic-type",
            kineticMode: "hero-number",
            kicker: "BY THE NUMBERS",
            title: "",
            items: [
              { label: L("本地 MCP + REST 工具", "local MCP + REST endpoints"), value: 32, unit: L("项", "tools"), at: beat(32) },
              { label: L("素材副本 · 工程永远留在你的目录", "of your media · projects stay in your folder"), value: 0, unit: L("份", "copies"), at: beat(36), highlight: true },
            ],
            anchor: "center",
            backdropDim: 0,
            enter: "cut",
            from: beat(32),
            to: { pct: 1 },
          },
        ],
        sfxEvents: [
          { id: "sfx_num_tick", sfx: "tick-counter", at: beat(32), volume: 0.5 },
          { id: "sfx_num_drop", sfx: "boom-hit", at: beat(36), volume: 0.75 },
        ],
        effects: [...hits(32, ["zoom-punch"]), ...hits(36, ["flash", "shake"])],
        transitionOut: { asset: "asset://official/transition-flash-cut", durationSec: 0.24, sfx: "flash-hit", params: {} },
      },
      {
        id: "S06",
        title: L("3 步开始协作", "3 STEPS TO START"),
        leadSec: 0,
        tailSec: 0,
        voice: {
          durationSec: span(40, 56),
          narration: L("第一步启动客户端，第二步一句话接入你的 AI，第三步你审片批注、AI 改片自检，满意了一键导出。", "Step one, launch the app. Step two, plug in your AI with one prompt. Step three, you review while the AI fixes and self-checks, then export in one click."),
          captions: L(
            [
              {
                text: "第一步：启动客户端，本机端口自动就绪",
                start: 0.05,
                end: 1.82,
                words: [
                  { text: "第一步：", start: 0.05, end: 0.4 },
                  { text: "启动", start: 0.4, end: 0.62 },
                  { text: "客户端，", start: 0.62, end: 0.98 },
                  { text: "本机", start: 0.98, end: 1.18 },
                  { text: "端口", start: 1.18, end: 1.38 },
                  { text: "自动", start: 1.38, end: 1.58 },
                  { text: "就绪", start: 1.58, end: 1.82 },
                ],
              },
              { text: "第二步：一句话把你的 AI 接进来", start: 1.86, end: 3.66 },
              { text: "第三步：你审片批注，AI 改片自检", start: 3.7, end: 5.5 },
              { text: "满意了，一键硬件编码导出", start: 5.53, end: 7.3 },
            ],
            [
              {
                text: "Step one: launch the app, the local port is ready",
                start: 0.05,
                end: 1.82,
                words: [
                  { text: "Step", start: 0.05, end: 0.24 },
                  { text: "one:", start: 0.24, end: 0.46 },
                  { text: "launch", start: 0.46, end: 0.7 },
                  { text: "the", start: 0.7, end: 0.8 },
                  { text: "app,", start: 0.8, end: 1.02 },
                  { text: "the", start: 1.02, end: 1.12 },
                  { text: "local", start: 1.12, end: 1.32 },
                  { text: "port", start: 1.32, end: 1.48 },
                  { text: "is", start: 1.48, end: 1.58 },
                  { text: "ready", start: 1.58, end: 1.82 },
                ],
              },
              { text: "Step two: plug in your AI with one prompt", start: 1.86, end: 3.66 },
              { text: "Step three: you review, the AI fixes and self-checks", start: 3.7, end: 5.5 },
              { text: "Happy? Export with hardware encoding in one click", start: 5.53, end: 7.3 },
            ],
          ),
        },
        camera: STATIC_CAMERA,
        motionCards: [s06.card],
        sfxEvents: s06.sfx,
        effects: s06.effects,
        transitionOut: {
          asset: "asset://official/transition-whip-blur",
          durationSec: 0.36,
          sfx: "whip-pan",
          params: { direction: "right" },
        },
      },
      {
        id: "S07",
        title: L("能力快切", "Capability rapid-fire"),
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: span(56, 72), narration: L(caps.join("、"), caps.join(", ")), captions: [] },
        camera: STATIC_CAMERA,
        motionCards: [s07.card],
        sfxEvents: s07.sfx,
        effects: s07.effects,
        transitionOut: { asset: "asset://official/transition-zoom-through", durationSec: 0.5, sfx: "whoosh-deep", params: { amount: 2.6 } },
      },
      {
        id: "S08",
        title: L("收尾", "Outro"),
        leadSec: 0,
        tailSec: 1.2,
        voice: { durationSec: span(72, 84), narration: L("把剪辑交给你的 AI。", "Hand the edit to your AI."), captions: [] },
        camera: STATIC_CAMERA,
        background: { colors: ["#000000", "#0a1a33", "#2997ff"], kind: "linear", angleDeg: 90 },
        motionCards: [
          {
            id: "kt_outro",
            template: "kinetic-type",
            kineticMode: "stagger",
            kicker: "PIE AICUT",
            title: L("把剪辑交给你的 AI", "Hand the edit to your AI"),
            subtitle: L("本地优先 · 素材零拷贝 · GPL-3.0 开源", "Local-first · zero media copies · GPL-3.0 open source"),
            items: [{ label: L("你的 AI", "your AI") }],
            anchor: "center",
            backdropDim: 0,
            enter: "cut",
            from: beat(72),
            to: { pct: 1 },
          },
        ],
        sfxEvents: [
          { id: "sfx_outro_braam", sfx: "cinematic-braam", at: beat(72), volume: 0.7 },
          { id: "sfx_outro_done", sfx: "success-chord", at: beat(80), volume: 0.55 },
        ],
        effects: [...hits(72, ["flash", "shake"]), ...hits(80, ["zoom-punch"])],
      },
    ],
    audio: {
      bgm: { file: BGM_FILE, loop: false, duckGain: 0.3, openGain: 0.7, fadeSec: 0.8 },
      targetLufs: -14.0,
      truePeakDb: -1.5,
      beatGrid: { bpm: 130.4, beats: [...FAST_CUT_TEMPLATE_BEATS], downbeats: DOWNBEATS, source: BGM_FILE },
    },
  });
}
