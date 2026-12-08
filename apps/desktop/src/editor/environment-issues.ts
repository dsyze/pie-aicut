import type { Locale } from "../i18n";
import type { AsrCapabilities, BridgeInfo, FfmpegCapabilities, HostPlatform } from "../tauri-bridge";

export type EnvironmentSeverity = "error" | "warning" | "info";

export type EnvironmentIssueId =
  | "ffmpeg-missing"
  | "ffprobe-missing"
  | "asr-missing"
  | "webgpu-fallback"
  | "desktop-runtime-required"
  | "bridge-offline"
  | (string & {});

export interface EnvironmentDetailRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface EnvironmentIssue {
  id: EnvironmentIssueId;
  severity: EnvironmentSeverity;
  /** Compact pill/tab label */
  badgeLabel: string;
  /** Full card/modal title */
  title: string;
  /** Clear explanation of what is missing and why it matters */
  summary: string;
  /** Affected studio capabilities shown as tags */
  affectedFeatures?: string[];
  /** One-click copy prompt for a local AI Agent to install/debug and verify */
  aiPrompt?: string;
  aiPromptTitle?: string;
  aiPromptHint?: string;
  /** Fallback command for manual CLI installation */
  manualCommand?: string;
  manualCommandNote?: string;
  /** Structured environment diagnostic metadata */
  details?: EnvironmentDetailRow[];
  /** Whether the issue supports live in-app re-probing without restarting */
  canRecheck?: boolean;
  /** Optional external documentation link */
  docsUrl?: string;
  docsLabel?: string;
}

export interface EnvironmentSnapshot {
  isDesktop: boolean;
  platform: HostPlatform;
  renderBackend: "webgpu" | "webgl2";
  ffmpeg: FfmpegCapabilities | null;
  asr?: AsrCapabilities | null;
  bridgeInfo: Pick<BridgeInfo, "running" | "port" | "url" | "discoveryPath">;
}

function normalizePlatform(raw?: string): HostPlatform {
  const s = (raw ?? "").toLowerCase();
  if (s.includes("mac") || s.includes("darwin")) return "macos";
  if (s.includes("linux")) return "linux";
  return "windows";
}

function platformLabel(platform: HostPlatform, locale: Locale): string {
  if (platform === "macos") return "macOS";
  if (platform === "linux") return "Linux";
  return locale === "en" ? "Windows" : "Windows";
}

function defaultCandidateDirs(platform: HostPlatform): string[] {
  if (platform === "macos") {
    return ["/opt/homebrew/bin", "/usr/local/bin", "~/.local/bin"];
  }
  if (platform === "linux") {
    return ["/usr/local/bin", "/usr/bin", "~/.local/bin"];
  }
  return [
    "%LOCALAPPDATA%\\pie-aicut\\bin",
    "%LOCALAPPDATA%\\Microsoft\\WinGet\\Links",
    "C:\\ffmpeg\\bin",
  ];
}

function defaultFfmpegInstallCommand(platform: HostPlatform): string {
  if (platform === "macos") return "brew install ffmpeg";
  if (platform === "linux") return "sudo apt update && sudo apt install -y ffmpeg";
  return "winget install --id Gyan.FFmpeg -e";
}

