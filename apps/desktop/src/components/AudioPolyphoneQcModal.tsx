import { useMemo, useState } from "react";
import type { MappieProject } from "@mappie/schema";
import { Activity, AlertTriangle, CheckCircle2, Copy, FileAudio, ShieldCheck, X } from "lucide-react";
import { buildDesktopRuntimeIssue } from "../editor/environment-issues";
import { buildAttributionSummary, scanProjectPolyphones } from "../editor/polyphone-qc";
import { useI18n } from "../i18n";
import { analyzeAudioQc, isTauriRuntime, type AudioQcReport } from "../tauri-bridge";
import { EnvironmentNotice } from "./EnvironmentNotice";

interface AudioPolyphoneQcModalProps {
  project: MappieProject;
  onJumpToScene: (sceneId: string) => void;
  onClose: () => void;
}

export function AudioPolyphoneQcModal(props: AudioPolyphoneQcModalProps) {
  const { locale, t } = useI18n();
  const polyphoneHits = useMemo(() => scanProjectPolyphones(props.project), [props.project]);
  const attributionText = useMemo(() => buildAttributionSummary(props.project), [props.project]);
  const desktopRuntimeIssue = useMemo(
    () =>
      buildDesktopRuntimeIssue({
        featureNameZh: "本地音频 STFT 频谱扫描",
        featureNameEn: "Local audio STFT spectrum scanning",
        detailZh: "当前为浏览器预览模式；本地音频文件 STFT 频谱扫描在 Tauri 桌面端自动启用。",
        detailEn: "Web preview mode: local audio STFT scanning is enabled automatically in the Tauri desktop app.",
        locale,
      }),
    [locale],
  );
  const [audioPath, setAudioPath] = useState("");
  const [qcReport, setQcReport] = useState<AudioQcReport | null>(null);
  const [qcError, setQcError] = useState<string | null>(null);
  const [qcBusy, setQcBusy] = useState(false);
  const [copiedCredits, setCopiedCredits] = useState(false);

  const highCount = polyphoneHits.filter((h) => h.severity === "high").length;

  const handleRunAudioQc = async () => {
    if (!audioPath.trim()) return;
    setQcBusy(true);
    setQcError(null);
    setQcReport(null);
    try {
      const report = await analyzeAudioQc(audioPath.trim());
      setQcReport(report);
    } catch (err) {
      setQcError(err instanceof Error ? err.message : String(err));
    } finally {
      setQcBusy(false);
    }
  };

  const handleCopyCredits = async () => {
    try {
      await navigator.clipboard.writeText(attributionText);
      setCopiedCredits(true);
      setTimeout(() => setCopiedCredits(false), 1800);
    } catch {
      setCopiedCredits(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121923] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-4 w-4 text-[#e8c87a]" />
            <h2 className="text-sm font-bold text-white">
              {t("脚本多音字预检 · Rust STFT 哨音质检 · 合规署名", "Polyphone Check · Rust STFT Audio QC · Attribution")}
            </h2>
            <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] text-[#cbd5e1]">
              {t(`${polyphoneHits.length} 处多音字提示（高危 ${highCount}）`, `${polyphoneHits.length} alerts (${highCount} high)`)}
            </span>
          </div>
          <button
            onClick={props.onClose}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-12 gap-4 overflow-y-auto p-5">
          {/* Left: Polyphone Pre-flight Check */}
          <div className="col-span-7 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#e8c87a]">{t("1. 历史旁白多音字预检高亮", "1. Narration Polyphone Pre-flight")}</h3>
              <span className="text-[11px] text-[#94a3b8]">{t("点击任意条目直接定位至该场次", "Click any item to jump to its scene")}</span>
            </div>

            {polyphoneHits.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                {t("当前工程全部场次旁白未检出高风险历史多音字。", "No high-risk polyphones detected across scenes.")}
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {polyphoneHits.map((hit) => (
                  <button
                    key={hit.id}
                    onClick={() => {
                      props.onJumpToScene(hit.sceneId);
                      props.onClose();
                    }}
                    className="flex w-full flex-col gap-1 rounded-lg border border-white/10 bg-[#0d131c] p-3 text-left transition hover:border-[#e8c87a]/50 hover:bg-[#131d2b]"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[#3f9a8c]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#86d0c2]">
                          {hit.sceneId}
                        </span>
                        <span className="font-bold text-white">{hit.term}</span>
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          推荐 {hit.recommendedPinyin}
                        </span>
                        <span className="font-mono text-[10px] text-[#f87171] line-through">
                          {hit.wrongPinyin}
                        </span>
                      </div>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          hit.severity === "high"
                            ? "bg-red-500/20 text-red-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {hit.severity === "high" ? "高危" : "注意"}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#cbd5e1]">{hit.context}</div>
                    <div className="text-[10px] text-[#94a3b8]">{hit.reason}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Rust STFT Whistle Detector + Compliance Credits */}
          <div className="col-span-5 flex flex-col gap-4">
            <div className="flex flex-col gap-2 rounded-lg border border-white/10 bg-[#0d131c] p-3.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#e8c87a]">
                <Activity className="h-3.5 w-3.5" /> {t("2. Rust STFT 旁白哨音质检（1.2–2.2 kHz）", "2. Rust STFT Whistle QC (1.2–2.2 kHz)")}
              </div>
              <p className="text-[11px] text-[#94a3b8]">
                {t(
                  "使用内置纯 Rust `rustfft` + `symphonia` 扫描 TTS/录音中的窄带尖啸伪影（零 Python 依赖）。",
                  "Scans voiceover audio for narrow-band whistle artifacts via pure Rust `rustfft` + `symphonia`.",
                )}
              </p>
              <div className="flex gap-2">
                <input
                  value={audioPath}
                  onChange={(e) => setAudioPath(e.target.value)}
                  placeholder={t("输入本地音频绝对路径（.mp3 / .wav）", "Local audio file path (.mp3 / .wav)")}
                  className="flex-1 rounded border border-white/15 bg-[#090d14] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-[#3f9a8c]"
                />
                <button
                  onClick={() => void handleRunAudioQc()}
                  disabled={qcBusy || !audioPath.trim()}
                  className="flex items-center gap-1 rounded bg-[#3f9a8c] px-2.5 py-1.5 text-xs font-semibold text-[#0b1218] hover:bg-[#4eb3a3] disabled:opacity-40"
                >
                  <FileAudio className="h-3.5 w-3.5" /> {qcBusy ? t("分析中…", "Scanning…") : t("检测", "Scan")}
                </button>
              </div>
              {!isTauriRuntime() && (
                <EnvironmentNotice
                  variant="inline"
                  compact
                  issues={[desktopRuntimeIssue]}
                  testId="audio-qc-desktop-env-notice"
                />
              )}
              {qcError && (
                <div className="flex items-center gap-1.5 rounded bg-red-500/15 p-2 text-[11px] text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {qcError}
                </div>
              )}
              {qcReport && (
                <div className="rounded bg-white/5 p-2.5 text-[11px] text-[#cbd5e1]">
                  <div>
                    时长：{qcReport.durationSec.toFixed(2)}s · 采样率：{qcReport.sampleRate} Hz
                  </div>
                  {qcReport.whistles.length === 0 ? (
                    <div className="mt-1 text-emerald-300">未检测到 1.2–2.2 kHz 异常哨音尖峰。</div>
                  ) : (
                    <ul className="mt-1 list-disc pl-4 text-red-300">
                      {qcReport.whistles.map((w, i) => (
                        <li key={i}>
                          {w.startSec.toFixed(2)}s–{w.endSec.toFixed(2)}s（峰值 {w.peakHz} Hz，集中度 {(w.ratio * 100).toFixed(1)}%）
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col gap-2 rounded-lg border border-white/10 bg-[#0d131c] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#e8c87a]">{t("3. 合规署名与素材来源清单", "3. Attribution & Credits")}</span>
                <button
                  onClick={() => void handleCopyCredits()}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[11px] text-[#cbd5e1] hover:bg-white/15"
                >
                  <Copy className="h-3 w-3" /> {copiedCredits ? t("已复制", "Copied") : t("一键复制", "Copy")}
                </button>
              </div>
              <pre className="max-h-56 flex-1 overflow-auto rounded bg-[#090d14] p-2.5 font-mono text-[10px] leading-relaxed text-[#cbd5e1]">
                {attributionText}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
