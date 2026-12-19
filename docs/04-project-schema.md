# 04 · 开放工程规范（`project.mappie.json` v1）

`project.mappie.json` 是 MapPie Studio 最核心的架构枢纽：
- **桌面 GUI 编辑器**本质上是它的可视化读写器；
- **WebGPU 渲染引擎**本质上是它的纯函数求值器；
- **AI Agent（Claude / Gemini / Codex）**可以直接按本 Schema 生成一份完整初稿工程，用户拖进软件 60fps 精修后 2 分钟出片。

---

## 1. 工程文件夹结构（`.mappie` 目录约定）

每个视频项目是一个普通文件夹（可直接纳入 Git 管理，无黑盒私有二进制工程格式）：

```text
my-xinhai-project/
├── project.mappie.json      # 唯一主工程清单（v1 JSON Schema 校验）
├── geo/
│   ├── territories.geojson  # 疆域 / 行省多边形（带稳定 regionId）
│   ├── overlays.geojson     # 省界描金、铁路、运河等叠加线面
│   └── inset.geojson        # 可选附图框矢量（如南海诸岛）
├── media/
│   └── photos/              # 画中画历史照片与来源元数据 (photo-sources.json)
└── audio/
    ├── voiceover/           # 按场次命名的旁白音频 (S01.mp3 ...)
    └── bgm/                 # 背景音乐
```

---

## 2. `project.mappie.json` 核心结构（v1 草案）

纯视频工程可以省略整个 `map`，或只写 `"map": { "enabled": false }`。如果填写 `map.projection`，字段值须为对象，例如 `{ "type": "laea", "lon0": 104.5, "lat0": 35 }`。`type` 目前只接受 `"laea"`，字符串形式的 `projection` 会报类型错误。

`scene.videoClips[]` 的 `playbackRate` 默认为 1，范围为 0.05–16。设置 `speedRamp` 时，源片时间等于 `trimInSec` 加上片段内速度曲线的积分。以下片段从 1 倍开始，逐渐加速至 3 倍，再保持到片尾。

```json
{
  "speedRamp": {
    "keys": [
      { "at": { "sec": 0 }, "rate": 1, "ease": "easeInOut" },
      { "at": { "pct": 0.75 }, "rate": 3, "ease": "hold" }
    ]
  }
}
```

`at.sec` 和 `at.pct` 均相对于片段入点。`at.beat` 使用项目鼓点的零基索引，支持 `offsetSec`。`ease` 作用于当前关键帧到下一关键帧之间，默认 `linear`，也支持 `hold`、`easeIn`、`easeOut` 和 `easeInOut`。如果多个锚点解析到同一时刻，使用最后一项。第一项之前和最后一项之后延续对应端点的速度。拆分缓动曲线时生成的可选 `easeRange` 保存原缓动的归一化子区间。

`upsert_video_clip` 可通过 `speedRamp.preserveDuration: true` 保持源片入点和出点，并重新计算时间轴上的 `to`。变速后的出点须在场景之内。

项目特效可用 `effects[].from: { "abs": 1.75 }` 与 `effects[].to: { "abs": 2.25 }` 指定项目时间。闪白、震屏和遮幅可以跨场景，结束时刻为开区间。

`scene.scene3dClips[]` 用于挂载确定性的 Three.js ESM 3D 场景片段（支持 `script`、`code` 或 `modelFile` 至少其一，默认 `zIndex: 5`、`studio: "studio-softbox"`），详见 [16-scene3d-and-blender-roadmap.md](16-scene3d-and-blender-roadmap.md)。