export function buildFfmpegSetupPrompt(opts: {
  platform: HostPlatform;
  missingFfprobeOnly?: boolean;
  existingFfmpegPath?: string | null;
  candidateDirs?: string[];
  bridgeUrl?: string;
  locale: Locale;
}): string {
  const dirs =
    opts.candidateDirs && opts.candidateDirs.length > 0
      ? opts.candidateDirs
      : defaultCandidateDirs(opts.platform);
  const dropInDir = dirs[0]!;
  const osName = platformLabel(opts.platform, opts.locale);
  const healthRefreshUrl = opts.bridgeUrl ? `${opts.bridgeUrl.replace(/\/$/, "")}/api/health?refresh=1` : null;

  if (opts.locale === "en") {
    const situation = opts.missingFfprobeOnly
      ? `Pie AICut detected FFmpeg (${opts.existingFfmpegPath ?? "found"}), but FFprobe is missing, so media probing and proxy transcoding cannot run.`
      : `Pie AICut on ${osName} cannot find an executable FFmpeg / FFprobe installation, so MP4 export, audio mixing, media probing, and proxy transcoding are unavailable.`;

    const steps: string[] = [
      "1. First check whether ffmpeg and ffprobe already exist on this machine (e.g. WinGet/Scoop/Chocolatey/Homebrew/Conda or existing tool folders) but are missing from PATH.",
      opts.platform === "windows"
        ? `2. If not installed (or incomplete), install an official static build containing BOTH ffmpeg.exe and ffprobe.exe with libx264 and aac (preserving hardware encoders like NVENC/AMF/QSV if supported) via \`winget install --id Gyan.FFmpeg -e\` (or Scoop/official Gyan/BtbN release archive if winget fails or is slow).`
        : opts.platform === "macos"
          ? `2. If not installed (or incomplete), install FFmpeg with both ffmpeg and ffprobe (including VideoToolbox / libx264 / aac) via \`brew install ffmpeg\` (or an official static build if Homebrew is unavailable).`
          : `2. If not installed (or incomplete), install FFmpeg with both ffmpeg and ffprobe (including libx264 / aac) via the system package manager or an official static build.`,
      `3. Because a running GUI process will not inherit newly edited system PATH variables immediately, also ensure ffmpeg and ffprobe are placed/linked into one of the restart-free directories Pie AICut scans (${dirs.join(", ")}), e.g. drop-in directory \`${dropInDir}\`, AND configure user/system PATH for future sessions.`,
      "4. Verify in terminal: run `ffmpeg -version`, `ffprobe -version`, and a 1-frame null H.264 encode smoke test.",
    ];
    if (healthRefreshUrl) {
      steps.push(
        `5. Finally, call \`GET ${healthRefreshUrl}\` and verify \`environment.ffmpeg.available === true\` and \`environment.ffmpeg.ffprobeAvailable === true\` (this also updates the running Pie AICut UI automatically without restarting), then report the resolved binary paths and preferred hardware/software encoder.`,
      );
    } else {
      steps.push(
        "5. Report the resolved ffmpeg/ffprobe paths and available H.264 encoders so I can click 'Re-check' in Pie AICut.",
      );
    }

    return [
      `Please help me install and troubleshoot the FFmpeg + FFprobe environment for Pie AICut on ${osName}.`,
      situation,
      "",
      "Please complete these steps:",
      ...steps,
    ].join("\n");
  }

  const situation = opts.missingFfprobeOnly
    ? `当前 ${osName} 上的 Pie AICut 已找到 FFmpeg（${opts.existingFfmpegPath ?? "已检测到"}），但缺少 FFprobe，导致实拍素材探测与代理转码不可用。`
    : `当前 ${osName} 上的 Pie AICut 未检测到可用的 FFmpeg / FFprobe，导致视频导出、音视频混音、实拍素材探测与代理转码不可用。`;

  const steps: string[] = [
    "1. 先排查本机是否已经装过 ffmpeg / ffprobe（如 WinGet、Scoop、Chocolatey、Homebrew、Conda 或其他剪辑工具目录）但未加入 PATH，优先复用可信版本避免重复下载。",
    opts.platform === "windows"
      ? "2. 若未安装或不完整，安装包含 ffmpeg.exe 与 ffprobe.exe、支持 libx264/aac（尽量保留 NVENC/AMF/QSV 硬编）的官方版本，例如 `winget install --id Gyan.FFmpeg -e`；若 winget 失败或网络受限，可改用国内可用源或直接下载官方静态包解压。"
      : opts.platform === "macos"
        ? "2. 若未安装或不完整，通过 `brew install ffmpeg` 安装同时包含 ffmpeg 与 ffprobe（支持 VideoToolbox / libx264 / aac）的版本；若未装 Homebrew 可使用官方静态包。"
        : "2. 若未安装或不完整，通过系统包管理器或官方静态包安装同时包含 ffmpeg 与 ffprobe（支持 libx264 / aac）的版本。",
    `3. 由于正在运行的桌面进程不会立刻继承刚修改的系统 PATH，请同时把 ffmpeg 和 ffprobe 放入/链接到 Pie AICut 免重启自动扫描目录之一（${dirs.join("、")}），优先推荐 \`${dropInDir}\`，并同步配置好系统 PATH。`,
    "4. 终端验证：`ffmpeg -version`、`ffprobe -version` 以及 1 帧 H.264 空编码冒烟测试。",
  ];
  if (healthRefreshUrl) {
    steps.push(
      `5. 完成后直接请求 \`GET ${healthRefreshUrl}\`，确认返回中 \`environment.ffmpeg.available === true\` 且 \`environment.ffmpeg.ffprobeAvailable === true\`（该请求会自动刷新运行中 Pie AICut 的界面状态，无需重启），最后把识别到的二进制路径与首选编码器汇总给我。`,
    );
  } else {
    steps.push("5. 完成后把 ffmpeg/ffprobe 路径和可用编码器汇报给我，我将在 Pie AICut 中点击「重新检测」。");
  }

  return [
    `请帮我在当前 ${osName} 电脑上安装并调试 Pie AICut 所需的 FFmpeg + FFprobe 运行环境。`,
    situation,
    "",
    "请按以下步骤处理：",
    ...steps,
  ].join("\n");
}

