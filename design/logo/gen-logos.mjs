// Pie AICut logo concepts generator
// 几何切分饼（底座） → 披萨（最终意象） + Gemini 四角星（点缀）
// Run: node design/logo/gen-logos.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));
mkdirSync(OUT, { recursive: true });

// ---------- palette ----------
const C = {
  crust: '#E9A04B',
  crustDeep: '#C9782E',
  cheese1: '#FFD45E',
  cheese2: '#FFC23A',
  cheese3: '#FFB01F',
  cheese4: '#FFE28E',
  pep: '#E2483D',
  ink: '#1B1530',
  g1: '#4C8DFF',
  g2: '#9A6BFF',
  g3: '#F06B9B',
};

// ---------- geometry helpers ----------
const f = (n) => +n.toFixed(2);
const rad = (d) => (d * Math.PI) / 180;
/** angle in degrees, 0 = 12 o'clock, clockwise */
const pt = (cx, cy, r, a) => [f(cx + r * Math.sin(rad(a))), f(cy - r * Math.cos(rad(a)))];
const wedge = (cx, cy, r, a0, a1) => {
  const [x0, y0] = pt(cx, cy, r, a0);
  const [x1, y1] = pt(cx, cy, r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${f(cx)} ${f(cy)}L${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}Z`;
};
const annulus = (cx, cy, r0, r1, a0, a1) => {
  const large = a1 - a0 > 180 ? 1 : 0;
  const [a, b] = pt(cx, cy, r1, a0);
  const [c, d] = pt(cx, cy, r1, a1);
  const [e, g] = pt(cx, cy, r0, a1);
  const [h, i] = pt(cx, cy, r0, a0);
  return `M${a} ${b}A${r1} ${r1} 0 ${large} 1 ${c} ${d}L${e} ${g}A${r0} ${r0} 0 ${large} 0 ${h} ${i}Z`;
};
/** Gemini-style 4-point sparkle. k = control ratio (smaller → slimmer arms) */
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
const dot = (x, y, r, fill = C.pep) => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${fill}"/>`;
const polar = (cx, cy, a, d, r, fill) => {
  const [x, y] = pt(cx, cy, d, a);
  return dot(x, y, r, fill);
};

const gemGrad = (id, x1 = 0, y1 = 0, x2 = 1, y2 = 1) => `
    <linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">
      <stop offset=".1" stop-color="${C.g1}"/>
      <stop offset=".6" stop-color="${C.g2}"/>
      <stop offset="1" stop-color="${C.g3}"/>
    </linearGradient>`;

const svg = (title, defs, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" role="img" aria-label="${title}">
  <title>${title}</title>
  <defs>${defs}
  </defs>
${body}
</svg>
`;

const logos = [];

// ============ A. 爆出切片 Exploded Slice ============
{
  const cx = 128, cy = 128, R = 96, r = 82;
  // exploded slice offset along 30°
  const [ox, oy] = pt(cx, cy, 22, 30);
  const body = `
  <g transform="translate(-6 8)">
    <path d="${wedge(cx, cy, R, 60, 360)}" fill="${C.crust}"/>
    <path d="${wedge(cx, cy, r, 60, 150)}" fill="${C.cheese1}"/>
    <path d="${wedge(cx, cy, r, 150, 250)}" fill="${C.cheese2}"/>
    <path d="${wedge(cx, cy, r, 250, 360)}" fill="${C.cheese3}"/>
    <g stroke="${C.crustDeep}" stroke-width="3" stroke-linecap="round" opacity=".55">
      <line x1="${cx}" y1="${cy}" x2="${pt(cx, cy, r, 150)[0]}" y2="${pt(cx, cy, r, 150)[1]}"/>
      <line x1="${cx}" y1="${cy}" x2="${pt(cx, cy, r, 250)[0]}" y2="${pt(cx, cy, r, 250)[1]}"/>
    </g>
    ${polar(cx, cy, 105, 52, 10)}
    ${polar(cx, cy, 200, 54, 11)}
    ${polar(cx, cy, 302, 50, 10)}
    ${polar(cx, cy, 175, 24, 6)}
    <path d="${wedge(ox, oy, R, 0, 60)}" fill="${C.crust}"/>
    <path d="${wedge(ox, oy, r, 0, 60)}" fill="${C.cheese4}"/>
    <path d="${star(...pt(ox, oy, 50, 30), 24)}" fill="url(#gA)"/>
    <path d="${star(230, 30, 11)}" fill="url(#gA)"/>
  </g>`;
  logos.push({
    id: 'A-exploded-slice',
    name: 'A · 爆出切片',
    en: 'Exploded Slice',
    desc: '饼图的一块被"切出来"，正是 AI 剪掉/挑出的那一段；Gemini 星落在被抽出的切片上，表示"AI 精选"。',
    svg: svg('Pie AICut — Exploded Slice', gemGrad('gA'), body),
  });
}

// ============ B. 数据披萨 Chart Pizza ============
{
  const cx = 128, cy = 128, R = 102, r = 88;
  const cuts = [0, 100, 170, 250, 300];
  const shades = [C.cheese1, C.cheese3, C.cheese2, C.cheese4, C.cheese3];
  const seg = cuts.map((a, i) => [a, i + 1 < cuts.length ? cuts[i + 1] : 360]);
  const maskLines = cuts
    .map((a) => {
      const [x, y] = pt(cx, cy, 120, a);
      return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#000" stroke-width="7" stroke-linecap="round"/>`;
    })
    .join('\n      ');
  const defs = `${gemGrad('gB')}
    <mask id="mB" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      ${maskLines}
      <path d="${star(cx, cy, 50, 0.34)}" fill="#000"/>
    </mask>`;
  const body = `
  <g mask="url(#mB)">
    <circle cx="${cx}" cy="${cy}" r="${R}" fill="${C.crust}"/>
    ${seg.map(([a0, a1], i) => `<path d="${wedge(cx, cy, r, a0, a1)}" fill="${shades[i]}"/>`).join('\n    ')}
    ${polar(cx, cy, 50, 60, 10)}
    ${polar(cx, cy, 135, 60, 9)}
    ${polar(cx, cy, 210, 62, 10)}
    ${polar(cx, cy, 275, 60, 8)}
    ${polar(cx, cy, 330, 62, 9)}
    ${polar(cx, cy, 82, 40, 5)}
    ${polar(cx, cy, 228, 40, 5)}
  </g>
  <path d="${star(cx, cy, 38, 0.22)}" fill="url(#gB)"/>`;
  logos.push({
    id: 'B-chart-pizza',
    name: 'B · 数据披萨',
    en: 'Chart Pizza',
    desc: '不等分的饼图切口（时间线上的片段比例）直接就是披萨刀痕；所有刀口交汇于中心的 Gemini 星——AI 是"下刀的那一点"。',
    svg: svg('Pie AICut — Chart Pizza', defs, body),
  });
}

