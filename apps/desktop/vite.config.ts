import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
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
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import type { SpeedAudioSegment } from "@mappie/schema";
import { bgmFilter, measureWebMix } from "./src/editor/web-audio-qc";
import { mcpResult, negotiateMcpVersion, withMcpOutputSchema, supportsStructuredMcp } from "./src/editor/mcp-output";
import { contractSection } from "./src/editor/contract-section";
import type { AudioBalanceRule, AudioMixConfig, AudioSliceTrackDto, TrackAudioQcResultDto } from "./src/tauri-bridge";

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

const SAFE_ASSET_SEG = /^[a-zA-Z0-9._-]{1,80}$/;

function getLocalAssetsRoot(): string {
  return resolve(homedir(), ".pie-aicut", "assets");
}

function getTrustedCodeFileNode(): string {
  return resolve(homedir(), ".pie-aicut", "trusted-code-assets.json");
}

function parseMotionAssetUriNode(uri: string): {
  source: "local" | "official" | "community";
  namespace: string | null;
  id: string;
  canonicalUri: string;
  dir: string;
} {
  const trimmed = uri.trim();
  const match = trimmed.match(/^asset:\/\/(local|official|community)\/(.+)$/i);
  if (!match) throw new Error(`Invalid asset URI: ${uri}`);
  const source = match[1]!.toLowerCase() as "local" | "official" | "community";
  const parts = match[2]!.split("/").filter(Boolean);
  if ((source === "local" || source === "official") && parts.length === 1) {
    const id = stripAssetVer(parts[0]!);
    if (!SAFE_ASSET_SEG.test(id) || id.includes("..")) throw new Error(`Invalid asset id: ${id}`);
    return {
      source,
      namespace: null,
      id,
      canonicalUri: `asset://${source}/${id}`,
      dir: resolve(getLocalAssetsRoot(), source, id),
    };
  }
  if (source === "community" && parts.length === 2) {
    const ns = parts[0]!;
    const id = stripAssetVer(parts[1]!);
    if (!SAFE_ASSET_SEG.test(ns) || ns.includes("..") || !SAFE_ASSET_SEG.test(id) || id.includes("..")) {
      throw new Error(`Invalid community asset URI: ${uri}`);
    }
    return {
      source,
      namespace: ns,
      id,
      canonicalUri: `asset://community/${ns}/${id}`,
      dir: resolve(getLocalAssetsRoot(), "community", ns, id),
    };
  }
  throw new Error(`Unsupported motion asset URI format: ${uri}`);
}

interface TrustedCodeEntryNode {
  uri: string;
  sha256: string;
  status: "approved" | "rejected";
  updatedAtMs: number;
  assetName?: string;
}

function loadTrustedCodeStoreNode(): { entries: Record<string, TrustedCodeEntryNode> } {
  const fp = getTrustedCodeFileNode();
  if (!existsSync(fp)) return { entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(fp, "utf-8")) as { entries?: Record<string, TrustedCodeEntryNode> };
    return { entries: parsed?.entries && typeof parsed.entries === "object" ? parsed.entries : {} };
  } catch {
    return { entries: {} };
  }
}

function saveTrustedCodeStoreNode(store: { entries: Record<string, TrustedCodeEntryNode> }): void {
  const fp = getTrustedCodeFileNode();
  mkdirSync(dirname(fp), { recursive: true });
  writeFileSync(fp, `${JSON.stringify(store, null, 2)}\n`, "utf-8");
}

function readMotionBundleNode(uri: string) {
  const parsedUri = parseMotionAssetUriNode(uri);
  const manifestPath = join(parsedUri.dir, "asset.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`Motion asset manifest not found: ${parsedUri.canonicalUri}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as Record<string, unknown>;
  const entryName = typeof manifest.entry === "string" ? manifest.entry.trim() : "";
  if (!entryName || !SAFE_ASSET_SEG.test(entryName) || entryName.includes("..")) {
    throw new Error(`Invalid motion asset entry "${entryName}" for ${parsedUri.canonicalUri}`);
  }
  const entryPath = join(parsedUri.dir, entryName);
  if (!existsSync(entryPath) || !statSync(entryPath).isFile()) {
    throw new Error(`Motion entry file not found: ${entryName}`);
  }
  const bytes = readFileSync(entryPath);
  if (bytes.length > 2 * 1024 * 1024) {
    throw new Error(`Motion entry file exceeds 2 MB limit: ${entryName}`);
  }
  const entrySha256 = createHash("sha256").update(bytes).digest("hex");
  const entryContent = bytes.toString("utf-8");
  const trustLevel = typeof manifest.trustLevel === "string" ? manifest.trustLevel : "data";

  let codeApproved = true;
  let trustStatus: "not-required" | "pending" | "approved" | "rejected" | "hash-mismatch" = "not-required";
  if (trustLevel === "community-code") {
    const store = loadTrustedCodeStoreNode();
    const rec = store.entries[parsedUri.canonicalUri];
    if (!rec) {
      codeApproved = false;
      trustStatus = "pending";
    } else if (rec.sha256.toLowerCase() !== entrySha256.toLowerCase()) {
      codeApproved = false;
      trustStatus = "hash-mismatch";
    } else if (rec.status === "approved") {
      codeApproved = true;
      trustStatus = "approved";
    } else {
      codeApproved = false;
      trustStatus = "rejected";
    }
  }

  return {
    uri: parsedUri.canonicalUri,
    source: parsedUri.source,
    id: parsedUri.id,
    namespace: parsedUri.namespace,
    manifest,
    entryName,
    entryContent,
    entrySha256,
    trustLevel,
    codeApproved,
    trustStatus,
  };
}

function getPronunciationsFileNode(): string {
  return resolve(homedir(), ".pie-aicut", "tts-pronunciations.json");
}

function sanitizePronunciationRecordNode(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== "string") continue;
    const key = k.trim();
    const val = v.trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function loadPronunciationsNode(): { entries: Record<string, string> } {
  const fp = getPronunciationsFileNode();
  if (!existsSync(fp)) return { entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(fp, "utf-8")) as { entries?: unknown };
    if (parsed && typeof parsed === "object" && parsed.entries && typeof parsed.entries === "object") {
      return { entries: sanitizePronunciationRecordNode(parsed.entries) };
    }
    return { entries: sanitizePronunciationRecordNode(parsed) };
  } catch {
    return { entries: {} };
  }
}

function savePronunciationsNode(entries: Record<string, string>): { entries: Record<string, string> } {
  const fp = getPronunciationsFileNode();
  mkdirSync(dirname(fp), { recursive: true });
  const normalized = { entries: sanitizePronunciationRecordNode(entries) };
  writeFileSync(fp, `${JSON.stringify(normalized, null, 2)}\n`, "utf-8");
  return normalized;
}

function stripAssetVer(seg: string): string {
  const idx = seg.indexOf("@");
  return idx >= 0 ? seg.slice(0, idx) : seg;
}

function readAssetEntryFromDir(dir: string): string | null {
  const manifestPath = join(dir, "asset.json");
  if (!existsSync(manifestPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf-8")) as { entry?: unknown };
    if (typeof parsed.entry === "string" && SAFE_ASSET_SEG.test(parsed.entry) && !parsed.entry.includes("..")) {
      const target = resolve(dir, parsed.entry);
      if (target.startsWith(dir) && existsSync(target) && statSync(target).isFile()) {
        return target;
      }
    }
  } catch {
    // ignore corrupt manifest
  }
  return null;
}

function resolveAssetStoreParts(parts: string[]): { status: number; filePath?: string; error?: string } {
  if (parts.length < 2 || parts.length > 4) {
    return { status: 400, error: "Invalid asset path" };
  }
  const source = parts[0]!.toLowerCase();
  if (!["official", "local", "community"].includes(source)) {
    return { status: 400, error: "Invalid asset source" };
  }
  const assetsRoot = getLocalAssetsRoot();
  const sourceDir = resolve(assetsRoot, source);

  if (parts.length === 2) {
    const id = stripAssetVer(parts[1]!);
    if (!SAFE_ASSET_SEG.test(id) || id.includes("..")) return { status: 400, error: "Invalid asset id" };
    const dir = resolve(sourceDir, id);
    if (!dir.startsWith(sourceDir)) return { status: 400, error: "Invalid asset path" };
    const entry = readAssetEntryFromDir(dir);
    return entry ? { status: 200, filePath: entry } : { status: 404, error: "Asset file not installed" };
  }

  if (parts.length === 3) {
    const seg1 = stripAssetVer(parts[1]!);
    const seg2 = parts[2]!;
    if (!SAFE_ASSET_SEG.test(seg1) || seg1.includes("..")) return { status: 400, error: "Invalid asset segment" };
    if (SAFE_ASSET_SEG.test(seg2) && !seg2.includes("..")) {
      const direct = resolve(sourceDir, seg1, seg2);
      if (direct.startsWith(sourceDir) && existsSync(direct) && statSync(direct).isFile()) {
        return { status: 200, filePath: direct };
      }
    }
    if (source === "community") {
      const ns = parts[1]!;
      const id = stripAssetVer(seg2);
      if (SAFE_ASSET_SEG.test(ns) && !ns.includes("..") && SAFE_ASSET_SEG.test(id) && !id.includes("..")) {
        const dir = resolve(sourceDir, ns, id);
        if (dir.startsWith(sourceDir)) {
          const entry = readAssetEntryFromDir(dir);
          if (entry) return { status: 200, filePath: entry };
        }
      }
    }
    return { status: 404, error: "Asset file not installed" };
  }

  if (source !== "community") {
    return { status: 400, error: "Invalid asset path" };
  }
  const ns = parts[1]!;
  const id = stripAssetVer(parts[2]!);
  const file = parts[3]!;
  if (
    [ns, id, file].some((p) => p.includes("..") || !SAFE_ASSET_SEG.test(p))
  ) {
    return { status: 400, error: "Invalid asset segment" };
  }
  const target = resolve(sourceDir, ns, id, file);
  if (!target.startsWith(sourceDir) || !existsSync(target) || !statSync(target).isFile()) {
    return { status: 404, error: "Asset file not installed" };
  }
  return { status: 200, filePath: target };
}

function resolveAssetUriToDiskPathNode(raw: string): string | null {
  const trimmed = raw.trim();
  const m = trimmed.match(/^asset:\/\/(official|local|community)\/(.+)$/i);
  if (!m) return null;
  const parts = [m[1]!.toLowerCase(), ...m[2]!.split("/").filter(Boolean)];
  const resolved = resolveAssetStoreParts(parts);
  return resolved.filePath ?? null;
}

function resolveInputFileRef(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return resolveAssetUriToDiskPathNode(trimmed) ?? trimmed;
}

function scanInstalledDiskAssetsNode(): Array<{
  source: string;
  namespace: string | null;
  uri: string;
  localPath: string;
  manifest: Record<string, unknown>;
}> {
  const root = getLocalAssetsRoot();
  const out: Array<{
    source: string;
    namespace: string | null;
    uri: string;
    localPath: string;
    manifest: Record<string, unknown>;
  }> = [];
  const scanDir = (dir: string, source: string, namespace: string | null) => {
    if (!existsSync(dir)) return;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const p = join(dir, ent.name);
      const mp = join(p, "asset.json");
      if (existsSync(mp) && statSync(mp).isFile()) {
        try {
          const val = JSON.parse(readFileSync(mp, "utf-8")) as Record<string, unknown>;
          const id = typeof val.id === "string" && val.id ? val.id : ent.name;
          const uri = namespace ? `asset://${source}/${namespace}/${id}` : `asset://${source}/${id}`;
          out.push({ source, namespace, uri, localPath: p, manifest: val });
        } catch {
          // ignore invalid manifest
        }
      } else if (source === "community" && !namespace) {
        scanDir(p, "community", ent.name);
      }
    }
  };
  scanDir(join(root, "official"), "official", null);
  scanDir(join(root, "local"), "local", null);
  scanDir(join(root, "community"), "community", null);
  return out;
}

