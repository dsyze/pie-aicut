# 10 · Pie AICut 统一资产管理系统与转场/特效架构

> **核心目标**：将地图数据包、工程模板、动效组件、转场、特效/LUT、音视频素材与视觉主题统一纳入**「官方源 + 本地自写 + 社区去中心化接入」**的开放资产体系，并通过本地 HTTP/MCP 端口对 AI Agent 全面开放，彻底解耦中国地图硬编码。

---

## 1. 7 类统一资产模型（`AssetKind`）

所有资产均以标准目录（或 `.piepack` 压缩包）+ 根目录 **`asset.json`** 清单描述，并在工程 JSON 中统一以 **`asset://<source>/<id>[@version]`** URI 引用：

| `kind` | 含义 | 典型内容 | 信任级别 |
|---|---|---|---|
| `template` | 工程模板 | `project.mappie.json` 蓝图与默认场次 | `data` |
| `geopack` | 地理数据包 | GeoJSON、水系掩码、投影与范围预设、高程源配置 | `data` |
| `motion` | 动效组件 | 参数 Schema + 声明式/沙箱渲染组件（流程图、公式、代码卡等） | `builtin` / `community-code` |
| `transition` | 场景转场 | 双帧混合效果（叠化、闪黑、推拉、缩放模糊、擦除、故障闪切）与 WGSL Shader | `builtin` / `data` |
| `effect` | 画面特效与调色 | 单帧后处理滤镜（暗角、胶片颗粒、复古、色差、模糊、科技网格）与 `.cube` 3D LUT | `builtin` / `data` |
| `media` | 音视频与字体素材 | 图片、视频片段、BGM、音效、开源字体（强约束 `license` 与 `attribution`） | `data` |
| `theme` | 视觉主题包 | 色板、字体栈、光照与默认特效组合 | `data` |

### 标准 `asset.json` 清单规范
```json
{
  "schemaVersion": 1,
  "id": "effect-film-grain",
  "kind": "effect",
  "name": "电影胶片颗粒",
  "version": "1.0.0",
  "description": "确定性时间种子胶片颗粒，预览与导出像素一致",
  "author": "Pie AICut Official",
  "license": "GPL-3.0-or-later",
  "attribution": "Pie AICut Built-in Effects",
  "trustLevel": "builtin",
  "tags": ["film", "grain", "cinematic"],
  "paramsSchema": {
    "intensity": { "type": "number", "label": "颗粒强度", "default": 0.18, "min": 0, "max": 1 }
  }
}
```

---

## 2. 三级来源与本地目录结构

不绑定中心化私有服务器，天然兼容 GitHub 静态仓库与完全离线使用：

```text
~/.pie-aicut/
├── bridge.json                     # 活跃端口与 /api/contract 运行发现文件
├── registries.json                 # 已订阅的官方源与社区源 URL 列表
└── assets/
    ├── official/<asset-id>/        # 官方源下载缓存（带 SHA-256 校验）
    ├── local/<asset-id>/           # 本地自建 / AI 现场生成的跨项目可复用资产
    └── community/<ns>/<asset-id>/  # 社区源或 .piepack 导入资产
```

- **官方源（`official`）**：随软件内置核心基础资产目录，并可订阅官方 GitHub 静态 `registry.json` 按需下载扩展包（如 `geopack-east-asia`）。
- **本地自写（`local`）**：用户或 AI 将含 `asset.json` 的目录放入 `~/.pie-aicut/assets/local/`（或单项目 `<project>/assets/`）即自动发现。
- **社区源（`community`）**：用户在 `registries.json` 添加任意托管 `registry.json` 的 URL（GitHub Pages / Raw / Gitee / 自建站）即可拉取列表并按需安装（强制校验 SHA-256 与许可协议）。

---

## 3. 常见视频编辑变化：核心变换 + 资产化转场/特效

将常见视频编辑能力拆为两层正交结构：

1. **内置基础变换（Core Transform，无需插件）**：
   - 每个场次/图层原生支持 `transform: { x, y, scale, rotationDeg, opacity }` 与关键帧缓动曲线。
2. **可插拔转场与特效（Asset-Driven）**：
   - **场次转场**（`scene.transitionOut`）：
     ```json
     "transitionOut": {
       "asset": "asset://official/transition-crossfade",
       "durationSec": 0.6,
       "params": {}
     }
     ```
   - **场次或全局后处理特效栈**（`scene.effects` / `project.effects`）：
     ```json
     "effects": [
       { "asset": "asset://official/effect-tech-grid", "enabled": true, "params": { "opacity": 0.16 } },
       { "asset": "asset://official/effect-vignette", "enabled": true, "params": { "strength": 0.35 } }
     ]
     ```
- 预览与导出共用同一条确定性渲染管线，保证所见即所得。

---

## 4. AI Agent 端口集成

所有资产操作纳入本地端口与 `GET /api/contract` 契约：
- `assets_list` / `GET /api/assets?kind=&source=&q=`：列出已安装及官方/社区源可用资产与 `paramsSchema`。
- `assets_install` / `POST /api/assets/install`：从官方/社区源按 URI 或 URL 下载校验并安装资产。
- `assets_create_local` / `POST /api/assets/local`：在 `~/.pie-aicut/assets/local/<id>/` 现场创建可复用本地资产（含路径穿越防护与 Schema 校验）。
