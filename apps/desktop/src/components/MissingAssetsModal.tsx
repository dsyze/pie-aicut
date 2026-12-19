import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Copy,
  FileAudio,
  FileImage,
  FolderOpen,
  FolderSearch,
  Map as MapIcon,
  Music,
  Package,
  RefreshCw,
  Sparkles,
  Video,
  X,
} from "lucide-react";
import type { MissingAssetEntry, ProjectAssetRefKind } from "../editor/missing-assets";
import { useI18n } from "../i18n";

export interface MissingAssetsModalProps {
  open: boolean;
  projectTitle: string;
  projectFilePath?: string;
  missing: MissingAssetEntry[];
  checking: boolean;
  inDesktop: boolean;
  onClose: () => void;
  onRecheck: () => void;
  onRelink: (item: MissingAssetEntry) => Promise<void>;
  onRevealParent: (path: string) => void;
  onOpenAssetsHub: () => void;
  onCopyAiPrompt: () => void;
  copiedAiPrompt: boolean;
}

const KIND_META: Record<
  ProjectAssetRefKind,
  { zh: string; en: string; Icon: typeof Video }
> = {
  video: { zh: "视频素材", en: "Video", Icon: Video },
  image: { zh: "图片素材", en: "Image", Icon: FileImage },
  scene3d: { zh: "3D 场景/模型", en: "3D Scene / Model", Icon: Box },
  voice: { zh: "场景旁白", en: "Voiceover", Icon: FileAudio },
  bgm: { zh: "背景音乐", en: "BGM", Icon: Music },
  sfx: { zh: "本地音效", en: "SFX", Icon: Sparkles },
  basemap: { zh: "地图底图", en: "Basemap", Icon: MapIcon },
};

