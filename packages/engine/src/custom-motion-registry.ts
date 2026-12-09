import {
  DEFAULT_THEME_TOKENS,
  isCustomMotionTemplateUri,
  type DeclarativeMotionSpec,
  type MappieProject,
  type MotionCardItem,
  type ThemeTokens,
} from "@mappie/schema";
import {
  createMotionFrame,
  motionClock,
  resolveCardBox,
  roundedRect,
  scaledWidthCap,
  setFont,
  withAlpha,
  type MotionFrame,
} from "./motion-kit.js";
import {
  measureDeclarativeMotionCard,
  parseDeclarativeMotionSpec,
  renderDeclarativeMotionCard,
} from "./custom-motion-declarative.js";
import {
  defaultBrowserSvgRasterizer,
  drawCustomSvgCardBitmap,
  renderSvgTemplateFrameMarkup,
  resolveSvgCardDimensions,
  sanitizeCustomMotionSvg,
  type ParsedCustomMotionSvg,
  type SvgBitmapLike,
  type SvgRasterizer,
} from "./custom-motion-svg.js";
import {
  BlobWorkerSandboxExecutor,
  executeDrawCommands,
  sanitizeDrawCommands,
  type DrawCommand,
  type SandboxExecutor,
} from "./custom-motion-sandbox.js";

export interface MotionAssetBundle {
  uri: string;
  source: string;
  id: string;
  namespace?: string | null;
  manifest: Record<string, unknown>;
  entryName: string;
  entryContent: string;
  entrySha256: string;
  trustLevel: string;
  codeApproved: boolean;
  trustStatus: "not-required" | "pending" | "approved" | "rejected" | "hash-mismatch" | string;
}

export type CustomMotionBundleLoader = (uri: string) => Promise<MotionAssetBundle>;

export interface PendingCodeMotionApproval {
  uri: string;
  id: string;
  name: string;
  entryName: string;
  entrySha256: string;
  trustStatus: string;
  entryContent: string;
}

export interface CustomCardWarning {
  code: string;
  message: string;
}

export interface CustomRenderedCardResult {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  warning?: CustomCardWarning;
  diagnostics?: CustomCardWarning[];
}

type ParsedBundleEntry =
  | {
      kind: "declarative";
      bundle: MotionAssetBundle;
      spec: DeclarativeMotionSpec;
    }
  | {
      kind: "svg";
      bundle: MotionAssetBundle;
      parsedSvg: ParsedCustomMotionSvg;
    }
  | {
      kind: "code";
      bundle: MotionAssetBundle;
    }
  | {
      kind: "error";
      bundle?: MotionAssetBundle;
      warning: CustomCardWarning;
    };

interface PreparedSvgFrame {
  key: string;
  width: number;
  height: number;
  markup: string;
  bitmap: SvgBitmapLike | null;
}

interface PreparedCodeFrame {
  key: string;
  width: number;
  height: number;
  commands: DrawCommand[];
  warning?: CustomCardWarning;
  diagnostics?: CustomCardWarning[];
}

function stableCardHash(card: MotionCardItem, progress: number, scale: number, theme: ThemeTokens): string {
  const p = Math.round(Math.max(0, Math.min(1, progress)) * 1000);
  const s = Math.round(scale * 1000);
  return `${card.id}|${p}|${s}|${theme.mode}|${theme.accent}|${card.accentColor ?? ""}|${card.title}|${card.subtitle ?? ""}|${JSON.stringify(card.params ?? null)}|${JSON.stringify(card.items ?? [])}`;
}