function streamFileWithByteRange(req: any, res: any, fp: string, mime: string, cacheControl: string): void {
  const totalLen = statSync(fp).size;
  const rangeHdr = req.headers?.range;
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
  res.setHeader("Cache-Control", cacheControl);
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
}

function serveLocalAssetStorePlugin(): Plugin {
  const prefix = "/asset-store/";
  const mimeOf = (p: string): string => {
    const low = p.toLowerCase();
    if (low.endsWith(".webp")) return "image/webp";
    if (low.endsWith(".png")) return "image/png";
    if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
    if (low.endsWith(".woff2")) return "font/woff2";
    if (low.endsWith(".woff")) return "font/woff";
    if (low.endsWith(".ttf")) return "font/ttf";
    if (low.endsWith(".otf")) return "font/otf";
    if (low.endsWith(".mp3")) return "audio/mpeg";
    if (low.endsWith(".wav")) return "audio/wav";
    if (low.endsWith(".ogg")) return "audio/ogg";
    if (low.endsWith(".m4a")) return "audio/mp4";
    if (low.endsWith(".svg")) return "image/svg+xml";
    if (low.endsWith(".mjs") || low.endsWith(".js")) return "application/javascript; charset=utf-8";
    if (low.endsWith(".json")) return "application/json; charset=utf-8";
    return "application/octet-stream";
  };
  const handler = (req: any, res: any, next: any) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const rawUrl = req.url?.split("?")[0] ?? "";
    if (!rawUrl.startsWith(prefix)) return next();
    const parts = rawUrl
      .slice(prefix.length)
      .split("/")
      .filter(Boolean)
      .map((s: string) => decodeURIComponent(s));
    const resolved = resolveAssetStoreParts(parts);
    if (!resolved.filePath) {
      res.statusCode = resolved.status;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(resolved.error ?? "Not found");
      return;
    }
    streamFileWithByteRange(req, res, resolved.filePath, mimeOf(resolved.filePath), "public, max-age=31536000");
  };
  return {
    name: "serve-pie-local-asset-store",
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
      "Inspect Pie AICut live state, active project, aspect ratio, open review note count, label collision count, and runtime environment diagnostics (FFmpeg/FFprobe, encoders, render backend). Pass refresh=true after installing FFmpeg to re-probe without restarting.",
    inputSchema: {
      type: "object",
      properties: {
        refresh: {
          type: "boolean",
          description: "Force a fresh environment re-probe (FFmpeg/FFprobe & encoder status).",
        },
      },
    },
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
      "Apply atomic edits to the live project and add them to the Undo stack. Use upsert_video_clip with clip.speedRamp to set speed keys, or speed_ramp_beats with sceneId and clipId to generate keys from audio.beatGrid. Set dryRun=true to validate without committing.",
    inputSchema: {
      type: "object",
      properties: {
        ops: { type: "array", items: {
          type: "object", properties: {
            op: { type: "string", examples: ["upsert_video_clip", "split_video_clip", "speed_ramp_beats", "upsert_scene3d_clip", "delete_scene3d_clip"] },
          }, required: ["op"],
        } },
        summary: { type: "string" },
        dryRun: {
          type: "boolean",
          description: "When true, validate and simulate ops without mutating or committing the live project.",
        },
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
      "List installed and available official, local, and community assets (transitions, effects, motion packs, geopacks, templates, media, themes, fonts) with their asset:// URIs and paramsSchema.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["template", "geopack", "motion", "transition", "effect", "media", "theme", "font", "textStyle", "bgm", "sfx"] },
        source: { type: "string", enum: ["official", "local", "community"] },
        query: { type: "string" },
        q: { type: "string", description: "Alias of query" },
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
      "Search both the built-in 84 deterministic DSP sound effects (CC0-1.0) and user-imported local custom SFX (`asset://local/...`) by English or Chinese keywords, category, and source. Use the returned SFX ID on motion cards (`sfx`), icon stickers (`sfx`), transitions (`transitionOut.sfx`), or timeline `upsert_sfx_event` (supports caption keyword alignment!).",
    inputSchema: {
      type: "object",
      properties: {
        q: {
          type: "string",
          description: "English or Chinese keywords (e.g. '转场', '弹出', '故障', '敲黑板', '拔剑', '掌声', 'whoosh', 'glitch', 'drum')",
        },
        category: {
          type: "string",
          enum: ["transition", "ui", "accent", "documentary", "data", "glitch", "comedy", "foley"],
        },
        source: {
          type: "string",
          enum: ["all", "builtin-dsp", "local-file"],
          description: "Filter by built-in DSP presets or audio-file SFX ('local-file' = user imports + installed recorded SFX packs; default 'all')",
        },
        limit: { type: "number", minimum: 1, maximum: 200, default: 15 },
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
    name: "media_detect_silences",
    description:
      "Fast silence/breath-gap scanner for long talking-head MP4/MOV/audio recordings. Returns both `silences` and ready-to-keep `speechSegments` plus `trimRatio`.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local MP4/MOV/audio path" },
        thresholdDb: { type: "number", default: -38.0 },
        minSilenceSec: { type: "number", default: 0.45 },
        keepPaddingSec: { type: "number", default: 0.1 },
      },
      required: ["path"],
    },
  },
  {
    name: "media_transcribe",
    description:
      "Transcribe a long talking-head MP4/audio (or parse a sibling/explicit .srt/.vtt/.whisper.json) with disk caching and built-in acoustic energy-curve silence snapping (corrects 0.3-2s ASR boundary drift so NG cuts land in true silence).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local MP4/MOV/audio path" },
        subtitlePath: { type: "string", description: "Optional explicit .srt/.vtt/.json transcript path" },
        language: { type: "string", description: "Language code e.g. 'zh', 'en', or 'auto'" },
        model: { type: "string", description: "Local Whisper model size e.g. 'base', 'small', 'medium', 'large-v3'", default: "base" },
        prompt: { type: "string", description: "Initial ASR context. Does not modify sidecar subtitles." },
        hotwords: { type: "array", items: { type: "string" }, description: "Domain terms appended to the ASR prompt in order." },
        forceTranscribe: { type: "boolean", default: false },
        snapToSilence: {
          type: "boolean",
          default: true,
          description: "Snap drifted segment boundaries onto nearby true acoustic silence valleys using the audio RMS energy curve.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "media_index_visual",
    description:
      "Scan a local raw MP4/MOV using smart 2x2 contact sheets (prioritizing long-silence midpoints so silent demos are never missed) and the built-in local Qwen2.5-VL llama-server (or custom OpenAI VLM) with disk cache, returning structured visual window tags and compactVisualScript.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local MP4/MOV video file path" },
        profile: {
          type: "string",
          enum: ["talking-head", "general"],
          default: "talking-head",
        },
        windowSec: { type: "number", default: 24 },
        maxWindows: { type: "integer", default: 90 },
        force: { type: "boolean", default: false },
      },
      required: ["path"],
    },
  },
  {
    name: "media_analyze_talking_head",
    description:
      "One-shot talking-head fusion pipeline: runs FFmpeg silence detection + local ASR transcript (whisper.cpp Metal -> faster-whisper -> sidecar) + local Qwen2.5-VL visual window index, outputting `fusedCompactTimeline` so an Agent can distinguish NG retakes (`ng-cut`) from silent screen/product demos (`silent-demo-keep`).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local MP4/MOV talking-head video path" },
        subtitlePath: { type: "string", description: "Optional explicit .srt/.vtt/.json transcript path" },
        language: { type: "string", description: "Language code e.g. 'zh', 'en', or 'auto'" },
        asrModel: { type: "string", description: "Optional whisper.cpp preset id or model size" },
        prompt: { type: "string", description: "Initial ASR context. Does not modify sidecar subtitles." },
        hotwords: { type: "array", items: { type: "string" }, description: "Domain terms appended to the ASR prompt in order." },
        includeVisual: { type: "boolean", default: true },
        windowSec: { type: "number", default: 24 },
        maxWindows: { type: "integer", default: 90 },
        thresholdDb: { type: "number", default: -38 },
        minSilenceSec: { type: "number", default: 0.45 },
        force: { type: "boolean", default: false },
      },
      required: ["path"],
    },
  },
  {
    name: "media_ensure_proxy",
    description:
      "Ensure a cached 720p short-GOP (-g 15) H.264+AAC preview proxy MP4 exists for a long raw camera MP4 so scrubbing and jump-cut preview stay instant while offline export still uses the original master.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local MP4/MOV path" },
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
    name: "project_create",
    description:
      "Create a new valid .mappie.json project file on disk from an official template without overwriting the project currently open in Studio (unless openInStudio=true).",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target .mappie.json disk path inside the Agent working directory" },
        template: {
          type: "string",
          description: "Official template ID (default: 'template-blank-studio', e.g. 'template-data-explainer', 'template-paper-breakdown', 'template-vertical-knowledge', 'template-course-tutorial', 'template-talking-head')",
          default: "template-blank-studio",
        },
        title: { type: "string", description: "Optional project title override" },
        id: { type: "string", description: "Optional project meta.id override" },
        aspect: { type: "string", enum: ["16:9", "9:16", "4:3", "3:4"], description: "Optional aspect ratio override" },
        fps: { type: "integer", description: "Optional frame rate override (15..120)" },
        theme: { type: "string", description: "Optional official theme ID or asset:// URI (e.g. 'theme-apple-keynote')" },
        themeOverrides: { type: "object", description: "Optional partial ThemeTokens overrides (e.g. { cardScale: 1.2, accent: '#0071e3' })" },
        overwrite: { type: "boolean", default: false, description: "Overwrite if target file already exists" },
        openInStudio: { type: "boolean", default: false, description: "Open the created file in Studio immediately (default false preserves current Studio project)" },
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
    name: "tts_pronunciations",
    description:
      "Read or update TTS pronunciation dictionaries (`global` = ~/.pie-aicut/tts-pronunciations.json, `project` = project.audio.pronunciations, `merged` = read-only combined view). Supports plain respellings and Kokoro `ipa:` / `lex:` entries.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "set", "merge", "delete"], default: "get" },
        scope: { type: "string", enum: ["global", "project", "merged"] },
        entries: { type: "object", additionalProperties: { type: "string" } },
        keys: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "audio_qc_check",
    description:
      "Non-audio LLM structured audio inspection: analyzes voice/BGM tracks for RMS/peak dBFS, clipping, whistles, silence gaps, caption sync drift, missing disk audio files, and polyphones.",
    inputSchema: {
      type: "object",
      properties: {
        minBgmUnderVoiceDb: { type: "number", minimum: 0, default: 12 },
        maxSfxOverVoiceDb: { type: "number", default: 0 },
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
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".hdr": "application/octet-stream",
  ".mjs": "application/javascript; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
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
  let r = Number.isFinite(rate) ? Math.max(0.05, Math.min(16, rate)) : 1;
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

function buildSpeedAudioFilters(
  input: string,
  label: string,
  sampleRate: number,
  segments: SpeedAudioSegment[],
  from: number,
  to: number,
): string[] {
  const chains = [];
  for (const segment of segments) {
    const start = Math.max(from, segment.startSec);
    const end = Math.min(to, segment.startSec + segment.durationSec);
    if (!(end > start)) continue;
    const rate = Math.max(0.05, Math.min(16, Number(segment.playbackRate)));
    const sourceStart = Number(segment.sourceOffsetSec) + (start - segment.startSec) * rate;
    const duration = end - start;
    const sourceEnd = sourceStart + duration * rate;
    const adjustedRate = Math.round(sampleRate * rate);
    chains.push(
      `atrim=start=${sourceStart.toFixed(8)}:end=${sourceEnd.toFixed(8)},asetpts=PTS-STARTPTS,` +
      `asetrate=${adjustedRate},aresample=${sampleRate},apad=whole_dur=${duration.toFixed(8)},` +
      `atrim=duration=${duration.toFixed(8)},asetpts=PTS-STARTPTS`,
    );
  }
  if (chains.length === 0) return [`${input},atrim=duration=0[${label}]`];
  if (chains.length === 1) return [`${input},${chains[0]}[${label}]`];
  const labels = (prefix: string) => chains.map((_, i) => `[${label}${prefix}${i}]`).join("");
  return [
    `${input},asplit=${chains.length}${labels("in")}`,
    ...chains.map((chain, i) => `[${label}in${i}]${chain}[${label}out${i}]`),
    `${labels("out")}concat=n=${chains.length}:v=0:a=1[${label}]`,
  ];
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
  return Number.isFinite(val) && val > 0 ? val : null;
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
  let nominalFps: number | null = null;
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
    nominalFps = parseFfprobeRatio(vs.r_frame_rate);
    fps = parseFfprobeRatio(vs.avg_frame_rate) ?? nominalFps;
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
    nominalFps,
    videoCodec,
    pixelFormat,
    rotationDeg,
    hasAudio,
    audioCodec,
    audioSampleRate,
    audioChannels,
  };
}

interface ViteTranscriptWord {
  startSec: number;
  endSec: number;
  text: string;
}

interface ViteTranscriptSegment {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
  words?: ViteTranscriptWord[];
}

function runProcess(
  bin: string,
  args: string[],
  timeoutMs = 180000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolveRun) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try {
        child.kill();
      } catch {
        // ignore
      }
      resolveRun({ code: -1, stdout, stderr: `${stderr}\nProcess timed out` });
    }, timeoutMs);
    child.stdout.on("data", (c) => {
      stdout += c.toString("utf-8");
    });
    child.stderr.on("data", (c) => {
      stderr += c.toString("utf-8");
    });
    child.on("error", (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolveRun({ code: -1, stdout, stderr: String(err) });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolveRun({ code: code ?? -1, stdout, stderr });
    });
  });
}

