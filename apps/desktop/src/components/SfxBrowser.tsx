import { useMemo, useState } from "react";
import { getSfxWaveformPeaks, sharedSfxPlayer } from "@mappie/engine";
import {
  BUILTIN_SFX_CATALOG,
  listSfxCategories,
  searchSfx,
  type SfxCategory,
  type SfxPresetRecord,
} from "@mappie/schema";
import { Check, Copy, Play, Search, Sparkles, Volume2, X } from "lucide-react";
import { useI18n } from "../i18n";

const CATEGORY_LABELS: Record<SfxCategory, [string, string]> = {
  transition: ["转场气势", "Transitions"],
  ui: ["动效 UI", "UI & Motion"],
  accent: ["强调提示", "Accents"],
  documentary: ["纪录片历史", "Documentary"],
  data: ["财经数据", "Data & Finance"],
  glitch: ["科技故障", "Tech & Glitch"],
  comedy: ["口播综艺", "Comedy & Vlog"],
  foley: ["拟音质感", "Foley & Texture"],
};

const CATEGORY_ORDER: SfxCategory[] = [
  "transition",
  "ui",
  "accent",
  "documentary",
  "data",
  "glitch",
  "comedy",
  "foley",
];

function WaveformBars({
  sfxId,
  active,
}: {
  sfxId: string;
  active: boolean;
}) {
  const peaks = useMemo(() => getSfxWaveformPeaks(sfxId, 34), [sfxId]);
  return (
    <div className="flex h-10 w-full items-center justify-between gap-[2px]" aria-hidden="true">
      {peaks.map((pk, idx) => (
        <span
          key={idx}
          className={`w-full rounded-full transition-colors ${
            active ? "bg-[#a8c7fa]" : "bg-[#5f6368] group-hover:bg-[#8ab4f8]"
          }`}
          style={{ height: `${Math.max(12, Math.round(pk * 100))}%` }}
        />
      ))}
    </div>
  );
}

export interface SfxBrowserProps {
  query: string;
  onQueryChange: (q: string) => void;
}

