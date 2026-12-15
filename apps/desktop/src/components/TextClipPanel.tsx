import { updateSpanText, type TextClip } from "@mappie/schema";
import { useEffect, useMemo, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Trash2, Type } from "lucide-react";
import { useI18n } from "../i18n";

const THEME_FONTS: Array<{ family: string; label: [string, string] }> = [
  { family: "theme-display", label: ["主题标题字体", "Theme display"] },
  { family: "theme-sans", label: ["主题黑体", "Theme sans"] },
  { family: "theme-serif", label: ["主题宋体", "Theme serif"] },
  { family: "theme-mono", label: ["主题等宽", "Theme mono"] },
];

/** Offered when installed; any other family can still be typed in. */
const COMMON_FONTS: Array<{ family: string; label: [string, string] }> = [
  { family: "Noto Serif SC", label: ["思源宋体", "Noto Serif SC"] },
  { family: "Noto Sans SC", label: ["思源黑体", "Noto Sans SC"] },
  { family: "YouSheBiaoTiHei", label: ["优设标题黑", "YouSheBiaoTiHei"] },
  { family: "Smiley Sans", label: ["得意黑", "Smiley Sans"] },
  { family: "LXGW WenKai", label: ["霞鹜文楷", "LXGW WenKai"] },
  { family: "Alibaba PuHuiTi", label: ["阿里巴巴普惠体", "Alibaba PuHuiTi"] },
  { family: "Microsoft YaHei", label: ["微软雅黑", "Microsoft YaHei"] },
  { family: "SimHei", label: ["黑体", "SimHei"] },
  { family: "SimSun", label: ["宋体", "SimSun"] },
  { family: "KaiTi", label: ["楷体", "KaiTi"] },
  { family: "FangSong", label: ["仿宋", "FangSong"] },
  { family: "STXingkai", label: ["华文行楷", "STXingkai"] },
  { family: "PingFang SC", label: ["苹方", "PingFang SC"] },
  { family: "Songti SC", label: ["宋体（苹果）", "Songti SC"] },
  { family: "Kaiti SC", label: ["楷体（苹果）", "Kaiti SC"] },
  { family: "Inter", label: ["Inter", "Inter"] },
  { family: "Bahnschrift", label: ["Bahnschrift", "Bahnschrift"] },
  { family: "Impact", label: ["Impact", "Impact"] },
  { family: "Georgia", label: ["Georgia", "Georgia"] },
  { family: "JetBrains Mono", label: ["JetBrains Mono", "JetBrains Mono"] },
];

const CUSTOM_FONT = "__custom__";

const INPUT = "w-full rounded border border-white/10 bg-[#0d1218] px-1.5 py-1 text-xs text-white";

interface TextClipPanelProps {
  clip: TextClip;
  /** Resolved start / end in scene seconds (anchors may be beats, keywords or percentages). */
  range: { from: number; to: number };
  sceneDurationSec: number;
  isFontInstalled: (family: string) => boolean;
  onChange: (patch: Partial<TextClip>) => void;
  onDelete: () => void;
}

