#!/usr/bin/env node
/**
 * MapPie Studio Milestone 6 End-to-End Verification — Local Port Agent Bridge & Built-in MCP Server
 *
 * Simulates a real external AI Agent talking over HTTP / MCP JSON-RPC 2.0 against live WebGPU Studio:
 * 1. POST /mcp `initialize` & `tools/list` (verifies all 8 MCP tools)
 * 2. POST /mcp `tools/call` `review_list_notes` & `project_get_context`
 * 3. POST /mcp `tools/call` `render_frame_at` with noteId -> decodes multimodal PNG with dashed regionBox (m6-01-mcp-rendered-frame-with-box.png)
 * 4. GET /api/strip?format=png -> saves 2x2 storyboard strip PNG (m6-02-mcp-storyboard-strip.png)
 * 5. POST /mcp `tools/call` `project_apply_patch` (auto_avoid_labels -> collisions -> 0) & `review_mark_resolved`
 * 6. Opens Agent Bridge Console modal -> verifies live Agent activity log (m6-03-bridge-modal-and-live-sync.png)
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

function assertPngBuffer(buf, label) {
  assert(buf.length > 15000, `${label} PNG too small (${buf.length} bytes)`);
  const magic = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    assert(buf[i] === magic[i], `${label} invalid PNG signature byte ${i}`);
  }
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
  const s12Time = findXinhaiSceneTime("S12");
  const previewPort = await getFreePort();
  const previewUrl = `http://127.0.0.1:${previewPort}/`;
  const mcpUrl = `${previewUrl}mcp`;
  console.log(`Starting Vite preview for M6 verification on ${previewUrl}...`);

  const viteProc = spawn(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "pnpm", "--filter", "@mappie/desktop", "exec", "vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"]
      : ["vite", "preview", "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"],
    { cwd: repoRoot, stdio: ["ignore", "pipe", "pipe"] },
  );

  const userDataDir = mkdtempSync(join(tmpdir(), "mappie-m6-verify-"));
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

    // Prepare Xinhai S12 with an open review note + regionBox
    await cdp.evalJS(`(async () => {
      await window.__mappieDebug.loadSample('xinhai');
      window.__mappieDebug.renderAt(${s12Time});
      window.__mappieDebug.addReviewNote({
        timeSec: ${s12Time},
        regionBox: [0.43, 0.40, 0.22, 0.18],
        comment: "武昌和汉阳地名标注相互遮挡，请通过 MCP 自动避让并核实画面",
      });
      return true;
    })()`);
    await new Promise((r) => setTimeout(r, 350));

    // === Act as external AI Agent strictly via HTTP/MCP ===
    const contractResp = await fetch(`${previewUrl}api/contract`);
    assert(contractResp.ok, `GET /api/contract HTTP ${contractResp.status}`);
    const contractCt = contractResp.headers.get("content-type") ?? "";
    const contractText = await contractResp.text();
    assert(
      contractCt.includes("text/markdown") &&
        contractText.includes("review_list_notes") &&
        contractText.includes("project_apply_patch"),
      "GET /api/contract returned invalid contract document",
    );
    console.log(`Contract endpoint verified (${contractText.length} chars)`);

    const initRpc = await callMcp(mcpUrl, 1, "initialize", {});
    assert(initRpc.result?.serverInfo?.name === "pie-aicut", "MCP initialize failed");

    const listRpc = await callMcp(mcpUrl, 2, "tools/list", {});
    const toolNames = (listRpc.result?.tools ?? []).map((t) => t.name);
    assert(toolNames.length >= 17, `Expected >= 17 MCP tools, got ${toolNames.length}`);
    assert(
      toolNames.includes("assets_list") &&
        toolNames.includes("assets_install") &&
        toolNames.includes("assets_create_local") &&
        toolNames.includes("project_open_file") &&
        toolNames.includes("layout_dump") &&
        toolNames.includes("render_preview_clip") &&
        toolNames.includes("render_audio_clip") &&
        toolNames.includes("audio_qc_check"),
      `Missing expected multimodal/asset MCP tools: ${toolNames.join(", ")}`,
    );
    console.log("MCP tools verified:", toolNames.join(", "));

    // Verify REST /api/assets + MCP assets_create_local + MCP assets_list
    const restAssetsResp = await fetch(`${previewUrl}api/assets?kind=transition`);
    assert(restAssetsResp.ok, `GET /api/assets HTTP ${restAssetsResp.status}`);
    const restAssets = await restAssetsResp.json();
    assert(
      restAssets.count >= 5 && restAssets.assets.some((a) => a.id === "transition-crossfade"),
      `Unexpected REST /api/assets payload: ${JSON.stringify(restAssets)}`,
    );

    const createAssetRpc = await callMcp(mcpUrl, 201, "tools/call", {
      name: "assets_create_local",
      arguments: {
        manifest: {
          id: "local-verify-glow",
          name: "M6 自建发光特效",
          kind: "effect",
          description: "MCP 自动化测试创建的本地特效资产",
        },
      },
    });
    const createdAssetPayload = JSON.parse(createAssetRpc.result.content[0].text);
    assert(
      createdAssetPayload.uri === "asset://local/local-verify-glow" && createdAssetPayload.installed === true,
      `MCP assets_create_local failed: ${JSON.stringify(createdAssetPayload)}`,
    );

    const listLocalRpc = await callMcp(mcpUrl, 202, "tools/call", {
      name: "assets_list",
      arguments: { source: "local" },
    });
    const listLocalPayload = JSON.parse(listLocalRpc.result.content[0].text);
    assert(
      listLocalPayload.assets?.some((a) => a.id === "local-verify-glow"),
      "Created local asset missing from MCP assets_list",
    );
    console.log(`Asset MCP & REST verified (transitions=${restAssets.count}, local=${listLocalPayload.count})`);

    // Read open review notes via MCP
    const notesRpc = await callMcp(mcpUrl, 3, "tools/call", {
      name: "review_list_notes",
      arguments: { status: "open" },
    });
    const notesPayload = JSON.parse(notesRpc.result.content[0].text);
    assert(notesPayload.count === 1 && notesPayload.notes[0].id === "r-001", "MCP review_list_notes mismatch");

    // Inspect scene context via MCP
    const ctxRpc = await callMcp(mcpUrl, 4, "tools/call", {
      name: "project_get_context",
      arguments: { timeSec: s12Time },
    });
    const ctxPayload = JSON.parse(ctxRpc.result.content[0].text);
    assert(ctxPayload.scene?.id === "S12", `Expected scene S12, got ${ctxPayload.scene?.id}`);

    // Request multimodal frame screenshot WITH red dashed regionBox via MCP
    const frameRpc = await callMcp(mcpUrl, 5, "tools/call", {
      name: "render_frame_at",
      arguments: { timeSec: s12Time, noteId: "r-001", width: 1280 },
    });
    const imgBlock = frameRpc.result.content.find((c) => c.type === "image");
    assert(imgBlock && imgBlock.mimeType === "image/png", "MCP render_frame_at missing image block");
    const frameBuf = Buffer.from(imgBlock.data, "base64");
    assertPngBuffer(frameBuf, "MCP render_frame_at");
    writeFileSync(join(outDir, "m6-01-mcp-rendered-frame-with-box.png"), frameBuf);
    console.log(`Saved m6-01-mcp-rendered-frame-with-box.png (${(frameBuf.length / 1024).toFixed(1)} KB)`);

    // Request storyboard contact sheet via REST PNG endpoint
    const stripResp = await fetch(`${previewUrl}api/strip?start=${s12Time - 4}&end=${s12Time + 12}&count=4&format=png`);
    assert(stripResp.ok, `GET /api/strip HTTP ${stripResp.status}`);
    const stripBuf = Buffer.from(await stripResp.arrayBuffer());
    assertPngBuffer(stripBuf, "REST /api/strip");
    writeFileSync(join(outDir, "m6-02-mcp-storyboard-strip.png"), stripBuf);
    console.log(`Saved m6-02-mcp-storyboard-strip.png (${(stripBuf.length / 1024).toFixed(1)} KB)`);

    // Apply project patch via MCP (auto_avoid_labels -> collisions -> 0)
    const patchRpc = await callMcp(mcpUrl, 6, "tools/call", {
      name: "project_apply_patch",
      arguments: {
        ops: [{ op: "auto_avoid_labels" }],
        summary: "AI 自动避让武汉三镇重叠地名",
      },
    });
    const patchPayload = JSON.parse(patchRpc.result.content[0].text);
    assert(patchPayload.ok === true && patchPayload.collisionCount === 0, `Expected 0 collisions after patch, got ${patchPayload.collisionCount}`);

    // Mark review note resolved via MCP
    const resolveRpc = await callMcp(mcpUrl, 7, "tools/call", {
      name: "review_mark_resolved",
      arguments: {
        noteId: "r-001",
        reply: "已通过 MCP 自动完成四向地名避让，重叠碰撞已归零，请审阅通过。",
      },
    });
    const resolvedPayload = JSON.parse(resolveRpc.result.content[0].text);
    assert(resolvedPayload.status === "resolved", "MCP review_mark_resolved failed");

    // Verify L0 layout_dump, output="path" PNG, L3 4D preview MP4 clip, audio WAV slice & audio_qc_check
    const layoutResp = await fetch(`${previewUrl}api/layout?t=${s12Time}`);
    assert(layoutResp.ok, `GET /api/layout HTTP ${layoutResp.status}`);
    const layoutPayload = await layoutResp.json();
    assert(
      layoutPayload.scene?.id === "S12" && Array.isArray(layoutPayload.elements) && layoutPayload.elements.length > 0,
      `Invalid layout_dump payload: ${JSON.stringify(layoutPayload).slice(0, 300)}`,
    );

    const pathFrameRpc = await callMcp(mcpUrl, 8, "tools/call", {
      name: "render_frame_at",
      arguments: { timeSec: s12Time, width: 640, output: "path" },
    });
    const pathFramePayload = JSON.parse(pathFrameRpc.result.content[0].text);
    assert(
      pathFramePayload.output === "path" &&
        typeof pathFramePayload.filePath === "string" &&
        existsSync(pathFramePayload.filePath) &&
        !("base64" in pathFramePayload),
      `MCP render_frame_at(output='path') failed: ${JSON.stringify(pathFramePayload)}`,
    );
    assertPngBuffer(readFileSync(pathFramePayload.filePath), "output='path' frame");

    const audioClipRpc = await callMcp(mcpUrl, 9, "tools/call", {
      name: "render_audio_clip",
      arguments: { startSec: s12Time, endSec: s12Time + 1.5, sampleRate: 16000 },
    });
    const audioClipPayload = JSON.parse(audioClipRpc.result.content[0].text);
    assert(
      typeof audioClipPayload.filePath === "string" && existsSync(audioClipPayload.filePath),
      `MCP render_audio_clip failed: ${JSON.stringify(audioClipPayload)}`,
    );
    const wavHeader = readFileSync(audioClipPayload.filePath).subarray(0, 12);
    assert(
      wavHeader.subarray(0, 4).toString("ascii") === "RIFF" &&
        wavHeader.subarray(8, 12).toString("ascii") === "WAVE",
      "render_audio_clip did not produce valid RIFF/WAVE file",
    );

    const previewClipRpc = await callMcp(mcpUrl, 10, "tools/call", {
      name: "render_preview_clip",
      arguments: { startSec: s12Time, endSec: s12Time + 1.2, fps: 10, width: 640, withAudio: true },
    });
    const previewClipPayload = JSON.parse(previewClipRpc.result.content[0].text);
    assert(
      typeof previewClipPayload.filePath === "string" && existsSync(previewClipPayload.filePath),
      `MCP render_preview_clip failed: ${JSON.stringify(previewClipPayload)}`,
    );
    const clipProbe = JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_streams", "-of", "json", previewClipPayload.filePath],
        { encoding: "utf-8" },
      ),
    );
    const hasVideo = clipProbe.streams.some((s) => s.codec_type === "video" && s.codec_name === "h264");
    const hasAudio = clipProbe.streams.some((s) => s.codec_type === "audio" && s.codec_name === "aac");
    assert(hasVideo && hasAudio, `L3 preview MP4 missing H.264/AAC streams: ${JSON.stringify(clipProbe.streams)}`);

    const audioQcResp = await fetch(`${previewUrl}api/qc/audio?start=${s12Time - 2}&end=${s12Time + 10}`);
    assert(audioQcResp.ok, `GET /api/qc/audio HTTP ${audioQcResp.status}`);
    const audioQcPayload = await audioQcResp.json();
    assert(
      Array.isArray(audioQcPayload.voiceSummary) && audioQcPayload.voiceSummary.length > 0,
      `Invalid /api/qc/audio response: ${JSON.stringify(audioQcPayload).slice(0, 300)}`,
    );
    console.log(
      `Multimodal L0/L1-path/L3-MP4/Audio verified (layoutElems=${layoutPayload.elements.length}, clipBytes=${previewClipPayload.bytes}, wavBytes=${audioClipPayload.bytes})`,
    );

    // Open Bridge Modal in UI and capture live activity log screenshot
    await cdp.evalJS(`document.querySelector('[data-testid="btn-bridge-modal"]').click()`);
    await new Promise((r) => setTimeout(r, 300));
    const modalText = await cdp.evalJS(`document.body.innerText`);
    assert(modalText.includes("review_list_notes") && modalText.includes("project_apply_patch"), "Bridge modal activity log missing Agent calls");

    const shot3 = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, "m6-03-bridge-modal-and-live-sync.png"), Buffer.from(shot3.data, "base64"));
    console.log("Saved m6-03-bridge-modal-and-live-sync.png");

    assert(consoleErrors.length === 0, `Console errors detected: ${consoleErrors.join(" | ")}`);
    console.log("\n=== MILESTONE 6 VERIFICATION PASSED (Console errors: 0) ===");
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
