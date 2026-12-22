# Pie AICut 数值范围

通过 `GET /api/contract?section=ranges` 读取本表。修改字段后，在仓库根目录运行 `pnpm exec tsx tools/generate-agent-ranges.mjs` 重新生成。

## 查表方法

- `project` 表示工程根节点，`v2` 表示多轨导出。数组元素写作 `[]`，固定位置从 `[0]` 开始，`[key]` 表示任意键。
- 方括号包含端点，圆括号排除端点。未声明表示字段未设置上下限。默认值来自字段自身声明，破折号表示未直接声明数值默认值。省略整个父对象时，父级默认配置可能不同。
- 表中列出数字分支和受限数组的项数。联合类型还可能支持其他写法，跨字段关系仍按工程校验执行。预设、主题和运行时可另行提供默认值。

## 共用时间锚点

下列字段支持 `TimeAnchor` 的数值分支。节拍 `beat` 从 0 开始，关键词序号 `occurrence` 从 1 开始。变速关键帧的 `at` 不接受关键词，`easeRange` 的起点必须小于终点。

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `TimeAnchor.sec` | 数值 | ≥ 0 | — |
| `TimeAnchor.pct` | 数值 | [0, 1] | — |
| `TimeAnchor.offsetSec` | 数值 | 未声明 | — |
| `TimeAnchor.occurrence` | 整数 | ≥ 1 | — |
| `TimeAnchor.beat` | 整数 | ≥ 0 | — |

- `project.effects[].from`
- `project.effects[].to`
- `project.scenes[].camera[].at`
- `project.scenes[].camera916[].at`
- `project.scenes[].territoryChanges[].at`
- `project.scenes[].routeEvents[].from`
- `project.scenes[].routeEvents[].to`
- `project.scenes[].pip[].from`
- `project.scenes[].pip[].to`
- `project.scenes[].motionCards[].items[].at`
- `project.scenes[].motionCards[].from`
- `project.scenes[].motionCards[].to`
- `project.scenes[].iconStickers[].from`
- `project.scenes[].iconStickers[].to`
- `project.scenes[].sfxEvents[].at`
- `project.scenes[].videoClips[].speedRamp.keys[].at`
- `project.scenes[].videoClips[].keyframes[].at`
- `project.scenes[].videoClips[].from`
- `project.scenes[].videoClips[].to`
- `project.scenes[].scene3dClips[].keyframes[].at`
- `project.scenes[].scene3dClips[].from`
- `project.scenes[].scene3dClips[].to`
- `project.scenes[].imageClips[].keyframes[].at`
- `project.scenes[].imageClips[].from`
- `project.scenes[].imageClips[].to`
- `project.scenes[].textClips[].keyframes[].at`
- `project.scenes[].textClips[].from`
- `project.scenes[].textClips[].to`
- `project.scenes[].effects[].from`
- `project.scenes[].effects[].to`
- `project.scenes[].mapKit.marks[].from`
- `project.scenes[].mapKit.marks[].to`
- `project.scenes[].mapKit.areas[].from`
- `project.scenes[].mapKit.areas[].to`
- `project.scenes[].mapKit.equipment[].from`
- `project.scenes[].mapKit.equipment[].to`
- `project.scenes[].mapKit.equipment[].gone`
- `project.scenes[].mapKit.equipment[].fate.at`
- `project.scenes[].mapKit.title.from`
- `project.scenes[].mapKit.title.to`

## 工程与时间线

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.schemaVersion` | 常量 | 1 | — |
| `project.meta.maxCaptionCharsPerLine` | 整数 | [1, 200] | — |
| `project.meta.fps` | 整数 | [15, 120] | 30 |
| `project.meta.resolution[0]` | 整数 | > 0 | 1920 |
| `project.meta.resolution[1]` | 整数 | > 0 | 1080 |
| `project.scenes` | 数组项数 | ≥ 1 | — |
| `project.scenes[].leadSec` | 数值 | ≥ 0 | 0.3 |
| `project.scenes[].tailSec` | 数值 | ≥ 0 | 0.7 |

## 视频、画中画与变速

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.scenes[].videoClips[].rect[0]` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].rect[1]` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].rect[2]` | 数值 | (0, 1] | — |
| `project.scenes[].videoClips[].rect[3]` | 数值 | (0, 1] | — |
| `project.scenes[].videoClips[].sourceRotate` | 枚举 | 0、90、180、270 | — |
| `project.scenes[].videoClips[].backdrop.blurPx` | 数值 | [0, 120] | 48 |
| `project.scenes[].videoClips[].backdrop.brightness` | 数值 | [0, 2.5] | 0.55 |
| `project.scenes[].videoClips[].backdrop.scale` | 数值 | [1, 3] | 1 |
| `project.scenes[].videoClips[].trimInSec` | 数值 | ≥ 0 | 0 |
| `project.scenes[].videoClips[].playbackRate` | 数值 | [0.05, 16] | 1 |
| `project.scenes[].videoClips[].speedRamp.keys` | 数组项数 | ≥ 1 | — |
| `project.scenes[].videoClips[].speedRamp.keys[].rate` | 数值 | [0.05, 16] | — |
| `project.scenes[].videoClips[].speedRamp.keys[].easeRange[0]` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].speedRamp.keys[].easeRange[1]` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].volume` | 数值 | [0, 2] | 1 |
| `project.scenes[].videoClips[].fadeSec` | 数值 | [0, 2] | — |
| `project.scenes[].videoClips[].audioFadeSec` | 数值 | [0, 0.5] | — |
| `project.scenes[].videoClips[].opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].videoClips[].zoomTracks[].startSec` | 数值 | ≥ 0 | — |
| `project.scenes[].videoClips[].zoomTracks[].endSec` | 数值 | > 0 | — |
| `project.scenes[].videoClips[].zoomTracks[].x` | 数值 | [0, 1] | 0.5 |
| `project.scenes[].videoClips[].zoomTracks[].y` | 数值 | [0, 1] | 0.5 |
| `project.scenes[].videoClips[].zoomTracks[].toX` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].zoomTracks[].toY` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].zoomTracks[].zoom` | 数值 | [1, 5] | 1.8 |
| `project.scenes[].videoClips[].zoomTracks[].easeSec` | 数值 | [0.05, 3] | 0.35 |
| `project.scenes[].videoClips[].cursorTrack.scale` | 数值 | [0.4, 3] | 1 |
| `project.scenes[].videoClips[].cursorTrack.smoothMs` | 数值 | [0, 250] | 45 |
| `project.scenes[].videoClips[].cursorTrack.hideIdleSec` | 数值 | [0, 30] | 0 |
| `project.scenes[].videoClips[].cursorTrack.timeOffsetSec` | 数值 | 未声明 | 0 |
| `project.scenes[].videoClips[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].videoClips[].enter.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].videoClips[].enter.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].videoClips[].exit.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].videoClips[].exit.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].videoClips[].motion.intensity` | 数值 | [0, 2] | — |
| `project.scenes[].videoClips[].motion.speed` | 数值 | [0.1, 4] | — |
| `project.scenes[].videoClips[].keyframes[].x` | 数值 | [-1, 1] | — |
| `project.scenes[].videoClips[].keyframes[].y` | 数值 | [-1, 1] | — |
| `project.scenes[].videoClips[].keyframes[].scale` | 数值 | [0.05, 6] | — |
| `project.scenes[].videoClips[].keyframes[].rotationDeg` | 数值 | [-360, 360] | — |
| `project.scenes[].videoClips[].keyframes[].opacity` | 数值 | [0, 1] | — |
| `project.scenes[].videoClips[].keyframes[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].videoClips[].radius` | 数值 | [0, 200] | — |
| `project.scenes[].videoClips[].borderWidth` | 数值 | [0, 16] | — |
| `project.scenes[].videoClips[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].videoClips[].brightness` | 数值 | [0, 2.5] | — |
| `project.scenes[].videoClips[].contrast` | 数值 | [0, 2.5] | — |
| `project.scenes[].videoClips[].saturate` | 数值 | [0, 2.5] | — |
| `project.scenes[].videoClips[].sfxVolume` | 数值 | [0, 2] | — |

