/** Run with pnpm exec tsx tools/generate-agent-ranges.mjs. No running Studio required. */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "../packages/schema/src/index.ts";

const output = new URL("../docs/AGENT_NUMERIC_RANGES.md", import.meta.url);
const bridge = new URL("../apps/desktop/src-tauri/src/agent_bridge.rs", import.meta.url);

function interval(min, max, openLeft = false, openRight = false) {
  if (min == null && max == null) return "未声明";
  if (min == null) return (openRight ? "< " : "≤ ") + max;
  if (max == null) return (openLeft ? "> " : "≥ ") + min;
  return `${openLeft ? "(" : "["}${min}, ${max}${openRight ? ")" : "]"}`;
}

// Zod v3 stores inclusive and exclusive checks separately. Reject new constraint types
// rather than silently generating a misleading interval after a dependency upgrade.
function numberBounds(checks) {
  let lo, hi;
  for (const c of checks) {
    if (c.kind === "min") {
      if (!lo || c.value > lo.value || (c.value === lo.value && !c.inclusive)) lo = c;
    } else if (c.kind === "max") {
      if (!hi || c.value < hi.value || (c.value === hi.value && !c.inclusive)) hi = c;
    } else if (!["int", "finite"].includes(c.kind)) {
      throw new Error(`Unsupported ZodNumber check: ${c.kind}`);
    }
  }
  return interval(lo?.value, hi?.value, lo?.inclusive === false, hi?.inclusive === false);
}

export function schemaRows() {
  const rows = new Map();
  const anchors = new Set();
  const visited = new Set();
  const ancestors = new Set();
  let aliases;
  function visit(s, path, fallback) {
    // Reusable nodes can occur at many paths. Stop only recursive children on this branch.
    if (ancestors.has(s) || aliases?.has(s)) return;
    if (s === schema.TimeAnchorSchema && path !== "TimeAnchor") {
      anchors.add(path);
      return;
    }
    visited.add(s);
    ancestors.add(s);
    const d = s._def;
    const add = (kind, bounds) => {
      const row = [path, kind, bounds, typeof fallback === "number" ? fallback : "—"];
      rows.set(JSON.stringify(row), row);
    };
    switch (d.typeName) {
      case "ZodObject":
        for (const [key, child] of Object.entries(s.shape)) visit(child, path + "." + key);
        break;
      case "ZodArray":
        if (d.minLength || d.maxLength || d.exactLength) {
          add("数组项数", d.exactLength?.value ?? interval(d.minLength?.value, d.maxLength?.value));
        }
        visit(d.type, path + "[]");
        break;
      case "ZodTuple":
        d.items.forEach((item, i) => visit(item, path + "[" + i + "]", fallback?.[i]));
        if (d.rest) visit(d.rest, path + "[]");
        break;
      case "ZodRecord":
        visit(d.valueType, path + "[key]");
        break;
      case "ZodLazy":
        visit(s.schema, path, fallback);
        break;
      case "ZodDefault":
        visit(d.innerType, path, d.defaultValue());
        break;
      case "ZodOptional":
      case "ZodNullable":
        visit(d.innerType, path, fallback);
        break;
      case "ZodEffects":
        visit(d.schema, path, fallback);
        break;
      case "ZodDiscriminatedUnion":
        for (const branch of d.options) {
          visit(branch, path + "[" + d.discriminator + "=" + branch.shape[d.discriminator].value + "]");
        }
        break;
      case "ZodUnion":
        if (d.options.every((n) => n._def.typeName === "ZodLiteral" && typeof n.value === "number")) {
          add("枚举", d.options.map((n) => n.value).join("、"));
        } else {
          for (const branch of d.options) visit(branch, path, fallback);
        }
        break;
      case "ZodLiteral":
        if (typeof d.value === "number") add("常量", d.value);
        break;
      case "ZodNumber":
        add(s.isInt ? "整数" : "数值", numberBounds(d.checks));
        break;
      case "ZodString": case "ZodBoolean": case "ZodEnum": case "ZodNull": case "ZodUnknown": break;
      default: throw new Error(`Unhandled schema at ${path}: ${d.typeName}`);
    }
    ancestors.delete(s);
  }
  visit(schema.MappieProjectSchema, "project");
  visit(schema.TimeAnchorSchema, "TimeAnchor");
  visit(schema.StudioProjectV2Schema, "v2");
  visit(schema.RegistryIndexSchema, "registry");
  visit(schema.DeclarativeMotionSpecSchema, "motion");
  // Cover future standalone schemas, omitting aliases for fields already indexed above.
  for (const [name, s] of Object.entries(schema)) {
    if (!name.endsWith("Schema") || !s?._def || visited.has(s)) continue;
    aliases = new Set(visited);
    visit(s, name.slice(0, -6));
  }
  return { rows: [...rows.values()], anchors: [...anchors] };
}

function assets() {
  const records = [...schema.BUILTIN_OFFICIAL_ASSETS, ...schema.DOWNLOADABLE_OFFICIAL_ASSETS, ...schema.MAP_KIT_ASSETS];
  const rows = [];
  for (const item of records) {
    for (const [name, param] of Object.entries(item.paramsSchema ?? {})) {
      if (param.type === "number" && (param.min != null || param.max != null)) {
        rows.push([item.id + "." + name, "数值", interval(param.min, param.max), param.default]);
      }
    }
  }
  return rows;
}

