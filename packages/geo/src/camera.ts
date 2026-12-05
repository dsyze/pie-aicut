export interface CameraKeyframeInput {
  atSec: number;
  center: readonly [number, number];
  widthKm: number;
  pitchDeg: number;
  bearingDeg: number;
  ease: "linear" | "easeInOutCubic";
}

export interface CameraPose {
  center: [number, number];
  widthKm: number;
  pitchDeg: number;
  bearingDeg: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Interpolate camera keyframes with logarithmic scale interpolation for widthKm
 * so zoom speed feels perceptually uniform across wide-to-close pushes.
 */
export function interpolateCameraKeyframes(keyframes: readonly CameraKeyframeInput[], localSec: number): CameraPose {
  if (keyframes.length === 0) {
    return { center: [104, 35], widthKm: 3200, pitchDeg: 0, bearingDeg: 0 };
  }
  const sorted = [...keyframes].sort((a, b) => a.atSec - b.atSec);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  if (localSec <= first.atSec || sorted.length === 1) {
    return {
      center: [first.center[0], first.center[1]],
      widthKm: first.widthKm,
      pitchDeg: first.pitchDeg,
      bearingDeg: first.bearingDeg,
    };
  }
  if (localSec >= last.atSec) {
    return {
      center: [last.center[0], last.center[1]],
      widthKm: last.widthKm,
      pitchDeg: last.pitchDeg,
      bearingDeg: last.bearingDeg,
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (localSec >= a.atSec && localSec <= b.atSec) {
      const span = Math.max(1e-6, b.atSec - a.atSec);
      const rawT = Math.max(0, Math.min(1, (localSec - a.atSec) / span));
      const t = b.ease === "linear" ? rawT : easeInOutCubic(rawT);

      const lon = a.center[0] + (b.center[0] - a.center[0]) * t;
      const lat = a.center[1] + (b.center[1] - a.center[1]) * t;
      const widthKm = Math.exp(Math.log(a.widthKm) + (Math.log(b.widthKm) - Math.log(a.widthKm)) * t);
      const pitchDeg = a.pitchDeg + (b.pitchDeg - a.pitchDeg) * t;
      const bearingDeg = a.bearingDeg + (b.bearingDeg - a.bearingDeg) * t;

      return { center: [lon, lat], widthKm, pitchDeg, bearingDeg };
    }
  }

  return {
    center: [last.center[0], last.center[1]],
    widthKm: last.widthKm,
    pitchDeg: last.pitchDeg,
    bearingDeg: last.bearingDeg,
  };
}
