import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getCachedSfxWaveformPeaks,
  getSfxWaveformPeaks,
  sharedSfxPlayer,
} from "@mappie/engine";
import {
  BUILTIN_SFX_CATALOG,
  listSfxCategories,
  searchSfx,
  type CustomSfxRecord,
  type SfxCategory,
  type SfxPresetRecord,
  type SfxSource,
} from "@mappie/schema";
import {
  Check,
  Copy,
  FileAudio,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import {
  ALLOWED_LOCAL_SFX_EXTS,
  importLocalSfxFile,
  listLocalSfxRecords,
  removeLocalSfx,
  subscribeAssetsChanged,
} from "../editor/asset-manager";
import { resolveAssetStoreUrl } from "../editor/font-loader";
import { useI18n } from "../i18n";

type SfxBrowserItem = SfxPresetRecord | CustomSfxRecord;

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

const PLACEHOLDER_PEAKS = Array.from({ length: 34 }, (_, idx) =>
  Number((0.18 + 0.12 * Math.sin(idx * 0.65)).toFixed(3)),
);

// Non-blocking chunked scheduler so mounting 84 built-in DSP cards never stalls the UI thread
const builtinPeakQueue: Array<{ sfxId: string; onReady: (peaks: number[]) => void }> = [];
let builtinQueueScheduled = false;

function scheduleBuiltinWaveformPeaks(sfxId: string, onReady: (peaks: number[]) => void): () => void {
  const entry = { sfxId, onReady };
  builtinPeakQueue.push(entry);
  if (!builtinQueueScheduled) {
    builtinQueueScheduled = true;
    const drain = () => {
      const start = performance.now();
      let processed = 0;
      while (builtinPeakQueue.length > 0 && processed < 4 && performance.now() - start < 8) {
        const job = builtinPeakQueue.shift()!;
        job.onReady(getSfxWaveformPeaks(job.sfxId, 34));
        processed += 1;
      }
      if (builtinPeakQueue.length > 0) {
        window.setTimeout(drain, 0);
      } else {
        builtinQueueScheduled = false;
      }
    };
    window.setTimeout(drain, 0);
  }
  return () => {
    const idx = builtinPeakQueue.indexOf(entry);
    if (idx >= 0) builtinPeakQueue.splice(idx, 1);
  };
}

const WaveformBars = memo(function WaveformBars({
  sfxId,
  source,
  entry,
  active,
}: {
  sfxId: string;
  source: SfxSource;
  entry?: string;
  active: boolean;
}) {
  const [peaks, setPeaks] = useState<number[]>(() => {
    if (source === "builtin-dsp") {
      return getCachedSfxWaveformPeaks(sfxId, 34) ?? PLACEHOLDER_PEAKS;
    }
    return PLACEHOLDER_PEAKS;
  });

  useEffect(() => {
    if (source === "builtin-dsp") {
      const cached = getCachedSfxWaveformPeaks(sfxId, 34);
      if (cached) {
        setPeaks(cached);
        return;
      }
      let cancelled = false;
      const cancel = scheduleBuiltinWaveformPeaks(sfxId, (computed) => {
        if (!cancelled) setPeaks(computed);
      });
      return () => {
        cancelled = true;
        cancel();
      };
    }

    let cancelled = false;
    const url = resolveAssetStoreUrl(entry ? `${sfxId}/${entry}` : sfxId);
    void sharedSfxPlayer.getExternalWaveformPeaks(url, 34).then((p) => {
      if (!cancelled) setPeaks(p);
    });
    return () => {
      cancelled = true;
    };
  }, [sfxId, source, entry]);

  return (
    <div className="flex h-10 w-full items-center justify-between gap-[2px]" aria-hidden="true">
      {peaks.map((pk, idx) => (
        <span
          key={idx}
          className={`w-full rounded-full transition-colors ${
            active
              ? "bg-[#a8c7fa]"
              : source === "local-file"
                ? "bg-[#5f7d6e] group-hover:bg-[#81c995]"
                : "bg-[#5f6368] group-hover:bg-[#8ab4f8]"
          }`}
          style={{ height: `${Math.max(12, Math.round(pk * 100))}%` }}
        />
      ))}
    </div>
  );
});

export interface SfxBrowserProps {
  query: string;
  onQueryChange: (q: string) => void;
}

export function SfxBrowser({ query, onQueryChange }: SfxBrowserProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<"all" | SfxCategory>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | SfxSource>("all");
  const [localSfx, setLocalSfx] = useState<CustomSfxRecord[]>([]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SfxBrowserItem | null>(null);
  const [previewPitch, setPreviewPitch] = useState(1.0);
  const [previewVol, setPreviewVol] = useState(0.65);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Local SFX import state
  const [importOpen, setImportOpen] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [importName, setImportName] = useState("");
  const [importCategory, setImportCategory] = useState<SfxCategory>("foley");
  const [importTags, setImportTags] = useState("");
  const [importDesc, setImportDesc] = useState("");
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const flashStatus = useCallback((text: string, isError = false) => {
    setStatusMsg({ text, isError });
    window.setTimeout(() => {
      setStatusMsg((cur) => (cur?.text === text ? null : cur));
    }, 4500);
  }, []);

  const refreshLocalSfx = useCallback(async () => {
    try {
      const list = await listLocalSfxRecords();
      setLocalSfx(list);
    } catch {
      // Ignore transient disk scan errors
    }
  }, []);

  useEffect(() => {
    sharedSfxPlayer.setExternalUrlResolver(resolveAssetStoreUrl);
    void refreshLocalSfx();
    return subscribeAssetsChanged(() => {
      void refreshLocalSfx();
    });
  }, [refreshLocalSfx]);

  const categoryCounts = useMemo(() => {
    const map = new Map<SfxCategory, number>();
    for (const row of listSfxCategories(localSfx)) map.set(row.category, row.count);
    return map;
  }, [localSfx]);

  const filtered = useMemo(() => {
    const res = searchSfx({
      q: query,
      category: category === "all" ? undefined : category,
      source: sourceFilter,
      limit: 200,
      customSfx: localSfx,
    });
    const byId = new Map<string, SfxBrowserItem>([
      ...localSfx.map((s) => [s.id, s] as const),
      ...BUILTIN_SFX_CATALOG.map((s) => [s.id, s] as const),
    ]);
    return res.sfx.map((s) => byId.get(s.id)!).filter(Boolean);
  }, [query, category, sourceFilter, localSfx]);

  const triggerAudition = (item: SfxBrowserItem, pitch = 1.0, vol = item.defaultVolume) => {
    if (item.source === "local-file") {
      const url = resolveAssetStoreUrl(item.entry ? `${item.id}/${item.entry}` : item.id);
      sharedSfxPlayer.playUrl(url, { pitch, volume: vol });
    } else {
      sharedSfxPlayer.play(item.id, { pitch, volume: vol });
    }
    setPlayingId(item.id);
    window.setTimeout(
      () => setPlayingId((cur) => (cur === item.id ? null : cur)),
      Math.max(250, Math.min(4000, Math.round(item.durationSec * 1000) + 120)),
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

  const acceptFiles = (files: FileList | File[] | null) => {
    if (!files) return;
    const arr = Array.from(files);
    const valid = arr.filter((f) => {
      const ext = f.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
      return (ALLOWED_LOCAL_SFX_EXTS as readonly string[]).includes(ext);
    });
    if (valid.length === 0) {
      flashStatus(
        t(
          `请选择音频文件（支持 ${ALLOWED_LOCAL_SFX_EXTS.join(" / ")}）`,
          `Please choose audio files (${ALLOWED_LOCAL_SFX_EXTS.join(" / ")})`,
        ),
        true,
      );
      return;
    }
    setPendingFiles(valid);
    if (valid.length === 1) {
      setImportName(valid[0]!.name.replace(/\.[^/.]+$/, ""));
    } else {
      setImportName("");
    }
  };

  const handlePreviewPending = () => {
    const file = pendingFiles[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    sharedSfxPlayer.playUrl(url, { volume: 0.75 });
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handleImportSubmit = async () => {
    if (pendingFiles.length === 0 || importing) return;
    setImporting(true);
    try {
      const tags = importTags
        .split(/[\s,，、/|]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const imported: CustomSfxRecord[] = [];
      for (const file of pendingFiles) {
        const stem = file.name.replace(/\.[^/.]+$/, "");
        const res = await importLocalSfxFile(file, {
          name: pendingFiles.length === 1 && importName.trim() ? importName.trim() : stem,
          category: importCategory,
          description: importDesc.trim() || undefined,
          tags,
        });
        imported.push(res.sfx);
      }
      await refreshLocalSfx();
      setPendingFiles([]);
      setImportName("");
      setImportTags("");
      setImportDesc("");
      setImportOpen(false);
      if (imported.length === 1 && imported[0]) {
        setSelected(imported[0]);
        setPreviewPitch(1.0);
        setPreviewVol(imported[0].defaultVolume);
        triggerAudition(imported[0]);
        flashStatus(t(`已导入本地音效：${imported[0].name} (${imported[0].id})`, `Imported local SFX: ${imported[0].name}`));
      } else {
        flashStatus(t(`成功导入 ${imported.length} 条本地音效`, `Imported ${imported.length} local SFX files`));
      }
    } catch (err) {
      flashStatus(t(`导入失败：${String(err)}`, `Import failed: ${String(err)}`), true);
    } finally {
      setImporting(false);
    }
  };

  const handleRemoveLocal = async (item: CustomSfxRecord) => {
    try {
      await removeLocalSfx(item.assetId);
      if (selected?.id === item.id) {
        setSelected(null);
      }
      await refreshLocalSfx();
      flashStatus(t(`已移除本地音效：${item.name}`, `Removed local SFX: ${item.name}`));
    } catch (err) {
      flashStatus(t(`移除失败：${String(err)}`, `Remove failed: ${String(err)}`), true);
    }
  };

  const totalCount = BUILTIN_SFX_CATALOG.length + localSfx.length;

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
              {t("全部音效", "All SFX")} ({totalCount})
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

          <div className="flex flex-wrap items-center gap-2">
            {/* Source filter pills */}
            <div className="flex items-center rounded-full bg-[#131314] p-0.5 text-[11px]">
              {(
                [
                  ["all", t("全部", "All")],
                  ["builtin-dsp", t("内置 DSP", "Built-in")],
                  ["local-file", `${t("音频文件", "Audio files")} (${localSfx.length})`],
                ] as const
              ).map(([src, label]) => (
                <button
                  key={src}
                  type="button"
                  data-testid={`sfx-source-${src}`}
                  onClick={() => setSourceFilter(src)}
                  className={`rounded-full px-2.5 py-1 transition ${
                    sourceFilter === src
                      ? "bg-[#282a2c] font-medium text-[#e3e3e3]"
                      : "text-[#8e918f] hover:text-[#e3e3e3]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-2 left-3 h-3.5 w-3.5 text-[#8e918f]" />
              <input
                data-testid="sfx-search-input"
                value={query}
                onChange={(e) => onQueryChange(e.target.value)}
                placeholder={t("搜音效：转场 / 故障 / 敲黑板 / 拔剑 / whoosh...", "Search SFX: whoosh / glitch / knock / sword...")}
                className="w-60 rounded-full border border-white/[0.08] bg-[#131314] py-1.5 pr-7 pl-8 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa]"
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

            <button
              type="button"
              data-testid="btn-toggle-import-local-sfx"
              onClick={() => setImportOpen((v) => !v)}
              className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                importOpen
                  ? "bg-[#004a77] text-[#c2e7ff]"
                  : "bg-[#a8c7fa] text-[#062e6f] hover:bg-[#c2d9fc]"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("导入本地音效", "Import Audio")}
            </button>
          </div>
        </div>

        <p className="mt-2.5 text-[11px] text-[#8e918f]">
          {t(
            "84 组确定性 48kHz DSP 合成音效（含立体声房间混响 / FM 金属 / 物理建模，CC0-1.0）+ 支持导入本地 WAV/MP3/OGG/M4A 音效并自动加入 AI 检索与导出混音。",
            "84 deterministic 48kHz DSP sound effects (stereo room reverb, FM bell, Karplus-Strong physical modeling, CC0-1.0) + local WAV/MP3/OGG/M4A import.",
          )}
        </p>

        {statusMsg && (
          <div
            className={`mt-2.5 rounded-xl px-3 py-2 text-xs ${
              statusMsg.isError
                ? "bg-[#311817] text-[#f28b82]"
                : "bg-[#004a77]/35 text-[#c2e7ff]"
            }`}
          >
            {statusMsg.text}
          </div>
        )}
      </div>

      {/* Local SFX Import Drawer */}
      {importOpen && (
        <div
          data-testid="local-sfx-import-panel"
          className="rounded-2xl border border-[#a8c7fa]/30 bg-[#1e1f20] p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#e3e3e3]">
              <FileAudio className="h-4 w-4 text-[#a8c7fa]" />
              <span>
                {t(
                  "导入本地音频到跨项目音效库（存入 ~/.pie-aicut/assets/local/，支持 sfx_search 与时间轴混音）",
                  "Import local audio into reusable SFX library (~/.pie-aicut/assets/local/)",
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-full p-1 text-[#8e918f] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <input
            ref={fileInputRef}
            data-testid="input-local-sfx-file"
            type="file"
            multiple
            accept=".wav,.mp3,.ogg,.m4a,.flac,.webm,audio/*"
            onChange={(e) => {
              acceptFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />

          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              acceptFiles(e.dataTransfer.files);
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition ${
              dragOver
                ? "border-[#a8c7fa] bg-[#004a77]/25"
                : "border-white/[0.14] bg-[#131314] hover:border-[#a8c7fa]/60"
            }`}
          >
            <Upload className="h-5 w-5 text-[#a8c7fa]" />
            {pendingFiles.length === 0 ? (
              <>
                <span className="text-xs font-medium text-[#e3e3e3]">
                  {t("点击选择或拖拽音频文件到此处（支持批量）", "Click or drag & drop audio files here (batch supported)")}
                </span>
                <span className="text-[11px] text-[#8e918f]">
                  {t("支持 WAV / MP3 / OGG / M4A / FLAC / WEBM，单文件最大 20 MB", "WAV / MP3 / OGG / M4A / FLAC / WEBM, up to 20 MB each")}
                </span>
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[#c2e7ff]">
                <span>
                  {pendingFiles.length === 1
                    ? `${pendingFiles[0]!.name} (${(pendingFiles[0]!.size / 1024).toFixed(1)} KB)`
                    : t(`已选择 ${pendingFiles.length} 个音频文件`, `${pendingFiles.length} audio files selected`)}
                </span>
                {pendingFiles.length === 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePreviewPending();
                    }}
                    className="rounded-full bg-[#004a77] px-2.5 py-0.5 text-[11px] text-[#c2e7ff] hover:bg-[#00639b]"
                  >
                    {t("试听", "Preview")}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            {pendingFiles.length <= 1 && (
              <input
                data-testid="input-local-sfx-name"
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder={t("音效名称（如：现场热浪掌声）", "Display name (e.g. Crowd Applause)")}
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-4"
              />
            )}
            <select
              data-testid="select-local-sfx-category"
              value={importCategory}
              onChange={(e) => setImportCategory(e.target.value as SfxCategory)}
              className={`rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] outline-none focus:border-[#a8c7fa] ${
                pendingFiles.length <= 1 ? "sm:col-span-3" : "sm:col-span-4"
              }`}
            >
              {CATEGORY_ORDER.map((cat) => (
                <option key={cat} value={cat}>
                  {t(CATEGORY_LABELS[cat][0], CATEGORY_LABELS[cat][1])}
                </option>
              ))}
            </select>
            <input
              data-testid="input-local-sfx-tags"
              value={importTags}
              onChange={(e) => setImportTags(e.target.value)}
              placeholder={t("检索标签（空格或逗号分隔，如：掌声 欢呼）", "Search tags (space/comma separated)")}
              className={`rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] ${
                pendingFiles.length <= 1 ? "sm:col-span-5" : "sm:col-span-8"
              }`}
            />
            <input
              value={importDesc}
              onChange={(e) => setImportDesc(e.target.value)}
              placeholder={t("可选描述：适用场景与风格（AI 检索 sfx_search 时会参考）", "Optional usage note for AI sfx_search")}
              className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-9"
            />
            <button
              type="button"
              data-testid="btn-submit-local-sfx"
              onClick={() => void handleImportSubmit()}
              disabled={pendingFiles.length === 0 || importing}
              className="rounded-full bg-[#a8c7fa] px-4 py-2 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-35 sm:col-span-3"
            >
              {importing
                ? t("导入中...", "Importing...")
                : pendingFiles.length > 1
                  ? t(`批量导入 (${pendingFiles.length})`, `Import All (${pendingFiles.length})`)
                  : t("导入到音效库", "Import SFX")}
            </button>
          </div>
        </div>
      )}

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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-[#e3e3e3]">
                  {t(selected.name, selected.nameEn)}
                </span>
                {selected.source === "local-file" && (
                  <span className="rounded-full bg-[#173024] px-2 py-0.5 text-[10px] font-medium text-[#81c995]">
                    {selected.origin === "local" ? t("本地导入", "Local") : t("音效包", "SFX pack")}
                  </span>
                )}
                <code className="rounded bg-[#131314] px-2 py-0.5 font-mono text-[11px] text-[#a8c7fa]">
                  {selected.id}
                </code>
                <span className="text-[11px] text-[#8e918f]">{selected.durationSec.toFixed(2)}s</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-[#9aa0a6]">
                <label className="flex items-center gap-1.5">
                  <span>{t("音高/倍速", "Pitch")} {previewPitch.toFixed(2)}x</span>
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
          {sourceFilter === "local-file" && localSfx.length === 0
            ? t("还没有导入本地音效，点击右上角「导入本地音效」即可添加 WAV / MP3 / OGG。", "No local SFX imported yet. Click 'Import Audio' above to add WAV / MP3 / OGG files.")
            : t("没有匹配的音效，试试搜：转场、弹出、故障、敲黑板、拔剑、whoosh、glitch。", "No matching SFX. Try: whoosh, pop, glitch, knock, sword, chime.")}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const isPlaying = playingId === item.id;
            const isSelected = selected?.id === item.id;
            const isCopied = copiedKey === `tile:${item.id}`;
            const isLocal = item.source === "local-file";
            const extLabel = isLocal && item.entry ? item.entry.split(".").pop()?.toUpperCase() : null;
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
                    setPreviewPitch(1.0);
                    setPreviewVol(item.defaultVolume);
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
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-[#e3e3e3]">
                        {t(item.name, item.nameEn)}
                      </span>
                      {isLocal && (
                        <span className="shrink-0 rounded-full bg-[#173024] px-1.5 py-0.5 text-[10px] font-medium text-[#81c995]">
                          {extLabel || t("本地", "Local")}
                        </span>
                      )}
                      <span className="shrink-0 rounded-full bg-[#131314] px-2 py-0.5 font-mono text-[10px] text-[#9aa0a6]">
                        {item.durationSec.toFixed(2)}s
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9aa0a6]">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isLocal && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveLocal(item);
                        }}
                        title={t("移除本地音效", "Remove local SFX")}
                        className="flex h-7 w-7 items-center justify-center rounded-full bg-[#131314] text-[#8e918f] transition hover:bg-[#311817] hover:text-[#f28b82]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerAudition(item);
                      }}
                      title={t("试听", "Audition")}
                      className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                        isPlaying
                          ? "bg-[#a8c7fa] text-[#062e6f]"
                          : "bg-[#131314] text-[#c4c7c5] group-hover:bg-[#a8c7fa] group-hover:text-[#062e6f]"
                      }`}
                    >
                      <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-[#131314] px-3 py-2">
                  <WaveformBars
                    sfxId={item.id}
                    source={item.source}
                    entry={isLocal ? item.entry : undefined}
                    active={isPlaying || isSelected}
                  />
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
                    title={item.id}
                    className="flex max-w-[65%] items-center gap-1 rounded-full bg-[#131314] px-2.5 py-0.5 font-mono text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    <span className="truncate">{isCopied ? t("已复制", "Copied") : item.id}</span>
                    {isCopied ? (
                      <Check className="h-2.5 w-2.5 shrink-0 text-[#81c995]" />
                    ) : (
                      <Copy className="h-2.5 w-2.5 shrink-0 text-[#6e7275]" />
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