function parseTimestampSec(raw: string): number | null {
  const clean = raw.trim().replace(",", ".").split(/\s+/)[0] ?? "";
  const parts = clean.split(":");
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    return Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s) ? h * 3600 + m * 60 + s : null;
  }
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    return Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : null;
  }
  return null;
}

function parseSrtOrVtt(content: string): ViteTranscriptSegment[] {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const segments: ViteTranscriptSegment[] = [];
  let i = 0;
  let nextId = 1;
  while (i < lines.length) {
    const line = lines[i]!.trim();
    if (line.includes("-->")) {
      const [lhs, rhs] = line.split("-->");
      const start = parseTimestampSec(lhs ?? "");
      const end = parseTimestampSec(rhs ?? "");
      i += 1;
      const textLines: string[] = [];
      while (i < lines.length && lines[i]!.trim() !== "") {
        const cleaned = lines[i]!.trim().replace(/<[^>]+>/g, "").trim();
        if (cleaned) textLines.push(cleaned);
        i += 1;
      }
      const text = textLines.join(" ").trim();
      if (start !== null && end !== null && end > start && text) {
        segments.push({
          id: nextId++,
          startSec: Number(start.toFixed(3)),
          endSec: Number(end.toFixed(3)),
          text,
        });
      }
    } else {
      i += 1;
    }
  }
  return segments;
}

function parseWhisperJson(content: string): { language: string; segments: ViteTranscriptSegment[] } | null {
  try {
    const raw = JSON.parse(content) as any;
    const language = typeof raw?.language === "string" && raw.language ? raw.language : "auto";
    const arr = Array.isArray(raw?.segments)
      ? raw.segments
      : Array.isArray(raw?.transcription)
        ? raw.transcription
        : null;
    if (!arr) return null;
    const segments: ViteTranscriptSegment[] = [];
    let nextId = 1;
    for (const item of arr) {
      let startSec = Number(item?.startSec ?? item?.start);
      let endSec = Number(item?.endSec ?? item?.end);
      if (!Number.isFinite(startSec) && item?.offsets) {
        startSec = Number(item.offsets.from) / 1000;
        endSec = Number(item.offsets.to) / 1000;
      }
      const text = String(item?.text ?? "").trim();
      if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec || !text) continue;
      const words: ViteTranscriptWord[] = [];
      if (Array.isArray(item?.words)) {
        for (const w of item.words) {
          const ws = Number(w?.startSec ?? w?.start);
          const we = Number(w?.endSec ?? w?.end);
          const wt = String(w?.text ?? w?.word ?? "").trim();
          if (Number.isFinite(ws) && Number.isFinite(we) && wt) {
            words.push({
              startSec: Number(ws.toFixed(3)),
              endSec: Number(we.toFixed(3)),
              text: wt,
            });
          }
        }
      }
      segments.push({
        id: nextId++,
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        text,
        ...(words.length > 0 ? { words } : {}),
      });
    }
    return { language, segments };
  } catch {
    return null;
  }
}