export function SfxBrowser({ query, onQueryChange }: SfxBrowserProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<"all" | SfxCategory>("all");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SfxPresetRecord | null>(null);
  const [previewPitch, setPreviewPitch] = useState(1.0);
  const [previewVol, setPreviewVol] = useState(0.65);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const map = new Map<SfxCategory, number>();
    for (const row of listSfxCategories()) map.set(row.category, row.count);
    return map;
  }, []);

  const filtered = useMemo(() => {
    const res = searchSfx({
      q: query,
      category: category === "all" ? undefined : category,
      limit: 200,
    });
    const byId = new Map(BUILTIN_SFX_CATALOG.map((s) => [s.id, s]));
    return res.sfx.map((s) => byId.get(s.id)!).filter(Boolean);
  }, [query, category]);

  const triggerAudition = (item: SfxPresetRecord, pitch = 1.0, vol = item.defaultVolume) => {
    sharedSfxPlayer.play(item.id, { pitch, volume: vol });
    setPlayingId(item.id);
    window.setTimeout(
      () => setPlayingId((cur) => (cur === item.id ? null : cur)),
      Math.max(250, Math.round(item.durationSec * 1000) + 100),
    );
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      setCopiedKey(null);
    }
  };

  return (
    <div data-testid="sfx-browser" className="flex flex-col gap-4">
      {/* Filter & Search Bar */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategory("all")}
              className={`rounded-full px-3 py-1 text-xs transition ${
                category === "all"
                  ? "bg-[#004a77] font-medium text-[#c2e7ff]"
                  : "bg-[#131314] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              }`}
            >
              {t("全部音效", "All SFX")} ({BUILTIN_SFX_CATALOG.length})
            </button>
            {CATEGORY_ORDER.map((cat) => {
              const cnt = categoryCounts.get(cat) ?? 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-full px-3 py-1 text-xs transition ${
                    category === cat
                      ? "bg-[#004a77] font-medium text-[#c2e7ff]"
                      : "bg-[#131314] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  }`}
                >
                  {t(CATEGORY_LABELS[cat][0], CATEGORY_LABELS[cat][1])}{" "}
                  <span className="opacity-65">{cnt}</span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-3 h-3.5 w-3.5 text-[#8e918f]" />
            <input
              data-testid="sfx-search-input"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={t("搜音效：转场 / 故障 / 敲黑板 / 拔剑 / whoosh...", "Search SFX: whoosh / glitch / knock / sword...")}
              className="w-64 rounded-full border border-white/[0.08] bg-[#131314] py-1.5 pr-7 pl-8 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa]"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange("")}
                className="absolute top-1.5 right-2 rounded-full p-0.5 text-[#8e918f] hover:text-[#e3e3e3]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <p className="mt-2.5 text-[11px] text-[#8e918f]">
          {t(
            "纯确定性 48kHz DSP 合成（CC0-1.0），零音频体积且预览与 FFmpeg 导出比特一致；点击任意卡片即可试听波形。",
            "Deterministic 48kHz procedural DSP synthesis (CC0-1.0) — zero binary bloat, identical in live preview & FFmpeg export. Click any card to audition.",
          )}
        </p>
      </div>

      {/* Selected SFX Tuning & Patch Bar */}
      {selected && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#a8c7fa]/30 bg-[#1e1f20] p-4">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => triggerAudition(selected, previewPitch, previewVol)}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#a8c7fa] text-[#062e6f] transition hover:bg-[#c2d9fc]"
              title={t("按当前音高和音量试听", "Audition with current pitch & volume")}
            >
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[#e3e3e3]">
                  {t(selected.name, selected.nameEn)}
                </span>
                <code className="rounded bg-[#131314] px-2 py-0.5 font-mono text-[11px] text-[#a8c7fa]">
                  {selected.id}
                </code>
                <span className="text-[11px] text-[#8e918f]">{selected.durationSec.toFixed(2)}s</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-[#9aa0a6]">
                <label className="flex items-center gap-1.5">
                  <span>{t("音高", "Pitch")} {previewPitch.toFixed(2)}x</span>
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={previewPitch}
                    onChange={(e) => setPreviewPitch(Number(e.target.value))}
                    className="w-24 accent-[#a8c7fa]"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>{Math.round(previewVol * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1.2}
                    step={0.05}
                    value={previewVol}
                    onChange={(e) => setPreviewVol(Number(e.target.value))}
                    className="w-24 accent-[#a8c7fa]"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(selected.id, `id:${selected.id}`)}
              className="flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-3.5 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
            >
              {copiedKey === `id:${selected.id}` ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === `id:${selected.id}` ? t("已复制 ID", "Copied ID") : t("复制音效 ID", "Copy ID")}
            </button>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  JSON.stringify(
                    {
                      op: "upsert_sfx_event",
                      sceneId: "S01",
                      event: {
                        id: `sfx_${selected.id.replace(/[^a-z0-9]/gi, "_")}`,
                        sfx: selected.id,
                        at: { pct: 0.25 },
                        volume: Number(previewVol.toFixed(2)),
                        pitch: Number(previewPitch.toFixed(2)),
                      },
                    },
                    null,
                    2,
                  ),
                  `patch:${selected.id}`,
                )
              }
              className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#131314] px-3 py-1.5 text-xs text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              {copiedKey === `patch:${selected.id}` ? (
                <Check className="h-3.5 w-3.5 text-[#81c995]" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-[#a8c7fa]" />
              )}
              {copiedKey === `patch:${selected.id}`
                ? t("已复制事件 Patch", "Copied Patch")
                : t("复制打点 Patch", "Copy SFX Patch")}
            </button>

            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded-full p-1.5 text-[#8e918f] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Waveform Cards Grid */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-10 text-center text-xs text-[#8e918f]">
          {t("没有匹配的音效，试试搜：转场、弹出、故障、敲黑板、拔剑、whoosh、glitch。", "No matching SFX. Try: whoosh, pop, glitch, knock, sword, chime.")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const isPlaying = playingId === item.id;
            const isSelected = selected?.id === item.id;
            const isCopied = copiedKey === `tile:${item.id}`;
            return (
              <div
                key={item.id}
                data-testid={`sfx-card-${item.id}`}
                onClick={() => {
                  setSelected(item);
                  setPreviewPitch(1.0);
                  setPreviewVol(item.defaultVolume);
                  triggerAudition(item);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected(item);
                    triggerAudition(item);
                  }
                }}
                className={`group flex cursor-pointer flex-col gap-3 rounded-2xl border p-4 transition ${
                  isSelected || isPlaying
                    ? "border-[#a8c7fa]/60 bg-[#004a77]/25"
                    : "border-white/[0.06] bg-[#1e1f20] hover:border-white/[0.16] hover:bg-[#242628]"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-[#e3e3e3]">
                        {t(item.name, item.nameEn)}
                      </span>
                      <span className="shrink-0 rounded-full bg-[#131314] px-2 py-0.5 font-mono text-[10px] text-[#9aa0a6]">
                        {item.durationSec.toFixed(2)}s
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9aa0a6]">
                      {item.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerAudition(item);
                    }}
                    title={t("试听", "Audition")}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                      isPlaying
                        ? "bg-[#a8c7fa] text-[#062e6f]"
                        : "bg-[#131314] text-[#c4c7c5] group-hover:bg-[#a8c7fa] group-hover:text-[#062e6f]"
                    }`}
                  >
                    <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                  </button>
                </div>

                <div className="rounded-xl bg-[#131314] px-3 py-2">
                  <WaveformBars sfxId={item.id} active={isPlaying || isSelected} />
                </div>

                <div className="flex items-center justify-between gap-2 text-[10px] text-[#8e918f]">
                  <span className="rounded-full bg-[#131314] px-2 py-0.5 text-[#c4c7c5]">
                    {t(CATEGORY_LABELS[item.category][0], CATEGORY_LABELS[item.category][1])}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void copyText(item.id, `tile:${item.id}`);
                    }}
                    className="flex items-center gap-1 rounded-full bg-[#131314] px-2.5 py-0.5 font-mono text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    <span>{isCopied ? t("已复制", "Copied") : item.id}</span>
                    {isCopied ? (
                      <Check className="h-2.5 w-2.5 text-[#81c995]" />
                    ) : (
                      <Copy className="h-2.5 w-2.5 text-[#6e7275]" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
