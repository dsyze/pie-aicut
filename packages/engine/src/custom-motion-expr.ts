import {
  clamp01,
  countDecimals,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  formatNumber,
  withAlpha,
} from "./motion-kit.js";

/**
 * Zero-eval safe recursive-descent expression parser and evaluator for custom motion cards
 * (Track A1 declarative canvas specs & Track A2 frame-driven SVG templates).
 */

type Token =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "id"; value: string }
  | { kind: "op"; value: string }
  | { kind: "punct"; value: string };

type ExprNode =
  | { kind: "lit"; value: unknown }
  | { kind: "id"; name: string }
  | { kind: "array"; items: ExprNode[] }
  | { kind: "unary"; op: string; arg: ExprNode }
  | { kind: "binary"; op: string; left: ExprNode; right: ExprNode }
  | { kind: "ternary"; cond: ExprNode; whenTrue: ExprNode; whenFalse: ExprNode }
  | { kind: "member"; object: ExprNode; property: string }
  | { kind: "index"; object: ExprNode; index: ExprNode }
  | { kind: "call"; callee: string; args: ExprNode[] };

const AST_CACHE = new Map<string, ExprNode>();
const MAX_AST_CACHE = 2048;
const MAX_EVAL_STEPS = 2000;
const BLOCKED_PROPS = new Set(["__proto__", "prototype", "constructor"]);

function toFiniteNumber(v: unknown, fallback = 0): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : fallback;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed) return fallback;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

const BUILTIN_FUNCTIONS: Record<string, (...args: unknown[]) => unknown> = {
  clamp: (x, lo, hi) => {
    const n = toFiniteNumber(x);
    const l = toFiniteNumber(lo);
    const h = toFiniteNumber(hi, 1);
    return Math.max(l, Math.min(h, n));
  },
  clamp01: (x) => clamp01(toFiniteNumber(x)),
  lerp: (a, b, t) => {
    const av = toFiniteNumber(a);
    const bv = toFiniteNumber(b);
    return av + (bv - av) * toFiniteNumber(t);
  },
  min: (...args) => Math.min(...args.map((a) => toFiniteNumber(a))),
  max: (...args) => Math.max(...args.map((a) => toFiniteNumber(a))),
  abs: (x) => Math.abs(toFiniteNumber(x)),
  floor: (x) => Math.floor(toFiniteNumber(x)),
  ceil: (x) => Math.ceil(toFiniteNumber(x)),
  round: (x, decimals) => {
    const n = toFiniteNumber(x);
    if (decimals === undefined) return Math.round(n);
    const d = Math.max(0, Math.min(8, Math.round(toFiniteNumber(decimals))));
    const factor = 10 ** d;
    return Math.round(n * factor) / factor;
  },
  sin: (x) => Math.sin(toFiniteNumber(x)),
  cos: (x) => Math.cos(toFiniteNumber(x)),
  pow: (a, b) => Math.pow(toFiniteNumber(a), toFiniteNumber(b)),
  sqrt: (x) => Math.sqrt(Math.max(0, toFiniteNumber(x))),
  easeOutCubic: (t) => easeOutCubic(toFiniteNumber(t)),
  easeInOutCubic: (t) => easeInOutCubic(toFiniteNumber(t)),
  easeOutBack: (t) => easeOutBack(toFiniteNumber(t)),
  easeOutExpo: (t) => easeOutExpo(toFiniteNumber(t)),
  formatNumber: (val, decimals) => {
    const n = toFiniteNumber(val);
    const d = decimals === undefined ? countDecimals(n) : Math.max(0, Math.min(6, Math.round(toFiniteNumber(decimals))));
    return formatNumber(n, d);
  },
  countDecimals: (val) => countDecimals(toFiniteNumber(val)),
  withAlpha: (color, alpha) => withAlpha(String(color ?? "#ffffff"), clamp01(toFiniteNumber(alpha, 1))),
  truncate: (s, maxLen) => {
    const strVal = String(s ?? "");
    const cap = Math.max(1, Math.round(toFiniteNumber(maxLen, 32)));
    return strVal.length > cap ? `${strVal.slice(0, Math.max(1, cap - 1))}…` : strVal;
  },
  len: (x) => {
    if (Array.isArray(x) || typeof x === "string") return x.length;
    if (x && typeof x === "object") return Object.keys(x as Record<string, unknown>).length;
    return 0;
  },
  str: (x) => (x === null || x === undefined ? "" : String(x)),
  num: (x, fallback) => toFiniteNumber(x, toFiniteNumber(fallback, 0)),
};

