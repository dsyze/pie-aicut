# 16 · `scene3d` 确定性 3D 场景层与 Blender 伴生插件路线图

> 本文记录 Pie AICut 对 3D 制作的三步演进：**Step 1（MVP）与 Step 2（体验升级）已落地**，**Step 3（Blender 伴生插件）作为后续规划**。

---

## 1. 已落地：Step 1 + Step 2（`scene3dClips`）

### 1.1 定位与设计原则
- **代码即画笔**：相比死板的 3D JSON 积木表单，直接让 AI Agent（如 Claude）编写标准 **Three.js ESM 脚本**能发挥其最好的空间构图、光比、材质细节与运镜美学。
- **确定性时间求值**：与主渲染引擎一致，`update(ctx)` 必须是关于 `timeSec` / `progress` 的纯函数（严禁 `Date.now()`、`performance.now()` 或帧间累加状态），预览与 FFmpeg 逐帧导出绝对一致。
- **短闭环热重载**：外部 `.mjs` 脚本或 `.glb` 模型在磁盘修改后，Studio 自动检测 mtime/size 指纹刷新，AI Agent 可立即调用 `render_frame_at` / `render_strip` / `render_preview_clip` 审看效果并迭代。

### 1.2 工程 Schema (`scene.scene3dClips[]`)
```jsonc
{
  "id": "hero_3d",
  "title": "产品主视觉",
  "script": "builtin://hero-showcase", // 或 "./scenes/hero.mjs"（相对工程目录/绝对路径）
  // "code": "...",                   // 可选内联 ESM 脚本（优先级高于 script）
  "modelFile": "./models/device.glb", // 可选本地 .glb / .gltf 模型，注入为 ctx.defaultModel
  "assets": { "logo": "./tex/logo.png" },
  "studio": "studio-softbox",         // "studio-softbox" | "golden-rim" | "cyber-dark" | "minimal-daylight" | "none"
  "background": "#0d1118",            // 或 "transparent"（透明叠在视频/地图上）
  "post": {
    "bloom": true,
    "bloomStrength": 0.28,
    "bloomRadius": 0.45,
    "bloomThreshold": 0.85,
    "vignette": 0.28,
    "exposure": 1.08,
    "toneMapping": "aces"
  },
  "fov": 40,
  "renderScale": 1,
  "params": { "accentColor": "#4de2c4", "speed": 0.7 },
  "layout": "fullscreen",
  "zIndex": 5,                        // 默认位于 videoClips(0) 与 imageClips(10) 之间
  "from": { "sec": 0 },
  "to": { "sec": 6 }
}
```

### 1.3 脚本模块契约（ESM）
- 内置支持 `import * as THREE from "three"` 与具名导入 `import { Mesh, ... } from "three"`（由宿主自动重写并共享内置 Three.js，无需用户安装 `node_modules` 或联网）。
- 导出 `meta.params`（或 `paramsSchema`）即可自动在右侧属性面板生成滑块、取色器、开关、下拉菜单。
- `ctx` 注入的核心能力：
  - `THREE`、`scene`、`camera`、`cameraRig`（`orbit` / `dolly` / `crane` / `lookAt` / `ease`）
  - `studio`（`setBackground` / `setFog` / `setKeyColor` / `setKeyIntensity` / `setRimColor` / `setRimIntensity` / `setFloorVisible`）
  - `loadModel(pathOrKey, { normalizeSize, groundY, centerXZ, castShadow, receiveShadow })`（支持 `.glb/.gltf` 与确定性 `setAnimationTime(timeSec)`）
  - `loadTexture(pathOrKey)`
  - `params`、`assets`、`defaultModel`、`timeSec`、`progress`、`durationSec`、`width`、`height`、`theme`

