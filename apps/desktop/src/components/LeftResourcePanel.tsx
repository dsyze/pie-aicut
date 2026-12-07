import { type Faction, type MappieProject, type ProjectTimeline } from "@mappie/schema";
import { Eye, EyeOff, MapPin, Palette, Plus, Route as RouteIcon, Trash2 } from "lucide-react";
import { useState } from "react";
import type { SelectionState } from "../editor/types";
import { useI18n } from "../i18n";

interface LeftResourcePanelProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  currentTime: number;
  activeSceneId: string;
  activeFactionId: string;
  selection: SelectionState;
  onSelectScene: (sceneId: string, startSec: number) => void;
  onAddScene: () => void;
  onDeleteScene: (sceneId: string) => void;
  onSelectFaction: (factionId: string) => void;
  onUpdateFaction: (factionId: string, patch: Partial<Faction>) => void;
  onAddFaction: (id: string, faction: Faction) => void;
  onSelectPlace: (placeId: string) => void;
  onTogglePlaceVisibility: (placeId: string) => void;
  onSelectRoute: (routeId: string) => void;
}

function formatTimecode(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}

export function LeftResourcePanel(props: LeftResourcePanelProps) {
  const { t } = useI18n();
  const [addingFaction, setAddingFaction] = useState(false);
  const [newFactionName, setNewFactionName] = useState("");
  const [newFactionColor, setNewFactionColor] = useState("#5b8fd9");

  const activeScene = props.project.scenes.find((s) => s.id === props.activeSceneId);
  const visibleSet = new Set(activeScene?.visiblePlaces ?? []);
  const implicitAllVisible = visibleSet.size === 0;

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-white/10 bg-[#111720]">
      {/* Section 1: Scenes */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs font-semibold tracking-wide text-[#9ca3af]">
        <span>{t("场次分镜", "Scenes")} ({props.project.scenes.length})</span>
        <button
          onClick={props.onAddScene}
          title={t("新增分镜场次", "Add new scene")}
          className="flex items-center gap-1 rounded bg-[#1b2432] px-1.5 py-0.5 text-[11px] text-[#86d0c2] hover:bg-[#243043]"
        >
          <Plus className="h-3 w-3" /> {t("新场次", "Add")}
        </button>
      </div>
      <div className="max-h-56 space-y-1 overflow-y-auto p-2">
        {props.timeline.scenes.map((ts) => {
          const active = props.currentTime >= ts.startSec && props.currentTime < ts.endSec;
          return (
            <div
              key={ts.scene.id}
              onClick={() => props.onSelectScene(ts.scene.id, ts.startSec + ts.scene.leadSec)}
              className={`group flex cursor-pointer items-start justify-between gap-1 rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                active
                  ? "border-[#3f9a8c]/60 bg-[#3f9a8c]/15 text-white"
                  : "border-transparent bg-[#161e29]/60 text-[#cbd5e1] hover:border-white/10"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#e8c87a]">{ts.scene.id}</span>
                  <span className="font-mono text-[10px] text-[#94a3b8]">{formatTimecode(ts.startSec)}</span>
                </div>
                <div className="mt-0.5 line-clamp-1 text-[11px] text-[#94a3b8]">
                  {ts.scene.voice.narration || ts.scene.title}
                </div>
              </div>
              {props.project.scenes.length > 1 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onDeleteScene(ts.scene.id);
                  }}
                  title={t("删除场次", "Delete scene")}
                  className="mt-0.5 rounded p-0.5 text-[#64748b] opacity-0 hover:bg-white/10 hover:text-rose-400 group-hover:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Section 2: Faction Swatch Palette */}
      <div className="flex items-center justify-between border-y border-white/10 px-3 py-2 text-xs font-semibold text-[#9ca3af]">
        <span className="flex items-center gap-1.5">
          <Palette className="h-3.5 w-3.5 text-[#e8c87a]" /> {t("阵营色板（涂省 / 路线）", "Factions (Paint / Routes)")}
        </span>
        <button
          onClick={() => setAddingFaction((v) => !v)}
          className="rounded bg-[#1b2432] p-0.5 text-[#cbd5e1] hover:bg-[#243043]"
          title={t("新建阵营", "New faction")}
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>
      <div className="space-y-1 overflow-y-auto px-2 py-2 max-h-44">
        {addingFaction && (
          <div className="mb-1.5 flex items-center gap-1.5 rounded border border-white/15 bg-[#161e29] p-1.5 text-[11px]">
            <input
              type="color"
              value={newFactionColor}
              onChange={(e) => setNewFactionColor(e.target.value)}
              className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
            />
            <input
              value={newFactionName}
              onChange={(e) => setNewFactionName(e.target.value)}
              placeholder={t("阵营名", "Faction name")}
              className="min-w-0 flex-1 rounded bg-[#0d1218] px-1.5 py-0.5 text-[11px] text-white outline-none"
            />
            <button
              onClick={() => {
                const trimmed = newFactionName.trim();
                if (!trimmed) return;
                const id = `fac_${Date.now().toString(36).slice(-4)}`;
                props.onAddFaction(id, { name: trimmed, fill: newFactionColor, stroke: newFactionColor, legend: true });
                props.onSelectFaction(id);
                setNewFactionName("");
                setAddingFaction(false);
              }}
              className="rounded bg-[#3f9a8c] px-1.5 py-0.5 font-semibold text-[#0b1218]"
            >
              {t("添加", "Add")}
            </button>
          </div>
        )}

        {Object.entries(props.project.factions).map(([id, faction]) => {
          const active = props.activeFactionId === id;
          return (
            <div
              key={id}
              onClick={() => props.onSelectFaction(id)}
              className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs transition ${
                active
                  ? "border-[#e8c87a]/60 bg-[#e8c87a]/10 text-white"
                  : "border-transparent bg-[#161e29]/50 text-[#cbd5e1] hover:border-white/10"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <input
                  type="color"
                  value={faction.fill}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => props.onUpdateFaction(id, { fill: e.target.value })}
                  className="h-4 w-4 shrink-0 cursor-pointer rounded border border-white/25 bg-transparent p-0"
                  title={t("修改阵营颜色", "Edit faction color")}
                />
                <span className="truncate text-[11px]">{faction.name}</span>
              </div>
              <span className="font-mono text-[10px] text-[#64748b]">{id}</span>
            </div>
          );
        })}
      </div>

      {/* Section 3: Places & Routes */}
      <div className="flex-1 overflow-y-auto border-t border-white/10 p-3">
        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#9ca3af]">
          <span className="flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5" /> {t("城市地名", "Places")} ({props.project.places.length})
          </span>
        </div>
        <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
          {props.project.places.map((p) => {
            const selected = props.selection.kind === "place" && props.selection.placeId === p.id;
            const visible = implicitAllVisible || visibleSet.has(p.id);
            return (
              <div
                key={p.id}
                onClick={() => props.onSelectPlace(p.id)}
                className={`flex cursor-pointer items-center justify-between rounded px-2 py-1 text-[11px] transition ${
                  selected ? "bg-[#3f9a8c]/20 text-[#86d0c2]" : "bg-[#18202c]/70 text-[#d1d5db] hover:bg-[#202b3b]"
                }`}
              >
                <span className="truncate">{p.name}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onTogglePlaceVisibility(p.id);
                  }}
                  title={visible ? t("在当前场次隐藏", "Hide in current scene") : t("在当前场次显示", "Show in current scene")}
                  className="text-[#94a3b8] hover:text-white"
                >
                  {visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3 opacity-45" />}
                </button>
              </div>
            );
          })}
        </div>

        <div className="mt-3 mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#9ca3af]">
          <RouteIcon className="h-3.5 w-3.5" /> {t("行军路线", "Routes")} ({props.project.routes.length})
        </div>
        <div className="max-h-28 space-y-1 overflow-y-auto pr-1">
          {props.project.routes.map((r) => {
            const selected = props.selection.kind === "route" && props.selection.routeId === r.id;
            const fill = props.project.factions[r.faction]?.fill ?? "#d96b38";
            return (
              <div
                key={r.id}
                onClick={() => props.onSelectRoute(r.id)}
                className={`flex cursor-pointer items-center justify-between rounded px-2 py-1 text-[11px] transition ${
                  selected ? "bg-[#e8c87a]/20 text-[#e8c87a]" : "bg-[#18202c]/70 text-[#d1d5db] hover:bg-[#202b3b]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: fill }} />
                  <span className="truncate font-mono">{r.id}</span>
                </span>
                <span className="font-mono text-[10px] text-[#94a3b8]">{r.waypoints.length}pt</span>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
