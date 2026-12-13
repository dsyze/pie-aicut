#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const requireDesktop = createRequire(join(root, "apps/desktop/package.json"));
const requireVite = createRequire(requireDesktop.resolve("vite/package.json"));
const { build } = requireVite("esbuild");
const chrome = [
  process.env.CHROME_BIN,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((path) => path && existsSync(path));
assert(chrome, "Set CHROME_BIN to a Chromium executable");

const fps = 60;
const width = 192;
const height = 108;
const frameCount = 180;
const directory = join(root, "out", "verify-video-speed");
mkdirSync(directory, { recursive: true });

function fixture(name, firstId) {
  const path = join(directory, name);
  const frames = Buffer.alloc(width * height * frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    for (let y = 0; y < height; y++) {
      for (let bit = 0; bit < 12; bit++) {
        const pos = (frame * height + y) * width + bit * 16;
        frames.fill(((frame + firstId) >> bit) & 1 ? 255 : 0, pos, pos + 16);
      }
    }
  }
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "rawvideo", "-pixel_format", "gray",
    "-video_size", `${width}x${height}`, "-framerate", String(fps), "-i", "pipe:0",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "120", "-movflags", "+faststart", path,
  ], { input: frames });
  const probe = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate",
    "-of", "csv=p=0", path,
  ], { encoding: "utf8" }).trim();
  assert.equal(probe, "60/1");
  return readFileSync(path);
}

