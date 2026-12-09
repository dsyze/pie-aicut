import type { MappieProject } from "@mappie/schema";

export interface PolyphoneRule {
  term: string;
  char: string;
  recommendedPinyin: string;
  wrongPinyin: string;
  reason: string;
  severity: "high" | "medium";
}

export interface PolyphoneHit {
  id: string;
  sceneId: string;
  sceneTitle: string;
  term: string;
  char: string;
  recommendedPinyin: string;
  wrongPinyin: string;
  reason: string;
  severity: "high" | "medium";
  context: string;
}

export const HISTORICAL_POLYPHONE_RULES: PolyphoneRule[] = [
  { term: "重庆", char: "重", recommendedPinyin: "Chóng qìng", wrongPinyin: "Zhòng qìng", reason: "地名“重庆”读 chóng，TTS 偶发误读为 zhòng", severity: "high" },
  { term: "重镇", char: "重", recommendedPinyin: "zhòng zhèn", wrongPinyin: "chóng zhèn", reason: "军事要地读 zhòng", severity: "medium" },
  { term: "重兵", char: "重", recommendedPinyin: "zhòng bīng", wrongPinyin: "chóng bīng", reason: "主力部队读 zhòng", severity: "medium" },
  { term: "长沙", char: "长", recommendedPinyin: "Cháng shā", wrongPinyin: "Zhǎng shā", reason: "地名“长沙”读 cháng", severity: "medium" },
  { term: "都督", char: "都", recommendedPinyin: "dū dū", wrongPinyin: "dōu dū", reason: "军政长官“都督”读 dū，TTS 常误读为 dōu", severity: "high" },
  { term: "建都", char: "都", recommendedPinyin: "jiàn dū", wrongPinyin: "jiàn dōu", reason: "定都/建都读 dū", severity: "high" },
  { term: "首都", char: "都", recommendedPinyin: "shǒu dū", wrongPinyin: "shǒu dōu", reason: "国都读 dū", severity: "medium" },
  { term: "清朝", char: "朝", recommendedPinyin: "Qīng cháo", wrongPinyin: "Qīng zhāo", reason: "朝代读 cháo", severity: "medium" },
  { term: "朝廷", char: "朝", recommendedPinyin: "cháo tíng", wrongPinyin: "zhāo tíng", reason: "朝廷读 cháo", severity: "medium" },
  { term: "投降", char: "降", recommendedPinyin: "tóu xiáng", wrongPinyin: "tóu jiàng", reason: "归降/投降读 xiáng，TTS 易误读为 jiàng", severity: "high" },
  { term: "降服", char: "降", recommendedPinyin: "xiáng fú", wrongPinyin: "jiàng fú", reason: "降服读 xiáng", severity: "high" },
  { term: "行省", char: "行", recommendedPinyin: "xíng shěng", wrongPinyin: "háng shěng", reason: "行政区划“行省”读 xíng", severity: "medium" },
  { term: "单于", char: "单", recommendedPinyin: "Chán yú", wrongPinyin: "Dān yú", reason: "匈奴君主称号读 chán yú", severity: "high" },
  { term: "吐蕃", char: "吐", recommendedPinyin: "Tǔ bō", wrongPinyin: "Tù fān", reason: "历史政权名读 Tǔ bō，极易误读", severity: "high" },
  { term: "龟兹", char: "龟", recommendedPinyin: "Qiū cí", wrongPinyin: "Guī zī", reason: "西域古国读 Qiū cí，极易误读", severity: "high" },
  { term: "会稽", char: "会", recommendedPinyin: "Kuài jī", wrongPinyin: "Huì jī", reason: "古地名读 Kuài jī", severity: "high" },
  { term: "番禺", char: "番", recommendedPinyin: "Pān yú", wrongPinyin: "Fān yú", reason: "古地名读 Pān yú", severity: "high" },
  { term: "燕京", char: "燕", recommendedPinyin: "Yān jīng", wrongPinyin: "Yàn jīng", reason: "古地名/国名“燕”读阴平 Yān", severity: "high" },
  { term: "大宛", char: "大", recommendedPinyin: "Dà yuān", wrongPinyin: "Dà wǎn", reason: "西域古国读 Dà yuān", severity: "high" },
  { term: "统率", char: "率", recommendedPinyin: "tǒng shuài", wrongPinyin: "tǒng lǜ", reason: "率领/统率读 shuài", severity: "medium" },
  { term: "率领", char: "率", recommendedPinyin: "shuài lǐng", wrongPinyin: "lǜ lǐng", reason: "动词“率领”读 shuài", severity: "medium" },
  { term: "传檄", char: "传", recommendedPinyin: "chuán xí", wrongPinyin: "zhuàn xí", reason: "发布檄文读 chuán", severity: "high" },
  { term: "弹劾", char: "弹", recommendedPinyin: "tán hé", wrongPinyin: "dàn hé", reason: "弹劾读 tán hé，易与弹药混淆", severity: "high" },
  { term: "炮轰", char: "炮", recommendedPinyin: "pào hōng", wrongPinyin: "páo hōng", reason: "火炮射击读 pào", severity: "medium" },
  { term: "西藏", char: "藏", recommendedPinyin: "Xī zàng", wrongPinyin: "Xī cáng", reason: "地名“西藏”读 zàng", severity: "medium" },
  { term: "将领", char: "将", recommendedPinyin: "jiàng lǐng", wrongPinyin: "jiāng lǐng", reason: "高级军官“将领”读四声 jiàng", severity: "high" },
  { term: "将士", char: "将", recommendedPinyin: "jiàng shì", wrongPinyin: "jiāng shì", reason: "将官与士兵读四声 jiàng", severity: "high" },
  { term: "血战", char: "血", recommendedPinyin: "xuè zhàn", wrongPinyin: "xiě zhàn", reason: "书面历史词汇读 xuè", severity: "medium" },
];