## 图片与贴纸

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.scenes[].iconStickers[].x` | 数值 | [0, 1] | 0.5 |
| `project.scenes[].iconStickers[].y` | 数值 | [0, 1] | 0.5 |
| `project.scenes[].iconStickers[].size` | 数值 | [0.02, 0.6] | 0.08 |
| `project.scenes[].iconStickers[].strokeWidth` | 数值 | [0.5, 6] | 2 |
| `project.scenes[].iconStickers[].rotationDeg` | 数值 | [-360, 360] | 0 |
| `project.scenes[].iconStickers[].opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].iconStickers[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].iconStickers[].sfxVolume` | 数值 | [0, 2] | — |
| `project.scenes[].imageClips[].rect[0]` | 数值 | [0, 1] | — |
| `project.scenes[].imageClips[].rect[1]` | 数值 | [0, 1] | — |
| `project.scenes[].imageClips[].rect[2]` | 数值 | (0, 1] | — |
| `project.scenes[].imageClips[].rect[3]` | 数值 | (0, 1] | — |
| `project.scenes[].imageClips[].fadeSec` | 数值 | [0, 2] | — |
| `project.scenes[].imageClips[].opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].imageClips[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].imageClips[].enter.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].imageClips[].enter.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].imageClips[].exit.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].imageClips[].exit.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].imageClips[].motion.intensity` | 数值 | [0, 2] | — |
| `project.scenes[].imageClips[].motion.speed` | 数值 | [0.1, 4] | — |
| `project.scenes[].imageClips[].keyframes[].x` | 数值 | [-1, 1] | — |
| `project.scenes[].imageClips[].keyframes[].y` | 数值 | [-1, 1] | — |
| `project.scenes[].imageClips[].keyframes[].scale` | 数值 | [0.05, 6] | — |
| `project.scenes[].imageClips[].keyframes[].rotationDeg` | 数值 | [-360, 360] | — |
| `project.scenes[].imageClips[].keyframes[].opacity` | 数值 | [0, 1] | — |
| `project.scenes[].imageClips[].keyframes[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].imageClips[].radius` | 数值 | [0, 200] | — |
| `project.scenes[].imageClips[].borderWidth` | 数值 | [0, 16] | — |
| `project.scenes[].imageClips[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].imageClips[].brightness` | 数值 | [0, 2.5] | — |
| `project.scenes[].imageClips[].contrast` | 数值 | [0, 2.5] | — |
| `project.scenes[].imageClips[].saturate` | 数值 | [0, 2.5] | — |
| `project.scenes[].imageClips[].sfxVolume` | 数值 | [0, 2] | — |

## 文字、字幕与旁白

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.captionStyle.fontSize` | 数值 | [8, 1000] | — |
| `project.captionStyle.fontWeight` | 整数 | [100, 900] | — |
| `project.captionStyle.letterSpacing` | 数值 | [-0.3, 3] | — |
| `project.captionStyle.lineHeight` | 数值 | [0.5, 4] | — |
| `project.captionStyle.x` | 数值 | [0, 1] | — |
| `project.captionStyle.y` | 数值 | [0, 1] | — |
| `project.captionStyle.maxWidth` | 数值 | [0.02, 1] | — |
| `project.captionStyle.maxCharsPerLine` | 整数 | [1, 200] | — |
| `project.captionStyle.strokeWidth` | 数值 | [0, 60] | — |
| `project.captionStyle.shadowBlur` | 数值 | [0, 200] | — |
| `project.captionStyle.shadowX` | 数值 | [-200, 200] | — |
| `project.captionStyle.shadowY` | 数值 | [-200, 200] | — |
| `project.captionStyle.box.paddingX` | 数值 | [0, 500] | — |
| `project.captionStyle.box.paddingY` | 数值 | [0, 500] | — |
| `project.captionStyle.box.radius` | 数值 | [0, 1000] | — |
| `project.captionStyle.box.borderWidth` | 数值 | [0, 60] | — |
| `project.scenes[].voice.durationSec` | 数值 | > 0 | — |
| `project.scenes[].voice.captions[].fontSize` | 数值 | [8, 1000] | — |
| `project.scenes[].voice.captions[].fontWeight` | 整数 | [100, 900] | — |
| `project.scenes[].voice.captions[].letterSpacing` | 数值 | [-0.3, 3] | — |
| `project.scenes[].voice.captions[].lineHeight` | 数值 | [0.5, 4] | — |
| `project.scenes[].voice.captions[].x` | 数值 | [0, 1] | — |
| `project.scenes[].voice.captions[].y` | 数值 | [0, 1] | — |
| `project.scenes[].voice.captions[].maxWidth` | 数值 | [0.02, 1] | — |
| `project.scenes[].voice.captions[].maxCharsPerLine` | 整数 | [1, 200] | — |
| `project.scenes[].voice.captions[].strokeWidth` | 数值 | [0, 60] | — |
| `project.scenes[].voice.captions[].shadowBlur` | 数值 | [0, 200] | — |
| `project.scenes[].voice.captions[].shadowX` | 数值 | [-200, 200] | — |
| `project.scenes[].voice.captions[].shadowY` | 数值 | [-200, 200] | — |
| `project.scenes[].voice.captions[].box.paddingX` | 数值 | [0, 500] | — |
| `project.scenes[].voice.captions[].box.paddingY` | 数值 | [0, 500] | — |
| `project.scenes[].voice.captions[].box.radius` | 数值 | [0, 1000] | — |
| `project.scenes[].voice.captions[].box.borderWidth` | 数值 | [0, 60] | — |
| `project.scenes[].voice.captions[].start` | 数值 | ≥ 0 | — |
| `project.scenes[].voice.captions[].end` | 数值 | ≥ 0 | — |
| `project.scenes[].voice.captions[].words[].start` | 数值 | ≥ 0 | — |
| `project.scenes[].voice.captions[].words[].end` | 数值 | ≥ 0 | — |
| `project.scenes[].voice.captions[].spans` | 数组项数 | ≥ 1 | — |
| `project.scenes[].voice.captions[].spans[].fontSize` | 数值 | [8, 1000] | — |
| `project.scenes[].voice.captions[].spans[].fontWeight` | 整数 | [100, 900] | — |
| `project.scenes[].voice.captions[].spans[].strokeWidth` | 数值 | [0, 60] | — |
| `project.scenes[].textClips[].spans` | 数组项数 | ≥ 1 | — |
| `project.scenes[].textClips[].spans[].fontSize` | 数值 | [8, 1000] | — |
| `project.scenes[].textClips[].spans[].fontWeight` | 整数 | [100, 900] | — |
| `project.scenes[].textClips[].spans[].strokeWidth` | 数值 | [0, 60] | — |
| `project.scenes[].textClips[].box.paddingX` | 数值 | [0, 500] | — |
| `project.scenes[].textClips[].box.paddingY` | 数值 | [0, 500] | — |
| `project.scenes[].textClips[].box.radius` | 数值 | [0, 1000] | — |
| `project.scenes[].textClips[].box.borderWidth` | 数值 | [0, 60] | — |
| `project.scenes[].textClips[].x` | 数值 | [-1, 2] | 0.5 |
| `project.scenes[].textClips[].y` | 数值 | [-1, 2] | 0.5 |
| `project.scenes[].textClips[].fontSize` | 数值 | [8, 1000] | 72 |
| `project.scenes[].textClips[].fontWeight` | 整数 | [100, 900] | 600 |
| `project.scenes[].textClips[].letterSpacing` | 数值 | [-0.3, 3] | 0 |
| `project.scenes[].textClips[].lineHeight` | 数值 | [0.5, 4] | 1.3 |
| `project.scenes[].textClips[].maxWidth` | 数值 | [0.02, 2] | — |
| `project.scenes[].textClips[].strokeWidth` | 数值 | [0, 60] | 0 |
| `project.scenes[].textClips[].shadowBlur` | 数值 | [0, 200] | 0 |
| `project.scenes[].textClips[].shadowX` | 数值 | [-200, 200] | 0 |
| `project.scenes[].textClips[].shadowY` | 数值 | [-200, 200] | 0 |
| `project.scenes[].textClips[].rotationDeg` | 数值 | [-360, 360] | 0 |
| `project.scenes[].textClips[].opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].textClips[].fadeSec` | 数值 | [0, 2] | — |
| `project.scenes[].textClips[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].textClips[].enter.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].textClips[].enter.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].textClips[].exit.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].textClips[].exit.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].textClips[].motion.intensity` | 数值 | [0, 2] | — |
| `project.scenes[].textClips[].motion.speed` | 数值 | [0.1, 4] | — |
| `project.scenes[].textClips[].keyframes[].x` | 数值 | [-1, 1] | — |
| `project.scenes[].textClips[].keyframes[].y` | 数值 | [-1, 1] | — |
| `project.scenes[].textClips[].keyframes[].scale` | 数值 | [0.05, 6] | — |
| `project.scenes[].textClips[].keyframes[].rotationDeg` | 数值 | [-360, 360] | — |
| `project.scenes[].textClips[].keyframes[].opacity` | 数值 | [0, 1] | — |
| `project.scenes[].textClips[].keyframes[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].textClips[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].textClips[].sfxVolume` | 数值 | [0, 2] | — |
| `project.scenes[].captionStyle.fontSize` | 数值 | [8, 1000] | — |
| `project.scenes[].captionStyle.fontWeight` | 整数 | [100, 900] | — |
| `project.scenes[].captionStyle.letterSpacing` | 数值 | [-0.3, 3] | — |
| `project.scenes[].captionStyle.lineHeight` | 数值 | [0.5, 4] | — |
| `project.scenes[].captionStyle.x` | 数值 | [0, 1] | — |
| `project.scenes[].captionStyle.y` | 数值 | [0, 1] | — |
| `project.scenes[].captionStyle.maxWidth` | 数值 | [0.02, 1] | — |
| `project.scenes[].captionStyle.maxCharsPerLine` | 整数 | [1, 200] | — |
| `project.scenes[].captionStyle.strokeWidth` | 数值 | [0, 60] | — |
| `project.scenes[].captionStyle.shadowBlur` | 数值 | [0, 200] | — |
| `project.scenes[].captionStyle.shadowX` | 数值 | [-200, 200] | — |
| `project.scenes[].captionStyle.shadowY` | 数值 | [-200, 200] | — |
| `project.scenes[].captionStyle.box.paddingX` | 数值 | [0, 500] | — |
| `project.scenes[].captionStyle.box.paddingY` | 数值 | [0, 500] | — |
| `project.scenes[].captionStyle.box.radius` | 数值 | [0, 1000] | — |
| `project.scenes[].captionStyle.box.borderWidth` | 数值 | [0, 60] | — |

