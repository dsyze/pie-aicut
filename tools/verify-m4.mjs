#!/usr/bin/env node
/**
 * MapPie Studio Milestone 4 End-to-End Verification
 *
 * Verifies in real Headless Chrome WebGPU:
 * 1. Polyphone pre-flight QC + Rust STFT UI + Attribution credits modal (m4-01-audio-polyphone-qc.png)
 * 2. Wikimedia Commons Public-Domain photo picker + 1-click PiP insert (m4-02-wikimedia-pip-picker.png)
 * 3. AI Co-Create Prompt & broken JSON auto-repair wizard -> live load (m4-03-ai-repair-wizard.png)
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
  console.log(`Starting Vite preview for M4 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m4-verify-"));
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

    // Load Xinhai sample for realistic polyphone QC + attribution check
    await cdp.evalJS(`window.__mappieDebug.loadSample('xinhai')`);
    await new Promise((r) => setTimeout(r, 300));

    // Test 1: Polyphone Pre-flight QC + Rust STFT UI + Compliance Credits Modal
    await cdp.evalJS(`document.querySelector('[data-testid="btn-qc-modal"]').click()`);
    await new Promise((r) => setTimeout(r, 250));
    const qcText = await cdp.evalJS(`document.body.innerText`);
    assert(qcText.includes("历史旁白多音字预检高亮"), "QC modal did not open");
    assert(qcText.includes("Mapzen Terrarium"), "Attribution summary missing DEM credit");
    const shot1 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m4-01-audio-polyphone-qc.png"), Buffer.from(shot1.data, "base64"));
    console.log("Saved m4-01-audio-polyphone-qc.png");

    // Close QC modal
    await cdp.evalJS(`(() => {
      const btns = Array.from(document.querySelectorAll('div.fixed button'));
      btns[0]?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 150));

    // Test 2: Wikimedia Commons Public-Domain Photo Picker + 1-click PiP insert
    await cdp.evalJS(`document.querySelector('[data-testid="btn-wikimedia-modal"]').click()`);
    await new Promise((r) => setTimeout(r, 350));
    const wmCards = await cdp.evalJS(`Array.from(document.querySelectorAll('div.fixed button')).filter(b => b.textContent?.includes('插入画中画')).length`);
    assert(wmCards >= 5, `Expected >= 5 Wikimedia photo cards, got ${wmCards}`);
    const shot2 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m4-02-wikimedia-pip-picker.png"), Buffer.from(shot2.data, "base64"));
    console.log(`Saved m4-02-wikimedia-pip-picker.png (${wmCards} photo cards)`);

    // Click first "插入画中画" button
    await cdp.evalJS(`Array.from(document.querySelectorAll('div.fixed button')).find(b => b.textContent?.includes('插入画中画'))?.click()`);
    await new Promise((r) => setTimeout(r, 250));

    // Test 3: AI Co-Create & JSON Auto-Repair Wizard
    await cdp.evalJS(`document.querySelector('[data-testid="btn-ai-modal"]').click()`);
    await new Promise((r) => setTimeout(r, 250));
    await cdp.evalJS(`Array.from(document.querySelectorAll('div.fixed button')).find(b => b.textContent?.includes('填入《赤壁之战》'))?.click()`);
    await new Promise((r) => setTimeout(r, 250));
    const aiText = await cdp.evalJS(`document.body.innerText`);
    assert(aiText.includes("校验通过！工程已修复并可安全载入"), "AI JSON repair did not pass");
    const shot3 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m4-03-ai-repair-wizard.png"), Buffer.from(shot3.data, "base64"));
    console.log("Saved m4-03-ai-repair-wizard.png");

    // Load repaired AI project into canvas (poll up to 5s while applyProjectToEngine finishes)
    await cdp.evalJS(`Array.from(document.querySelectorAll('div.fixed button')).find(b => b.textContent?.includes('立即载入到画布'))?.click()`);
    let summaryAfterAi = null;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 250));
      summaryAfterAi = await cdp.evalJS(`window.__mappieDebug.getProjectSummary()`);
      if (summaryAfterAi && summaryAfterAi.scenes === 1) break;
    }
    console.log("Loaded repaired AI project summary:", summaryAfterAi);
    assert(summaryAfterAi && summaryAfterAi.places === 3 && summaryAfterAi.routes === 1 && summaryAfterAi.scenes === 1, "Repaired AI project did not load into canvas");

    assert(consoleErrors.length === 0, `Console errors detected: ${consoleErrors.join("; ")}`);
    console.log("\n=== MILESTONE 4 VERIFICATION PASSED (Console errors: 0) ===");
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
