import { describe, expect, it, vi } from "vitest";
import { createBlankStudioProject, DEFAULT_THEME_TOKENS, type MotionCardItem } from "@mappie/schema";
import { analyzeLayoutElements } from "./engine.js";
import { createMotionFrame } from "./motion-kit.js";
import {
  CustomMotionRegistry,
  type CustomMotionBundleLoader,
  type MotionAssetBundle,
} from "./custom-motion-registry.js";
import { parseDeclarativeMotionSpec, renderDeclarativeMotionCard } from "./custom-motion-declarative.js";
import { evaluateMotionExpr, interpolateTemplateString } from "./custom-motion-expr.js";
import {
  MAX_SANDBOX_DRAW_COMMANDS,
  sanitizeDrawCommands,
  type SandboxExecutor,
} from "./custom-motion-sandbox.js";
import {
  renderSvgTemplateFrameMarkup,
  sanitizeCustomMotionSvg,
} from "./custom-motion-svg.js";

function makeRecordingCanvasCtx() {
  const fillTexts: Array<{ text: string; x: number; y: number }> = [];
  const fillRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const filledBoxes: Array<{ width: number; height: number }> = [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const resetBox = () => {
    minX = Infinity;
    maxX = -Infinity;
    minY = Infinity;
    maxY = -Infinity;
  };
  const trackPt = (x: number, y: number) => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  };

  const ctx = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    textAlign: "left",
    textBaseline: "top",
    globalAlpha: 1,
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetY: 0,
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(() => resetBox()),
    closePath: vi.fn(),
    rect: vi.fn((x: number, y: number, w: number, h: number) => {
      trackPt(x, y);
      trackPt(x + w, y + h);
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => fillRects.push({ x, y, w, h })),
    strokeRect: vi.fn(),
    moveTo: vi.fn((x: number, y: number) => trackPt(x, y)),
    lineTo: vi.fn((x: number, y: number) => trackPt(x, y)),
    arcTo: vi.fn((x1: number, y1: number, x2: number, y2: number) => {
      trackPt(x1, y1);
      trackPt(x2, y2);
    }),
    arc: vi.fn(),
    fill: vi.fn(() => {
      if (Number.isFinite(minX) && Number.isFinite(maxX)) {
        filledBoxes.push({ width: maxX - minX, height: maxY - minY });
      }
    }),
    stroke: vi.fn(),
    clip: vi.fn(),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
    measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
    fillText: vi.fn((text: string, x: number, y: number) => {
      fillTexts.push({ text: String(text), x, y });
    }),
  } as unknown as CanvasRenderingContext2D;

  return { ctx, fillTexts, fillRects, filledBoxes };
}

