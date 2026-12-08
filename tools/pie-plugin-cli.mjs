#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const STARTER_DIR = path.join(REPO_ROOT, "templates", "plugin-starter");

function printHelp() {
  console.log(`Pie AICut Community Plugin CLI

Usage:
  node tools/pie-plugin-cli.mjs init <targetDir> [--lang node|python] [--id <id>] [--name <name>]
  node tools/pie-plugin-cli.mjs verify <pluginDir>
  node tools/pie-plugin-cli.mjs pack <pluginDir> [--out <zipPath>] [--download-url <url>]

Examples:
  pnpm plugin:init ../my-plugin --lang node --id my-plugin --name "My Plugin"
  pnpm plugin:verify ../my-plugin
  pnpm plugin:pack ../my-plugin --out ../my-plugin.zip
`);
}

function parseFlags(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = "true";
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function sanitizePluginId(raw) {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");
  if (!cleaned || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleaned)) {
    throw new Error(`Invalid plugin id "${raw}". Use [a-z0-9][a-z0-9_-]*`);
  }
  return cleaned;
}

function getPlatformAliases() {
  const os = process.platform;
  const arch = process.arch;
  if (os === "win32") {
    return arch === "arm64"
      ? ["windows-aarch64", "windows-arm64", "windows-x86_64", "windows-x64", "win32-x64"]
      : ["windows-x86_64", "windows-x64", "win32-x64"];
  }
  if (os === "darwin") {
    return arch === "arm64"
      ? ["darwin-aarch64", "macos-arm64", "macos-aarch64"]
      : ["darwin-x86_64", "macos-x64", "macos-x86_64"];
  }
  return arch === "arm64"
    ? ["linux-aarch64", "linux-arm64"]
    : ["linux-x86_64", "linux-x64"];
}

function resolveEntrypointSpec(manifest) {
  if (typeof manifest.entrypoint === "string" && manifest.entrypoint.trim()) {
    return {
      entrypoint: manifest.entrypoint.trim(),
      runtime: typeof manifest.runtime === "string" ? manifest.runtime.trim() : "",
    };
  }
  const platforms = manifest.platforms;
  if (platforms && typeof platforms === "object" && !Array.isArray(platforms)) {
    const keys = [...getPlatformAliases(), "any", "noarch"];
    for (const k of keys) {
      const p = platforms[k];
      if (p && typeof p.entrypoint === "string" && p.entrypoint.trim()) {
        return {
          entrypoint: p.entrypoint.trim(),
          runtime:
            (typeof p.runtime === "string" && p.runtime.trim()) ||
            (typeof manifest.runtime === "string" ? manifest.runtime.trim() : ""),
        };
      }
    }
    const vals = Object.values(platforms);
    if (vals.length === 1 && vals[0] && typeof vals[0].entrypoint === "string") {
      return {
        entrypoint: vals[0].entrypoint.trim(),
        runtime:
          (typeof vals[0].runtime === "string" && vals[0].runtime.trim()) ||
          (typeof manifest.runtime === "string" ? manifest.runtime.trim() : ""),
      };
    }
  }
  throw new Error("plugin.json must define a valid entrypoint for this platform or under platforms.any");
}

function loadAndValidateManifest(pluginDir) {
  const pjPath = path.join(pluginDir, "plugin.json");
  if (!fs.existsSync(pjPath)) {
    throw new Error(`Missing plugin.json in ${pluginDir}`);
  }
  const manifest = JSON.parse(fs.readFileSync(pjPath, "utf8"));
  if (manifest.schemaVersion !== 1) {
    throw new Error("plugin.json schemaVersion must be 1");
  }
  if (typeof manifest.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(manifest.id)) {
    throw new Error(`Invalid manifest.id: ${manifest.id}`);
  }
  if (typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+/.test(manifest.version.trim())) {
    throw new Error(`Invalid semver manifest.version: ${manifest.version}`);
  }
  const spec = resolveEntrypointSpec(manifest);
  const relSafe = spec.entrypoint.replace(/\\/g, "/").replace(/^\/+/, "");
  if (relSafe.includes("..")) {
    throw new Error(`Unsafe entrypoint path: ${spec.entrypoint}`);
  }
  const entryAbs = path.join(pluginDir, relSafe);
  if (!fs.existsSync(entryAbs) || !fs.statSync(entryAbs).isFile()) {
    throw new Error(`Entrypoint file does not exist: ${entryAbs}`);
  }

  const tools = Array.isArray(manifest.agentTools) ? manifest.agentTools : [];
  for (const t of tools) {
    if (!t || typeof t.name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(t.name)) {
      throw new Error(`Invalid agentTool name: ${JSON.stringify(t?.name)}`);
    }
    if (t.endpoint !== undefined && t.endpoint !== null) {
      if (
        typeof t.endpoint !== "string" ||
        !t.endpoint.startsWith("/api/") ||
        t.endpoint.includes("..") ||
        /\s/.test(t.endpoint)
      ) {
        throw new Error(`Unsafe agentTool endpoint for "${t.name}": ${t.endpoint}`);
      }
    }
  }

  return { manifest, entryRel: relSafe, entryAbs, runtimeHint: spec.runtime };
}

