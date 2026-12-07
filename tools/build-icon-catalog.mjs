#!/usr/bin/env node
/**
 * Generates packages/schema/src/icons-data.generated.ts from:
 *  1. Full Lucide icon set (ISC license, already installed in node_modules)
 *  2. Curated CC0-1.0 solid/filled editorial, map, history, badge & symbol icons
 *
 * All SVG primitives (path, circle, rect, line, polyline, polygon, ellipse) are
 * normalized into 24x24 SVG path `d` strings so the Canvas2D/WebGPU engine can
 * render every icon synchronously via Path2D with zero network or async decoding.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function findLucideIconsDir() {
  const pnpmDir = path.join(ROOT, "node_modules", ".pnpm");
  if (fs.existsSync(pnpmDir)) {
    const entries = fs.readdirSync(pnpmDir).filter((d) => d.startsWith("lucide-react@"));
    for (const entry of entries) {
      const candidate = path.join(pnpmDir, entry, "node_modules", "lucide-react", "dist", "esm", "icons");
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  const direct = path.join(ROOT, "node_modules", "lucide-react", "dist", "esm", "icons");
  if (fs.existsSync(direct)) return direct;
  throw new Error("Could not locate lucide-react icons directory in node_modules");
}

function fmt(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0";
  const rounded = Math.round(v * 1000) / 1000;
  return String(rounded);
}

/** Convert an SVG element [tag, attrs] into an SVG path `d` string. */
function nodeToPathD(tag, attrs) {
  switch (tag) {
    case "path":
      return typeof attrs.d === "string" ? attrs.d.trim() : "";
    case "line": {
      const x1 = fmt(attrs.x1 ?? 0);
      const y1 = fmt(attrs.y1 ?? 0);
      const x2 = fmt(attrs.x2 ?? 0);
      const y2 = fmt(attrs.y2 ?? 0);
      return `M${x1} ${y1}L${x2} ${y2}`;
    }
    case "circle": {
      const cx = Number(attrs.cx ?? 0);
      const cy = Number(attrs.cy ?? 0);
      const r = Number(attrs.r ?? 0);
      if (r <= 0) return "";
      return `M${fmt(cx - r)} ${fmt(cy)}a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(r * 2)} 0a${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-r * 2)} 0`;
    }
    case "ellipse": {
      const cx = Number(attrs.cx ?? 0);
      const cy = Number(attrs.cy ?? 0);
      const rx = Number(attrs.rx ?? 0);
      const ry = Number(attrs.ry ?? rx);
      if (rx <= 0 || ry <= 0) return "";
      return `M${fmt(cx - rx)} ${fmt(cy)}a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(rx * 2)} 0a${fmt(rx)} ${fmt(ry)} 0 1 0 ${fmt(-rx * 2)} 0`;
    }
    case "rect": {
      const x = Number(attrs.x ?? 0);
      const y = Number(attrs.y ?? 0);
      const w = Number(attrs.width ?? 0);
      const h = Number(attrs.height ?? 0);
      if (w <= 0 || h <= 0) return "";
      let rx = Number(attrs.rx ?? attrs.ry ?? 0);
      let ry = Number(attrs.ry ?? attrs.rx ?? 0);
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 && ry <= 0) {
        return `M${fmt(x)} ${fmt(y)}h${fmt(w)}v${fmt(h)}h${fmt(-w)}Z`;
      }
      return (
        `M${fmt(x + rx)} ${fmt(y)}` +
        `h${fmt(w - 2 * rx)}` +
        `a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(ry)}` +
        `v${fmt(h - 2 * ry)}` +
        `a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(ry)}` +
        `h${fmt(-(w - 2 * rx))}` +
        `a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(-rx)} ${fmt(-ry)}` +
        `v${fmt(-(h - 2 * ry))}` +
        `a${fmt(rx)} ${fmt(ry)} 0 0 1 ${fmt(rx)} ${fmt(-ry)}Z`
      );
    }
    case "polyline":
    case "polygon": {
      const raw = String(attrs.points ?? "").trim();
      if (!raw) return "";
      const nums = raw.split(/[\s,]+/).filter(Boolean);
      if (nums.length < 4) return "";
      let d = `M${nums[0]} ${nums[1]}`;
      for (let i = 2; i + 1 < nums.length; i += 2) {
        d += `L${nums[i]} ${nums[i + 1]}`;
      }
      if (tag === "polygon") d += "Z";
      return d;
    }
    default:
      return "";
  }
}

