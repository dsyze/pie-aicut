import type {
  MapAreaSpec,
  MapEquipmentSpec,
  MapMarkSpec,
  MapTime,
  MapTitleSpec,
  RouteEvent,
  ProjectTimeline,
  TimeAnchor,
} from "@mappie/schema";

type TimedScene = ProjectTimeline["scenes"][number];

/** Seconds a mark / area keeps fading after its scene (or `until` scene) has ended. */
export const MARK_TAIL_SEC = 1.0;
export const AREA_TAIL_SEC = 1.5;
const EQUIPMENT_TAIL_SEC = 0.4;

/** A map-kit item resolved to seconds relative to the scene that declares it. */
export interface TimedMapItem<T> {
  id: string;
  sceneId: string;
  spec: T;
  /** Current time relative to the declaring scene's start (may exceed that scene's duration). */
  localSec: number;
  fromSec: number;
  toSec: number | null;
  /** End of the declaring scene, or of the `until` scene. */
  endSec: number;
  /** False while the item only lingers / fades out inside a later scene. */
  inCurrentScene: boolean;
}

export interface TimedMapEquipment extends TimedMapItem<MapEquipmentSpec> {
  travelToSec: number;
  goneSec: number;
  fateSec: number | null;
  /** True when travel is locked to the route's own drawing event (linear, icon on the arrow tip). */
  ridesRouteEvent: boolean;
  /** Pacing of that route event. */
  routeEase?: RouteEvent["ease"];
}

export interface TacticalWarning {
  id: string;
  code: string;
  message: string;
}

export interface TimedMapTitle {
  id: string;
  spec: MapTitleSpec;
  opacity: number;
  ageSec: number;
}

export interface ActiveMapTactics {
  title: TimedMapTitle | null;
  marks: TimedMapItem<MapMarkSpec>[];
  areas: TimedMapItem<MapAreaSpec>[];
  equipment: TimedMapEquipment[];
  warnings: TacticalWarning[];
}

/**
 * Pure timing evaluation for `mapKit.marks`, `mapKit.areas` and `mapKit.equipment` at an absolute
 * project time. Items of earlier scenes are kept while they persist (`until`) or fade out.
 */
export function evaluateMapTactics(
  timeline: ProjectTimeline,
  currentTimeSec: number,
  currentIndex: number,
  anchorSec: (timed: TimedScene, anchor: TimeAnchor) => number,
): ActiveMapTactics {
  const out: ActiveMapTactics = { title: null, marks: [], areas: [], equipment: [], warnings: [] };

  for (let i = 0; i <= currentIndex; i++) {
    const timed = timeline.scenes[i];
    const kit = timed?.scene.mapKit;
    if (!timed || !kit) continue;
    const inCurrentScene = i === currentIndex;
    const sceneId = timed.scene.id;
    const localSec = currentTimeSec - timed.startSec;
    const at = (t: MapTime): number => (typeof t === "number" ? t * timed.durationSec : anchorSec(timed, t));

    const endOf = (until: string | undefined, id: string): number => {
      if (!until) return timed.durationSec;
      const idx = timeline.scenes.findIndex((s) => s.scene.id === until);
      if (idx < i) {
        if (inCurrentScene) {
          out.warnings.push({
            id,
            code: "MAP_KIT_UNTIL_INVALID",
            message: `until "${until}" 不存在或早于本场，已按本场结束处理`,
          });
        }
        return timed.durationSec;
      }
      const u = timeline.scenes[idx]!;
      return u.startSec + u.durationSec - timed.startSec;
    };

    const push = <T extends { from?: MapTime; to?: MapTime; until?: string }>(
      list: TimedMapItem<T>[],
      spec: T,
      id: string,
      tailSec: number,
    ) => {
      const endSec = endOf(spec.until, id);
      const fromSec = at(spec.from ?? 0.1);
      if (localSec < fromSec || localSec > endSec + tailSec) return;
      const toSec = spec.to !== undefined ? at(spec.to) : null;
      list.push({ id, sceneId, spec, localSec, fromSec, toSec, endSec, inCurrentScene });
    };

    if (inCurrentScene && kit.title) {
      const t0 = at(kit.title.from);
      const t1 = at(kit.title.to);
      const opacity = Math.max(0, Math.min(1, (localSec - t0) / 0.5, (t1 - localSec) / 0.5));
      if (opacity > 0) out.title = { id: `${sceneId}:title`, spec: kit.title, opacity, ageSec: localSec - t0 };
    }

    kit.areas?.forEach((a, n) => push(out.areas, a, a.id ?? `${sceneId}:area:${n}`, AREA_TAIL_SEC));
    kit.marks?.forEach((m, n) => push(out.marks, m, m.id ?? `${sceneId}:mark:${n}`, MARK_TAIL_SEC));

    if (!kit.equipment || localSec > timed.durationSec + EQUIPMENT_TAIL_SEC) continue;
    kit.equipment.forEach((e, n) => {
      const ev = e.on ? timed.scene.routeEvents.find((r) => r.routeId === e.on) : undefined;
      const ridesRouteEvent = Boolean(ev) && e.from === undefined && e.to === undefined;
      const fromSec = ridesRouteEvent ? anchorSec(timed, ev!.from) : at(e.from ?? 0.1);
      const travelToSec = ridesRouteEvent ? anchorSec(timed, ev!.to) : at(e.to ?? 0.9);
      const goneSec =
        e.gone !== undefined
          ? at(e.gone)
          : e.at !== undefined && e.to !== undefined
            ? at(e.to)
            : timed.durationSec + EQUIPMENT_TAIL_SEC;
      if (localSec < fromSec || localSec > goneSec) return;
      out.equipment.push({
        id: e.id ?? `${sceneId}:equipment:${n}`,
        sceneId,
        spec: e,
        localSec,
        fromSec,
        toSec: e.to !== undefined ? at(e.to) : null,
        endSec: timed.durationSec,
        inCurrentScene,
        travelToSec: Math.max(fromSec + 0.05, travelToSec),
        goneSec,
        fateSec: e.fate ? at(e.fate.at) : null,
        ridesRouteEvent,
        routeEase: ridesRouteEvent ? ev!.ease : undefined,
      });
    });
  }
  return out;
}