function resolveRuntimeSpawn(entryAbs, runtimeHint) {
  const hint = (runtimeHint || "").toLowerCase();
  const ext = path.extname(entryAbs).toLowerCase();
  if (hint === "node" || [".mjs", ".js", ".cjs"].includes(ext)) {
    return { command: process.execPath, prefixArgs: [entryAbs] };
  }
  if (hint === "python" || ext === ".py") {
    const candidates =
      process.platform === "win32"
        ? [
            { command: "python", check: ["--version"], prefixArgs: [entryAbs] },
            { command: "python3", check: ["--version"], prefixArgs: [entryAbs] },
            { command: "py", check: ["-3", "--version"], prefixArgs: ["-3", entryAbs] },
          ]
        : [
            { command: "python3", check: ["--version"], prefixArgs: [entryAbs] },
            { command: "python", check: ["--version"], prefixArgs: [entryAbs] },
          ];
    for (const c of candidates) {
      const probe = spawnSync(c.command, c.check, { stdio: "ignore", windowsHide: true });
      if (probe.status === 0) {
        return { command: c.command, prefixArgs: c.prefixArgs };
      }
    }
    throw new Error("Python 3 interpreter not found on PATH (tried python3 / python / py -3)");
  }
  if (process.platform === "win32" && (ext === ".cmd" || ext === ".bat")) {
    return { command: "cmd.exe", prefixArgs: ["/C", entryAbs] };
  }
  if (process.platform !== "win32" && ext === ".sh") {
    return { command: "sh", prefixArgs: [entryAbs] };
  }
  return { command: entryAbs, prefixArgs: [] };
}