/** Category inference from icon kebab-case name. */
const CATEGORY_RULES = [
  ["finance", /(dollar|euro|pound|yen|yuan|coin|bank|wallet|credit|receipt|percent|chart|trending|bar-chart|line-chart|pie-chart|candlestick|briefcase|piggy|badge-cent|badge-dollar|landmark|scale|calculator|gem|diamond|gold|bitcoin|currency)/],
  ["tech", /(cpu|chip|gpu|server|database|code|terminal|git|bug|bot|brain|circuit|wifi|bluetooth|cloud|hard-drive|laptop|monitor|smartphone|tablet|keyboard|mouse|usb|binary|braces|brackets|webhook|network|router|satellite|radio|signal|plug|battery|power|qr|scan|fingerprint|shield|lock|key|globe|link|globe|cog|settings|wrench|sliders|layers|box|package|blocks|workflow|component)/],
  ["science", /(atom|flask|test-tube|microscope|dna|magnet|telescope|orbit|planet|rocket|flame|zap|bolt|thermometer|gauge|activity|heart-pulse|stethoscope|pill|syringe|biohazard|radiation|sigma|pi|infinity|radical|variable|function|compass|ruler|drafting)/],
  ["history", /(landmark|castle|crown|sword|swords|shield|scroll|feather|book|library|archive|hourglass|clock|history|monument|pillar|temple|flag|anchor|ship|train|plane|car|truck|map|navigation|pin|milestone|signpost|tent|mountain|trees|waves|sun|moon|star|award|trophy|medal|gavel|stamp)/],
  ["media", /(play|pause|stop|skip|rewind|fast-forward|volume|mic|headphones|speaker|music|film|clapperboard|video|camera|image|photo|tv|cast|subtitles|captions|sliders|waveform|audio|disc|vinyl|youtube|podcast|radio|aperture|crop|palette|brush|pen|pencil|eraser|highlighter|scissors|sparkle|wand)/],
  ["people", /(user|users|person|people|contact|handshake|heart|smile|frown|meh|laugh|angry|thumbs|hand|eye|ear|brain|baby|graduation|school|briefcase|building|home|house|hospital|church|store|factory|megaphone|message|mail|phone|bell|chat|quote|speech)/],
  ["arrows", /(arrow|chevron|move|corner|undo|redo|refresh|rotate|repeat|shuffle|expand|shrink|maximize|minimize|zoom|merge|split|fork|route|way|external|download|upload|import|export|send|reply|forward|log-in|log-out|enter|exit)/],
  ["shapes", /(circle|square|triangle|hexagon|octagon|pentagon|diamond|star|heart|plus|minus|x|check|alert|info|help|ban|slash|dot|hash|at-sign|asterisk|badge|tag|bookmark|pin|paperclip|calendar|timer|stopwatch|watch|alarm|target|crosshair|focus)/],
];

function inferCategory(id) {
  for (const [cat, re] of CATEGORY_RULES) {
    if (re.test(id)) return cat;
  }
  return "general";
}

