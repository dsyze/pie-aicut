# 10 · Pie AICut 统一资产管理系统、转场特效与零服务器社区生态

> **核心目标**：将地理数据包、工程模板、动效组件、转场、特效/调色、公共品牌素材与视觉主题统一纳入**「官方源 + 本地自写 + 零服务器静态社区源」**的开放资产体系，并通过本地 HTTP/MCP 端口对 AI Agent 全面开放；同时严守**「单项目媒体归项目目录，资产库只存跨项目复用件」**边界，彻底解耦中国地图硬编码。

---

## 1. 严守边界：项目媒体 vs 可复用资产

- **单项目媒体（绝不进入资产库）**：某一条视频专属的 `project.mappie.json`、旁白录音 `voice_*.wav`、实拍 B-roll、临时截图，全部留在 **用户 / AI Agent 自己的项目工作目录**，由 Pie AICut 按路径直读（参见 [11-multimodal-agent-inspection.md](11-multimodal-agent-inspection.md)）。
- **全局可复用资产（存放在 `~/.pie-aicut/assets/`）**：仅保存跨项目复用的结构化能力——转场、特效/LUT、动效组件、地理包、主题、空模板，以及少数跨项目共享的品牌片头/水印/开源字体。

---

## 2. 7 类统一资产模型（`AssetKind`）

所有资产均以标准目录 + 根目录 **`asset.json`** 清单描述，并在工程 JSON 中统一以 **`asset://<source>/<id>[@version]`** URI 引用：

| `kind` | 含义 | 典型内容 | 信任级别 |
|---|---|---|---|
| `template` | 工程模板 | `project.mappie.json` 蓝图与默认场次 | `data` |
| `geopack` | 地理数据包 | GeoJSON、水系掩码、投影与范围预设、高程源配置 | `data` |
| `motion` | 动效组件 | 参数 Schema + 声明式渲染组件（流程图、公式、代码卡等） | `builtin` / `community-code` |
| `transition` | 场景转场 | 双帧混合与边界转场（叠化、闪黑、闪白、推拉、擦除、缩放、故障闪切） | `builtin` / `data` |
| `effect` | 画面特效与调色 | 后处理滤镜（暗角、科技网格、确定性胶片颗粒、复古暖调、赛博色差）与 `.cube` LUT | `builtin` / `data` |
| `media` | 公共品牌/字体素材 | 跨项目复用的频道片头、水印、开源字体、通用音效（**非单项目素材**，强约束 `license` 与 `attribution`） | `data` |
| `theme` | 视觉主题包 | 色板、字体栈、光照与默认特效组合 | `data` |

### 标准 `asset.json` 清单规范
```json
{
  "schemaVersion": 1,
  "id": "effect-film-grain",
  "kind": "effect",
  "name": "确定性胶片颗粒",
  "version": "1.0.0",
  "description": "基于帧时间确定性生成的细腻胶片噪点，预览与导出完全一致",
  "author": "Pie AICut Official",
  "license": "GPL-3.0-or-later",
  "attribution": "Pie AICut Built-in Effects",
  "trustLevel": "builtin",
  "tags": ["film", "grain", "cinematic"],
  "paramsSchema": {
    "intensity": { "type": "number", "label": "颗粒强度", "default": 0.22, "min": 0, "max": 1 }
  }
}
```

---

## 3. 零服务器静态社区生态（无需维护后端服务器）

采用与 **Homebrew Tap / Obsidian 社区插件索引** 一致的 **纯静态 Git 驱动分发协议**——零动态后端、零数据库、零服务器月租、不怕停服，且天然契合 GPLv3+ 开源治理：

1. **官方资产源**：托管在公开 GitHub 仓库（如 `pie-aicut-assets`），静态 `registry.json` / `index.json` 经 GitHub Pages / jsDelivr CDN 分发；大体积地理包挂在 **GitHub Releases**，下载时由 Rust 端执行纯本地 SHA-256 哈希校验。
2. **社区贡献审核（PR + CI 自动化）**：社区作者向官方索引仓库提 PR 提交资产元数据与下载链接；GitHub Actions 自动校验 `asset.json` Schema、计算并核对 SHA-256、检查开源协议与署名字段；合并后自动重新发布静态索引，**全程零服务器运维**。
3. **去中心化第三方/私有源**：任何团队或个人只需在自己的公开 GitHub 仓库（或公司内网静态文件目录）放置一份符合 `RegistryIndexSchema` 的 `index.json`，用户在客户端「资产库 → 管理源」填入 URL 即可订阅并按需安装，完全不经过中心节点。

### 本地目录结构（轻量、可控）
```text
~/.pie-aicut/
├── bridge.json                     # 活跃端口与 /api/contract 运行发现文件
├── registries.json                 # 已订阅的官方源与社区源 URL 列表
└── assets/
    ├── official/<asset-id>/        # 官方源下载缓存（带 SHA-256 校验）
    ├── local/<asset-id>/           # 本地自建 / AI 现场生成的跨项目可复用资产
    └── community/<ns>/<asset-id>/  # 社区源按需安装的资产
```

---

## 4. 常见视频编辑变化：核心变换 + 资产化转场/特效

将常见视频编辑能力拆为两层正交结构：

1. **内置基础变换（Core Transform，无需插件）**：
   - 每个场次原生支持 `transform: { x, y, scale, rotationDeg, opacity }`。
2. **可插拔转场与特效（Asset-Driven）**：
   - **场次转场**（`scene.transitionOut`）：内置 10 种确定性转场（`transition-crossfade`、`transition-fade-black`、`transition-fade-white`、`transition-slide-left`、`transition-wipe-left`、`transition-zoom-fade`、`transition-glitch-cut`，以及官方预设 Wave 1 新增的 `transition-whip-pan`、`transition-slide-up`、`transition-ink-wash`）。转场幕色跟随工程主题。
   - **全局/场次特效栈**（`project.effects` / `scene.effects`）：内置 8 种确定性特效与背景（`effect-vignette`、`effect-tech-grid`、`effect-film-grain`、`effect-warm-vintage`、`effect-rgb-glitch`、`effect-paper-texture`、`effect-aurora-gradient`、`effect-letterbox`）。
   - **视觉主题**（`project.theme` + `themeOverrides`）：Theme Token 统一驱动动效卡片、字幕、画布底色与转场，详见 [12-official-presets.md](12-official-presets.md)。
- 实时 WebGPU 预览与离线 FFmpeg 导出共用同一套 [effects-pipeline.ts](../packages/engine/src/effects-pipeline.ts)，保证预览与成片像素级确定性一致。

---

## 5. AI Agent 端口集成

所有资产能力通过本地端口与 `GET /api/contract` 向 AI 开放：
- `assets_list` / `GET /api/assets?kind=&source=&q=`：检索官方、本地、社区资产及其 `asset://` URI 与 `paramsSchema`。
- `assets_install` / `POST /api/assets/install`：从官方/社区源下载、做 SHA-256 校验并安装到本地资产目录。
- `assets_create_local` / `POST /api/assets/local`：在 `~/.pie-aicut/assets/local/<id>/` 现场创建可复用本地资产（含路径穿越防护与 Schema 校验）。
