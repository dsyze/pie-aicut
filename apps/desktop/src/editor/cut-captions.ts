import type { CaptionCue, CaptionWord } from "@mappie/schema";

type TimedText = { text: string } & (
  | { start: number; end: number }
  | { startSec: number; endSec: number }
);

export type CutCaption = TimedText & { words?: TimedText[] };

function readRange(input: TimedText): CaptionWord | null {
  if (!input || typeof input.text !== "string") return null;
  const start = "start" in input ? input.start : input.startSec;
  const end = "end" in input ? input.end : input.endSec;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return { text: input.text.trim(), start, end };
}

/** ASR timestamps are in source seconds. Legacy start/end may be clip-relative. */
export function mapCutCaptions(
  cut: { captions?: CutCaption[]; captionTimeBase?: "source" | "clip" },
  inSec: number,
  outSec: number,
  durationSec: number,
  sourceToClip: (offset: number) => number,
): CaptionCue[] | string {
  const raw = cut.captions ?? [];
  if (!Array.isArray(raw)) return "captions 必须是数组";
  const basis = cut.captionTimeBase;
  if (basis !== undefined && basis !== "source" && basis !== "clip") {
    return "captionTimeBase 仅支持 source 或 clip";
  }
  const absolute = basis ? basis === "source" :
    raw.some((c) => c && typeof c === "object" && "startSec" in c) ||
    (inSec > 0.5 && raw.every((c) => (readRange(c)?.start ?? -Infinity) >= inSec - 0.5));
  const lo = absolute ? inSec : 0;
  const hi = absolute ? outSec : durationSec;
  const time = (t: number) => {
    const sec = absolute ? sourceToClip(t - inSec) : t;
    return Math.max(0, Math.min(durationSec, Number(sec.toFixed(3))));
  };
  const result: CaptionCue[] = [];
  for (const [i, input] of raw.entries()) {
    const cue = readRange(input);
    if (!cue) return `captions[${i}] 需要 text 和有效的 start/end 或 startSec/endSec`;
    if (!cue.text) continue;
    if (input.words != null && !Array.isArray(input.words)) return `captions[${i}].words 必须是数组`;
    const words: CaptionWord[] = [];
    let first = cue.start;
    let last = cue.end;
    for (const [j, w] of (input.words ?? []).entries()) {
      const word = readRange(w);
      if (!word) return `captions[${i}].words[${j}] 时间或文本无效`;
      if (!word.text || word.end <= lo || word.start >= hi) continue;
      first = Math.min(first, word.start);
      last = Math.max(last, word.end);
      words.push({ text: word.text, start: time(word.start), end: time(word.end) });
    }
    if (last <= lo || first >= hi) continue;
    const start = Math.min(Math.max(0, durationSec - 0.04), time(first));
    const end = Math.min(durationSec, Math.max(start + 0.04, time(last)));
    // Slice verbatim when ASR supplied an exact tokenization, preserving spaces and punctuation.
    let text = cue.text;
    if (input.words?.length && input.words.map((w) => w.text).join("").trim() === text) {
      text = input.words.filter((w) => {
        const range = readRange(w)!;
        return range.end > lo && range.start < hi;
      }).map((w) => w.text).join("").trim();
    }
    if (text) result.push({ text, start, end, ...(words.length ? { words } : {}) });
  }
  return result;
}
