# Pie AICut

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

> **We don't build AI. We build the best external video-editing tool for your AI.**
>
> An open-source, Agent-native WebGPU video rendering & director-review desktop client (Tauri v2 + Three.js WebGPU + TSL · **GPL-3.0-or-later**).

---

## Why Pie AICut?

Modern AI Agents (Claude Code, Codex, Cursor, Gemini CLI, OpenClaw, Antigravity, or your own scripts) are already great at writing scripts, planning storyboards, and editing structured files — but they are **blind and deaf** when editing video with raw FFmpeg or code-only renderers.

**Pie AICut gives your AI hands, eyes, and ears — while staying completely out of the AI business:**

- **No built-in LLM. No API keys. No token markup.** Bring whatever AI Agent or model you already use.
- **No media hoarding.** Your `.mappie.json` project and raw video/audio files stay in your (or your Agent's) own working directory. Pie AICut opens them directly by path and never copies media into a bloated private library.
- **No copy-pasting prompts or JSON.** Your AI connects over a local port (`127.0.0.1:17420`), reads your visual review annotations, inspects frames/clips/audio using its own modality, applies atomic undoable patches, and marks notes ready for your sign-off.

```mermaid
flowchart LR
  Agent["Your AI Agent<br/>(Claude Code / Codex / Cursor / Gemini / Any MCP Client)"]
  Bridge["Pie AICut Local Port<br/>127.0.0.1:17420 · MCP + REST<br/>GET /api/contract"]
  Engine["WebGPU + Rust Engine<br/>Deterministic Preview · DSP Audio QC<br/>Hardware FFmpeg Export"]
  Human["You (Director)<br/>85% Canvas · B-Key Red Box Notes<br/>Ctrl+Z · 1-Click Export"]

  Agent <-->|"23 MCP / REST Tools<br/>Inspect & Atomic Patch"| Bridge
  Bridge <--> Engine
  Engine <--> Human
```

| Role | Responsibility |
|---|---|
| **Your AI Agent** (The Brain) | Writes scripts, probes local footage (`media_probe`), transcribes speech, composes timelines, inspects rendered frames/clips/audio, and fixes issues via atomic patches. |
| **Pie AICut** (The Tool) | Runs a deterministic WebGPU + Canvas2D renderer, exposes **23 MCP + REST tools**, performs local Rust audio DSP QC, manages reusable assets, and exports hardware-accelerated MP4s. |
| **You** (The Director) | Watch real-time playback, press `B` to draw red boxes and leave notes directly on the frame, review AI fixes (`Ctrl+Z` anytime), and export when satisfied. |

---

## 3-Step Workflow

1. **Launch Pie AICut** — It automatically starts its local bridge on `http://127.0.0.1:17420` (and writes discovery info to `~/.pie-aicut/bridge.json`).
2. **Connect Your AI** — Click **"Connect AI"** in the top bar to copy a one-line connection prompt and paste it into any AI Agent. The Agent fetches `GET /api/contract` (or `/llms.txt`) to learn the exact live API contract automatically.
3. **Direct & Export** — Let your AI assemble and self-check the edit. Review on the 85% minimalist canvas, drop red-box notes (`B`) wherever something feels off, let the AI patch and mark notes green, and export with hardware encoding (`NVENC` / `VideoToolbox` / `AMF` / `QSV` / `x264`).

---

## Core Capabilities

### 1. Capability-Adaptive Multimodal Port (23 MCP Tools + REST `/api/*`)
Every AI model has different senses. Pie AICut adapts to whichever modality your Agent supports:

| Agent Modality | Recommended Tools | What It Gives Your AI |
|---|---|---|
| **L3 Native Video + Audio** (e.g. Gemini) | `render_preview_clip` | Lightweight **H.264 + AAC MP4** review clips to judge pacing, motion, transitions, and A/V sync directly. |
| **Native Audio** | `render_audio_clip` | Mixed 16-bit PCM **WAV** slices to listen to narration cadence, pauses, and BGM balance. |
| **L1 / L2 Image Vision** | `render_frame_at`, `render_strip` | Pixel-exact live WebGPU frames (with review red-box overlays) or 2–12 frame timecoded storyboard strips. |
| **L0 Text / Non-Visual / External Vision** | `layout_dump`, `audio_qc_check`, `output="path"` | Full bounding-box & overlap IoU JSON, Rust DSP audio QC (RMS/Peak dBFS, clipping, 1.2–2.2 kHz whistle detection, long silences, subtitle drift), and auto-pruned temp file paths. |

- **Atomic Editing & Human Safety**: `project_apply_patch` validates every change with Zod, pushes cleanly onto the human `Ctrl+Z` undo stack, and hot-refreshes the canvas immediately.
- **Footage & Speech Ready**: Built-in `media_probe` for real MP4/audio inspection and local ASR discovery (`faster-whisper` / `whisper-cli`) for word-level caption timing.

### 2. Minimalist Director Review Studio
- **Zero-Overhead Project Hub**: Non-map projects open instantly with zero map-tile overhead; recent projects store lightweight path bookmarks only.
- **85% Live WebGPU Canvas**: Scrub, playback speed, frame-step, `B`-key region box annotation, and a 3-state review loop (🟡 Open → 🟢 AI Fixed → ⚪ Approved).
- **Deterministic Preview = Export**: Transitions, transforms, motion graphics, and post-effects render pixel-identically between live preview and offline FFmpeg export, with `-14 LUFS` auto-ducking audio mixdown.

### 3. Optional 4K/8K WebGPU Geo & Map Engine
- Opt-in spherical LAEA map engine supporting both **Cycles 8K baked basemaps** and **4K Terrarium DEM elevation** with Three.js WebGPU + TSL 32-step soft shadows, Horizon AO, 2D↔2.5D relief, animated routes, and territory ripples (benchmarked on the 39-scene *Xinhai Revolution* sample).

---

## Assets Hub & Official Asset Repository

To keep the desktop installer lightweight and cleanly separated from large media packs, Pie AICut uses a **zero-server, URI-addressed asset system** (`asset://<source>/<id>[@version]`) across **8 asset kinds** (`template / geopack / motion / transition / effect / media / theme / font`):

- **Built-in Core Assets (56 items, zero download required)**:
  - **6 Official Themes × 20+ Motion Components** driven by unified Theme Tokens (editorial cards, charts, KPI counters, code cards, and screen-recording tutorial callouts for both 16:9 & 9:16).
  - **10 Transitions & 10 Effects** (focus magnifier, camera zoom, paper texture, aurora gradient, film grain, letterbox, etc.).
  - **1,641 SVG Vector Icons** (Lucide + CC0) and **42 Deterministic DSP SFX** presets (synthesized locally in code — zero audio files needed).
- **Official On-Demand Asset Repository — [`dsyze/pie-aicut-assets`](https://github.com/dsyze/pie-aicut-assets)**:
  - Hosts large, open-licensed binary packs via GitHub Releases + a static `registry/index.json` index, downloaded on demand in the Assets Hub and verified with Rust **SHA-256** checksums before caching to `~/.pie-aicut/assets/official/`:
    - **Geopack**: Cycles 8K baked China & East Asia terrain relief basemap (`8192×5174 WebP`, LAEA projection).
    - **Fonts (6 packs, SIL OFL 1.1)**: Noto Serif SC, Noto Sans SC, LXGW WenKai, Smiley Sans, Inter, and JetBrains Mono (`WOFF2`, auto-registered via `FontFace` for both preview and export).
    - **BGM (6 tracks, CC-BY 4.0)**: Curated documentary, epic, and tech narration background music (`48 kHz MP3`, ready for auditioning and `-14 LUFS` auto-ducking mixdown).
- **Local & Zero-Server Community Registries**:
  - Create custom local assets in `~/.pie-aicut/assets/local/`, or publish your own static `registry.json` on any GitHub repository and subscribe to it in **Assets Hub → Registries** (`~/.pie-aicut/registries.json`) — no backend server required.
  - AI Agents can discover and install assets directly via `asset_list` / `asset_install` and reference them by URI in `project.mappie.json`.

---

## Development & Building from Source

Requires **Node.js ≥ 20**, **pnpm ≥ 9**, **Rust Toolchain** (for Tauri desktop), and local **`ffmpeg` / `ffprobe`** (`winget install Gyan.FFmpeg` on Windows or `brew install ffmpeg` on macOS).

```bash
# 1. Install dependencies
pnpm install

# 2. Typecheck & unit tests (TypeScript + Rust)
pnpm typecheck
pnpm test
pnpm desktop:test

# 3. Run web dev preview (http://127.0.0.1:5176)
pnpm dev

# 4. Run full Tauri v2 native desktop app (Windows / macOS)
pnpm tauri:dev

# 5. Build frontend & run headless visual verification
pnpm --filter @mappie/desktop build
pnpm verify:presets
pnpm verify:course
```

### Workspace Structure

| Package / Directory | Responsibility |
|---|---|
| `packages/schema` | `@mappie/schema`: Zod v1/v2 project schemas, timeline & DAG evaluator, Theme Tokens, 8-kind asset catalog, 1,641 SVG icons, and official templates |
| `packages/geo` | `@mappie/geo`: spherical LAEA projection, Terrarium elevation codec, Catmull-Rom spline interpolation, logarithmic camera zoom, and label collision avoidance |
| `packages/engine` | `@mappie/engine`: WebGPU + TSL terrain & Cycles basemap shaders, motion graphics & video layers, deterministic transitions/effects, DSP SFX synth, L0 layout dump, and L3 clip sampler |
| `packages/importers` | `@mappie/importers`: project importer for historical map datasets (`project.mappie.json` + GeoJSON) |
| `apps/desktop` | `@mappie/desktop`: React 19 + Tailwind v4 bilingual UI (EN/ZH) + Tauri v2 Rust backend (23-tool MCP/REST bridge, SHA-256 asset manager, multimodal temp renderer, Rust audio DSP QC, local ASR, FFmpeg export) |
| `examples/xinhai-imported` | 39-scene *Xinhai Revolution* historical map benchmark project (Cycles 8K basemap) |

---

## Architecture & Design Docs ([`docs/`](docs/README.md))

| Document | Summary |
|---|---|
| [Live API Contract (`AGENT_API_CONTRACT.md`)](docs/AGENT_API_CONTRACT.md) | Complete 23-tool MCP / REST contract served live at `GET /api/contract` |
| [01 · Product Vision & Ecosystem](docs/01-product-vision.md) | Problem framing, target users, and ecosystem boundaries |
| [02 · System Architecture](docs/02-architecture.md) | pnpm monorepo layout, Tauri v2 Rust ↔ Frontend IPC, performance budgets |
| [03 · WebGPU + TSL Rendering Engine](docs/03-webgpu-rendering-engine.md) | 6-pass deterministic pipeline, TSL 3D hillshade & Horizon AO, 2D↔2.5D relief |
| [04 · Open Project Schema (`project.mappie.json`)](docs/04-project-schema.md) | Declarative JSON schema & semantic time anchors shared by humans and AI |
| [05 · Video Export & Audio QC](docs/05-video-export-and-audio.md) | GPU Readback → Rust pipe → FFmpeg hardware encoding, auto-ducking & DSP QC |
| [06 · Workbench UI / UX](docs/06-workbench-ui-ux.md) | Minimalist director review workbench, multi-track timeline & 9:16 safe zones |
| [08 · Licensing (GPLv3+) & Compliance](docs/08-licensing-and-compliance.md) | GPLv3+ boundaries, creator output freedom, attribution & map compliance |
| [09 · Agent-Native NLE Architecture](docs/09-agent-native-nle-architecture.md) | Director Review Studio, MCP loop & Schema v2 multi-layer core |
| [10 · Unified Assets & Zero-Server Registry](docs/10-asset-management-system.md) | Unified asset URIs, project-vs-asset boundary & static Git community index |
| [11 · Multimodal Agent Inspection Protocol](docs/11-multimodal-agent-inspection.md) | L0–L3 visual + audio inspection, temp auto-cleanup & path-only bookmarks |
| [12 · Official Presets](docs/12-official-presets.md) | Theme Token contract, editorial & course motion components, themes & templates |

---

## License

Source code is licensed under [GNU GPL v3.0 or later (GPLv3+)](LICENSE) (the same model as Blender). Videos created with Pie AICut and external AI agents communicating over the local HTTP/MCP port are completely free from copyleft restrictions.