// The native tools are declared as a literal serde_json array. The function may enrich
// outputSchema at runtime, but inputSchema must be readable without starting the desktop app.
export function toolRows() {
  const source = readFileSync(bridge, "utf8");
  const block = source.match(/fn mcp_tools_schema\b[\s\S]*?json!\(\s*(\[[\s\S]*?\n\s*\])\s*\)/);
  if (!block) throw new Error("Desktop MCP input schema array not found");
  const rows = [];
  function visit(name, field) {
    if (field.type === "number" || field.type === "integer") {
      rows.push([name, field.type === "integer" ? "整数" : "数值", interval(field.minimum, field.maximum), field.default ?? "—"]);
    }
    for (const [key, child] of Object.entries(field.properties ?? {})) visit(name + "." + key, child);
    if (field.items) visit(name + "[]", field.items);
  }
  for (const tool of JSON.parse(block[1])) visit(tool.name, tool.inputSchema);
  return rows;
}

function table(rows) {
  return [
    "| 字段 | 类型 | 取值范围 | 默认值 |",
    "| --- | --- | --- | --- |",
    ...rows.map(([path, kind, bounds, value]) => `| \`${path}\` | ${kind} | ${bounds} | ${value} |`),
  ].join("\n");
}

export function generateRanges() {
  const { rows, anchors } = schemaRows();
  const sections = [
    ["工程与时间线", /^project\.(?:schemaVersion|meta\.|scenes$|scenes\[\]\.(?:leadSec|tailSec))/],
    ["视频、画中画与变速", /^project\.scenes\[\]\.videoClips/],
    ["图片与贴纸", /^project\.scenes\[\]\.(?:imageClips|iconStickers|pip)/],
    ["文字、字幕与旁白", /^project\.(?:captionStyle|scenes\[\]\.(?:captionStyle|textClips|voice))/],
    ["音频与音效", /^project\.(?:audio|scenes\[\]\.sfxEvents)/],
    ["动效卡片、场景、特效与转场", /^project\.(?:effects|themeOverrides|scenes\[\]\.(?:effects|background|transitionOut|motionCards))/],
    ["地图与镜头", /^project\./],
    ["多轨导出", /^v2\./],
    ["资产清单", /^registry\./],
    ["声明式动效", /^motion\./],
    ["其他独立类型", /./],
  ];
  const parts = [
    "# Pie AICut 数值范围",
    "通过 `GET /api/contract?section=ranges` 读取本表。修改字段后，在仓库根目录运行 `pnpm exec tsx tools/generate-agent-ranges.mjs` 重新生成。",
    "## 查表方法",
    "- `project` 表示工程根节点，`v2` 表示多轨导出。数组元素写作 `[]`，固定位置从 `[0]` 开始，`[key]` 表示任意键。\n" +
    "- 方括号包含端点，圆括号排除端点。未声明表示字段未设置上下限。默认值来自字段自身声明，破折号表示未直接声明数值默认值。省略整个父对象时，父级默认配置可能不同。\n" +
    "- 表中列出数字分支和受限数组的项数。联合类型还可能支持其他写法，跨字段关系仍按工程校验执行。预设、主题和运行时可另行提供默认值。",
    "## 共用时间锚点",
    "下列字段支持 `TimeAnchor` 的数值分支。节拍 `beat` 从 0 开始，关键词序号 `occurrence` 从 1 开始。变速关键帧的 `at` 不接受关键词，`easeRange` 的起点必须小于终点。",
    table(rows.filter(([p]) => p.startsWith("TimeAnchor."))),
    anchors.map((path) => "- `" + path + "`").join("\n"),
  ];
  let remaining = rows.filter(([p]) => !p.startsWith("TimeAnchor."));
  for (const [title, pattern] of sections) {
    const matched = remaining.filter(([path]) => pattern.test(path));
    if (matched.length) parts.push("## " + title, table(matched));
    remaining = remaining.filter(([path]) => !pattern.test(path));
  }
  parts.push(
    "## 官方资产参数",
    "下表按 `资产 ID.参数名` 列出内置清单 `paramsSchema` 的数值范围。可通过 `assets_list` 查看参数含义。",
    table(assets()),
    "## 桌面 MCP 输入字段",
    "此表读取桌面端内置工具的 `inputSchema`。未声明上下限时也要遵守下面的运行时约束。插件参数以当前实例的 `tools/list` 为准。",
    table(toolRows()),
    "## 桌面端常用运行时约束",
    "以下范围来自桌面端实现，输入超出范围时部分工具会自动调整。\n\n" +
    "- 工程帧率为 15–120。视频导出帧率为 10–60，宽度 320–3840、高度 180–3840，宽高向下取偶数。\n" +
    "- `render_frame_at` 与 `layout_dump` 的 `width` 为 320–1920，`render_strip.count` 为 2–12。竖屏检查中的 `width` 指长边。\n" +
    "- `render_preview_clip` 的 `width` 为 320–1280，帧率为 5–30，单段最长 15 秒。`render_audio_clip.sampleRate` 为 8000–48000 Hz。\n" +
    "- 视觉索引的 `windowSec` 请求值为 4–120 秒，`maxWindows` 为 1–240。长素材可能按窗口总量调整实际步长。\n" +
    "- `media_synthesize_voice` 的 `speed` 为 0.5–2，`captionMaxChars` 为 12–80，`sentencePauseMs` 为 0–1000。",
  );
  return parts.join("\n\n") + "\n";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(output, generateRanges(), "utf8");
}
