import { DEFAULT_THEME_TOKENS, type MotionCardItem, type ThemeTokens } from "@mappie/schema";
import { drawVectorIcon } from "./icon-renderer.js";
import { clamp01, drawCardSurface, roundedRect, setFont, withAlpha, type MotionFrame } from "./motion-kit.js";

/**
 * Track B: Zero-eval sandboxed community-code custom motion card runtime (`trustLevel: "community-code"`).
 * Compiles user ESM modules into a locked-down classic Blob Web Worker that emits bounded JSON DrawCommands.
 */

export const MAX_SANDBOX_DRAW_COMMANDS = 2000;
export const SANDBOX_FRAME_TIMEOUT_MS = 50;

export type DrawCommand =
  | { op: "save" }
  | { op: "restore" }
  | { op: "translate"; x: number; y: number }
  | { op: "scale"; sx: number; sy: number }
  | { op: "rotate"; rad: number }
  | { op: "setAlpha"; alpha: number }
  | {
      op: "glassCard";
      x: number;
      y: number;
      w: number;
      h: number;
      radius?: number;
      fill?: string;
      stroke?: string;
      shadow?: boolean;
    }
  | {
      op: "roundedRect";
      x: number;
      y: number;
      w: number;
      h: number;
      r?: number;
      fill?: string;
      stroke?: string;
      lineWidth?: number;
    }
  | {
      op: "rect";
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      stroke?: string;
      lineWidth?: number;
    }
  | {
      op: "circle";
      cx: number;
      cy: number;
      r: number;
      fill?: string;
      stroke?: string;
      lineWidth?: number;
    }
  | {
      op: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: string;
      lineWidth?: number;
      lineCap?: "butt" | "round" | "square";
      dash?: number[];
    }
  | {
      op: "path";
      d: string;
      x?: number;
      y?: number;
      scale?: number;
      fill?: string;
      stroke?: string;
      lineWidth?: number;
    }
  | {
      op: "text";
      content: string;
      x: number;
      y: number;
      fontSize?: number;
      fontWeight?: number;
      fontFamily?: "sans" | "mono" | "serif";
      color?: string;
      align?: "left" | "center" | "right";
      baseline?: "top" | "middle" | "bottom" | "alphabetic";
      maxWidth?: number;
    }
  | {
      op: "icon";
      icon: string;
      x: number;
      y: number;
      size: number;
      color: string;
      strokeWidth?: number;
      drawProgress?: number;
    };

export interface SandboxCardState {
  progress: number;
  elapsedSec: number;
  durationSec: number;
  width: number;
  height: number;
  scale: number;
}

export interface SandboxExecutionRequest {
  uri: string;
  sha256: string;
  code: string;
  card: MotionCardItem;
  state: SandboxCardState;
  theme: ThemeTokens;
  timeoutMs?: number;
}

export interface SandboxExecutionResult {
  ok: boolean;
  width: number;
  height: number;
  commands: DrawCommand[];
  errorCode?: string;
  errorMessage?: string;
}

export interface SandboxExecutor {
  executeFrame(req: SandboxExecutionRequest): Promise<SandboxExecutionResult>;
  invalidate?(uri: string): void;
  dispose?(): void;
}

