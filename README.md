# Pie AICut

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

> An open-source, Agent-native WebGPU desktop client for AI-driven video editing and minimalist human review (Tauri v2 + Three.js WebGPU + TSL · **GPL-3.0-or-later**).

**Current Status**: Full end-to-end architecture delivered — minimalist Director Review Studio, **17 capability-adaptive multimodal AI tools (MCP + REST)**, **39 built-in official presets** (Theme Token system, 12 motion components, 6 themes, 6 project templates, 10 transitions, 8 effects, East Asia 4K geopack), pointer-only workspace, and native Windows / macOS (Apple Silicon) builds. All TypeScript & Rust tests and headless WebGPU visual verification suites pass.

---

## Core Capabilities

- **Minimalist Director Review Studio & Gemini-Dark Project Hub**
  - Launches into the **Project Hub + Assets Hub** with **zero map-tile overhead** for non-map projects; persistent header bar shows live local bridge status and one-click AI agent connect prompt.
  - **Zero Media Bloat**: project JSON and per-project audio/video media stay inside your (or your AI agent's) own working directory. Pie AICut reads directly by path via `project_open_file` and stores only lightweight path bookmarks — never copies or hoards media.
  - Review mode focuses on an ~85% WebGPU canvas, scrub/rate/frame-step timeline, `B`-key red region box annotation, and a 3-state director review feed (🟡 Open / 🟢 Resolved / ⚪ Approved).

- **Capability-Adaptive Multimodal Local AI Port (17 MCP Tools + Equivalent REST `/api/*`)**
  - Starts automatically on `127.0.0.1:17420`, writes discovery metadata to `~/.pie-aicut/bridge.json`, and serves an always-in-sync Markdown API contract at `GET /api/contract` (or `/llms.txt`).
  - **L0 Text / Non-Visual / External Vision**: `layout_dump` (pixel & normalized bounding boxes, overlap IoU, out-of-bounds warnings, canvas coverage) + `output="path"` for `render_frame_at` / `render_strip` into an auto-pruned temp folder (`<tmpdir>/pie-aicut-inspect/`).
  - **L1 / L2 Image Modality**: `render_frame_at` (live WebGPU frame with optional review red-box overlay) and `render_strip` (2–12 frame timecoded storyboard contact sheet).
  - **L3 Native 4D Video Modality**: `render_preview_clip` exports lightweight **H.264 + AAC MP4** review clips so native video models (e.g. Gemini) can inspect camera pacing, transitions, and A/V sync directly.
  - **Audio Modality (Native Listening + DSP QC)**: `render_audio_clip` outputs 16-bit PCM WAV slices for audio-native models; `audio_qc_check` runs Rust local DSP for RMS/Peak dBFS, clipping, 1.2–2.2 kHz whistle detection, long silences, and subtitle drift.
  - **Atomic Patching & Undo Stack**: `project_apply_patch` validates against Zod schemas, pushes cleanly onto the human `Ctrl+Z` undo stack, and hot-refreshes the canvas; `review_mark_resolved` turns timeline flags green for human sign-off.

- **Official Presets, Theme Tokens & Zero-Server Asset Ecosystem**
  - 7 unified asset kinds (`template / geopack / motion / transition / effect / media / theme`) referenced via `asset://<source>/<id>[@version]`, spanning **39 built-in official assets**, local user assets (`~/.pie-aicut/assets/local/`), and zero-server Git-hosted community registries (`~/.pie-aicut/registries.json`) with Rust SHA-256 verification.
  - **Theme Token × Motion Graphics**: 6 official themes (`theme-gemini-obsidian`, `theme-parchment-antique`, `theme-editorial-paper`, `theme-documentary-noir`, `theme-blackboard-math`, `theme-swiss-mono`) uniformly drive 12 motion components (`title-hero`, `formula-callout`, `flow-steps`, `metric-bars`, `code-card`, `chapter-card`, `lower-third`, `quote-highlight`, `kpi-counter`, `compare-split`, `timeline-axis`, `line-chart`) with dedicated 16:9 and 9:16 layouts.
  - **Deterministic Transforms, Transitions & Effects**: `scene.transform`, 10 transitions (including `whip-pan`, `slide-up`, `ink-wash`), and 8 effects (including `paper-texture`, `aurora-gradient`, `letterbox`), pixel-identical between live preview and offline FFmpeg export.

- **Multi-Layer General Engine & Optional 4K WebGPU Geo Engine**
  - Schema v2 multi-track DAG evaluator (`afterClip` / `captionKeyword` anchors), `MotionGraphicsLayer`, and `VideoLayer` compositing.
  - Opt-in 4K `z=7` Terrarium DEM elevation, Three.js WebGPU + TSL v2 32-step soft shadows + Horizon AO, 2D↔2.5D relief, territory ripple animations, and hardware-accelerated FFmpeg export (`h264_nvenc` / `h264_videotoolbox` / `h264_amf` / `h264_qsv` / `libx264`) with `-14 LUFS` auto-ducking audio mixdown and cross-platform FFmpeg auto-discovery.

---

## Workspace Structure

| Package / Directory | Responsibility |
|---|---|
| `packages/schema` | `@mappie/schema`: Zod v1/v2 project schemas, timeline & DAG evaluator, Theme Tokens, unified asset catalog (39 built-in), and official project templates |
| `packages/geo` | `@mappie/geo`: spherical LAEA projection, Terrarium elevation codec, Catmull-Rom spline interpolation, logarithmic camera zoom, and AABB collision detection |
| `packages/engine` | `@mappie/engine`: WebGPU + TSL terrain shader, motion graphics & video layers, deterministic transitions & post-effects pipeline, L0 layout analyzer, and L3 clip sampler |
| `packages/importers` | `@mappie/importers`: one-click converter from legacy `mappie-toolkit` projects to `project.mappie.json` + GeoJSON |
| `apps/desktop` | `@mappie/desktop`: React 19 + Tailwind v4 UI (bilingual EN/ZH, Project Hub, Assets Hub, Director Review Studio) + Tauri v2 Rust backend (AI Bridge, asset SHA-256 verifier, multimodal temp renderer, audio DSP QC, FFmpeg export pipeline) |
| `examples/xinhai-imported` | 39-scene *Xinhai Revolution* historical map benchmark project |

---

## Quick Start

Requires **Node.js ≥ 20**, **pnpm ≥ 9**, **Rust Toolchain** (for Tauri desktop), and local **`ffmpeg` / `ffprobe`** (`winget install Gyan.FFmpeg` on Windows or `brew install ffmpeg` on macOS).

```bash
# 1. Install dependencies
pnpm install

# 2. Typecheck & unit tests (TypeScript + Rust)
pnpm typecheck
pnpm test
pnpm desktop:test

# 3. Run web dev preview (http://localhost:5176)
pnpm --filter @mappie/desktop dev

# 4. Run full Tauri v2 native desktop app
pnpm tauri:dev

# 5. Build & run headless WebGPU verification suites
pnpm --filter @mappie/desktop build
pnpm verify:presets
pnpm verify:m5
pnpm verify:m6
pnpm verify:m7
```

---

## Architecture & Design Docs ([`docs/`](docs/README.md))

| Document | Summary |
|---|---|
| [01 · Product Vision & Ecosystem](docs/01-product-vision.md) | Problem framing, target users, and ecosystem boundaries |
| [02 · System Architecture](docs/02-architecture.md) | pnpm monorepo layout, Tauri v2 Rust ↔ Frontend IPC, performance budgets |
| [03 · WebGPU + TSL Rendering Engine](docs/03-webgpu-rendering-engine.md) | 6-pass deterministic pipeline, TSL 3D hillshade & Horizon AO, 2D↔2.5D relief |
| [04 · Open Project Schema (`project.mappie.json`)](docs/04-project-schema.md) | Shared declarative JSON schema & semantic time anchors for humans and AI |
| [05 · Video Export & Audio QC](docs/05-video-export-and-audio.md) | GPU Readback → Rust pipe → FFmpeg hardware encoding, auto-ducking & whistle detection |
| [06 · Workbench UI / UX](docs/06-workbench-ui-ux.md) | Minimalist review & fine-edit workbench, multi-track timeline & 9:16 safe zones |
| [07 · Roadmap & Milestones](docs/07-roadmap-and-milestones.md) | Milestone DoDs and technical risk mitigations |
| [08 · Licensing (GPLv3+) & Compliance](docs/08-licensing-and-compliance.md) | GPLv3+ boundaries, creator output freedom, attribution & map compliance |
| [09 · Agent-Native NLE Architecture](docs/09-agent-native-nle-architecture.md) | Director Review Studio, MCP loop & Schema v2 multi-layer core |
| [10 · Unified Assets, Transitions & Zero-Server Registry](docs/10-asset-management-system.md) | 7 asset kinds, URI spec, project-vs-asset boundary & static Git community index |
| [11 · Multimodal Agent Inspection Protocol](docs/11-multimodal-agent-inspection.md) | L0–L3 visual + audio inspection, temp auto-cleanup & path-only bookmarks |
| [12 · Official Presets Wave 1](docs/12-official-presets.md) | Theme Token contract, 7 editorial motion components, 6 themes & 4 templates |
| [Live API Contract (`AGENT_API_CONTRACT.md`)](docs/AGENT_API_CONTRACT.md) | Complete 17-tool MCP / REST contract served live at `GET /api/contract` |

---

## License

Source code is licensed under [GNU GPL v3.0 or later (GPLv3+)](LICENSE) (same model as Blender). Videos created with Pie AICut and external AI agents communicating over the local HTTP/MCP port are completely free from copyleft restrictions.