const sources = { "/a.mp4": fixture("a.mp4", 1), "/b.mp4": fixture("b.mp4", 513) };
// Audio running 1s past the last picture frame, as many phone and screen recordings do.
const longAudioPath = join(directory, "long-audio.mp4");
execFileSync("ffmpeg", [
  "-y", "-loglevel", "error", "-i", join(directory, "a.mp4"),
  "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "copy", "-c:a", "aac", longAudioPath,
]);
sources["/long-audio.mp4"] = readFileSync(longAudioPath);
const media = new Map();
const comparisons = process.argv.slice(2).map((path) => {
  const project = JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
  for (const scene of project.scenes) {
    for (const clip of scene.videoClips ?? []) {
      let entry = media.get(clip.file);
      if (!entry) {
        const [num, denom] = execFileSync("ffprobe", [
          "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate",
          "-of", "csv=p=0", clip.file,
        ], { encoding: "utf8" }).trim().split("/").map(Number);
        entry = { url: `/project-media/${media.size}.mp4`, path: clip.file, fps: num / denom };
        media.set(clip.file, entry);
      }
      clip.file = entry.url;
    }
  }
  return project;
});
assert(!comparisons.length || comparisons.length === 2, "Pass two effect-free projects to compare their rendered frames");
const projectMedia = Object.fromEntries([...media.values()].map((entry) => [entry.url, entry]));
const script = (await build({
  stdin: {
    resolveDir: join(root, "apps/desktop"),
    contents: `
      import { MapPieEngine } from "@mappie/engine";
      import { MappieProjectSchema } from "@mappie/schema";
      const video = (id, from, to, playbackRate, trimInSec, file = "/a.mp4", speedRamp) => ({
        id, file, playbackRate, trimInSec, layout: "fullscreen", muted: true, fadeSec: 0, from: { sec: from },
        to: { sec: to }, speedRamp,
      });
      const scene = (id, videoClips, durationSec = 1) => ({
        id, title: id, leadSec: 0, tailSec: 0, voice: { durationSec }, videoClips,
      });
      const steps = [1, 2, 0.5, 4];
      const expectedSteps = steps.flatMap((rate, section) =>
        Array.from({ length: 15 }, (_, i) => 1 + section * 30 + Math.floor(i * rate)));
      const cases = [1, 0.5, 0.25].map((rate) => [
        String(rate), [scene("rate", [video("v", 0, 1, rate, 0)])],
        Array.from({ length: 60 }, (_, i) => 1 + Math.floor(i * rate)),
      ]);
      cases.push([
        "steps",
        [scene("steps", steps.map((rate, i) => video("v" + i, i / 4, (i + 1) / 4, rate, i / 2))),
         scene("new-source", [video("v0", 0, 1, 1, 0, "/b.mp4")])],
        [...expectedSteps, ...Array.from({ length: 60 }, (_, i) => 513 + i)],
      ]);
      cases.push([
        "ramp",
        [scene("ramp", [{ ...video("v", 0, 1, 1, 0, "/a.mp4", {
          keys: [{ at: { sec: 0 }, rate: 1 }, { at: { pct: 1 }, rate: 3 }],
        }), proxyFile: "/b.mp4" }])],
        Array.from({ length: 60 }, (_, i) => 1 + Math.floor(i + i * i / 60 + 1e-6)),
      ]);
      const engine = new MapPieEngine();
      const compareProjects = ${JSON.stringify(comparisons)};
      const compareFps = ${JSON.stringify(Object.fromEntries([...media.values()].map((entry) => [entry.url, entry.fps])))};
      engine.setVideoProbeFps(async (file) => compareFps[file] ?? 60);
      const readFrameId = (rgba, width, height) => {
        let id = 0;
        for (let bit = 0; bit < 12; bit++) {
          const x = Math.floor((bit + 0.5) * width / 12);
          if (rgba[(Math.floor(height / 2) * width + x) * 4] > 127) id |= 1 << bit;
        }
        return id;
      };
      try {
        await engine.init(document.body, 320, 180);
        const preview = MappieProjectSchema.parse({
          schemaVersion: 1, meta: { id: "preview-seek", title: "Preview seek", fps: 60 },
          map: { enabled: false },
          scenes: [scene("preview", [video("v", 0, 1, 1, 0, "/a.mp4", {
            keys: [{ at: { sec: 0 }, rate: 1 }, { at: { pct: 1 }, rate: 3 }],
          })])],
        });
        await engine.loadProject(preview);
        await engine.preloadProjectMedia(preview);
        await engine.prepareVideosForTime(0);
        const previewFrameId = () => readFrameId(engine.captureCompositeRGBA(), 320, 180);
        engine.renderAt(0);
        if (previewFrameId() !== 1) throw new Error("Preview failed to draw the initial frame");
        engine.renderAt(0.25);
        engine.syncVideoPlayback(true);
        if (previewFrameId() !== 1) throw new Error("Preview replaced a decoded frame while the new frame was seeking");
        const seekDeadline = performance.now() + 2000;
        while (previewFrameId() === 1 && performance.now() < seekDeadline) {
          await new Promise(requestAnimationFrame);
        }
        if (previewFrameId() !== 19) throw new Error("Preview failed to paint the decoded target frame");
        engine.syncVideoPlayback(false);
        await fetch("/result", { method: "POST", body: "preview: retained the initial frame until the target decoded" });

        for (const [name, scenes, expected] of cases) {
          const project = MappieProjectSchema.parse({
            schemaVersion: 1, meta: { id: name, title: name, fps: 60, resolution: [1920, 1080] },
            map: { enabled: false }, scenes,
          });
          await engine.loadProject(project);
          await engine.preloadProjectMedia(project);
          const result = await engine.streamRenderFramesAsync(0, expected.length / 60, {
            fps: 60, width: 1920, height: 1080, exactVideoFrames: true, onFrame: async (rgba, index) => {
              const actual = readFrameId(rgba, 1920, 1080);
              if (actual !== expected[index]) {
                throw new Error(name + ": output frame " + index + " decoded " + actual + ", expected " + expected[index]);
              }
              const posted = await fetch("/frame", { method: "POST", body: rgba,
                headers: { "X-Expected-Frame": String(expected[index]) } });
              if (!posted.ok) throw new Error(await posted.text());
            },
          });
          if (result.perf.frameMismatch !== 0 || result.framesRendered !== expected.length) {
            throw new Error(name + ": " + JSON.stringify(result));
          }
          await fetch("/result", { method: "POST", body: name + ": " + result.framesRendered + " exact frames" });
        }
        const setCurrentTime = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime");
        const exportFaulty = async (file, trimInSec, durationSec, isFaulty) => {
          const project = MappieProjectSchema.parse({
            schemaVersion: 1, meta: { id: "faulty", title: "faulty", fps: 60 }, map: { enabled: false },
            scenes: [scene("faulty", [video("v", 0, durationSec, 1, trimInSec, file)], durationSec)],
          });
          await engine.loadProject(project);
          await engine.preloadProjectMedia(project);
          const ids = [];
          Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
            ...setCurrentTime,
            set(value) { setCurrentTime.set.call(this, isFaulty(value) ? Math.max(0, value - 3 / 60) : value); },
          });
          try {
            const result = await engine.streamRenderFramesAsync(0, durationSec, {
              fps: 60, width: 640, height: 360, exactVideoFrames: true,
              onFrame: async (rgba) => { ids.push(readFrameId(rgba, 640, 360)); },
            });
            return { ids, perf: result.perf };
          } finally {
            Object.defineProperty(HTMLMediaElement.prototype, "currentTime", setCurrentTime);
          }
        };
        const sequence = (first, count) => Array.from({ length: count }, (_, i) => first + i);

        // A decoder that lands 3 frames early on its first 4 tries must still export the right frame.
        let failures = 4;
        const recovered = await exportFaulty("/a.mp4", 1, 0.2, (value) =>
          Math.floor(value * 60) === 65 && failures-- > 0);
        if (String(recovered.ids) !== String(sequence(61, 12)) || recovered.perf.frameRecovered !== 1) {
          throw new Error("recovery: " + JSON.stringify(recovered));
        }
        await fetch("/result", { method: "POST", body: "recovery: wrong frame re-fetched, 12 exact frames" });

        const permanent = await exportFaulty("/a.mp4", 1, 0.2, (value) => Math.floor(value * 60) === 65)
          .then(() => "finished", (error) => error.message);
        if (!permanent.includes("第 5 帧") || !permanent.includes("第 65 帧")) {
          throw new Error("a frame that never matches must fail the export: " + permanent);
        }
        await fetch("/result", { method: "POST", body: "permanent fault: export refused (" + permanent + ")" });

        const tail = await exportFaulty("/long-audio.mp4", 2.9, 0.2, () => false);
        if (String(tail.ids) !== String([...sequence(175, 6), ...Array(6).fill(180)]) || tail.perf.frameMismatch) {
          throw new Error("tail: " + JSON.stringify(tail));
        }
        await fetch("/result", { method: "POST", body: "tail: last picture frame held while audio runs on" });

        if (compareProjects.length) {
          const reference = [];
          for (const [i, raw] of compareProjects.entries()) {
            const project = MappieProjectSchema.parse(raw);
            await engine.loadProject(project);
            await engine.preloadProjectMedia(project);
            const duration = project.scenes.reduce((sum, scene) =>
              sum + scene.leadSec + scene.voice.durationSec + scene.tailSec, 0);
            const result = await engine.streamRenderFramesAsync(0, duration, {
              fps: project.meta.fps, width: 320, height: 180,
              onFrame: async (rgba, index) => {
                let hash = 2166136261;
                for (let k = 0; k < rgba.length; k++) hash = Math.imul(hash ^ rgba[k], 16777619);
                if (i === 0) reference[index] = hash;
                else if (hash !== reference[index]) throw new Error("Project comparison diverged at frame " + index);
              },
            });
            if (result.perf.frameMismatch || result.framesRendered !== reference.length) {
              throw new Error("Project comparison: " + JSON.stringify(result));
            }
            await fetch("/result", { method: "POST", body: project.scenes.length + " scenes / " +
              result.framesRendered + " source frames rendered / 0 frame mismatches" });
          }
        }
        await fetch("/result", { method: "POST", body: "pass" });
      } catch (error) {
        await fetch("/result", { method: "POST", body: "error: " + (error.stack ?? error) });
      }
    `,
  },
  bundle: true,
  write: false,
  format: "esm",
  target: "chrome130",
  logLevel: "warning",
})).outputFiles[0].text;