```jsonc
{
  "schemaVersion": 1,
  "meta": {
    "id": "xinhai-revolution",
    "title": "辛亥革命：从武昌到清帝退位（1911–1912）",
    "fps": 30,
    "aspect": "16:9",            // "16:9" | "9:16" | "4:3" | "3:4"
    "resolution": [1920, 1080],
    "renderMode": "2d"           // "2d" | "2.5d"
  },

  // 1. 唯一地理参照与实时地形光影（取代 basemap.meta.json + Blender 渲染参数）
  "map": {
    "projection": {
      "type": "laea",
      "lon0": 104.0,
      "lat0": 35.0
    },
    "bounds": [73.0, 18.0, 135.0, 54.0],
    "elevation": {
      "source": "terrarium",     // "terrarium" | "copernicus-local"
      "exaggeration": 2.2,
      "reliefHeightKm": 18.0     // 仅 2.5d 模式启用立体置换
    },
    "lighting": {
      "sunAzimuthDeg": 315,
      "sunAltitudeDeg": 38,
      "shadowSoftness": 0.45,
      "ambientOcclusion": 0.55
    },
    "stylePreset": "mappie-classic-dark",
    "rivers": { "enabled": true, "minScaleRank": 7 },
    "lakes": { "enabled": true },        // 湖泊盖在疆域填色之上
    "borders": { "mode": "faction" },    // "all" | "faction"（只画势力之间的界线）| "none"
    "labelScale": 1.25,                  // 地名字号倍率
    "territoryBlend": "srgb",            // "linear"（默认）| "srgb"（透明度观感同 CSS / SVG）
    "inset": {
      "enabled": true,
      "preset": "south-china-sea",
      "position": "bottom-left",
      "linkedRegionId": "zhili"  // 自动跟随主图某区域当前势力颜色
    }
  },

  // 2. 阵营色板
  "factions": {
    "qg":  { "name": "清朝", "fill": "#8a7f68", "stroke": "#c4b89c", "legend": true },
    "gm":  { "name": "革命方（宣布独立各省）", "fill": "#3f9a8c", "stroke": "#86d0c2", "legend": true, "fillOpacity": 0.3, "hatched": true },
    "pq":  { "name": "清帝退位以后", "fill": "#cfc8ba", "stroke": "#e6e0d4", "legend": false },
    "jpl": { "name": "日本统治（台湾）", "fill": "#b85c6b", "stroke": "#d88a96", "legend": true }
  },

  // 3. 实体库（全部采用真实经纬度，不绑定像素尺寸）
  "places": [
    { "id": "wuchang", "name": "武昌", "lon": 114.30, "lat": 30.55, "tier": "major" },
    { "id": "nanjing", "name": "南京", "lon": 118.80, "lat": 32.05, "tier": "major" }
  ],
  "routes": [
    {
      "id": "a15_hankou",
      "kind": "attack",          // "attack" | "retreat" | "dashed" | "railway" | "blockade" | "frontline" | "trail"
      "faction": "qj",
      "waypoints": [[114.20, 31.10], [114.28, 30.58]],
      "widthPx": 5.5
    }
  ],
  "media": [
    {
      "id": "S03-P01",
      "file": "media/photos/S03-P01.jpg",
      "caption": "孙中山（1905）",
      "license": "Public domain",
      "sourceUrl": "https://commons.wikimedia.org/wiki/File:Sun_Yat_Sen_in_1905.png"
    }
  ],

  // 4. 场次与时间轴（支持按秒或按旁白字幕关键词自动绑定！）
  "scenes": [
    {
      "id": "S01",
      "yearLabel": "1911",
      "dateLabel": "1911年10月10日",
      "leadSec": 0.3,
      "tailSec": 0.7,
      "voice": {
        "file": "audio/voiceover/S01.mp3",
        "durationSec": 17.16,
        "narration": "一九一一年十月十日晚上，武昌城里...",
        "captions": [
          { "text": "一九一一年十月十日晚上", "start": 0.0, "end": 2.1 }
        ]
      },
      // 相机关键帧（支持多段平滑推拉）
      "camera": [
        { "at": { "pct": 0.0 }, "center": [114.30, 30.55], "widthKm": 220, "pitchDeg": 0 },
        { "at": { "pct": 1.0 }, "center": [114.30, 30.55], "widthKm": 160, "pitchDeg": 0, "ease": "easeInOutCubic" }
      ],
      // 疆域归属切换（支持直接绑到字幕关键词！）
      "territoryChanges": [
        { "regionId": "hb", "toFaction": "gm", "at": { "keyword": "占领武昌" }, "durationSec": 0.8, "mode": "ripple" }
      ],
      // 路线绘制事件
      "routeEvents": [
        { "routeId": "a15_hankou", "from": { "keyword": "攻向楚望台" }, "to": { "keyword": "占领武昌" },
          "ease": "smooth", "until": "S03", "fadeOutSec": 2 }   // 保留到 S03 结束，再用 2 秒淡出
      ],
      // 历史地图组件：兵力框、闪点、叠加区域、装备图标（字段全表见 AGENT_API_CONTRACT.md §4.4）
      "mapKit": {
        "title": { "text": "武昌起义", "sub": "1911", "from": 0.12, "to": 0.6, "dy": -160 },
        "marks": [
          { "kind": "unit", "at": "wuchang", "faction": "gm", "text": "工程第八营", "unitSize": "battalion", "from": 0.2 },
          { "kind": "flash", "at": "hankou", "from": { "keyword": "攻向楚望台" } }
        ],
        "areas": [{ "circle": { "at": "wuchang", "km": 30 }, "faction": "gm", "dashed": true, "until": "S02" }],
        "equipment": [{ "icon": "artillery_towed", "on": "a15_hankou", "count": 3, "formation": "column" }]
      },
      // 显示的点位、名牌与画中画
      "visiblePlaces": ["wuchang", "hankou", "hanyang"],
      "overlays": [],
      "pip": []
    }
  ],

  // 5. 全局音频混音配置
  "audio": {
    "bgm": {
      "file": "audio/bgm/Kevin MacLeod - Crusade - Heavy Industry.mp3",
      "loop": true,
      "duckGain": 0.32,
      "openGain": 0.65,
      "fadeSec": 0.6
    },
    "targetLufs": -14.0,
    "truePeakDb": -1.5
  }
}
```

---

## 3. 时间锚点解析机制（`TimeAnchor`）

为了保留 `mappie-toolkit` 中极受好评的“换配音后动画自动重新对齐”能力，工程内所有动画事件的触发时刻均支持 4 种写法：

