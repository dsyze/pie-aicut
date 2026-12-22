import { PORTRAIT_LAYOUT_DEFAULTS, type PortraitLayout } from "@mappie/schema";
import { SlidersHorizontal, X } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n";

interface PortraitLayoutSettingsProps {
  layout: PortraitLayout | undefined;
  sceneId: string;
  onChange: (layout: PortraitLayout | undefined) => void;
}

const FIELD = "min-w-0 rounded-md border border-white/10 bg-[#131314] px-2 py-1.5 text-xs text-[#e3e3e3] placeholder:text-[#8e918f] focus:border-[#a8c7fa] focus:outline-none";

export function PortraitLayoutSettings({ layout, sceneId, onChange }: PortraitLayoutSettingsProps) {
  const { t } = useI18n();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // Keep the panel out of the stage's clipping and transform context.
  useLayoutEffect(() => {
    if (!open || !trigger.current || !panel.current) return;
    const button = trigger.current;
    const menu = panel.current;
    const position = () => {
      const anchor = button.getBoundingClientRect();
      const top = anchor.bottom + 8;
      menu.style.left = `${Math.max(8, Math.min(anchor.right, window.innerWidth - 8) - menu.offsetWidth)}px`;
      menu.style.top = `${top}px`;
      menu.style.maxHeight = `${window.innerHeight - top - 8}px`;
    };
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !button.contains(e.target) && !menu.contains(e.target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.stopPropagation();
      setOpen(false);
      button.focus();
    };
    position();
    menu.focus();
    window.addEventListener("resize", position);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const name = t("竖屏布局", "Portrait layout");
  const settings = { ...PORTRAIT_LAYOUT_DEFAULTS, ...layout };
  const patch = (values: PortraitLayout) => onChange({ ...layout, ...values });
  const hasLabel = Object.hasOwn(layout?.sceneLabels ?? {}, sceneId);
  const changeSceneLabel = (value: string | undefined) => {
    const sceneLabels = { ...layout?.sceneLabels };
    if (value === undefined) delete sceneLabels[sceneId];
    else sceneLabels[sceneId] = value;
    patch({ sceneLabels: Object.keys(sceneLabels).length ? sceneLabels : undefined });
  };

  const rows = [
    [t("标题", "Title"), "titleY", "titleSize"],
    [t("画面", "Frame"), "contentY", null],
    [t("标签", "Label"), "labelY", "labelSize"],
    [t("字幕", "Captions"), "captionY", "captionSize"],
  ] as const;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={name}
        aria-label={name}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        data-testid="btn-portrait-layout"
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-white/10 ${open || layout ? "text-[#a8c7fa]" : "text-[#c4c7c5]"}`}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && createPortal(
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={name}
          tabIndex={-1}
          data-testid="portrait-layout-settings"
          className="fixed z-[80] w-[min(320px,calc(100vw-16px))] space-y-3 overflow-y-auto rounded-2xl border border-white/10 bg-[#1e1f20] p-4 text-left text-xs font-normal text-[#c4c7c5] shadow-2xl outline-none"
        >
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#e3e3e3]">
              {name} <span className="text-[11px] font-medium text-[#a8c7fa]">9:16</span>
            </h3>
            <button
              type="button"
              aria-label={t("关闭", "Close")}
              className="rounded-full p-1 hover:bg-white/10"
              onClick={() => { setOpen(false); trigger.current?.focus(); }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2">
            <label className="grid gap-1">
              {t("顶部标题", "Headline")}
              <input
                className={FIELD}
                data-testid="portrait-title"
                value={settings.title}
                placeholder={t("留空不显示", "Leave blank to hide")}
                onChange={(e) => patch({ title: e.currentTarget.value })}
              />
            </label>
            <label className="grid gap-1">
              {t("通用标签", "Default label")}
              <input
                className={FIELD}
                data-testid="portrait-label"
                value={settings.label}
                placeholder={t("所有场景共用", "Shared across scenes")}
                onChange={(e) => patch({ label: e.currentTarget.value })}
              />
            </label>
            {sceneId && (
              <div className="grid gap-1">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={`${id}-scene`} className="truncate" title={sceneId}>
                    {t("本场标签", "Scene label")} · {sceneId}
                  </label>
                  <label className="flex shrink-0 items-center gap-1 text-[11px]">
                    <input
                      type="checkbox"
                      className="accent-[#a8c7fa]"
                      checked={!hasLabel}
                      onChange={(e) => changeSceneLabel(e.currentTarget.checked ? undefined : settings.label)}
                    />
                    {t("跟随通用", "Use default")}
                  </label>
                </div>
                <input
                  key={sceneId}
                  id={`${id}-scene`}
                  data-testid="portrait-scene-label"
                  className={FIELD}
                  value={hasLabel ? layout?.sceneLabels?.[sceneId] : settings.label}
                  placeholder={hasLabel ? t("本场不显示", "Hidden in this scene") : t("输入后只改本场", "Type to override this scene")}
                  onChange={(e) => changeSceneLabel(e.currentTarget.value)}
                />
              </div>
            )}
          </div>
          <div className="grid grid-cols-[auto_60px_1fr] items-center gap-x-2 gap-y-1.5 border-t border-white/10 pt-3">
            <span />
            <span className="text-[11px] text-[#9aa0a6]">{t("字号", "Size")} (px)</span>
            <span className="text-[11px] text-[#9aa0a6]">{t("垂直位置", "Vertical position")}</span>
            {rows.map(([label, y, size]) => (
              <div key={y} className="contents">
                <span>{label}</span>
                {size ? (
                  <SizeInput
                    label={t(`${label}字号`, `${label} size`)}
                    value={settings[size]}
                    onChange={(v) => patch({ [size]: v })}
                  />
                ) : <span className="text-center text-[#8e918f]">16:9</span>}
                <label className="flex items-center gap-1">
                  <input
                    type="range"
                    aria-label={t(`${label}垂直位置`, `${label} position`)}
                    data-testid={`portrait-${y}`}
                    min={y === "contentY" ? 16 : 0}
                    max={y === "contentY" ? 84 : 100}
                    step={0.1}
                    value={settings[y] * 100}
                    onChange={(e) => patch({ [y]: Math.round(e.currentTarget.valueAsNumber * 10) / 1000 })}
                    className="h-5 min-w-0 flex-1 cursor-pointer"
                  />
                  <span className="w-11 text-right text-[11px] tabular-nums text-[#a8c7fa]">
                    {Number((settings[y] * 100).toFixed(1))}%
                  </span>
                </label>
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
            <label className="flex items-center gap-1.5">
              <input
                type="color"
                className="h-6 w-8 cursor-pointer rounded border border-white/10 bg-transparent"
                value={settings.background}
                onChange={(e) => patch({ background: e.currentTarget.value })}
              />
              {t("背景色", "Background")}
            </label>
            <button
              type="button"
              className={`rounded-md px-2 py-1.5 hover:bg-white/10 ${layout ? "text-[#f28b82]" : "text-[#a8c7fa]"}`}
              onClick={() => onChange(layout ? undefined : {})}
            >
              {layout ? t("移除竖屏布局", "Remove layout") : t("启用默认布局", "Enable layout")}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

function SizeInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={8}
      max={256}
      className={FIELD}
      aria-label={label}
      value={draft ?? value}
      onChange={(e) => {
        setDraft(e.currentTarget.value);
        if (e.currentTarget.validity.valid && e.currentTarget.value !== "") onChange(e.currentTarget.valueAsNumber);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