let resolveResult;
const result = new Promise((resolve) => { resolveResult = resolve; });
const frameIds = [];
const exportPath = join(directory, "frame-regression-1080p60.mp4");
const encoder = spawn("ffmpeg", [
  "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-video_size", "1920x1080",
  "-framerate", "60", "-i", "pipe:0", "-c:v", "libx264", "-preset", "ultrafast",
  "-pix_fmt", "yuv420p", exportPath,
], { stdio: ["pipe", "ignore", "inherit"], windowsHide: true });
const encoderDone = once(encoder, "close");
encoderDone.catch((error) => resolveResult(String(error)));
encoder.stdin.on("error", (error) => resolveResult(String(error)));

const server = createServer(async (request, response) => {
  if (request.url === "/frame" && request.method === "POST") {
    try {
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (!encoder.stdin.write(chunk)) await once(encoder.stdin, "drain");
      }
      assert.equal(bytes, 1920 * 1080 * 4);
      frameIds.push(Number(request.headers["x-expected-frame"]));
      response.end("ok");
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
    return;
  }
  if (request.url === "/result" && request.method === "POST") {
    let message = "";
    for await (const chunk of request) message += chunk;
    response.end("ok");
    if (message === "pass" || message.startsWith("error:")) resolveResult(message);
    else console.log(message);
    return;
  }
  const fixture = sources[request.url];
  const asset = projectMedia[request.url];
  if (fixture || asset) {
    const size = fixture?.length ?? statSync(asset.path).size;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
    response.writeHead(range ? 206 : 200, {
      "Content-Type": "video/mp4", "Content-Length": end - start + 1, "Accept-Ranges": "bytes",
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    });
    if (fixture) response.end(fixture.subarray(start, end + 1));
    else createReadStream(asset.path, { start, end }).pipe(response);
  } else if (request.url === "/runner.js") {
    response.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
  } else {
    response.writeHead(200, { "Content-Type": "text/html" })
      .end('<!doctype html><title>Pie AICut frame regression</title><script type="module" src="/runner.js"></script>');
  }
});