function renderCustomPlaceholderBox(
  f: MotionFrame,
  card: MotionCardItem,
  theme: ThemeTokens,
  headline: string,
  detail: string,
  warning: CustomCardWarning,
  opacity: number,
  borderColor = "#f59e0b",
): CustomRenderedCardResult {
  const { ctx } = f;
  const scale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
  const cardW = Math.round(Math.min(scaledWidthCap(f, 0.85), 540 * scale));
  const cardH = Math.round(168 * scale);
  const [x, y] = resolveCardBox(f, card.anchor, cardW, cardH);

  ctx.save();
  roundedRect(ctx, x, y, cardW, cardH, 12 * scale);
  ctx.fillStyle = "rgba(24, 18, 12, 0.9)";
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  if (typeof ctx.setLineDash === "function") ctx.setLineDash([8 * scale, 5 * scale]);
  ctx.strokeStyle = withAlpha(borderColor, 0.88);
  ctx.stroke();
  if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);

  setFont(ctx, 700, Math.max(11, 15 * scale), theme.fontSans);
  ctx.fillStyle = "#fcd34d";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(headline, x + 20 * scale, y + 20 * scale, Math.max(40, cardW - 40 * scale));

  setFont(ctx, 500, Math.max(10, 12.5 * scale), theme.fontSans);
  ctx.fillStyle = "#e5e7eb";
  ctx.fillText(card.title || card.template, x + 20 * scale, y + 54 * scale, Math.max(40, cardW - 40 * scale));

  setFont(ctx, 400, Math.max(9, 11.5 * scale), theme.fontMono);
  ctx.fillStyle = withAlpha("#fde68a", 0.9);
  ctx.fillText(detail, x + 20 * scale, y + 88 * scale, Math.max(40, cardW - 40 * scale));

  ctx.fillStyle = withAlpha("#9ca3af", 0.9);
  ctx.fillText(card.template, x + 20 * scale, y + 122 * scale, Math.max(40, cardW - 40 * scale));
  ctx.restore();

  return {
    id: card.id,
    template: card.template,
    title: card.title,
    anchor: card.anchor,
    x,
    y,
    width: cardW,
    height: cardH,
    opacity,
    warning,
  };
}

export class CustomMotionRegistry {
  private loader: CustomMotionBundleLoader | null = null;
  private sandbox: SandboxExecutor;
  private svgRasterizer: SvgRasterizer;
  private readonly onAsyncReady?: () => void;

  private readonly parsedByUri = new Map<string, ParsedBundleEntry>();
  private readonly loadingUris = new Map<string, Promise<ParsedBundleEntry>>();
  private readonly svgFrames = new Map<string, PreparedSvgFrame>();
  private readonly svgInflight = new Map<string, Promise<void>>();
  private readonly codeFrames = new Map<string, PreparedCodeFrame>();
  private readonly codeInflight = new Map<string, Promise<void>>();

  constructor(opts?: {
    loader?: CustomMotionBundleLoader;
    sandbox?: SandboxExecutor;
    svgRasterizer?: SvgRasterizer;
    onAsyncReady?: () => void;
  }) {
    this.loader = opts?.loader ?? null;
    this.sandbox = opts?.sandbox ?? new BlobWorkerSandboxExecutor();
    this.svgRasterizer = opts?.svgRasterizer ?? defaultBrowserSvgRasterizer;
    this.onAsyncReady = opts?.onAsyncReady;
  }

  setLoader(loader: CustomMotionBundleLoader | null): void {
    this.loader = loader;
    this.invalidateAll();
  }

  invalidateUri(uri: string): void {
    const clean = uri.trim();
    this.parsedByUri.delete(clean);
    this.loadingUris.delete(clean);
    for (const [k, v] of Array.from(this.svgFrames.entries())) {
      if (k.startsWith(`${clean}::`)) {
        try {
          v.bitmap?.close?.();
        } catch {
          // ignore
        }
        this.svgFrames.delete(k);
      }
    }
    for (const k of Array.from(this.codeFrames.keys())) {
      if (k.startsWith(`${clean}::`)) this.codeFrames.delete(k);
    }
    this.sandbox.invalidate?.(clean);
  }

  invalidateAll(): void {
    this.parsedByUri.clear();
    this.loadingUris.clear();
    for (const v of this.svgFrames.values()) {
      try {
        v.bitmap?.close?.();
      } catch {
        // ignore
      }
    }
    this.svgFrames.clear();
    this.svgInflight.clear();
    this.codeFrames.clear();
    this.codeInflight.clear();
    this.sandbox.dispose?.();
  }

  dispose(): void {
    this.invalidateAll();
  }