## 音频与音效

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.scenes[].sfxEvents[].volume` | 数值 | [0, 2] | — |
| `project.scenes[].sfxEvents[].pitch` | 数值 | [0.5, 2] | — |
| `project.scenes[].sfxEvents[].durationSec` | 数值 | [0.04, 4] | — |
| `project.scenes[].sfxEvents[].variant` | 整数 | [1, 3] | — |
| `project.audio.bgm.duckGain` | 数值 | [0, 1] | 0.32 |
| `project.audio.bgm.openGain` | 数值 | [0, 1] | 0.65 |
| `project.audio.bgm.fadeSec` | 数值 | ≥ 0 | 0.6 |
| `project.audio.targetLufs` | 数值 | [-30, -5] | -14 |
| `project.audio.truePeakDb` | 数值 | [-6, 0] | -1.5 |
| `project.audio.beatGrid.bpm` | 数值 | [20, 400] | — |
| `project.audio.beatGrid.beats` | 数组项数 | ≤ 20000 | — |
| `project.audio.beatGrid.beats[]` | 数值 | ≥ 0 | — |
| `project.audio.beatGrid.downbeats` | 数组项数 | ≤ 5000 | — |
| `project.audio.beatGrid.downbeats[]` | 数值 | ≥ 0 | — |

## 动效卡片、场景、特效与转场

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.themeOverrides[key]` | 数值 | 未声明 | — |
| `project.effects[].from.abs` | 数值 | ≥ 0 | — |
| `project.effects[].to.abs` | 数值 | ≥ 0 | — |
| `project.scenes[].motionCards[].decimals` | 整数 | [0, 6] | — |
| `project.scenes[].motionCards[].maxValue` | 数值 | > 0 | — |
| `project.scenes[].motionCards[].columns` | 数组项数 | [2, 6] | — |
| `project.scenes[].motionCards[].target[0]` | 数值 | [0, 1] | — |
| `project.scenes[].motionCards[].target[1]` | 数值 | [0, 1] | — |
| `project.scenes[].motionCards[].targetRadius` | 数值 | [0.02, 0.45] | — |
| `project.scenes[].motionCards[].points` | 数组项数 | ≤ 12 | — |
| `project.scenes[].motionCards[].points[].x` | 数值 | [0, 1] | — |
| `project.scenes[].motionCards[].points[].y` | 数值 | [0, 1] | — |
| `project.scenes[].motionCards[].items[].value` | 数值 | 未声明 | — |
| `project.scenes[].motionCards[].items[].decimals` | 整数 | [0, 6] | — |
| `project.scenes[].motionCards[].scale` | 数值 | [0.6, 1.6] | — |
| `project.scenes[].motionCards[].backdropDim` | 数值 | [0, 1] | 0 |
| `project.scenes[].motionCards[].enter.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].motionCards[].enter.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].motionCards[].exit.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].motionCards[].exit.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].motionCards[].tempo` | 数值 | [0.25, 4] | — |
| `project.scenes[].motionCards[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].motionCards[].sfxVolume` | 数值 | [0, 2] | — |
| `project.scenes[].transitionOut.durationSec` | 数值 | [0.05, 4] | 0.5 |
| `project.scenes[].transitionOut.sfxVolume` | 数值 | [0, 2] | — |
| `project.scenes[].effects[].from.abs` | 数值 | ≥ 0 | — |
| `project.scenes[].effects[].to.abs` | 数值 | ≥ 0 | — |
| `project.scenes[].background.colors` | 数组项数 | [1, 3] | — |
| `project.scenes[].background.angleDeg` | 数值 | [-360, 360] | 90 |

