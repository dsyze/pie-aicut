#!/usr/bin/env node
/**
 * Pie AICut · Official Presets Wave 1 — visual verification.
 *
 * Run with:  pnpm exec tsx tools/verify-presets.mjs   (after `pnpm --filter @mappie/desktop build`)
 *
 * 1. Loads each official preset template in headless Chrome WebGPU and renders key frames
 *    (fully-revealed cards + mid-transition frames) through the real Agent REST bridge.
 * 2. Builds a component gallery project (7 editorial components) and renders it under every
 *    official theme (16:9) plus portrait (9:16) sheets, composited into contact sheets.
 * Outputs land in out/verify/presets/.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeProjectTimeline,
  createProjectFromTemplate,
  listOfficialThemeIds,
  MappieProjectSchema,
} from "../packages/schema/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const outDir = resolve(repoRoot, "out/verify/presets");
mkdirSync(outDir, { recursive: true });

const CHROME_BIN = [
  process.env.CHROME_BIN,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => p && existsSync(p));
if (!CHROME_BIN) throw new Error("No Chrome or Edge executable found");

const TEMPLATE_KEYS = {
  "history-documentary": "template-history-documentary",
  "data-explainer": "template-data-explainer",
  "paper-breakdown": "template-paper-breakdown",
  "vertical-knowledge": "template-vertical-knowledge",
};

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
    const res = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`Browser JS exception: ${JSON.stringify(res.exceptionDetails)}`);
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

function killTree(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    else proc.kill("SIGKILL");
  } catch {}
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

/** Gallery project: one scene per editorial component, mapless. */
function buildGalleryProject(theme, aspect) {
  const portrait = aspect === "9:16";
  const cam = [{ at: { pct: 0 }, center: [104.5, 35], widthKm: 3600, pitchDeg: 0, ease: "easeInOutCubic" }];
  const cards = [
    { template: "chapter-card", kicker: "第二章 · 02", title: "从数据看变化", subtitle: "四个关键指标，读懂十年趋势" },
    { template: "lower-third", kicker: "受访者", title: "张明远 · 历史学者", subtitle: "近代史研究所 研究员", anchor: "lower-third" },
    {
      template: "quote-highlight",
      body: "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.",
      kicker: "Vaswani et al., 2017",
      title: "Abstract",
      items: [{ label: "based solely on attention mechanisms" }],
      footnote: "arXiv:1706.03762",
    },
    {
      template: "kpi-counter",
      title: "2024 年关键指标",
      items: [
        { label: "拿铁均价", value: 32.5, unit: "元", detail: "+18.4% 较 2019" },
        { label: "连锁门店数", value: 21800, unit: "家", detail: "+6,200 家", highlight: true },
        { label: "平均毛利率", value: 61.2, unit: "%", detail: "−3.1 个百分点" },
      ],
      footnote: "数据来源：示例数据",
    },
    {
      template: "compare-split",
      title: "连锁 vs 精品",
      subtitle: "同样卖咖啡，赚的是完全不同的钱",
      columns: ["连锁品牌", "精品独立店"],
      items: [
        { label: "规模化采购", detail: "单杯原料成本更低", side: "left" },
        { label: "低价引流", detail: "券后价 9.9 元起", side: "left", highlight: true },
        { label: "单品溢价", detail: "手冲单价 40 元以上", side: "right", highlight: true },
        { label: "社群复购", detail: "熟客贡献多数营收", side: "right" },
      ],
    },
    {
      template: "timeline-axis",
      title: "辛亥百日：从首义到退位",
      subtitle: "1911.10 — 1912.02",
      items: [
        { label: "10.10", detail: "武昌首义，湖北军政府成立", highlight: true },
        { label: "10.22", detail: "湖南、陕西相继响应" },
        { label: "11月", detail: "南方十余省宣布独立" },
        { label: "1912.1.1", detail: "中华民国临时政府成立", highlight: true },
        { label: "2.12", detail: "清帝颁布退位诏书" },
      ],
    },
    {
      template: "line-chart",
      title: "拿铁均价走势 2015—2024",
      subtitle: "一线城市连锁门店中杯拿铁",
      unit: "元",
      items: [24, 24.5, 25.2, 26, 27.4, 27.6, 28.9, 31.2, 31.9, 32.5].map((v, i) => ({
        label: String(2015 + i),
        value: v,
        ...(i === 7 ? { highlight: true, detail: "原料成本大涨" } : {}),
      })),
      footnote: "数据来源：示例数据",
    },
  ];
  return MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: {
      id: `gallery-${theme ?? "default"}-${portrait ? "916" : "169"}`,
      title: "Preset Gallery",
      fps: 30,
      aspect,
      resolution: portrait ? [1080, 1920] : [1920, 1080],
      renderMode: "2d",
    },
    map: { enabled: false, projection: { type: "laea", lon0: 104.5, lat0: 35 }, bounds: [72, 16, 136, 54], elevation: { source: "terrarium", exaggeration: 2, reliefHeightKm: 20 }, lighting: { sunAzimuthDeg: 315, sunAltitudeDeg: 35, shadowSoftness: 0.45, ambientOcclusion: 0.55 } },
    ...(theme ? { theme: `asset://official/${theme}` } : {}),
    scenes: cards.map((c, i) => ({
      id: `G${i + 1}`,
      title: c.template,
      leadSec: 0,
      tailSec: 0,
      voice: { durationSec: 6, narration: "", captions: [] },
      camera: cam,
      motionCards: [{ id: `card_${i}`, anchor: "center", from: { pct: 0 }, to: { pct: 1 }, ...c }],
    })),
  });
}