export function TextClipPanel({ clip, range, sceneDurationSec, isFontInstalled, onChange, onDelete }: TextClipPanelProps) {
  const { t } = useI18n();
  return (
    <div data-testid="text-clip-panel" className="mb-4 space-y-2.5 rounded-lg border border-[#a8c7fa]/40 bg-[#151d28] p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-semibold text-[#a8c7fa]">
          <Type className="h-3.5 w-3.5" /> {t("文字", "Text")}
        </span>
        <button
          onClick={onDelete}
          title={t("删除文字", "Delete text")}
          className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-rose-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {clip.spans ? clip.spans.map((span, index) => (
        <label key={index} className="block space-y-1">
          <span className="text-[11px] text-[#94a3b8]">{t(`文字段 ${index + 1}`, `Span ${index + 1}`)}</span>
          <textarea
            data-testid={`text-clip-span-${index}`}
            value={span.text}
            rows={1}
            onChange={(e) => onChange(updateSpanText(clip.spans!, index, e.target.value))}
            className={`${INPUT} resize-y`}
          />
        </label>
      )) : <textarea
        data-testid="text-clip-content"
        value={clip.text}
        rows={2}
        onChange={(e) => onChange({ text: e.target.value })}
        className={`${INPUT} resize-y`}
      />}

      <FontField key={clip.fontFamily} family={clip.fontFamily} isInstalled={isFontInstalled} onChange={(fontFamily) => onChange({ fontFamily })} />
      {!isFontInstalled(clip.fontFamily) && (
        <div className="text-[11px] text-amber-300">
          {t("这台电脑没装这个字体，画面暂用默认字体", "This font is not installed; a default font is shown")}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <NumberField label={t("字号", "Size")} value={clip.fontSize} min={8} max={1000} step={2} onChange={(fontSize) => onChange({ fontSize })} />
        <NumberField label={t("粗细", "Weight")} value={clip.fontWeight} min={100} max={900} step={100} onChange={(v) => onChange({ fontWeight: Math.round(v) })} />
        <NumberField label={t("字距（字宽倍数）", "Spacing (em)")} value={clip.letterSpacing} min={-0.3} max={3} step={0.01} onChange={(letterSpacing) => onChange({ letterSpacing })} />
        <NumberField label={t("行高（倍数）", "Line height")} value={clip.lineHeight} min={0.5} max={4} step={0.05} onChange={(lineHeight) => onChange({ lineHeight })} />
        <NumberField label={t("横向位置 %", "X %")} value={clip.x * 100} min={-100} max={200} step={0.5} onChange={(v) => onChange({ x: v / 100 })} />
        <NumberField label={t("纵向位置 %", "Y %")} value={clip.y * 100} min={-100} max={200} step={0.5} onChange={(v) => onChange({ y: v / 100 })} />
        <NumberField label={t("开始（秒）", "Start (s)")} value={range.from} min={0} max={sceneDurationSec} step={0.1} onChange={(sec) => onChange({ from: { sec } })} />
        <NumberField label={t("结束（秒）", "End (s)")} value={range.to} min={0} max={sceneDurationSec} step={0.1} onChange={(sec) => onChange({ to: { sec } })} />
        <NumberField label={t("描边", "Stroke")} value={clip.strokeWidth} min={0} max={60} step={1} onChange={(strokeWidth) => onChange({ strokeWidth })} />
        <NumberField label={t("阴影", "Shadow")} value={clip.shadowBlur} min={0} max={200} step={2} onChange={(shadowBlur) => onChange({ shadowBlur })} />
      </div>

      <div className="flex items-center gap-2">
        {(["left", "center", "right"] as const).map((align) => {
          const Icon = { left: AlignLeft, center: AlignCenter, right: AlignRight }[align];
          return (
            <button
              key={align}
              onClick={() => onChange({ align })}
              className={`rounded p-1.5 ${clip.align === align ? "bg-[#a8c7fa]/25 text-[#a8c7fa]" : "text-[#94a3b8] hover:bg-white/10"}`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          );
        })}
        <ColorField label={t("文字色", "Text")} value={clip.color} onChange={(color) => onChange({ color })} />
        <ColorField label={t("描边色", "Stroke")} value={clip.strokeColor} onChange={(strokeColor) => onChange({ strokeColor })} />
      </div>
      <div className="text-[10px] text-[#94a3b8]">{t("在画面上直接拖动可移动文字", "Drag the text on the canvas to move it")}</div>
    </div>
  );
}

function FontField(props: { family: string; isInstalled: (family: string) => boolean; onChange: (family: string) => void }) {
  const { t } = useI18n();
  const { isInstalled } = props;
  const installed = useMemo(() => COMMON_FONTS.filter((f) => isInstalled(f.family)), [isInstalled]);
  const listed = [...THEME_FONTS, ...installed].some((f) => f.family === props.family);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState(props.family);
  const commit = () => {
    const family = draft.trim();
    setTyping(false);
    if (family && family !== props.family) props.onChange(family);
    else setDraft(props.family);
  };
  return (
    <div>
      <span className="mb-1 block text-[11px] text-[#94a3b8]">{t("字体", "Font")}</span>
      {typing ? (
        <input
          data-testid="text-clip-font-input"
          autoFocus
          value={draft}
          placeholder={t("输入字体名，回车确定", "Type a font name, then Enter")}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={INPUT}
        />
      ) : (
        <select
          data-testid="text-clip-font"
          value={props.family}
          onChange={(e) => (e.target.value === CUSTOM_FONT ? setTyping(true) : props.onChange(e.target.value))}
          className={INPUT}
        >
          {!listed && <option value={props.family}>{props.family}</option>}
          {installed.map((f) => (
            <option key={f.family} value={f.family} style={{ fontFamily: `"${f.family}"` }}>
              {t(...f.label)}
            </option>
          ))}
          {THEME_FONTS.map((f) => (
            <option key={f.family} value={f.family}>
              {t(...f.label)}
            </option>
          ))}
          <option value={CUSTOM_FONT}>{t("输入其他字体名…", "Type another font…")}</option>
        </select>
      )}
    </div>
  );
}

function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const { value, min, max } = props;
  // What is being typed stays as typed: clamping each keystroke would turn "150" into 850 (1 -> 8)
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => {
    setDraft((d) => (d !== null && Number(d).toFixed(3) !== value.toFixed(3) ? null : d));
  }, [value]);
  return (
    <label className="block">
      <span className="mb-0.5 block text-[10px] text-[#94a3b8]">{props.label}</span>
      <input
        type="number"
        value={draft ?? String(Number(value.toFixed(3)))}
        min={min}
        max={max}
        step={props.step}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = e.target.valueAsNumber;
          if (next >= min && next <= max) props.onChange(next);
        }}
        onBlur={(e) => {
          const next = e.target.valueAsNumber;
          if (next < min || next > max) props.onChange(Math.max(min, Math.min(max, next)));
          setDraft(null);
        }}
        className={INPUT}
      />
    </label>
  );
}

function ColorField(props: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex items-center gap-1 text-[10px] text-[#94a3b8]">
      <input
        type="color"
        value={props.value.startsWith("#") ? props.value.slice(0, 7) : "#ffffff"}
        onChange={(e) => props.onChange(e.target.value)}
        className="h-5 w-6 cursor-pointer rounded border border-white/10 bg-transparent"
      />
      {props.label}
    </label>
  );
}
