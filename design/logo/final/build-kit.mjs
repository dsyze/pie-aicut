// Pie AICut — Final Logo Kit Generator (Option D: P Monogram)
// Run: node design/logo/final/build-kit.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));
mkdirSync(OUT, { recursive: true });

const C = {
  crust: '#E9A04B',
  crustDark: '#D88B36',
  cheese1: '#FFD45E',
  cheese2: '#FFE494',
  cheese3: '#FFB326',
  pep: '#E2483D',
  ink: '#17122B',
  inkSoft: '#231C3E',
  paper: '#FAF8F4',
  g1: '#4285F4', // Gemini blue
  g2: '#8E6BFF', // Gemini violet
  g3: '#EB6A9A', // Warm pink-magenta
};

const f = (n) => +n.toFixed(2);
const rad = (d) => (d * Math.PI) / 180;
const pt = (cx, cy, r, a) => [f(cx + r * Math.sin(rad(a))), f(cy - r * Math.cos(rad(a)))];

const wedge = (cx, cy, r, a0, a1) => {
  const [x0, y0] = pt(cx, cy, r, a0);
  const [x1, y1] = pt(cx, cy, r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${f(cx)} ${f(cy)}L${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}Z`;
};

const star = (cx, cy, r, k = 0.22) => {
  const q = r * k;
  return (
    `M${f(cx)} ${f(cy - r)}` +
    `C${f(cx)} ${f(cy - q)} ${f(cx + q)} ${f(cy)} ${f(cx + r)} ${f(cy)}` +
    `C${f(cx + q)} ${f(cy)} ${f(cx)} ${f(cy + q)} ${f(cx)} ${f(cy + r)}` +
    `C${f(cx)} ${f(cy + q)} ${f(cx - q)} ${f(cy)} ${f(cx - r)} ${f(cy)}` +
    `C${f(cx - q)} ${f(cy)} ${f(cx)} ${f(cy - q)} ${f(cx)} ${f(cy - r)}Z`
  );
};

const polarDot = (cx, cy, a, d, r, fill = C.pep) => {
  const [x, y] = pt(cx, cy, d, a);
  return `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${fill}"/>`;
};

const gemDefs = (prefix = 'g') => `
    <linearGradient id="${prefix}Star" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${C.g1}"/>
      <stop offset=".52" stop-color="${C.g2}"/>
      <stop offset="1" stop-color="${C.g3}"/>
    </linearGradient>
    <linearGradient id="${prefix}Stem" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${C.g1}"/>
      <stop offset=".55" stop-color="${C.g2}"/>
      <stop offset="1" stop-color="${C.g3}"/>
    </linearGradient>`;

/**
 * Core P-Monogram geometry centered nicely in 256x256
 * Stem: x=54..96 (w=42), y=28..228 (h=200), rx=21
 * Bowl center: (96, 104), R=76, r=62; middle slice pushed +11px right
 */
function pMarkContent({ prefix = 'g', simplified = false, tx = 0, ty = 0, scale = 1 } = {}) {
  const cx = 96;
  const cy = 104;
  const R = 76;
  const r = 62;
  const off = simplified ? 12 : 11;
  const pepR = simplified ? 9.5 : 8;
  const transform =
    tx || ty || scale !== 1
      ? ` transform="translate(${f(tx)} ${f(ty)}) scale(${f(scale)})"`
      : '';

  return `<g${transform}>
    <!-- AI Stem -->
    <rect x="54" y="28" width="42" height="200" rx="21" fill="url(#${prefix}Stem)"/>
    <!-- Top Slice (0°..60°) -->
    <path d="${wedge(cx, cy, R, 0, 60)}" fill="${C.crust}"/>
    <path d="${wedge(cx, cy, r, 0, 60)}" fill="${C.cheese1}"/>
    <!-- Middle Exploded Slice (60°..120°) -->
    <path d="${wedge(cx + off, cy, R, 60, 120)}" fill="${C.crust}"/>
    <path d="${wedge(cx + off, cy, r, 60, 120)}" fill="${C.cheese2}"/>
    <!-- Bottom Slice (120°..180°) -->
    <path d="${wedge(cx, cy, R, 120, 180)}" fill="${C.crust}"/>
    <path d="${wedge(cx, cy, r, 120, 180)}" fill="${C.cheese3}"/>
    <!-- Toppings -->
    ${polarDot(cx, cy, 32, 40, pepR)}
    ${polarDot(cx + off, cy, 90, 40, pepR)}
    ${polarDot(cx, cy, 148, 40, pepR)}
    <!-- Gemini Sparkles -->
    <path d="${star(178, 194, simplified ? 34 : 31)}" fill="url(#${prefix}Star)"/>
    ${simplified ? '' : `<path d="${star(212, 152, 10)}" fill="url(#${prefix}Star)" opacity=".88"/>`}
  </g>`;
}

/** Monochrome P-Monogram using negative space cut lines */
function pMarkMono(color, id = 'mMono') {
  const cx = 96;
  const cy = 104;
  const R = 76;
  const off = 11;
  const pepR = 8.5;
  const [p1x, p1y] = pt(cx, cy, 40, 32);
  const [p2x, p2y] = pt(cx + off, cy, 40, 90);
  const [p3x, p3y] = pt(cx, cy, 40, 148);
  const defs = `
    <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <!-- Subtle gap between stem and slices -->
      <rect x="94" y="24" width="6" height="162" fill="#000"/>
      <!-- Slice cut lines -->
      <line x1="${cx}" y1="${cy}" x2="${pt(cx, cy, R + 6, 60)[0]}" y2="${pt(cx, cy, R + 6, 60)[1]}" stroke="#000" stroke-width="5"/>
      <line x1="${cx}" y1="${cy}" x2="${pt(cx, cy, R + 6, 120)[0]}" y2="${pt(cx, cy, R + 6, 120)[1]}" stroke="#000" stroke-width="5"/>
      <!-- Punched pepperoni dots -->
      <circle cx="${p1x}" cy="${p1y}" r="${pepR}" fill="#000"/>
      <circle cx="${p2x}" cy="${p2y}" r="${pepR}" fill="#000"/>
      <circle cx="${p3x}" cy="${p3y}" r="${pepR}" fill="#000"/>
    </mask>`;
  const body = `
  <g fill="${color}">
    <rect x="54" y="28" width="42" height="200" rx="21"/>
    <g mask="url(#${id})">
      <path d="${wedge(cx, cy, R, 0, 60)}"/>
      <path d="${wedge(cx + off, cy, R, 60, 120)}"/>
      <path d="${wedge(cx, cy, R, 120, 180)}"/>
    </g>
    <path d="${star(178, 194, 31)}"/>
    <path d="${star(212, 152, 10)}" opacity=".8"/>
  </g>`;
  return { defs, body };
}

const wrapSvg = (w, h, title, defs, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}">
  <title>${title}</title>
  <defs>${defs}
  </defs>
${body}
</svg>
`;

const files = [];

// 1. Primary Mark (Transparent)
files.push({
  name: 'logo-mark.svg',
  label: '主标志（透明底）',
  desc: '标准 256×256 矢量主标，适配浅色/深色任意背景。',
  svg: wrapSvg(256, 256, 'Pie AICut Logo Mark', gemDefs('mk'), pMarkContent({ prefix: 'mk' })),
});

// 2. App Icon — Dark Squircle
files.push({
  name: 'app-icon-dark.svg',
  label: 'App 图标（深色圆角底）',
  desc: '适合 Windows/macOS 桌面图标、任务栏与启动器。',
  svg: wrapSvg(
    256,
    256,
    'Pie AICut App Icon Dark',
    `${gemDefs('ad')}
    <linearGradient id="bgDark" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#221B3D"/>
      <stop offset="1" stop-color="#120E24"/>
    </linearGradient>`,
    `  <rect width="256" height="256" rx="58" fill="url(#bgDark)"/>
  <rect x="2" y="2" width="252" height="252" rx="56" fill="none" stroke="#ffffff" stroke-opacity=".08" stroke-width="2"/>
  ${pMarkContent({ prefix: 'ad', tx: 22, ty: 22, scale: 0.82 })}`
  ),
});

// 3. App Icon — Light Squircle
files.push({
  name: 'app-icon-light.svg',
  label: 'App 图标（浅色暖白底）',
  desc: '适合浅色桌面主题、文档页与商店展示卡片。',
  svg: wrapSvg(
    256,
    256,
    'Pie AICut App Icon Light',
    `${gemDefs('al')}
    <linearGradient id="bgLight" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#FFFDF9"/>
      <stop offset="1" stop-color="#F5EFE4"/>
    </linearGradient>`,
    `  <rect width="256" height="256" rx="58" fill="url(#bgLight)"/>
  <rect x="2" y="2" width="252" height="252" rx="56" fill="none" stroke="#17122B" stroke-opacity=".08" stroke-width="2"/>
  ${pMarkContent({ prefix: 'al', tx: 22, ty: 22, scale: 0.82 })}`
  ),
});

// 4. Favicon (16-32px optical simplified)
files.push({
  name: 'favicon.svg',
  label: 'Favicon 简化版',
  desc: '针对 16–32px 极小尺寸优化，放大圆点与主星并去掉过小辅星。',
  svg: wrapSvg(
    256,
    256,
    'Pie AICut Favicon',
    gemDefs('fv'),
    pMarkContent({ prefix: 'fv', simplified: true, tx: -4, ty: 0, scale: 1.04 })
  ),
});

// 5. Monochrome Dark (for light backgrounds)
{
  const m = pMarkMono(C.ink, 'mInk');
  files.push({
    name: 'logo-mono-dark.svg',
    label: '单色深灰版',
    desc: '用于浅色文档、单色印刷、黑白传真或极简页脚。',
    svg: wrapSvg(256, 256, 'Pie AICut Monochrome Dark', m.defs, m.body),
  });
}

// 6. Monochrome White (for dark backgrounds)
{
  const m = pMarkMono('#FFFFFF', 'mWht');
  files.push({
    name: 'logo-mono-white.svg',
    label: '单色反白版',
    desc: '用于深色界面水印、视频片尾角标或工具栏单色图标。',
    svg: wrapSvg(256, 256, 'Pie AICut Monochrome White', m.defs, m.body),
  });
}

// 7. Wordmark Horizontal — Light BG
function wordmarkSvg({ dark = false, prefix = 'wl' }) {
  const textMain = dark ? '#FFFFFF' : C.ink;
  const textSub = dark ? '#A49BC2' : '#6A6282';
  return wrapSvg(
    640,
    180,
    `Pie AICut Wordmark (${dark ? 'Dark' : 'Light'})`,
    gemDefs(prefix),
    `  ${pMarkContent({ prefix, tx: 16, ty: 16, scale: 0.58 })}
  <text x="176" y="106" font-family="'Segoe UI','Inter','PingFang SC',system-ui,sans-serif" font-size="68" font-weight="800" letter-spacing="-1.5" fill="${textMain}">Pie <tspan fill="url(#${prefix}Star)">AI</tspan>Cut</text>
  <text x="179" y="140" font-family="'Segoe UI','Inter',system-ui,sans-serif" font-size="18" font-weight="500" letter-spacing="3.2" fill="${textSub}">WEBGPU VIDEO REVIEW &amp; CUT</text>`
  );
}

files.push({
  name: 'logo-wordmark-light.svg',
  label: '横版文字组合（浅色底）',
  desc: '适合 GitHub README、官网顶部与文档封面。',
  svg: wordmarkSvg({ dark: false, prefix: 'wl' }),
});

files.push({
  name: 'logo-wordmark-dark.svg',
  label: '横版文字组合（深色底）',
  desc: '适合暗色模式顶栏、启动页与深色宣传图。',
  svg: wordmarkSvg({ dark: true, prefix: 'wd' }),
});

for (const item of files) {
  writeFileSync(join(OUT, item.name), item.svg);
}

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><title>Pie AICut · Final Brand Kit (Option D)</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#f4f2ee;color:#17122b;padding:36px}
  h1{margin:0 0 4px;font-size:26px}
  .sub{color:#6a6282;margin:0 0 28px}
  .hero{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-bottom:24px}
  .banner{border-radius:20px;padding:28px 32px;display:flex;align-items:center;justify-content:center}
  .banner img{max-width:100%;height:110px}
  .light{background:#fff;box-shadow:0 1px 3px #0001}
  .dark{background:#151124}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
  .card{background:#fff;border-radius:18px;padding:18px;box-shadow:0 1px 3px #0001}
  .stage{border-radius:14px;aspect-ratio:1.35;display:grid;place-items:center}
  .stage img{width:54%}
  .stage.bg-l{background:#faf8f4}
  .stage.bg-d{background:#151124}
  .sizes{display:flex;align-items:end;gap:14px;margin-top:10px;padding:8px 12px;background:#faf8f4;border-radius:10px}
  .sizes img:nth-child(1){width:48px}.sizes img:nth-child(2){width:32px}.sizes img:nth-child(3){width:16px}
  .sizes span{margin-left:auto;font-size:12px;color:#8a83a0}
  h2{font-size:15px;margin:12px 0 2px}
  p{margin:0;font-size:13px;color:#5a5272}
</style></head><body>
<h1>Pie AICut · 最终定稿资产包（方案 D · P 字母）</h1>
<p class="sub">几何切分饼底座 · 披萨切片意象 · Gemini 四角星点缀</p>

<div class="hero">
  <div class="banner light"><img src="logo-wordmark-light.svg" alt="Wordmark Light"/></div>
  <div class="banner dark"><img src="logo-wordmark-dark.svg" alt="Wordmark Dark"/></div>
</div>

<div class="grid">
  <div class="card">
    <div class="stage bg-l"><img src="logo-mark.svg"/></div>
    <div class="sizes"><img src="logo-mark.svg"/><img src="logo-mark.svg"/><img src="logo-mark.svg"/><span>48 / 32 / 16px</span></div>
    <h2>logo-mark.svg</h2>
    <p>主标志（透明底）</p>
  </div>
  <div class="card">
    <div class="stage bg-l"><img src="app-icon-dark.svg"/></div>
    <div class="sizes"><img src="app-icon-dark.svg"/><img src="app-icon-dark.svg"/><img src="app-icon-dark.svg"/><span>48 / 32 / 16px</span></div>
    <h2>app-icon-dark.svg</h2>
    <p>桌面端 App 图标（深色圆角底）</p>
  </div>
  <div class="card">
    <div class="stage bg-d"><img src="app-icon-light.svg"/></div>
    <div class="sizes"><img src="app-icon-light.svg"/><img src="app-icon-light.svg"/><img src="app-icon-light.svg"/><span>48 / 32 / 16px</span></div>
    <h2>app-icon-light.svg</h2>
    <p>桌面端 App 图标（浅色暖白底）</p>
  </div>
  <div class="card">
    <div class="stage bg-l"><img src="favicon.svg"/></div>
    <div class="sizes"><img src="favicon.svg"/><img src="favicon.svg"/><img src="favicon.svg"/><span>48 / 32 / 16px</span></div>
    <h2>favicon.svg</h2>
    <p>极小尺寸光学优化版</p>
  </div>
  <div class="card">
    <div class="stage bg-l"><img src="logo-mono-dark.svg"/></div>
    <h2>logo-mono-dark.svg</h2>
    <p>单色深灰版（浅底/文档印刷）</p>
  </div>
  <div class="card">
    <div class="stage bg-d"><img src="logo-mono-white.svg"/></div>
    <h2>logo-mono-white.svg</h2>
    <p>单色反白版（深底/角标水印）</p>
  </div>
</div>
</body></html>
`;

writeFileSync(join(OUT, 'brand-kit.html'), html);
console.log(`wrote ${files.length} SVGs + brand-kit.html to ${OUT}`);
