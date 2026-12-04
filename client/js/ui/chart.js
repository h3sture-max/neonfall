// Minimal single-series line chart on canvas: thin 2px line, recessive grid,
// crosshair + tooltip on hover, and a table view for accessibility.
// One measure per chart (never dual axes); the title names the series.
import { h } from './dom.js';

// Validated (dark surface #141926) series colors: APM, PPS, rating
export const CHART_COLORS = { cyan: '#1aa3b8', gold: '#b8860f', violet: '#8a6bff' };

export function lineChart({ title, points, color, format = (v) => v.toFixed(1), xLabel = (p) => p.label }) {
  const canvas = h('canvas', { role: 'img', 'aria-label': `${title} 차트` });
  const tip = h('div.chart-tip.hidden');
  const table = h('table.table.hidden', h('tr', h('th', '경기'), h('th.num', title)), points.map((p) => h('tr', h('td', xLabel(p)), h('td.num', format(p.value)))));
  const toggle = h('button.btn.btn-small', { onclick: () => { const t = table.classList.toggle('hidden'); wrap.classList.toggle('table-mode', !t); toggle.textContent = t ? '표로 보기' : '차트로 보기'; } }, '표로 보기');
  const wrap = h('div.card.chart-card', h('div.row.between', h('h2', title), points.length ? toggle : null), h('div.chart-area', canvas, tip), table);
  if (!points.length) {
    wrap.querySelector('.chart-area').replaceChildren(h('div.empty', '데이터가 없습니다.'));
    return wrap;
  }
  let hover = -1;
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth || 400, H = canvas.clientHeight || 220;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const pad = { l: 44, r: 12, t: 10, b: 22 };
    const vals = points.map((p) => p.value);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const nonNeg = lo >= 0;
    if (lo === hi) { lo -= 1; hi += 1; }
    const span = hi - lo;
    lo -= span * 0.1; hi += span * 0.1;
    if (nonNeg && lo < 0) lo = 0;
    const x = (i) => pad.l + (points.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (points.length - 1)) * (W - pad.l - pad.r));
    const y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    // recessive grid + y labels
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#8c94ad';
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let k = 0; k <= 3; k++) {
      const v = lo + ((hi - lo) * k) / 3;
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(W - pad.r, yy); ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText(format(v), pad.l - 6, yy + 4);
    }
    ctx.textAlign = 'left';
    ctx.fillText('과거', pad.l, H - 6);
    ctx.textAlign = 'right';
    ctx.fillText('최근', W - pad.r, H - 6);
    // line
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p.value)) : ctx.moveTo(x(i), y(p.value))));
    ctx.stroke();
    // last point marker + direct label of the latest value
    const li = points.length - 1;
    marker(ctx, x(li), y(points[li].value), color);
    if (hover >= 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.beginPath(); ctx.moveTo(Math.round(x(hover)) + 0.5, pad.t); ctx.lineTo(Math.round(x(hover)) + 0.5, H - pad.b); ctx.stroke();
      marker(ctx, x(hover), y(points[hover].value), color);
      tip.classList.remove('hidden');
      tip.textContent = '';
      tip.append(h('b', format(points[hover].value)), h('span', ` · ${xLabel(points[hover])}`));
      const tx = Math.min(W - 150, Math.max(0, x(hover) + 10));
      tip.style.transform = `translate(${tx}px, ${Math.max(0, y(points[hover].value) - 36)}px)`;
    } else tip.classList.add('hidden');
    draw.x = x;
  };
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    let best = 0, bd = Infinity;
    points.forEach((_, i) => { const d = Math.abs(draw.x(i) - mx); if (d < bd) { bd = d; best = i; } });
    if (best !== hover) { hover = best; draw(); }
  });
  canvas.addEventListener('pointerleave', () => { hover = -1; draw(); });
  new ResizeObserver(() => draw()).observe(canvas);
  return wrap;
}

function marker(ctx, x, y, color) {
  ctx.fillStyle = '#141926';
  ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill();
}