function fin(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function safeStr(v: unknown, maxLen = 1000): string | undefined {
  if (typeof v !== "string") return undefined;
  return v.length > maxLen ? v.slice(0, maxLen) : v;
}

export function sanitizeDrawCommands(raw: unknown): { commands: DrawCommand[]; truncated: boolean } {
  if (!Array.isArray(raw)) return { commands: [], truncated: false };
  const truncated = raw.length > MAX_SANDBOX_DRAW_COMMANDS;
  const limit = Math.min(raw.length, MAX_SANDBOX_DRAW_COMMANDS);
  const out: DrawCommand[] = [];
  for (let i = 0; i < limit; i++) {
    const cmd = raw[i];
    if (!cmd || typeof cmd !== "object") continue;
    const c = cmd as Record<string, unknown>;
    switch (c.op) {
      case "save":
      case "restore":
        out.push({ op: c.op });
        break;
      case "translate":
        out.push({ op: "translate", x: fin(c.x), y: fin(c.y) });
        break;
      case "scale":
        out.push({ op: "scale", sx: fin(c.sx, 1), sy: fin(c.sy, fin(c.sx, 1)) });
        break;
      case "rotate":
        out.push({ op: "rotate", rad: fin(c.rad) });
        break;
      case "setAlpha":
        out.push({ op: "setAlpha", alpha: clamp01(fin(c.alpha, 1)) });
        break;
      case "glassCard":
        out.push({
          op: "glassCard",
          x: fin(c.x),
          y: fin(c.y),
          w: Math.max(0, fin(c.w)),
          h: Math.max(0, fin(c.h)),
          ...(c.radius !== undefined ? { radius: Math.max(0, fin(c.radius)) } : {}),
          ...(safeStr(c.fill, 128) ? { fill: safeStr(c.fill, 128) } : {}),
          ...(safeStr(c.stroke, 128) ? { stroke: safeStr(c.stroke, 128) } : {}),
          ...(typeof c.shadow === "boolean" ? { shadow: c.shadow } : {}),
        });
        break;
      case "roundedRect":
        out.push({
          op: "roundedRect",
          x: fin(c.x),
          y: fin(c.y),
          w: Math.max(0, fin(c.w)),
          h: Math.max(0, fin(c.h)),
          ...(c.r !== undefined ? { r: Math.max(0, fin(c.r)) } : {}),
          ...(safeStr(c.fill, 128) ? { fill: safeStr(c.fill, 128) } : {}),
          ...(safeStr(c.stroke, 128) ? { stroke: safeStr(c.stroke, 128) } : {}),
          ...(c.lineWidth !== undefined ? { lineWidth: Math.max(0, fin(c.lineWidth, 1)) } : {}),
        });
        break;
      case "rect":
        out.push({
          op: "rect",
          x: fin(c.x),
          y: fin(c.y),
          w: Math.max(0, fin(c.w)),
          h: Math.max(0, fin(c.h)),
          ...(safeStr(c.fill, 128) ? { fill: safeStr(c.fill, 128) } : {}),
          ...(safeStr(c.stroke, 128) ? { stroke: safeStr(c.stroke, 128) } : {}),
          ...(c.lineWidth !== undefined ? { lineWidth: Math.max(0, fin(c.lineWidth, 1)) } : {}),
        });
        break;
      case "circle":
        out.push({
          op: "circle",
          cx: fin(c.cx),
          cy: fin(c.cy),
          r: Math.max(0, fin(c.r)),
          ...(safeStr(c.fill, 128) ? { fill: safeStr(c.fill, 128) } : {}),
          ...(safeStr(c.stroke, 128) ? { stroke: safeStr(c.stroke, 128) } : {}),
          ...(c.lineWidth !== undefined ? { lineWidth: Math.max(0, fin(c.lineWidth, 1)) } : {}),
        });
        break;
      case "line":
        out.push({
          op: "line",
          x1: fin(c.x1),
          y1: fin(c.y1),
          x2: fin(c.x2),
          y2: fin(c.y2),
          stroke: safeStr(c.stroke, 128) ?? "#ffffff",
          ...(c.lineWidth !== undefined ? { lineWidth: Math.max(0.25, fin(c.lineWidth, 2)) } : {}),
          ...(c.lineCap === "butt" || c.lineCap === "round" || c.lineCap === "square"
            ? { lineCap: c.lineCap }
            : {}),
          ...(Array.isArray(c.dash)
            ? { dash: c.dash.slice(0, 8).map((n) => Math.max(0, fin(n))) }
            : {}),
        });
        break;
      case "path": {
        const d = safeStr(c.d, 16000);
        if (!d) break;
        out.push({
          op: "path",
          d,
          ...(c.x !== undefined ? { x: fin(c.x) } : {}),
          ...(c.y !== undefined ? { y: fin(c.y) } : {}),
          ...(c.scale !== undefined ? { scale: fin(c.scale, 1) } : {}),
          ...(safeStr(c.fill, 128) ? { fill: safeStr(c.fill, 128) } : {}),
          ...(safeStr(c.stroke, 128) ? { stroke: safeStr(c.stroke, 128) } : {}),
          ...(c.lineWidth !== undefined ? { lineWidth: Math.max(0, fin(c.lineWidth, 2)) } : {}),
        });
        break;
      }
      case "text": {
        const content = safeStr(c.content, 2000) ?? "";
        out.push({
          op: "text",
          content,
          x: fin(c.x),
          y: fin(c.y),
          ...(c.fontSize !== undefined ? { fontSize: Math.max(6, Math.min(240, fin(c.fontSize, 16))) } : {}),
          ...(c.fontWeight !== undefined ? { fontWeight: Math.max(100, Math.min(900, fin(c.fontWeight, 500))) } : {}),
          ...(c.fontFamily === "sans" || c.fontFamily === "mono" || c.fontFamily === "serif"
            ? { fontFamily: c.fontFamily }
            : {}),
          ...(safeStr(c.color, 128) ? { color: safeStr(c.color, 128) } : {}),
          ...(c.align === "left" || c.align === "center" || c.align === "right" ? { align: c.align } : {}),
          ...(c.baseline === "top" || c.baseline === "middle" || c.baseline === "bottom" || c.baseline === "alphabetic"
            ? { baseline: c.baseline }
            : {}),
          ...(c.maxWidth !== undefined ? { maxWidth: Math.max(1, fin(c.maxWidth, 680)) } : {}),
        });
        break;
      }
      case "icon": {
        const icon = safeStr(c.icon, 256);
        if (!icon) break;
        out.push({
          op: "icon",
          icon,
          x: fin(c.x),
          y: fin(c.y),
          size: Math.max(4, Math.min(512, fin(c.size, 24))),
          color: safeStr(c.color, 128) ?? "#ffffff",
          ...(c.strokeWidth !== undefined ? { strokeWidth: Math.max(0.5, fin(c.strokeWidth, 2)) } : {}),
          ...(c.drawProgress !== undefined ? { drawProgress: clamp01(fin(c.drawProgress, 1)) } : {}),
        });
        break;
      }
    }
  }
  return { commands: out, truncated };
}

export function executeDrawCommands(
  ctx: CanvasRenderingContext2D,
  commands: readonly DrawCommand[],
  box: { x: number; y: number; width: number; height: number; drawScale: number; logicalW: number; logicalH: number },
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  const unitFrame: MotionFrame = {
    ctx,
    width: box.logicalW,
    height: box.logicalH,
    baseS: 1,
    s: 1,
    cardScale: 1,
    fontScale: 1,
    portrait: box.height > box.width,
    theme,
  };

  ctx.save();
  ctx.translate(box.x, box.y);
  ctx.scale(box.drawScale, box.drawScale);

  let depth = 0;
  for (const cmd of commands) {
    switch (cmd.op) {
      case "save":
        if (depth < 32) {
          ctx.save();
          depth += 1;
        }
        break;
      case "restore":
        if (depth > 0) {
          ctx.restore();
          depth -= 1;
        }
        break;
      case "translate":
        ctx.translate(cmd.x, cmd.y);
        break;
      case "scale":
        ctx.scale(cmd.sx, cmd.sy);
        break;
      case "rotate":
        ctx.rotate(cmd.rad);
        break;
      case "setAlpha":
        ctx.globalAlpha = clamp01(cmd.alpha);
        break;
      case "glassCard":
        drawCardSurface(unitFrame, cmd.x, cmd.y, cmd.w, cmd.h, {
          ...(cmd.radius !== undefined ? { radius: cmd.radius } : {}),
          fill: cmd.fill ?? withAlpha(theme.surface, 0.84),
          stroke: cmd.stroke ?? theme.hairline,
          shadow: cmd.shadow ?? theme.mode === "light",
        });
        break;
      case "roundedRect":
        roundedRect(ctx, cmd.x, cmd.y, cmd.w, cmd.h, cmd.r ?? 0);
        if (cmd.fill) {
          ctx.fillStyle = cmd.fill;
          ctx.fill();
        }
        if (cmd.stroke) {
          ctx.strokeStyle = cmd.stroke;
          ctx.lineWidth = cmd.lineWidth ?? 1;
          ctx.stroke();
        }
        break;
      case "rect":
        if (cmd.fill) {
          ctx.fillStyle = cmd.fill;
          ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
        }
        if (cmd.stroke) {
          ctx.strokeStyle = cmd.stroke;
          ctx.lineWidth = cmd.lineWidth ?? 1;
          ctx.strokeRect(cmd.x, cmd.y, cmd.w, cmd.h);
        }
        break;
      case "circle":
        ctx.beginPath();
        ctx.arc(cmd.cx, cmd.cy, cmd.r, 0, Math.PI * 2);
        if (cmd.fill) {
          ctx.fillStyle = cmd.fill;
          ctx.fill();
        }
        if (cmd.stroke) {
          ctx.strokeStyle = cmd.stroke;
          ctx.lineWidth = cmd.lineWidth ?? 1;
          ctx.stroke();
        }
        break;
      case "line":
        ctx.save();
        ctx.strokeStyle = cmd.stroke;
        ctx.lineWidth = cmd.lineWidth ?? 2;
        if (cmd.lineCap) ctx.lineCap = cmd.lineCap;
        if (cmd.dash && typeof ctx.setLineDash === "function") ctx.setLineDash(cmd.dash);
        ctx.beginPath();
        ctx.moveTo(cmd.x1, cmd.y1);
        ctx.lineTo(cmd.x2, cmd.y2);
        ctx.stroke();
        ctx.restore();
        break;
      case "path":
        if (typeof Path2D === "function") {
          ctx.save();
          if (cmd.x || cmd.y) ctx.translate(cmd.x ?? 0, cmd.y ?? 0);
          if (cmd.scale && cmd.scale !== 1) ctx.scale(cmd.scale, cmd.scale);
          const p = new Path2D(cmd.d);
          if (cmd.fill) {
            ctx.fillStyle = cmd.fill;
            ctx.fill(p);
          }
          if (cmd.stroke) {
            ctx.strokeStyle = cmd.stroke;
            ctx.lineWidth = cmd.lineWidth ?? 2;
            ctx.stroke(p);
          }
          ctx.restore();
        }
        break;
      case "text": {
        const fam =
          cmd.fontFamily === "mono"
            ? theme.fontMono
            : cmd.fontFamily === "serif"
              ? theme.fontSerif
              : theme.fontSans;
        setFont(ctx, Math.round(cmd.fontWeight ?? 500), cmd.fontSize ?? 16, fam);
        ctx.fillStyle = cmd.color ?? theme.text;
        ctx.textAlign = cmd.align ?? "left";
        ctx.textBaseline = cmd.baseline ?? "top";
        if (cmd.maxWidth !== undefined) {
          ctx.fillText(cmd.content, cmd.x, cmd.y, cmd.maxWidth);
        } else {
          ctx.fillText(cmd.content, cmd.x, cmd.y);
        }
        break;
      }
      case "icon":
        drawVectorIcon(ctx, cmd.icon, cmd.x, cmd.y, cmd.size, {
          color: cmd.color,
          strokeWidth: cmd.strokeWidth ?? 2,
          drawProgress: cmd.drawProgress ?? 1,
        });
        break;
    }
  }
  while (depth > 0) {
    ctx.restore();
    depth -= 1;
  }
  ctx.restore();
}

function normalizeEsmModuleForWorker(source: string): string {
  if (/^\s*import\b|\bimport\s*\(/m.test(source)) {
    throw new Error("社区代码卡片禁止使用 ES import / 动态 import()");
  }
  let code = source;
  code = code.replace(/^\s*export\s+async\s+function\s+/gm, "async function ");
  code = code.replace(/^\s*export\s+function\s+/gm, "function ");
  code = code.replace(/^\s*export\s+const\s+/gm, "const ");
  code = code.replace(/^\s*export\s+let\s+/gm, "let ");
  code = code.replace(/^\s*export\s+var\s+/gm, "var ");
  code = code.replace(/^\s*export\s+default\s+/gm, "const __defaultExport = ");
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?/gm, "");
  return code;
}

function buildZeroEvalWorkerScript(moduleSource: string): string {
  const transformed = normalizeEsmModuleForWorker(moduleSource);
  return `"use strict";
const __blockedGlobals = [
  "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "importScripts",
  "BroadcastChannel", "Worker", "SharedWorker", "indexedDB", "caches",
  "localStorage", "sessionStorage"
];
for (const __g of __blockedGlobals) {
  try {
    Object.defineProperty(self, __g, { value: undefined, writable: false, configurable: false });
  } catch (_) {
    try { self[__g] = undefined; } catch (_) {}
  }
}

const __postMessage = self.postMessage.bind(self);

const __userFactory = (function(
  fetch, XMLHttpRequest, WebSocket, EventSource, importScripts,
  BroadcastChannel, Worker, SharedWorker, indexedDB, caches,
  localStorage, sessionStorage, navigator, location, self, globalThis,
  window, postMessage, addEventListener, setTimeout, setInterval
) {
  "use strict";
  let __defaultExport = undefined;
  ${transformed}
  const __measure =
    typeof measure === "function"
      ? measure
      : (__defaultExport && typeof __defaultExport.measure === "function" ? __defaultExport.measure : null);
  const __render =
    typeof render === "function"
      ? render
      : (__defaultExport && typeof __defaultExport.render === "function" ? __defaultExport.render : null);
  return { measure: __measure, render: __render };
});

let __mod = null;
try {
  __mod = __userFactory();
} catch (initErr) {
  __mod = { __initError: String(initErr && initErr.message ? initErr.message : initErr) };
}

self.onmessage = function(ev) {
  const msg = ev.data || {};
  const reqId = msg.reqId;
  if (__mod && __mod.__initError) {
    __postMessage({ reqId, ok: false, errorCode: "CUSTOM_CODE_INIT_ERROR", errorMessage: __mod.__initError });
    return;
  }
  try {
    const card = msg.card || {};
    const state = msg.state || {};
    const theme = msg.theme || {};
    let dims = { width: 680, height: 340 };
    if (typeof __mod.measure === "function") {
      const m = __mod.measure(card, { width: state.width, height: state.height, scale: state.scale, theme });
      if (m && typeof m.width === "number" && Number.isFinite(m.width) && typeof m.height === "number" && Number.isFinite(m.height)) {
        dims = {
          width: Math.max(40, Math.min(3840, m.width)),
          height: Math.max(32, Math.min(2160, m.height)),
        };
      }
    }
    const commands = [];
    const cap = ${MAX_SANDBOX_DRAW_COMMANDS};
    const pushCmd = (c) => { if (commands.length < cap) commands.push(c); };
    const draw = {
      save: () => pushCmd({ op: "save" }),
      restore: () => pushCmd({ op: "restore" }),
      translate: (x, y) => pushCmd({ op: "translate", x, y }),
      scale: (sx, sy) => pushCmd({ op: "scale", sx, sy }),
      rotate: (rad) => pushCmd({ op: "rotate", rad }),
      setAlpha: (alpha) => pushCmd({ op: "setAlpha", alpha }),
      glassCard: (x, y, w, h, opts) => pushCmd({ op: "glassCard", x, y, w, h, ...(opts || {}) }),
      roundedRect: (x, y, w, h, r, opts) => pushCmd({ op: "roundedRect", x, y, w, h, r, ...(opts || {}) }),
      rect: (x, y, w, h, opts) => pushCmd({ op: "rect", x, y, w, h, ...(opts || {}) }),
      fillRect: (x, y, w, h, fill) => pushCmd({ op: "rect", x, y, w, h, fill }),
      circle: (cx, cy, r, opts) => pushCmd({ op: "circle", cx, cy, r, ...(opts || {}) }),
      line: (x1, y1, x2, y2, opts) => pushCmd({ op: "line", x1, y1, x2, y2, ...(opts || {}) }),
      path: (d, opts) => pushCmd({ op: "path", d, ...(opts || {}) }),
      text: (content, x, y, opts) => pushCmd({ op: "text", content: String(content ?? ""), x, y, ...(opts || {}) }),
      fillText: (content, x, y, opts) => pushCmd({ op: "text", content: String(content ?? ""), x, y, ...(opts || {}) }),
      icon: (icon, x, y, size, opts) => pushCmd({ op: "icon", icon, x, y, size, ...(opts || {}) }),
    };
    if (typeof __mod.render === "function") {
      __mod.render(draw, card, { ...state, width: dims.width, height: dims.height }, theme);
    }
    __postMessage({ reqId, ok: true, width: dims.width, height: dims.height, commands });
  } catch (runErr) {
    __postMessage({
      reqId,
      ok: false,
      errorCode: "CUSTOM_CODE_RUNTIME_ERROR",
      errorMessage: String(runErr && runErr.message ? runErr.message : runErr),
    });
  }
};
`;
}

interface WorkerSlot {
  key: string;
  worker: Worker;
  blobUrl: string;
  nextReqId: number;
  pending: Map<number, (res: SandboxExecutionResult) => void>;
}

export class BlobWorkerSandboxExecutor implements SandboxExecutor {
  private readonly workers = new Map<string, WorkerSlot>();
  private readonly queueByUri = new Map<string, Promise<void>>();

  private getOrCreateSlot(uri: string, sha256: string, code: string): WorkerSlot {
    const key = `${uri}@${sha256}`;
    const existing = this.workers.get(key);
    if (existing) return existing;

    // Close any older sha worker for the same URI
    for (const [oldKey, oldSlot] of this.workers.entries()) {
      if (oldKey.startsWith(`${uri}@`)) {
        this.destroySlot(oldKey, oldSlot);
      }
    }

    const script = buildZeroEvalWorkerScript(code);
    const blob = new Blob([script], { type: "application/javascript" });
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    const slot: WorkerSlot = {
      key,
      worker,
      blobUrl,
      nextReqId: 1,
      pending: new Map(),
    };
    worker.onmessage = (ev: MessageEvent) => {
      const msg = (ev.data ?? {}) as {
        reqId?: number;
        ok?: boolean;
        width?: number;
        height?: number;
        commands?: unknown;
        errorCode?: string;
        errorMessage?: string;
      };
      if (typeof msg.reqId !== "number") return;
      const resolve = slot.pending.get(msg.reqId);
      if (!resolve) return;
      slot.pending.delete(msg.reqId);
      if (!msg.ok) {
        resolve({
          ok: false,
          width: 680,
          height: 340,
          commands: [],
          errorCode: msg.errorCode || "CUSTOM_CODE_RUNTIME_ERROR",
          errorMessage: msg.errorMessage || "社区代码执行失败",
        });
        return;
      }
      const { commands } = sanitizeDrawCommands(msg.commands);
      resolve({
        ok: true,
        width: fin(msg.width, 680),
        height: fin(msg.height, 340),
        commands,
      });
    };
    worker.onerror = (err) => {
      const message = err?.message || "Web Worker 脚本执行异常";
      for (const resolve of slot.pending.values()) {
        resolve({
          ok: false,
          width: 680,
          height: 340,
          commands: [],
          errorCode: "CUSTOM_CODE_WORKER_ERROR",
          errorMessage: message,
        });
      }
      slot.pending.clear();
      this.destroySlot(key, slot);
    };
    this.workers.set(key, slot);
    return slot;
  }

  private destroySlot(key: string, slot: WorkerSlot): void {
    this.workers.delete(key);
    try {
      slot.worker.terminate();
    } catch {
      // ignore
    }
    try {
      URL.revokeObjectURL(slot.blobUrl);
    } catch {
      // ignore
    }
  }

  executeFrame(req: SandboxExecutionRequest): Promise<SandboxExecutionResult> {
    if (typeof Worker === "undefined" || typeof Blob === "undefined") {
      return Promise.resolve({
        ok: false,
        width: 680,
        height: 340,
        commands: [],
        errorCode: "CUSTOM_CODE_NO_WORKER",
        errorMessage: "当前环境不支持 Web Worker 沙箱",
      });
    }

    const timeoutMs = Math.max(10, Math.min(2000, req.timeoutMs ?? SANDBOX_FRAME_TIMEOUT_MS));
    const prevChain = this.queueByUri.get(req.uri) ?? Promise.resolve();
    const resultPromise = prevChain.then(
      () =>
        new Promise<SandboxExecutionResult>((resolve) => {
          let slot: WorkerSlot;
          try {
            slot = this.getOrCreateSlot(req.uri, req.sha256, req.code);
          } catch (err) {
            resolve({
              ok: false,
              width: 680,
              height: 340,
              commands: [],
              errorCode: "CUSTOM_CODE_COMPILE_ERROR",
              errorMessage: err instanceof Error ? err.message : String(err),
            });
            return;
          }

          const reqId = slot.nextReqId++;
          const timer = setTimeout(() => {
            if (!slot.pending.has(reqId)) return;
            slot.pending.delete(reqId);
            this.destroySlot(slot.key, slot);
            resolve({
              ok: false,
              width: 680,
              height: 340,
              commands: [],
              errorCode: "CUSTOM_CODE_TIMEOUT",
              errorMessage: `自定义代码卡片单帧执行超时（>${timeoutMs}ms），已强制熔断`,
            });
          }, timeoutMs);

          slot.pending.set(reqId, (res) => {
            clearTimeout(timer);
            resolve(res);
          });

          try {
            slot.worker.postMessage({
              reqId,
              card: req.card,
              state: req.state,
              theme: req.theme,
            });
          } catch (postErr) {
            clearTimeout(timer);
            slot.pending.delete(reqId);
            this.destroySlot(slot.key, slot);
            resolve({
              ok: false,
              width: 680,
              height: 340,
              commands: [],
              errorCode: "CUSTOM_CODE_POST_ERROR",
              errorMessage: postErr instanceof Error ? postErr.message : String(postErr),
            });
          }
        }),
    );

    this.queueByUri.set(
      req.uri,
      resultPromise.then(
        () => {},
        () => {},
      ),
    );
    return resultPromise;
  }

  invalidate(uri: string): void {
    for (const [key, slot] of Array.from(this.workers.entries())) {
      if (key.startsWith(`${uri}@`)) {
        this.destroySlot(key, slot);
      }
    }
  }

  dispose(): void {
    for (const [key, slot] of Array.from(this.workers.entries())) {
      this.destroySlot(key, slot);
    }
    this.queueByUri.clear();
  }
}