## 地图与镜头

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project.map.bakedBasemap.boundsMeters[0]` | 数值 | 未声明 | — |
| `project.map.bakedBasemap.boundsMeters[1]` | 数值 | 未声明 | — |
| `project.map.bakedBasemap.boundsMeters[2]` | 数值 | 未声明 | — |
| `project.map.bakedBasemap.boundsMeters[3]` | 数值 | 未声明 | — |
| `project.map.bakedBasemap.lon0` | 数值 | [-180, 180] | — |
| `project.map.bakedBasemap.lat0` | 数值 | [-90, 90] | — |
| `project.map.projection.lon0` | 数值 | [-180, 180] | 104.5 |
| `project.map.projection.lat0` | 数值 | [-90, 90] | 35 |
| `project.map.bounds[0]` | 数值 | 未声明 | 72 |
| `project.map.bounds[1]` | 数值 | 未声明 | 16 |
| `project.map.bounds[2]` | 数值 | 未声明 | 136 |
| `project.map.bounds[3]` | 数值 | 未声明 | 54 |
| `project.map.elevation.exaggeration` | 数值 | [0.1, 10] | 2.2 |
| `project.map.elevation.reliefHeightKm` | 数值 | [0, 120] | 24 |
| `project.map.lighting.sunAzimuthDeg` | 数值 | [0, 360] | 315 |
| `project.map.lighting.sunAltitudeDeg` | 数值 | [5, 85] | 36 |
| `project.map.lighting.shadowSoftness` | 数值 | [0, 1] | 0.45 |
| `project.map.lighting.ambientOcclusion` | 数值 | [0, 1] | 0.55 |
| `project.map.rivers.minScaleRank` | 整数 | [1, 12] | 7 |
| `project.map.rivers.opacity` | 数值 | [0, 1] | — |
| `project.map.rivers.widthScale` | 数值 | [0.25, 4] | — |
| `project.map.rivers.custom[].waypoints` | 数组项数 | ≥ 2 | — |
| `project.map.rivers.custom[].waypoints[][0]` | 数值 | 未声明 | — |
| `project.map.rivers.custom[].waypoints[][1]` | 数值 | 未声明 | — |
| `project.map.rivers.custom[].widthPx` | 数值 | [0.5, 20] | 3.2 |
| `project.map.rivers.custom[].label.dx` | 数值 | 未声明 | 0 |
| `project.map.rivers.custom[].label.dy` | 数值 | 未声明 | 0 |
| `project.map.labelScale` | 数值 | [0.6, 2] | — |
| `project.map.lakes.opacity` | 数值 | [0, 1] | — |
| `project.map.borders.opacity` | 数值 | [0, 1] | — |
| `project.factions[key].fillOpacity` | 数值 | [0, 1] | — |
| `project.places[].lon` | 数值 | [-180, 180] | — |
| `project.places[].lat` | 数值 | [-90, 90] | — |
| `project.routes[].waypoints` | 数组项数 | ≥ 2 | — |
| `project.routes[].waypoints[][0]` | 数值 | 未声明 | — |
| `project.routes[].waypoints[][1]` | 数值 | 未声明 | — |
| `project.routes[].widthPx` | 数值 | [1, 24] | 5 |
| `project.routes[].arrowScale` | 数值 | [0, 3] | — |
| `project.routes[].label.dx` | 数值 | 未声明 | 0 |
| `project.routes[].label.dy` | 数值 | 未声明 | 0 |
| `project.portraitLayout.titleSize` | 数值 | [8, 256] | — |
| `project.portraitLayout.titleY` | 数值 | [0, 1] | — |
| `project.portraitLayout.labelSize` | 数值 | [8, 256] | — |
| `project.portraitLayout.labelY` | 数值 | [0, 1] | — |
| `project.portraitLayout.captionSize` | 数值 | [8, 256] | — |
| `project.portraitLayout.captionY` | 数值 | [0, 1] | — |
| `project.portraitLayout.contentY` | 数值 | [0.16, 0.84] | — |
| `project.scenes[].camera` | 数组项数 | ≥ 1 | — |
| `project.scenes[].camera[].center[0]` | 数值 | 未声明 | — |
| `project.scenes[].camera[].center[1]` | 数值 | 未声明 | — |
| `project.scenes[].camera[].widthKm` | 数值 | > 0 | — |
| `project.scenes[].camera[].pitchDeg` | 数值 | [0, 70] | 0 |
| `project.scenes[].camera[].bearingDeg` | 数值 | [-180, 180] | 0 |
| `project.scenes[].camera916[].center[0]` | 数值 | 未声明 | — |
| `project.scenes[].camera916[].center[1]` | 数值 | 未声明 | — |
| `project.scenes[].camera916[].widthKm` | 数值 | > 0 | — |
| `project.scenes[].camera916[].pitchDeg` | 数值 | [0, 70] | 0 |
| `project.scenes[].camera916[].bearingDeg` | 数值 | [-180, 180] | 0 |
| `project.scenes[].territoryChanges[].durationSec` | 数值 | ≥ 0 | 0.8 |
| `project.scenes[].routeEvents[].fadeOutSec` | 数值 | [0, 5] | — |
| `project.scenes[].scene3dClips[].post.bloomStrength` | 数值 | [0, 3] | — |
| `project.scenes[].scene3dClips[].post.bloomRadius` | 数值 | [0, 2] | — |
| `project.scenes[].scene3dClips[].post.bloomThreshold` | 数值 | [0, 2] | — |
| `project.scenes[].scene3dClips[].post.vignette` | 数值 | [0, 1] | — |
| `project.scenes[].scene3dClips[].post.exposure` | 数值 | [0.1, 4] | — |
| `project.scenes[].scene3dClips[].fov` | 数值 | [10, 120] | 40 |
| `project.scenes[].scene3dClips[].renderScale` | 数值 | [0.25, 2] | 1 |
| `project.scenes[].scene3dClips[].params[key]` | 数值 | 未声明 | — |
| `project.scenes[].scene3dClips[].paramsSchema[key].default` | 数值 | 未声明 | — |
| `project.scenes[].scene3dClips[].paramsSchema[key].min` | 数值 | 未声明 | — |
| `project.scenes[].scene3dClips[].paramsSchema[key].max` | 数值 | 未声明 | — |
| `project.scenes[].scene3dClips[].paramsSchema[key].step` | 数值 | 未声明 | — |
| `project.scenes[].scene3dClips[].rect[0]` | 数值 | [0, 1] | — |
| `project.scenes[].scene3dClips[].rect[1]` | 数值 | [0, 1] | — |
| `project.scenes[].scene3dClips[].rect[2]` | 数值 | (0, 1] | — |
| `project.scenes[].scene3dClips[].rect[3]` | 数值 | (0, 1] | — |
| `project.scenes[].scene3dClips[].fadeSec` | 数值 | [0, 2] | — |
| `project.scenes[].scene3dClips[].opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].scene3dClips[].zIndex` | 数值 | [-100, 100] | — |
| `project.scenes[].scene3dClips[].enter.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].scene3dClips[].enter.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].scene3dClips[].exit.durationSec` | 数值 | [0.05, 3] | — |
| `project.scenes[].scene3dClips[].exit.distance` | 数值 | [0.02, 1] | — |
| `project.scenes[].scene3dClips[].motion.intensity` | 数值 | [0, 2] | — |
| `project.scenes[].scene3dClips[].motion.speed` | 数值 | [0.1, 4] | — |
| `project.scenes[].scene3dClips[].keyframes[].x` | 数值 | [-1, 1] | — |
| `project.scenes[].scene3dClips[].keyframes[].y` | 数值 | [-1, 1] | — |
| `project.scenes[].scene3dClips[].keyframes[].scale` | 数值 | [0.05, 6] | — |
| `project.scenes[].scene3dClips[].keyframes[].rotationDeg` | 数值 | [-360, 360] | — |
| `project.scenes[].scene3dClips[].keyframes[].opacity` | 数值 | [0, 1] | — |
| `project.scenes[].scene3dClips[].keyframes[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].scene3dClips[].radius` | 数值 | [0, 200] | — |
| `project.scenes[].scene3dClips[].borderWidth` | 数值 | [0, 16] | — |
| `project.scenes[].scene3dClips[].blurPx` | 数值 | [0, 40] | — |
| `project.scenes[].scene3dClips[].brightness` | 数值 | [0, 2.5] | — |
| `project.scenes[].scene3dClips[].contrast` | 数值 | [0, 2.5] | — |
| `project.scenes[].scene3dClips[].saturate` | 数值 | [0, 2.5] | — |
| `project.scenes[].scene3dClips[].sfxVolume` | 数值 | [0, 2] | — |
| `project.scenes[].transform.x` | 数值 | 未声明 | 0 |
| `project.scenes[].transform.y` | 数值 | 未声明 | 0 |
| `project.scenes[].transform.scale` | 数值 | [0.1, 10] | 1 |
| `project.scenes[].transform.rotationDeg` | 数值 | [-360, 360] | 0 |
| `project.scenes[].transform.opacity` | 数值 | [0, 1] | 1 |
| `project.scenes[].mapKit.shots[].at` | 数值 | [0, 1] | 0 |
| `project.scenes[].mapKit.shots[].durSec` | 数值 | [0.1, 12] | — |
| `project.scenes[].mapKit.shots[].focus` | 数组项数 | ≥ 1 | — |
| `project.scenes[].mapKit.shots[].minKm` | 数值 | [60, 12000] | 600 |
| `project.scenes[].mapKit.shots[].fill` | 数值 | [0.15, 0.98] | 0.6 |
| `project.scenes[].mapKit.shots[].safe[0]` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.shots[].safe[1]` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.shots[].safe[2]` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.shots[].safe[3]` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.shots[].driftZoom` | 数值 | [0.85, 1.3] | 1.03 |
| `project.scenes[].mapKit.notes[].at` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.ripples[].delay` | 数值 | [0, 1] | 0 |
| `project.scenes[].mapKit.ranges[].km` | 数值 | > 0 | — |
| `project.scenes[].mapKit.ranges[].from` | 数值 | [0, 1] | 0.08 |
| `project.scenes[].mapKit.ranges[].to` | 数值 | [0, 1] | 0.35 |
| `project.scenes[].mapKit.ranges[].off` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.pointers[].from` | 数值 | [0, 1] | 0.08 |
| `project.scenes[].mapKit.pointers[].to` | 数值 | [0, 1] | 0.92 |
| `project.scenes[].mapKit.marks` | 数组项数 | ≤ 80 | — |
| `project.scenes[].mapKit.marks[].at[0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.marks[].at[1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.marks[].at` | 数组项数 | ≥ 1 | — |
| `project.scenes[].mapKit.marks[].at[][0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.marks[].at[][1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.marks[].dx` | 数值 | [-600, 600] | — |
| `project.scenes[].mapKit.marks[].dy` | 数值 | [-600, 600] | — |
| `project.scenes[].mapKit.marks[].scale` | 数值 | [0.4, 3] | — |
| `project.scenes[].mapKit.marks[].from` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.marks[].to` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.areas` | 数组项数 | ≤ 40 | — |
| `project.scenes[].mapKit.areas[].ring` | 数组项数 | [3, 4000] | — |
| `project.scenes[].mapKit.areas[].ring[][0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.areas[].ring[][1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.areas[].circle.at[0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.areas[].circle.at[1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.areas[].circle.km` | 数值 | > 0 | — |
| `project.scenes[].mapKit.areas[].fillOpacity` | 数值 | [0, 1] | 0.2 |
| `project.scenes[].mapKit.areas[].labelAt[0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.areas[].labelAt[1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.areas[].from` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.areas[].to` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment` | 数组项数 | ≤ 40 | — |
| `project.scenes[].mapKit.equipment[].at[0]` | 数值 | [-180, 180] | — |
| `project.scenes[].mapKit.equipment[].at[1]` | 数值 | [-90, 90] | — |
| `project.scenes[].mapKit.equipment[].from` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].to` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].gone` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].along[0]` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].along[1]` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].count` | 整数 | [1, 24] | 1 |
| `project.scenes[].mapKit.equipment[].fate.at` | 数值 | [0, 1] | — |
| `project.scenes[].mapKit.equipment[].size` | 数值 | [16, 160] | 34 |
| `project.scenes[].mapKit.equipment[].dx` | 数值 | [-600, 600] | — |
| `project.scenes[].mapKit.equipment[].dy` | 数值 | [-600, 600] | — |
| `project.scenes[].mapKit.equipment[].names` | 数组项数 | ≤ 24 | — |
| `project.scenes[].mapKit.counter.fromValue` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.counter.toValue` | 数值 | 未声明 | — |
| `project.scenes[].mapKit.counter.from` | 数值 | [0, 1] | 0.1 |
| `project.scenes[].mapKit.counter.to` | 数值 | [0, 1] | 0.85 |
| `project.scenes[].mapKit.tone.night` | 数值 | [0, 1] | 0 |
| `project.scenes[].mapKit.tone.haze` | 数值 | [0, 1] | 0 |
| `project.scenes[].mapKit.title.from` | 数值 | [0, 1] | 0.1 |
| `project.scenes[].mapKit.title.to` | 数值 | [0, 1] | 0.6 |
| `project.scenes[].mapKit.title.dy` | 数值 | 未声明 | 0 |

## 多轨导出

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `v2.schemaVersion` | 常量 | 2 | — |
| `v2.meta.maxCaptionCharsPerLine` | 整数 | [1, 200] | — |
| `v2.meta.fps` | 整数 | [15, 120] | 30 |
| `v2.meta.resolution[0]` | 整数 | > 0 | 1920 |
| `v2.meta.resolution[1]` | 整数 | > 0 | 1080 |
| `v2.meta.sourceSchemaVersion` | 整数 | 未声明 | — |
| `v2.tracks[].clips[].start.absSec` | 数值 | ≥ 0 | — |
| `v2.tracks[].clips[].start.overlapSec` | 数值 | [-60, 60] | 0 |
| `v2.tracks[].clips[].start.offsetSec` | 数值 | 未声明 | 0 |
| `v2.tracks[].clips[].end.absSec` | 数值 | ≥ 0 | — |
| `v2.tracks[].clips[].end.overlapSec` | 数值 | [-60, 60] | 0 |
| `v2.tracks[].clips[].end.offsetSec` | 数值 | 未声明 | 0 |
| `v2.tracks[].clips[].durationSec` | 数值 | > 0 | — |
| `v2.tracks[].clips[].transitionIn.durationSec` | 数值 | [0, 5] | 0.4 |
| `v2.tracks[].clips[].transitionOut.durationSec` | 数值 | [0, 5] | 0.4 |

## 资产清单

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `registry.schemaVersion` | 常量 | 1 | 1 |
| `registry.assets[].schemaVersion` | 常量 | 1 | 1 |
| `registry.assets[].paramsSchema[key].default` | 数值 | 未声明 | — |
| `registry.assets[].paramsSchema[key].min` | 数值 | 未声明 | — |
| `registry.assets[].paramsSchema[key].max` | 数值 | 未声明 | — |
| `registry.assets[].paramsSchema[key].step` | 数值 | 未声明 | — |
| `registry.assets[].durationSec` | 数值 | > 0 | — |
| `registry.assets[].bpm` | 数值 | > 0 | — |
| `registry.assets[].sizeBytes` | 整数 | ≥ 0 | — |
| `registry.assets[].defaultVolume` | 数值 | [0, 2] | — |

## 声明式动效

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `motion.schemaVersion` | 常量 | 1 | 1 |
| `motion.width` | 数值 | 未声明 | 680 |
| `motion.height` | 数值 | 未声明 | 340 |
| `motion.padding` | 数值 | [0, 160] | 24 |
| `motion.nodes` | 数组项数 | ≤ 200 | — |
| `motion.nodes[][type=box].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].width` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].height` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].radius` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].fillOpacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].strokeOpacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=box].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].width` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].height` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].radius` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].fillOpacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=rect].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].cx` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].cy` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].r` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].fillOpacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=circle].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].x1` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].y1` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].x2` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].y2` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=line].dash` | 数组项数 | ≤ 8 | — |
| `motion.nodes[][type=line].dash[]` | 数值 | ≥ 0 | — |
| `motion.nodes[][type=line].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=path].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=path].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=path].scale` | 数值 | 未声明 | — |
| `motion.nodes[][type=path].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=path].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].fontSize` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].fontWeight` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].fillOpacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].maxWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=text].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].size` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].strokeWidth` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].drawProgress` | 数值 | 未声明 | — |
| `motion.nodes[][type=icon].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=group].x` | 数值 | 未声明 | — |
| `motion.nodes[][type=group].y` | 数值 | 未声明 | — |
| `motion.nodes[][type=group].scale` | 数值 | 未声明 | — |
| `motion.nodes[][type=group].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=group].children` | 数组项数 | ≤ 200 | — |
| `motion.nodes[][type=repeat].opacity` | 数值 | 未声明 | — |
| `motion.nodes[][type=repeat].startX` | 数值 | 未声明 | — |
| `motion.nodes[][type=repeat].startY` | 数值 | 未声明 | — |
| `motion.nodes[][type=repeat].stepX` | 数值 | 未声明 | — |
| `motion.nodes[][type=repeat].stepY` | 数值 | 未声明 | — |
| `motion.nodes[][type=repeat].children` | 数组项数 | ≤ 200 | — |

