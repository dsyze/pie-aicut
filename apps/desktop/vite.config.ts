import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { spawn } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

function serveExamplesPlugin(): Plugin {
  const examplesDir = resolve(import.meta.dirname, "../../examples");
  const mimeOf = (p: string): string => {
    const low = p.toLowerCase();
    if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
    if (low.endsWith(".png")) return "image/png";
    if (low.endsWith(".webp")) return "image/webp";
    if (low.endsWith(".mp3")) return "audio/mpeg";
    return "application/json; charset=utf-8";
  };
  const handler = (req: any, res: any, next: any) => {
    if (!req.url?.startsWith("/examples/")) return next();
    const rel = decodeURIComponent(req.url.replace("/examples/", "").split("?")[0]);
    const target = resolve(examplesDir, rel);
    if (!target.startsWith(examplesDir) || !existsSync(target)) return next();
    res.setHeader("Content-Type", mimeOf(target));
    res.end(readFileSync(target));
  };
  return {
    name: "serve-mappie-examples",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

function terrariumTileCachePlugin(): Plugin {
  const cacheRoot = resolve(import.meta.dirname, "../../.cache/terrarium");
  const prefix = "/tile-cache/terrarium/";
  const handler = async (req: any, res: any, next: any) => {
    const rawUrl = req.url?.split("?")[0] ?? "";
    if (!rawUrl.startsWith(prefix)) return next();
    const match = rawUrl.slice(prefix.length).match(/^(\d+)\/(\d+)\/(\d+)\.png$/);
    if (!match) {
      res.statusCode = 400;
      res.end("Invalid tile path");
      return;
    }
    const [, zStr, xStr, yStr] = match;
    const z = Number(zStr);
    if (!Number.isInteger(z) || z < 0 || z > 12) {
      res.statusCode = 400;
      res.end("Invalid zoom");
      return;
    }
    const cacheDir = resolve(cacheRoot, zStr!, xStr!);
    const cacheFile = resolve(cacheDir, `${yStr}.png`);
    if (existsSync(cacheFile)) {
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.end(readFileSync(cacheFile));
      return;
    }

    const remoteUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zStr}/${xStr}/${yStr}.png`;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const resp = await fetch(remoteUrl, { signal: AbortSignal.timeout(8000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        mkdirSync(cacheDir, { recursive: true });
        writeFileSync(cacheFile, buf);
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        res.end(buf);
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    res.statusCode = 502;
    res.end(`Tile fetch failed: ${String(lastErr)}`);
  };

  return {
    name: "terrarium-disk-cache",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

const MCP_TOOLS_SCHEMA = [
  {
    name: "studio_health",
    description:
      "Inspect Pie AICut live state, active project, aspect ratio, open review note count, and label collision count.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "review_list_notes",
    description:
      "List director review notes written on the timeline, including timestamps, caption context, normalized canvas regionBox, and status.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["open", "resolved", "approved", "all"], default: "open" },
      },
    },
  },
  {
    name: "project_get_context",
    description:
      "Get compact JSON context (scene config, camera keyframes, visible places, active routes, factions) around a given timeSec or sceneId.",
    inputSchema: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
        sceneId: { type: "string" },
      },
    },
  },
  {
    name: "render_frame_at",
    description:
      "L1 single-frame visual inspection: render the real WebGPU frame at timeSec as PNG. Supports output='inline' or output='path' (auto-pruned temp file).",
    inputSchema: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
        noteId: { type: "string" },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
        width: { type: "integer", default: 1280 },
        output: { type: "string", enum: ["inline", "path"], default: "inline" },
      },
      required: ["timeSec"],
    },
  },
  {
    name: "render_strip",
    description:
      "L2 multi-frame temporal contact sheet PNG across [startSec, endSec] (up to 12 frames). Supports output='inline' or output='path'.",
    inputSchema: {
      type: "object",
      properties: {
        startSec: { type: "number" },
        endSec: { type: "number" },
        count: { type: "integer", default: 4 },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
        output: { type: "string", enum: ["inline", "path"], default: "inline" },
      },
      required: ["startSec", "endSec"],
    },
  },
  {
    name: "project_apply_patch",
    description:
      "Apply atomic edits to the live MapPie project (pushing cleanly to the human Undo stack and refreshing the WebGPU canvas immediately).",
    inputSchema: {
      type: "object",
      properties: {
        ops: { type: "array", items: { type: "object" } },
        summary: { type: "string" },
      },
      required: ["ops"],
    },
  },
  {
    name: "review_mark_resolved",
    description:
      "Mark a director review note as resolved (green flag waiting for human approval) and attach agentReply.",
    inputSchema: {
      type: "object",
      properties: {
        noteId: { type: "string" },
        reply: { type: "string" },
        status: { type: "string", enum: ["open", "resolved", "approved"], default: "resolved" },
      },
      required: ["noteId", "reply"],
    },
  },
  {
    name: "qc_check",
    description:
      "Run deterministic collision detection and historical narration polyphone pre-flight scan.",
    inputSchema: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
      },
    },
  },
  {
    name: "project_export_v2",
    description:
      "Upcast the live project to multi-track Schema v2 and resolve all DAG semantic timing anchors (afterClip / captionKeyword).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "assets_list",
    description:
      "List installed and available official, local, and community assets (transitions, effects, motion packs, geopacks, templates, media, themes) with their asset:// URIs and paramsSchema.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["template", "geopack", "motion", "transition", "effect", "media", "theme"] },
        source: { type: "string", enum: ["official", "local", "community"] },
        query: { type: "string" },
      },
    },
  },
  {
    name: "assets_install",
    description:
      "Install an official or community asset into the local Pie AICut asset store (~/.pie-aicut/assets/) with optional SHA-256 verification.",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", enum: ["official", "community"], default: "community" },
        namespace: { type: "string" },
        manifest: { type: "object" },
        downloadUrl: { type: "string" },
        sha256: { type: "string" },
      },
      required: ["manifest"],
    },
  },
  {
    name: "assets_create_local",
    description:
      "Create or update a reusable local authored asset in ~/.pie-aicut/assets/local/<id>/ so it can be referenced via asset://local/<id>.",
    inputSchema: {
      type: "object",
      properties: {
        manifest: { type: "object" },
        files: { type: "array", items: { type: "object" } },
      },
      required: ["manifest"],
    },
  },
  {
    name: "icons_search",
    description:
      "Search the built-in 1,641-icon SVG vector catalog (Lucide stroke ISC + CC0 solid badges) by English or Chinese keywords, category, and style. Always search here before using an icon ID in motion cards (`icon`) or standalone `iconStickers` instead of hand-writing SVG paths.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "English or Chinese keywords (e.g. 'cpu', '芯片', 'trending', '战争', 'arrow')" },
        category: {
          type: "string",
          enum: ["tech", "finance", "science", "history", "media", "people", "arrows", "shapes", "general"],
        },
        style: { type: "string", enum: ["all", "stroke", "fill"], default: "all" },
        limit: { type: "number", minimum: 1, maximum: 50, default: 15 },
      },
    },
  },
  {
    name: "sfx_search",
    description:
      "Search the built-in 42 deterministic DSP sound effects catalog (CC0-1.0) by English or Chinese keywords and category. Use the returned SFX ID on motion cards (`sfx`), icon stickers (`sfx`), transitions (`transitionOut.sfx`), or timeline `upsert_sfx_event` (supports caption keyword alignment!).",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "English or Chinese keywords (e.g. '转场', '弹出', '盖章', 'whoosh', 'pop', 'drum')" },
        category: {
          type: "string",
          enum: ["transition", "ui", "accent", "documentary", "data"],
        },
        limit: { type: "number", minimum: 1, maximum: 50, default: 15 },
      },
    },
  },
  {
    name: "media_probe",
    description:
      "Probe a local MP4/MOV/audio/image file via ffprobe to inspect durationSec, display width/height, fps, codecs, rotation, and whether an audio stream is present before cutting or inserting `videoClips`.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path or path relative to the active project directory" },
      },
      required: ["path"],
    },
  },
  {
    name: "project_open_file",
    description:
      "Open an external Agent-managed .mappie.json project file directly by disk path without copying project media into Pie AICut.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
    },
  },
  {
    name: "layout_dump",
    description:
      "L0 vision-free spatial layout inspection: returns exact pixel and normalized [0..1] bounding boxes of all motion cards, video layers, captions, and map labels, plus overlap IoU and warnings.",
    inputSchema: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
        width: { type: "integer", default: 1920 },
      },
      required: ["timeSec"],
    },
  },
  {
    name: "render_preview_clip",
    description:
      "L3 native 4D video+audio inspection: renders a short lightweight H.264+AAC MP4 clip across [startSec, endSec] into an auto-pruned temp directory.",
    inputSchema: {
      type: "object",
      properties: {
        startSec: { type: "number" },
        endSec: { type: "number" },
        fps: { type: "integer", default: 15 },
        width: { type: "integer", default: 960 },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
        withAudio: { type: "boolean", default: true },
      },
      required: ["startSec", "endSec"],
    },
  },
  {
    name: "render_audio_clip",
    description:
      "Native audio modality inspection: slices and mixes active project voice & BGM tracks over [startSec, endSec] into an auto-pruned temp WAV file.",
    inputSchema: {
      type: "object",
      properties: {
        startSec: { type: "number" },
        endSec: { type: "number" },
        sampleRate: { type: "integer", default: 24000 },
      },
      required: ["startSec", "endSec"],
    },
  },
  {
    name: "audio_qc_check",
    description:
      "Non-audio LLM structured audio inspection: analyzes voice/BGM tracks for RMS/peak dBFS, clipping, whistles, silence gaps, caption sync drift, missing disk audio files, and polyphones.",
    inputSchema: {
      type: "object",
      properties: {
        startSec: { type: "number" },
        endSec: { type: "number" },
      },
    },
  },
];

function readBodyBuffer(req: any): Promise<Buffer> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", rejectBody);
  });
}

function getInspectScratchDir(): string {
  const dir = join(tmpdir(), "pie-aicut-inspect");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function pruneInspectScratch(dir: string, maxFiles = 24): void {
  try {
    const entries = readdirSync(dir)
      .map((name) => {
        const full = join(dir, name);
        try {
          const st = statSync(full);
          return st.isFile() ? { full, mtime: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter((x): x is { full: string; mtime: number } => Boolean(x))
      .sort((a, b) => a.mtime - b.mtime);
    if (entries.length <= maxFiles) return;
    for (const old of entries.slice(0, entries.length - maxFiles)) {
      try {
        rmSync(old.full, { force: true });
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function buildSilentWavBuffer(durationSec: number, sampleRate: number): Buffer {
  const sr = Math.max(8000, Math.min(48000, Math.round(sampleRate)));
  const numSamples = Math.round(Math.max(0.1, Math.min(30, durationSec)) * sr);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

function runFfmpeg(args: string[], stdinBuf?: Buffer): Promise<{ code: number; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const proc = spawn("ffmpeg", args, { stdio: [stdinBuf ? "pipe" : "ignore", "ignore", "pipe"] });
    const errChunks: Buffer[] = [];
    proc.stderr?.on("data", (c: Buffer) => errChunks.push(c));
    proc.on("error", rejectRun);
    proc.on("close", (code) => {
      resolveRun({ code: code ?? 1, stderr: Buffer.concat(errChunks).toString("utf-8") });
    });
    if (stdinBuf && proc.stdin) {
      proc.stdin.end(stdinBuf);
    }
  });
}

function runFfprobe(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const proc = spawn("ffprobe", args, { stdio: ["ignore", "pipe", "pipe"] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    proc.stdout?.on("data", (c: Buffer) => outChunks.push(c));
    proc.stderr?.on("data", (c: Buffer) => errChunks.push(c));
    proc.on("error", rejectRun);
    proc.on("close", (code) => {
      resolveRun({
        code: code ?? 1,
        stdout: Buffer.concat(outChunks).toString("utf-8"),
        stderr: Buffer.concat(errChunks).toString("utf-8"),
      });
    });
  });
}

const MEDIA_MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".avi": "video/x-msvideo",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/mp4",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

function parseByteRange(header: string, totalLen: number): [number, number] | null {
  if (totalLen <= 0) return null;
  const trimmed = header.trim();
  if (!/^bytes=/i.test(trimmed)) return null;
  const spec = trimmed.slice(6).split(",")[0]?.trim() ?? "";
  const dashIdx = spec.indexOf("-");
  if (dashIdx < 0) return null;
  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();
  if (!startStr) {
    if (!endStr) return null;
    const suffix = Number(endStr);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    return [Math.max(0, totalLen - suffix), totalLen - 1];
  }
  const start = Number(startStr);
  if (!Number.isInteger(start) || start < 0 || start >= totalLen) return null;
  const end = endStr ? Math.min(totalLen - 1, Number(endStr)) : totalLen - 1;
  if (!Number.isInteger(end) || end < start) return null;
  return [start, end];
}

function buildAtempoFilters(rate: number): string[] {
  let r = Number.isFinite(rate) ? Math.max(0.25, Math.min(4, rate)) : 1;
  if (Math.abs(r - 1) <= 0.001) return [];
  const filters: string[] = [];
  while (r > 2.0 + 1e-6) {
    filters.push("atempo=2.0");
    r /= 2.0;
  }
  while (r < 0.5 - 1e-6) {
    filters.push("atempo=0.5");
    r /= 0.5;
  }
  if (Math.abs(r - 1) > 0.001) {
    filters.push(`atempo=${r.toFixed(4)}`);
  }
  return filters;
}

function parseFfprobeRatio(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s === "0/0") return null;
  let val = NaN;
  if (s.includes("/")) {
    const [a, b] = s.split("/");
    const num = Number(a);
    const den = Number(b);
    if (den > 0) val = num / den;
  } else {
    val = Number(s);
  }
  return Number.isFinite(val) && val > 0 ? Math.round(val * 1000) / 1000 : null;
}

function parseStreamRotation(stream: any): number {
  const tagRot = Number(stream?.tags?.rotate);
  if (Number.isFinite(tagRot)) return Math.round(tagRot);
  if (Array.isArray(stream?.side_data_list)) {
    for (const item of stream.side_data_list) {
      const sdRot = Number(item?.rotation);
      if (Number.isFinite(sdRot)) return Math.round(sdRot);
    }
  }
  return 0;
}

const hasAudioStreamCache = new Map<string, boolean>();
async function hasAudioStream(filePath: string): Promise<boolean> {
  if (!filePath || !existsSync(filePath)) return false;
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    const key = `${filePath}|${st.mtimeMs}|${st.size}`;
    const cached = hasAudioStreamCache.get(key);
    if (cached !== undefined) return cached;
    const res = await runFfprobe([
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=codec_type",
      "-of",
      "csv=p=0",
      filePath,
    ]);
    const has = res.code === 0 && res.stdout.trim().length > 0;
    if (hasAudioStreamCache.size > 256) hasAudioStreamCache.clear();
    hasAudioStreamCache.set(key, has);
    return has;
  } catch {
    return /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(filePath);
  }
}

async function probeMediaFile(filePath: string) {
  if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
    return {
      path: filePath,
      exists: false,
      bytes: 0,
      formatName: null,
      durationSec: null,
      bitrateKbps: null,
      hasVideo: false,
      width: null,
      height: null,
      fps: null,
      videoCodec: null,
      pixelFormat: null,
      rotationDeg: 0,
      hasAudio: false,
      audioCodec: null,
      audioSampleRate: null,
      audioChannels: null,
    };
  }
  const bytes = statSync(filePath).size;
  const run = await runFfprobe(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", filePath]);
  if (run.code !== 0) {
    throw new Error(`ffprobe failed: ${run.stderr.trim()}`);
  }
  const parsed = JSON.parse(run.stdout) as { format?: any; streams?: any[] };
  const fmt = parsed.format ?? {};
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const rawDur = Number(fmt.duration);
  let durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur * 1000) / 1000 : null;
  const rawBitrate = Number(fmt.bit_rate);
  const bitrateKbps = Number.isFinite(rawBitrate) && rawBitrate > 0 ? Math.floor(rawBitrate / 1000) : null;

  const vs =
    streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1) ??
    streams.find((s) => s.codec_type === "video");
  const aus = streams.find((s) => s.codec_type === "audio");

  let hasVideo = false;
  let width: number | null = null;
  let height: number | null = null;
  let fps: number | null = null;
  let videoCodec: string | null = null;
  let pixelFormat: string | null = null;
  let rotationDeg = 0;

  if (vs) {
    hasVideo = true;
    const codedW = Number.isFinite(Number(vs.width)) ? Number(vs.width) : null;
    const codedH = Number.isFinite(Number(vs.height)) ? Number(vs.height) : null;
    rotationDeg = parseStreamRotation(vs);
    if (Math.abs(rotationDeg) % 180 === 90) {
      width = codedH;
      height = codedW;
    } else {
      width = codedW;
      height = codedH;
    }
    fps = parseFfprobeRatio(vs.avg_frame_rate) ?? parseFfprobeRatio(vs.r_frame_rate);
    videoCodec = typeof vs.codec_name === "string" ? vs.codec_name : null;
    pixelFormat = typeof vs.pix_fmt === "string" ? vs.pix_fmt : null;
    if (durationSec === null) {
      const vd = Number(vs.duration);
      if (Number.isFinite(vd) && vd > 0) durationSec = Math.round(vd * 1000) / 1000;
    }
  }

  let hasAudio = false;
  let audioCodec: string | null = null;
  let audioSampleRate: number | null = null;
  let audioChannels: number | null = null;
  if (aus) {
    hasAudio = true;
    audioCodec = typeof aus.codec_name === "string" ? aus.codec_name : null;
    const sr = Number(aus.sample_rate);
    audioSampleRate = Number.isFinite(sr) && sr > 0 ? sr : null;
    const ch = Number(aus.channels);
    audioChannels = Number.isFinite(ch) && ch > 0 ? ch : null;
    if (durationSec === null) {
      const ad = Number(aus.duration);
      if (Number.isFinite(ad) && ad > 0) durationSec = Math.round(ad * 1000) / 1000;
    }
  }

  return {
    path: filePath,
    exists: true,
    bytes,
    formatName: typeof fmt.format_name === "string" ? fmt.format_name : null,
    durationSec,
    bitrateKbps,
    hasVideo,
    width,
    height,
    fps,
    videoCodec,
    pixelFormat,
    rotationDeg,
    hasAudio,
    audioCodec,
    audioSampleRate,
    audioChannels,
  };
}

function readBodyText(req: any): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", rejectBody);
  });
}

function sendJson(res: any, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.end(JSON.stringify(data));
}

function agentBridgePreviewPlugin(): Plugin {
  const contractFilePath = resolve(import.meta.dirname, "../../docs/AGENT_API_CONTRACT.md");
  type PendingJob = { requestId: string; command: string; params: Record<string, unknown> };
  type BridgeRes = { ok: boolean; data: any; error?: string };

  const queue: PendingJob[] = [];
  const waiters = new Map<string, { resolve: (r: BridgeRes) => void; timer: NodeJS.Timeout }>();
  let pollWaiter: { resolve: (job: PendingJob | null) => void; timer: NodeJS.Timeout } | null = null;
  let seq = 1;

  const dispatchToBrowser = (command: string, params: Record<string, unknown>): Promise<BridgeRes> => {
    const requestId = `vite-bridge-${seq++}`;
    const timeoutMs =
      command === "render_preview_clip"
        ? 90000
        : command === "render_strip" ||
            command === "render_frame_at" ||
            command === "project_apply_patch" ||
            command === "project_open_file" ||
            command === "render_audio_clip"
          ? 30000
          : 15000;
    return new Promise((resolveReply) => {
      const timer = setTimeout(() => {
        waiters.delete(requestId);
        resolveReply({ ok: false, data: null, error: "Timed out waiting for browser Studio tab" });
      }, timeoutMs);
      waiters.set(requestId, { resolve: resolveReply, timer });
      const job: PendingJob = { requestId, command, params };
      if (pollWaiter) {
        const w = pollWaiter;
        pollWaiter = null;
        clearTimeout(w.timer);
        w.resolve(job);
      } else {
        queue.push(job);
      }
    });
  };

  const handler = async (req: any, res: any, next: any) => {
    const urlStr = req.url ?? "/";
    if (
      !urlStr.startsWith("/api/") &&
      !urlStr.startsWith("/mcp") &&
      !urlStr.startsWith("/__bridge/") &&
      urlStr.split("?")[0] !== "/llms.txt"
    ) {
      return next();
    }
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.end();
      return;
    }

    const u = new URL(urlStr, "http://127.0.0.1");
    const path = u.pathname;

    if (req.method === "GET" && path === "/__bridge/poll") {
      if (queue.length > 0) {
        return sendJson(res, 200, queue.shift());
      }
      if (pollWaiter) {
        const prev = pollWaiter;
        pollWaiter = null;
        clearTimeout(prev.timer);
        prev.resolve(null);
      }
      const job = await new Promise<PendingJob | null>((resolvePoll) => {
        const timer = setTimeout(() => {
          pollWaiter = null;
          resolvePoll(null);
        }, 12000);
        pollWaiter = { resolve: resolvePoll, timer };
        res.on("close", () => {
          if (pollWaiter?.timer === timer) {
            pollWaiter = null;
            clearTimeout(timer);
            resolvePoll(null);
          }
        });
      });
      if (!job) {
        res.statusCode = 204;
        res.end();
        return;
      }
      return sendJson(res, 200, job);
    }

    if (req.method === "POST" && path === "/__bridge/reply") {
      try {
        const payload = JSON.parse(await readBodyText(req)) as {
          requestId: string;
          ok: boolean;
          data: unknown;
          error?: string;
        };
        const waiter = waiters.get(payload.requestId);
        if (waiter) {
          waiters.delete(payload.requestId);
          clearTimeout(waiter.timer);
          waiter.resolve({ ok: Boolean(payload.ok), data: payload.data, error: payload.error });
        }
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/read-file") {
      try {
        const body = JSON.parse(await readBodyText(req)) as { path?: string };
        const fp = String(body.path ?? "").trim();
        if (!fp || !existsSync(fp)) {
          return sendJson(res, 404, { ok: false, error: `File not found: ${fp}` });
        }
        return sendJson(res, 200, { ok: true, content: readFileSync(fp, "utf-8") });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/inspect-write") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          prefix?: string;
          ext?: string;
          base64?: string;
        };
        const dir = getInspectScratchDir();
        const safePrefix = String(body.prefix ?? "inspect").replace(/[^a-zA-Z0-9_-]/g, "") || "inspect";
        const safeExt = String(body.ext ?? "bin").replace(/[^a-zA-Z0-9_-]/g, "") || "bin";
        const raw = Buffer.from(String(body.base64 ?? ""), "base64");
        const outPath = join(dir, `${safePrefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}.${safeExt}`);
        writeFileSync(outPath, raw);
        pruneInspectScratch(dir);
        return sendJson(res, 200, { filePath: outPath, bytes: raw.length });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/probe-media") {
      try {
        const body = JSON.parse(await readBodyText(req)) as { path?: string };
        const fp = String(body.path ?? "").trim();
        if (!fp) {
          return sendJson(res, 400, { ok: false, error: "Missing path parameter" });
        }
        const result = await probeMediaFile(fp);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if ((req.method === "GET" || req.method === "HEAD") && path === "/api/media/file") {
      const fp = (u.searchParams.get("path") ?? "").trim();
      if (!fp) {
        return sendJson(res, 400, { ok: false, error: "Missing path parameter" });
      }
      const mime = MEDIA_MIME_BY_EXT[extname(fp).toLowerCase()];
      if (!mime) {
        return sendJson(res, 403, { ok: false, error: "Only media file extensions are allowed on /api/media/file" });
      }
      if (!existsSync(fp) || !statSync(fp).isFile()) {
        return sendJson(res, 404, { ok: false, error: `Media file not found: ${fp}` });
      }
      const totalLen = statSync(fp).size;
      const rangeHdr = req.headers?.range;
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", mime);

      if (typeof rangeHdr === "string" && rangeHdr.trim()) {
        const range = parseByteRange(rangeHdr, totalLen);
        if (!range) {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${totalLen}`);
          res.setHeader("Content-Length", "0");
          res.end();
          return;
        }
        const [start, end] = range;
        const len = end - start + 1;
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${start}-${end}/${totalLen}`);
        res.setHeader("Content-Length", String(len));
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = createReadStream(fp, { start, end });
        stream.on("error", () => {
          if (!res.writableEnded) res.end();
        });
        stream.pipe(res);
        return;
      }

      res.statusCode = 200;
      res.setHeader("Content-Length", String(totalLen));
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = createReadStream(fp);
      stream.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
      return;
    }

    if (req.method === "POST" && path === "/__bridge/render-audio") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          tracks?: Array<{
            id: string;
            kind: string;
            file: string;
            startSec: number;
            durationSec: number;
            gain?: number;
            sourceOffsetSec?: number;
            playbackRate?: number;
          }>;
          startSec?: number;
          endSec?: number;
          sampleRate?: number;
        };
        const s0 = Math.max(0, Number(body.startSec ?? 0));
        const s1 = Math.min(s0 + 30, Math.max(s0 + 0.25, Number(body.endSec ?? s0 + 5)));
        const dur = Number((s1 - s0).toFixed(3));
        const sr = Math.max(8000, Math.min(48000, Math.round(Number(body.sampleRate ?? 24000))));
        const dir = getInspectScratchDir();
        const outPath = join(dir, `audio-${Date.now()}-${Math.floor(Math.random() * 1000)}.wav`);
        const candidateTracks = (body.tracks ?? []).filter(
          (t) =>
            t.file &&
            Number(t.gain ?? 1) > 0.0001 &&
            existsSync(t.file) &&
            t.startSec + Math.max(0.05, t.durationSec) > s0 &&
            t.startSec < s1,
        );
        const overlapping: typeof candidateTracks = [];
        for (const tr of candidateTracks) {
          if (await hasAudioStream(tr.file)) {
            overlapping.push(tr);
          }
        }

        if (overlapping.length === 0) {
          const wav = buildSilentWavBuffer(dur, sr);
          writeFileSync(outPath, wav);
          pruneInspectScratch(dir);
          return sendJson(res, 200, {
            filePath: outPath,
            mimeType: "audio/wav",
            startSec: s0,
            endSec: s1,
            durationSec: dur,
            sampleRate: sr,
            hasSourceAudio: false,
            activeTracks: [],
            bytes: wav.length,
          });
        }

        const ffArgs: string[] = ["-y", "-f", "lavfi", "-i", `anullsrc=r=${sr}:cl=mono:d=${dur.toFixed(3)}`];
        const filters: string[] = [`[0:a]atrim=0:${dur.toFixed(3)}[base]`];
        const mixInputs: string[] = ["[base]"];
        const activeTracks: string[] = [];
        overlapping.forEach((tr, idx) => {
          const inIdx = idx + 1;
          const winStart = Math.max(s0, tr.startSec);
          const winEnd = Math.min(s1, tr.startSec + Math.max(0.05, tr.durationSec));
          const outLen = Math.max(0.05, winEnd - winStart);
          const rawRate = Number(tr.playbackRate ?? 1);
          const rate = Number.isFinite(rawRate) ? Math.max(0.25, Math.min(4, rawRate)) : 1;
          const srcStart = Math.max(0, Number(tr.sourceOffsetSec ?? 0)) + Math.max(0, winStart - tr.startSec) * rate;
          const srcLen = Math.max(0.05, outLen * rate);
          const delayMs = Math.round(Math.max(0, winStart - s0) * 1000);
          const gain = Math.max(0, Math.min(2, Number(tr.gain ?? 1)));
          if (srcStart > 0.001) {
            ffArgs.push("-ss", srcStart.toFixed(3));
          }
          ffArgs.push("-i", tr.file);
          const chain = [
            `[${inIdx}:a]aformat=sample_rates=${sr}:channel_layouts=mono`,
            `atrim=duration=${srcLen.toFixed(3)}`,
            "asetpts=PTS-STARTPTS",
            ...buildAtempoFilters(rate),
            `atrim=duration=${outLen.toFixed(3)}`,
            "asetpts=PTS-STARTPTS",
            `volume=${gain.toFixed(3)}`,
            `adelay=${delayMs}|${delayMs}`,
          ];
          filters.push(`${chain.join(",")}[t${inIdx}]`);
          mixInputs.push(`[t${inIdx}]`);
          activeTracks.push(tr.id);
        });
        filters.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]`);
        ffArgs.push("-filter_complex", filters.join(";"), "-map", "[out]", "-t", dur.toFixed(3), "-c:a", "pcm_s16le", outPath);
        const run = await runFfmpeg(ffArgs);
        if (run.code !== 0) {
          return sendJson(res, 500, { ok: false, error: `ffmpeg audio slice failed: ${run.stderr.slice(-400)}` });
        }
        const bytes = statSync(outPath).size;
        pruneInspectScratch(dir);
        return sendJson(res, 200, {
          filePath: outPath,
          mimeType: "audio/wav",
          startSec: s0,
          endSec: s1,
          durationSec: dur,
          sampleRate: sr,
          hasSourceAudio: true,
          activeTracks,
          bytes,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/encode-clip") {
      try {
        const w = Math.floor(Math.max(320, Math.min(1280, Number(u.searchParams.get("width") ?? 960))) / 2) * 2;
        const h = Math.floor(Math.max(180, Math.min(1280, Number(u.searchParams.get("height") ?? 540))) / 2) * 2;
        const fps = Math.max(5, Math.min(30, Math.round(Number(u.searchParams.get("fps") ?? 15))));
        const audioPath = u.searchParams.get("audioPath") ?? "";
        const rawBuf = await readBodyBuffer(req);
        const frameBytes = w * h * 4;
        const frameCount = Math.floor(rawBuf.length / frameBytes);
        if (frameCount < 1) {
          return sendJson(res, 400, { ok: false, error: "Empty RGBA frame payload" });
        }
        const dur = Number((frameCount / fps).toFixed(3));
        const dir = getInspectScratchDir();
        const outPath = join(dir, `clip-${Date.now()}-${Math.floor(Math.random() * 1000)}.mp4`);
        const ffArgs: string[] = [
          "-y",
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-s",
          `${w}x${h}`,
          "-r",
          String(fps),
          "-i",
          "pipe:0",
        ];
        if (audioPath && existsSync(audioPath)) {
          ffArgs.push("-i", audioPath);
        } else {
          ffArgs.push("-f", "lavfi", "-i", `anullsrc=r=44100:cl=mono:d=${dur.toFixed(3)}`);
        }
        ffArgs.push(
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "24",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "96k",
          "-shortest",
          "-movflags",
          "+faststart",
          outPath,
        );
        const run = await runFfmpeg(ffArgs, rawBuf.subarray(0, frameCount * frameBytes));
        if (run.code !== 0) {
          return sendJson(res, 500, { ok: false, error: `ffmpeg clip encode failed: ${run.stderr.slice(-400)}` });
        }
        const bytes = statSync(outPath).size;
        pruneInspectScratch(dir);
        return sendJson(res, 200, {
          filePath: outPath,
          mimeType: "video/mp4",
          width: w,
          height: h,
          fps,
          frameCount,
          durationSec: dur,
          hasAudio: true,
          bytes,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/audio-qc") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          tracks?: Array<{ id: string; kind: string; file: string; startSec: number; durationSec: number }>;
        };
        const out = [];
        for (const tr of body.tracks ?? []) {
          if (!tr.file || !existsSync(tr.file)) {
            out.push({
              id: tr.id,
              kind: tr.kind,
              file: tr.file,
              exists: false,
              metrics: null,
              whistles: [],
              silences: [],
              warnings: [`未找到磁盘音频文件: ${tr.file}`],
            });
            continue;
          }
          if (tr.kind === "video" && !(await hasAudioStream(tr.file))) {
            out.push({
              id: tr.id,
              kind: tr.kind,
              file: tr.file,
              exists: true,
              metrics: null,
              whistles: [],
              silences: [],
              warnings: ["视频片段不含音轨（静音素材）"],
            });
            continue;
          }
          const run = await runFfmpeg([
            "-i",
            tr.file,
            "-af",
            "volumedetect,silencedetect=n=-38dB:d=0.5",
            "-f",
            "null",
            "-",
          ]);
          const meanMatch = run.stderr.match(/mean_volume:\s*([-0-9.]+)\s*dB/);
          const maxMatch = run.stderr.match(/max_volume:\s*([-0-9.]+)\s*dB/);
          const rmsDb = meanMatch ? Number(meanMatch[1]) : -120;
          const peakDb = maxMatch ? Number(maxMatch[1]) : -120;
          const silences: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
          const silRegex = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/g;
          let m: RegExpExecArray | null;
          while ((m = silRegex.exec(run.stderr)) !== null) {
            const endSec = Number(m[1]);
            const durationSec = Number(m[2]);
            silences.push({
              startSec: Number(Math.max(0, endSec - durationSec).toFixed(2)),
              endSec: Number(endSec.toFixed(2)),
              durationSec: Number(durationSec.toFixed(2)),
            });
          }
          const warnings: string[] = [];
          if (peakDb >= -0.1) warnings.push(`检测到接近 0 dBFS 削波风险 (peak=${peakDb} dB)`);
          if (rmsDb < -34) warnings.push(`整体音量偏小 (mean=${rmsDb} dB)`);
          if (silences.length >= 3) warnings.push(`检测到 ${silences.length} 处长静音空洞`);
          out.push({
            id: tr.id,
            kind: tr.kind,
            file: tr.file,
            exists: true,
            metrics: {
              durationSec: tr.durationSec,
              sampleRate: 44100,
              rmsDb,
              peakDb,
              clippingCount: peakDb >= -0.05 ? 1 : 0,
              silenceRatio: 0,
            },
            whistles: [],
            silences,
            warnings,
          });
        }
        return sendJson(res, 200, out);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    // Standard MCP JSON-RPC 2.0 endpoint
    if (req.method === "POST" && path === "/mcp") {
      let rpc: any;
      try {
        rpc = JSON.parse(await readBodyText(req));
      } catch {
        return sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Invalid JSON" },
        });
      }
      const id = rpc.id ?? null;
      const method = rpc.method ?? "";
      const params = rpc.params ?? {};

      if (method === "notifications/initialized") {
        res.statusCode = 202;
        res.end();
        return;
      }
      if (method === "initialize") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "pie-aicut", version: "1.0.0" },
          },
        });
      }
      if (method === "tools/list") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: { tools: MCP_TOOLS_SCHEMA },
        });
      }
      if (method === "tools/call") {
        const toolName = String(params.name ?? "");
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const reply = await dispatchToBrowser(toolName, args);
        if (!reply.ok) {
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: reply.error ?? "Bridge error" }],
            },
          });
        }
        if (
          (toolName === "render_frame_at" || toolName === "render_strip") &&
          typeof reply.data?.base64 === "string"
        ) {
          const { base64, ...meta } = reply.data;
          return sendJson(res, 200, {
            jsonrpc: "2.0",
            id,
            result: {
              content: [
                { type: "image", data: base64, mimeType: "image/png" },
                { type: "text", text: JSON.stringify(meta, null, 2) },
              ],
            },
          });
        }
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(reply.data, null, 2) }],
          },
        });
      }
      return sendJson(res, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }

    // Concise REST endpoints matching Rust agent_bridge.rs 1:1
    if (req.method === "GET" && (path === "/api/contract" || path === "/llms.txt")) {
      const md = existsSync(contractFilePath)
        ? readFileSync(contractFilePath, "utf-8")
        : "# Pie AICut Agent API Contract\nContract file not found.\n";
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(md);
      return;
    }
    if (req.method === "GET" && path === "/api/health") {
      const reply = await dispatchToBrowser("studio_health", {});
      return sendJson(
        res,
        200,
        reply.ok ? reply.data : { ok: true, bridgeReady: true, frontendReady: false },
      );
    }
    if (req.method === "GET" && path === "/api/review/notes") {
      const status = u.searchParams.get("status") ?? "open";
      const reply = await dispatchToBrowser("review_list_notes", { status });
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/project/context") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.has("t")) p.timeSec = Number(u.searchParams.get("t"));
      if (u.searchParams.has("sceneId")) p.sceneId = u.searchParams.get("sceneId");
      const reply = await dispatchToBrowser("project_get_context", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/frame") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.has("t")) p.timeSec = Number(u.searchParams.get("t"));
      if (u.searchParams.has("noteId")) p.noteId = u.searchParams.get("noteId");
      if (u.searchParams.has("aspect")) p.aspect = u.searchParams.get("aspect");
      if (u.searchParams.has("width")) p.width = Number(u.searchParams.get("width"));
      if (u.searchParams.has("output")) p.output = u.searchParams.get("output");
      const reply = await dispatchToBrowser("render_frame_at", p);
      if (u.searchParams.get("format") === "png" && reply.ok && typeof reply.data?.base64 === "string") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(Buffer.from(reply.data.base64, "base64"));
        return;
      }
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/strip") {
      const startSec = Number(u.searchParams.get("start") ?? 0);
      const endSec = Number(u.searchParams.get("end") ?? startSec + 10);
      const count = Number(u.searchParams.get("count") ?? 4);
      const p: Record<string, unknown> = { startSec, endSec, count };
      if (u.searchParams.has("aspect")) p.aspect = u.searchParams.get("aspect");
      if (u.searchParams.has("output")) p.output = u.searchParams.get("output");
      const reply = await dispatchToBrowser("render_strip", p);
      if (u.searchParams.get("format") === "png" && reply.ok && typeof reply.data?.base64 === "string") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(Buffer.from(reply.data.base64, "base64"));
        return;
      }
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/project/patch") {
      const body = JSON.parse((await readBodyText(req)) || "{}");
      const reply = await dispatchToBrowser("project_apply_patch", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path.startsWith("/api/review/notes/") && path.endsWith("/resolve")) {
      const noteId = path
        .slice("/api/review/notes/".length, -"/resolve".length)
        .replace(/^\/+|\/+$/g, "");
      const body = JSON.parse((await readBodyText(req)) || "{}");
      const reply = await dispatchToBrowser("review_mark_resolved", { ...body, noteId });
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/qc") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.has("t")) p.timeSec = Number(u.searchParams.get("t"));
      const reply = await dispatchToBrowser("qc_check", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/project/v2") {
      const reply = await dispatchToBrowser("project_export_v2", {});
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/assets") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.get("kind")) p.kind = u.searchParams.get("kind");
      if (u.searchParams.get("source")) p.source = u.searchParams.get("source");
      const qStr = u.searchParams.get("q") ?? u.searchParams.get("query");
      if (qStr) p.query = qStr;
      const reply = await dispatchToBrowser("assets_list", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/assets/install") {
      const body = JSON.parse((await readBodyText(req)) || "{}");
      const reply = await dispatchToBrowser("assets_install", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/assets/local") {
      const body = JSON.parse((await readBodyText(req)) || "{}");
      const reply = await dispatchToBrowser("assets_create_local", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/icons") {
      const p: Record<string, unknown> = {};
      const qStr = u.searchParams.get("q") ?? u.searchParams.get("query");
      if (qStr) p.q = qStr;
      if (u.searchParams.get("category")) p.category = u.searchParams.get("category");
      if (u.searchParams.get("style")) p.style = u.searchParams.get("style");
      if (u.searchParams.has("limit")) p.limit = Number(u.searchParams.get("limit"));
      const reply = await dispatchToBrowser("icons_search", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/sfx") {
      const p: Record<string, unknown> = {};
      const qStr = u.searchParams.get("q") ?? u.searchParams.get("query");
      if (qStr) p.q = qStr;
      if (u.searchParams.get("category")) p.category = u.searchParams.get("category");
      if (u.searchParams.has("limit")) p.limit = Number(u.searchParams.get("limit"));
      const reply = await dispatchToBrowser("sfx_search", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/project/open") {
      const body = JSON.parse((await readBodyText(req)) || "{}");
      const reply = await dispatchToBrowser("project_open_file", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/probe") {
      const p: Record<string, unknown> =
        req.method === "POST"
          ? JSON.parse((await readBodyText(req)) || "{}")
          : { ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}) };
      const reply = await dispatchToBrowser("media_probe", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/layout") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.has("t")) p.timeSec = Number(u.searchParams.get("t"));
      if (u.searchParams.has("aspect")) p.aspect = u.searchParams.get("aspect");
      if (u.searchParams.has("width")) p.width = Number(u.searchParams.get("width"));
      const reply = await dispatchToBrowser("layout_dump", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/preview/clip") {
      const p: Record<string, unknown> =
        req.method === "POST"
          ? JSON.parse((await readBodyText(req)) || "{}")
          : {
              startSec: Number(u.searchParams.get("start") ?? 0),
              endSec: Number(u.searchParams.get("end") ?? Number(u.searchParams.get("start") ?? 0) + 3),
              ...(u.searchParams.has("fps") ? { fps: Number(u.searchParams.get("fps")) } : {}),
              ...(u.searchParams.has("width") ? { width: Number(u.searchParams.get("width")) } : {}),
              ...(u.searchParams.has("aspect") ? { aspect: u.searchParams.get("aspect") } : {}),
              ...(u.searchParams.has("withAudio")
                ? { withAudio: u.searchParams.get("withAudio") !== "false" && u.searchParams.get("withAudio") !== "0" }
                : {}),
            };
      const reply = await dispatchToBrowser("render_preview_clip", p);
      if (u.searchParams.get("format") === "mp4" && reply.ok && typeof reply.data?.filePath === "string" && existsSync(reply.data.filePath)) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "video/mp4");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(readFileSync(reply.data.filePath));
        return;
      }
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/preview/audio") {
      const p: Record<string, unknown> =
        req.method === "POST"
          ? JSON.parse((await readBodyText(req)) || "{}")
          : {
              startSec: Number(u.searchParams.get("start") ?? 0),
              endSec: Number(u.searchParams.get("end") ?? Number(u.searchParams.get("start") ?? 0) + 5),
              ...(u.searchParams.has("sampleRate") ? { sampleRate: Number(u.searchParams.get("sampleRate")) } : {}),
            };
      const reply = await dispatchToBrowser("render_audio_clip", p);
      if (u.searchParams.get("format") === "wav" && reply.ok && typeof reply.data?.filePath === "string" && existsSync(reply.data.filePath)) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "audio/wav");
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.end(readFileSync(reply.data.filePath));
        return;
      }
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "GET" && path === "/api/qc/audio") {
      const p: Record<string, unknown> = {};
      if (u.searchParams.has("start")) p.startSec = Number(u.searchParams.get("start"));
      if (u.searchParams.has("end")) p.endSec = Number(u.searchParams.get("end"));
      const reply = await dispatchToBrowser("audio_qc_check", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }

    return sendJson(res, 404, { ok: false, error: `Unknown route: ${req.method} ${path}` });
  };

  return {
    name: "mappie-agent-bridge",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serveExamplesPlugin(), terrariumTileCachePlugin(), agentBridgePreviewPlugin()],
  clearScreen: false,
  server: {
    port: 5176,
    strictPort: true,
    fs: { allow: ["../.."] },
  },
  preview: {
    port: 5176,
    strictPort: true,
  },
});
