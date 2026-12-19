import {
  MappieProjectSchema,
  resolveTimeAnchor,
  type CameraKeyframe,
  type Faction,
  type LabelOffset,
  type MappieProject,
  type Place,
  type Route,
  type RouteEvent,
  type Scene,
  type Scene3DClip,
  type TerritoryChange,
  type TextClip,
  type TimeAnchor,
} from "@mappie/schema";

function sceneTotalDurationSec(s: Scene): number {
  return s.leadSec + s.voice.durationSec + s.tailSec;
}

export function createBlankChinaProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: `custom-map-${Date.now().toString(36)}`,
      title: "新建历史地图工程",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      projection: { type: "laea", lon0: 104.0, lat0: 35.0 },
      bounds: [73.0, 18.0, 135.0, 54.0],
      elevation: { source: "terrarium", exaggeration: 4.0, reliefHeightKm: 28.0 },
      lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 30, shadowSoftness: 0.45, ambientOcclusion: 0.65 },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: true, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {
      qg: { name: "主政权", fill: "#b9ae99", stroke: "#e6d9b8", legend: true },
      gm: { name: "革新方", fill: "#3f9a8c", stroke: "#86d0c2", legend: true },
      qj: { name: "对立势力", fill: "#b85c4f", stroke: "#e49d92", legend: true },
    },
    places: [
      { id: "wuchang", name: "武昌", lon: 114.31, lat: 30.55, tier: "capital" },
      { id: "beijing", name: "北京", lon: 116.4, lat: 39.9, tier: "capital" },
    ],
    routes: [],
    media: [],
    scenes: [
      {
        id: "S01",
        title: "开篇全景",
        yearLabel: "1911",
        dateLabel: "1911年10月",
        leadSec: 0.4,
        tailSec: 0.6,
        voice: {
          durationSec: 11.0,
          narration: "点击画布使用城市、路线与涂省画笔自由创作你的第一条历史地图动画。",
          captions: [{ text: "点击画布即可落点城市、拉行军路线与涂省份", start: 0.0, end: 11.0 }],
        },
        camera: [
          { at: { sec: 0 }, center: [108.0, 34.0], widthKm: 3600, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
          { at: { sec: 12 }, center: [114.0, 32.0], widthKm: 2200, pitchDeg: 0, bearingDeg: 0, ease: "easeInOutCubic" },
        ],
        territoryChanges: [],
        routeEvents: [],
        visiblePlaces: ["wuchang", "beijing"],
        pip: [],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

function mapScene(project: MappieProject, sceneId: string, updater: (scene: Scene) => Scene): MappieProject {
  return {
    ...project,
    scenes: project.scenes.map((s) => (s.id === sceneId ? updater(s) : s)),
  };
}

export function addPlaceToScene(project: MappieProject, sceneId: string, place: Place): MappieProject {
  const nextPlaces = [...project.places, place];
  return {
    ...mapScene(project, sceneId, (s) => ({
      ...s,
      visiblePlaces:
        s.visiblePlaces.length === 0
          ? []
          : s.visiblePlaces.includes(place.id)
            ? s.visiblePlaces
            : [...s.visiblePlaces, place.id],
    })),
    places: nextPlaces,
  };
}

export function updatePlace(project: MappieProject, placeId: string, patch: Partial<Place>): MappieProject {
  return {
    ...project,
    places: project.places.map((p) => (p.id === placeId ? { ...p, ...patch } : p)),
  };
}

export function deletePlace(project: MappieProject, placeId: string): MappieProject {
  return {
    ...project,
    places: project.places.filter((p) => p.id !== placeId),
    scenes: project.scenes.map((s) => ({
      ...s,
      visiblePlaces: s.visiblePlaces.filter((id) => id !== placeId),
    })),
  };
}

export function togglePlaceInScene(project: MappieProject, sceneId: string, placeId: string): MappieProject {
  return mapScene(project, sceneId, (s) => {
    if (s.visiblePlaces.length === 0) {
      // Switching from implicit "all visible" to explicit subset excluding placeId
      return {
        ...s,
        visiblePlaces: project.places.filter((p) => p.id !== placeId).map((p) => p.id),
      };
    }
    const exists = s.visiblePlaces.includes(placeId);
    return {
      ...s,
      visiblePlaces: exists
        ? s.visiblePlaces.filter((id) => id !== placeId)
        : [...s.visiblePlaces, placeId],
    };
  });
}

export function addRouteWithEvent(
  project: MappieProject,
  sceneId: string,
  route: Route,
  fromAnchor: TimeAnchor,
  toAnchor: TimeAnchor,
): MappieProject {
  return {
    ...mapScene(project, sceneId, (s) => ({
      ...s,
      routeEvents: [...s.routeEvents, { routeId: route.id, from: fromAnchor, to: toAnchor }],
    })),
    routes: [...project.routes, route],
  };
}

export function updateRoute(project: MappieProject, routeId: string, patch: Partial<Route>): MappieProject {
  return {
    ...project,
    routes: project.routes.map((r) => (r.id === routeId ? { ...r, ...patch } : r)),
  };
}

export function moveRouteWaypoint(
  project: MappieProject,
  routeId: string,
  waypointIndex: number,
  lon: number,
  lat: number,
): MappieProject {
  return {
    ...project,
    routes: project.routes.map((r) => {
      if (r.id !== routeId) return r;
      const nextWps = r.waypoints.map((wp, idx) =>
        idx === waypointIndex ? ([lon, lat] as [number, number]) : wp,
      );
      return { ...r, waypoints: nextWps };
    }),
  };
}

export function updateRouteEvent(
  project: MappieProject,
  sceneId: string,
  routeId: string,
  patch: Partial<RouteEvent>,
): MappieProject {
  return mapScene(project, sceneId, (s) => ({
    ...s,
    routeEvents: s.routeEvents.map((ev) => (ev.routeId === routeId ? { ...ev, ...patch } : ev)),
  }));
}

export function deleteRoute(project: MappieProject, routeId: string): MappieProject {
  return {
    ...project,
    routes: project.routes.filter((r) => r.id !== routeId),
    scenes: project.scenes.map((s) => ({
      ...s,
      routeEvents: s.routeEvents.filter((ev) => ev.routeId !== routeId),
    })),
  };
}

export function paintTerritoryAtTime(
  project: MappieProject,
  sceneId: string,
  regionId: string,
  toFaction: string,
  atAnchor: TimeAnchor,
): MappieProject {
  return mapScene(project, sceneId, (s) => {
    const dur = sceneTotalDurationSec(s);
    const targetSec = resolveTimeAnchor(atAnchor, dur, s.voice.captions, s.leadSec).sec;
    let updated = false;
    const nextChanges = s.territoryChanges.map((tc) => {
      if (tc.regionId !== regionId) return tc;
      const tcSec = resolveTimeAnchor(tc.at, dur, s.voice.captions, s.leadSec).sec;
      if (Math.abs(tcSec - targetSec) <= 0.4) {
        updated = true;
        return { ...tc, toFaction, at: atAnchor };
      }
      return tc;
    });
    if (!updated) {
      nextChanges.push({
        regionId,
        toFaction,
        at: atAnchor,
        durationSec: 0.7,
        mode: "ripple",
      });
    }
    nextChanges.sort(
      (a, b) =>
        resolveTimeAnchor(a.at, dur, s.voice.captions, s.leadSec).sec -
        resolveTimeAnchor(b.at, dur, s.voice.captions, s.leadSec).sec,
    );
    return { ...s, territoryChanges: nextChanges };
  });
}

export function updateTerritoryChange(
  project: MappieProject,
  sceneId: string,
  index: number,
  patch: Partial<TerritoryChange>,
): MappieProject {
  return mapScene(project, sceneId, (s) => ({
    ...s,
    territoryChanges: s.territoryChanges.map((tc, idx) => (idx === index ? { ...tc, ...patch } : tc)),
  }));
}

export function deleteTerritoryChange(
  project: MappieProject,
  sceneId: string,
  index: number,
): MappieProject {
  return mapScene(project, sceneId, (s) => ({
    ...s,
    territoryChanges: s.territoryChanges.filter((_, idx) => idx !== index),
  }));
}

export function upsertCameraKeyframe(
  project: MappieProject,
  sceneId: string,
  pose: { center: [number, number]; widthKm: number; pitchDeg: number },
  atAnchor: TimeAnchor,
  aspectMode: "16:9" | "9:16",
): MappieProject {
  return mapScene(project, sceneId, (s) => {
    const dur = sceneTotalDurationSec(s);
    const targetSec = resolveTimeAnchor(atAnchor, dur, s.voice.captions, s.leadSec).sec;
    const baseTrack =
      aspectMode === "9:16"
        ? (s.camera916 && s.camera916.length > 0 ? s.camera916 : s.camera.map((k) => ({ ...k })))
        : s.camera;

    const newKf: CameraKeyframe = {
      at: atAnchor,
      center: [Number(pose.center[0].toFixed(4)), Number(pose.center[1].toFixed(4))],
      widthKm: Math.round(pose.widthKm),
      pitchDeg: Number(pose.pitchDeg.toFixed(1)),
      bearingDeg: 0,
      ease: "easeInOutCubic",
    };

    let matchedIdx = -1;
    for (let i = 0; i < baseTrack.length; i++) {
      const kSec = resolveTimeAnchor(baseTrack[i]!.at, dur, s.voice.captions, s.leadSec).sec;
      if (Math.abs(kSec - targetSec) <= 0.35) {
        matchedIdx = i;
        break;
      }
    }

    const nextTrack =
      matchedIdx >= 0
        ? baseTrack.map((k, idx) => (idx === matchedIdx ? { ...k, ...newKf } : k))
        : [...baseTrack, newKf];

    nextTrack.sort(
      (a, b) =>
        resolveTimeAnchor(a.at, dur, s.voice.captions, s.leadSec).sec -
        resolveTimeAnchor(b.at, dur, s.voice.captions, s.leadSec).sec,
    );

    if (aspectMode === "9:16") {
      return { ...s, camera916: nextTrack };
    }
    return { ...s, camera: nextTrack };
  });
}

export function deleteCameraKeyframe(
  project: MappieProject,
  sceneId: string,
  kfIndex: number,
  aspectMode: "16:9" | "9:16",
): MappieProject {
  return mapScene(project, sceneId, (s) => {
    if (aspectMode === "9:16" && s.camera916 && s.camera916.length > 1) {
      return { ...s, camera916: s.camera916.filter((_, i) => i !== kfIndex) };
    }
    if (s.camera.length <= 1) return s;
    return { ...s, camera: s.camera.filter((_, i) => i !== kfIndex) };
  });
}

export function clearPortraitCameraOverride(project: MappieProject, sceneId: string): MappieProject {
  return mapScene(project, sceneId, (s) => {
    const rest = { ...s };
    delete rest.camera916;
    return rest;
  });
}

export function addSceneAfter(project: MappieProject, afterSceneId?: string): { project: MappieProject; newSceneId: string } {
  const existingNums = project.scenes
    .map((s) => Number(s.id.replace(/\D/g, "")))
    .filter((n) => Number.isFinite(n));
  const nextNum = (existingNums.length > 0 ? Math.max(...existingNums) : project.scenes.length) + 1;
  const newSceneId = `S${String(nextNum).padStart(2, "0")}`;

  const insertIdx = afterSceneId ? project.scenes.findIndex((s) => s.id === afterSceneId) : project.scenes.length - 1;
  const refScene = project.scenes[insertIdx >= 0 ? insertIdx : project.scenes.length - 1];
  const lastCam = refScene?.camera[refScene.camera.length - 1] ?? {
    at: { sec: 0 },
    center: [110, 33] as [number, number],
    widthKm: 2600,
    pitchDeg: 0,
    bearingDeg: 0,
    ease: "easeInOutCubic" as const,
  };

  const newScene: Scene = {
    id: newSceneId,
    title: `${newSceneId} · 新建场次`,
    yearLabel: refScene?.yearLabel ?? "1911",
    dateLabel: refScene?.dateLabel ?? "",
    leadSec: 0.4,
    tailSec: 0.6,
    voice: {
      durationSec: 6.0,
      narration: "请填写该场次旁白脚本或导入配音...",
      captions: [{ text: "新场次字幕示例", start: 0.0, end: 6.0 }],
    },
    camera: [
      { ...lastCam, at: { sec: 0 } },
      { ...lastCam, at: { sec: 7 }, widthKm: Math.max(400, Math.round(lastCam.widthKm * 0.85)) },
    ],
    territoryChanges: [],
    routeEvents: [],
    visiblePlaces: refScene ? [...refScene.visiblePlaces] : [],
    pip: [],
  };

  const scenes = [...project.scenes];
  if (insertIdx >= 0) scenes.splice(insertIdx + 1, 0, newScene);
  else scenes.push(newScene);

  return { project: { ...project, scenes }, newSceneId };
}

export function updateScene(project: MappieProject, sceneId: string, patch: Partial<Scene>): MappieProject {
  return mapScene(project, sceneId, (s) => ({ ...s, ...patch }));
}

export function deleteScene(project: MappieProject, sceneId: string): MappieProject {
  if (project.scenes.length <= 1) return project;
  return {
    ...project,
    scenes: project.scenes.filter((s) => s.id !== sceneId),
  };
}

export function addFaction(project: MappieProject, id: string, faction: Faction): MappieProject {
  return {
    ...project,
    factions: {
      ...project.factions,
      [id]: faction,
    },
  };
}

export function updateFaction(project: MappieProject, id: string, patch: Partial<Faction>): MappieProject {
  const existing = project.factions[id];
  if (!existing) return project;
  return {
    ...project,
    factions: {
      ...project.factions,
      [id]: { ...existing, ...patch },
    },
  };
}

export function upsertTextClip(project: MappieProject, sceneId: string, clip: TextClip): MappieProject {
  return {
    ...project,
    scenes: project.scenes.map((sc) => {
      if (sc.id !== sceneId) return sc;
      const existing = sc.textClips ?? [];
      return {
        ...sc,
        textClips: existing.some((c) => c.id === clip.id)
          ? existing.map((c) => (c.id === clip.id ? clip : c))
          : [...existing, clip],
      };
    }),
  };
}

export function deleteTextClip(project: MappieProject, sceneId: string, clipId: string): MappieProject {
  return {
    ...project,
    scenes: project.scenes.map((sc) =>
      sc.id === sceneId ? { ...sc, textClips: (sc.textClips ?? []).filter((c) => c.id !== clipId) } : sc,
    ),
  };
}

export function upsertScene3DClip(project: MappieProject, sceneId: string, clip: Scene3DClip): MappieProject {
  return {
    ...project,
    scenes: project.scenes.map((sc) => {
      if (sc.id !== sceneId) return sc;
      const existing = sc.scene3dClips ?? [];
      return {
        ...sc,
        scene3dClips: existing.some((c) => c.id === clip.id)
          ? existing.map((c) => (c.id === clip.id ? clip : c))
          : [...existing, clip],
      };
    }),
  };
}

export function deleteScene3DClip(project: MappieProject, sceneId: string, clipId: string): MappieProject {
  return {
    ...project,
    scenes: project.scenes.map((sc) =>
      sc.id === sceneId ? { ...sc, scene3dClips: (sc.scene3dClips ?? []).filter((c) => c.id !== clipId) } : sc,
    ),
  };
}

export function applyPlaceLabelOffsets(
  project: MappieProject,
  offsets: Record<string, LabelOffset>,
): MappieProject {
  return {
    ...project,
    places: project.places.map((p) => {
      const next = offsets[p.id];
      return next ? { ...p, labelOffset: next } : p;
    }),
  };
}
