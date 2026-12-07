import { Download, Image as ImageIcon, RefreshCw, X } from "lucide-react";
import type { CoverRenderItem } from "../editor/types";
import { useI18n } from "../i18n";

interface CoverExportModalProps {
  projectId: string;
  covers: CoverRenderItem[];
  onRegenerate: () => void;
  onClose: () => void;
}

function downloadDataUrl(url: string, filename: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

export function CoverExportModal(props: CoverExportModalProps) {
  const { t } = useI18n();
  const handleDownloadAll = () => {
    for (const cover of props.covers) {
      downloadDataUrl(cover.dataUrl, `${props.projectId}-cover-${cover.id.replace(":", "x")}.png`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121923] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ImageIcon className="h-4 w-4 text-[#e8c87a]" />
            <h2 className="text-sm font-bold text-white">
              {t("多比例高清封面套装（WebGPU 实时渲染）", "Multi-Aspect Cover Suite (Live WebGPU)")}
            </h2>
            <span className="rounded bg-[#3f9a8c]/20 px-2 py-0.5 font-mono text-[10px] text-[#86d0c2]">
              16:9 · 4:3 · 3:4 · 9:16
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={props.onRegenerate}
              className="flex items-center gap-1 rounded-md border border-white/15 bg-[#1a2433] px-2.5 py-1 text-xs text-[#cbd5e1] hover:bg-[#223044]"
            >
              <RefreshCw className="h-3.5 w-3.5" /> {t("重新渲染当前机位", "Re-render View")}
            </button>
            <button
              onClick={handleDownloadAll}
              className="flex items-center gap-1.5 rounded-md bg-[#3f9a8c] px-3 py-1 text-xs font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
            >
              <Download className="h-3.5 w-3.5" /> {t("一键导出全部 4 张 PNG", "Download All 4 PNGs")}
            </button>
            <button
              onClick={props.onClose}
              className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-2 gap-4 overflow-y-auto p-5">
          {props.covers.map((c) => (
            <div
              key={c.id}
              className="flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#0d1219]"
            >
              <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs">
                <div>
                  <span className="font-mono font-bold text-[#e8c87a]">{c.id}</span>
                  <span className="ml-2 text-[#cbd5e1]">{c.label}</span>
                  <span className="ml-2 text-[10px] text-[#94a3b8]">({c.platform})</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-[#86d0c2]">
                    {c.width}×{c.height}
                  </span>
                  <button
                    onClick={() =>
                      downloadDataUrl(c.dataUrl, `${props.projectId}-cover-${c.id.replace(":", "x")}.png`)
                    }
                    className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-white hover:bg-white/20"
                  >
                    {t("下载", "Download")}
                  </button>
                </div>
              </div>
              <div className="flex h-56 items-center justify-center bg-[#080b10] p-2">
                <img
                  src={c.dataUrl}
                  alt={c.label}
                  className="max-h-full max-w-full rounded border border-white/10 object-contain"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