function cmdInit(argv) {
  const { positionals, flags } = parseFlags(argv);
  const targetArg = positionals[0];
  if (!targetArg) {
    throw new Error("init requires <targetDir>");
  }
  const targetDir = path.resolve(targetArg);
  const lang = (flags.lang || "node").toLowerCase();
  if (lang !== "node" && lang !== "python") {
    throw new Error(`Unsupported --lang "${lang}". Use "node" or "python".`);
  }

  const destManifest = path.join(targetDir, "plugin.json");
  if (fs.existsSync(destManifest)) {
    throw new Error(`Target already contains plugin.json: ${destManifest}`);
  }

  const pluginId = sanitizePluginId(flags.id || path.basename(targetDir));
  const pluginName = (flags.name || pluginId).trim();
  const portHash =
    crypto.createHash("sha256").update(pluginId).digest().readUInt16BE(0) % 400;
  const defaultPort = 17500 + portHash;

  fs.mkdirSync(targetDir, { recursive: true });
  const srcDir = lang === "python" ? path.join(STARTER_DIR, "python-example") : STARTER_DIR;

  const filesToCopy =
    lang === "python" ? ["plugin.json", "server.py"] : ["plugin.json", "server.mjs", "README.md"];

  for (const rel of filesToCopy) {
    const srcFile = path.join(srcDir, rel);
    if (!fs.existsSync(srcFile)) continue;
    fs.copyFileSync(srcFile, path.join(targetDir, rel));
  }

  const manifest = JSON.parse(fs.readFileSync(destManifest, "utf8"));
  manifest.id = pluginId;
  manifest.name = pluginName;
  manifest.nameZh = pluginName;
  manifest.protocol = {
    ...(manifest.protocol || { transport: "http-json+sse", apiVersion: "1.0" }),
    defaultPort,
  };
  fs.writeFileSync(destManifest, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  console.log(`Initialized ${lang} plugin "${pluginId}" at ${targetDir}`);
  console.log("Next:");
  console.log(`  node tools/pie-plugin-cli.mjs verify "${targetArg}"`);
  console.log(`  node tools/pie-plugin-cli.mjs pack "${targetArg}"`);
}

function getFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function synthesizeArgsFromSchema(schema) {
  if (!schema || typeof schema !== "object") return {};
  const props = schema.properties;
  if (!props || typeof props !== "object") return {};
  const out = {};
  for (const [k, rawProp] of Object.entries(props)) {
    const prop = rawProp || {};
    if (prop.default !== undefined) {
      out[k] = prop.default;
      continue;
    }
    if (prop.type === "string") {
      out[k] = k.toLowerCase().includes("title")
        ? "Intro"
        : "这是一段用于插件自检的中文旁白测试文案。";
    } else if (prop.type === "number" || prop.type === "integer") {
      out[k] = 1;
    } else if (prop.type === "boolean") {
      out[k] = true;
    } else if (prop.type === "array") {
      if (prop.items && prop.items.type === "object") {
        out[k] = [synthesizeArgsFromSchema(prop.items)];
      } else {
        out[k] = ["sample"];
      }
    } else if (prop.type === "object") {
      out[k] = synthesizeArgsFromSchema(prop);
    }
  }
  return out;
}

async function cmdVerify(argv) {
  const { positionals } = parseFlags(argv);
  const pluginDir = path.resolve(positionals[0] || ".");
  const { manifest, entryAbs, runtimeHint } = loadAndValidateManifest(pluginDir);
  const port = await getFreeLoopbackPort();
  const token = crypto.randomBytes(16).toString("hex");
  const { command, prefixArgs } = resolveRuntimeSpawn(entryAbs, runtimeHint);

  let logs = "";
  const child = spawn(
    command,
    [
      ...prefixArgs,
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--token",
      token,
      "--parent-pid",
      String(process.pid),
      "--runtime-root",
      pluginDir,
    ],
    {
      cwd: pluginDir,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  child.stdout?.on("data", (d) => {
    logs += d.toString("utf8");
  });
  child.stderr?.on("data", (d) => {
    logs += d.toString("utf8");
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // 1. Poll /api/health
    let health = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`Plugin exited early (${child.exitCode}). Logs:\n${logs}`);
      }
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          health = await res.json();
          break;
        }
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!health || health.ok !== true) {
      throw new Error(`Health check failed or returned ok != true. Logs:\n${logs}`);
    }
    console.log(`[PASS] GET /api/health -> state=${health.state ?? "?"}`);

    // 2. Auth enforcement on /api/tools
    const unauth = await fetch(`${baseUrl}/api/tools`);
    if (unauth.status !== 401) {
      throw new Error(`Expected 401 without Bearer token on /api/tools, got ${unauth.status}`);
    }
    console.log("[PASS] GET /api/tools (no token) -> 401 Unauthorized");

    // 3. Authenticated /api/tools discovery
    const authHdr = { Authorization: `Bearer ${token}` };
    const toolsRes = await fetch(`${baseUrl}/api/tools`, { headers: authHdr });
    if (!toolsRes.ok) {
      throw new Error(`GET /api/tools failed with HTTP ${toolsRes.status}`);
    }
    const toolsDoc = await toolsRes.json();
    const liveTools = Array.isArray(toolsDoc) ? toolsDoc : toolsDoc.tools;
    if (!Array.isArray(liveTools)) {
      throw new Error("GET /api/tools must return { tools: [...] } or [...]");
    }
    console.log(`[PASS] GET /api/tools -> ${liveTools.length} tool(s)`);

    // 4. Smoke-call first tool
    const targetTool = liveTools[0] || manifest.agentTools?.[0];
    if (targetTool) {
      const sampleArgs = synthesizeArgsFromSchema(targetTool.inputSchema);
      const endpoint = targetTool.endpoint || "/api/tools/call";
      const method = (targetTool.method || "POST").toUpperCase();
      const bodyPayload = targetTool.endpoint
        ? sampleArgs
        : { name: targetTool.name, arguments: sampleArgs };

      const callRes = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          ...authHdr,
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
        },
        body: method === "POST" ? JSON.stringify(bodyPayload) : undefined,
      });
      if (!callRes.ok) {
        throw new Error(
          `Tool invocation failed (${callRes.status}): ${await callRes.text()}`,
        );
      }
      const callJson = await callRes.json();
      if (callJson && callJson.ok === false) {
        throw new Error(`Tool "${targetTool.name}" returned ok:false -> ${JSON.stringify(callJson)}`);
      }
      console.log(
        `[PASS] Call "${targetTool.name}" -> mcpName="plugin__${manifest.id.toLowerCase().replace(/-/g, "_")}__${targetTool.name}"`,
      );
    }

    // 5. Graceful /api/shutdown
    const exitPromise = new Promise((resolve) => {
      child.once("exit", (code) => resolve(code));
    });
    const shutRes = await fetch(`${baseUrl}/api/shutdown`, {
      method: "POST",
      headers: { ...authHdr, "Content-Type": "application/json" },
      body: "{}",
    });
    if (!shutRes.ok) {
      throw new Error(`POST /api/shutdown failed (${shutRes.status})`);
    }
    const exitCode = await Promise.race([
      exitPromise,
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 3500)),
    ]);
    if (exitCode === "timeout") {
      throw new Error("Plugin did not exit within 3.5s after POST /api/shutdown");
    }
    console.log(`[PASS] POST /api/shutdown -> clean exit (${exitCode})`);
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
  }
}