describe("custom motion cards (expr + Track A declarative/SVG + Track B sandbox)", () => {
  it("evaluates safe expressions without eval and blocks prototype traversal", () => {
    const scope = {
      progress: 0.5,
      item: { value: 0.5, decimals: 2, unit: "ms" },
      theme: DEFAULT_THEME_TOKENS,
    };
    expect(evaluateMotionExpr("easeOutCubic(clamp(progress * 2, 0, 1))", scope)).toBeCloseTo(1, 5);
    expect(evaluateMotionExpr("formatNumber(item.value, item.decimals)", scope)).toBe("0.50");
    expect(interpolateTemplateString("{{item.value >= 0.5 ? 'OK' : 'LOW'}}: {{formatNumber(item.value, 2)}} {{item.unit}}", scope)).toBe("OK: 0.50 ms");
    expect(evaluateMotionExpr("item.__proto__", scope)).toBeUndefined();
    expect(evaluateMotionExpr("item.constructor", scope)).toBeUndefined();
    expect(() => evaluateMotionExpr("globalThis.fetch('https://x.test')", scope)).toThrow();
  });

  it("Track A1: renders declarative motion-spec.json with 0.50 formatting, bar growth over progress, and bounds", () => {
    const spec = parseDeclarativeMotionSpec({
      schemaVersion: 1,
      kind: "declarative-motion",
      width: 680,
      height: "92 + count * 56",
      background: "card",
      nodes: [
        { type: "text", x: 24, y: 20, content: "{{card.title}}", fontSize: 22, fontWeight: 700 },
        {
          type: "repeat",
          from: "items",
          startX: 24,
          startY: 74,
          stepY: 56,
          children: [
            { type: "text", x: 0, y: 0, content: "{{item.label}}", fontSize: 16 },
            {
              type: "rect",
              x: 0,
              y: 26,
              width: "max(4, item.value * 400 * easeOutCubic(progress))",
              height: 16,
              radius: 8,
              fill: "theme.accent",
            },
            {
              type: "text",
              x: 420,
              y: 22,
              content: "{{formatNumber(item.value, item.decimals ?? 2)}}x",
              fontSize: 16,
            },
          ],
        },
      ],
    });

    const card: MotionCardItem = {
      id: "decl-1",
      template: "asset://local/decl-bars",
      title: "Model Speedup",
      anchor: "center",
      backdropDim: 0,
      items: [
        { label: "Baseline", value: 0.5, decimals: 2 },
        { label: "Accelerated", value: 1.0, decimals: 2 },
      ],
      from: { sec: 0 },
      to: { sec: 4 },
    };

    const recEarly = makeRecordingCanvasCtx();
    const fEarly = createMotionFrame(recEarly.ctx, 1920, 1080, DEFAULT_THEME_TOKENS);
    const boundsEarly = renderDeclarativeMotionCard(
      fEarly,
      spec,
      card,
      { progress: 0.2, elapsedSec: 0.8, durationSec: 4 },
      DEFAULT_THEME_TOKENS,
    );

    const recLate = makeRecordingCanvasCtx();
    const fLate = createMotionFrame(recLate.ctx, 1920, 1080, DEFAULT_THEME_TOKENS);
    const boundsLate = renderDeclarativeMotionCard(
      fLate,
      spec,
      card,
      { progress: 1.0, elapsedSec: 4.0, durationSec: 4 },
      DEFAULT_THEME_TOKENS,
    );

    expect(boundsEarly.width).toBe(680);
    expect(boundsEarly.height).toBe(92 + 2 * 56);
    expect(recLate.fillTexts.map((t) => t.text)).toContain("0.50x");
    expect(recLate.fillTexts.map((t) => t.text)).toContain("1.00x");

    const earlyBarW = recEarly.filledBoxes.find((b) => Math.abs(b.height - 16) < 0.5)?.width ?? 0;
    const lateBarW = recLate.filledBoxes.find((b) => Math.abs(b.height - 16) < 0.5)?.width ?? 0;
    expect(lateBarW).toBeGreaterThan(earlyBarW);
    expect(lateBarW).toBeCloseTo(200, 1);
    expect(boundsLate.x).toBeGreaterThan(0);
    expect(boundsLate.y).toBeGreaterThan(0);
  });

  it("Track A2: interpolates frame-driven SVG {{expr}} + data-pie-anim and rejects unsafe SVG markup", () => {
    const safeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 180">
      <rect x="20" y="60" width="0" height="24" fill="{{theme.accent}}" data-pie-anim="width: 0 -> 300, ease: easeOutCubic" />
      <text x="20" y="40">{{formatNumber(card.params.score, 2)}}</text>
    </svg>`;
    const parsed = sanitizeCustomMotionSvg(safeSvg);
    const card: MotionCardItem = {
      id: "svg-1",
      template: "asset://local/svg-bars",
      title: "SVG Gauge",
      anchor: "top-right",
      backdropDim: 0,
      items: [],
      params: { score: 0.5 },
      from: { sec: 0 },
      to: { sec: 4 },
    };

    const earlyMarkup = renderSvgTemplateFrameMarkup(parsed, card, {
      progress: 0.2,
      elapsedSec: 0.8,
      durationSec: 4,
      scale: 1,
    });
    const lateMarkup = renderSvgTemplateFrameMarkup(parsed, card, {
      progress: 1.0,
      elapsedSec: 4,
      durationSec: 4,
      scale: 1,
    });

    const wEarly = Number(earlyMarkup.match(/width="([^"]+)"/)?.[1]);
    const wLate = Number(lateMarkup.match(/width="([^"]+)"/)?.[1]);
    expect(wEarly).toBeGreaterThan(0);
    expect(wEarly).toBeLessThan(300);
    expect(wLate).toBe(300);
    expect(lateMarkup).toContain(">0.50</text>");

    // Security rejections
    expect(() => sanitizeCustomMotionSvg(`<svg><script>alert(1)</script></svg>`)).toThrow();
    expect(() => sanitizeCustomMotionSvg(`<svg onload="alert(1)"></svg>`)).toThrow();
    expect(() => sanitizeCustomMotionSvg(`<svg><foreignObject /></svg>`)).toThrow();
    expect(() => sanitizeCustomMotionSvg(`<svg><image href="https://evil.test/x.png"/></svg>`)).toThrow();
    expect(() => sanitizeCustomMotionSvg(`<svg><a href="javascript:alert(1)"></a></svg>`)).toThrow();
  });

  it("Track B: caps draw commands at 2000, blocks unapproved code + emits layout warning, and executes when SHA-256 approved", async () => {
    const oversized = Array.from({ length: MAX_SANDBOX_DRAW_COMMANDS + 150 }, (_, i) => ({
      op: "rect",
      x: i,
      y: 0,
      w: 2,
      h: 2,
      fill: "#ffffff",
    }));
    const { commands, truncated } = sanitizeDrawCommands(oversized);
    expect(truncated).toBe(true);
    expect(commands).toHaveLength(MAX_SANDBOX_DRAW_COMMANDS);

    let approved = false;
    let fakeTimeout = false;
    const bundleLoader: CustomMotionBundleLoader = async (uri) =>
      ({
        uri,
        source: "local",
        id: "scripted-chart",
        manifest: { id: "scripted-chart", name: "Scripted Chart", kind: "motion", entry: "card.mjs", trustLevel: "community-code" },
        entryName: "card.mjs",
        entryContent: "export function measure() { return { width: 520, height: 220 }; }",
        entrySha256: "abc123deadbeef",
        trustLevel: "community-code",
        codeApproved: approved,
        trustStatus: approved ? "approved" : "pending",
      }) satisfies MotionAssetBundle;

    const executeSpy = vi.fn(async () =>
      fakeTimeout
        ? {
            ok: false,
            width: 520,
            height: 220,
            commands: [],
            errorCode: "CUSTOM_CODE_TIMEOUT",
            errorMessage: "timed out",
          }
        : {
            ok: true,
            width: 520,
            height: 220,
            commands: [
              { op: "glassCard" as const, x: 0, y: 0, w: 520, h: 220 },
              { op: "text" as const, content: "Sandbox OK 0.50", x: 24, y: 24 },
            ],
          },
    );
    const sandbox: SandboxExecutor = { executeFrame: executeSpy };
    const registry = new CustomMotionRegistry({ loader: bundleLoader, sandbox });

    const proj = createBlankStudioProject();
    const card: MotionCardItem = {
      id: "code-1",
      template: "asset://local/scripted-chart",
      title: "Custom Code Card",
      anchor: "center",
      backdropDim: 0,
      items: [],
      from: { sec: 0 },
      to: { sec: 4 },
    };
    proj.scenes[0]!.motionCards = [card];

    await registry.preloadForProject(proj);

    // 1. Unapproved code NEVER invokes sandbox, draws placeholder & raises CUSTOM_CODE_UNAPPROVED in layout analysis
    expect(registry.getPendingCodeApprovals(proj)).toHaveLength(1);
    const { ctx: cUnapproved } = makeRecordingCanvasCtx();
    const fUnapproved = createMotionFrame(cUnapproved, 1920, 1080, DEFAULT_THEME_TOKENS);
    const unapprovedRes = registry.renderCardSync(fUnapproved, {
      card,
      progress: 0.5,
      opacity: 1,
      elapsedSec: 2,
      durationSec: 4,
    });
    expect(executeSpy).not.toHaveBeenCalled();
    expect(unapprovedRes?.warning?.code).toBe("CUSTOM_CODE_UNAPPROVED");

    const layoutUnapproved = analyzeLayoutElements(
      [
        {
          id: unapprovedRes!.id,
          kind: "motion-card",
          label: unapprovedRes!.title,
          template: unapprovedRes!.template,
          anchor: unapprovedRes!.anchor,
          x: unapprovedRes!.x,
          y: unapprovedRes!.y,
          width: unapprovedRes!.width,
          height: unapprovedRes!.height,
          normBox: [0, 0, 0.3, 0.2],
          opacity: 1,
          warning: unapprovedRes!.warning,
        },
      ],
      1920,
      1080,
    );
    expect(layoutUnapproved.warnings.some((w) => w.includes("CUSTOM_CODE_UNAPPROVED"))).toBe(true);

    // 2. Approved code runs sandbox during prepareCardsForFrame and renders exact measured bounds with zero warnings
    approved = true;
    registry.invalidateUri("asset://local/scripted-chart");
    await registry.preloadForProject(proj);
    expect(registry.getPendingCodeApprovals(proj)).toHaveLength(0);

    const recApproved = makeRecordingCanvasCtx();
    await registry.prepareCardsForFrame(
      recApproved.ctx,
      1920,
      1080,
      [{ card, progress: 0.5, opacity: 1, elapsedSec: 2, durationSec: 4 }],
      DEFAULT_THEME_TOKENS,
    );
    expect(executeSpy).toHaveBeenCalledTimes(1);

    const fApproved = createMotionFrame(recApproved.ctx, 1920, 1080, DEFAULT_THEME_TOKENS);
    const approvedRes = registry.renderCardSync(fApproved, {
      card,
      progress: 0.5,
      opacity: 1,
      elapsedSec: 2,
      durationSec: 4,
    });
    expect(approvedRes?.warning).toBeUndefined();
    expect(approvedRes?.width).toBe(520);
    expect(approvedRes?.height).toBe(220);
    expect(recApproved.fillTexts.map((t) => t.text)).toContain("Sandbox OK 0.50");

    // 3. Sandbox timeout degrades cleanly to warning placeholder
    fakeTimeout = true;
    await registry.prepareCardsForFrame(
      recApproved.ctx,
      1920,
      1080,
      [{ card, progress: 0.75, opacity: 1, elapsedSec: 3, durationSec: 4 }],
      DEFAULT_THEME_TOKENS,
    );
    const timedOutRes = registry.renderCardSync(fApproved, {
      card,
      progress: 0.75,
      opacity: 1,
      elapsedSec: 3,
      durationSec: 4,
    });
    expect(timedOutRes?.warning?.code).toBe("CUSTOM_CODE_TIMEOUT");
  });
});
