import { useMemo, useState } from "react";
import {
  browseIcons,
  listIconCategories,
  type IconCategory,
  type IconRecord,
} from "@mappie/schema";
import { Check, Code2, Copy, Search, Sparkles, X } from "lucide-react";
import { useI18n } from "../i18n";

const CATEGORY_LABELS: Record<IconCategory, [string, string]> = {
  tech: ["科技 AI", "Tech & AI"],
  finance: ["财经数据", "Finance"],
  history: ["历史地理", "History & Map"],
  science: ["科学医疗", "Science"],
  media: ["媒体影音", "Media"],
  people: ["人物沟通", "People"],
  arrows: ["箭头流向", "Arrows"],
  shapes: ["形状徽章", "Shapes & Badges"],
  general: ["通用", "General"],
};

const CATEGORY_ORDER: IconCategory[] = [
  "tech",
  "finance",
  "history",
  "science",
  "media",
  "people",
  "arrows",
  "shapes",
  "general",
];

const STYLE_OPTIONS: Array<{ id: "all" | "stroke" | "fill"; label: [string, string] }> = [
  { id: "all", label: ["全部风格", "All Styles"] },
  { id: "stroke", label: ["线性 · Lucide", "Stroke · Lucide"] },
  { id: "fill", label: ["实心 · CC0", "Solid · CC0"] },
];

const PREVIEW_COLORS = ["#a8c7fa", "#e3e3e3", "#f6c945", "#81c995", "#f28b82", "#c58af9"];