  async ensureLoaded(uri: string): Promise<ParsedBundleEntry> {
    const clean = uri.trim();
    const cached = this.parsedByUri.get(clean);
    if (cached) return cached;

    const inflight = this.loadingUris.get(clean);
    if (inflight) return inflight;

    const task = (async (): Promise<ParsedBundleEntry> => {
      if (!this.loader) {
        const entry: ParsedBundleEntry = {
          kind: "error",
          warning: {
            code: "CUSTOM_MOTION_NO_LOADER",
            message: `当前宿主未配置自定义动效资产加载器，无法加载 ${clean}`,
          },
        };
        this.parsedByUri.set(clean, entry);
        return entry;
      }

      try {
        const bundle = await this.loader(clean);
        if (bundle.trustLevel === "community-code") {
          const entry: ParsedBundleEntry = { kind: "code", bundle };
          this.parsedByUri.set(clean, entry);
          return entry;
        }
        const entryLow = bundle.entryName.toLowerCase();
        if (entryLow.endsWith(".svg")) {
          const parsedSvg = sanitizeCustomMotionSvg(bundle.entryContent);
          const entry: ParsedBundleEntry = { kind: "svg", bundle, parsedSvg };
          this.parsedByUri.set(clean, entry);
          return entry;
        }
        if (entryLow.endsWith(".json")) {
          const spec = parseDeclarativeMotionSpec(bundle.entryContent);
          const entry: ParsedBundleEntry = { kind: "declarative", bundle, spec };
          this.parsedByUri.set(clean, entry);
          return entry;
        }
        if (entryLow.endsWith(".js") || entryLow.endsWith(".mjs")) {
          const entry: ParsedBundleEntry = {
            kind: "error",
            bundle,
            warning: {
              code: "CUSTOM_CODE_WRONG_TRUST_LEVEL",
              message: `脚本入口 ${bundle.entryName} 必须声明 trustLevel: "community-code" 并由用户在 Studio 授权后方可运行`,
            },
          };
          this.parsedByUri.set(clean, entry);
          return entry;
        }
        const entry: ParsedBundleEntry = {
          kind: "error",
          bundle,
          warning: {
            code: "CUSTOM_MOTION_UNSUPPORTED_ENTRY",
            message: `不支持的自定义动效入口格式: ${bundle.entryName}（支持 .json、.svg 或 community-code 的 .mjs）`,
          },
        };
        this.parsedByUri.set(clean, entry);
        return entry;
      } catch (err) {
        const entry: ParsedBundleEntry = {
          kind: "error",
          warning: {
            code: "CUSTOM_MOTION_LOAD_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        };
        this.parsedByUri.set(clean, entry);
        return entry;
      } finally {
        this.loadingUris.delete(clean);
      }
    })();

    this.loadingUris.set(clean, task);
    const resolved = await task;
    if (this.onAsyncReady) this.onAsyncReady();
    return resolved;
  }

  async preloadForProject(project: MappieProject): Promise<void> {
    const uris = new Set<string>();
    for (const scene of project.scenes) {
      for (const mc of scene.motionCards ?? []) {
        if (isCustomMotionTemplateUri(mc.template)) uris.add(mc.template);
      }
    }
    if (uris.size === 0) return;
    await Promise.all(Array.from(uris).map((u) => this.ensureLoaded(u)));
  }

  getPendingCodeApprovals(project?: MappieProject | null): PendingCodeMotionApproval[] {
    const allowedUris = new Set<string>();
    if (project) {
      for (const scene of project.scenes) {
        for (const mc of scene.motionCards ?? []) {
          if (isCustomMotionTemplateUri(mc.template)) allowedUris.add(mc.template);
        }
      }
    }
    const list: PendingCodeMotionApproval[] = [];
    for (const entry of this.parsedByUri.values()) {
      if (entry.kind !== "code") continue;
      if (allowedUris.size > 0 && !allowedUris.has(entry.bundle.uri)) continue;
      if (!entry.bundle.codeApproved) {
        list.push({
          uri: entry.bundle.uri,
          id: entry.bundle.id,
          name:
            typeof entry.bundle.manifest.name === "string" && entry.bundle.manifest.name.trim()
              ? entry.bundle.manifest.name.trim()
              : entry.bundle.id,
          entryName: entry.bundle.entryName,
          entrySha256: entry.bundle.entrySha256,
          trustStatus: entry.bundle.trustStatus,
          entryContent: entry.bundle.entryContent,
        });
      }
    }
    return list;
  }

  private async prepareSvgCardFrame(
    entry: Extract<ParsedBundleEntry, { kind: "svg" }>,
    f: MotionFrame,
    card: MotionCardItem,
    state: { progress: number; elapsedSec: number; durationSec: number },
    theme: ThemeTokens,
  ): Promise<void> {
    const cardScale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
    const frameKey = `${entry.bundle.uri}::${stableCardHash(card, state.progress, cardScale, theme)}`;
    if (this.svgFrames.has(frameKey)) return;
    const inflight = this.svgInflight.get(frameKey);
    if (inflight) {
      await inflight;
      return;
    }
    const p = (async () => {
      const box = resolveSvgCardDimensions(f, entry.parsedSvg, card.anchor);
      const markup = renderSvgTemplateFrameMarkup(
        entry.parsedSvg,
        card,
        {
          progress: state.progress,
          elapsedSec: state.elapsedSec,
          durationSec: state.durationSec,
          scale: cardScale,
        },
        theme,
      );
      let bitmap: SvgBitmapLike | null = null;
      try {
        bitmap = await this.svgRasterizer(markup, box.width, box.height);
      } catch {
        bitmap = null;
      }
      if (this.svgFrames.size >= 192) {
        const oldestKey = this.svgFrames.keys().next().value;
        if (oldestKey) {
          const old = this.svgFrames.get(oldestKey);
          try {
            old?.bitmap?.close?.();
          } catch {
            // ignore
          }
          this.svgFrames.delete(oldestKey);
        }
      }
      this.svgFrames.set(frameKey, {
        key: frameKey,
        width: box.width,
        height: box.height,
        markup,
        bitmap,
      });
    })().finally(() => {
      this.svgInflight.delete(frameKey);
      this.onAsyncReady?.();
    });
    this.svgInflight.set(frameKey, p);
    await p;
  }

  private async prepareCodeCardFrame(
    entry: Extract<ParsedBundleEntry, { kind: "code" }>,
    f: MotionFrame,
    card: MotionCardItem,
    state: { progress: number; elapsedSec: number; durationSec: number },
    theme: ThemeTokens,
  ): Promise<void> {
    if (!entry.bundle.codeApproved) return;
    const cardScale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
    const frameKey = `${entry.bundle.uri}@${entry.bundle.entrySha256}::${stableCardHash(card, state.progress, cardScale, theme)}`;
    if (this.codeFrames.has(frameKey)) return;
    const inflight = this.codeInflight.get(frameKey);
    if (inflight) {
      await inflight;
      return;
    }

    const p = (async () => {
      const res = await this.sandbox.executeFrame({
        uri: entry.bundle.uri,
        sha256: entry.bundle.entrySha256,
        code: entry.bundle.entryContent,
        card,
        state: {
          progress: state.progress,
          elapsedSec: state.elapsedSec,
          durationSec: state.durationSec,
          width: f.width,
          height: f.height,
          scale: cardScale,
        },
        theme,
      });
      if (this.codeFrames.size >= 256) {
        const oldestKey = this.codeFrames.keys().next().value;
        if (oldestKey) this.codeFrames.delete(oldestKey);
      }
      if (!res.ok) {
        this.codeFrames.set(frameKey, {
          key: frameKey,
          width: 540,
          height: 168,
          commands: [],
          warning: {
            code: res.errorCode || "CUSTOM_CODE_RUNTIME_ERROR",
            message: res.errorMessage || "自定义代码卡片执行失败",
          },
        });
      } else {
        const diagnostics: CustomCardWarning[] = [];
        if (res.truncated) {
          diagnostics.push({
            code: "CUSTOM_CODE_COMMANDS_TRUNCATED",
            message: "单帧绘图指令数超过 2000 上限，多余指令已截断",
          });
        }
        for (const w of res.warnings ?? []) {
          diagnostics.push({
            code: "CUSTOM_CODE_DRAW_WARNING",
            message: w,
          });
        }
        const visibleCount = res.visibleDrawCount ?? sanitizeDrawCommands(res.commands).visibleDrawCount;
        if (visibleCount === 0) {
          diagnostics.push({
            code: "CUSTOM_CODE_EMPTY_RENDER",
            message: `代码卡片 render() 执行完成但未产出任何可见绘图指令（rawCommands=${res.rawCommandCount ?? res.commands.length}，请检查 fill/stroke、非零宽高或查阅 /api/contract 中 draw 接口说明）`,
          });
        }
        this.codeFrames.set(frameKey, {
          key: frameKey,
          width: res.width,
          height: res.height,
          commands: res.commands,
          ...(diagnostics.length > 0 ? { diagnostics } : {}),
        });
      }
    })().finally(() => {
      this.codeInflight.delete(frameKey);
      this.onAsyncReady?.();
    });
    this.codeInflight.set(frameKey, p);
    await p;
  }

  /**
   * Prepare async custom motion cards (SVG rasterization + sandboxed Track B scripts)
   * ahead of synchronous `renderOverlay2D`, e.g. during export, storyboard strip, or `layout_dump`.
   */
  async prepareCardsForFrame(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    cards: ReadonlyArray<{ card: MotionCardItem; progress: number; opacity: number; elapsedSec?: number; durationSec?: number }>,
    theme: ThemeTokens = DEFAULT_THEME_TOKENS,
  ): Promise<void> {
    const customCards = cards.filter((c) => isCustomMotionTemplateUri(c.card.template) && c.opacity > 0.01);
    if (customCards.length === 0) return;

    const entries = await Promise.all(customCards.map((c) => this.ensureLoaded(c.card.template)));
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < customCards.length; i++) {
      const item = customCards[i]!;
      const entry = entries[i]!;
      if (entry.kind !== "svg" && entry.kind !== "code") continue;
      const effectiveTheme: ThemeTokens = item.card.accentColor
        ? { ...theme, accent: item.card.accentColor }
        : theme;
      const frame = createMotionFrame(ctx, width, height, effectiveTheme, item.card.scale ?? 1);
      const clock = motionClock({
        progress: item.progress,
        elapsedSec: item.elapsedSec,
        durationSec: item.durationSec,
      });
      const state = {
        progress: item.progress,
        elapsedSec: clock.elapsed,
        durationSec: clock.total,
      };
      if (entry.kind === "svg") {
        jobs.push(this.prepareSvgCardFrame(entry, frame, item.card, state, effectiveTheme));
      } else if (entry.kind === "code" && entry.bundle.codeApproved) {
        jobs.push(this.prepareCodeCardFrame(entry, frame, item.card, state, effectiveTheme));
      }
    }
    if (jobs.length > 0) {
      await Promise.all(jobs);
    }
  }

  getLastSvgMarkup(uri: string, cardId: string): string | null {
    for (const [k, v] of Array.from(this.svgFrames.entries()).reverse()) {
      if (k.startsWith(`${uri}::${cardId}|`)) return v.markup;
    }
    return null;
  }

  renderCardSync(
    f: MotionFrame,
    active: {
      card: MotionCardItem;
      progress: number;
      opacity: number;
      elapsedSec?: number;
      durationSec?: number;
    },
    theme: ThemeTokens = DEFAULT_THEME_TOKENS,
  ): CustomRenderedCardResult | null {
    const uri = active.card.template.trim();
    const effectiveTheme: ThemeTokens = active.card.accentColor
      ? { ...theme, accent: active.card.accentColor }
      : theme;
    const clock = motionClock({
      progress: active.progress,
      elapsedSec: active.elapsedSec,
      durationSec: active.durationSec,
    });
    const state = {
      progress: active.progress,
      elapsedSec: clock.elapsed,
      durationSec: clock.total,
    };

    const entry = this.parsedByUri.get(uri);
    if (!entry) {
      void this.ensureLoaded(uri);
      return renderCustomPlaceholderBox(
        f,
        active.card,
        effectiveTheme,
        "正在加载自定义动效卡片…",
        uri,
        { code: "CUSTOM_MOTION_LOADING", message: `自定义动效卡片 ${uri} 正在加载中` },
        active.opacity,
        "#38bdf8",
      );
    }

    if (entry.kind === "error") {
      return renderCustomPlaceholderBox(
        f,
        active.card,
        effectiveTheme,
        "自定义动效卡片加载失败",
        entry.warning.message,
        entry.warning,
        active.opacity,
        "#ef4444",
      );
    }

    if (entry.kind === "declarative") {
      const box = renderDeclarativeMotionCard(f, entry.spec, active.card, state, effectiveTheme);
      return { ...box, opacity: active.opacity };
    }

    if (entry.kind === "svg") {
      const cardScale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
      const frameKey = `${entry.bundle.uri}::${stableCardHash(active.card, state.progress, cardScale, effectiveTheme)}`;
      const cached = this.svgFrames.get(frameKey);
      if (!cached) {
        void this.prepareSvgCardFrame(entry, f, active.card, state, effectiveTheme);
      }
      const bounds = drawCustomSvgCardBitmap(f, active.card, entry.parsedSvg, cached?.bitmap ?? null);
      return {
        ...bounds,
        opacity: active.opacity,
        ...(cached === undefined
          ? {
              warning: {
                code: "CUSTOM_SVG_RASTERIZING",
                message: `自定义 SVG 卡片 ${active.card.id} 正在光栅化当前帧`,
              },
            }
          : {}),
      };
    }

    // Track B: community-code
    if (!entry.bundle.codeApproved) {
      const isMismatch = entry.bundle.trustStatus === "hash-mismatch";
      const code = isMismatch ? "CUSTOM_CODE_HASH_MISMATCH" : "CUSTOM_CODE_UNAPPROVED";
      const headline = isMismatch
        ? "自定义脚本内容已变更，需重新授权"
        : entry.bundle.trustStatus === "rejected"
          ? "自定义脚本卡片已被拒绝运行"
          : "需用户在 Studio 授权运行自定义代码";
      const detail = `SHA-256: ${entry.bundle.entrySha256.slice(0, 16)}… (${entry.bundle.trustStatus})`;
      return renderCustomPlaceholderBox(
        f,
        active.card,
        effectiveTheme,
        headline,
        detail,
        {
          code,
          message: `自定义代码卡片 ${entry.bundle.uri} (${entry.bundle.trustStatus}) 未获 SHA-256 授权，已安全拦截（请用户在 Pie AICut 画面上方授权横幅中审阅并信任，API 不可自动授权）`,
        },
        active.opacity,
        "#f59e0b",
      );
    }

    const cardScale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
    const frameKey = `${entry.bundle.uri}@${entry.bundle.entrySha256}::${stableCardHash(active.card, state.progress, cardScale, effectiveTheme)}`;
    const prepared = this.codeFrames.get(frameKey);
    if (!prepared) {
      void this.prepareCodeCardFrame(entry, f, active.card, state, effectiveTheme);
      return renderCustomPlaceholderBox(
        f,
        active.card,
        effectiveTheme,
        "正在沙箱执行自定义脚本帧…",
        entry.bundle.entryName,
        { code: "CUSTOM_CODE_WARMING", message: `自定义代码卡片 ${active.card.id} 正在 Worker 沙箱渲染` },
        active.opacity,
        "#38bdf8",
      );
    }

    if (prepared.warning) {
      return renderCustomPlaceholderBox(
        f,
        active.card,
        effectiveTheme,
        "自定义脚本执行受限或超时",
        prepared.warning.message,
        prepared.warning,
        active.opacity,
        "#ef4444",
      );
    }

    const scale = cardScale;
    const maxW = scaledWidthCap(f, 0.92);
    const cardW = Math.max(40, Math.round(Math.min(maxW, prepared.width * scale)));
    const drawScale = prepared.width > 0 ? cardW / prepared.width : scale;
    const cardH = Math.max(32, Math.round(prepared.height * drawScale));
    const [cx, cy] = resolveCardBox(f, active.card.anchor, cardW, cardH);

    executeDrawCommands(
      f.ctx,
      prepared.commands,
      {
        x: cx,
        y: cy,
        width: cardW,
        height: cardH,
        drawScale,
        logicalW: prepared.width,
        logicalH: prepared.height,
      },
      effectiveTheme,
    );

    return {
      id: active.card.id,
      template: active.card.template,
      title: active.card.title,
      anchor: active.card.anchor,
      x: cx,
      y: cy,
      width: cardW,
      height: cardH,
      opacity: active.opacity,
      ...(prepared.diagnostics?.length ? { diagnostics: prepared.diagnostics } : {}),
    };
  }
}

export { measureDeclarativeMotionCard };