// ============ C. 星火单片 Spark Slice (App Icon) ============
{
  const tx = 128, ty = 214, R = 176, r = 150, a = 24;
  const body = `
  <rect width="256" height="256" rx="58" fill="${C.ink}"/>
  <path d="${wedge(tx, ty, R, -a, a)}" fill="${C.crust}" stroke="${C.crust}" stroke-width="12" stroke-linejoin="round"/>
  <path d="${wedge(tx, ty, r, -a, a)}" fill="${C.cheese2}" stroke="${C.cheese2}" stroke-width="10" stroke-linejoin="round"/>
  <path d="M${pt(tx, ty, r - 2, -a)[0]} ${pt(tx, ty, r - 2, -a)[1]}A${r} ${r} 0 0 1 ${pt(tx, ty, r - 2, a)[0]} ${pt(tx, ty, r - 2, a)[1]}" fill="none" stroke="${C.cheese4}" stroke-width="8" stroke-linecap="round" opacity=".7"/>
  ${dot(103, 88, 9)}
  ${dot(155, 84, 8)}
  ${dot(128, 182, 7)}
  <path d="${star(128, 130, 30)}" fill="url(#gC)"/>
  <path d="${star(198, 186, 16)}" fill="url(#gC)"/>
  <path d="${star(222, 152, 7)}" fill="url(#gC)" opacity=".8"/>`;
  logos.push({
    id: 'C-spark-slice',
    name: 'C · 星火单片',
    en: 'Spark Slice · App Icon',
    desc: '一块扇形 = 饼图的一个扇区 = 一块披萨。Gemini 星代替"主料"压在饼面中央，深色圆角底，适合做桌面/任务栏图标。',
    svg: svg('Pie AICut — Spark Slice', gemGrad('gC'), body),
  });
}