```ts
export type TimeAnchor =
  | { sec: number }                          // 场内绝对秒数
  | { pct: number }                          // 场内相对比例 [0, 1]
  | { keyword: string; offsetSec?: number; occurrence?: number } // 本场旁白字幕中第 occurrence（默认 1）次出现该关键词的时间戳
  | { beat: number; offsetSec?: number };    // project.audio.beatGrid.beats[beat]（全片绝对拍号），换算为场内秒数
```

每次加载或替换旁白 `captions` 时，引擎自动把所有 `{ keyword }` 解析为精确秒数；字幕条带 `words: [{ text, start, end }]`（逐词时间戳，`media_transcribe` 可直接给出）时精确到词，否则取该条字幕起点。`{ beat }` 依赖 `project.audio.beatGrid`（由 `media_analyze_beats(apply=true)` 或 patch `set_beat_grid` 写入），换 BGM 后重新检测即可让所有卡点自动跟随。关键词或拍号未命中时回退到场景 `leadSec`，编辑器时间轴上立即弹出黄色告警，点击可直接重新点选字幕词句。

### 3.1 快切 / 发布会节奏字段（v1 可选字段，旧工程零迁移）

| 位置 | 字段 | 说明 |
|---|---|---|
| `audio.beatGrid` | `{ bpm: 20..400, beats: number[]（绝对秒，≤20000）, downbeats?: number[], source?: string }` | 音乐节拍网格，驱动 `{ beat: n }` 锚点 |
| `captionStyle` / `scene.captionStyle` | `"documentary" \| "karaoke" \| "word-pop" \| "none" \| CaptionTypography` | 为常规字幕传入排版对象，可按工程、场景、单句逐级覆盖字体、颜色、阴影、底框与坐标。原四种模式仍可用 |
| `scene.voice.captions[].spans` / `scene.textClips[].spans` | `TextSpan[]` | 混排多段颜色、字号、字重及描边。按段拼接纯文本，字幕仍需传 text。底框用 `box`，文字层预设用 `style` |
| `scene.videoClips[].sourceRotate` | `0 \| 90 \| 180 \| 270` | 解码后顺时针校正角度，随后计算适配、裁切、推拉与光标 |
| `scene.videoClips[].backdrop` | `{ kind: "blur", blurPx?, brightness?, scale? }` | 使用同帧铺满模糊背景，前景保持独立布局 |
| `meta.safeArea` / `meta.maxCaptionCharsPerLine` | `douyin`、`xhs`、`wechat-channels`、`generic` / 1–200 | 竖屏参考遮挡区与字幕单行字数检查，详见[实拍口播](AGENT_API_CONTRACT.md#实拍口播字幕与版面)及[数值范围](AGENT_NUMERIC_RANGES.md) |
| `scene.voice.captions[].words` | `Array<{ text, start, end }>` | 逐词时间戳（与 cue 同一时间基准） |
| `scene.background` | `"#rrggbb"` / `"theme-canvas" \| "theme-accent" \| "theme-accent2" \| "theme-text" \| "theme-surface"` / `{ colors: 1–3 色, kind: "linear" \| "radial", angleDeg }` | 无地图画布的逐场景底色 / 渐变 |
| `motionCards[].enter` / `.exit` | `MediaTransitionSpec`（含 `"cut"`） | 卡片入出场；`"cut"` 为硬切，`exit: "cut"` 时卡片在 `to` 精确消失；省略保持 0.3s 淡入淡出 |
| `motionCards[].tempo` | `0.25..4` | 卡片内部动画速度倍率 |
| `motionCards[].kineticMode` / `.backdrop` | 见 [12-official-presets.md §8](12-official-presets.md) | `template: "kinetic-type"` 专用 |
| `motionCards[].items[].at` | `TimeAnchor` | `kinetic-type` 每个词/数字的精确出现时刻 |

---

## 4. `mappie-toolkit` 一键导入器映射（以 `071 辛亥革命` 为黄金基准）

`@mappie/importers` 将提供命令行与界面双入口，将 `E:\mappie-toolkit\examples\xinhai-revolution` 无损转换为 `project.mappie.json`：

| `mappie-toolkit` 源文件 | 映射目标 |
|---|---|
| `build/basemap.meta.json` | `map.projection` + `map.bounds` |
| `data/zones.geojson` + `regions-seeds.geojson` | `geo/territories.geojson`（保留 22 行省与种子点坐标） |
| `data/places.geojson` | `places[]` |
| `data/routes.geojson` | `routes[]` + `scenes[].routeEvents` |
| `src/data/areas.json` / `inset.json` | `geo/overlays.geojson` + `map.inset` |
| `src/data/voiceover.json` + `public/voiceover/*.mp3` | `scenes[].voice` + `audio/voiceover/` |
| `src/story.ts`（镜头、势力色、画中画、年份） | `factions` + `scenes[].camera` / `territoryChanges` / `pip` |
| `photo-sources.json` + `public/media/*.jpg` | `media[]` + `media/photos/` |