await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const profile = join(directory, `chrome-${process.pid}-${Date.now()}`);
const browser = spawn(chrome, [
  "--headless=new", "--no-first-run", "--disable-background-networking",
  "--enable-unsafe-webgpu", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
  `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}/`,
], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
let stderr = "";
browser.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
browser.once("error", (error) => resolveResult(String(error)));
browser.once("exit", (code) => resolveResult(`Chromium exited (${code})\n${stderr}`));
const timeout = setTimeout(() => resolveResult(`Timed out verifying source frames\n${stderr}`), comparisons.length ? 240_000 : 120_000);
try {
  assert.equal(await result, "pass");
  encoder.stdin.end();
  const [exit] = await encoderDone;
  assert.equal(exit, 0, "Failed to encode the regression MP4");
  const pixels = execFileSync("ffmpeg", [
    "-v", "error", "-i", exportPath, "-vf", "scale=12:1:flags=area,format=gray",
    "-f", "rawvideo", "pipe:1",
  ]);
  assert.equal(pixels.length, frameIds.length * 12);
  for (const [frame, expected] of frameIds.entries()) {
    let actual = 0;
    for (let bit = 0; bit < 12; bit++) {
      if (pixels[frame * 12 + bit] > 127) actual |= 1 << bit;
    }
    assert.equal(actual, expected, `Encoded MP4 frame ${frame}`);
  }
  console.log(`1080p60 MP4: ${frameIds.length} exact frame IDs after encoding and decoding`);
} finally {
  clearTimeout(timeout);
  if (encoder.exitCode === null) encoder.kill();
  browser.kill();
  server.closeAllConnections();
  server.close();
}