export function buildFfmpegEnvironmentIssue(
  caps: FfmpegCapabilities | null,
  ctx: {
    isDesktop: boolean;
    platform?: HostPlatform;
    bridgeUrl?: string;
    locale: Locale;
  },
): EnvironmentIssue | null {
  if (!ctx.isDesktop || !caps) return null;
  const missingFfmpeg = !caps.available;
  const missingFfprobe = caps.available && caps.ffprobeAvailable === false;
  if (!missingFfmpeg && !missingFfprobe) return null;

  const platform = normalizePlatform(caps.platform ?? ctx.platform);
  const dirs =
    caps.candidateDirs && caps.candidateDirs.length > 0
      ? caps.candidateDirs
      : defaultCandidateDirs(platform);
  const manualCommand = defaultFfmpegInstallCommand(platform);
  const aiPrompt = buildFfmpegSetupPrompt({
    platform,
    missingFfprobeOnly: missingFfprobe,
    existingFfmpegPath: caps.binaryPath,
    candidateDirs: dirs,
    bridgeUrl: ctx.bridgeUrl,
    locale: ctx.locale,
  });

  const details: EnvironmentDetailRow[] = [
    {
      label: ctx.locale === "en" ? "Platform" : "操作系统",
      value: platformLabel(platform, ctx.locale),
    },
    {
      label: "FFmpeg",
      value: caps.binaryPath
        ? caps.binaryPath
        : ctx.locale === "en"
          ? "Not detected"
          : "未检测到",
      mono: true,
    },
    {
      label: "FFprobe",
      value: caps.ffprobePath
        ? caps.ffprobePath
        : ctx.locale === "en"
          ? "Not detected"
          : "未检测到",
      mono: true,
    },
    {
      label: ctx.locale === "en" ? "Auto-Scan Dirs" : "免重启扫描目录",
      value: dirs.join("  |  "),
      mono: true,
    },
  ];
  if (ctx.bridgeUrl) {
    details.push({
      label: ctx.locale === "en" ? "Verify Endpoint" : "自检刷新端点",
      value: `${ctx.bridgeUrl.replace(/\/$/, "")}/api/health?refresh=1`,
      mono: true,
    });
  }

  if (missingFfprobe) {
    return {
      id: "ffprobe-missing",
      severity: "warning",
      badgeLabel: ctx.locale === "en" ? "FFprobe Missing" : "缺少 FFprobe",
      title: ctx.locale === "en" ? "FFprobe was not detected" : "未检测到 FFprobe 媒体探测组件",
      summary:
        ctx.locale === "en"
          ? "FFmpeg is available, but FFprobe is missing. Real-shot media probing, duration/rotation inspection, and proxy workflows require FFprobe."
          : "已检测到 FFmpeg，但缺少配套的 FFprobe，实拍视频探测（时长/分辨率/旋转角）与代理剪辑将受限。",
      affectedFeatures:
        ctx.locale === "en"
          ? ["Media Probing", "Proxy Transcoding", "Real-Shot Cuts"]
          : ["实拍素材探测", "代理转码", "音视频轨分析"],
      aiPrompt,
      aiPromptTitle:
        ctx.locale === "en"
          ? "Copy this prompt for your AI Agent to fix FFprobe"
          : "复制这段提示词给 AI Agent，自动补齐并调试 FFprobe",
      aiPromptHint:
        ctx.locale === "en"
          ? "Includes your OS, Pie AICut auto-scan folders, and local live verification URL — no restart needed."
          : "提示词已自动附带系统类型、免重启扫描目录与本地自检端口，AI 装完即可直接验证生效。",
      manualCommand,
      manualCommandNote:
        ctx.locale === "en"
          ? "Or install manually in terminal, then click 'Re-check' below (or set PIE_AICUT_FFPROBE)."
          : "也可以手动在终端运行上方命令，完成后点击下方「重新检测」（或配置 PIE_AICUT_FFPROBE 环境变量）。",
      details,
      canRecheck: true,
      docsUrl: "https://ffmpeg.org/download.html",
      docsLabel: ctx.locale === "en" ? "Official FFmpeg Downloads" : "FFmpeg 官方下载页",
    };
  }

  return {
    id: "ffmpeg-missing",
    severity: "error",
    badgeLabel: ctx.locale === "en" ? "FFmpeg Missing" : "缺少 FFmpeg",
    title: ctx.locale === "en" ? "FFmpeg is not detected on this machine" : "未检测到 FFmpeg 音视频编码环境",
    summary:
      ctx.locale === "en"
        ? "Live WebGPU preview still works, but MP4 export, audio mixing, media probing, and AI video/audio preview clips require FFmpeg + FFprobe."
        : "实时 WebGPU 预览不受影响，但导出 MP4、音视频混音、实拍素材探测以及 AI 短片/音频检视均依赖本地 FFmpeg + FFprobe。",
    affectedFeatures:
      ctx.locale === "en"
        ? ["MP4 Export", "Audio Mix & Loudnorm", "Media Probing", "AI Clip Inspection"]
        : ["MP4 视频导出", "音频混音与响度归一化", "实拍素材探测", "AI 短片/音频检视"],
    aiPrompt,
    aiPromptTitle:
      ctx.locale === "en"
        ? "Copy this prompt for your AI Agent to install & verify FFmpeg"
        : "复制这段提示词给 AI Agent，自动安装 FFmpeg 并调试环境",
    aiPromptHint:
      ctx.locale === "en"
        ? "Paste into Claude Code / Cursor / Codex / Antigravity. Includes auto-scan paths and live self-check endpoint so you don't even need to restart Pie AICut."
        : "直接发给本地 AI Agent（如 Claude Code / Cursor / Codex / Antigravity）。已附带免重启扫描目录与本地自检端点，装完自动校验。",
    manualCommand,
    manualCommandNote:
      ctx.locale === "en"
        ? "Prefer manual setup? Run this command in your terminal (or set PIE_AICUT_FFMPEG), then click 'Re-check' below."
        : "如果手动安装，可在终端执行上方命令（或设置 PIE_AICUT_FFMPEG 环境变量），完成后点下方「重新检测」。",
    details,
    canRecheck: true,
    docsUrl: "https://ffmpeg.org/download.html",
    docsLabel: ctx.locale === "en" ? "Official FFmpeg Downloads" : "FFmpeg 官方下载页",
  };
}