function formatCompactScript(segments: ViteTranscriptSegment[]): string {
  const fmt = (sec: number) => {
    const clamped = Math.max(0, sec);
    const m = Math.floor(clamped / 60);
    const s = clamped - m * 60;
    return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
  };
  return segments.map((seg) => `[${fmt(seg.startSec)}-${fmt(seg.endSec)}] ${seg.text}`).join("\n");
}

async function readBodyText(req: any): Promise<string> {
  const buf = await readBodyBuffer(req);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return decoder.decode(buf).replace(/^\uFEFF/, "");
}

class BodyParseError extends Error {
  errorCode: "INVALID_UTF8_BODY" | "INVALID_JSON_BODY";
  constructor(errorCode: "INVALID_UTF8_BODY" | "INVALID_JSON_BODY", message: string) {
    super(message);
    this.errorCode = errorCode;
  }
}

async function parseJsonBodyStrict(req: any): Promise<Record<string, unknown>> {
  const buf = await readBodyBuffer(req);
  if (buf.length === 0 || buf.toString("ascii").trim() === "") {
    return {};
  }
  let text: string;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    text = decoder.decode(buf).replace(/^\uFEFF/, "");
  } catch (err) {
    throw new BodyParseError(
      "INVALID_UTF8_BODY",
      `请求体不是合法的 UTF-8 编码 (${String(err)})。Windows Git Bash / PowerShell 下直接用 curl 传中文路径可能以 GBK 发送，请改用 UTF-8 文件 (--data-binary @payload.json)、chcp 65001 或 Python/Node 发送 JSON。`,
    );
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch (err) {
    throw new BodyParseError(
      "INVALID_JSON_BODY",
      `请求体 JSON 解析失败: ${String(err)}。若含 Windows 路径请使用双反斜杠 \\\\ 或正斜杠 /。`,
    );
  }
}

