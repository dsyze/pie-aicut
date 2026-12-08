#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseCliArgs(argv) {
  const args = {
    host: "127.0.0.1",
    port: 17440,
    token: "",
    parentPid: 0,
    bridgeFile: "",
    runtimeRoot: __dirname,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === "--host" && next) {
      args.host = next;
      i += 1;
    } else if (key === "--port" && next) {
      const p = Number(next);
      if (Number.isInteger(p) && p > 0) args.port = p;
      i += 1;
    } else if (key === "--token" && next !== undefined) {
      args.token = next;
      i += 1;
    } else if (key === "--parent-pid" && next) {
      const pid = Number(next);
      if (Number.isInteger(pid) && pid > 0) args.parentPid = pid;
      i += 1;
    } else if (key === "--bridge-file" && next) {
      args.bridgeFile = next;
      i += 1;
    } else if (key === "--runtime-root" && next) {
      args.runtimeRoot = next;
      i += 1;
    }
  }
  return args;
}

function loadManifest() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, "plugin.json"), "utf8");
    return JSON.parse(raw);
  } catch {
    return {
      id: "hello-community-plugin",
      version: "0.1.0",
      agentTools: [],
    };
  }
}

const config = parseCliArgs(process.argv.slice(2));
const manifest = loadManifest();
const startedAtMs = Date.now();
const sseClients = new Set();

function runEchoScriptStats(args) {
  const text = typeof args?.text === "string" ? args.text.trim() : "";
  if (!text) {
    return { ok: false, error: "text must be a non-empty string" };
  }
  const rate =
    typeof args?.charsPerSec === "number" && args.charsPerSec > 0
      ? args.charsPerSec
      : 4.2;

  const cjkMatches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? [];
  const englishWords = text
    .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const sentences = text
    .split(/[。！？!?.；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const cjkCount = cjkMatches.length;
  const wordCount = englishWords.length;
  const estimatedSpeechSec = Number((cjkCount / rate + wordCount / 2.5).toFixed(2));

  return {
    ok: true,
    pluginId: manifest.id,
    cjkChars: cjkCount,
    englishWords: wordCount,
    sentenceCount: sentences.length,
    totalChars: text.length,
    estimatedSpeechSec,
  };
}

function formatMmSs(totalSec) {
  const s = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function runGenerateChapterMarkers(args) {
  const segments = Array.isArray(args?.segments) ? args.segments : [];
  const normalized = segments
    .filter((seg) => seg && typeof seg.startSec === "number" && typeof seg.title === "string")
    .map((seg) => ({
      title: seg.title.trim() || "Untitled",
      startSec: Math.max(0, Number(seg.startSec)),
      timecode: formatMmSs(seg.startSec),
    }))
    .sort((a, b) => a.startSec - b.startSec);

  const lines = normalized.map((c) => `${c.timecode} ${c.title}`);
  return {
    ok: true,
    pluginId: manifest.id,
    count: normalized.length,
    chapters: normalized,
    formattedText: lines.join("\n"),
  };
}

function dispatchTool(name, args) {
  switch (name) {
    case "echo_script_stats":
      return { status: 200, body: runEchoScriptStats(args) };
    case "generate_chapter_markers":
      return { status: 200, body: runGenerateChapterMarkers(args) };
    default:
      return {
        status: 404,
        body: { ok: false, error: `Unknown plugin tool: ${name}` },
      };
  }
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 8 * 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function isAuthorized(req) {
  if (!config.token) return true;
  const auth = req.headers.authorization || "";
  return auth === `Bearer ${config.token}`;
}

function shutdownGracefully() {
  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // ignore
    }
  }
  sseClients.clear();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1000).unref();
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || "/", `http://${config.host}:${config.port}`);
  const pathname = urlObj.pathname;
  const method = (req.method || "GET").toUpperCase();

  if (method === "GET" && pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      pluginId: manifest.id,
      version: manifest.version,
      state: "idle",
      uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
      runtimeRoot: config.runtimeRoot,
    });
    return;
  }

  if (!isAuthorized(req)) {
    sendJson(res, 401, { ok: false, error: "Unauthorized" });
    return;
  }

  if (method === "GET" && pathname === "/api/tools") {
    sendJson(res, 200, {
      ok: true,
      tools: Array.isArray(manifest.agentTools) ? manifest.agentTools : [],
    });
    return;
  }

  if (method === "POST" && pathname === "/api/tools/call") {
    try {
      const payload = await readJsonBody(req);
      const toolName = typeof payload.name === "string" ? payload.name.trim() : "";
      const result = dispatchTool(toolName, payload.arguments ?? {});
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: String(err) });
    }
    return;
  }

  if (method === "POST" && pathname.startsWith("/api/tools/")) {
    const toolName = pathname.slice("/api/tools/".length).trim();
    try {
      const payload = await readJsonBody(req);
      const result = dispatchTool(toolName, payload);
      sendJson(res, result.status, result.body);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: String(err) });
    }
    return;
  }

  if (method === "GET" && pathname === "/api/events/stream") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: status\ndata: ${JSON.stringify({ state: "idle" })}\n\n`);
    sseClients.add(res);
    req.on("close", () => {
      sseClients.delete(res);
    });
    return;
  }

  if (method === "POST" && pathname === "/api/shutdown") {
    sendJson(res, 200, { ok: true, shuttingDown: true });
    setTimeout(shutdownGracefully, 30);
    return;
  }

  sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${method} ${pathname}` });
});

if (config.parentPid > 1) {
  setInterval(() => {
    try {
      process.kill(config.parentPid, 0);
    } catch {
      shutdownGracefully();
    }
  }, 1500).unref();
}

const sseHeartbeat = setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(": keepalive\n\n");
    } catch {
      sseClients.delete(client);
    }
  }
}, 15000);
sseHeartbeat.unref();

server.listen(config.port, config.host, () => {
  process.stdout.write(
    `[pie-plugin] ${manifest.id} listening on http://${config.host}:${config.port}\n`,
  );
});