function platformSpecificWebGpuStep(platform: HostPlatform, locale: Locale): string {
  if (platform === "windows") {
    return locale === "en"
      ? "2. Check Microsoft Edge WebView2 Runtime version and Windows Graphics Performance preference (ensure Pie AICut uses the high-performance GPU and D3D12/Vulkan driver is up to date)."
      : "2. 检查 Microsoft Edge WebView2 运行时版本，以及 Windows「图形设置」是否为 Pie AICut 分配高性能 GPU（并确认 D3D12/显卡驱动正常）。";
  }
  if (platform === "macos") {
    return locale === "en"
      ? "2. Check macOS / Safari WebKit version and Metal GPU availability (`system_profiler SPDisplaysDataType`)."
      : "2. 检查 macOS 系统与 WebKit 版本以及 Metal GPU 状态（`system_profiler SPDisplaysDataType`）。";
  }
  return locale === "en"
    ? "2. Check Vulkan ICD / Mesa / NVIDIA driver status (`vulkaninfo --summary`) and WebKitGTK/Chromium GPU flags."
    : "2. 检查 Vulkan / Mesa / NVIDIA 驱动状态（`vulkaninfo --summary`）与桌面图形环境变量。";
}

export function buildWebGpuFallbackIssue(ctx: {
  backend: "webgpu" | "webgl2";
  platform: HostPlatform;
  bridgeUrl?: string;
  locale: Locale;
}): EnvironmentIssue | null {
  if (ctx.backend !== "webgl2") return null;

  const osName = platformLabel(ctx.platform, ctx.locale);
  const aiPrompt =
    ctx.locale === "en"
      ? [
          `Pie AICut fell back to WebGL2 instead of WebGPU on my ${osName} machine.`,
          "Please help me diagnose why WebGPU is unavailable and restore hardware-accelerated WebGPU rendering:",
          "1. Check active GPU adapter(s), graphics driver version, and whether the system is running on a software/headless display adapter.",
          platformSpecificWebGpuStep(ctx.platform, "en"),
          "3. Verify WebGPU availability and summarize any driver update or system setting needed.",
        ].join("\n")
      : [
          `我的 ${osName} 电脑运行 Pie AICut 时未能启用 WebGPU，当前已降级到 WebGL2 渲染。`,
          "请帮我排查显卡驱动与系统图形环境，恢复 WebGPU 硬件加速：",
          "1. 检查当前显卡设备列表、驱动版本，以及是否误用了软件渲染/核显节能策略。",
          platformSpecificWebGpuStep(ctx.platform, "zh"),
          "3. 验证 WebGPU 可用性，并告诉我是否需要更新显卡驱动或调整系统图形设置。",
        ].join("\n");

  return {
    id: "webgpu-fallback",
    severity: "warning",
    badgeLabel: ctx.locale === "en" ? "WebGL2 Fallback" : "WebGL2 降级渲染",
    title:
      ctx.locale === "en"
        ? "WebGPU unavailable — running on WebGL2 fallback"
        : "当前未启用 WebGPU，已降级为 WebGL2 兼容模式",
    summary:
      ctx.locale === "en"
        ? "Basic preview remains usable, but high-resolution 4K terrain, shadows, and multi-layer playback performance may be reduced."
        : "基础预览仍可运行，但 4K 地形光照、软阴影与多轨实时回放帧率可能下降。",
    affectedFeatures:
      ctx.locale === "en"
        ? ["4K 60fps Viewport", "WebGPU Terrain Shaders", "GPU Readback"]
        : ["4K 60fps 实时预览", "WebGPU 地形着色器", "GPU 帧回读速度"],
    aiPrompt,
    aiPromptTitle:
      ctx.locale === "en"
        ? "Copy this prompt for your AI Agent to diagnose GPU / WebGPU"
        : "复制这段提示词给 AI Agent，排查显卡驱动与 WebGPU 环境",
    aiPromptHint:
      ctx.locale === "en"
        ? "Checks GPU adapter, driver version, and platform WebView/WebGPU runtime."
        : "让本地 AI 自动检查显卡型号、驱动版本与系统 WebView 图形后端配置。",
    details: [
      {
        label: ctx.locale === "en" ? "Active Backend" : "当前渲染后端",
        value: "WebGL2 (fallback)",
        mono: true,
      },
      {
        label: ctx.locale === "en" ? "Platform" : "操作系统",
        value: osName,
      },
    ],
    canRecheck: true,
  };
}