// ============ D. P 字母组合 Monogram ============
{
  const cx = 100, cy = 100, R = 76, r = 62, off = 10;
  const body = `
  <g transform="translate(-6 0)">
    <rect x="58" y="24" width="42" height="200" rx="21" fill="url(#gDs)"/>
    <path d="${wedge(cx, cy, R, 0, 60)}" fill="${C.crust}"/>
    <path d="${wedge(cx, cy, r, 0, 60)}" fill="${C.cheese1}"/>
    <path d="${wedge(cx + off, cy, R, 60, 120)}" fill="${C.crust}"/>
    <path d="${wedge(cx + off, cy, r, 60, 120)}" fill="${C.cheese4}"/>
    <path d="${wedge(cx, cy, R, 120, 180)}" fill="${C.crust}"/>
    <path d="${wedge(cx, cy, r, 120, 180)}" fill="${C.cheese3}"/>
    ${polar(cx, cy, 32, 40, 8)}
    ${polar(cx + off, cy, 90, 40, 8)}
    ${polar(cx, cy, 150, 40, 8)}
    <path d="${star(180, 190, 30)}" fill="url(#gD)"/>
    <path d="${star(214, 150, 9)}" fill="url(#gD)" opacity=".85"/>
  </g>`;
  logos.push({
    id: 'D-p-monogram',
    name: 'D · P 字母',
    en: 'P Monogram',
    desc: '"P"的竖笔用 Gemini 渐变（AI 骨架），碗部是半个三等分饼图/披萨，中间那块微微外推。适合文字标志组合与 favicon。',
    svg: svg('Pie AICut — P Monogram', gemGrad('gD') + gemGrad('gDs', 0, 0, 0, 1), body),
  });
}

// ============ E. 播放切片 Play Slice ============
{
  const cx = 128, cy = 128;
  const segs = [[2, 102], [106, 178], [182, 278], [282, 358]];
  const shades = [C.cheese1, C.cheese3, C.cheese2, C.cheese4];
  const defs = `${gemGrad('gE')}
    <mask id="mE" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <path d="${star(200, 52, 42)}" fill="#000"/>
    </mask>`;
  const body = `
  <g mask="url(#mE)">
    ${segs.map(([a0, a1]) => `<path d="${annulus(cx, cy, 86, 104, a0, a1)}" fill="${C.crust}"/>`).join('\n    ')}
    ${segs.map(([a0, a1], i) => `<path d="${annulus(cx, cy, 66, 90, a0, a1)}" fill="${shades[i]}"/>`).join('\n    ')}
    ${polar(cx, cy, 140, 78, 6)}
    ${polar(cx, cy, 225, 78, 7)}
    ${polar(cx, cy, 320, 78, 6)}
  </g>
  <path d="M104 96L104 160L170 128Z" fill="${C.cheese2}" stroke="${C.cheese2}" stroke-width="10" stroke-linejoin="round"/>
  <line x1="98" y1="92" x2="98" y2="164" stroke="${C.crust}" stroke-width="14" stroke-linecap="round"/>
  ${dot(122, 114, 6)}
  ${dot(124, 143, 5)}
  ${dot(146, 128, 4)}
  <path d="${star(200, 52, 32)}" fill="url(#gE)"/>`;
  logos.push({
    id: 'E-play-slice',
    name: 'E · 播放切片',
    en: 'Play Slice',
    desc: '外圈是环形饼图（剪辑时间线的分段），中心一块披萨横放即"▶ 播放键"——直指视频审片；Gemini 星从右上角切开圆环。',
    svg: svg('Pie AICut — Play Slice', defs, body),
  });
}