/** Curated CC0-1.0 solid / filled vector icons (24x24 viewBox) for high-impact video overlays. */
const CC0_SOLID_ICONS = [
  {
    id: "solid-star",
    c: "shapes",
    k: "星星 五角星 收藏 重点 评分 亮点 star favorite highlight",
    p: ["M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"],
  },
  {
    id: "solid-heart",
    c: "people",
    k: "爱心 心形 喜欢 关注 健康 heart love like",
    p: ["M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"],
  },
  {
    id: "solid-bolt",
    c: "science",
    k: "闪电 能量 速度 电力 爆发 lightning zap flash energy power fast",
    p: ["M13 2L3 14h7l-1 8 10-12h-7l1-8z"],
  },
  {
    id: "solid-flame",
    c: "science",
    k: "火焰 热门 爆发 战争 冲突 能量 fire flame hot trend",
    p: ["M12.5 2c.5 3.2-1.5 5.2-3 6.8-1.5 1.6-2.5 3.1-2.5 5.2a5 5 0 0 0 10 0c0-3.5-2.2-6-3.2-7.5-.3 1.4-1.2 2.2-2.2 2.5.8-2.2 1.4-4.5.9-7z"],
  },
  {
    id: "solid-shield",
    c: "history",
    k: "盾牌 防御 安全 军事 保护 shield defense security armor",
    p: ["M12 2L4 5v6c0 5.55 3.84 10.74 8 12 4.16-1.26 8-6.45 8-12V5l-8-3z"],
  },
  {
    id: "solid-flag",
    c: "history",
    k: "旗帜 阵营 占领 里程碑 历史 军事 flag banner faction milestone",
    p: ["M4 3h2v18H4V3zm3 1h12l-2.5 5L19 14H7V4z"],
  },
  {
    id: "solid-crown",
    c: "history",
    k: "皇冠 王权 帝国 统治 冠军 历史 crown king empire ruler champion",
    p: ["M3 18h18v2H3v-2zm0-2L5 7l4.5 4L12 5l2.5 6L19 7l2 9H3z"],
  },
  {
    id: "solid-pin",
    c: "history",
    k: "定位 图钉 坐标 地点 地图 标记 map pin location marker",
    p: ["M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z"],
  },
  {
    id: "solid-target",
    c: "shapes",
    k: "靶心 目标 聚焦 战略 精准 target bullseye focus goal aim",
    p: [
      "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14z",
      "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
    ],
  },
  {
    id: "solid-check-badge",
    c: "shapes",
    k: "对勾 正确 完成 通过 验证 优势 check ok done verified yes",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.2 14.2L6.6 12l1.4-1.4 2.8 2.8 5.6-5.6 1.4 1.4-7 7z"],
  },
  {
    id: "solid-cross-badge",
    c: "shapes",
    k: "叉号 错误 否定 禁止 缺点 失败 cross error no wrong fail",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm3.7 12.3l-1.4 1.4L12 13.4l-2.3 2.3-1.4-1.4L10.6 12 8.3 9.7l1.4-1.4L12 10.6l2.3-2.3 1.4 1.4L13.4 12l2.3 2.3z"],
  },
  {
    id: "solid-warning",
    c: "shapes",
    k: "警告 风险 危险 提示 注意 危机 warning alert danger risk caution",
    p: ["M12 2L1 21h22L12 2zm1 14h-2v-2h2v2zm0-4h-2V8h2v4z"],
  },
  {
    id: "solid-info",
    c: "shapes",
    k: "信息 提示 说明 百科 知识 info tip notice help",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"],
  },
  {
    id: "solid-play",
    c: "media",
    k: "播放 视频 开始 媒体 按钮 play video start media",
    p: ["M6 4l15 8-15 8V4z"],
  },
  {
    id: "solid-pause",
    c: "media",
    k: "暂停 停止 媒体 pause stop media",
    p: ["M6 4h4v16H6V4zm8 0h4v16h-4V4z"],
  },
  {
    id: "solid-sparkles",
    c: "media",
    k: "闪耀 AI 智能 亮点 魔法 创意 sparkle ai magic star highlight",
    p: [
      "M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z",
      "M19 2l.9 2.6L22.5 5.5l-2.6.9L19 9l-.9-2.6-2.6-.9 2.6-.9L19 2z",
    ],
  },
  {
    id: "solid-diamond",
    c: "finance",
    k: "钻石 价值 稀缺 精品 菱形 diamond gem value luxury",
    p: ["M6 3h12l4 6-10 12L2 9l4-6z"],
  },
  {
    id: "solid-trophy",
    c: "history",
    k: "奖杯 冠军 第一 成就 胜利 trophy winner award first victory",
    p: ["M6 3h12v3h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 15.9V18h3v3H8v-3h3v-2.1A5 5 0 0 1 7.3 13H7a4 4 0 0 1-4-4V6h3V3zm-1 5v1a2 2 0 0 0 2 2V8H5zm14 0h-2v3a2 2 0 0 0 2-2V8z"],
  },
  {
    id: "solid-medal",
    c: "history",
    k: "勋章 奖牌 荣誉 认证 medal badge honor award",
    p: ["M7 2h4l1 4 1-4h4l-2 7h-6L7 2zm5 8a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"],
  },
  {
    id: "solid-bookmark",
    c: "shapes",
    k: "书签 标记 重点 章节 收藏 bookmark tag chapter save",
    p: ["M6 3h12a1 1 0 0 1 1 1v18l-7-4-7 4V4a1 1 0 0 1 1-1z"],
  },
  {
    id: "solid-bell",
    c: "people",
    k: "铃铛 提醒 通知 订阅 关注 bell notify alert subscribe",
    p: ["M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-5v-5a7 7 0 0 0-5.5-6.83V4a1.5 1.5 0 0 0-3 0v1.17A7 7 0 0 0 5 12v5l-2 2v1h18v-1l-2-2z"],
  },
  {
    id: "solid-lock",
    c: "tech",
    k: "锁 安全 加密 隐私 封锁 lock security private encrypt",
    p: ["M7 10V7a5 5 0 0 1 10 0v3h2a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V11a1 1 0 0 1 1-1h2zm2 0h6V7a3 3 0 0 0-6 0v3z"],
  },
  {
    id: "solid-bulb",
    c: "science",
    k: "灯泡 灵感 想法 创意 洞察 科普 idea lightbulb insight concept tip",
    p: ["M9 21h6v-1.5H9V21zm3-19a7 7 0 0 0-4 12.74V17a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2.26A7 7 0 0 0 12 2z"],
  },
  {
    id: "solid-megaphone",
    c: "people",
    k: "喇叭 宣传 公告 观点 传播 声量 megaphone announce broadcast speaker",
    p: ["M3 10v4h3l4 4v-4l8 3V7l-8 3H3zm17-1.5v7a3.5 3.5 0 0 0 0-7z"],
  },
  {
    id: "solid-quote",
    c: "media",
    k: "引号 引言 语录 原话 文献 quote citation speech",
    p: ["M4 7h6v6H7.5c0 2 1 3 2.5 3.5L9 19c-3-.8-5-3.2-5-6.5V7zm10 0h6v6h-2.5c0 2 1 3 2.5 3.5L19 19c-3-.8-5-3.2-5-6.5V7z"],
  },
  {
    id: "solid-speech-bubble",
    c: "people",
    k: "对话 气泡 评论 发言 观点 speech bubble chat comment talk",
    p: ["M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"],
  },
  {
    id: "solid-thumbs-up",
    c: "people",
    k: "点赞 好评 支持 认可 推荐 thumbs up like approve good",
    p: ["M2 10h4v11H2V10zm6 11h9.2a2 2 0 0 0 1.94-1.52l1.4-5.6A2 2 0 0 0 18.6 11H14l.7-3.8a1.8 1.8 0 0 0-1.77-2.2h-.35L8 10.5V21z"],
  },
  {
    id: "solid-thumbs-down",
    c: "people",
    k: "踩 反对 差评 批评 否决 thumbs down dislike bad",
    p: ["M22 14h-4V3h4v11zM16 3H6.8a2 2 0 0 0-1.94 1.52l-1.4 5.6A2 2 0 0 0 5.4 13H10l-.7 3.8A1.8 1.8 0 0 0 11.07 19h.35L16 13.5V3z"],
  },
  {
    id: "solid-arrow-up",
    c: "arrows",
    k: "向上箭头 上升 增长 涨 抬头 arrow up rise growth increase",
    p: ["M12 3l8 8h-5v10H9V11H4l8-8z"],
  },
  {
    id: "solid-arrow-down",
    c: "arrows",
    k: "向下箭头 下降 下跌 减少 降 arrow down fall drop decrease",
    p: ["M12 21l-8-8h5V3h6v10h5l-8 8z"],
  },
  {
    id: "solid-arrow-right",
    c: "arrows",
    k: "向右箭头 前进 流向 推演 下一步 arrow right next flow forward",
    p: ["M21 12l-8 8v-5H3V9h10V4l8 8z"],
  },
  {
    id: "solid-arrow-left",
    c: "arrows",
    k: "向左箭头 返回 回溯 撤退 arrow left back previous",
    p: ["M3 12l8-8v5h10v6H11v5l-8-8z"],
  },
  {
    id: "solid-rocket",
    c: "science",
    k: "火箭 发射 爆发 航天 增长 起飞 rocket launch space growth startup",
    p: ["M12 2c3.5 2 5 5.5 5 9l3 3-3 1-1 3-3-3h-2l-3 3-1-3-3-1 3-3c0-3.5 1.5-7 5-9zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
  },
  {
    id: "solid-coin",
    c: "finance",
    k: "金币 货币 财富 资金 成本 预算 coin money gold finance wealth",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15v1h-2v-1c-1.5-.2-2.6-1-2.8-2.3h1.8c.2.6.8 1 1.9 1 1.1 0 1.7-.4 1.7-1.1 0-.6-.5-1-1.9-1.3-2-.4-3.3-1.1-3.3-2.7 0-1.3 1-2.2 2.6-2.5V6h2v1c1.3.2 2.3 1 2.5 2.2h-1.8c-.2-.5-.7-.9-1.6-.9-.9 0-1.5.4-1.5 1s.5.9 2 1.2c2.1.4 3.2 1.2 3.2 2.8 0 1.4-1 2.4-2.8 2.7z"],
  },
  {
    id: "solid-castle",
    c: "history",
    k: "城堡 要塞 城池 历史 军事 据点 castle fortress city history military",
    p: ["M3 21V9h2V6h2v3h2V6h2v3h2V6h2v3h2V6h2v3h2v12h-6v-5a3 3 0 0 0-6 0v5H3z"],
  },
  {
    id: "solid-swords",
    c: "history",
    k: "双剑 战争 战役 冲突 对抗 历史 swords battle war conflict fight",
    p: [
      "M4 4l4 1 10 10 2-2 1.5 1.5-2.5 2.5 2 2-1.5 1.5-2-2-2.5 2.5L13 19.5l2-2L5 7.5 4 4z",
      "M20 4l-4 1-4.5 4.5 2 2L19 6.5 20 4zM9.5 13.5l-4.5 4.5-2-2L1.5 17.5 4 20l-1.5 1.5L4 23l1.5-1.5L8 24l1.5-1.5-2-2 4-4-2-3z",
    ],
  },
  {
    id: "solid-anchor",
    c: "history",
    k: "船锚 海军 港口 航海 贸易 历史 anchor navy port sea trade",
    p: ["M12 2a3 3 0 0 0-1 5.82V10H8v2h3v6.9A6 6 0 0 1 6.1 14H8l-3-3-3 3h2a8 8 0 0 0 16 0h2l-3-3-3 3h1.9A6 6 0 0 1 13 18.9V12h3v-2h-3V7.82A3 3 0 0 0 12 2z"],
  },
  {
    id: "solid-compass",
    c: "history",
    k: "罗盘 指南针 方向 探索 地理 导航 compass direction explore geography map",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm2.2 12.2L7 17l2.8-7.2L17 7l-2.8 7.2z"],
  },
  {
    id: "solid-globe",
    c: "history",
    k: "地球 全球 世界 国际 地理 互联网 globe earth world global international",
    p: ["M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1 17.93A8 8 0 0 1 4.07 13H8c.2 2.4.9 4.5 2 6.1v.83zm0-8.93H4.07A8 8 0 0 1 11 4.07V5c-1.1 1.6-1.8 3.6-2 6h2zm2 8.93V19.1c1.1-1.6 1.8-3.7 2-6.1h3.93A8 8 0 0 1 13 19.93zM15 11c-.2-2.4-.9-4.4-2-6v-.93A8 8 0 0 1 19.93 11H15z"],
  },
  {
    id: "solid-eye",
    c: "people",
    k: "眼睛 视角 洞察 观察 视觉 关注 eye view vision watch insight",
    p: ["M12 5C6.5 5 2.2 8.5 1 12c1.2 3.5 5.5 7 11 7s9.8-3.5 11-7c-1.2-3.5-5.5-7-11-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm0-6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"],
  },
  {
    id: "solid-burst",
    c: "shapes",
    k: "爆炸 冲击 重点 促销 徽章 热点 burst explosion bang badge hot",
    p: ["M12 1l2.4 4.8 5.3-.8-1.8 5 4.1 3.4-4.8 2.4.8 5.3-5-1.8L9.6 23l-2.4-4.8-5.3.8 1.8-5L-.4 10.6l4.8-2.4-.8-5.3 5 1.8L12 1z"],
  },
  {
    id: "solid-seal",
    c: "history",
    k: "印章 认证 官方 历史 公章 盖章 seal stamp official verified history",
    p: ["M12 2l2.2 2.1 3-.4.9 2.9 2.7 1.3-.9 2.9 1.6 2.6-2.2 2.1.4 3-2.9.9-1.3 2.7-2.9-.9L10 22.8l-2.1-2.2-3 .4-.9-2.9-2.7-1.3.9-2.9L.6 11.3l2.2-2.1-.4-3 2.9-.9L6.6 2.6l2.9.9L12 2zm0 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"],
  },
  {
    id: "solid-pill-badge",
    c: "shapes",
    k: "标签 徽章 胶囊 装饰 tag badge pill",
    p: ["M6 7h12a5 5 0 0 1 0 10H6A5 5 0 0 1 6 7z"],
  },
  {
    id: "solid-triangle-up",
    c: "arrows",
    k: "上三角 涨幅 上升 指标 triangle up gain rise",
    p: ["M12 5l9 14H3L12 5z"],
  },
  {
    id: "solid-triangle-down",
    c: "arrows",
    k: "下三角 跌幅 下降 指标 triangle down loss drop",
    p: ["M12 19L3 5h18l-9 14z"],
  },
  {
    id: "solid-circle-dot",
    c: "shapes",
    k: "圆点 节点 标记 列表 dot bullet node point",
    p: ["M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"],
  },
  {
    id: "solid-hexagon",
    c: "shapes",
    k: "六边形 科技 蜂窝 模块 hexagon tech module",
    p: ["M12 2l8.66 5v10L12 22l-8.66-5V7L12 2z"],
  },
  {
    id: "solid-bar-chart",
    c: "finance",
    k: "柱状图 数据 统计 排名 财经 bar chart stats data finance",
    p: ["M3 13h4v8H3v-8zm7-9h4v17h-4V4zm7 5h4v12h-4V9z"],
  },
];

function main() {
  const iconsDir = findLucideIconsDir();
  const files = fs.readdirSync(iconsDir).filter((f) => f.endsWith(".js")).sort();

  const seenPaths = new Set();
  const records = [];

  for (const file of files) {
    const id = file.replace(/\.js$/, "");
    const src = fs.readFileSync(path.join(iconsDir, file), "utf8");
    const match = src.match(/const __iconNode = (\[[\s\S]*?\]);/);
    if (!match) continue;
    let nodes;
    try {
      // Safe parse: replace unquoted keys if any (lucide uses standard JS object literals)
      nodes = new Function(`return (${match[1]})`)();
    } catch {
      continue;
    }
    if (!Array.isArray(nodes) || nodes.length === 0) continue;

    const paths = [];
    for (const entry of nodes) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [tag, attrs] = entry;
      const d = nodeToPathD(tag, attrs || {});
      if (d) paths.push(d);
    }
    if (paths.length === 0) continue;

    // Deduplicate alias files that share identical path geometry
    const sig = paths.join("|");
    if (seenPaths.has(sig)) continue;
    seenPaths.add(sig);

    records.push({
      id,
      c: inferCategory(id),
      s: 0, // 0 = stroke (lucide), 1 = fill (cc0-solid)
      p: paths,
    });
  }

  for (const solid of CC0_SOLID_ICONS) {
    records.push({
      id: solid.id,
      c: solid.c,
      s: 1,
      k: solid.k,
      p: solid.p,
    });
  }

  const outPath = path.join(ROOT, "packages", "schema", "src", "icons-data.generated.ts");
  const header = `/* eslint-disable */
// AUTO-GENERATED by tools/build-icon-catalog.mjs — DO NOT EDIT BY HAND.
// Sources:
//   - Lucide Icons (ISC License, s: 0 = stroke, 24x24 viewBox)
//   - Pie AICut Curated CC0-1.0 Solid Icons (CC0-1.0, s: 1 = fill, 24x24 viewBox)

export interface CompactIconEntry {
  /** Unique kebab-case icon ID */
  id: string;
  /** Category slug */
  c: string;
  /** 0 = stroke (Lucide, ISC), 1 = fill (CC0 solid) */
  s: 0 | 1;
  /** Optional extra bilingual keywords */
  k?: string;
  /** Normalized 24x24 SVG path 'd' strings */
  p: readonly string[];
}

export const COMPACT_ICON_CATALOG: readonly CompactIconEntry[] = `;

  const body = JSON.stringify(records);
  fs.writeFileSync(outPath, `${header}${body} as const;\n`, "utf8");

  const stats = fs.statSync(outPath);
  const lucideCount = records.filter((r) => r.s === 0).length;
  const solidCount = records.filter((r) => r.s === 1).length;
  console.log(
    `Generated ${outPath}: ${records.length} icons (${lucideCount} Lucide stroke + ${solidCount} CC0 solid), ${(stats.size / 1024).toFixed(1)} KB`,
  );
}

main();
