import type {
  AudioBalanceRule, AudioMixConfig, AudioMixReport, AudioSliceTrackDto, BgmSpec, TrackAudioQcResultDto,
} from "../tauri-bridge";

type Slice = AudioSliceTrackDto;
type Meter = NonNullable<TrackAudioQcResultDto["effective"]>;
type AudioTools = {
  tempo: (rate: number) => string[];
  speed: (input: string, label: string, rate: number, segments: NonNullable<Slice["speedSegments"]>, start: number, end: number) => string[];
  run: (args: string[], graph: string, outputs: string[]) => Promise<{ code: number; stderr: string }>;
};

const clamp = (val: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(val)));
const fixed = (val: number) => Number(val).toFixed(3);
const meter = (id: string) =>
  `astats@${id}=measure_perchannel=none:measure_overall=RMS_level+Peak_level+Number_of_samples`;

// Keep in sync with audio_mix.rs. Web preview and QC share a single envelope.
export function bgmFilter(spec: BgmSpec, tracks: Slice[], at = 0): string {
  const open = clamp(spec.openGain ?? 0.55, 0, 2);
  const duck = clamp(spec.duckGain ?? 0.18, 0, open);
  const fade = Math.max(0.01, spec.fadeSec ?? 0.35);
  const windows = tracks.filter(t => t.kind === "voice" || (t.kind === "video" && (t.gain ?? 1) >= 0.35));
  if (!windows.length || open === duck) return `volume=${open.toFixed(4)}`;
  const terms = windows.map(t => {
    const from = fixed(Math.max(0, Number(t.startSec) - fade));
    const to = fixed(Number(t.startSec) + Number(t.durationSec) + fade);
    return `between(t,${from},${to})*min(1,min((t-${from})/${fixed(fade)},(${to}-t)/${fixed(fade)}))`;
  });
  const expr = `${open.toFixed(4)}-${(open - duck).toFixed(4)}*min(1,${terms.join("+")})`;
  return `asetpts=PTS+${fixed(at)}/TB,volume='${expr}':eval=frame,asetpts=PTS-STARTPTS`;
}

function readMeters(log: string): Map<string, Meter> {
  const meters = new Map<string, Meter>();
  for (const line of log.split(/\r?\n/)) {
    const match = line.match(/\[astats@(\w+) @ [^\]]+\]\s+(Peak level dB|RMS level dB|Number of samples):\s+(\S+)/);
    if (!match) continue;
    const [, id, label, value] = match;
    const stats = meters.get(id!) ?? { sampleRate: 48000, durationSec: 0, rmsDb: NaN, peakDb: NaN };
    const n = value === "-inf" ? -120 : Number(value);
    if (label === "Peak level dB") stats.peakDb = Math.max(-120, n);
    if (label === "RMS level dB") stats.rmsDb = Math.max(-120, n);
    if (label === "Number of samples") stats.durationSec = n / 48000;
    meters.set(id!, stats);
  }
  for (const [id, m] of meters) {
    if (!(m.durationSec > 0) || !Number.isFinite(m.peakDb) || !Number.isFinite(m.rmsDb)) meters.delete(id);
  }
  return meters;
}

function windowedTracks(raw: TrackAudioQcResultDto[], config: AudioMixConfig) {
  const offsets = { voice: 0, video: 0, sfx: 0 };
  const tracks: Array<Slice & { index: number; pitch?: number }> = [];
  raw.forEach(({ id, file, kind, exists, metrics }, index) => {
    // Consume the config entry before skipping a missing or silent input.
    const common = { id, file, index };
    if (kind === "bgm" && config.bgm && exists) {
      tracks.push({ ...common, kind, startSec: 0, durationSec: config.totalDurationSec, bgm: config.bgm, sourceOffsetSec: config.bgm.sourceOffsetSec });
    } else if (kind === "sfx") {
      const clip = config.sfxClips?.[offsets.sfx++];
      if (clip && exists && (clip.gain ?? 0.55) > 0.0001) {
        tracks.push({ ...clip, ...common, kind, gain: clip.gain ?? 0.55, durationSec: config.totalDurationSec - clip.startSec });
      }
    } else if (kind === "voice") {
      const clip = config.voiceClips[offsets.voice++];
      if (clip && exists) tracks.push({ ...clip, ...common, kind });
    } else if (kind === "video") {
      const clip = config.videoAudioClips?.[offsets.video++];
      if (clip && exists && metrics && (clip.gain ?? 1) > 0.0001) tracks.push({ ...clip, ...common, kind });
    }
  });
  return tracks;
}