// ============ F. 星形刀口 Star Cut ============
{
  const cx = 128, cy = 128, R = 104, r = 90;
  const shades = [C.cheese1, C.cheese3, C.cheese4, C.cheese2];
  const defs = `${gemGrad('gF')}
    <mask id="mF" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
      <rect width="256" height="256" fill="#fff"/>
      <path d="${star(cx, cy, 132, 0.12)}" fill="#000"/>
    </mask>`;
  const body = `
  <g mask="url(#mF)">
    <circle cx="${cx}" cy="${cy}" r="${R}" fill="${C.crust}"/>
    ${[0, 90, 180, 270].map((a, i) => `<path d="${wedge(cx, cy, r, a, a + 90)}" fill="${shades[i]}"/>`).join('\n    ')}
    ${[45, 135, 225, 315].map((a) => polar(cx, cy, a, 60, 10)).join('\n    ')}
    ${[20, 110, 200, 290].map((a) => polar(cx, cy, a, 78, 5)).join('\n    ')}
  </g>
  <path d="${star(cx, cy, 52, 0.13)}" fill="url(#gF)"/>`;
  logos.push({
    id: 'F-star-cut',
    name: 'F · 星形刀口',
    en: 'Star Cut',
    desc: '用一颗 Gemini 星当刀把圆饼切成四块：刀口本身就是星形负空间，中心再点一颗实心渐变星。最"一眼 AI"、最图形化的一版。',
    svg: svg('Pie AICut — Star Cut', defs, body),
  });
}

// ---------- write files ----------
for (const l of logos) writeFileSync(join(OUT, `${l.id}.svg`), l.svg);

const card = (l, bg) => `<figure class="${bg}"><img src="${l.id}.svg" alt="${l.name}"/></figure>`;
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><title>Pie AICut · Logo Concepts</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;font:14px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#f4f2ee;color:#1b1530;padding:40px}
  h1{margin:0 0 4px;font-size:26px}
  .sub{color:#6b6480;margin:0 0 32px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}
  .item{background:#fff;border-radius:20px;padding:20px;box-shadow:0 1px 3px #0001}
  .row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  figure{margin:0;border-radius:14px;aspect-ratio:1;display:grid;place-items:center}
  figure img{width:78%}
  .light{background:#faf8f4}
  .dark{background:#151124}
  .sizes{display:flex;align-items:end;gap:14px;margin-top:12px;padding:10px 12px;background:#faf8f4;border-radius:12px}
  .sizes img:nth-child(1){width:64px}.sizes img:nth-child(2){width:32px}.sizes img:nth-child(3){width:16px}
  h2{font-size:17px;margin:14px 0 2px}
  h2 small{font-weight:400;color:#8a83a0;margin-left:6px}
  p{margin:4px 0 0;color:#4a4360}
</style></head><body>
<h1>Pie AICut · Logo 方案</h1>
<p class="sub">几何切分饼（底座）→ 披萨（最终意象）+ Gemini 四角星（点缀）</p>
<div class="grid">
${logos
  .map(
    (l) => `<div class="item">
  <div class="row">${card(l, 'light')}${card(l, 'dark')}</div>
  <div class="sizes"><img src="${l.id}.svg"/><img src="${l.id}.svg"/><img src="${l.id}.svg"/></div>
  <h2>${l.name}<small>${l.en}</small></h2>
  <p>${l.desc}</p>
</div>`
  )
  .join('\n')}
</div>
</body></html>
`;
writeFileSync(join(OUT, 'preview.html'), html);
console.log(`wrote ${logos.length} logos + preview.html to ${OUT}`);
