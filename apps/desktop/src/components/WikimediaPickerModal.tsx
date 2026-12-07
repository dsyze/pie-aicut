import { useEffect, useState } from "react";
import { ExternalLink, ImagePlus, Search, X } from "lucide-react";
import {
  CURATED_HISTORICAL_PHOTOS,
  searchWikimediaPhotos,
  type WikimediaPhotoResult,
} from "../editor/wikimedia-search";
import { useI18n } from "../i18n";
import { openExternalUrl } from "../tauri-bridge";

interface WikimediaPickerModalProps {
  activeSceneId: string;
  onAttachPhoto: (
    photo: WikimediaPhotoResult,
    position: "top-right" | "bottom-right" | "top-left",
  ) => void;
  onClose: () => void;
}

const QUICK_TAGS = ["武昌起义", "清帝退位", "孙中山", "Xinhai Revolution", "Qing Dynasty"];

export function WikimediaPickerModal(props: WikimediaPickerModalProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState<"top-right" | "bottom-right" | "top-left">("bottom-right");
  const [items, setItems] = useState<WikimediaPhotoResult[]>(CURATED_HISTORICAL_PHOTOS);
  const [source, setSource] = useState<"live" | "fallback">("fallback");
  const [note, setNote] = useState<string>(() =>
    t(
      "已展示精选公有领域历史档案，输入关键词可在线检索 Wikimedia Commons",
      "Showing curated public-domain archive; enter keywords to search Wikimedia Commons live",
    ),
  );
  const [loading, setLoading] = useState(false);

  const runSearch = async (q: string) => {
    setLoading(true);
    const res = await searchWikimediaPhotos(q, 12);
    setItems(res.items);
    setSource(res.source);
    setNote(res.note ?? `已从 Wikimedia Commons 检索到 ${res.items.length} 张可商用公有领域/CC 历史照片`);
    setLoading(false);
  };

  useEffect(() => {
    setItems(CURATED_HISTORICAL_PHOTOS);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121923] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ImagePlus className="h-4 w-4 text-[#e8c87a]" />
            <h2 className="text-sm font-bold text-white">
              {t("Wikimedia Commons 公有领域老照片图库", "Wikimedia Commons Public Domain Photos")}
            </h2>
            <span className="rounded bg-[#3f9a8c]/20 px-2 py-0.5 font-mono text-[10px] text-[#86d0c2]">
              {t(`插入至场次 ${props.activeSceneId}`, `Insert to ${props.activeSceneId}`)}
            </span>
          </div>
          <button
            onClick={props.onClose}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 border-b border-white/10 bg-[#0d131c] px-5 py-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94a3b8]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void runSearch(query);
                }}
                placeholder={t(
                  "输入历史事件/人物/文物中英文关键词，例如：Xinhai Revolution、武昌起义...",
                  "Search historical events, people, or artifacts (e.g. Xinhai Revolution)...",
                )}
                className="w-full rounded-md border border-white/15 bg-[#090d14] py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-[#3f9a8c]"
              />
            </div>
            <select
              value={position}
              onChange={(e) => setPosition(e.target.value as "top-right" | "bottom-right" | "top-left")}
              className="rounded-md border border-white/15 bg-[#090d14] px-2.5 py-1.5 text-xs text-[#cbd5e1]"
            >
              <option value="bottom-right">{t("画中画：右下角", "PiP: Bottom Right")}</option>
              <option value="top-right">{t("画中画：右上角", "PiP: Top Right")}</option>
              <option value="top-left">{t("画中画：左上角", "PiP: Top Left")}</option>
            </select>
            <button
              onClick={() => void runSearch(query)}
              disabled={loading}
              className="rounded-md bg-[#3f9a8c] px-3.5 py-1.5 text-xs font-semibold text-[#0b1218] hover:bg-[#4eb3a3] disabled:opacity-40"
            >
              {loading ? t("检索中…", "Searching…") : t("搜索图库", "Search")}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[#94a3b8]">{t("快捷检索：", "Quick tags:")}</span>
              {QUICK_TAGS.map((tag) => (
                <button
                  key={tag}
                  onClick={() => {
                    setQuery(tag);
                    void runSearch(tag);
                  }}
                  className="rounded bg-white/5 px-2 py-0.5 text-[#cbd5e1] hover:bg-white/10 hover:text-white"
                >
                  {tag}
                </button>
              ))}
            </div>
            <span className={source === "live" ? "text-emerald-300" : "text-[#e8c87a]/90"}>
              {note}
            </span>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-3 gap-4 overflow-y-auto p-5">
          {items.map((item) => (
            <div
              key={item.pageId}
              className="flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#0d131c]"
            >
              <div className="relative h-36 w-full overflow-hidden bg-black">
                <img
                  src={item.thumbUrl}
                  alt={item.title}
                  className="h-full w-full object-cover"
                />
                <span className="absolute left-2 top-2 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-[#e8c87a]">
                  {item.license}
                </span>
              </div>
              <div className="flex flex-1 flex-col justify-between gap-2 p-3">
                <div>
                  <div className="line-clamp-2 text-xs font-semibold text-white">{item.title}</div>
                  <div className="mt-1 line-clamp-1 text-[10px] text-[#94a3b8]">{item.author}</div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(item.sourceUrl)}
                    className="flex items-center gap-1 text-[10px] text-[#86d0c2] hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> {t("来源", "Source")}
                  </button>
                  <button
                    onClick={() => {
                      props.onAttachPhoto(item, position);
                      props.onClose();
                    }}
                    className="rounded bg-[#e8c87a] px-2.5 py-1 text-[11px] font-semibold text-[#0b1218] hover:bg-[#f2d68d]"
                  >
                    {t("插入画中画", "Insert PiP")}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