export function buildDesktopRuntimeIssue(ctx: {
  featureNameZh: string;
  featureNameEn: string;
  detailZh?: string;
  detailEn?: string;
  locale: Locale;
}): EnvironmentIssue {
  const featureName = ctx.locale === "en" ? ctx.featureNameEn : ctx.featureNameZh;
  return {
    id: "desktop-runtime-required",
    severity: "info",
    badgeLabel: ctx.locale === "en" ? "Web Preview Mode" : "浏览器预览模式",
    title:
      ctx.locale === "en"
        ? `${featureName} requires the Tauri Desktop app`
        : `${featureName} 需在 Tauri 桌面端运行`,
    summary:
      ctx.locale === "en"
        ? (ctx.detailEn ??
          "You are currently in browser preview mode. Native Rust/FFmpeg local file operations are automatically enabled in the desktop app.")
        : (ctx.detailZh ??
          "当前为浏览器预览模式；涉及本地文件直读、Rust STFT 音频扫描与 FFmpeg 编码的能力在 Tauri 桌面端自动启用。"),
    affectedFeatures:
      ctx.locale === "en"
        ? [ctx.featureNameEn, "Native MP4 Export", "Local Disk Access"]
        : [ctx.featureNameZh, "原生 MP4 导出", "本机磁盘直读"],
    aiPrompt:
      ctx.locale === "en"
        ? [
            `I am currently viewing Pie AICut in browser preview mode and need to use "${ctx.featureNameEn}" in the Tauri desktop app.`,
            "Please check whether Rust/Tauri prerequisites are ready in this workspace and launch the desktop app (`pnpm tauri:dev`), troubleshooting any missing toolchain dependencies if needed.",
          ].join("\n")
        : [
            `我目前在浏览器预览模式打开了 Pie AICut，需要使用仅桌面端可用的「${ctx.featureNameZh}」功能。`,
            "请帮我检查当前工作区的 Tauri / Rust 桌面运行环境并启动桌面端（`pnpm tauri:dev`），如遇依赖缺失请一并排查解决。",
          ].join("\n"),
    aiPromptTitle:
      ctx.locale === "en"
        ? "Copy prompt for your AI Agent to launch Tauri desktop mode"
        : "复制提示词给 AI Agent，启动 Tauri 桌面端并检查环境",
    manualCommand: "pnpm tauri:dev",
    details: [
      {
        label: ctx.locale === "en" ? "Runtime" : "当前运行态",
        value: ctx.locale === "en" ? "Web Preview (Vite)" : "浏览器预览模式 (Vite)",
        mono: true,
      },
    ],
    canRecheck: false,
  };
}