```js
import * as THREE from "three";

export const meta = {
  title: "My 3D Scene",
  params: {
    color: { type: "color", label: "主色", default: "#4de2c4" },
    speed: { type: "number", label: "转速", default: 1.0, min: 0, max: 3, step: 0.05 },
  },
};

export function init(ctx) {
  const mesh = new THREE.Mesh(
    new THREE.TorusKnotGeometry(1, 0.28, 128, 24),
    new THREE.MeshPhysicalMaterial({ color: ctx.params.color, metalness: 0.85, roughness: 0.18, clearcoat: 1 }),
  );
  mesh.position.y = 1.6;
  mesh.castShadow = true;
  ctx.scene.add(mesh);
  return { mesh };
}

export function update(ctx) {
  ctx.state.mesh.material.color.set(ctx.params.color);
  ctx.state.mesh.rotation.y = ctx.timeSec * ctx.params.speed;
  ctx.cameraRig.orbit({ target: [0, 1.5, 0], radius: 5.5, azimuthDeg: -20 + ctx.progress * 40, elevationDeg: 18 });
}
```

### 1.4 内置摄影棚光影预设与模板脚本
- **光影预设（离线程序化 PMREM 软箱 IBL，无外部 HDR 依赖）**：
  - `studio-softbox`（影棚柔光箱）
  - `golden-rim`（黄昏轮廓光）
  - `cyber-dark`（暗调科技）
  - `minimal-daylight`（极简日光）
  - `none`（自定义空白）
- **内置 3D 起始脚本**：
  - `builtin://hero-showcase`（主视觉金属雕塑）
  - `builtin://product-turntable`（产品展台，自动适配 `.glb` 模型）
  - `builtin://data-sculpture`（立体数据柱体雕塑）
- **透明通道策略**：当 `background: "transparent"` 时绕过 `EffectComposer`（避免 `UnrealBloomPass` 覆写 Alpha），使用原生 `WebGLRenderer` 透明清屏直绘，可无损叠加在视频与历史地图之上。

### 1.5 `project_apply_patch` 原子操作
- `upsert_scene3d_clip`：`{ op: "upsert_scene3d_clip", sceneId: "S01", clip: Scene3DClip }`
- `delete_scene3d_clip`：`{ op: "delete_scene3d_clip", sceneId: "S01", clipId: "hero_3d" }`

---

## 2. 规划中：Step 3 — Blender 伴生插件 (`pie-blender-bridge`)

当镜头需要 **Cycles 离线光线追踪、复杂流体/布料解算、体积云、角色骨骼绑定** 等超出浏览器 WebGL 实时能力的效果时，规划通过 Pie AICut 现有伴生插件协议（见 [14-community-plugin-sdk.md](14-community-plugin-sdk.md)）外挂独立的 **`pie-blender-bridge`** 插件，保持主客户端轻量且零 Blender 强依赖。

### 2.1 插件清单草案 (`plugin.json`)
- `id`: `"pie-blender-bridge"`
- `kind`: `"integration"`
- `protocol`: `"http-json+sse"`
- `capabilities`: `["agent-mcp-tools", "async-jobs"]`
- 自动检测本机 `blender` 可执行文件路径与 GPU（CUDA / OptiX / Metal / HIP）后端。

### 2.2 规划暴露的动态 MCP 工具
| 工具名 | 职责 |
|---|---|
| `plugin__pie_blender_bridge__probe` | 检测本机 Blender 版本、可用渲染设备（Cycles GPU / EEVEE Next） |
| `plugin__pie_blender_bridge__render_still` | 根据 `.blend` 或 AI 生成的 `bpy` 脚本渲染单帧 PNG 供 AI 快速审图 |
| `plugin__pie_blender_bridge__render_sequence` | 提交异步序列帧/透明 ProRes 4444/WebM VP9/MP4 渲染任务，完成后回写工程目录并可一键插回时间轴 `videoClips` |
| `plugin__pie_blender_bridge__import_scene3d_camera` | 将 `scene3d` 确定性机位/时长参数导出为 Blender Python 相机关键帧，实现“Three.js 快速草稿 → Blender 终极光追出片” |

### 2.3 协作工作流（未来）
1. 在 Pie AICut 中先用 `scene3d`（Three.js）秒级和 AI 沟通构图、运镜节奏与字幕卡点；
2. 定稿后选择某个 `scene3d` 片段，调用 Blender 伴生插件升级为 Cycles 离线光追成片；
3. 插件异步渲染完毕后自动回填为同时间窗的 `videoClips` 替换层，无缝复用现有音频混音与导出队列。
