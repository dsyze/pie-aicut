import { useRef, useState } from "react";
import { X } from "lucide-react";
import { clampRegionBox, type RegionBox } from "../editor/review-notes";
import { useI18n } from "../i18n";

export interface RegionDisplayOverlay {
  box: RegionBox;
  stroke: string;
  fill: string;
  label: string;
}

interface ReviewRegionOverlayProps {
  isDrawing: boolean;
  editableBox: RegionBox | null;
  editableLabel?: string;
  displayOverlay: RegionDisplayOverlay | null;
  onFinishDraw: (box: RegionBox) => void;
  onCancelDraw: () => void;
  onChangeEditableBox: (box: RegionBox) => void;
}

type HandleMode = "move" | "nw" | "ne" | "sw" | "se";

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function PillLabel({
  label,
  color,
  flipInside,
}: {
  label: string;
  color: string;
  flipInside: boolean;
}) {
  return (
    <span
      style={{
        backgroundColor: "#131314",
        borderColor: color,
        color,
      }}
      className={`pointer-events-none absolute left-0 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold leading-tight shadow-md ${
        flipInside ? "top-1 left-1" : "-top-6"
      }`}
    >
      {label}
    </span>
  );
}

export function ReviewRegionOverlay({
  isDrawing,
  editableBox,
  editableLabel,
  displayOverlay,
  onFinishDraw,
  onCancelDraw,
  onChangeEditableBox,
}: ReviewRegionOverlayProps) {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [drawStart, setDrawStart] = useState<[number, number] | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<[number, number] | null>(null);

  const editSessionRef = useRef<{
    mode: HandleMode;
    startClientX: number;
    startClientY: number;
    startBox: RegionBox;
  } | null>(null);

  if (!isDrawing && !editableBox && !displayOverlay) {
    return null;
  }

  const getNormalizedPoint = (clientX: number, clientY: number): [number, number] | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return [
      clamp01((clientX - rect.left) / rect.width),
      clamp01((clientY - rect.top) / rect.height),
    ];
  };

  const liveDrawBox: RegionBox | null =
    isDrawing && drawStart && drawCurrent
      ? clampRegionBox([
          Math.min(drawStart[0], drawCurrent[0]),
          Math.min(drawStart[1], drawCurrent[1]),
          Math.max(0.01, Math.abs(drawCurrent[0] - drawStart[0])),
          Math.max(0.01, Math.abs(drawCurrent[1] - drawStart[1])),
        ])
      : null;

  const stopMouseBubble = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  if (isDrawing) {
    return (
      <div
        ref={containerRef}
        data-testid="review-region-draw-layer"
        onMouseDown={stopMouseBubble}
        onMouseUp={stopMouseBubble}
        onClick={stopMouseBubble}
        onDoubleClick={stopMouseBubble}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          const pt = getNormalizedPoint(e.clientX, e.clientY);
          if (!pt) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrawStart(pt);
          setDrawCurrent(pt);
        }}
        onPointerMove={(e) => {
          if (!drawStart) return;
          const pt = getNormalizedPoint(e.clientX, e.clientY);
          if (pt) setDrawCurrent(pt);
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          if (!drawStart || !drawCurrent) {
            setDrawStart(null);
            setDrawCurrent(null);
            return;
          }
          const dx = Math.abs(drawCurrent[0] - drawStart[0]);
          const dy = Math.abs(drawCurrent[1] - drawStart[1]);
          setDrawStart(null);
          setDrawCurrent(null);
          if (Math.max(dx, dy) < 0.012) return;
          const finalized = clampRegionBox([
            Math.min(drawStart[0], drawCurrent[0]),
            Math.min(drawStart[1], drawCurrent[1]),
            Math.max(0.02, dx),
            Math.max(0.02, dy),
          ]);
          onFinishDraw(finalized);
        }}
        onPointerCancel={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setDrawStart(null);
          setDrawCurrent(null);
        }}
        className="absolute inset-0 z-20 cursor-crosshair bg-black/15 select-none touch-none"
      >
        {/* Top guidance bar */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#f28b82]/40 bg-[#131314]/90 px-3.5 py-1 text-[11px] text-[#e3e3e3] shadow-xl backdrop-blur"
        >
          <span className="h-2 w-2 rounded-full bg-[#f28b82]" />
          <span>{t("拖拽鼠标框选问题区域 · 按 Esc 取消", "Drag to highlight an issue region · Esc to cancel")}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCancelDraw();
            }}
            className="ml-1 flex items-center gap-0.5 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-[#f28b82] transition hover:bg-white/20"
          >
            <X className="h-2.5 w-2.5" />
            {t("取消", "Cancel")}
          </button>
        </div>

        {liveDrawBox && (
          <div
            style={{
              left: `${liveDrawBox[0] * 100}%`,
              top: `${liveDrawBox[1] * 100}%`,
              width: `${liveDrawBox[2] * 100}%`,
              height: `${liveDrawBox[3] * 100}%`,
              borderColor: "#f28b82",
              backgroundColor: "rgba(242, 139, 130, 0.16)",
            }}
            className="pointer-events-none absolute rounded-sm border-2 border-dashed"
          >
            <PillLabel
              label={t("松开完成画布圈选", "Release to apply region")}
              color="#f28b82"
              flipInside={liveDrawBox[1] < 0.08}
            />
          </div>
        )}
      </div>
    );
  }

  if (editableBox) {
    const startHandleEdit = (mode: HandleMode, e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      editSessionRef.current = {
        mode,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startBox: editableBox,
      };
    };

    const moveHandleEdit = (e: React.PointerEvent<HTMLElement>) => {
      const session = editSessionRef.current;
      const el = containerRef.current;
      if (!session || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dx = (e.clientX - session.startClientX) / rect.width;
      const dy = (e.clientY - session.startClientY) / rect.height;
      const [x0, y0, w0, h0] = session.startBox;
      const minSize = 0.02;

      if (session.mode === "move") {
        const nx = Math.max(0, Math.min(1 - w0, x0 + dx));
        const ny = Math.max(0, Math.min(1 - h0, y0 + dy));
        onChangeEditableBox(clampRegionBox([nx, ny, w0, h0]));
        return;
      }

      const right0 = x0 + w0;
      const bottom0 = y0 + h0;
      let nx = x0;
      let ny = y0;
      let nw = w0;
      let nh = h0;

      if (session.mode === "nw") {
        nx = Math.max(0, Math.min(right0 - minSize, x0 + dx));
        ny = Math.max(0, Math.min(bottom0 - minSize, y0 + dy));
        nw = right0 - nx;
        nh = bottom0 - ny;
      } else if (session.mode === "ne") {
        const right = Math.min(1, Math.max(x0 + minSize, right0 + dx));
        ny = Math.max(0, Math.min(bottom0 - minSize, y0 + dy));
        nw = right - x0;
        nh = bottom0 - ny;
      } else if (session.mode === "sw") {
        nx = Math.max(0, Math.min(right0 - minSize, x0 + dx));
        const bottom = Math.min(1, Math.max(y0 + minSize, bottom0 + dy));
        nw = right0 - nx;
        nh = bottom - y0;
      } else if (session.mode === "se") {
        const right = Math.min(1, Math.max(x0 + minSize, right0 + dx));
        const bottom = Math.min(1, Math.max(y0 + minSize, bottom0 + dy));
        nw = right - x0;
        nh = bottom - y0;
      }

      onChangeEditableBox(clampRegionBox([nx, ny, nw, nh]));
    };

    const endHandleEdit = (e: React.PointerEvent<HTMLElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      editSessionRef.current = null;
    };

    const cornerClass =
      "absolute h-2.5 w-2.5 rounded-full border border-[#131314] bg-[#fdd663] shadow";

    return (
      <div
        ref={containerRef}
        data-testid="review-region-edit-layer"
        className="pointer-events-none absolute inset-0 z-20 select-none"
      >
        <div
          onMouseDown={stopMouseBubble}
          onMouseUp={stopMouseBubble}
          onClick={stopMouseBubble}
          onDoubleClick={stopMouseBubble}
          onPointerDown={(e) => startHandleEdit("move", e)}
          onPointerMove={moveHandleEdit}
          onPointerUp={endHandleEdit}
          onPointerCancel={endHandleEdit}
          style={{
            left: `${editableBox[0] * 100}%`,
            top: `${editableBox[1] * 100}%`,
            width: `${editableBox[2] * 100}%`,
            height: `${editableBox[3] * 100}%`,
            borderColor: "#fdd663",
            backgroundColor: "rgba(253, 214, 99, 0.14)",
          }}
          className="pointer-events-auto absolute cursor-move rounded-sm border-2 border-dashed touch-none"
        >
          <PillLabel
            label={editableLabel ?? t("待保存问题区域（可拖拽调整）", "Draft region (drag to adjust)")}
            color="#fdd663"
            flipInside={editableBox[1] < 0.08}
          />
          <div
            onPointerDown={(e) => startHandleEdit("nw", e)}
            onPointerMove={moveHandleEdit}
            onPointerUp={endHandleEdit}
            onPointerCancel={endHandleEdit}
            className={`${cornerClass} -top-1.5 -left-1.5 cursor-nwse-resize`}
          />
          <div
            onPointerDown={(e) => startHandleEdit("ne", e)}
            onPointerMove={moveHandleEdit}
            onPointerUp={endHandleEdit}
            onPointerCancel={endHandleEdit}
            className={`${cornerClass} -top-1.5 -right-1.5 cursor-nesw-resize`}
          />
          <div
            onPointerDown={(e) => startHandleEdit("sw", e)}
            onPointerMove={moveHandleEdit}
            onPointerUp={endHandleEdit}
            onPointerCancel={endHandleEdit}
            className={`${cornerClass} -bottom-1.5 -left-1.5 cursor-nesw-resize`}
          />
          <div
            onPointerDown={(e) => startHandleEdit("se", e)}
            onPointerMove={moveHandleEdit}
            onPointerUp={endHandleEdit}
            onPointerCancel={endHandleEdit}
            className={`${cornerClass} -right-1.5 -bottom-1.5 cursor-nwse-resize`}
          />
        </div>
      </div>
    );
  }

  if (displayOverlay) {
    const { box, stroke, fill, label } = displayOverlay;
    return (
      <div
        ref={containerRef}
        data-testid="review-region-display-layer"
        className="pointer-events-none absolute inset-0 z-20 select-none"
      >
        <div
          style={{
            left: `${box[0] * 100}%`,
            top: `${box[1] * 100}%`,
            width: `${box[2] * 100}%`,
            height: `${box[3] * 100}%`,
            borderColor: stroke,
            backgroundColor: fill,
          }}
          className="absolute rounded-sm border-2 border-dashed transition-all duration-100"
        >
          <PillLabel label={label} color={stroke} flipInside={box[1] < 0.08} />
        </div>
      </div>
    );
  }

  return null;
}