export function buildBridgeOfflineIssue(ctx: {
  bridgeInfo: Pick<BridgeInfo, "running" | "port" | "url" | "discoveryPath">;
  platform: HostPlatform;
  locale: Locale;
}): EnvironmentIssue | null {
  if (ctx.bridgeInfo.running) return null;

  const osName = platformLabel(ctx.platform, ctx.locale);
  const portCmd =
    ctx.platform === "windows"
      ? `netstat -ano | findstr :${ctx.bridgeInfo.port}`
      : `lsof -iTCP:${ctx.bridgeInfo.port} -sTCP:LISTEN`;

  return {
    id: "bridge-offline",
    severity: "warning",
    badgeLabel: ctx.locale === "en" ? "AI Port Offline" : "本地 AI 端口未就绪",
    title:
      ctx.locale === "en"
        ? `Local AI Bridge is not listening on :${ctx.bridgeInfo.port}`
        : `本地 AI 协作端口 :${ctx.bridgeInfo.port} 未启动`,
    summary:
      ctx.locale === "en"
        ? "External AI Agents cannot read review notes or patch the project until the loopback HTTP/MCP bridge is running."
        : "本地环回 HTTP/MCP 桥接服务当前未就绪，外部 AI Agent 将无法自动读取审片备注或实时改片。",
    affectedFeatures:
      ctx.locale === "en"
        ? ["MCP Tool Calls", "Live Agent Sync", "Auto Review Loop"]
        : ["MCP 工具调用", "AI 实时改片", "自动审片闭环"],
    aiPrompt:
      ctx.locale === "en"
        ? [
            `Pie AICut's local AI Bridge failed to start on ${osName} (expected port ${ctx.bridgeInfo.port}).`,
            `1. Check if port ${ctx.bridgeInfo.port} is occupied by another process (\`${portCmd}\`).`,
            `2. Inspect \`${ctx.bridgeInfo.discoveryPath}\` for the active bridge status and port.`,
            "3. Help resolve any port conflict or loopback firewall rule so Pie AICut can bind 127.0.0.1 cleanly.",
          ].join("\n")
        : [
            `当前 ${osName} 上的 Pie AICut 本地 AI 协作端口（默认 ${ctx.bridgeInfo.port}）未成功启动。`,
            `1. 请检查端口 ${ctx.bridgeInfo.port} 是否被其他进程占用（\`${portCmd}\`）。`,
            `2. 查看发现文件 \`${ctx.bridgeInfo.discoveryPath}\` 中的端口与运行状态。`,
            "3. 协助排查端口冲突或本机环回防火墙限制，恢复 127.0.0.1 本地监听。",
          ].join("\n"),
    manualCommand: portCmd,
    details: [
      {
        label: ctx.locale === "en" ? "Expected URL" : "预期地址",
        value: ctx.bridgeInfo.url,
        mono: true,
      },
      {
        label: ctx.locale === "en" ? "Discovery File" : "状态发现文件",
        value: ctx.bridgeInfo.discoveryPath,
        mono: true,
      },
    ],
    canRecheck: true,
  };
}