async function main() {
  const previewPort = await getFreePort();
  const base = `http://127.0.0.1:${previewPort}`;
  console.log(`Starting Vite preview on ${base} ...`);
  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );
  const userDataDir = mkdtempSync(join(tmpdir(), "pie-presets-verify-"));
  let chromeProc = null;
  let cdp = null;
  const consoleErrors = [];
  const report = { templates: [], gallery: [] };

  try {
    await waitForHttp(`${base}/`, 30000);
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
        `${base}/`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    await waitForHttp(`http://127.0.0.1:${dbgPort}/json`, 20000);
    const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json`)).json();
    const page = targets.find((t) => t.type === "page");
    cdp = new CdpClient(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") consoleErrors.push(JSON.stringify(m.params.exceptionDetails?.exception?.description ?? m.params));
      else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error") consoleErrors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
    });

    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const ok = await cdp.evalJS(`Boolean(window.__mappieDebug && window.__mappieDebug.waitForReady())`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 300));
    }

    const frame = async (t, aspect, width, file) => {
      const r = await fetch(`${base}/api/frame?t=${t}&aspect=${aspect}&width=${width}&format=png`);
      assert(r.ok, `frame ${file} HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (file) writeFileSync(join(outDir, file), buf);
      return buf.toString("base64");
    };

    // 1. Templates
    for (const [key, assetId] of Object.entries(TEMPLATE_KEYS)) {
      const project = createProjectFromTemplate(assetId);
      const tl = computeProjectTimeline(project);
      const aspect = project.meta.aspect === "9:16" ? "9:16" : "16:9";
      await cdp.evalJS(`window.__mappieDebug.loadSample(${JSON.stringify(key)})`);
      await new Promise((r) => setTimeout(r, 600));
      const shots = [];
      tl.scenes.forEach((ts, i) => {
        shots.push({ t: ts.startSec + ts.durationSec * 0.78, tag: `s${i + 1}` });
        const tr = ts.scene.transitionOut;
        if (tr && i < tl.scenes.length - 1) shots.push({ t: ts.endSec - Math.min(tr.durationSec * 0.5, ts.durationSec * 0.45) * 0.6, tag: `s${i + 1}-tr` });
      });
      // Early-entry frames to check choreography mid-flight
      shots.push({ t: tl.scenes[1].startSec + 0.55, tag: "s2-entry" });
      for (const s of shots) {
        const file = `tpl-${key}-${s.tag}.png`;
        await frame(Number(s.t.toFixed(2)), aspect, aspect === "9:16" ? 1920 : 1600, file);
        report.templates.push(file);
      }
      console.log(`Template ${key}: ${shots.length} frames`);
    }

    // 2. Gallery sheets
    const themes = [null, ...listOfficialThemeIds()];
    const sheetJobs = [
      ...themes.map((th) => ({ theme: th, aspect: "16:9" })),
      { theme: null, aspect: "9:16" },
      { theme: "theme-swiss-mono", aspect: "9:16" },
      { theme: "theme-documentary-noir", aspect: "9:16" },
    ];
    for (const job of sheetJobs) {
      const proj = buildGalleryProject(job.theme, job.aspect);
      const patch = await fetch(`${base}/api/project/patch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ops: [{ op: "replace_project", project: proj }], summary: "gallery" }),
      });
      const pj = await patch.json();
      assert(patch.ok && pj.ok !== false, `gallery patch failed ${JSON.stringify(pj).slice(0, 300)}`);
      await new Promise((r) => setTimeout(r, 400));
      const tiles = [];
      for (let i = 0; i < 7; i++) {
        tiles.push(await frame(i * 6 + 5.2, job.aspect, job.aspect === "9:16" ? 1280 : 1280, null));
      }
      const sheetName = `gallery-${job.theme ?? "default"}-${job.aspect === "9:16" ? "916" : "169"}.png`;
      const dataUrl = await cdp.evalJS(`(async () => {
        const tiles = ${JSON.stringify(tiles)};
        const portrait = ${job.aspect === "9:16"};
        const tw = portrait ? 360 : 640, th = portrait ? 640 : 360;
        const cols = portrait ? 7 : 3, rows = portrait ? 1 : 3, gap = 8;
        const c = document.createElement('canvas');
        c.width = cols * tw + (cols + 1) * gap; c.height = rows * th + (rows + 1) * gap;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#2a2a2e'; ctx.fillRect(0, 0, c.width, c.height);
        for (let i = 0; i < tiles.length; i++) {
          const img = new Image();
          img.src = 'data:image/png;base64,' + tiles[i];
          await img.decode();
          const cx = gap + (i % cols) * (tw + gap), cy = gap + Math.floor(i / cols) * (th + gap);
          ctx.drawImage(img, cx, cy, tw, th);
        }
        return c.toDataURL('image/png');
      })()`);
      writeFileSync(join(outDir, sheetName), Buffer.from(dataUrl.split(",")[1], "base64"));
      report.gallery.push(sheetName);
      console.log(`Gallery sheet ${sheetName}`);
    }

    writeFileSync(join(outDir, "report.json"), JSON.stringify({ ...report, consoleErrors }, null, 2));
    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(" | ")}`);
    console.log(`\n=== PRESETS WAVE 1 VISUAL VERIFICATION DONE: ${report.templates.length} template frames, ${report.gallery.length} sheets, 0 console errors ===`);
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