export function MissingAssetsModal({
  open,
  projectTitle,
  projectFilePath,
  missing,
  checking,
  inDesktop,
  onClose,
  onRecheck,
  onRelink,
  onRevealParent,
  onOpenAssetsHub,
  onCopyAiPrompt,
  copiedAiPrompt,
}: MissingAssetsModalProps) {
  const { t } = useI18n();
  const [relinkingKey, setRelinkingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const handleRelinkClick = async (item: MissingAssetEntry) => {
    setRelinkingKey(item.key);
    try {
      await onRelink(item);
    } finally {
      setRelinkingKey((cur) => (cur === item.key ? null : cur));
    }
  };

  return (
    <div
      data-testid="missing-assets-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/[0.12] bg-[#1a1b1d] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-6 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                missing.length > 0
                  ? "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]"
                  : "border-white/[0.1] bg-[#202226] text-[#c4c7c5]"
              }`}
            >
              {missing.length > 0 ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <CheckCircle2 className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-[#f1f3f4]">
                  {missing.length > 0
                    ? t(`缺失 ${missing.length} 个工程资产`, `${missing.length} Missing Assets`)
                    : t("工程资产已全部就绪", "All Assets Available")}
                </h3>
                <span className="truncate rounded-full border border-white/[0.08] bg-[#131416] px-2 py-0.5 text-[11px] text-[#9aa0a6]">
                  {projectTitle}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#9aa0a6]">
                {missing.length > 0
                  ? t(
                      "以下引用文件未在磁盘找到，预览时可能黑屏或静音。点击「重新定位」会自动同步更新工程内所有相同引用。",
                      "These referenced files were not found on disk and may render blank or silent during playback. Relinking updates all matching references in the project.",
                    )
                  : t(
                      "所有引用的视频、图片、旁白、配乐与底图文件均已就绪。",
                      "All referenced video, image, voiceover, music, and basemap files are present.",
                    )}
              </p>
              {projectFilePath && (
                <div className="mt-1 truncate font-mono text-[10px] text-[#757a82]">
                  {projectFilePath}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
            aria-label={t("关闭", "Close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {missing.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#131416] px-6 py-10 text-center">
              <CheckCircle2 className="mb-2.5 h-8 w-8 text-[#a8c7fa]" />
              <div className="text-sm font-medium text-[#f1f3f4]">
                {t("所有缺失资产均已恢复", "No missing assets remaining")}
              </div>
              <p className="mt-1 text-xs text-[#9aa0a6]">
                {t("画布渲染与音频音轨已同步刷新。", "Canvas layers and audio tracks have been reloaded.")}
              </p>
            </div>
          ) : (
            missing.map((item, idx) => {
              const meta = KIND_META[item.kind];
              const KindIcon = meta.Icon;
              const isRelinking = relinkingKey === item.key;
              const diskPathCandidate =
                item.resolvedPath || (item.checkMode === "disk" && !item.rawPath.startsWith("asset://") ? item.checkTarget : null);

              return (
                <div
                  key={item.key}
                  data-testid={`missing-asset-row-${idx}`}
                  className="rounded-2xl border border-white/[0.08] bg-[#131416] p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#f28b82]/35 bg-[#311817]/75 px-2 py-0.5 text-[10px] font-medium text-[#f6d6d3]">
                          <KindIcon className="h-3 w-3 text-[#f28b82]" />
                          {t(meta.zh, meta.en)}
                        </span>
                        {item.sceneIds.length > 0 && (
                          <span className="rounded-full border border-white/[0.08] bg-[#1b1c1e] px-2 py-0.5 font-mono text-[10px] text-[#c4c7c5]">
                            {t("场景", "Scenes")}: {item.sceneIds.join(", ")}
                          </span>
                        )}
                        {item.officialAssetId && (
                          <span className="rounded-full border border-[#fdd663]/30 bg-[#2b220d] px-2 py-0.5 font-mono text-[10px] text-[#fdd663]">
                            {t("官方资产", "Official")}: {item.officialAssetId}
                          </span>
                        )}
                      </div>

                      <div className="break-all font-mono text-xs text-[#f1f3f4]">
                        {item.rawPath}
                      </div>

                      {item.resolvedPath && item.resolvedPath !== item.rawPath && (
                        <div className="break-all font-mono text-[10px] text-[#8e918f]">
                          {t("解析路径", "Resolved")}: {item.resolvedPath}
                        </div>
                      )}
                      {!item.resolvedPath &&
                        item.checkTarget !== item.rawPath && (
                          <div className="break-all font-mono text-[10px] text-[#8e918f]">
                            {t("检测目标", "Checked")}: {item.checkTarget}
                          </div>
                        )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {inDesktop && (
                        <button
                          type="button"
                          data-testid={`btn-relink-asset-${idx}`}
                          disabled={isRelinking}
                          onClick={() => void handleRelinkClick(item)}
                          className="inline-flex items-center gap-1 rounded-full bg-[#a8c7fa] px-3 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-50"
                        >
                          <FolderSearch className="h-3 w-3" />
                          <span>
                            {isRelinking ? t("选择中...", "Choosing...") : t("重新定位", "Relink")}
                          </span>
                        </button>
                      )}
                      {inDesktop && diskPathCandidate && (
                        <button
                          type="button"
                          onClick={() => onRevealParent(diskPathCandidate)}
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:text-white"
                          title={diskPathCandidate}
                        >
                          <FolderOpen className="h-3 w-3" />
                          <span>{t("所在目录", "Folder")}</span>
                        </button>
                      )}
                      {item.officialAssetId && (
                        <button
                          type="button"
                          onClick={onOpenAssetsHub}
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:text-white"
                        >
                          <Package className="h-3 w-3" />
                          <span>{t("去资产库", "Assets Hub")}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="btn-recheck-missing-assets"
              disabled={checking}
              onClick={onRecheck}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#202226] px-3.5 py-1.5 text-xs text-[#e3e3e3] transition hover:bg-[#2a2d33] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
              <span>{checking ? t("检测中...", "Checking...") : t("重新检测", "Re-check")}</span>
            </button>

            {missing.length > 0 && (
              <button
                type="button"
                data-testid="btn-copy-missing-assets-ai"
                onClick={onCopyAiPrompt}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#202226] px-3.5 py-1.5 text-xs text-[#e3e3e3] transition hover:bg-[#2a2d33]"
              >
                {copiedAiPrompt ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#a8c7fa]" />
                    <span>{t("已复制修复提示词", "Copied Prompt")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>{t("复制给 AI 修复", "Copy for AI Fix")}</span>
                  </>
                )}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#24262a] px-4 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:bg-[#2e3137]"
          >
            {t("关闭", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
}
