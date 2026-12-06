#!/usr/bin/env node
/**
 * MapPie Studio Milestone 3 End-to-End Interactive Editor Verification
 *
 * Verifies in real Headless Chrome WebGPU:
 * 1. Xinhai collision detection -> One-click 4-direction auto-avoidance (collisions -> 0)
 * 2. Paint territory brush (F) + Undo/Redo, Place city brush (P), Draw route brush (R), Keyframe (K)
 * 3. 16:9 <-> 9:16 portrait switch + TikTok/Douyin safe zones + independent camera916 override
 * 4. Multi-aspect 4-cover generator modal (16:9, 4:3, 3:4, 9:16)
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

async function main() {
  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  console.log(`Starting Vite preview for M3 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m3-verify-"));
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

    // Test 1: Xinhai Collisions -> One-Click 4-Direction Auto-Avoid
    const beforeAvoid = await cdp.evalJS(`(async () => {
      await window.__mappieDebug.loadSample('xinhai');
      return window.__mappieDebug.renderAt(545.0);
    })()`);
    console.log("Before auto-avoid collisions:", beforeAvoid.collisionCount);
    assert(beforeAvoid.collisionCount >= 1, `Expected initial Xinhai collisions >= 1, got ${beforeAvoid.collisionCount}`);

    const afterAvoid = await cdp.evalJS(`window.__mappieDebug.autoAvoid()`);
    console.log("After auto-avoid collisions:", afterAvoid.collisionCount);
    assert(afterAvoid.collisionCount === 0, `Expected 0 collisions after autoAvoid, got ${afterAvoid.collisionCount}`);
    await new Promise((r) => setTimeout(r, 250));
    const shot1 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m3-01-auto-avoid-and-multitrack.png"), Buffer.from(shot1.data, "base64"));
    console.log("Saved m3-01-auto-avoid-and-multitrack.png");

    // Test 2: Brushes (Paint Territory F + Undo/Redo, Place City P, Draw Route R, Keyframe K)
    const brushSummary = await cdp.evalJS(`(() => {
      const s0 = window.__mappieDebug.getProjectSummary();
      // Paint province near center-east (Henan/Shandong area)
      window.__mappieDebug.setTool('paint');
      window.__mappieDebug.clickCanvasNorm(0.62, 0.38);
      const afterPaint = window.__mappieDebug.getProjectSummary();
      window.__mappieDebug.undo();
      const afterUndo = window.__mappieDebug.getProjectSummary();
      window.__mappieDebug.redo();
      const afterRedo = window.__mappieDebug.getProjectSummary();

      // Place a new city
      window.__mappieDebug.setTool('place');
      window.__mappieDebug.clickCanvasNorm(0.55, 0.45);
      const afterPlace = window.__mappieDebug.getProjectSummary();

      // Draw a 3-point marching route
      window.__mappieDebug.setTool('route');
      window.__mappieDebug.clickCanvasNorm(0.52, 0.56);
      window.__mappieDebug.clickCanvasNorm(0.58, 0.48);
      window.__mappieDebug.clickCanvasNorm(0.65, 0.43);
      window.__mappieDebug.finishRoute();
      const afterRoute = window.__mappieDebug.getProjectSummary();

      // Stamp camera keyframe (K)
      window.__mappieDebug.setManualCamera({ center: [115.5, 33.2], widthKm: 2400, pitchDeg: 0 });
      window.__mappieDebug.addKeyframe();
      const afterKf = window.__mappieDebug.getProjectSummary();

      return { s0, afterPaint, afterUndo, afterRedo, afterPlace, afterRoute, afterKf };
    })()`);
    console.log("Brush summary:", brushSummary);
    assert(brushSummary.afterPaint.territoryChanges === brushSummary.s0.territoryChanges + 1, "Paint did not add territoryChange");
    assert(brushSummary.afterUndo.territoryChanges === brushSummary.s0.territoryChanges, "Undo did not revert paint");
    assert(brushSummary.afterRedo.territoryChanges === brushSummary.afterPaint.territoryChanges, "Redo did not restore paint");
    assert(brushSummary.afterPlace.places === brushSummary.s0.places + 1, "Place brush did not add city");
    assert(brushSummary.afterRoute.routes === brushSummary.s0.routes + 1, "Route brush did not add route");
    assert(brushSummary.afterKf.keyframes169 === brushSummary.s0.keyframes169 + 1, "Keyframe K did not add keyframe");

    await new Promise((r) => setTimeout(r, 250));
    const shot2 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m3-02-editor-brushes-and-route.png"), Buffer.from(shot2.data, "base64"));
    console.log("Saved m3-02-editor-brushes-and-route.png");

    // Test 3: 9:16 Portrait Aspect + Safe Zone + Independent camera916 override
    await cdp.evalJS(`window.__mappieDebug.setAspectMode('9:16')`);
    await new Promise((r) => setTimeout(r, 300));
    const portraitSummary = await cdp.evalJS(`(() => {
      window.__mappieDebug.setManualCamera({ center: [114.3, 30.55], widthKm: 950, pitchDeg: 0 });
      window.__mappieDebug.addKeyframe();
      return window.__mappieDebug.getProjectSummary();
    })()`);
    console.log("Portrait summary:", portraitSummary);
    assert(portraitSummary.keyframes916 >= 2, "Expected camera916 override created in 9:16 mode");
    await new Promise((r) => setTimeout(r, 250));
    const shot3 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m3-03-portrait-916-safezone.png"), Buffer.from(shot3.data, "base64"));
    console.log("Saved m3-03-portrait-916-safezone.png");

    // Test 4: Multi-Aspect Cover Suite Modal (16:9, 4:3, 3:4, 9:16)
    await cdp.evalJS(`window.__mappieDebug.setAspectMode('16:9')`);
    await new Promise((r) => setTimeout(r, 300));
    const coverResult = await cdp.evalJS(`(() => {
      const items = window.__mappieDebug.generateCovers();
      return items.map((c) => ({ id: c.id, width: c.width, height: c.height, isPng: c.dataUrl.startsWith('data:image/png;base64,'), len: c.dataUrl.length }));
    })()`);
    console.log("Generated covers:", coverResult);
    assert(coverResult.length === 4, "Expected 4 aspect covers");
    assert(coverResult.every((c) => c.isPng && c.len > 10000), "All 4 covers must be non-trivial PNGs");
    await new Promise((r) => setTimeout(r, 300));
    const shot4 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m3-04-cover-suite-modal.png"), Buffer.from(shot4.data, "base64"));
    console.log("Saved m3-04-cover-suite-modal.png");

    assert(consoleErrors.length === 0, `Unexpected console errors: ${consoleErrors.join(" | ")}`);
    console.log("ALL M3 VERIFICATIONS PASSED (Console errors: 0)");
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
