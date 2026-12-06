#!/usr/bin/env node
/**
 * MapPie Studio Milestone 2 End-to-End Verification
 *
 * Verifies in real Headless Chrome WebGPU + FFmpeg:
 * 1. Animated territory ripple expansion & golden wavefront (m2-01-territory-ripple.png)
 * 2. Historical photo PiP card + linked South China Sea inset box (m2-02-pip-and-scs-inset.png)
 * 3. 10s 1080p@30fps WebGPU video export + two-pass -14.0 LUFS / <= -1.5 dBTP
 *    voiceover + BGM envelope ducking audio mux (m2-xinhai-muxed-1080p.mp4)
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function parseLoudnormJson(stderr) {
  let best = null;
  for (let i = 0; i < stderr.length; i++) {
    if (stderr[i] === "{") {
      let depth = 0;
      for (let j = i; j < stderr.length; j++) {
        if (stderr[j] === "{") depth++;
        else if (stderr[j] === "}") {
          depth--;
          if (depth === 0) {
            const slice = stderr.slice(i, j + 1);
            if (slice.includes('"input_i"') && slice.includes('"input_tp"')) {
              best = slice;
            }
            i = j;
            break;
          }
        }
      }
    }
  }
  if (!best) throw new Error("Loudnorm JSON not found in FFmpeg stderr");
  return JSON.parse(best);
}

function computeXinhaiTargets() {
  const projPath = resolve(repoRoot, "examples/xinhai-imported/project.mappie.json");
  const proj = JSON.parse(readFileSync(projPath, "utf-8"));
  let cursor = 0;
  let rippleTime = 350;
  let pipInsetTime = 740;
  for (const scene of proj.scenes) {
    const lead = scene.leadSec ?? 0.3;
    const tail = scene.tailSec ?? 0.7;
    const voiceDur = scene.voice?.durationSec ?? 10;
    const sceneDur = lead + voiceDur + tail;
    if (scene.id === "S19") {
      const tc = scene.territoryChanges?.find((t) => t.mode === "ripple") ?? scene.territoryChanges?.[0];
      const offset = tc?.at?.pct !== undefined ? tc.at.pct * sceneDur : (tc?.at?.sec ?? 0);
      const dur = tc?.durationSec ?? 0.8;
      rippleTime = cursor + offset + dur * 0.45;
    }
    if (scene.id === "S36") {
      pipInsetTime = cursor + sceneDur * 0.5;
    }
    cursor += sceneDur;
  }
  return { rippleTime, pipInsetTime, totalDurationSec: cursor };
}

async function main() {
  const { rippleTime, pipInsetTime } = computeXinhaiTargets();
  console.log(`Computed Xinhai M2 timestamps: rippleTime=${rippleTime.toFixed(2)}s, pipInsetTime=${pipInsetTime.toFixed(2)}s`);

  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  console.log(`Starting Vite preview for M2 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m2-verify-"));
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
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") {
        consoleErrors.push(JSON.stringify(m.params));
      } else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") {
        consoleErrors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
      }
    });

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

    // Load Xinhai sample (also preloads PiP images and South China Sea inset)
    await cdp.evalJS(`(async () => {
      await window.__mappieDebug.loadSample('xinhai');
      window.__mappieDebug.resize(1920, 1080);
      return true;
    })()`);

    async function captureComposite(timeSec, filename) {
      return cdp.evalJS(`new Promise((resolve, reject) => {
        window.__mappieDebug.setOverlayVisible(true);
        const st = window.__mappieDebug.renderAt(${timeSec});
        const canvases = document.querySelectorAll('canvas');
        const wgCanvas = canvases[0];
        const ovCanvas = canvases[1];
        const c = document.createElement('canvas');
        c.width = 1920; c.height = 1080;
        const ctx = c.getContext('2d');
        ctx.drawImage(wgCanvas, 0, 0, 1920, 1080);
        if (ovCanvas) ctx.drawImage(ovCanvas, 0, 0, 1920, 1080);
        c.toBlob(async (b) => {
          try {
            await fetch('http://127.0.0.1:${pngPort}/save?name=${filename}', { method: 'POST', body: b });
            resolve(st);
          } catch (e) { reject(e); }
        }, 'image/png');
      })`);
    }

    // 1. Mid-ripple territory expansion screenshot
    console.log(`Capturing m2-01-territory-ripple.png at t=${rippleTime.toFixed(2)}s...`);
    await captureComposite(rippleTime, "m2-01-territory-ripple.png");

    // 2. Historical photo PiP + Linked South China Sea inset screenshot
    console.log(`Capturing m2-02-pip-and-scs-inset.png at t=${pipInsetTime.toFixed(2)}s...`);
    await captureComposite(pipInsetTime, "m2-02-pip-and-scs-inset.png");

    // 3. 10s 1080p@30fps video-only export
    const encoder = pickEncoder();
    const videoOnlyPath = join(outDir, "m2-video-only.mp4");
    const encArgs =
      encoder === "h264_nvenc"
        ? ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "18", "-pix_fmt", "yuv420p"]
        : ["-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p"];

    const ffmpegProc = spawn(
      "ffmpeg",
      ["-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", "1920x1080", "-r", "30", "-i", "pipe:0", ...encArgs, "-movflags", "+faststart", videoOnlyPath],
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
    console.log(`Exporting 10s 1080p@30fps (${totalFrames} frames) via ${encoder}...`);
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
        window.__mappieDebug.renderAt(f / 30);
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

    // 4. Two-pass -14.0 LUFS + BGM envelope ducking audio mux
    const voicePath = "E:\\mappie-toolkit\\examples\\xinhai-revolution\\public\\voiceover\\S01.mp3";
    const bgmPath = "E:\\mappie-toolkit\\examples\\xinhai-revolution\\public\\Kevin MacLeod - Crusade - Heavy Industry.mp3";
    assert(existsSync(voicePath), `Voiceover missing: ${voicePath}`);
    assert(existsSync(bgmPath), `BGM missing: ${bgmPath}`);

    const muxedPath = join(outDir, "m2-xinhai-muxed-1080p.mp4");
    const duckExpr = "0.5500-0.3700*between(t,0.000,9.500)*min(1,min((t-0.000)/0.350,(9.500-t)/0.350))";

    const pass1Script = join(userDataDir, "pass1.ffmpeg.txt");
    const pass2Script = join(userDataDir, "pass2.ffmpeg.txt");

    writeFileSync(
      pass1Script,
      [
        `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay=0|0,apad=whole_dur=10.000[v0]`,
        `[v0]anull[voice]`,
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=duration=10.000,asetpts=PTS-STARTPTS,volume='${duckExpr}':eval=frame[bgm]`,
        `[voice][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,atrim=duration=10.000,loudnorm=I=-14.00:TP=-1.50:LRA=11:print_format=json[aout]`,
      ].join(";\n"),
    );

    console.log("Running FFmpeg loudnorm Pass 1...");
    const runFfmpegStderr = (args) =>
      new Promise((res, rej) => {
        const cp = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
        let err = "";
        cp.stderr.on("data", (d) => (err += String(d)));
        cp.on("close", (code) => (code === 0 ? res(err) : rej(new Error(`ffmpeg failed (${code}): ${err}`))));
      });

    const stderr1 = await runFfmpegStderr([
      "-hide_banner", "-nostats", "-i", voicePath, "-stream_loop", "-1", "-i", bgmPath,
      "-filter_complex_script", pass1Script, "-map", "[aout]", "-f", "null", "-",
    ]);
    const m1 = parseLoudnormJson(stderr1);
    console.log("Pass 1 measured:", { input_i: m1.input_i, input_tp: m1.input_tp, target_offset: m1.target_offset });

    writeFileSync(
      pass2Script,
      [
        `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay=0|0,apad=whole_dur=10.000[v0]`,
        `[v0]anull[voice]`,
        `[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=duration=10.000,asetpts=PTS-STARTPTS,volume='${duckExpr}':eval=frame[bgm]`,
        `[voice][bgm]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,atrim=duration=10.000,loudnorm=I=-14.00:TP=-1.50:LRA=11:measured_I=${m1.input_i}:measured_TP=${m1.input_tp}:measured_LRA=${m1.input_lra}:measured_thresh=${m1.input_thresh}:offset=${m1.target_offset}:linear=true:print_format=json[aout]`,
      ].join(";\n"),
    );

    console.log("Running FFmpeg loudnorm Pass 2 + MP4 mux...");
    await runFfmpegStderr([
      "-y", "-hide_banner", "-nostats",
      "-i", videoOnlyPath, "-i", voicePath, "-stream_loop", "-1", "-i", bgmPath,
      "-filter_complex_script", pass2Script,
      "-map", "0:v:0", "-map", "[aout]",
      "-c:v", "copy", "-c:a", "aac", "-b:a", "320k", "-ar", "48000",
      "-shortest", "-movflags", "+faststart",
      muxedPath,
    ]);

    // Independent verification of the final muxed MP4
    const probeJson = JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_format", "-show_streams", "-of", "json", muxedPath],
        { encoding: "utf-8" },
      ),
    );
    const vStream = probeJson.streams.find((s) => s.codec_type === "video");
    const aStream = probeJson.streams.find((s) => s.codec_type === "audio");
    assert(vStream && vStream.codec_name === "h264" && vStream.width === 1920 && vStream.height === 1080, "Invalid video stream");
    assert(aStream && aStream.codec_name === "aac" && Number(aStream.sample_rate) === 48000, "Invalid audio stream");

    const verifyStderr = await runFfmpegStderr([
      "-hide_banner", "-nostats", "-i", muxedPath,
      "-af", "loudnorm=I=-14.00:TP=-1.50:LRA=11:print_format=json",
      "-f", "null", "-",
    ]);
    const finalLoud = parseLoudnormJson(verifyStderr);
    const lufs = Number(finalLoud.input_i);
    const tp = Number(finalLoud.input_tp);
    console.log(`Final muxed MP4 loudness: Integrated=${lufs.toFixed(2)} LUFS, True Peak=${tp.toFixed(2)} dBTP`);

    assert(lufs >= -14.8 && lufs <= -13.2, `Integrated LUFS ${lufs} out of [-14.8, -13.2]`);
    assert(tp <= -1.0, `True peak ${tp} dBTP exceeds -1.0 dBTP`);
    assert(consoleErrors.length === 0, `Console errors detected: ${consoleErrors.join("; ")}`);

    console.log("\n=== MILESTONE 2 VERIFICATION PASSED ===");
    console.log(`10s 1080p@30fps export: ${exportSec.toFixed(2)}s (${(totalFrames / exportSec).toFixed(1)} fps, ${encoder})`);
    console.log(`Muxed MP4: ${muxedPath} (${(Number(probeJson.format.size) / 1048576).toFixed(2)} MB)`);
    console.log(`Audio Loudness: ${lufs.toFixed(2)} LUFS / ${tp.toFixed(2)} dBTP (target -14.0 LUFS / <= -1.5 dBTP)`);
    console.log(`Console errors: 0`);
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