function tokenizeExpr(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = src.length;
  while (i < len) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let s = "";
      while (i < len && src[i] !== quote) {
        if (src[i] === "\\" && i + 1 < len) {
          const esc = src[i + 1]!;
          if (esc === "n") s += "\n";
          else if (esc === "t") s += "\t";
          else s += esc;
          i += 2;
        } else {
          s += src[i]!;
          i += 1;
        }
      }
      if (src[i] !== quote) {
        throw new Error(`Unterminated string literal in expression: ${src}`);
      }
      i += 1;
      tokens.push({ kind: "str", value: s });
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < len && src[i + 1]! >= "0" && src[i + 1]! <= "9")) {
      const start = i;
      while (i < len && /[0-9.]/.test(src[i]!)) i += 1;
      if (i < len && (src[i] === "e" || src[i] === "E")) {
        i += 1;
        if (i < len && (src[i] === "+" || src[i] === "-")) i += 1;
        while (i < len && /[0-9]/.test(src[i]!)) i += 1;
      }
      const numVal = Number(src.slice(start, i));
      if (!Number.isFinite(numVal)) {
        throw new Error(`Invalid numeric literal "${src.slice(start, i)}"`);
      }
      tokens.push({ kind: "num", value: numVal });
      continue;
    }
    if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$") {
      const start = i;
      i += 1;
      while (i < len && /[a-zA-Z0-9_$]/.test(src[i]!)) i += 1;
      tokens.push({ kind: "id", value: src.slice(start, i) });
      continue;
    }
    const three = src.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ kind: "op", value: three });
      i += 3;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "&&" || two === "||" || two === "??") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/%<>!".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if ("()[].,?:".includes(ch)) {
      tokens.push({ kind: "punct", value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected token "${ch}" in expression: ${src}`);
  }
  return tokens;
}

class ExprParser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    const t = this.tokens[this.pos];
    this.pos += 1;
    return t;
  }

  parse(): ExprNode {
    const node = this.parseTernary();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected trailing token in expression`);
    }
    return node;
  }

  private parseTernary(): ExprNode {
    const cond = this.parseNullish();
    const t = this.peek();
    if (t?.kind === "punct" && t.value === "?") {
      this.next();
      const whenTrue = this.parseTernary();
      const colon = this.next();
      if (!colon || colon.kind !== "punct" || colon.value !== ":") {
        throw new Error("Expected ':' in ternary expression");
      }
      const whenFalse = this.parseTernary();
      return { kind: "ternary", cond, whenTrue, whenFalse };
    }
    return cond;
  }

  private parseNullish(): ExprNode {
    let left = this.parseOr();
    while (this.peek()?.kind === "op" && this.peek()!.value === "??") {
      this.next();
      left = { kind: "binary", op: "??", left, right: this.parseOr() };
    }
    return left;
  }

  private parseOr(): ExprNode {
    let left = this.parseAnd();
    while (this.peek()?.kind === "op" && this.peek()!.value === "||") {
      this.next();
      left = { kind: "binary", op: "||", left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ExprNode {
    let left = this.parseEquality();
    while (this.peek()?.kind === "op" && this.peek()!.value === "&&") {
      this.next();
      left = { kind: "binary", op: "&&", left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseComparison();
    while (
      this.peek()?.kind === "op" &&
      ["==", "===", "!=", "!=="].includes(String(this.peek()!.value))
    ) {
      const op = String(this.next()!.value);
      left = { kind: "binary", op, left, right: this.parseComparison() };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (
      this.peek()?.kind === "op" &&
      ["<", "<=", ">", ">="].includes(String(this.peek()!.value))
    ) {
      const op = String(this.next()!.value);
      left = { kind: "binary", op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek()?.kind === "op" && (this.peek()!.value === "+" || this.peek()!.value === "-")) {
      const op = String(this.next()!.value);
      left = { kind: "binary", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (
      this.peek()?.kind === "op" &&
      ["*", "/", "%"].includes(String(this.peek()!.value))
    ) {
      const op = String(this.next()!.value);
      left = { kind: "binary", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const t = this.peek();
    if (t?.kind === "op" && (t.value === "!" || t.value === "-" || t.value === "+")) {
      this.next();
      return { kind: "unary", op: t.value, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): ExprNode {
    let node = this.parsePrimary();
    while (true) {
      const t = this.peek();
      if (t?.kind === "punct" && t.value === ".") {
        this.next();
        const prop = this.next();
        if (!prop || prop.kind !== "id") {
          throw new Error("Expected property identifier after '.'");
        }
        node = { kind: "member", object: node, property: prop.value };
      } else if (t?.kind === "punct" && t.value === "[") {
        this.next();
        const index = this.parseTernary();
        const close = this.next();
        if (!close || close.kind !== "punct" || close.value !== "]") {
          throw new Error("Expected ']'");
        }
        node = { kind: "index", object: node, index };
      } else {
        break;
      }
    }
    return node;
  }

  private parsePrimary(): ExprNode {
    const t = this.next();
    if (!t) throw new Error("Unexpected end of expression");
    if (t.kind === "num" || t.kind === "str") {
      return { kind: "lit", value: t.value };
    }
    if (t.kind === "punct" && t.value === "(") {
      const inner = this.parseTernary();
      const close = this.next();
      if (!close || close.kind !== "punct" || close.value !== ")") {
        throw new Error("Expected ')'");
      }
      return inner;
    }
    if (t.kind === "punct" && t.value === "[") {
      const items: ExprNode[] = [];
      while (!(this.peek()?.kind === "punct" && this.peek()!.value === "]")) {
        items.push(this.parseTernary());
        if (this.peek()?.kind === "punct" && this.peek()!.value === ",") {
          this.next();
        } else {
          break;
        }
      }
      const close = this.next();
      if (!close || close.kind !== "punct" || close.value !== "]") {
        throw new Error("Expected ']'");
      }
      return { kind: "array", items };
    }
    if (t.kind === "id") {
      if (t.value === "true") return { kind: "lit", value: true };
      if (t.value === "false") return { kind: "lit", value: false };
      if (t.value === "null") return { kind: "lit", value: null };
      if (t.value === "undefined") return { kind: "lit", value: undefined };
      if (t.value === "PI") return { kind: "lit", value: Math.PI };
      if (this.peek()?.kind === "punct" && this.peek()!.value === "(") {
        this.next();
        const args: ExprNode[] = [];
        while (!(this.peek()?.kind === "punct" && this.peek()!.value === ")")) {
          args.push(this.parseTernary());
          if (this.peek()?.kind === "punct" && this.peek()!.value === ",") {
            this.next();
          } else {
            break;
          }
        }
        const close = this.next();
        if (!close || close.kind !== "punct" || close.value !== ")") {
          throw new Error(`Expected ')' after call to ${t.value}`);
        }
        return { kind: "call", callee: t.value, args };
      }
      return { kind: "id", name: t.value };
    }
    throw new Error(`Unexpected token in expression`);
  }
}

export function compileMotionExpr(expr: string): ExprNode {
  const key = expr.trim();
  const cached = AST_CACHE.get(key);
  if (cached) return cached;
  const tokens = tokenizeExpr(key);
  const ast = new ExprParser(tokens).parse();
  if (AST_CACHE.size >= MAX_AST_CACHE) AST_CACHE.clear();
  AST_CACHE.set(key, ast);
  return ast;
}

function evalNode(node: ExprNode, scope: Record<string, unknown>, state: { steps: number }): unknown {
  state.steps += 1;
  if (state.steps > MAX_EVAL_STEPS) {
    throw new Error("Motion expression step budget exceeded");
  }
  switch (node.kind) {
    case "lit":
      return node.value;
    case "id":
      return BLOCKED_PROPS.has(node.name) ? undefined : scope[node.name];
    case "array":
      return node.items.map((it) => evalNode(it, scope, state));
    case "unary": {
      const v = evalNode(node.arg, scope, state);
      if (node.op === "!") return !v;
      if (node.op === "-") return -toFiniteNumber(v);
      return toFiniteNumber(v);
    }
    case "ternary":
      return evalNode(node.cond, scope, state)
        ? evalNode(node.whenTrue, scope, state)
        : evalNode(node.whenFalse, scope, state);
    case "member": {
      if (BLOCKED_PROPS.has(node.property)) return undefined;
      const obj = evalNode(node.object, scope, state);
      if (obj === null || obj === undefined) return undefined;
      if (typeof obj !== "object" && typeof obj !== "string") return undefined;
      if (node.property === "length" && (Array.isArray(obj) || typeof obj === "string")) {
        return obj.length;
      }
      if (typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, node.property)) {
        return (obj as Record<string, unknown>)[node.property];
      }
      return undefined;
    }
    case "index": {
      const obj = evalNode(node.object, scope, state);
      const idx = evalNode(node.index, scope, state);
      if (Array.isArray(obj)) {
        const i = Math.trunc(toFiniteNumber(idx, -1));
        return i >= 0 && i < obj.length ? obj[i] : undefined;
      }
      if (obj && typeof obj === "object") {
        const prop = String(idx ?? "");
        if (BLOCKED_PROPS.has(prop)) return undefined;
        return Object.prototype.hasOwnProperty.call(obj, prop)
          ? (obj as Record<string, unknown>)[prop]
          : undefined;
      }
      return undefined;
    }
    case "call": {
      const fn = BUILTIN_FUNCTIONS[node.callee];
      if (!fn) {
        throw new Error(`Disallowed or unknown motion function: ${node.callee}`);
      }
      const args = node.args.map((a) => evalNode(a, scope, state));
      return fn(...args);
    }
    case "binary": {
      if (node.op === "&&") {
        const l = evalNode(node.left, scope, state);
        return l ? evalNode(node.right, scope, state) : l;
      }
      if (node.op === "||") {
        const l = evalNode(node.left, scope, state);
        return l ? l : evalNode(node.right, scope, state);
      }
      if (node.op === "??") {
        const l = evalNode(node.left, scope, state);
        return l !== null && l !== undefined ? l : evalNode(node.right, scope, state);
      }
      const l = evalNode(node.left, scope, state);
      const r = evalNode(node.right, scope, state);
      switch (node.op) {
        case "+":
          return typeof l === "string" || typeof r === "string"
            ? `${l ?? ""}${r ?? ""}`
            : toFiniteNumber(l) + toFiniteNumber(r);
        case "-":
          return toFiniteNumber(l) - toFiniteNumber(r);
        case "*":
          return toFiniteNumber(l) * toFiniteNumber(r);
        case "/": {
          const denom = toFiniteNumber(r);
          return denom === 0 ? 0 : toFiniteNumber(l) / denom;
        }
        case "%": {
          const denom = toFiniteNumber(r);
          return denom === 0 ? 0 : toFiniteNumber(l) % denom;
        }
        case "==":
          // eslint-disable-next-line eqeqeq
          return l == r;
        case "===":
          return l === r;
        case "!=":
          // eslint-disable-next-line eqeqeq
          return l != r;
        case "!==":
          return l !== r;
        case "<":
          return toFiniteNumber(l) < toFiniteNumber(r);
        case "<=":
          return toFiniteNumber(l) <= toFiniteNumber(r);
        case ">":
          return toFiniteNumber(l) > toFiniteNumber(r);
        case ">=":
          return toFiniteNumber(l) >= toFiniteNumber(r);
        default:
          return undefined;
      }
    }
  }
}

export function evaluateMotionExpr(expr: string, scope: Record<string, unknown>): unknown {
  const ast = compileMotionExpr(expr);
  return evalNode(ast, scope, { steps: 0 });
}

export function resolveNumberExpr(
  val: number | string | undefined,
  scope: Record<string, unknown>,
  fallback = 0,
  onError?: (expr: string, message: string) => void,
): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : fallback;
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  const directNum = Number(trimmed);
  if (Number.isFinite(directNum)) return directNum;
  const unwrapped =
    trimmed.startsWith("{{") && trimmed.endsWith("}}") ? trimmed.slice(2, -2).trim() : trimmed;
  try {
    const out = evaluateMotionExpr(unwrapped, scope);
    return toFiniteNumber(out, fallback);
  } catch (err) {
    onError?.(unwrapped, err instanceof Error ? err.message : String(err));
    return fallback;
  }
}

export function resolveBoolExpr(
  val: boolean | string | undefined,
  scope: Record<string, unknown>,
  fallback = true,
  onError?: (expr: string, message: string) => void,
): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  const unwrapped =
    trimmed.startsWith("{{") && trimmed.endsWith("}}") ? trimmed.slice(2, -2).trim() : trimmed;
  try {
    return Boolean(evaluateMotionExpr(unwrapped, scope));
  } catch (err) {
    onError?.(unwrapped, err instanceof Error ? err.message : String(err));
    return fallback;
  }
}

export function interpolateTemplateString(
  tpl: string,
  scope: Record<string, unknown>,
  escapeValue?: (s: string) => string,
  onError?: (expr: string, message: string) => void,
): string {
  if (!tpl.includes("{{")) return tpl;
  return tpl.replace(/\{\{([\s\S]*?)\}\}/g, (_, rawExpr: string) => {
    try {
      const val = evaluateMotionExpr(rawExpr, scope);
      const rendered = val === null || val === undefined ? "" : String(val);
      return escapeValue ? escapeValue(rendered) : rendered;
    } catch (err) {
      onError?.(rawExpr.trim(), err instanceof Error ? err.message : String(err));
      return "";
    }
  });
}

const CSS_COLOR_LITERAL_RE =
  /^(?:#|rgba?\(|hsla?\(|oklch\(|lab\(|lch\(|color\(|transparent$|currentColor$|none$)/i;
const PLAIN_ALPHA_ID_RE = /^[a-zA-Z]+$/;

export function resolveStringOrColorExpr(
  val: string | undefined,
  scope: Record<string, unknown>,
  fallback: string,
  onError?: (expr: string, message: string) => void,
): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  if (trimmed.includes("{{")) {
    const out = interpolateTemplateString(trimmed, scope, undefined, onError).trim();
    return out || fallback;
  }
  if (CSS_COLOR_LITERAL_RE.test(trimmed)) {
    return trimmed;
  }
  if (PLAIN_ALPHA_ID_RE.test(trimmed)) {
    if (Object.prototype.hasOwnProperty.call(scope, trimmed)) {
      const scopedVal = scope[trimmed];
      if (typeof scopedVal === "string" && scopedVal.trim()) {
        return scopedVal.trim();
      }
    }
    return trimmed;
  }
  try {
    const res = evaluateMotionExpr(trimmed, scope);
    if (typeof res === "string" && res.trim()) return res.trim();
    if (typeof res === "number" && Number.isFinite(res)) return String(res);
    onError?.(trimmed, "表达式求值为空，已回退默认颜色");
    return fallback;
  } catch (err) {
    onError?.(trimmed, err instanceof Error ? err.message : String(err));
    return fallback;
  }
}