// IEEE 802.3 CRC-32 table for standard Deflate ZIP generation
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const { archivePath, data, mode } of entries) {
    const nameBuf = Buffer.from(archivePath, "utf8");
    const rawCrc = crc32(data);
    const compressed = zlib.deflateRawSync(data);
    const flags = 0x0800; // UTF-8 filename

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(8, 8); // Deflate
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(rawCrc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cd = Buffer.alloc(46);
    const extAttrs = (((mode ?? 0o644) & 0o777) << 16) >>> 0;
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); // UNIX attributes compatible
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(rawCrc, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(extAttrs, 38);
    cd.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, compressed);
    cdParts.push(cd, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function collectPackFiles(pluginDir, pluginId) {
  const skipNames = new Set([
    "node_modules",
    ".git",
    ".hg",
    ".svn",
    "__pycache__",
    ".pytest_cache",
    ".DS_Store",
    "dist",
    "Thumbs.db",
  ]);
  const skipPythonExample = path.resolve(pluginDir) === path.resolve(STARTER_DIR);
  const files = [];

  function walk(curDir, relPrefix) {
    const dirents = fs.readdirSync(curDir, { withFileTypes: true });
    dirents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of dirents) {
      if (skipNames.has(ent.name)) continue;
      if (skipPythonExample && ent.name === "python-example") continue;
      const abs = path.join(curDir, ent.name);
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(abs, rel);
      } else if (ent.isFile()) {
        const lower = ent.name.toLowerCase();
        if (lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
          continue;
        }
        const stat = fs.statSync(abs);
        files.push({
          archivePath: `${pluginId}/${rel}`,
          data: fs.readFileSync(abs),
          mode: stat.mode & 0o777,
        });
      }
    }
  }

  walk(pluginDir, "");
  return files;
}

function cmdPack(argv) {
  const { positionals, flags } = parseFlags(argv);
  const pluginDir = path.resolve(positionals[0] || ".");
  const { manifest, entryRel } = loadAndValidateManifest(pluginDir);

  const defaultOut = path.resolve(pluginDir, "..", `${manifest.id}-${manifest.version}.zip`);
  const outPath = path.resolve(flags.out || defaultOut);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const entries = collectPackFiles(pluginDir, manifest.id);
  const zipBuf = buildZipBuffer(entries);
  fs.writeFileSync(outPath, zipBuf);

  const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
  const downloadUrl =
    flags["download-url"] ||
    `https://example.com/releases/${manifest.id}-${manifest.version}.zip`;

  const registryEntry = {
    ...manifest,
    platforms: {
      any: {
        entrypoint: entryRel,
        runtime: manifest.platforms?.any?.runtime || manifest.runtime || undefined,
        archiveFormat: "zip",
        archiveUrl: downloadUrl,
        sha256,
        sizeBytes: zipBuf.length,
      },
    },
  };

  console.log(`[PACKED] ${outPath}`);
  console.log(`Files:   ${entries.length}`);
  console.log(`Size:    ${zipBuf.length} bytes`);
  console.log(`SHA-256: ${sha256}`);
  console.log("\nCommunity registry snippet (plugins.index.json):");
  console.log(JSON.stringify({ schemaVersion: 1, plugins: [registryEntry] }, null, 2));
}

async function main() {
  let argv = process.argv.slice(2);
  if (argv[0] === "--") argv = argv.slice(1);
  const cmd = argv[0];
  const rest = argv.slice(1);

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }
  if (cmd === "init") {
    cmdInit(rest);
  } else if (cmd === "verify") {
    await cmdVerify(rest);
  } else if (cmd === "pack") {
    cmdPack(rest);
  } else {
    throw new Error(`Unknown command "${cmd}". Expected init, verify, or pack.`);
  }
}

main().catch((err) => {
  console.error(`[pie-plugin-cli] Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
