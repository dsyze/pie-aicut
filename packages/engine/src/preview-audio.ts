/** Both the master and the track fader use unity at the midpoint. */
export const MAX_PREVIEW_VOLUME = 2;
export const MAX_PREVIEW_GAIN = MAX_PREVIEW_VOLUME * MAX_PREVIEW_VOLUME;

let context: AudioContext | null = null;

/** The Play gesture unlocks one context for timeline audio and sound effects. */
export function ensurePreviewAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    context ??= new AudioCtx();
    if (context.state === "suspended") void context.resume().catch(() => {});
    return context;
  } catch {
    return null;
  }
}

interface MediaGain {
  source: MediaElementAudioSourceNode;
  output: GainNode;
  target: number;
}

// Each element can be bound to a Web Audio source only once, even across seeks.
const routes = new WeakMap<HTMLMediaElement, MediaGain | null>();

export function setPreviewMediaGain(element: HTMLMediaElement, linear: number): void {
  const gain = Number.isFinite(linear) ? Math.max(0, linear) : 1;
  let route = routes.get(element);
  if (gain > 1 && route === undefined && context?.state === "running") {
    let output: GainNode | undefined;
    try {
      output = context.createGain();
      output.gain.value = gain;
      output.connect(context.destination);
      const source = context.createMediaElementSource(element);
      source.connect(output);
      route = { source, output, target: gain };
    } catch {
      // Keep native playback on unsupported elements, without retrying every frame.
      output?.disconnect();
      route = null;
    }
    routes.set(element, route);
  }

  // HTMLMediaElement.volume rejects values above 1. After routing, apply the
  // entire gain in Web Audio, including when the fader moves below unity again.
  element.volume = route ? 1 : Math.min(1, gain);
  element.muted = gain === 0;
  if (route && route.target !== gain) {
    route.output.gain.setTargetAtTime(gain, route.output.context.currentTime, 0.005);
    route.target = gain;
  }
}

/** Called when a pooled element is permanently discarded, never on pause. */
export function releasePreviewMediaGain(element: HTMLMediaElement): void {
  const route = routes.get(element);
  route?.source.disconnect();
  route?.output.disconnect();
  routes.delete(element);
}