export function scanProjectPolyphones(project: MappieProject): PolyphoneHit[] {
  const hits: PolyphoneHit[] = [];
  for (const scene of project.scenes) {
    const narration =
      scene.voice.narration?.trim() ||
      scene.voice.captions.map((c) => c.text).join(" ");
    if (!narration) continue;

    for (const rule of HISTORICAL_POLYPHONE_RULES) {
      const idx = narration.indexOf(rule.term);
      if (idx === -1) continue;
      const start = Math.max(0, idx - 10);
      const end = Math.min(narration.length, idx + rule.term.length + 12);
      const context = `${start > 0 ? "…" : ""}${narration.slice(start, end)}${end < narration.length ? "…" : ""}`;
      hits.push({
        id: `${scene.id}:${rule.term}:${idx}`,
        sceneId: scene.id,
        sceneTitle: scene.title || scene.id,
        term: rule.term,
        char: rule.char,
        recommendedPinyin: rule.recommendedPinyin,
        wrongPinyin: rule.wrongPinyin,
        reason: rule.reason,
        severity: rule.severity,
        context,
      });
    }
  }
  return hits;
}

export interface EnglishTermHit {
  term: string;
  count: number;
  sceneIds: string[];
  sampleContext: string;
}

const ENGLISH_STOP_WORDS = new Set([
  "the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her", "was", "one", "our",
  "out", "day", "get", "has", "him", "his", "how", "man", "new", "now", "old", "see", "two", "way",
  "who", "boy", "did", "its", "let", "put", "say", "she", "too", "use", "via", "per", "etc", "with",
  "this", "that", "from", "they", "been", "have", "were", "said", "each", "than", "then", "them",
  "into", "just", "like", "make", "more", "most", "much", "must", "only", "over", "such", "take",
  "very", "well", "what", "when", "will", "your", "about", "after", "again", "could", "first",
  "found", "great", "other", "should", "still", "their", "there", "these", "thing", "think",
  "those", "three", "under", "using", "where", "which", "while", "world", "would", "years",
  "http", "https", "www",
]);

export function scanProjectEnglishTerms(
  project: MappieProject,
  existingDict?: Record<string, string>,
): EnglishTermHit[] {
  const mappedLower = new Set<string>();
  const combinedDict = {
    ...(project.audio?.pronunciations ?? {}),
    ...(existingDict ?? {}),
  };
  for (const [k, v] of Object.entries(combinedDict)) {
    if (k.trim() && v.trim()) {
      mappedLower.add(k.trim().toLowerCase());
    }
  }

  const buckets = new Map<
    string,
    { term: string; count: number; sceneIds: Set<string>; sampleContext: string }
  >();

  for (const scene of project.scenes) {
    const texts: string[] = [];
    if (scene.voice.narration?.trim()) texts.push(scene.voice.narration.trim());
    for (const c of scene.voice.captions) {
      if (c.text?.trim()) texts.push(c.text.trim());
    }
    if (texts.length === 0) continue;

    // Strip already inline-annotated {{display|spoken}} tokens before scanning.
    const combinedText = texts.join(" ").replace(/\{\{[^{}|]+\|[^{}]+\}\}/g, " ");
    const re = /[A-Za-z][A-Za-z0-9.+-]{1,}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(combinedText)) !== null) {
      if (m.index > 0 && combinedText[m.index - 1] === "/") continue;
      const cleaned = m[0].replace(/[.-]+$/g, "");
      if (cleaned.length < 2) continue;
      const lower = cleaned.toLowerCase();
      if (ENGLISH_STOP_WORDS.has(lower) || mappedLower.has(lower)) continue;

      const start = Math.max(0, m.index - 8);
      const end = Math.min(combinedText.length, m.index + m[0].length + 10);
      const ctx = `${start > 0 ? "…" : ""}${combinedText.slice(start, end)}${end < combinedText.length ? "…" : ""}`;

      const prev = buckets.get(lower);
      if (prev) {
        prev.count += 1;
        prev.sceneIds.add(scene.id);
      } else {
        buckets.set(lower, {
          term: cleaned,
          count: 1,
          sceneIds: new Set([scene.id]),
          sampleContext: ctx,
        });
      }
    }
  }

  return Array.from(buckets.values())
    .map((b) => ({
      term: b.term,
      count: b.count,
      sceneIds: Array.from(b.sceneIds),
      sampleContext: b.sampleContext,
    }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));
}

export function buildAttributionSummary(project: MappieProject): string {
  const lines: string[] = [
    `《${project.meta.title}》合规署名与素材来源清单`,
    "========================================",
    "1. 地理与地形底图数据：",
    "   - Elevation DEM: AWS Open Data Terrain Tiles (Mapzen Terrarium, Public Domain / CC0)",
    "   - Coastlines & Inland Lakes: Natural Earth 10m (Public Domain)",
    "",
  ];
  if (project.media.length > 0) {
    lines.push("2. 历史老照片与画中画素材：");
    for (const m of project.media) {
      lines.push(
        `   - ${m.caption || m.id} | 许可: ${m.license || "Public domain"}${m.sourceUrl ? ` | 来源: ${m.sourceUrl}` : ""}`,
      );
    }
    lines.push("");
  }
  if (project.audio.bgm?.file) {
    lines.push("3. 背景音乐（BGM）：");
    lines.push(`   - ${project.audio.bgm.file}（请确认保留原作者 CC-BY 署名要求）`);
    lines.push("");
  }
  lines.push("由 MapPie Studio (MIT License) 生成。");
  return lines.join("\n");
}
