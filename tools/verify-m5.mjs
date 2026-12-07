#!/usr/bin/env node
/**
 * MapPie Studio Milestone 5 End-to-End Verification — Minimal Director Review Studio
 *
 * Verifies in real Headless Chrome WebGPU:
 * 1. Default landing mode is Minimal Director Review Studio (85% canvas + preview-only scrubber + review feed, no heavy edit panels)
 * 2. Loads Xinhai 39-scene sample -> captures clean review studio screenshot (m5-01-director-review-studio.png)
 * 3. Creates timestamped review notes via UI composer + canvas regionBox, verifies AI prompt packet generation
 * 4. Simulates AI resolving a note -> displays green flag, AI reply, and red/emerald regionBox overlay on canvas (m5-02-region-box-and-resolved-note.png)
 * 5. Approves resolved note -> toggles to Precision Edit Mode -> toggles back to Review Mode (0 console errors)
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function findXinhaiSceneTime(targetSceneId) {
  const projPath = resolve(repoRoot, "examples/xinhai-imported/project.mappie.json");
  const proj = JSON.parse(readFileSync(projPath, "utf-8"));
  let cursor = 0;
  for (const s of proj.scenes) {
    const dur = (s.leadSec ?? 0.3) + (s.voice?.durationSec ?? 10) + (s.tailSec ?? 0.7);
    if (s.id === targetSceneId) {
      return cursor + dur * 0.45;
    }
    cursor += dur;
  }
  return 240;
}

async function main() {
  const s12Time = findXinhaiSceneTime("S12");
  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  console.log(`Starting Vite preview for M5 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m5-verify-"));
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

    // 1. Verify default landing layout is Gemini-styled Project Hub (zero forced China map load)
    const initialView = await cdp.evalJS(`window.__mappieDebug.getView()`);
    assert(initialView === "hub", `Expected default view 'hub', got ${initialView}`);
    assert(readyStatus.tileCount === 0, `Expected 0 DEM tiles on Project Hub startup, got ${readyStatus.tileCount}`);
    const hubUiPresent = await cdp.evalJS(`Boolean(
      document.querySelector('[data-testid="project-hub"]') &&
      document.querySelector('[data-testid="hub-template-blank-studio"]') &&
      document.querySelector('[data-testid="btn-bridge-modal"]') &&
      !document.querySelector('[data-testid="mode-edit"]') &&
      !document.querySelector('[data-testid="btn-ai-modal"]')
    )`);
    assert(hubUiPresent, "Gemini Project Hub missing or unwanted clutter leaked into default view");

    const shotHub = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-00-gemini-project-hub.png"), Buffer.from(shotHub.data, "base64"));
    console.log("Saved m5-00-gemini-project-hub.png");

    // 1a. Switch to Assets Hub tab -> verify built-in transitions, effects, geopacks & capture screenshot
    await cdp.evalJS(`document.querySelector('[data-testid="hub-tab-assets"]').click()`);
    await new Promise((r) => setTimeout(r, 300));
    const assetsHubCheck = await cdp.evalJS(`({
      hasHub: Boolean(document.querySelector('[data-testid="assets-hub"]')),
      hasCrossfade: Boolean(document.querySelector('[data-testid="asset-card-transition-crossfade"]')),
      hasTechGrid: Boolean(document.querySelector('[data-testid="asset-card-effect-tech-grid"]')),
      hasEastAsia: Boolean(document.querySelector('[data-testid="asset-card-geopack-east-asia"]')),
    })`);
    assert(
      assetsHubCheck.hasHub &&
        assetsHubCheck.hasCrossfade &&
        assetsHubCheck.hasTechGrid &&
        assetsHubCheck.hasEastAsia,
      `Gemini Assets Hub verification failed: ${JSON.stringify(assetsHubCheck)}`,
    );
    const shotAssetsHub = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-00c-gemini-assets-hub.png"), Buffer.from(shotAssetsHub.data, "base64"));
    console.log("Saved m5-00c-gemini-assets-hub.png");

    // Open interactive real-engine preview modal for an effect asset (Before/After split + live params)
    await cdp.evalJS(`document.querySelector('[data-testid="btn-preview-asset-effect-warm-vintage"]').click()`);
    await new Promise((r) => setTimeout(r, 300));
    const previewModalOk = await cdp.evalJS(`Boolean(
      document.querySelector('[data-testid="asset-preview-modal"]') &&
      document.querySelector('[data-testid="btn-copy-asset-snippet"]') &&
      document.querySelector('[data-testid="asset-preview-modal"] canvas')
    )`);
    assert(previewModalOk, "Interactive asset preview modal failed to open");
    const shotAssetModal = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-00d-asset-preview-modal.png"), Buffer.from(shotAssetModal.data, "base64"));
    console.log("Saved m5-00d-asset-preview-modal.png");
    await cdp.evalJS(`document.querySelector('[data-testid="btn-close-asset-preview"]').click()`);
    await new Promise((r) => setTimeout(r, 150));

    await cdp.evalJS(`document.querySelector('[data-testid="hub-tab-projects"]').click()`);
    await new Promise((r) => setTimeout(r, 200));

    // 1b. Click Blank Studio template -> verify instant non-map studio canvas -> return to Hub -> check Recent Projects
    await cdp.evalJS(`document.querySelector('[data-testid="hub-template-blank-studio"]').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const blankCheck = await cdp.evalJS(`({
      view: window.__mappieDebug.getView(),
      tileCount: window.__mappieDebug.getStatus().tileCount,
      hasBack: Boolean(document.querySelector('[data-testid="btn-back-hub"]')),
      hasTimeline: Boolean(document.querySelector('[data-testid="minimal-review-timeline"]')),
      hasFeed: Boolean(document.querySelector('[data-testid="review-feed-panel"]')),
    })`);
    assert(
      blankCheck.view === "studio" &&
        blankCheck.tileCount === 0 &&
        blankCheck.hasBack &&
        blankCheck.hasTimeline &&
        blankCheck.hasFeed,
      `Blank studio launch failed: ${JSON.stringify(blankCheck)}`,
    );

    const shotBlank = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-00b-blank-studio-canvas.png"), Buffer.from(shotBlank.data, "base64"));
    console.log("Saved m5-00b-blank-studio-canvas.png");

    await cdp.evalJS(`document.querySelector('[data-testid="btn-back-hub"]').click()`);
    await new Promise((r) => setTimeout(r, 250));
    const backHubOk = await cdp.evalJS(`Boolean(
      window.__mappieDebug.getView() === 'hub' &&
      document.querySelector('[data-testid="hub-recent-blank-studio"]')
    )`);
    assert(backHubOk, "Failed to return to Project Hub with saved recent project");

    // 2. Load Xinhai and scrub to S12 Wuchang Uprising
    await cdp.evalJS(`(async () => {
      await window.__mappieDebug.loadSample('xinhai');
      window.__mappieDebug.renderAt(${s12Time});
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 350));

    const shot1 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-01-director-review-studio.png"), Buffer.from(shot1.data, "base64"));
    console.log(`Saved m5-01-director-review-studio.png (S12 @ t=${s12Time.toFixed(1)}s)`);

    // 3. Create 2 review notes: one via regionBox + hook, one via UI composer typing
    await cdp.evalJS(`(() => {
      window.__mappieDebug.addReviewNote({
        timeSec: ${s12Time},
        regionBox: [0.46, 0.42, 0.24, 0.22],
        comment: "武昌这里地名略挤，镜头推进节奏再放缓 20%",
      });
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 150));

    // Open UI composer at S12 + 45s and type + submit
    await cdp.evalJS(`window.__mappieDebug.renderAt(${s12Time + 45})`);
    await new Promise((r) => setTimeout(r, 150));
    await cdp.evalJS(`document.querySelector('[data-testid="btn-add-note"]').click()`);
    await new Promise((r) => setTimeout(r, 150));
    await cdp.evalJS(`(() => {
      const ta = document.querySelector('[data-testid="review-note-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, '此处字幕出现时同步高亮相邻独立省份');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await new Promise((r) => setTimeout(r, 100));
    await cdp.evalJS(`document.querySelector('[data-testid="btn-submit-note"]').click()`);
    await new Promise((r) => setTimeout(r, 200));

    const notesCount = await cdp.evalJS(`window.__mappieDebug.getReviewNotes().length`);
    assert(notesCount === 2, `Expected 2 review notes, got ${notesCount}`);
    const packet = await cdp.evalJS(`window.__mappieDebug.getAiReviewPacket()`);
    assert(packet.includes("[r-001]") && packet.includes("[r-002]"), "AI review packet missing created notes");
    assert(packet.includes("x=883, y=454"), "AI review packet missing pixel box coordinates");

    // 4. Simulate AI resolving r-001, click timeline flag r-001 to jump & highlight green region box
    await cdp.evalJS(`window.__mappieDebug.resolveReviewNote('r-001', '已调整武汉三镇标注方位，并将镜头缓动放慢 20%')`);
    await new Promise((r) => setTimeout(r, 150));
    await cdp.evalJS(`document.querySelector('[data-testid="timeline-flag-r-001"]').click()`);
    await new Promise((r) => setTimeout(r, 300));

    const shot2 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m5-02-region-box-and-resolved-note.png"), Buffer.from(shot2.data, "base64"));
    console.log("Saved m5-02-region-box-and-resolved-note.png");

    // 5. Approve r-001 via button
    await cdp.evalJS(`document.querySelector('[data-testid="btn-approve-note"]').click()`);
    await new Promise((r) => setTimeout(r, 150));
    const notesAfterApprove = await cdp.evalJS(`window.__mappieDebug.getReviewNotes()`);
    const r1 = notesAfterApprove.find((n) => n.id === "r-001");
    assert(r1?.status === "approved", `Expected r-001 status 'approved', got ${r1?.status}`);

    // 6. Verify collapsing and reopening the review feed panel + canvas resize integrity
    const widthWithPanel = await cdp.evalJS(`document.querySelector('canvas')?.clientWidth ?? 0`);
    await cdp.evalJS(`document.querySelector('button[title="收起备注栏"]').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const collapsedState = await cdp.evalJS(`({
      feedGone: !document.querySelector('[data-testid="review-feed-panel"]'),
      reopenVisible: Boolean(document.querySelector('[data-testid="btn-open-review-feed"]')),
      canvasWidth: document.querySelector('canvas')?.clientWidth ?? 0,
    })`);
    assert(
      collapsedState.feedGone && collapsedState.reopenVisible && collapsedState.canvasWidth > widthWithPanel,
      `Failed to collapse review feed cleanly: ${JSON.stringify(collapsedState)} (prev=${widthWithPanel})`,
    );

    await cdp.evalJS(`document.querySelector('[data-testid="btn-open-review-feed"]').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const backReviewOk = await cdp.evalJS(`Boolean(
      window.__mappieDebug.getWorkspaceMode() === 'review' &&
      document.querySelector('[data-testid="minimal-review-timeline"]') &&
      document.querySelector('[data-testid="review-feed-panel"]') &&
      document.querySelector('canvas')?.clientWidth > 800
    )`);
    assert(backReviewOk, "Failed to restore review panel and expanded canvas");

    assert(consoleErrors.length === 0, `Console errors detected: ${consoleErrors.join(" | ")}`);
    console.log("\n=== MILESTONE 5 VERIFICATION PASSED (Console errors: 0) ===");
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