function sendJson(res: any, statusCode: number, data: unknown) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version");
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
      command === "media_index_visual" || command === "media_analyze_talking_head"
        ? 600000
        : command === "media_transcribe"
        ? 300000
        : command === "media_ensure_proxy"
          ? 180000
          : command === "render_preview_clip"
            ? 90000
            : command === "media_detect_silences"
              ? 60000
              : command === "render_strip" ||
                  command === "render_frame_at" ||
                  command === "project_apply_patch" ||
                  command === "project_open_file" ||
                  command === "project_create" ||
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
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Protocol-Version");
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

    if (req.method === "GET" && path === "/__bridge/tts/pronunciations") {
      return sendJson(res, 200, loadPronunciationsNode());
    }

    if (req.method === "POST" && path === "/__bridge/tts/pronunciations") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as { entries?: Record<string, string> };
        const saved = savePronunciationsNode(body?.entries ?? {});
        return sendJson(res, 200, saved);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if ((req.method === "GET" || req.method === "POST") && path === "/__bridge/assets/motion-bundle") {
      try {
        const uri =
          req.method === "POST"
            ? String((JSON.parse((await readBodyText(req)) || "{}") as { uri?: string }).uri ?? "")
            : String(u.searchParams.get("uri") ?? "");
        return sendJson(res, 200, readMotionBundleNode(uri));
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "GET" && path === "/__bridge/assets/code-trust") {
      const store = loadTrustedCodeStoreNode();
      return sendJson(res, 200, Object.values(store.entries));
    }

    if (req.method === "POST" && path === "/__bridge/assets/code-trust") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as {
          uri?: string;
          sha256?: string;
          approved?: boolean;
        };
        const bundle = readMotionBundleNode(String(body.uri ?? ""));
        if (bundle.trustLevel !== "community-code") {
          return sendJson(res, 400, { ok: false, error: `Asset ${bundle.uri} does not require code approval` });
        }
        const expected = String(body.sha256 ?? "").trim();
        if (!expected || bundle.entrySha256.toLowerCase() !== expected.toLowerCase()) {
          return sendJson(res, 400, { ok: false, error: "SHA-256 mismatch with entry file on disk" });
        }
        const entry: TrustedCodeEntryNode = {
          uri: bundle.uri,
          sha256: bundle.entrySha256,
          status: body.approved ? "approved" : "rejected",
          updatedAtMs: Date.now(),
          assetName: typeof bundle.manifest.name === "string" ? bundle.manifest.name : bundle.id,
        };
        const store = loadTrustedCodeStoreNode();
        store.entries[bundle.uri] = entry;
        saveTrustedCodeStoreNode(store);
        return sendJson(res, 200, entry);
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

    if (req.method === "POST" && path === "/__bridge/write-file") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          path?: string;
          content?: string;
          overwrite?: boolean;
        };
        const fp = String(body.path ?? "").trim();
        if (!fp) {
          return sendJson(res, 400, { ok: false, error: "目标工程路径不能为空" });
        }
        if (body.overwrite !== true && existsSync(fp)) {
          return sendJson(res, 409, {
            ok: false,
            error: `目标工程文件已存在: ${fp}（如需覆盖请传 overwrite: true）`,
          });
        }
        mkdirSync(dirname(fp), { recursive: true });
        writeFileSync(fp, String(body.content ?? ""), "utf-8");
        return sendJson(res, 200, { ok: true, path: fp });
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

    if (req.method === "POST" && path === "/__bridge/sfx-cache-write") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          cacheKey?: string;
          base64?: string;
        };
        const cacheKey = String(body.cacheKey ?? "").trim();
        if (!cacheKey) {
          return sendJson(res, 400, { ok: false, error: "Missing cacheKey" });
        }
        const dir = join(tmpdir(), "pie-aicut-sfx-cache");
        mkdirSync(dir, { recursive: true });
        const hash = createHash("sha256").update(cacheKey).digest("hex").slice(0, 16);
        const outPath = join(dir, `sfx-${hash}.wav`);
        if (existsSync(outPath)) {
          const st = statSync(outPath);
          if (st.isFile() && st.size > 44) {
            return sendJson(res, 200, { filePath: outPath, bytes: st.size });
          }
        }
        const raw = Buffer.from(String(body.base64 ?? ""), "base64");
        writeFileSync(outPath, raw);
        return sendJson(res, 200, { filePath: outPath, bytes: raw.length });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/check-media-files") {
      try {
        const body = JSON.parse(await readBodyText(req)) as { paths?: string[] };
        const paths = Array.isArray(body.paths) ? body.paths : [];
        const items = paths.map((raw) => {
          const trimmed = String(raw ?? "").trim();
          if (!trimmed) {
            return { raw, resolvedPath: null, exists: false };
          }
          const fp = resolveInputFileRef(trimmed);
          if (fp && existsSync(fp)) {
            try {
              const st = statSync(fp);
              if (st.isFile()) {
                return {
                  raw,
                  resolvedPath: fp,
                  exists: true,
                  mtimeMs: Math.round(st.mtimeMs),
                  sizeBytes: st.size,
                };
              }
            } catch {
              // fall through
            }
          }
          return { raw, resolvedPath: fp || trimmed, exists: false };
        });
        return sendJson(res, 200, items);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "GET" && path === "/__bridge/assets/scan") {
      return sendJson(res, 200, scanInstalledDiskAssetsNode());
    }

    if (req.method === "POST" && path === "/__bridge/assets/install") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          source?: string;
          namespace?: string | null;
          manifest?: Record<string, unknown>;
          downloadUrl?: string | null;
          expectedSha256?: string | null;
        };
        const source = body.source === "official" ? "official" : body.source === "community" ? "community" : null;
        if (!source) {
          return sendJson(res, 400, { ok: false, error: `Invalid asset source: ${String(body.source)}` });
        }
        const manifest = { ...(body.manifest ?? {}) };
        const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
        if (!SAFE_ASSET_SEG.test(id) || id.includes("..")) {
          return sendJson(res, 400, { ok: false, error: `Invalid asset id: ${id}` });
        }
        const ns = typeof body.namespace === "string" && body.namespace.trim() ? body.namespace.trim() : null;
        if (ns && (!SAFE_ASSET_SEG.test(ns) || ns.includes(".."))) {
          return sendJson(res, 400, { ok: false, error: `Invalid namespace: ${ns}` });
        }
        const targetDir = ns
          ? resolve(getLocalAssetsRoot(), source, ns, id)
          : resolve(getLocalAssetsRoot(), source, id);
        mkdirSync(targetDir, { recursive: true });

        const url = (body.downloadUrl ?? (typeof manifest.downloadUrl === "string" ? manifest.downloadUrl : "") ?? "").trim();
        const expected = (body.expectedSha256 ?? (typeof manifest.sha256 === "string" ? manifest.sha256 : "") ?? "").trim();
        if (url) {
          if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)/i.test(url)) {
            return sendJson(res, 400, { ok: false, error: "Only HTTPS or localhost downloadUrl is allowed" });
          }
          const resp = await fetch(url, { signal: AbortSignal.timeout(120000) });
          if (!resp.ok) {
            return sendJson(res, 502, { ok: false, error: `HTTP ${resp.status} downloading ${url}` });
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          if (buf.length > 128 * 1024 * 1024) {
            return sendJson(res, 413, { ok: false, error: "Asset payload exceeds 128 MB limit" });
          }
          const actualHash = createHash("sha256").update(buf).digest("hex");
          if (expected && actualHash.toLowerCase() !== expected.toLowerCase()) {
            return sendJson(res, 400, {
              ok: false,
              error: `SHA-256 mismatch: expected ${expected}, got ${actualHash}`,
            });
          }
          const isZip =
            /\.zip(\?|$)/i.test(url) ||
            (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04);
          if (isZip) {
            let eocd = -1;
            const searchStart = Math.max(0, buf.length - 65557);
            for (let i = buf.length - 22; i >= searchStart; i--) {
              if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
                eocd = i;
                break;
              }
            }
            if (eocd < 0) {
              return sendJson(res, 400, { ok: false, error: "Invalid ZIP archive (missing EOCD)" });
            }
            const entryCount = buf.readUInt16LE(eocd + 10);
            let pos = buf.readUInt32LE(eocd + 16);
            for (let idx = 0; idx < entryCount; idx++) {
              if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
                return sendJson(res, 400, { ok: false, error: "Corrupt ZIP central directory" });
              }
              const method = buf.readUInt16LE(pos + 10);
              const compSize = buf.readUInt32LE(pos + 20);
              const nameLen = buf.readUInt16LE(pos + 28);
              const extraLen = buf.readUInt16LE(pos + 30);
              const commentLen = buf.readUInt16LE(pos + 32);
              const lfhOffset = buf.readUInt32LE(pos + 42);
              const rawName = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
              pos += 46 + nameLen + extraLen + commentLen;
              if (rawName.endsWith("/")) continue;
              const cleanName = rawName.split("/").pop() || rawName;
              if (!SAFE_ASSET_SEG.test(cleanName) || rawName.includes("..")) {
                return sendJson(res, 400, { ok: false, error: `Unsafe ZIP entry: ${rawName}` });
              }
              const lfhNameLen = buf.readUInt16LE(lfhOffset + 26);
              const lfhExtraLen = buf.readUInt16LE(lfhOffset + 28);
              const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
              const slice = buf.subarray(dataStart, dataStart + compSize);
              const payload = method === 0 ? slice : method === 8 ? inflateRawSync(slice) : null;
              if (!payload) {
                return sendJson(res, 400, { ok: false, error: `Unsupported ZIP method ${method}` });
              }
              writeFileSync(join(targetDir, cleanName), payload);
            }
          } else {
            const entryName =
              typeof manifest.entry === "string" && SAFE_ASSET_SEG.test(manifest.entry) && !manifest.entry.includes("..")
                ? manifest.entry
                : "payload.bin";
            writeFileSync(join(targetDir, entryName), buf);
          }
          manifest.sha256 = actualHash;
        }
        writeFileSync(join(targetDir, "asset.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
        const uri = ns ? `asset://${source}/${ns}/${id}` : `asset://${source}/${id}`;
        return sendJson(res, 200, { source, namespace: ns, uri, localPath: targetDir, manifest });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/assets/create-local") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          manifest?: Record<string, unknown>;
          files?: Array<{ name?: string; content?: string; base64?: boolean }>;
        };
        const manifest = { ...(body.manifest ?? {}) };
        const id = typeof manifest.id === "string" ? manifest.id.trim() : "";
        if (!SAFE_ASSET_SEG.test(id) || id.includes("..")) {
          return sendJson(res, 400, { ok: false, error: `Invalid asset id: ${id}` });
        }
        const targetDir = resolve(getLocalAssetsRoot(), "local", id);
        mkdirSync(targetDir, { recursive: true });

        const MAX_LOCAL_FILE_BYTES = 32 * 1024 * 1024;
        for (const f of body.files ?? []) {
          const fname = typeof f.name === "string" ? f.name : "";
          if (!SAFE_ASSET_SEG.test(fname) || fname.includes("..")) {
            return sendJson(res, 400, { ok: false, error: `Invalid asset filename: ${fname}` });
          }
          const rawContent = typeof f.content === "string" ? f.content : "";
          if (f.base64) {
            const buf = Buffer.from(rawContent, "base64");
            if (buf.length > MAX_LOCAL_FILE_BYTES) {
              return sendJson(res, 413, { ok: false, error: `Local asset file ${fname} exceeds 32 MB limit` });
            }
            writeFileSync(join(targetDir, fname), buf);
          } else {
            writeFileSync(join(targetDir, fname), rawContent, "utf-8");
          }
        }

        const digest = createHash("sha256")
          .update(Buffer.from(JSON.stringify(manifest, null, 2), "utf-8"))
          .digest("hex");
        if (manifest.schemaVersion == null) manifest.schemaVersion = 1;
        manifest.sha256 = digest;
        writeFileSync(join(targetDir, "asset.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
        return sendJson(res, 200, {
          source: "local",
          namespace: null,
          uri: `asset://local/${id}`,
          localPath: targetDir,
          manifest,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/assets/delete") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          source?: string;
          id?: string;
          namespace?: string | null;
        };
        const source = body.source ?? "";
        const id = body.id ?? "";
        const ns = typeof body.namespace === "string" && body.namespace.trim() ? body.namespace.trim() : null;
        if (
          !["official", "local", "community"].includes(source) ||
          !SAFE_ASSET_SEG.test(id) ||
          id.includes("..") ||
          (ns && (!SAFE_ASSET_SEG.test(ns) || ns.includes("..")))
        ) {
          return sendJson(res, 400, { ok: false, error: "Invalid asset deletion target" });
        }
        const dir = ns
          ? resolve(getLocalAssetsRoot(), source, ns, id)
          : resolve(getLocalAssetsRoot(), source, id);
        if (existsSync(dir)) {
          rmSync(dir, { recursive: true, force: true });
        }
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "GET" && path === "/__bridge/tts/pronunciations") {
      return sendJson(res, 200, loadPronunciationsNode());
    }

    if (req.method === "POST" && path === "/__bridge/tts/pronunciations") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as { entries?: Record<string, string> };
        const saved = savePronunciationsNode(body?.entries ?? {});
        return sendJson(res, 200, saved);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if ((req.method === "GET" || req.method === "POST") && path === "/__bridge/assets/motion-bundle") {
      try {
        const uri =
          req.method === "POST"
            ? String((JSON.parse((await readBodyText(req)) || "{}") as { uri?: string }).uri ?? "")
            : String(u.searchParams.get("uri") ?? "");
        return sendJson(res, 200, readMotionBundleNode(uri));
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "GET" && path === "/__bridge/assets/code-trust") {
      const store = loadTrustedCodeStoreNode();
      return sendJson(res, 200, Object.values(store.entries));
    }

    if (req.method === "POST" && path === "/__bridge/assets/code-trust") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as {
          uri?: string;
          sha256?: string;
          approved?: boolean;
        };
        const bundle = readMotionBundleNode(String(body.uri ?? ""));
        if (bundle.trustLevel !== "community-code") {
          return sendJson(res, 400, { ok: false, error: `Asset ${bundle.uri} does not require code approval` });
        }
        const expected = String(body.sha256 ?? "").trim();
        if (!expected || bundle.entrySha256.toLowerCase() !== expected.toLowerCase()) {
          return sendJson(res, 400, { ok: false, error: "SHA-256 mismatch with entry file on disk" });
        }
        const entry: TrustedCodeEntryNode = {
          uri: bundle.uri,
          sha256: bundle.entrySha256,
          status: body.approved ? "approved" : "rejected",
          updatedAtMs: Date.now(),
          assetName: typeof bundle.manifest.name === "string" ? bundle.manifest.name : bundle.id,
        };
        const store = loadTrustedCodeStoreNode();
        store.entries[bundle.uri] = entry;
        saveTrustedCodeStoreNode(store);
        return sendJson(res, 200, entry);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/probe-media") {
      try {
        const body = JSON.parse(await readBodyText(req)) as { path?: string };
        const fp = resolveInputFileRef(String(body.path ?? ""));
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
      const fp = resolveInputFileRef(u.searchParams.get("path") ?? "");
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
      streamFileWithByteRange(req, res, fp, mime, "no-store");
      return;
    }

    if (req.method === "POST" && path === "/__bridge/render-audio") {
      try {
        const body = JSON.parse(await readBodyText(req)) as {
          tracks?: AudioSliceTrackDto[];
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
        const fade = Math.max(0, ...(body.tracks ?? []).map(t => t.bgm ? Math.max(0.01, t.bgm.fadeSec ?? 0.35) : 0));
        const candidateTracks = (body.tracks ?? [])
          .map((t) => ({ ...t, file: resolveInputFileRef(t.file) }))
          .filter(
            (t) =>
              t.file &&
              Number(t.bgm?.openGain ?? t.gain ?? 1) > 0.0001 &&
              existsSync(t.file) &&
              t.startSec + (t.speedSegments?.length ? t.durationSec : Math.max(0.05, t.durationSec)) > s0 - fade &&
              t.startSec < s1 + fade,
          );
        const overlapping: typeof candidateTracks = [];
        const envelope: typeof candidateTracks = [];
        for (const tr of candidateTracks) {
          if (await hasAudioStream(tr.file)) {
            envelope.push(tr);
            if (tr.startSec + (tr.speedSegments?.length ? tr.durationSec : Math.max(0.05, tr.durationSec)) > s0 && tr.startSec < s1) {
              overlapping.push(tr);
            }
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
          const speedSegments = Array.isArray(tr.speedSegments) && tr.speedSegments.length ? tr.speedSegments : undefined;
          const winStart = Math.max(s0, tr.startSec);
          const winEnd = Math.min(s1, tr.startSec + (speedSegments ? tr.durationSec : Math.max(0.05, tr.durationSec)));
          const outLen = speedSegments ? winEnd - winStart : Math.max(0.05, winEnd - winStart);
          const rawRate = Number(tr.playbackRate ?? 1);
          const rate = Number.isFinite(rawRate) ? Math.max(0.05, Math.min(16, rawRate)) : 1;
          const srcStart = Math.max(0, Number(tr.bgm?.sourceOffsetSec ?? tr.sourceOffsetSec ?? 0)) +
            (speedSegments ? 0 : Math.max(0, winStart - tr.startSec) * rate);
          const srcLen = Math.max(0.05, outLen * rate);
          const delayMs = Math.round(Math.max(0, winStart - s0) * 1000);
          const gain = Math.max(0, Math.min(2, Number(tr.gain ?? 1)));
          if (tr.bgm && tr.bgm.loopBgm !== false) ffArgs.push("-stream_loop", "-1");
          if (srcStart > 0) {
            ffArgs.push("-ss", srcStart.toFixed(8));
          }
          ffArgs.push("-i", tr.file);
          const input = `[${inIdx}:a]aformat=sample_rates=${sr}:channel_layouts=mono`;
          const retimeLabel = `speed${inIdx}`;
          if (speedSegments) {
            filters.push(...buildSpeedAudioFilters(input, retimeLabel, sr, speedSegments,
              winStart - tr.startSec, winEnd - tr.startSec));
          }
          const chain = speedSegments ? [`[${retimeLabel}]anull`] : [
            input,
            `atrim=duration=${srcLen.toFixed(3)}`,
            "asetpts=PTS-STARTPTS",
            ...buildAtempoFilters(rate),
            `atrim=duration=${outLen.toFixed(3)}`,
            "asetpts=PTS-STARTPTS",
          ];
          if (tr.kind === "video") {
            const fadeSec = Math.min(Math.max(0, Number(tr.audioFadeSec ?? 0.03)), outLen * 0.45);
            if (fadeSec >= 0.005) {
              const fadeOutStart = Math.max(0, outLen - fadeSec);
              chain.push(`afade=t=in:st=0:d=${fadeSec.toFixed(3)}`);
              chain.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeSec.toFixed(3)}`);
            }
          }
          chain.push(tr.bgm ? bgmFilter(tr.bgm, envelope, winStart) : `volume=${gain.toFixed(3)}`, `adelay=${delayMs}|${delayMs}`);
          filters.push(`${chain.join(",")}[t${inIdx}]`);
          mixInputs.push(`[t${inIdx}]`);
          activeTracks.push(tr.id);
        });
        filters.push(`${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]`);
        const filterPath = outPath + ".filters";
        writeFileSync(filterPath, filters.join(";"), "utf8");
        ffArgs.push("-filter_complex_script", filterPath, "-map", "[out]", "-t", dur.toFixed(3), "-c:a", "pcm_s16le", outPath);
        const run = await runFfmpeg(ffArgs).finally(() => rmSync(filterPath, { force: true }));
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
          tracks?: AudioSliceTrackDto[];
          config?: AudioMixConfig;
          rule?: Partial<AudioBalanceRule>;
        };
        const out: TrackAudioQcResultDto[] = [];
        const inspected = new Map<string, number>();
        for (const rawTr of body.tracks ?? []) {
          const tr = { ...rawTr, file: resolveInputFileRef(rawTr.file) };
          const key = `${tr.kind === "video"}:${tr.file}`;
          const previous = inspected.get(key);
          if (previous !== undefined) {
            out.push({ ...out[previous]!, id: tr.id, kind: tr.kind });
            continue;
          }
          inspected.set(key, out.length);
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
          ]).catch((error) => ({ code: 1, stderr: String(error) }));
          if (run.code !== 0) {
            out.push({ id: tr.id, kind: tr.kind, file: tr.file, exists: true, metrics: null,
              whistles: [], silences: [], warnings: [`音频解码失败: ${run.stderr.slice(-300)}`] });
            continue;
          }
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
        if (!body.config) return sendJson(res, 200, out);
        const measured = await measureWebMix(out, body.config, body.rule, {
          tempo: buildAtempoFilters,
          speed: buildSpeedAudioFilters,
          run: async (args, graph, outputs) => {
            const script = join(getInspectScratchDir(), `mix-qc-${Date.now()}-${Math.random()}.filters`);
            writeFileSync(script, graph, "utf8");
            return runFfmpeg([...args, "-filter_complex_script", script, ...outputs.flatMap(o => ["-map", o]), "-f", "null", "-"])
              .finally(() => rmSync(script, { force: true }));
          },
        });
        return sendJson(res, 200, measured);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/detect-silences") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as {
          path?: string;
          thresholdDb?: number;
          minSilenceSec?: number;
          keepPaddingSec?: number;
        };
        const fp = resolveInputFileRef(String(body.path ?? ""));
        if (!fp || !existsSync(fp) || !statSync(fp).isFile()) {
          return sendJson(res, 400, { ok: false, error: `Media file not found: ${fp}` });
        }
        const thresholdDb = Math.max(-70, Math.min(-5, Number(body.thresholdDb ?? -38)));
        const minSilenceSec = Math.max(0.15, Math.min(10, Number(body.minSilenceSec ?? 0.45)));
        const keepPaddingSec = Math.max(0, Math.min(0.4, Number(body.keepPaddingSec ?? 0.1)));
        const probed = await probeMediaFile(fp);
        const durationSec = Number((probed.durationSec ?? 0).toFixed(3));
        const run = await runFfmpeg([
          "-i",
          fp,
          "-vn",
          "-af",
          `silencedetect=noise=${thresholdDb.toFixed(1)}dB:d=${minSilenceSec.toFixed(3)}`,
          "-f",
          "null",
          "-",
        ]);
        const rawSilences: Array<{ startSec: number; endSec: number }> = [];
        let pendingStart: number | null = null;
        for (const line of run.stderr.split(/\r?\n/)) {
          const mStart = line.match(/silence_start:\s*([\d.]+)/);
          if (mStart) {
            pendingStart = Number(mStart[1]);
          }
          const mEnd = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
          if (mEnd) {
            const endSec = Number(mEnd[1]);
            const durSec = Number(mEnd[2]);
            const startSec = pendingStart !== null ? pendingStart : Math.max(0, endSec - durSec);
            pendingStart = null;
            if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec) {
              rawSilences.push({ startSec, endSec });
            }
          }
        }
        if (pendingStart !== null && durationSec > pendingStart + minSilenceSec) {
          rawSilences.push({ startSec: pendingStart, endSec: durationSec });
        }

        const silences = rawSilences
          .map((s) => {
            const trimStart = s.startSec + keepPaddingSec;
            const trimEnd = s.endSec - keepPaddingSec;
            if (trimEnd <= trimStart + 0.02) return null;
            return {
              startSec: Number(trimStart.toFixed(3)),
              endSec: Number(trimEnd.toFixed(3)),
              durationSec: Number((trimEnd - trimStart).toFixed(3)),
            };
          })
          .filter((x): x is { startSec: number; endSec: number; durationSec: number } => x !== null);

        const speechSegments: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
        let cursor = 0;
        for (const sil of silences) {
          if (sil.startSec > cursor + 0.05) {
            speechSegments.push({
              startSec: Number(cursor.toFixed(3)),
              endSec: Number(sil.startSec.toFixed(3)),
              durationSec: Number((sil.startSec - cursor).toFixed(3)),
            });
          }
          cursor = Math.max(cursor, sil.endSec);
        }
        if (durationSec > cursor + 0.05) {
          speechSegments.push({
            startSec: Number(cursor.toFixed(3)),
            endSec: Number(durationSec.toFixed(3)),
            durationSec: Number((durationSec - cursor).toFixed(3)),
          });
        }

        const totalSilence = silences.reduce((acc, s) => acc + s.durationSec, 0);
        const keptSpeechSec = Number(Math.max(0, durationSec - totalSilence).toFixed(3));
        const trimRatio = durationSec > 0.01 ? Number((totalSilence / durationSec).toFixed(3)) : 0;
        return sendJson(res, 200, {
          durationSec,
          sampleRate: 16000,
          silences,
          speechSegments,
          keptSpeechSec,
          trimRatio,
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "POST" && path === "/__bridge/ensure-proxy") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as { path?: string };
        const fp = resolveInputFileRef(String(body.path ?? ""));
        if (!fp || !existsSync(fp) || !statSync(fp).isFile()) {
          return sendJson(res, 400, { ok: false, error: `Video file not found: ${fp}` });
        }
        const st = statSync(fp);
        const hash = createHash("sha1")
          .update(`${fp}|${st.size}|${Math.floor(st.mtimeMs)}`)
          .digest("hex")
          .slice(0, 12);
        const stem = basename(fp, extname(fp)).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "video";
        const proxyDir = join(tmpdir(), "pie-aicut-proxies");
        mkdirSync(proxyDir, { recursive: true });
        const proxyPath = join(proxyDir, `${stem}_${hash}_720p_av.mp4`);
        if (existsSync(proxyPath) && statSync(proxyPath).size > 4096) {
          return sendJson(res, 200, { sourcePath: fp, proxyPath, cached: true });
        }
        const run = await runFfmpeg([
          "-y",
          "-i",
          fp,
          "-map",
          "0:v:0",
          "-map",
          "0:a:0?",
          "-vf",
          "scale=-2:min(720\\,ih)",
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "26",
          "-g",
          "15",
          "-keyint_min",
          "15",
          "-sc_threshold",
          "0",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-b:a",
          "128k",
          "-ac",
          "2",
          "-movflags",
          "+faststart",
          proxyPath,
        ]);
        if (run.code !== 0 || !existsSync(proxyPath)) {
          return sendJson(res, 500, { ok: false, error: `Proxy encode failed: ${run.stderr.slice(-400)}` });
        }
        return sendJson(res, 200, { sourcePath: fp, proxyPath, cached: false });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    if (req.method === "GET" && path === "/__bridge/probe-asr") {
      try {
        let fasterWhisperAvailable = false;
        let pythonBin: string | null = null;
        for (const [bin, prefixArgs] of [
          ["python", []],
          ["py", ["-3"]],
          ["python3", []],
        ] as Array<[string, string[]]>) {
          const r = await runProcess(
            bin,
            [
              ...prefixArgs,
              "-c",
              "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('faster_whisper') else 1)",
            ],
            5000,
          );
          if (r.code === 0) {
            fasterWhisperAvailable = true;
            pythonBin = prefixArgs.length > 0 ? `${bin} ${prefixArgs.join(" ")}` : bin;
            break;
          }
        }
        let whisperCliAvailable = false;
        const wRun = await runProcess("whisper", ["--help"], 5000);
        if (wRun.code === 0) whisperCliAvailable = true;
        const preferredEngine = fasterWhisperAvailable
          ? "faster-whisper"
          : whisperCliAvailable
            ? "whisper-cli"
            : "none";
        return sendJson(res, 200, {
          available: fasterWhisperAvailable || whisperCliAvailable,
          preferredEngine,
          pythonBin,
          fasterWhisperAvailable,
          whisperCliAvailable,
        });
      } catch {
        return sendJson(res, 200, {
          available: false,
          preferredEngine: "none",
          pythonBin: null,
          fasterWhisperAvailable: false,
          whisperCliAvailable: false,
        });
      }
    }

    if (req.method === "POST" && path === "/__bridge/transcribe-media") {
      try {
        const body = JSON.parse((await readBodyText(req)) || "{}") as {
          path?: string;
          subtitlePath?: string;
          language?: string;
          model?: string;
          prompt?: string;
          hotwords?: string[];
          forceTranscribe?: boolean;
        };
        const fp = resolveInputFileRef(String(body.path ?? ""));
        if (!fp || !existsSync(fp) || !statSync(fp).isFile()) {
          return sendJson(res, 400, { ok: false, error: `Media file not found: ${fp}` });
        }
        const force = body.forceTranscribe === true;
        const modelName = (body.model ?? "base").trim() || "base";
        const languageHint = (body.language ?? "").trim();

        const buildResponse = (
          engine: string,
          cached: boolean,
          language: string,
          segments: ViteTranscriptSegment[],
          cachePath?: string,
        ) => {
          const durationSec = segments.length > 0 ? segments[segments.length - 1]!.endSec : 0;
          return {
            ok: true,
            path: fp,
            engine,
            cached,
            language,
            durationSec,
            segmentCount: segments.length,
            segments,
            compactScript: formatCompactScript(segments),
            ...(cachePath ? { cachePath } : {}),
          };
        };

        // 1. Explicit subtitlePath or sibling sidecar (.srt / .vtt / .whisper.json / .transcript.json)
        if (!force) {
          const candidates: string[] = [];
          if (body.subtitlePath && existsSync(body.subtitlePath)) {
            candidates.push(body.subtitlePath);
          } else {
            const dir = dirname(fp);
            const stem = basename(fp, extname(fp));
            for (const suffix of [".srt", ".vtt", ".whisper.json", ".transcript.json", ".json"]) {
              const p = join(dir, `${stem}${suffix}`);
              if (existsSync(p) && statSync(p).isFile()) candidates.push(p);
            }
          }
          for (const cand of candidates) {
            const rawText = readFileSync(cand, "utf-8");
            const low = cand.toLowerCase();
            if (low.endsWith(".srt") || low.endsWith(".vtt")) {
              const segs = parseSrtOrVtt(rawText);
              if (segs.length > 0) {
                return sendJson(
                  res,
                  200,
                  buildResponse(low.endsWith(".vtt") ? "sidecar-vtt" : "sidecar-srt", true, languageHint || "auto", segs, cand),
                );
              }
            } else if (low.endsWith(".json")) {
              const parsed = parseWhisperJson(rawText);
              if (parsed && parsed.segments.length > 0) {
                return sendJson(
                  res,
                  200,
                  buildResponse("sidecar-whisper-json", true, languageHint || parsed.language, parsed.segments, cand),
                );
              }
            }
          }
        }

        // 2. Deterministic disk cache
        const st = statSync(fp);
        const terms = (body.hotwords ?? []).map((term) => term.trim()).filter(Boolean).join(", ");
        const initialPrompt = [body.prompt?.trim(), terms].filter(Boolean).join(" ");
        const cacheKey = createHash("sha1")
          .update(`${fp}|${st.size}|${Math.floor(st.mtimeMs)}|${modelName}|${languageHint}`)
          .update(initialPrompt ? `|prompt=${initialPrompt}` : "")
          .digest("hex")
          .slice(0, 16);
        const cacheDir = join(tmpdir(), "pie-aicut-transcripts");
        mkdirSync(cacheDir, { recursive: true });
        const cachePath = join(cacheDir, `${cacheKey}.json`);
        if (!force && existsSync(cachePath)) {
          const cachedObj = JSON.parse(readFileSync(cachePath, "utf-8")) as any;
          if (Array.isArray(cachedObj?.segments)) {
            return sendJson(res, 200, { ...cachedObj, cached: true, cachePath });
          }
        }

        // 3. Local faster-whisper Python fallback
        const pyScript = `
import json, sys
media_path, model_name, lang = sys.argv[1], sys.argv[2], sys.argv[3]
from faster_whisper import WhisperModel
model = WhisperModel(model_name, device="auto", compute_type="int8")
segs_iter, info = model.transcribe(media_path, language=(lang if lang and lang != "auto" else None), initial_prompt=sys.argv[4] or None, word_timestamps=True, vad_filter=True)
out = []
for idx, s in enumerate(segs_iter, 1):
    words = [{"startSec": round(w.start, 3), "endSec": round(w.end, 3), "text": (w.word or "").strip()} for w in (s.words or []) if (w.word or "").strip()]
    out.append({"id": idx, "startSec": round(s.start, 3), "endSec": round(s.end, 3), "text": (s.text or "").strip(), "words": words})
print(json.dumps({"language": getattr(info, "language", lang or "auto"), "segments": out}, ensure_ascii=True))
`.trim();
        for (const [bin, prefixArgs] of [
          ["python", []],
          ["python3", []],
          ["py", ["-3"]],
        ] as Array<[string, string[]]>) {
          const pyRun = await runProcess(bin, [...prefixArgs, "-c", pyScript, fp, modelName, languageHint, initialPrompt], 280000);
          if (pyRun.code === 0 && pyRun.stdout.trim()) {
            const parsed = parseWhisperJson(pyRun.stdout.trim());
            if (parsed && parsed.segments.length > 0) {
              const payload = buildResponse(`faster-whisper:${modelName}`, false, parsed.language, parsed.segments, cachePath);
              writeFileSync(cachePath, JSON.stringify(payload, null, 2), "utf-8");
              return sendJson(res, 200, payload);
            }
          }
        }

        // 4. Local whisper CLI fallback
        const cliDir = join(cacheDir, `cli_${cacheKey}`);
        mkdirSync(cliDir, { recursive: true });
        const cliArgs = [fp, "--model", modelName, "--output_format", "json", "--output_dir", cliDir];
        if (languageHint && languageHint !== "auto") cliArgs.push("--language", languageHint);
        if (initialPrompt) cliArgs.push(`--initial_prompt=${initialPrompt}`);
        const cliRun = await runProcess("whisper", cliArgs, 280000);
        if (cliRun.code === 0) {
          const jsonFile = join(cliDir, `${basename(fp, extname(fp))}.json`);
          if (existsSync(jsonFile)) {
            const parsed = parseWhisperJson(readFileSync(jsonFile, "utf-8"));
            if (parsed && parsed.segments.length > 0) {
              const payload = buildResponse(`whisper-cli:${modelName}`, false, parsed.language, parsed.segments, cachePath);
              writeFileSync(cachePath, JSON.stringify(payload, null, 2), "utf-8");
              return sendJson(res, 200, payload);
            }
          }
        }

        return sendJson(res, 400, {
          ok: false,
          error:
            "未检测到同目录 .srt/.vtt/.whisper.json 字幕文件，且本机未安装 faster-whisper 或 whisper CLI。请先在素材同目录放置同名 .srt 字幕，或运行 `pip install faster-whisper` 后重试。",
        });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    // Standard MCP JSON-RPC 2.0 endpoint
    if (req.method === "POST" && path === "/mcp") {
      let rpc: any;
      try {
        rpc = JSON.parse(await readBodyText(req));
      } catch (err) {
        const isUtf8Err = err instanceof TypeError;
        return sendJson(res, 400, {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: isUtf8Err
              ? `Invalid UTF-8 body (${String(err)})。Windows Git Bash / PowerShell 下含中文路径请使用 UTF-8 编码（--data-binary @payload.json / Python / Node）。`
              : `Invalid JSON: ${String(err)}（Windows 路径请使用双反斜杠 \\\\ 或正斜杠 /）`,
          },
        });
      }
      const id = rpc.id ?? null;
      const method = rpc.method ?? "";
      const params = rpc.params ?? {};
      const structuredMcp = supportsStructuredMcp(req.headers?.["mcp-protocol-version"]);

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
            protocolVersion: negotiateMcpVersion(params.protocolVersion),
            capabilities: { tools: {} },
            serverInfo: { name: "pie-aicut", version: "1.0.0" },
          },
        });
      }
      if (method === "tools/list") {
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: { tools: structuredMcp ? MCP_TOOLS_SCHEMA.map(withMcpOutputSchema) : MCP_TOOLS_SCHEMA },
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
        return sendJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: mcpResult(toolName, reply.data, structuredMcp),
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
      const section = u.searchParams.get("section");
      const part = section === "ranges"
        ? readFileSync(resolve(import.meta.dirname, "../../docs/AGENT_NUMERIC_RANGES.md"), "utf-8")
        : contractSection(md, section);
      if (part === undefined) return sendJson(res, 400, { error: "Unknown contract section" });
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end(part);
      return;
    }
    if (req.method === "GET" && path === "/api/health") {
      const rawRefresh = u.searchParams.get("refresh") ?? "";
      const refresh = rawRefresh === "1" || rawRefresh.toLowerCase() === "true" || rawRefresh.toLowerCase() === "yes";
      const reply = await dispatchToBrowser("studio_health", refresh ? { refresh: true } : {});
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
    const parsePostBody = async (): Promise<Record<string, unknown> | null> => {
      try {
        return await parseJsonBodyStrict(req);
      } catch (err) {
        if (err instanceof BodyParseError) {
          sendJson(res, 400, { ok: false, errorCode: err.errorCode, error: err.message });
          return null;
        }
        sendJson(res, 400, { ok: false, errorCode: "INVALID_JSON_BODY", error: String(err) });
        return null;
      }
    };
    if (req.method === "POST" && path === "/api/project/patch") {
      const body = await parsePostBody();
      if (!body) return;
      const reply = await dispatchToBrowser("project_apply_patch", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path.startsWith("/api/review/notes/") && path.endsWith("/resolve")) {
      const noteId = path
        .slice("/api/review/notes/".length, -"/resolve".length)
        .replace(/^\/+|\/+$/g, "");
      const body = await parsePostBody();
      if (!body) return;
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
    if (req.method === "GET" && path === "/api/assets/trust") {
      const store = loadTrustedCodeStoreNode();
      const installed = scanInstalledDiskAssetsNode();
      const codeAssets = installed
        .filter((a) => a.manifest?.trustLevel === "community-code")
        .map((a) => {
          try {
            const b = readMotionBundleNode(a.uri);
            return {
              uri: b.uri,
              name: typeof b.manifest.name === "string" ? b.manifest.name : b.id,
              trustLevel: b.trustLevel,
              entryName: b.entryName,
              entrySha256: b.entrySha256,
              codeApproved: b.codeApproved,
              trustStatus: b.trustStatus,
            };
          } catch (err) {
            return {
              uri: a.uri,
              trustLevel: "community-code",
              codeApproved: false,
              trustStatus: "error",
              error: String(err),
            };
          }
        });
      return sendJson(res, 200, {
        ok: true,
        trustedEntries: Object.values(store.entries),
        codeAssets,
      });
    }
    if (req.method === "POST" && path === "/api/assets/install") {
      const body = await parsePostBody();
      if (!body) return;
      const reply = await dispatchToBrowser("assets_install", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/assets/local") {
      const body = await parsePostBody();
      if (!body) return;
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
      const body = await parsePostBody();
      if (!body) return;
      const reply = await dispatchToBrowser("project_open_file", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (req.method === "POST" && path === "/api/project/create") {
      const body = await parsePostBody();
      if (!body) return;
      const reply = await dispatchToBrowser("project_create", body);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/probe") {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : { ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}) };
      if (!p) return;
      const reply = await dispatchToBrowser("media_probe", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/silences") {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : {
              ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}),
              ...(u.searchParams.has("thresholdDb") ? { thresholdDb: Number(u.searchParams.get("thresholdDb")) } : {}),
              ...(u.searchParams.has("minSilenceSec") ? { minSilenceSec: Number(u.searchParams.get("minSilenceSec")) } : {}),
              ...(u.searchParams.has("keepPaddingSec") ? { keepPaddingSec: Number(u.searchParams.get("keepPaddingSec")) } : {}),
            };
      if (!p) return;
      const reply = await dispatchToBrowser("media_detect_silences", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/transcribe") {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : {
              ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}),
              ...(u.searchParams.get("subtitlePath") ? { subtitlePath: u.searchParams.get("subtitlePath") } : {}),
              ...(u.searchParams.get("language") ? { language: u.searchParams.get("language") } : {}),
              ...(u.searchParams.get("model") ? { model: u.searchParams.get("model") } : {}),
              ...(u.searchParams.get("prompt") ? { prompt: u.searchParams.get("prompt") } : {}),
              ...(u.searchParams.has("hotwords") ? { hotwords: u.searchParams.get("hotwords")!.split(",") } : {}),
              ...(u.searchParams.get("forceTranscribe") === "true" ? { forceTranscribe: true } : {}),
            };
      if (!p) return;
      const reply = await dispatchToBrowser("media_transcribe", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/visual-index") {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : {
              ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}),
              ...(u.searchParams.get("profile") ? { profile: u.searchParams.get("profile") } : {}),
              ...(u.searchParams.has("windowSec")
                ? { windowSec: Number(u.searchParams.get("windowSec")) }
                : {}),
              ...(u.searchParams.has("maxWindows")
                ? { maxWindows: Number(u.searchParams.get("maxWindows")) }
                : {}),
              ...(u.searchParams.get("force") === "true" ? { force: true } : {}),
            };
      if (!p) return;
      const reply = await dispatchToBrowser("media_index_visual", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if (
      (req.method === "GET" || req.method === "POST") &&
      path === "/api/media/analyze-talking-head"
    ) {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : {
              ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}),
              ...(u.searchParams.get("subtitlePath")
                ? { subtitlePath: u.searchParams.get("subtitlePath") }
                : {}),
              ...(u.searchParams.get("language") ? { language: u.searchParams.get("language") } : {}),
              ...(u.searchParams.get("asrModel") ? { asrModel: u.searchParams.get("asrModel") } : {}),
              ...(u.searchParams.get("prompt") ? { prompt: u.searchParams.get("prompt") } : {}),
              ...(u.searchParams.has("hotwords") ? { hotwords: u.searchParams.get("hotwords")!.split(",") } : {}),
              ...(u.searchParams.get("includeVisual") === "false"
                ? { includeVisual: false }
                : u.searchParams.get("includeVisual") === "true"
                  ? { includeVisual: true }
                  : {}),
              ...(u.searchParams.has("windowSec")
                ? { windowSec: Number(u.searchParams.get("windowSec")) }
                : {}),
              ...(u.searchParams.has("maxWindows")
                ? { maxWindows: Number(u.searchParams.get("maxWindows")) }
                : {}),
              ...(u.searchParams.has("thresholdDb")
                ? { thresholdDb: Number(u.searchParams.get("thresholdDb")) }
                : {}),
              ...(u.searchParams.has("minSilenceSec")
                ? { minSilenceSec: Number(u.searchParams.get("minSilenceSec")) }
                : {}),
              ...(u.searchParams.get("force") === "true" ? { force: true } : {}),
            };
      if (!p) return;
      const reply = await dispatchToBrowser("media_analyze_talking_head", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/media/proxy") {
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : { ...(u.searchParams.get("path") ? { path: u.searchParams.get("path") } : {}) };
      if (!p) return;
      const reply = await dispatchToBrowser("media_ensure_proxy", p);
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
      const p =
        req.method === "POST"
          ? await parsePostBody()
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
      if (!p) return;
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
      const p =
        req.method === "POST"
          ? await parsePostBody()
          : {
              startSec: Number(u.searchParams.get("start") ?? 0),
              endSec: Number(u.searchParams.get("end") ?? Number(u.searchParams.get("start") ?? 0) + 5),
              ...(u.searchParams.has("sampleRate") ? { sampleRate: Number(u.searchParams.get("sampleRate")) } : {}),
            };
      if (!p) return;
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
      for (const key of ["minBgmUnderVoiceDb", "maxSfxOverVoiceDb"]) {
        if (u.searchParams.has(key)) p[key] = Number(u.searchParams.get(key));
      }
      const reply = await dispatchToBrowser("audio_qc_check", p);
      return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
    }
    if ((req.method === "GET" || req.method === "POST") && path === "/api/tts/pronunciations") {
      if (req.method === "POST") {
        const p = await parsePostBody();
        if (!p) return;
        if (p.action == null) p.action = "merge";
        const reply = await dispatchToBrowser("tts_pronunciations", p);
        return sendJson(res, reply.ok ? 200 : 400, reply.ok ? reply.data : reply);
      }
      const p: Record<string, unknown> = { action: "get" };
      const scope = u.searchParams.get("scope");
      if (scope) p.scope = scope;
      const reply = await dispatchToBrowser("tts_pronunciations", p);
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
  plugins: [
    react(),
    tailwindcss(),
    serveExamplesPlugin(),
    serveLocalAssetStorePlugin(),
    terrariumTileCachePlugin(),
    agentBridgePreviewPlugin(),
  ],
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