export function buildAsrEnvironmentIssue(
  asr: AsrCapabilities | null | undefined,
  ctx: {
    platform: HostPlatform;
    bridgeUrl?: string;
    locale: Locale;
  },
): EnvironmentIssue | null {
  if (!asr || asr.available) return null;

  const osName = platformLabel(ctx.platform, ctx.locale);
  const healthRefreshUrl = ctx.bridgeUrl ? `${ctx.bridgeUrl.replace(/\/$/, "")}/api/health?refresh=1` : null;
  const installCmd = ctx.platform === "windows" ? "pip install -U faster-whisper" : "pip3 install -U faster-whisper";

  return {
    id: "asr-missing",
    severity: "info",
    badgeLabel: ctx.locale === "en" ? "Local ASR Optional" : "未装本地转写",
    title:
      ctx.locale === "en"
        ? "Local speech-to-text engine (whisper.cpp / faster-whisper) not detected"
        : "未检测到本地语音转写引擎（whisper.cpp / faster-whisper）",
    summary:
      ctx.locale === "en"
        ? "Long talking-head rough cuts can read sibling .srt/.vtt/.whisper.json files immediately, install built-in zero-Python whisper.cpp in Plugins Hub, or use local faster-whisper."
        : "长口播粗剪可直接秒读同目录 .srt/.vtt/.whisper.json 字幕；也可在「插件」页一键安装内置免 Python 的 whisper.cpp，或安装本机 faster-whisper。",
    affectedFeatures:
      ctx.locale === "en"
        ? ["Auto Talking-Head Transcription", "NG Retake Rough Cut", "Word-Level Captions"]
        : ["长口播自动语音转写", "废片 NG 自动筛选", "逐词时间戳字幕"],
    aiPrompt:
      ctx.locale === "en"
        ? [
            `Pie AICut on ${osName} did not find a local speech-to-text backend (\`faster-whisper\` Python module or \`whisper\` CLI) for \`media_transcribe\`.`,
            "1. Check whether Python 3 (3.9–3.12) is installed (`python --version` / `python3 --version`) and whether a user/venv environment already has `faster-whisper`.",
            `2. Install \`faster-whisper\` into the default Python environment that GUI apps can invoke (\`${installCmd}\`), keeping CPU/GPU wheels compatible with this machine.`,
            "3. Verify in terminal: `python -c \"import faster_whisper; print(faster_whisper.__version__)\"`.",
            ...(healthRefreshUrl
              ? [`4. Call \`GET ${healthRefreshUrl}\` so Pie AICut refreshes its ASR status immediately without restarting.`]
              : []),
          ].join("\n")
        : [
            `我当前 ${osName} 电脑上的 Pie AICut 未检测到本地语音转写引擎（\`faster-whisper\` 或 \`whisper\` CLI），影响长口播自动转写（\`media_transcribe\`）。`,
            "1. 请先检查本机 Python 3 环境（`python --version` / `py -3 --version`）及是否已在其他环境装过 `faster-whisper`。",
            `2. 在桌面程序可直接调用的默认 Python 环境中执行 \`${installCmd}\` 安装 \`faster-whisper\`（如网络慢可配置镜像源）。`,
            "3. 在终端运行 `python -c \"import faster_whisper; print(faster_whisper.__version__)\"` 验证导入成功。",
            ...(healthRefreshUrl
              ? [`4. 最后访问 \`GET ${healthRefreshUrl}\` 触发 Pie AICut 免重启实时复检，确认 \`environment.asr.available\` 为 \`true\`。`]
              : []),
          ].join("\n"),
    aiPromptTitle:
      ctx.locale === "en"
        ? "Copy prompt for your AI Agent to install faster-whisper"
        : "复制提示词给 AI Agent，一键安装本地 faster-whisper 转写引擎",
    aiPromptHint:
      ctx.locale === "en"
        ? "Optional: if you already export .srt subtitles next to your MP4, Pie AICut reads them directly with zero install."
        : "可选组件：如果素材同目录已有同名 .srt/.vtt 字幕，Pie AICut 会直接秒读，无需安装。",
    manualCommand: installCmd,
    manualCommandNote:
      ctx.locale === "en"
        ? "After installing, click Re-check below — no restart needed."
        : "安装完成后点击下方「重新检测」即可生效，无需重启。",
    details: [
      {
        label: ctx.locale === "en" ? "Sidecar Subtitles" : "外挂字幕直读",
        value: ctx.locale === "en" ? "Ready (.srt / .vtt / .whisper.json)" : "已就绪（.srt / .vtt / .whisper.json）",
        mono: true,
      },
      {
        label: ctx.locale === "en" ? "Local ASR Engine" : "本地转写引擎",
        value: "whisper.cpp / faster-whisper / whisper CLI (not found)",
        mono: true,
      },
    ],
    canRecheck: true,
  };
}

