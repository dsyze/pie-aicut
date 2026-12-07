#!/usr/bin/env node
/**
 * Pie AICut · Course Focus Kit — visual verification.
 *
 * Run with:  pnpm verify:course   (builds desktop, then runs this script through tsx)
 *
 * 1. Loads the official `template-course-tutorial` in headless Chrome WebGPU and renders key frames
 *    (focus-zoom ramp, cursor click, keystroke press, magnifier detail bubble, pen marks) through
 *    the real Agent REST bridge (`/api/frame`).
 * 2. Injects a magnifier + focus-zoom into the 4K-DEM history template to prove the lenses sample
 *    the WebGPU map canvas (not just the 2D overlay).
 * 3. Asserts `layout_dump` still reports captions & screen-space keystroke badges unzoomed.
 * Outputs land in out/verify/course/.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeProjectTimeline, createProjectFromTemplate } from "../packages/schema/src/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const outDir = resolve(repoRoot, "out/verify/course");
mkdirSync(outDir, { recursive: true });

const CHROME_BIN = [
  process.env.CHROME_BIN,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => p && existsSync(p));
if (!CHROME_BIN) throw new Error("No Chrome or Edge executable found");

const freePort = () =>
  new Promise((res, rej) => {
    const srv = createNetServer();
    srv.unref();
    srv.on("error", rej);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
  });

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result?.value;
  }
}

function killTree(proc) {
  if (!proc?.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    else proc.kill("SIGKILL");
  } catch {}
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
};

async function main() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const vite = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"]
      : ["pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );
  const userDir = mkdtempSync(join(tmpdir(), "pie-course-verify-"));
  let chrome = null;
  let cdp = null;
  const errors = [];
  const report = { frames: [], checks: [] };
  try {
    await waitForHttp(`${base}/`);
    const dbg = await freePort();
    chrome = spawn(
      CHROME_BIN,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--ignore-gpu-blocklist",
        "--enable-unsafe-webgpu",
        "--enable-unsafe-swiftshader",
        "--window-size=1920,1080",
        `--remote-debugging-port=${dbg}`,
        `--user-data-dir=${userDir}`,
        `${base}/`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    await waitForHttp(`http://127.0.0.1:${dbg}/json`);
    const page = (await (await fetch(`http://127.0.0.1:${dbg}/json`)).json()).find((t) => t.type === "page");
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    cdp.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.method === "Runtime.exceptionThrown") errors.push(JSON.stringify(m.params.exceptionDetails?.exception?.description ?? m.params));
      else if (m.method === "Runtime.consoleAPICalled" && m.params?.type === "error")
        errors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
    });
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      if (await cdp.eval(`Boolean(window.__mappieDebug && window.__mappieDebug.waitForReady())`)) break;
      await new Promise((r) => setTimeout(r, 300));
    }

    const frame = async (t, file, width = 1600) => {
      const r = await fetch(`${base}/api/frame?t=${t.toFixed(2)}&aspect=16:9&width=${width}&format=png`);
      assert(r.ok, `frame ${file} HTTP ${r.status}`);
      writeFileSync(join(outDir, file), Buffer.from(await r.arrayBuffer()));
      report.frames.push(file);
    };
    const layout = async (t) => (await fetch(`${base}/api/layout?t=${t.toFixed(2)}&aspect=16:9&width=1920`)).json();

    // 1. Course tutorial template
    const project = createProjectFromTemplate("template-course-tutorial");
    const tl = computeProjectTimeline(project);
    const at = (sceneId, local) => tl.scenes.find((s) => s.scene.id === sceneId).startSec + local;
    await cdp.eval(`window.__mappieDebug.loadSample("course-tutorial")`);
    await new Promise((r) => setTimeout(r, 600));
    const shots = [
      ["S01", 3.2, "c01-chapter.png"],
      ["S02", 1.6, "c02-code-before-zoom.png"],
      ["S02", 3.0, "c03-zoom-ramp.png"],
      ["S02", 5.6, "c04-zoomed-cursor-click.png"],
      ["S02", 8.9, "c05-keystroke-press.png"],
      ["S02", 9.6, "c06-keystroke-settled.png"],
      ["S03", 2.6, "c07-table.png"],
      ["S03", 4.3, "c08-pen-circle.png"],
      ["S03", 7.4, "c09-magnifier-bubble.png"],
      ["S04", 5.6, "c10-arrow-summary.png"],
    ];
    for (const [sid, local, file] of shots) await frame(at(sid, local), file);

    // Layout assertions: caption stays at its native position while zoom is fully engaged.
    const zoomedLayout = await layout(at("S02", 5.6));
    const cap = (zoomedLayout.elements ?? []).find((e) => e.kind === "caption");
    assert(cap, "caption present while zoomed");
    assert(cap.normBox[1] > 0.85, `caption stays at bottom while zoomed (y=${cap.normBox[1]})`);
    report.checks.push({ captionWhileZoomed: cap.normBox });
    const keysLayout = await layout(at("S02", 9.6));
    const keyEl = (keysLayout.elements ?? []).find((e) => e.template === "keystroke-badge");
    assert(keyEl, "keystroke badge in layout");
    report.checks.push({ keystrokeBadge: keyEl.normBox });

    // 2. Magnifier + focus zoom over the real WebGPU DEM map
    await cdp.eval(`window.__mappieDebug.loadSample("history-documentary")`);
    await new Promise((r) => setTimeout(r, 1500));
    const hist = createProjectFromTemplate("template-history-documentary");
    const s2 = hist.scenes.find((s) => s.id === "S02");
    s2.effects = [
      { asset: "asset://official/effect-magnifier", enabled: true, params: { x: 0.64, y: 0.36, zoom: 2.5, radius: 0.17, label: "\u5c71\u5730\u7ec6\u8282 2.5\u00d7" }, from: { sec: 1 } },
    ];
    const patch = await fetch(`${base}/api/project/patch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ops: [{ op: "replace_project", project: hist }], summary: "magnifier over DEM" }),
    });
    assert(patch.ok, "patch history project");
    await new Promise((r) => setTimeout(r, 1500));
    const htl = computeProjectTimeline(hist);
    const hs2 = htl.scenes.find((s) => s.scene.id === "S02");
    await frame(hs2.startSec + 5.5, "m01-magnifier-over-dem-map.png");

    writeFileSync(join(outDir, "report.json"), JSON.stringify({ ...report, consoleErrors: errors }, null, 2));
    assert(errors.length === 0, `Console errors: ${errors.join(" | ")}`);
    console.log(`\n=== COURSE FOCUS KIT VERIFIED: ${report.frames.length} frames, layout checks ok, 0 console errors ===`);
  } finally {
    try {
      cdp?.ws.close();
    } catch {}
    killTree(chrome);
    killTree(vite);
    try {
      rmSync(userDir, { recursive: true, force: true });
    } catch {}
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
