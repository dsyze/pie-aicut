import { MappieProjectSchema, type MappieProject } from "./index.js";

/**
 * Built-in 16-second 2-scene starter project covering East Asia / China.
 * Uses real LAEA projection + Terrarium DEM + animated march routes so
 * MapPie Studio launches immediately with a live documentary map.
 */
export function createChinaStarterProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "china-relief-starter",
      title: "历史地图演示：长江与中原山河推镜（Cycles 8K 烘焙底图）",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      geopack: "asset://official/geopack-china-cycles-8k",
      bakedBasemap: {
        url: "asset://official/geopack-china-cycles-8k/basemap.webp",
        boundsMeters: [-3800000.0, -2288806.484679719, 3800000.0, 2511193.515320281],
        lon0: 104.0,
        lat0: 35.0,
        mode: "cycles-basemap",
      },
      projection: {
        type: "laea",
        lon0: 104.0,
        lat0: 35.0,
      },
      bounds: [73.0, 18.0, 135.0, 54.0],
      elevation: {
        source: "terrarium",
        exaggeration: 4.0,
        reliefHeightKm: 28.0,
      },
      lighting: {
        sunAzimuthDeg: 315,
        sunAltitudeDeg: 30,
        shadowSoftness: 0.45,
        ambientOcclusion: 0.65,
      },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: true, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {
      qg: { name: "清朝 / 旧秩序", fill: "#8a7f68", stroke: "#c4b89c", legend: true },
      gm: { name: "革命方 / 推进路线", fill: "#3f9a8c", stroke: "#86d0c2", legend: true },
      qj: { name: "北洋南下路线", fill: "#b85c4f", stroke: "#e49d92", legend: true },
    },
    places: [
      { id: "beijing", name: "北京", lon: 116.4, lat: 39.9, tier: "capital" },
      { id: "xian", name: "西安", lon: 108.94, lat: 34.26, tier: "major" },
      { id: "chengdu", name: "成都", lon: 104.07, lat: 30.67, tier: "major" },
      { id: "wuchang", name: "武昌", lon: 114.31, lat: 30.55, tier: "capital" },
      { id: "nanjing", name: "南京", lon: 118.8, lat: 32.05, tier: "major" },
      { id: "shanghai", name: "上海", lon: 121.47, lat: 31.23, tier: "major" },
      { id: "changsha", name: "长沙", lon: 112.94, lat: 28.23, tier: "city" },
      { id: "guangzhou", name: "广州", lon: 113.26, lat: 23.13, tier: "major" },
    ],
    routes: [
      {
        id: "r_yangtze_east",
        kind: "attack",
        faction: "gm",
        waypoints: [
          [114.31, 30.55],
          [115.9, 29.7],
          [117.2, 31.2],
          [118.8, 32.05],
        ],
        widthPx: 5.5,
      },
      {
        id: "r_north_south",
        kind: "attack",
        faction: "qj",
        waypoints: [
          [116.4, 39.9],
          [114.5, 36.6],
          [113.65, 34.75],
          [114.28, 30.6],
        ],
        widthPx: 5.0,
      },
      {
        id: "r_canton_hunan",
        kind: "dashed",
        faction: "gm",
        waypoints: [
          [113.26, 23.13],
          [113.1, 25.8],
          [112.94, 28.23],
          [114.31, 30.55],
        ],
        widthPx: 4.5,
      },
    ],
    media: [],
    scenes: [
      {
        id: "S01",
        title: "全境山河与三大地理走廊",
        yearLabel: "1911",
        dateLabel: "1911年10月",
        leadSec: 0.4,
        tailSec: 0.6,
        voice: {
          durationSec: 7.0,
          narration: "山脉与河流塑造了中国南北战略走廊，从高原到长江中下游平原，地形高低一目了然。",
          captions: [
            { text: "山脉与河流塑造了南北战略走廊", start: 0.0, end: 3.4 },
            { text: "从第一阶梯高原到长江中下游平原", start: 3.4, end: 7.0 },
          ],
        },
        camera: [
          { at: { pct: 0.0 }, center: [104.5, 35.0], widthKm: 4300, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1.0 }, center: [112.5, 32.2], widthKm: 2300, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        territoryChanges: [],
        routeEvents: [
          { routeId: "r_north_south", from: { pct: 0.2 }, to: { pct: 0.85 } },
          { routeId: "r_canton_hunan", from: { pct: 0.35 }, to: { pct: 0.95 } },
        ],
        visiblePlaces: ["beijing", "xian", "chengdu", "wuchang", "nanjing", "shanghai", "changsha", "guangzhou"],
        pip: [],
      },
      {
        id: "S02",
        title: "顺江东下：武昌到南京",
        yearLabel: "1911–1912",
        dateLabel: "1911年11月–12月",
        leadSec: 0.4,
        tailSec: 0.6,
        voice: {
          durationSec: 7.0,
          narration: "镜头推近长江中下游，水网与江岸地形串联起武昌、南京与上海三个关键节点。",
          captions: [
            { text: "镜头推近长江中下游水网走廊", start: 0.0, end: 3.5 },
            { text: "串联起武昌、南京与上海关键节点", start: 3.5, end: 7.0 },
          ],
        },
        camera: [
          { at: { pct: 0.0 }, center: [112.5, 32.2], widthKm: 2300, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1.0 }, center: [116.8, 31.1], widthKm: 1150, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        territoryChanges: [],
        routeEvents: [{ routeId: "r_yangtze_east", from: { keyword: "武昌" }, to: { pct: 0.92 } }],
        visiblePlaces: ["wuchang", "nanjing", "shanghai", "changsha", "xian"],
        pip: [],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}

/**
 * Built-in 28-second 3-scene AI Science documentary demo ("Why Attention Works")
 * demonstrating mixed WebGPU basemap + MotionGraphicsLayer + VideoLayer in v1.0.
 */
export function createAiScienceDemoProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "ai-science-transformer",
      title: "AI 科普演示：Transformer 为什么需要注意力机制",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      enabled: false,
      projection: { type: "laea", lon0: 105.0, lat0: 35.0 },
      bounds: [73.0, 18.0, 135.0, 54.0],
      elevation: { source: "terrarium", exaggeration: 3.4, reliefHeightKm: 24.0 },
      lighting: {
        sunAzimuthDeg: 315,
        sunAltitudeDeg: 30,
        shadowSoftness: 0.45,
        ambientOcclusion: 0.65,
      },
      stylePreset: "tactical-slate",
      rivers: { enabled: false, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {},
    places: [],
    routes: [],
    media: [],
    effects: [
      {
        asset: "asset://official/effect-tech-grid",
        enabled: true,
        params: { opacity: 0.16, spacing: 56, color: "#a8c7fa" },
      },
      {
        asset: "asset://official/effect-vignette",
        enabled: true,
        params: { strength: 0.34 },
      },
    ],
    scenes: [
      {
        id: "S01",
        title: "并行注意力流水线",
        yearLabel: "",
        dateLabel: "",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: {
          durationSec: 5.8,
          narration: "告别传统 RNN 串行瓶颈，自注意力机制让任意两个词元在一步矩阵运算中直接建立语义关联。",
          captions: [
            { text: "告别 RNN 串行瓶颈：一步建立全局语义关联", start: 0.0, end: 2.9 },
            { text: "Q · K · V 三矩阵投影驱动现代大模型基座", start: 2.9, end: 5.8 },
          ],
        },
        camera: [
          { at: { pct: 0 }, center: [108.0, 35.0], widthKm: 4200, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [113.5, 34.0], widthKm: 3200, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: [],
        transitionOut: {
          asset: "asset://official/transition-crossfade",
          durationSec: 0.36,
          sfx: "whoosh-fast",
          params: {},
        },
        iconStickers: [
          {
            id: "ic_sci_brain",
            icon: "brain-circuit",
            x: 0.88,
            y: 0.16,
            size: 0.075,
            color: "#86d0c2",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "float",
            sfx: "glint-sparkle",
            from: { pct: 0.08 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_hero",
            template: "title-hero",
            title: "为什么大模型必须用注意力机制？",
            subtitle: "第一性原理 · 从 O(N) 串行递推到 O(1) 全局路径",
            anchor: "top-left",
            accentColor: "#e8c87a",
            backdropDim: 0.45,
            sfx: "reveal-shimmer",
            from: { pct: 0.0 },
            to: { pct: 0.35 },
          },
          {
            id: "mc_flow",
            template: "flow-steps",
            title: "Scaled Dot-Product Attention 计算流",
            subtitle: "实时张量管线可视化",
            items: [
              { label: "1. Input Tokens", detail: "词嵌入向量 X" },
              { label: "2. Q / K / V 投影", detail: "线性映射到子空间" },
              { label: "3. Attention 权重", detail: "softmax(QKᵀ / √d_k)" },
              { label: "4. 上下文输出", detail: "加权汇总全局语义" },
            ],
            anchor: "center",
            accentColor: "#86d0c2",
            backdropDim: 0.58,
            sfx: "pop-soft",
            from: { pct: 0.32 },
            to: { pct: 0.98 },
          },
        ],
      },
      {
        id: "S02",
        title: "核心公式与路径复杂度对比",
        yearLabel: "",
        dateLabel: "",
        leadSec: 0.1,
        tailSec: 0.2,
        voice: {
          durationSec: 5.2,
          narration: "点积后除以根号 dk 防止梯度消失，长程依赖信息直达耗时缩短至常数级。",
          captions: [
            { text: "缩放因子 √d_k 避免 Softmax 落入饱和区", start: 0.0, end: 2.6 },
            { text: "任意词元间最大通信路径缩短为 O(1)", start: 2.6, end: 5.2 },
          ],
        },
        camera: [
          { at: { pct: 0 }, center: [113.5, 34.0], widthKm: 3200, pitchDeg: 0, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [116.4, 35.5], widthKm: 2400, pitchDeg: 14, ease: "easeInOutCubic" },
        ],
        visiblePlaces: [],
        sfxEvents: [
          { id: "sfx_sci_bar", sfx: "chart-rise", at: { sec: 1.8 }, volume: 0.55 },
          { id: "sfx_sci_pen", sfx: "marker-swipe", at: { sec: 1.0 }, volume: 0.6 },
        ],
        transitionOut: {
          asset: "asset://official/transition-wipe-left",
          durationSec: 0.36,
          sfx: "whip-pan",
          params: { accentColor: "#a8c7fa" },
        },
        iconStickers: [
          {
            id: "ic_sci_bolt",
            icon: "solid-bolt",
            x: 0.89,
            y: 0.15,
            size: 0.07,
            color: "#e8c87a",
            bgColor: "theme-surface",
            bgShape: "circle",
            animation: "pulse",
            from: { pct: 0.18 },
            to: { pct: 0.98 },
          },
        ],
        motionCards: [
          {
            id: "mc_formula",
            template: "formula-callout",
            title: "核心缩放点积注意力公式",
            subtitle: "Vaswani et al., 2017",
            body: "Attention(Q, K, V) = softmax( (Q · Kᵀ) / √d_k ) · V",
            items: [
              { label: "Q · Kᵀ", detail: "成对相似度打分" },
              { label: "÷ √d_k", detail: "方差稳定防梯度消失" },
              { label: "× V", detail: "动态汇聚上下文特征" },
            ],
            anchor: "top-left",
            accentColor: "#e8c87a",
            backdropDim: 0.62,
            sfx: "data-blip",
            from: { pct: 0.05 },
            to: { pct: 1.0 },
          },
          {
            id: "mc_bars",
            template: "metric-bars",
            title: "GPU 并行吞吐相对效率（千 Token/s）",
            items: [
              { label: "RNN / LSTM 串行", value: 18, detail: "受限于时间步依赖" },
              { label: "1D Conv 局部窗口", value: 52, detail: "需堆叠多层扩展视野" },
              { label: "Self-Attention 全局", value: 96, highlight: true, detail: "全序列矩阵并算" },
            ],
            anchor: "bottom-right",
            accentColor: "#3f9a8c",
            backdropDim: 0.0,
            from: { pct: 0.12 },
            to: { pct: 1.0 },
          },
        ],
      },
      {
        id: "S03",
        title: "极简内核实现与算力实测合成",
        yearLabel: "",
        dateLabel: "",
        leadSec: 0.1,
        tailSec: 0.25,
        voice: {
          durationSec: 5.2,
          narration: "映射到工程代码只有核心几行张量乘法，同时叠加实拍或仿真视频片段完成一条完整的科普出片。",
          captions: [
            { text: "映射至工程代码只需核心几行矩阵乘加", start: 0.0, end: 2.6 },
            { text: "同一审片流直接支持图表 + 代码 + 视频混合出片", start: 2.6, end: 5.2 },
          ],
        },
        camera: [
          { at: { pct: 0 }, center: [116.4, 35.5], widthKm: 2400, pitchDeg: 14, ease: "easeInOutCubic" },
          { at: { pct: 1 }, center: [118.0, 32.0], widthKm: 1800, pitchDeg: 0, ease: "easeInOutCubic" },
        ],
        visiblePlaces: [],
        sfxEvents: [
          { id: "sfx_sci_done", sfx: "success-chord", at: { sec: 3.4 }, volume: 0.55 },
        ],
        iconStickers: [
          {
            id: "ic_sci_cpu",
            icon: "cpu",
            x: 0.89,
            y: 0.15,
            size: 0.072,
            color: "#86d0c2",
            bgColor: "theme-surface",
            bgShape: "rounded",
            animation: "pop",
            from: { pct: 0.1 },
            to: { pct: 0.96 },
          },
        ],
        motionCards: [
          {
            id: "mc_code",
            template: "code-card",
            title: "attention_kernel.ts",
            subtitle: "打字机逐行揭示",
            body: [
              "const scores = matmul(Q, transpose(K));",
              "const scaled = mulScalar(scores, 1 / Math.sqrt(dk));",
              "const weights = softmaxLastAxis(scaled);",
              "return matmul(weights, V);",
            ].join("\n"),
            anchor: "top-left",
            accentColor: "#86d0c2",
            backdropDim: 0.56,
            sfx: "typewriter-key",
            from: { pct: 0.04 },
            to: { pct: 0.96 },
          },
          {
            id: "mc_run_keys",
            template: "keystroke-badge",
            kicker: "WebGPU Bench",
            title: "运行张量算子基准",
            items: [{ label: "Ctrl" }, { label: "Enter" }],
            anchor: "lower-third",
            sfx: "click-crisp",
            from: { sec: 2.8 },
            to: { pct: 0.96 },
          },
        ],
        videoClips: [
          {
            id: "v_demo",
            file: "gpu-cluster-broll.mp4",
            caption: "算力集群推理实录 (VideoLayer)",
            layout: "pip-right",
            trimInSec: 0,
            opacity: 1,
            from: { pct: 0.1 },
            to: { pct: 0.95 },
          },
        ],
      },
    ],
    audio: {
      bgm: {
        file: "asset://official/bgm-km-impact-prelude/impact-prelude.mp3",
        loop: true,
        duckGain: 0.16,
        openGain: 0.4,
        fadeSec: 0.7,
      },
      targetLufs: -14.0,
      truePeakDb: -1.5,
    },
  });
}

/**
 * Pure dark studio canvas starter without DEM map tiles (instant 0ms open for AI-driven video editing).
 */
export function createBlankStudioProject(): MappieProject {
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: "blank-studio",
      title: "空白视频工程",
      fps: 30,
      aspect: "16:9",
      resolution: [1920, 1080],
      renderMode: "2d",
    },
    map: {
      enabled: false,
      projection: { type: "laea", lon0: 104.5, lat0: 35.0 },
      bounds: [72, 16, 136, 54],
      elevation: { source: "terrarium", exaggeration: 2.0, reliefHeightKm: 20 },
      lighting: {
        sunAzimuthDeg: 315,
        sunAltitudeDeg: 35,
        shadowSoftness: 0.45,
        ambientOcclusion: 0.55,
      },
      stylePreset: "mappie-classic-dark",
      rivers: { enabled: false, minScaleRank: 7 },
      inset: { enabled: false, preset: "south-china-sea", position: "bottom-left" },
    },
    factions: {},
    places: [],
    routes: [],
    media: [],
    scenes: [
      {
        id: "S01",
        title: "开场画布",
        yearLabel: "",
        dateLabel: "",
        leadSec: 0.2,
        tailSec: 0.3,
        voice: {
          durationSec: 9.5,
          narration: "",
          captions: [],
        },
        camera: [
          {
            at: { pct: 0 },
            center: [104.5, 35.0],
            widthKm: 3600,
            pitchDeg: 0,
            ease: "easeInOutCubic",
          },
        ],
        visiblePlaces: [],
        motionCards: [
          {
            id: "mc_blank_ready",
            template: "title-hero",
            title: "空白画布已就绪",
            subtitle: "通过本地 AI 端口推入脚本、动效卡片、视频片段或地图图层即可开始审片",
            anchor: "center",
            accentColor: "#a8c7fa",
            backdropDim: 0,
            from: { pct: 0 },
            to: { pct: 1 },
          },
        ],
      },
    ],
    audio: { targetLufs: -14.0, truePeakDb: -1.5 },
  });
}