const SEVERITY_RANK: Record<EnvironmentSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

export function collectEnvironmentIssues(
  snapshot: EnvironmentSnapshot,
  locale: Locale,
): EnvironmentIssue[] {
  const issues: EnvironmentIssue[] = [];

  const ffIssue = buildFfmpegEnvironmentIssue(snapshot.ffmpeg, {
    isDesktop: snapshot.isDesktop,
    platform: snapshot.platform,
    bridgeUrl: snapshot.bridgeInfo.running ? snapshot.bridgeInfo.url : undefined,
    locale,
  });
  if (ffIssue) issues.push(ffIssue);

  const gpuIssue = buildWebGpuFallbackIssue({
    backend: snapshot.renderBackend,
    platform: snapshot.platform,
    bridgeUrl: snapshot.bridgeInfo.running ? snapshot.bridgeInfo.url : undefined,
    locale,
  });
  if (gpuIssue) issues.push(gpuIssue);

  if (snapshot.isDesktop) {
    const bridgeIssue = buildBridgeOfflineIssue({
      bridgeInfo: snapshot.bridgeInfo,
      platform: snapshot.platform,
      locale,
    });
    if (bridgeIssue) issues.push(bridgeIssue);
  }

  const asrIssue = buildAsrEnvironmentIssue(snapshot.asr, {
    platform: snapshot.platform,
    bridgeUrl: snapshot.bridgeInfo.running ? snapshot.bridgeInfo.url : undefined,
    locale,
  });
  if (asrIssue) issues.push(asrIssue);

  return issues.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

export function formatEnvironmentResolvedSummary(
  snapshot: Pick<EnvironmentSnapshot, "ffmpeg" | "asr" | "renderBackend">,
  locale: Locale,
): string {
  const parts: string[] = [];
  if (snapshot.ffmpeg?.available) {
    const enc = snapshot.ffmpeg.preferredEncoder;
    const bin = snapshot.ffmpeg.binaryPath;
    parts.push(
      locale === "en"
        ? `FFmpeg ready (${enc}${bin ? ` · ${bin}` : ""})`
        : `FFmpeg 已就绪（${enc}${bin ? ` · ${bin}` : ""}）`,
    );
  }
  if (snapshot.asr?.available) {
    parts.push(
      locale === "en"
        ? `ASR ready (${snapshot.asr.preferredEngine})`
        : `语音转写已就绪（${snapshot.asr.preferredEngine}）`,
    );
  }
  parts.push(
    snapshot.renderBackend === "webgpu"
      ? "WebGPU"
      : locale === "en"
        ? "WebGL2"
        : "WebGL2",
  );
  return parts.join(" · ");
}
