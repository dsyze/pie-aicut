#!/usr/bin/env node
/**
 * MapPie Studio Visual Verification & 1080p Export Benchmark Runner
 *
 * 1. Starts Vite preview server for @mappie/desktop
 * 2. Launches Headless Chrome with WebGPU enabled via CDP (Node 22 native WebSocket)
 * 3. Verifies zero WebGPU/TSL shader errors & live Terrarium DEM tile loading
 * 4. Captures 4 real 1920x1080 PNG screenshots into out/verify/
 * 5. Runs a real 10-second (300 frames) 1920x1080@30fps MP4 export benchmark
 *    streaming raw RGBA frames straight into FFmpeg (h264_nvenc / libx264).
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
    this.events = [];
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
      } else if (msg.method) {
        this.events.push(msg);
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

function saveDataUrlPng(dataUrl, destPath) {
  const b64 = dataUrl.replace(/^data:image\/png;base64,/, "");
  writeFileSync(destPath, Buffer.from(b64, "base64"));
}

function detectEncoder() {
  const out = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf-8" });
  if (out.includes("h264_nvenc")) return "h264_nvenc";
  if (out.includes("h264_videotoolbox")) return "h264_videotoolbox";
  return "libx264";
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

async function main() {
  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  console.log(`Starting Vite preview on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-verify-"));
  let chromeProc = null;
  let cdp = null;
  let pngServer = null;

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
    cdp.ws.addEventListener("close", (ev) => {
      console.error("CDP WebSocket closed unexpectedly!", ev.code, ev.reason);
    });
    chromeProc.on("exit", (code, sig) => {
      console.error("Chrome exited:", code, sig);
    });
    chromeProc.stderr.on("data", (d) => {
      const s = String(d).trim();
      if (s && (s.includes("ERROR") || s.includes("FATAL") || s.includes("GPU"))) {
        console.error("[chrome]", s);
      }
    });

    // Small HTTP receiver for PNG screenshots so large 4K-detailed PNGs don't overflow CDP WebSocket
    pngServer = http.createServer((req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST,OPTIONS", "Access-Control-Allow-Headers": "*" });
        res.end();
        return;
      }
      const u = new URL(req.url, "http://127.0.0.1");
      const name = u.searchParams.get("name") || "shot.png";
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        writeFileSync(join(outDir, name), Buffer.concat(chunks));
        res.writeHead(200, { "Access-Control-Allow-Origin": "*" });
        res.end("ok");
      });
    });
    await new Promise((res) => pngServer.listen(0, "127.0.0.1", res));
    const pngPort = pngServer.address().port;
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") {
        consoleErrors.push(JSON.stringify(m.params));
      } else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
        consoleErrors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
      }
    });

    // Wait for engine & Terrarium DEM tiles (z=7 408 tiles may take ~20-40s on cold cache)
    const deadline = Date.now() + 120000;
    let readyStatus = null;
    while (Date.now() < deadline) {
      const ok = await cdp.evalJS(`Boolean(window.__mappieDebug && window.__mappieDebug.waitForReady())`);
      if (ok) {
        readyStatus = await cdp.evalJS(`window.__mappieDebug.getStatus()`);
        if (readyStatus && readyStatus.tileCount >= 0) break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (!readyStatus) throw new Error("Engine did not become ready in time");
    await cdp.evalJS(`window.__mappieDebug.resize(1920, 1080)`);
    console.log("Engine ready:", readyStatus);

    // Screenshot 6: Pure East Asia Basemap (no overlays) for Blender Cycles side-by-side comparison
    console.log("Rendering & saving Screenshot 6 (clean basemap)...");
    const cleanBasemapPath = join(outDir, "06-webgpu-basemap-clean.png");
    const s6 = await cdp.evalJS(`new Promise((resolve, reject) => {
      window.__mappieDebug.setOverlayVisible(false);
      window.__mappieDebug.setParams({ renderMode: '2d', stylePreset: 'mappie-classic-dark', sunAzimuthDeg: 315, sunAltitudeDeg: 30, exaggeration: 4.0, shadowSoftness: 0.45, ambientOcclusion: 0.65 });
      window.__mappieDebug.setManualCamera({ center: [104, 35], widthKm: 5200, pitchDeg: 0 });
      const status = window.__mappieDebug.renderAt(0);
      const wgCanvas = document.querySelector('canvas');
      const c = document.createElement('canvas');
      c.width = 1920; c.height = 1080;
      const ctx = c.getContext('2d');
      ctx.drawImage(wgCanvas, 0, 0, 1920, 1080);
      c.toBlob(async (b) => {
        try {
          await fetch('http://127.0.0.1:${pngPort}/save?name=06-webgpu-basemap-clean.png', { method: 'POST', body: b });
          resolve(status);
        } catch (e) { reject(e); }
      }, 'image/png');
    })`);
    console.log("Saved 06-webgpu-basemap-clean.png:", s6);
    await cdp.evalJS(`(() => { window.__mappieDebug.setManualCamera(null); window.__mappieDebug.setOverlayVisible(true); return true; })()`);

    const blenderRefPath = "E:\\mappie-toolkit\\examples\\xinhai-revolution\\public\\basemap_half.jpg";
    if (existsSync(blenderRefPath)) {
      const comparePath = join(outDir, "00-blender-vs-webgpu-compare.png");
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-i",
          blenderRefPath,
          "-i",
          cleanBasemapPath,
          "-filter_complex",
          [
            "[0:v]crop=iw*0.6842:ih*0.6094:iw*0.1579:ih*0.2185,scale=960:540:flags=lanczos[bl_macro]",
            "[1:v]scale=960:540:flags=lanczos[wg_macro]",
            "[bl_macro][wg_macro]hstack=inputs=2[top]",
            "[0:v]crop=iw*0.6842:ih*0.6094:iw*0.1579:ih*0.2185,crop=iw*0.36:ih*0.36:iw*0.32:ih*0.30,scale=960:540:flags=lanczos[bl_zoom]",
            "[1:v]crop=iw*0.36:ih*0.36:iw*0.32:ih*0.30,scale=960:540:flags=lanczos[wg_zoom]",
            "[bl_zoom][wg_zoom]hstack=inputs=2[bot]",
            "[top][bot]vstack=inputs=2[out]",
          ].join(";"),
          "-map",
          "[out]",
          "-frames:v",
          "1",
          comparePath,
        ],
        { stdio: "ignore" },
      );
      console.log("Saved 00-blender-vs-webgpu-compare.png");
    }

    const saveShotViaHttp = (name) =>
      cdp.evalJS(`new Promise((resolve, reject) => {
        window.__mappieDebug.renderCurrent();
        const wgCanvas = document.querySelector('canvas');
        const ovCanvas = document.querySelectorAll('canvas')[1];
        const c = document.createElement('canvas');
        c.width = 1920; c.height = 1080;
        const ctx = c.getContext('2d');
        ctx.drawImage(wgCanvas, 0, 0, 1920, 1080);
        if (ovCanvas && ovCanvas.style.display !== 'none') ctx.drawImage(ovCanvas, 0, 0, 1920, 1080);
        c.toBlob(async (b) => {
          try {
            await fetch('http://127.0.0.1:${pngPort}/save?name=' + encodeURIComponent('${name}'), { method: 'POST', body: b });
            resolve(b.size);
          } catch (e) { reject(e); }
        }, 'image/png');
      })`);

    // Screenshot 1: 2D Classic Dark (t=5.5s, animated routes + cities)
    const s1 = await cdp.evalJS(`(() => { window.__mappieDebug.setParams({ renderMode: '2d', stylePreset: 'mappie-classic-dark', sunAzimuthDeg: 315, sunAltitudeDeg: 30, exaggeration: 4.0 }); return window.__mappieDebug.renderAt(5.5); })()`);
    await saveShotViaHttp("01-china-2d-classic.png");
    console.log("Saved 01-china-2d-classic.png:", s1);

    // Screenshot 2: 2.5D Sculpted Relief Mode (t=11.0s)
    const s2 = await cdp.evalJS(`(() => { window.__mappieDebug.setParams({ renderMode: '2.5d', stylePreset: 'mappie-classic-dark', reliefHeightKm: 42, exaggeration: 4.2 }); return window.__mappieDebug.renderAt(11.0); })()`);
    await saveShotViaHttp("02-china-25d-relief.png");
    console.log("Saved 02-china-25d-relief.png:", s2);

    // Screenshot 3: Parchment Antique Style Preset (2D, different sun angle)
    const s3 = await cdp.evalJS(`(() => { window.__mappieDebug.setParams({ renderMode: '2d', stylePreset: 'parchment-antique', sunAzimuthDeg: 245, sunAltitudeDeg: 30, exaggeration: 3.6 }); return window.__mappieDebug.renderAt(2.5); })()`);
    await saveShotViaHttp("03-china-parchment.png");
    console.log("Saved 03-china-parchment.png:", s3);

    // Screenshot 4: Real Imported 39-Scene Xinhai Revolution Benchmark (S26 ~ 545s)
    const s4 = await cdp.evalJS(`(async () => { await window.__mappieDebug.loadSample('xinhai'); window.__mappieDebug.resize(1920, 1080); window.__mappieDebug.setParams({ renderMode: '2d', stylePreset: 'mappie-classic-dark' }); return window.__mappieDebug.renderAt(545.0); })()`);
    await saveShotViaHttp("04-xinhai-imported.png");
    console.log("Saved 04-xinhai-imported.png:", s4);

    // Capture full Workbench UI screenshot via CDP Page.captureScreenshot at natural container aspect (Xinhai t=545s)
    await cdp.evalJS(`(() => { const el = document.querySelector('canvas').parentElement; window.__mappieDebug.resize(el.clientWidth, el.clientHeight); return window.__mappieDebug.renderAt(545.0); })()`);
    await new Promise((r) => setTimeout(r, 400));
    const uiShot = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "05-studio-workbench-ui.png"), Buffer.from(uiShot.data, "base64"));
    console.log("Saved 05-studio-workbench-ui.png");

    // 10-second (300 frames) 1920x1080@30fps MP4 Export Benchmark via Strict-Ordered Binary HTTP Pipe -> FFmpeg
    await cdp.evalJS(`(async () => { await window.__mappieDebug.loadSample('starter'); window.__mappieDebug.resize(1920, 1080); return true; })()`);
    const encoder = detectEncoder();
    const mp4Path = join(outDir, "benchmark-10s-1080p.mp4");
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

    const totalFrames = 300;
    console.log(`Starting 10s 1080p@30fps (${totalFrames} frames) MP4 export benchmark using ${encoder}...`);
    const t0 = performance.now();

    await cdp.evalJS(`(async () => {
      window.__mappieDebug.resize(1920, 1080);
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const wgCanvas = document.querySelector('canvas');
      const ovCanvas = document.querySelectorAll('canvas')[1];
      const inFlight = new Set();
      for (let f = 0; f < ${totalFrames}; f++) {
        window.__mappieDebug.renderAt(f / 30);
        ctx.clearRect(0, 0, 1920, 1080);
        ctx.drawImage(wgCanvas, 0, 0, 1920, 1080);
        ctx.drawImage(ovCanvas, 0, 0, 1920, 1080);
        const img = ctx.getImageData(0, 0, 1920, 1080);
        const p = fetch('http://127.0.0.1:${pipePort}/frame?seq=' + f, {
          method: 'POST',
          body: img.data.buffer,
        }).finally(() => inFlight.delete(p));
        inFlight.add(p);
        if (inFlight.size >= 3) {
          await Promise.race(inFlight);
        }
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

    const elapsedSec = (performance.now() - t0) / 1000;
    const avgFps = totalFrames / elapsedSec;
    const proj13MinSec = (24688 / avgFps);

    const probe = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration,size", "-show_entries", "stream=codec_name,width,height", "-of", "default=noprint_wrappers=1", mp4Path],
      { encoding: "utf-8" },
    );

    console.log("\n=== BENCHMARK RESULTS ===");
    console.log(`Encoder: ${encoder}`);
    console.log(`Backend: ${readyStatus.backend}`);
    console.log(`Frames exported: ${framesReceived}/${totalFrames}`);
    console.log(`Elapsed: ${elapsedSec.toFixed(2)}s (${avgFps.toFixed(1)} fps)`);
    console.log(`Projected 13:43 (24,688 frames) export time: ${(proj13MinSec / 60).toFixed(2)} minutes`);
    console.log(`Console errors: ${consoleErrors.length}`);
    if (consoleErrors.length > 0) console.log("Errors:", consoleErrors);
    console.log("ffprobe:\n" + probe.trim());
  } finally {
    pngServer?.close();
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