## 官方资产参数

下表按 `资产 ID.参数名` 列出内置清单 `paramsSchema` 的数值范围。可通过 `assets_list` 查看参数含义。

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `transition-zoom-fade.scale` | 数值 | [0.04, 0.4] | 0.14 |
| `transition-glitch-cut.intensity` | 数值 | [0.1, 1] | 0.7 |
| `effect-vignette.strength` | 数值 | [0, 1] | 0.38 |
| `effect-tech-grid.opacity` | 数值 | [0.02, 0.6] | 0.16 |
| `effect-tech-grid.spacing` | 数值 | [24, 120] | 56 |
| `effect-film-grain.intensity` | 数值 | [0, 1] | 0.22 |
| `effect-warm-vintage.amount` | 数值 | [0, 1] | 0.3 |
| `effect-rgb-glitch.amount` | 数值 | [0, 1] | 0.45 |
| `motion-title-hero.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-formula-callout.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-code-card.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-flow-steps.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-metric-bars.scale` | 数值 | [0.6, 1.6] | 1 |
| `theme-gemini-obsidian.radius` | 数值 | [0, 36] | 20 |
| `theme-gemini-obsidian.borderWidth` | 数值 | [0, 6] | 1.5 |
| `theme-gemini-obsidian.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-gemini-obsidian.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-gemini-obsidian.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-parchment-antique.radius` | 数值 | [0, 36] | 6 |
| `theme-parchment-antique.borderWidth` | 数值 | [0, 6] | 1.5 |
| `theme-parchment-antique.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-parchment-antique.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-parchment-antique.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `motion-chapter-card.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-lower-third.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-quote-highlight.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-kpi-counter.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-compare-split.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-timeline-axis.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-line-chart.scale` | 数值 | [0.6, 1.6] | 1 |
| `theme-editorial-paper.radius` | 数值 | [0, 36] | 4 |
| `theme-editorial-paper.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-editorial-paper.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-editorial-paper.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-editorial-paper.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-documentary-noir.radius` | 数值 | [0, 36] | 2 |
| `theme-documentary-noir.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-documentary-noir.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-documentary-noir.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-documentary-noir.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-blackboard-math.radius` | 数值 | [0, 36] | 10 |
| `theme-blackboard-math.borderWidth` | 数值 | [0, 6] | 1.5 |
| `theme-blackboard-math.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-blackboard-math.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-blackboard-math.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-swiss-mono.radius` | 数值 | [0, 36] | 0 |
| `theme-swiss-mono.borderWidth` | 数值 | [0, 6] | 2 |
| `theme-swiss-mono.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-swiss-mono.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-swiss-mono.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-apple-keynote.radius` | 数值 | [0, 36] | 22 |
| `theme-apple-keynote.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-apple-keynote.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-apple-keynote.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-apple-keynote.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-apple-pro-dark.radius` | 数值 | [0, 36] | 22 |
| `theme-apple-pro-dark.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-apple-pro-dark.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-apple-pro-dark.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-apple-pro-dark.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-linear-midnight.radius` | 数值 | [0, 36] | 14 |
| `theme-linear-midnight.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-linear-midnight.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-linear-midnight.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-linear-midnight.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-notion-warm.radius` | 数值 | [0, 36] | 10 |
| `theme-notion-warm.borderWidth` | 数值 | [0, 6] | 1 |
| `theme-notion-warm.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-notion-warm.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-notion-warm.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-vox-journal.radius` | 数值 | [0, 36] | 4 |
| `theme-vox-journal.borderWidth` | 数值 | [0, 6] | 1.5 |
| `theme-vox-journal.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-vox-journal.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-vox-journal.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `theme-cyber-neon.radius` | 数值 | [0, 36] | 12 |
| `theme-cyber-neon.borderWidth` | 数值 | [0, 6] | 1.5 |
| `theme-cyber-neon.cardScale` | 数值 | [0.7, 1.5] | 1 |
| `theme-cyber-neon.fontScale` | 数值 | [0.75, 1.5] | 1 |
| `theme-cyber-neon.captionScale` | 数值 | [0.7, 1.6] | 1 |
| `effect-paper-texture.grain` | 数值 | [0, 1] | 0.5 |
| `effect-paper-texture.opacity` | 数值 | [0, 1] | 1 |
| `effect-aurora-gradient.intensity` | 数值 | [0, 1] | 0.55 |
| `effect-aurora-gradient.speed` | 数值 | [0, 1] | 0.12 |
| `motion-callout-spotlight.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-bullet-list.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-donut-chart.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-data-table.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-kinetic-callout.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-media-camera.intensity` | 数值 | [0.2, 2] | 1 |
| `motion-media-scroll.radius` | 数值 | [0, 36] | 16 |
| `motion-media-punchin.scale` | 数值 | [1.1, 1.5] | 1.26 |
| `motion-media-punchin.blurBg` | 数值 | [0, 16] | 0 |
| `effect-magnifier.x` | 数值 | [0, 1] | 0.38 |
| `effect-magnifier.y` | 数值 | [0, 1] | 0.42 |
| `effect-magnifier.toX` | 数值 | [0, 1] | 0.62 |
| `effect-magnifier.toY` | 数值 | [0, 1] | 0.55 |
| `effect-magnifier.zoom` | 数值 | [1.2, 5] | 2 |
| `effect-magnifier.radius` | 数值 | [0.06, 0.4] | 0.16 |
| `effect-focus-zoom.x` | 数值 | [0, 1] | 0.62 |
| `effect-focus-zoom.y` | 数值 | [0, 1] | 0.4 |
| `effect-focus-zoom.zoom` | 数值 | [1.1, 4] | 1.8 |
| `effect-focus-zoom.easeSec` | 数值 | [0.2, 2] | 0.6 |
| `motion-keystroke-badge.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-cursor-click.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-pen-annotate.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-kinetic-type.scale` | 数值 | [0.6, 1.6] | 1 |
| `motion-kinetic-type.tempo` | 数值 | [0.25, 4] | 1 |
| `transition-zoom-through.amount` | 数值 | [0.5, 8] | 3.2 |
| `transition-zoom-through.flash` | 数值 | [0, 1] | 0.55 |
| `transition-whip-blur.flash` | 数值 | [0, 1] | 0.18 |
| `transition-spin-blur.degrees` | 数值 | [5, 180] | 32 |
| `transition-flash-cut.flash` | 数值 | [0, 1] | 0.95 |
| `effect-flash.intensity` | 数值 | [0, 1] | 0.85 |
| `effect-flash.decaySec` | 数值 | [0.02, 3] | 0.22 |
| `effect-shake.amplitude` | 数值 | [0, 120] | 18 |
| `effect-shake.frequency` | 数值 | [1, 40] | 16 |
| `effect-shake.rotationDeg` | 数值 | [0, 10] | 0.8 |
| `effect-zoom-punch.amount` | 数值 | [1, 3] | 1.15 |
| `effect-zoom-punch.x` | 数值 | [0, 1] | 0.5 |
| `effect-zoom-punch.y` | 数值 | [0, 1] | 0.5 |
| `effect-zoom-punch.releaseSec` | 数值 | [0.02, 4] | 0.35 |
| `effect-zoom-punch.hold` | 数值 | [0, 1] | 0 |
| `effect-strobe.rateHz` | 数值 | [1, 30] | 12 |
| `effect-strobe.duty` | 数值 | [0.1, 0.9] | 0.5 |