function buildRawSvg(icon: IconRecord, color = "currentColor"): string {
  const pathTags = icon.paths.map((d) => `  <path d="${d}" />`).join("\n");
  if (icon.style === "fill") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${color}">\n${pathTags}\n</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">\n${pathTags}\n</svg>`;
}

function IconGlyph({
  icon,
  className = "h-6 w-6",
  color = "currentColor",
  strokeWidth = 1.9,
}: {
  icon: IconRecord;
  className?: string;
  color?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill={icon.style === "fill" ? color : "none"}
      stroke={icon.style === "stroke" ? color : "none"}
      strokeWidth={icon.style === "stroke" ? strokeWidth : undefined}
      strokeLinecap={icon.style === "stroke" ? "round" : undefined}
      strokeLinejoin={icon.style === "stroke" ? "round" : undefined}
      aria-hidden="true"
    >
      {icon.paths.map((d, idx) => (
        <path key={idx} d={d} />
      ))}
    </svg>
  );
}

export interface SvgIconsBrowserProps {
  query: string;
  onQueryChange: (q: string) => void;
}

export function SvgIconsBrowser({ query, onQueryChange }: SvgIconsBrowserProps) {
  const { t } = useI18n();
  const [category, setCategory] = useState<"all" | IconCategory>("all");
  const [style, setStyle] = useState<"all" | "stroke" | "fill">("all");
  const [pageSize, setPageSize] = useState(120);
  const [selected, setSelected] = useState<IconRecord | null>(null);
  const [previewColor, setPreviewColor] = useState(PREVIEW_COLORS[0]!);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const map = new Map<IconCategory, number>();
    for (const row of listIconCategories()) {
      map.set(row.category, row.count);
    }
    return map;
  }, []);

  const result = useMemo(
    () =>
      browseIcons({
        q: query,
        category: category === "all" ? undefined : category,
        style,
        offset: 0,
        limit: pageSize,
      }),
    [query, category, style, pageSize],
  );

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
    <div data-testid="svg-icons-browser" className="flex flex-col gap-4">
      {/* Sub-filter bar: Categories + Style + Search */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCategory("all");
                setPageSize(120);
              }}
              className={`rounded-full px-3 py-1 text-xs transition ${
                category === "all"
                  ? "bg-[#004a77] font-medium text-[#c2e7ff]"
                  : "bg-[#131314] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              }`}
            >
              {t("全部分类", "All")} ({result.totalCatalog})
            </button>
            {CATEGORY_ORDER.map((cat) => {
              const cnt = categoryCounts.get(cat) ?? 0;
              if (cnt === 0) return null;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setPageSize(120);
                  }}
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
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-full bg-[#131314] p-0.5">
              {STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setStyle(opt.id);
                    setPageSize(120);
                  }}
                  className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                    style === opt.id
                      ? "bg-[#282a2c] font-medium text-[#e3e3e3]"
                      : "text-[#8e918f] hover:text-[#e3e3e3]"
                  }`}
                >
                  {t(opt.label[0], opt.label[1])}
                </button>
              ))}
            </div>

            <span className="text-[11px] text-[#8e918f]">
              {t(
                `匹配 ${result.matched} 枚（点击图标可复制 ID 或查看详情）`,
                `${result.matched} matched (click any icon to copy ID or inspect)`,
              )}
            </span>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-3 h-3.5 w-3.5 text-[#8e918f]" />
            <input
              data-testid="svg-icons-search-input"
              value={query}
              onChange={(e) => {
                onQueryChange(e.target.value);
                setPageSize(120);
              }}
              placeholder={t("中英文搜图标：芯片 / 战争 / rocket...", "Search icons: cpu / arrow / star...")}
              className="w-64 rounded-full border border-white/[0.08] bg-[#131314] py-1.5 pr-7 pl-8 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa]"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange("")}
                className="absolute top-1.5 right-2 rounded-full p-0.5 text-[#8e918f] hover:text-[#e3e3e3]"
                title={t("清空搜索", "Clear search")}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Selected Icon Inspector Bar */}
      {selected && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#a8c7fa]/30 bg-[#1e1f20] p-4">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#131314]">
              <IconGlyph icon={selected} className="h-9 w-9" color={previewColor} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold text-[#e3e3e3]">{selected.id}</span>
                <span className="rounded-full bg-[#282a2c] px-2 py-0.5 text-[10px] text-[#c4c7c5]">
                  {selected.style === "fill" ? "CC0-1.0 · Solid" : "Lucide · ISC"}
                </span>
                <span className="rounded-full bg-[#131314] px-2 py-0.5 text-[10px] text-[#8e918f]">
                  {t(CATEGORY_LABELS[selected.category][0], CATEGORY_LABELS[selected.category][1])}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <span className="text-[11px] text-[#8e918f]">{t("预览色：", "Color:")}</span>
                {PREVIEW_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setPreviewColor(col)}
                    className={`h-4 w-4 rounded-full border transition ${
                      previewColor === col ? "scale-110 border-white" : "border-white/20"
                    }`}
                    style={{ backgroundColor: col }}
                    title={col}
                  />
                ))}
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
              {copiedKey === `id:${selected.id}` ? t("已复制 ID", "Copied ID") : t("复制图标 ID", "Copy ID")}
            </button>

            <button
              type="button"
              onClick={() => void copyText(buildRawSvg(selected, previewColor), `svg:${selected.id}`)}
              className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#131314] px-3 py-1.5 text-xs text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              {copiedKey === `svg:${selected.id}` ? (
                <Check className="h-3.5 w-3.5 text-[#81c995]" />
              ) : (
                <Code2 className="h-3.5 w-3.5" />
              )}
              {copiedKey === `svg:${selected.id}` ? t("已复制 SVG", "Copied SVG") : t("复制 SVG", "Copy SVG")}
            </button>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  JSON.stringify(
                    {
                      op: "upsert_icon_sticker",
                      sceneId: "S01",
                      sticker: {
                        id: `st_${selected.id.replace(/[^a-z0-9]/gi, "_")}`,
                        icon: selected.id,
                        x: 0.84,
                        y: 0.22,
                        size: 0.09,
                        color: previewColor,
                        bgShape: "circle",
                        bgColor: "theme-surface",
                        animation: "pop",
                        from: { pct: 0.1 },
                        to: { pct: 0.9 },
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
                ? t("已复制贴纸 JSON", "Copied Patch")
                : t("复制贴纸 Patch", "Copy Sticker Patch")}
            </button>

            <button
              type="button"
              onClick={() => setSelected(null)}
              className="rounded-full p-1.5 text-[#8e918f] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              title={t("关闭", "Close")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Icon Grid */}
      {result.icons.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-10 text-center text-xs text-[#8e918f]">
          {t("没有匹配的 SVG 图标，试试换个中英文关键词（如 芯片、火箭、警告、arrow）。", "No matching SVG icons. Try another keyword (e.g. cpu, rocket, star, arrow).")}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8">
            {result.icons.map((icon) => {
              const isSelected = selected?.id === icon.id;
              const isCopied = copiedKey === `tile:${icon.id}`;
              return (
                <button
                  key={icon.id}
                  type="button"
                  data-testid={`svg-icon-tile-${icon.id}`}
                  onClick={() => {
                    setSelected(icon);
                    void copyText(icon.id, `tile:${icon.id}`);
                  }}
                  title={`${icon.id} (${icon.license}) — ${t("点击复制 ID 并预览", "Click to copy ID & inspect")}`}
                  className={`group relative flex flex-col items-center justify-center gap-2 rounded-xl border px-2 py-3.5 transition ${
                    isSelected
                      ? "border-[#a8c7fa]/60 bg-[#004a77]/35 text-[#c2e7ff]"
                      : "border-white/[0.06] bg-[#1e1f20] text-[#e3e3e3] hover:border-white/[0.18] hover:bg-[#252729]"
                  }`}
                >
                  {icon.style === "fill" && (
                    <span className="absolute top-1.5 right-1.5 rounded bg-[#282a2c] px-1 py-0.2 text-[9px] font-medium text-[#f6c945]">
                      CC0
                    </span>
                  )}
                  <IconGlyph
                    icon={icon}
                    className="h-6 w-6 transition-transform group-hover:scale-110"
                    color={isSelected ? "#a8c7fa" : "currentColor"}
                  />
                  <span className="w-full truncate text-center font-mono text-[10px] text-[#9aa0a6] group-hover:text-[#e3e3e3]">
                    {isCopied ? t("已复制!", "Copied!") : icon.id}
                  </span>
                </button>
              );
            })}
          </div>

          {result.icons.length < result.matched && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setPageSize((n) => n + 120)}
                className="rounded-full border border-white/[0.1] bg-[#1e1f20] px-5 py-2 text-xs font-medium text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              >
                {t(
                  `加载更多（已显示 ${result.icons.length} / ${result.matched}）`,
                  `Load more (${result.icons.length} / ${result.matched})`,
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