export async function measureWebMix(
  raw: TrackAudioQcResultDto[], config: AudioMixConfig, thresholds: Partial<AudioBalanceRule> | undefined, tools: AudioTools,
): Promise<AudioMixReport> {
  const rule = { minBgmUnderVoiceDb: thresholds?.minBgmUnderVoiceDb ?? 12, maxSfxOverVoiceDb: thresholds?.maxSfxOverVoiceDb ?? 0 };
  const report: AudioMixReport = {
    trackMetrics: raw.map(t => ({ ...t, effective: null })),
    balance: { voiceRmsDb: null, voicePeakDb: null, bgmRmsDb: null, sfxPeakDb: null, bgmUnderVoiceDb: null, pass: null, rule },
  };
  if (raw.some(t => !t.exists)) report.measurementError = "音频素材缺失，音量平衡暂不可判定";
  try {
    const tracks = windowedTracks(raw, config);
    if (!tracks.length) return report;
    const args = ["-hide_banner", "-nostats", "-nostdin"];
    const graph: string[] = [];
    const outputs: string[] = [];
    const buses = { voice: [] as string[], bgm: [] as string[], sfx: [] as string[] };
    const duration = fixed(Math.max(0.1, config.totalDurationSec));
    const windows: string[] = [];
    tracks.forEach((tr, i) => {
      const start = Math.max(0, tr.startSec);
      const delay = Math.round(start * 1000);
      const len = Math.min(Number(tr.durationSec), config.totalDurationSec - start);
      if (tr.bgm && tr.bgm.loopBgm !== false) args.push("-stream_loop", "-1");
      if (tr.sourceOffsetSec && tr.sourceOffsetSec > 0) args.push("-ss", Number(tr.sourceOffsetSec).toFixed(8));
      args.push("-i", tr.file);
      const input = `[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo`;
      const chain = [input];
      if (tr.kind === "video") {
        if (tr.speedSegments?.length) {
          graph.push(...tools.speed(input, `speed${i}`, 48000, tr.speedSegments, 0, len));
          chain[0] = `[speed${i}]anull`;
        } else {
          const rate = clamp(tr.playbackRate ?? 1, 0.05, 16);
          chain.push(`atrim=duration=${fixed(len * rate)}`, "asetpts=PTS-STARTPTS", ...tools.tempo(rate));
        }
        const fade = clamp(tr.audioFadeSec ?? 0.03, 0, Math.min(0.5, len * 0.4));
        if (fade > 0.002) chain.push(`afade=t=in:d=${fixed(fade)}`, `afade=t=out:st=${fixed(len - fade)}:d=${fixed(fade)}`);
      }
      if (tr.kind === "sfx" && Math.abs((tr.pitch ?? 1) - 1) > 0.005) {
        chain.push(`asetrate=${(48000 * clamp(tr.pitch ?? 1, 0.5, 2)).toFixed(2)}`, "aresample=48000");
      }
      chain.push(`atrim=duration=${fixed(len)}`, "asetpts=PTS-STARTPTS");
      chain.push(tr.bgm ? bgmFilter(tr.bgm, tracks) : `volume=${clamp(tr.gain ?? 1, 0, 2).toFixed(4)}`);
      const bus = tr.kind === "video" ? "voice" : tr.kind;
      if (bus === "voice") windows.push(`between(n,${delay},${Math.round((start + len) * 1000) - 1})`);
      chain.push(meter(`tr${i}`), `adelay=${delay}|${delay}`, `apad=whole_dur=${duration}`);
      graph.push(`${chain.join(",")}[t${i}]`);
      buses[bus].push(`[t${i}]`);
    });
    for (const [name, labels] of Object.entries(buses)) {
      if (!labels.length) continue;
      const sum = labels.length === 1 ? "anull" : `amix=inputs=${labels.length}:normalize=0:duration=longest`;
      const selection = windows.length && name !== "sfx"
        ? `,asetnsamples=n=48:p=0,aselect='${windows.join("+")}',asetpts=N/SR/TB` : "";
      graph.push(`${labels.join("")}${sum},atrim=duration=${duration}${selection},${meter(name)}[q${name}]`);
      outputs.push(`[q${name}]`);
    }
    const run = await tools.run(args, graph.join(";\n"), outputs);
    if (run.code) throw new Error(run.stderr.slice(-400));
    const levels = readMeters(run.stderr);
    tracks.forEach((tr, i) => {
      const data = levels.get(`tr${i}`);
      if (!data) report.measurementError = "存在无法测量的音频轨道";
      report.trackMetrics[tr.index]!.effective = data ?? null;
    });
    if (Object.entries(buses).some(([name, ids]) => ids.length && !levels.has(name))) throw new Error("缺少混音总线数据");
    const voice = levels.get("voice");
    const bgm = levels.get("bgm");
    const sfx = levels.get("sfx");
    report.balance.bgmRmsDb = bgm?.rmsDb ?? null;
    report.balance.sfxPeakDb = sfx?.peakDb ?? null;
    if (voice && voice.rmsDb > -120) {
      report.balance.voiceRmsDb = voice.rmsDb;
      report.balance.voicePeakDb = voice.peakDb;
      const gap = bgm ? voice.rmsDb - bgm.rmsDb : null;
      report.balance.bgmUnderVoiceDb = gap;
      if (!report.measurementError) report.balance.pass = (gap == null || gap >= rule.minBgmUnderVoiceDb)
        && (!sfx || sfx.peakDb - voice.peakDb <= rule.maxSfxOverVoiceDb);
    }
  } catch (err) {
    report.measurementError = String(err);
  }
  return report;
}
