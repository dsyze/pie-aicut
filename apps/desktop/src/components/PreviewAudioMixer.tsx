import { MAX_PREVIEW_VOLUME } from "@mappie/engine";
import { Film, Mic, Music, RotateCcw, Sparkles, VolumeX } from "lucide-react";
import {
  AUDIO_TRACKS,
  getSoloedAudioTrack,
  type AudioTrack,
  type AudioTrackMutes,
  type AudioTrackVolumes,
  type AvailableAudioTracks,
} from "../editor/audio-preview";
import { useI18n } from "../i18n";

export interface PreviewAudioMixerProps {
  availableTracks: AvailableAudioTracks;
  audioMutes: AudioTrackMutes;
  trackVolumes: AudioTrackVolumes;
  onChangeTrackVolume: (track: AudioTrack, volume: number) => void;
  onToggleAudioMute: (track: AudioTrack) => void;
  onSoloAudioTrack: (track: AudioTrack) => void;
  onResetPreviewMix: () => void;
}

const TRACK_INFO = {
  video: { icon: Film, color: "#a8c7fa", zh: "原声", en: "Source" },
  voice: { icon: Mic, color: "#81c995", zh: "人声", en: "Voice" },
  bgm: { icon: Music, color: "#c58af9", zh: "BGM", en: "BGM" },
  sfx: { icon: Sparkles, color: "#fdd663", zh: "音效", en: "SFX" },
};

interface VolumeSliderProps {
  label: string;
  volume: number;
  onChange: (volume: number) => void;
}

export function VolumeSlider({ label, volume, onChange }: VolumeSliderProps) {
  const { t } = useI18n();
  const percent = Math.round(volume * 100);
  const fill = percent / MAX_PREVIEW_VOLUME;
  const resetLabel = t(`将${label}还原到 100%`, `Reset ${label} to 100%`);
  return (
    <>
      <input
        type="range"
        className="preview-volume h-5 min-w-0 flex-1 cursor-pointer"
        aria-label={label}
        aria-valuetext={`${percent}%`}
        title={t("100% 为原始音量，过度放大可能失真", "100% is the original level. Boosting may distort loud audio.")}
        min={0}
        max={MAX_PREVIEW_VOLUME * 100}
        step={1}
        value={percent}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber / 100)}
        style={{
          background: `linear-gradient(#9aa0a6, #9aa0a6) center / 1px 10px no-repeat,
            linear-gradient(to right, currentColor ${fill}%, #494c50 ${fill}%) center / 100% 4px no-repeat`,
        }}
      />
      <button
        type="button"
        title={resetLabel}
        aria-label={resetLabel}
        onClick={() => onChange(1)}
        className={`w-8 shrink-0 text-right font-mono text-[11px] tabular-nums hover:underline ${
          percent > 100 ? "font-semibold text-[#fdd663]" : ""
        }`}
      >
        {percent}%
      </button>
    </>
  );
}

/** Each row matches the height of its corresponding timeline lane. */
export function PreviewAudioMixer(props: PreviewAudioMixerProps & { mixAdjusted: boolean }) {
  const { t } = useI18n();
  const { availableTracks, audioMutes, trackVolumes } = props;
  const soloed = getSoloedAudioTrack(audioMutes, availableTracks);
  const tracks = AUDIO_TRACKS.filter((track) => availableTracks[track]);
  return (
    <div
      data-testid="review-audio-mixer"
      role="group"
      aria-label={t("预览混音", "Preview mixer")}
      className="flex w-full flex-col gap-1 py-0.5 text-[11px] font-medium"
    >
      <div className="flex h-3.5 items-center justify-between text-[10px] text-[#9aa0a6]">
        <span title={t("音量仅用于本机预览，不影响导出", "Local preview levels do not affect export")}>
          {t("预览音量 · 不影响导出", "Preview only")}
        </span>
        <button
          type="button"
          disabled={!props.mixAdjusted}
          onClick={props.onResetPreviewMix}
          title={t("还原所有分轨音量，取消静音和独奏", "Reset track volumes, mutes and solo")}
          className="flex items-center gap-1 text-[#a8c7fa] hover:text-white disabled:text-[#777b80]"
        >
          <RotateCcw className="h-2.5 w-2.5" /> {t("重置", "Reset")}
        </button>
      </div>
      {!availableTracks.video && (
        <div className="flex h-7 items-center gap-1 px-1 text-[#9aa0a6]">
          <Film className="h-3 w-3" /> {t("画面轨", "Video")}
        </div>
      )}
      {tracks.map((track) => {
        const info = TRACK_INFO[track];
        const name = t(info.zh, info.en);
        const label = track === "video" ? t("视频原声", "Video source") : name;
        const muted = audioMutes[track] || trackVolumes[track] === 0;
        const Icon = muted ? VolumeX : info.icon;
        const muteLabel = muted ? t(`取消静音${label}`, `Unmute ${label}`) : t(`静音${label}`, `Mute ${label}`);
        const soloLabel = soloed === track ? t("取消独奏", "End solo") : t(`独奏${label}`, `Solo ${label}`);
        return (
          <div
            key={track}
            className={`flex items-center gap-1.5 ${track === "video" ? "h-7" : "h-5"}`}
            style={{ color: muted ? "#9aa0a6" : info.color }}
          >
            <button
              type="button"
              aria-label={muteLabel}
              aria-pressed={muted}
              title={tracks.length > 1
                ? t(`${muteLabel} · Alt+点击或右键独奏`, `${muteLabel} · Alt+click or right-click to solo`)
                : muteLabel}
              onClick={(e) => {
                if (e.altKey && tracks.length > 1) props.onSoloAudioTrack(track);
                else props.onToggleAudioMute(track);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (tracks.length > 1) props.onSoloAudioTrack(track);
              }}
              className="flex h-5 w-[60px] shrink-0 items-center gap-1 rounded px-1 hover:bg-white/10"
            >
              <Icon className="h-3 w-3 shrink-0" />
              <span className={muted ? "line-through" : ""}>{name}</span>
            </button>
            {tracks.length > 1 && (
              <button
                type="button"
                title={soloLabel}
                aria-label={soloLabel}
                aria-pressed={soloed === track}
                onClick={() => props.onSoloAudioTrack(track)}
                className="h-[18px] w-[18px] shrink-0 rounded bg-white/[0.07] font-mono text-[10px] font-semibold hover:bg-white/15"
                style={soloed === track ? { backgroundColor: info.color, color: "#131314" } : undefined}
              >
                S
              </button>
            )}
            <VolumeSlider
              label={t(`${label}音量`, `${label} volume`)}
              volume={trackVolumes[track]}
              onChange={(volume) => props.onChangeTrackVolume(track, volume)}
            />
          </div>
        );
      })}
    </div>
  );
}