## 桌面 MCP 输入字段

此表读取桌面端内置工具的 `inputSchema`。未声明上下限时也要遵守下面的运行时约束。插件参数以当前实例的 `tools/list` 为准。

| 字段 | 类型 | 取值范围 | 默认值 |
| --- | --- | --- | --- |
| `project_get_context.timeSec` | 数值 | 未声明 | — |
| `render_frame_at.timeSec` | 数值 | 未声明 | — |
| `render_frame_at.width` | 整数 | 未声明 | 1280 |
| `render_strip.startSec` | 数值 | 未声明 | — |
| `render_strip.endSec` | 数值 | 未声明 | — |
| `render_strip.count` | 整数 | 未声明 | 4 |
| `qc_check.timeSec` | 数值 | 未声明 | — |
| `icons_search.limit` | 数值 | [1, 50] | 15 |
| `sfx_search.limit` | 数值 | [1, 200] | 15 |
| `media_detect_silences.thresholdDb` | 数值 | 未声明 | -38 |
| `media_detect_silences.minSilenceSec` | 数值 | 未声明 | 0.45 |
| `media_detect_silences.keepPaddingSec` | 数值 | 未声明 | 0.1 |
| `media_analyze_beats.minBpm` | 数值 | 未声明 | 70 |
| `media_analyze_beats.maxBpm` | 数值 | 未声明 | 190 |
| `media_analyze_beats.offsetSec` | 数值 | 未声明 | 0 |
| `media_index_visual.windowSec` | 数值 | 未声明 | 24 |
| `media_index_visual.maxWindows` | 整数 | 未声明 | 90 |
| `media_analyze_talking_head.windowSec` | 数值 | 未声明 | 24 |
| `media_analyze_talking_head.maxWindows` | 整数 | 未声明 | 90 |
| `media_analyze_talking_head.thresholdDb` | 数值 | 未声明 | -38 |
| `media_analyze_talking_head.minSilenceSec` | 数值 | 未声明 | 0.45 |
| `media_synthesize_voice.speed` | 数值 | 未声明 | 1 |
| `media_synthesize_voice.captionMaxChars` | 整数 | 未声明 | 26 |
| `media_synthesize_voice.sentencePauseMs` | 整数 | 未声明 | 220 |
| `project_create.fps` | 整数 | 未声明 | — |
| `layout_dump.timeSec` | 数值 | 未声明 | — |
| `layout_dump.width` | 整数 | 未声明 | 1920 |
| `render_preview_clip.startSec` | 数值 | 未声明 | — |
| `render_preview_clip.endSec` | 数值 | 未声明 | — |
| `render_preview_clip.fps` | 整数 | 未声明 | 15 |
| `render_preview_clip.width` | 整数 | 未声明 | 960 |
| `render_audio_clip.startSec` | 数值 | 未声明 | — |
| `render_audio_clip.endSec` | 数值 | 未声明 | — |
| `render_audio_clip.sampleRate` | 整数 | 未声明 | 24000 |
| `audio_qc_check.minBgmUnderVoiceDb` | 数值 | ≥ 0 | 12 |
| `audio_qc_check.maxSfxOverVoiceDb` | 数值 | 未声明 | 0 |
| `audio_qc_check.startSec` | 数值 | 未声明 | — |
| `audio_qc_check.endSec` | 数值 | 未声明 | — |
| `project_export_video.width` | 整数 | 未声明 | — |
| `project_export_video.height` | 整数 | 未声明 | — |
| `project_export_video.fps` | 整数 | 未声明 | — |
| `project_export_video.startSec` | 数值 | 未声明 | — |
| `project_export_video.endSec` | 数值 | 未声明 | — |
| `tasks_config.maxConcurrentExports` | 整数 | [1, 3] | — |
| `tasks_config.maxConcurrentAi` | 整数 | [1, 4] | — |

## 桌面端常用运行时约束

以下范围来自桌面端实现，输入超出范围时部分工具会自动调整。

- 工程帧率为 15–120。视频导出帧率为 10–60，宽度 320–3840、高度 180–3840，宽高向下取偶数。
- `render_frame_at` 与 `layout_dump` 的 `width` 为 320–1920，`render_strip.count` 为 2–12。竖屏检查中的 `width` 指长边。
- `render_preview_clip` 的 `width` 为 320–1280，帧率为 5–30，单段最长 15 秒。`render_audio_clip.sampleRate` 为 8000–48000 Hz。
- 视觉索引的 `windowSec` 请求值为 4–120 秒，`maxWindows` 为 1–240。长素材可能按窗口总量调整实际步长。
- `media_synthesize_voice` 的 `speed` 为 0.5–2，`captionMaxChars` 为 12–80，`sentencePauseMs` 为 0–1000。
