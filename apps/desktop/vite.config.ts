import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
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
      "Render the real WebGPU frame at timeSec as PNG. If noteId has a regionBox, overlays a crisp dashed box for visual inspection.",
    inputSchema: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
        noteId: { type: "string" },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
        width: { type: "integer", default: 1280 },
      },
      required: ["timeSec"],
    },
  },
  {
    name: "render_strip",
    description:
      "Render a 2-column storyboard contact sheet PNG across [startSec, endSec] to inspect motion and transitions.",
    inputSchema: {
      type: "object",
      properties: {
        startSec: { type: "number" },
        endSec: { type: "number" },
        count: { type: "integer", default: 4 },
        aspect: { type: "string", enum: ["16:9", "9:16"] },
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
];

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
    return new Promise((resolveReply) => {
      const timer = setTimeout(() => {
        waiters.delete(requestId);
        resolveReply({ ok: false, data: null, error: "Timed out waiting for browser Studio tab" });
      }, 15000);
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
