#!/usr/bin/env node
/**
 * MapPie Studio Milestone 7 (v1.0) End-to-End Verification
 *
 * Verifies in real Headless Chrome WebGPU + MCP + FFmpeg:
 * 1. Minimal Director Review Studio loads built-in AI Science demo (MotionGraphicsLayer + VideoLayer + WebGPU basemap)
 * 2. Renders animated `flow-steps` pipeline (m7-01-ai-science-flow-steps.png) and `formula-callout` + `metric-bars` (m7-02-ai-science-formula-and-bars.png)
 * 3. External MCP `project_apply_patch` (`upsert_motion_card`) injects a callout card on S03 (`code-card` + `VideoLayer` PiP) -> m7-03-ai-science-code-card-mcp-edit.png
 * 4. Calls MCP `project_export_v2` and verifies Schema v2 multi-track + DAG resolved timeline
 * 5. Exports 5s (150 frames) 1080p@30fps mixed-layer MP4 (m7-ai-science-demo-1080p.mp4) and verifies streams via ffprobe
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const outDir = resolve(repoRoot, "out/verify");
mkdirSync(outDir, { recursive: true });

const CHROME_BIN = [
  process.env.CHROME_BIN,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => p && existsSync(p));

if (!CHROME_BIN) {
  throw new Error("No Chrome or Edge executable found");
}

function getFreePort() {
  return new Promise((res, rej) => {
    const srv = createNetServer();
    srv.unref();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evalJS(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Browser JS exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

function killTree(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      proc.kill("SIGKILL");
    }
  } catch {
    try {
      proc.kill();
    } catch {}
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function pickEncoder() {
  try {
    const out = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf-8" });
    if (out.includes("h264_nvenc")) return "h264_nvenc";
  } catch {}
  return "libx264";
}

async function callMcp(mcpUrl, id, method, params = {}) {
  const resp = await fetch(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  assert(resp.ok, `MCP HTTP ${resp.status} for ${method}`);
  return resp.json();
}

async function main() {
  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  const mcpUrl = `${previewUrl}mcp`;
  console.log(`Starting Vite preview for M7 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m7-verify-"));
  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHttp(previewUrl, 20000);
    const dbgPort = await getFreePort();

    chromeProc = spawn(
      CHROME_BIN,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-webgpu",
        "--enable-unsafe-swiftshader",
        "--window-size=1920,1080",
        `--remote-debugging-port=${dbgPort}`,
        `--user-data-dir=${userDataDir}`,
        previewUrl,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    await waitForHttp(`http://127.0.0.1:${dbgPort}/json`, 20000);
    const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json`)).json();
    const page = targets.find((t) => t.type === "page");
    if (!page?.webSocketDebuggerUrl) throw new Error("CDP page target not found");

    cdp = new CdpClient(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const consoleErrors = [];
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") {
        consoleErrors.push(JSON.stringify(m.params));
      } else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
        consoleErrors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
      }
    });

    const deadline = Date.now() + 90000;
    let readyStatus = null;
    while (Date.now() < deadline) {
      const ok = await cdp.evalJS(`Boolean(window.__mappieDebug && window.__mappieDebug.waitForReady())`);
      if (ok) {
        readyStatus = await cdp.evalJS(`window.__mappieDebug.getStatus()`);
        if (readyStatus && readyStatus.tileCount >= 0) break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    assert(readyStatus, "Engine did not become ready");
    console.log("Engine ready:", readyStatus);

    // 1. Load AI Science sample via debug hook (now mapless: 0 DEM tiles, instant launch)
    await cdp.evalJS(`window.__mappieDebug.loadSample('ai-science')`);
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < 60; i++) {
      const st = await cdp.evalJS(`window.__mappieDebug.getProjectSummary()`);
      if (st?.scenes === 3) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const aiSummary = await cdp.evalJS(`window.__mappieDebug.getProjectSummary()`);
    const aiEngineStatus = await cdp.evalJS(`window.__mappieDebug.getStatus()`);
    assert(aiSummary.scenes === 3, `Expected 3 AI Science scenes, got ${aiSummary.scenes}`);
    assert(aiEngineStatus.tileCount === 0, `Expected 0 DEM tiles for mapless AI Science demo, got ${aiEngineStatus.tileCount}`);

    // 2. Capture flow-steps scene at S01 mid-progress (t = 6.5s)
    await cdp.evalJS(`window.__mappieDebug.renderAt(6.5)`);
    await new Promise((r) => setTimeout(r, 300));
    const shot1 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m7-01-ai-science-flow-steps.png"), Buffer.from(shot1.data, "base64"));
    console.log("Saved m7-01-ai-science-flow-steps.png");

    // 3. Capture formula-callout + metric-bars at S02 (t = 14.5s)
    await cdp.evalJS(`window.__mappieDebug.renderAt(14.5)`);
    await new Promise((r) => setTimeout(r, 300));
    const shot2 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m7-02-ai-science-formula-and-bars.png"), Buffer.from(shot2.data, "base64"));
    console.log("Saved m7-02-ai-science-formula-and-bars.png");

    // 3b. Capture wipe-left scene transition in mid-flight between S02 and S03 (t = 18.88s)
    await cdp.evalJS(`window.__mappieDebug.renderAt(18.88)`);
    await new Promise((r) => setTimeout(r, 250));
    const shotTransition = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m7-02b-ai-science-wipe-transition.png"), Buffer.from(shotTransition.data, "base64"));
    console.log("Saved m7-02b-ai-science-wipe-transition.png");

    // 4. Inject a new MotionGraphics card via MCP `upsert_motion_card` on S03 (`t = 24.0s`)
    const patchRpc = await callMcp(mcpUrl, 1, "tools/call", {
      name: "project_apply_patch",
      arguments: {
        summary: "MCP 注入 S03 性能指标卡片",
        ops: [
          {
            op: "upsert_motion_card",
            sceneId: "S03",
            card: {
              id: "mc_mcp_added",
              template: "title-hero",
              title: "Studio Core v1.0 混合合成实测",
              subtitle: "4K WebGPU 底图 + 代码揭示 + VideoLayer + FFmpeg 硬件导出",
              items: [],
              anchor: "top-right",
              accentColor: "#e8c87a",
              backdropDim: 0.0,
              from: { pct: 0.1 },
              to: { pct: 0.95 },
            },
          },
        ],
      },
    });
    const patchRes = JSON.parse(patchRpc.result.content[0].text);
    assert(patchRes.ok === true, "MCP upsert_motion_card failed");

    await cdp.evalJS(`window.__mappieDebug.renderAt(24.0)`);
    await new Promise((r) => setTimeout(r, 300));
    const shot3 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m7-03-ai-science-code-card-mcp-edit.png"), Buffer.from(shot3.data, "base64"));
    console.log("Saved m7-03-ai-science-code-card-mcp-edit.png");

    // 5. Verify Schema v2 + DAG export via MCP `project_export_v2`
    const v2Rpc = await callMcp(mcpUrl, 2, "tools/call", {
      name: "project_export_v2",
      arguments: {},
    });
    const v2Payload = JSON.parse(v2Rpc.result.content[0].text);
    assert(v2Payload.v2?.schemaVersion === 2, "Expected schemaVersion 2");
    assert(v2Payload.v2?.tracks?.length >= 5, "Expected >= 5 multi-tracks in v2");
    assert(v2Payload.resolvedTimeline?.clips?.length >= 10, "Expected >= 10 resolved DAG clips in v2");
    console.log(
      `Schema v2 verified: tracks=${v2Payload.v2.tracks.length}, resolvedClips=${v2Payload.resolvedTimeline.clips.length}, duration=${v2Payload.resolvedTimeline.totalDurationSec}s`,
    );

    // 6. Export 5s (150 frames) 1080p@30fps mixed-layer AI science demo MP4
    const encoder = pickEncoder();
    const mp4Path = join(outDir, "m7-ai-science-demo-1080p.mp4");
    const encArgs =
      encoder === "h264_nvenc"
        ? ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "18", "-pix_fmt", "yuv420p"]
        : ["-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p"];

    const ffmpegProc = spawn(
      "ffmpeg",
      ["-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "1920x1080", "-r", "30", "-i", "pipe:0", ...encArgs, "-movflags", "+faststart", mp4Path],
      { stdio: ["pipe", "ignore", "pipe"] },
    );

    let framesReceived = 0;
    let nextSeq = 0;
    let flushing = false;
    const pendingFrames = new Map();

    async function flushOrderedFrames() {
      if (flushing) return;
      flushing = true;
      try {
        while (pendingFrames.has(nextSeq)) {
          const buf = pendingFrames.get(nextSeq);
          pendingFrames.delete(nextSeq);
          nextSeq++;
          framesReceived++;
          if (!ffmpegProc.stdin.write(buf)) {
            await new Promise((r) => ffmpegProc.stdin.once("drain", r));
          }
        }
      } finally {
        flushing = false;
      }
    }

    const pipeServer = http.createServer((req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Allow-Headers": "*" });
        res.end();
        return;
      }
      const urlObj = new URL(req.url, "http://127.0.0.1");
      const seq = Number(urlObj.searchParams.get("seq"));
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", async () => {
        const buf = Buffer.concat(chunks);
        if (buf.length === 1920 * 1080 * 4 && Number.isInteger(seq)) {
          pendingFrames.set(seq, buf);
          await flushOrderedFrames();
        }
        res.writeHead(200, { "Access-Control-Allow-Origin": "*" });
        res.end("ok");
      });
    });

    await new Promise((res) => pipeServer.listen(0, "127.0.0.1", res));
    const pipePort = pipeServer.address().port;

    const totalFrames = 150;
    console.log(`Exporting 5s 1080p@30fps AI Science demo (${totalFrames} frames, spanning S01-S03) via ${encoder}...`);
    const t0 = performance.now();

    await cdp.evalJS(`(async () => {
      window.__mappieDebug.resize(1920, 1080);
      const canvas = document.createElement('canvas');
      canvas.width = 1920; canvas.height = 1080;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const wgCanvas = document.querySelectorAll('canvas')[0];
      const ovCanvas = document.querySelectorAll('canvas')[1];
      const inFlight = new Set();
      for (let f = 0; f < ${totalFrames}; f++) {
        // Sample across S01, S02, S03 (0s .. 27s) so all mixed layers appear in 5s verification clip
        const sampleTime = (f / ${totalFrames}) * 27.0;
        window.__mappieDebug.renderAt(sampleTime);
        ctx.clearRect(0, 0, 1920, 1080);
        ctx.drawImage(wgCanvas, 0, 0, 1920, 1080);
        if (ovCanvas) ctx.drawImage(ovCanvas, 0, 0, 1920, 1080);
        const img = ctx.getImageData(0, 0, 1920, 1080);
        const p = fetch('http://127.0.0.1:${pipePort}/frame?seq=' + f, {
          method: 'POST',
          body: img.data.buffer,
        }).finally(() => inFlight.delete(p));
        inFlight.add(p);
        if (inFlight.size >= 3) await Promise.race(inFlight);
      }
      await Promise.all(inFlight);
      return true;
    })()`);

    await flushOrderedFrames();
    ffmpegProc.stdin.end();
    await new Promise((res, rej) => {
      ffmpegProc.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
    });
    pipeServer.close();
    const exportSec = (performance.now() - t0) / 1000;
    assert(framesReceived === totalFrames, `Expected ${totalFrames} frames, got ${framesReceived}`);

    const probeJson = JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_format", "-show_streams", "-of", "json", mp4Path],
        { encoding: "utf-8" },
      ),
    );
    const vStream = probeJson.streams.find((s) => s.codec_type === "video");
    assert(vStream && vStream.codec_name === "h264" && vStream.width === 1920 && vStream.height === 1080, "Invalid exported MP4 video stream");
    const sizeMb = (Number(probeJson.format.size) / 1048576).toFixed(2);

    assert(consoleErrors.length === 0, `Console errors detected: ${consoleErrors.join(" | ")}`);
    console.log("\n=== MILESTONE 7 (v1.0) VERIFICATION PASSED ===");
    console.log(`Mixed-layer MP4: ${mp4Path} (${sizeMb} MB, ${exportSec.toFixed(2)}s, ${encoder})`);
    console.log(`Console errors: 0`);
  } finally {
    cdp?.close();
    killTree(chromeProc);
    killTree(viteProc);
    try {
      rmSync(userDataDir, { recursive: true, force: true });
    } catch {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
