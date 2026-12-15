/* Shared helpers: DOM, toasts, socket calls, SVG charts. No external dependencies. */
(function () {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }));
  const money = (n) => (n == null ? '–' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 }));
  const COLORS = ['#1d9bf0', '#22a55a', '#f59e0b', '#e11d48', '#a855f7', '#14b8a6', '#ec4899', '#64748b'];

  function toast(msg, err = false) {
    let w = $('.toast-wrap');
    if (!w) { w = document.createElement('div'); w.className = 'toast-wrap'; document.body.appendChild(w); }
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    w.appendChild(t);
    setTimeout(() => t.remove(), err ? 4200 : 2600);
  }

  function call(socket, ev, payload) {
    return new Promise((resolve, reject) => {
      socket.timeout(8000).emit(ev, payload, (err, res) => {
        if (err) return reject(new Error('Server did not respond. Check your connection.'));
        if (!res || !res.ok) return reject(new Error((res && res.error) || 'Something went wrong.'));
        resolve(res);
      });
    });
  }

  // ---------- Line chart ----------
  // opts: { series: [{name, color, values, dashed, width, area}], height, x0, yLabel, markers: [{x, label}], yZero }
  function lineChart(el, opts) {
    // opts.scale > 1 draws a smaller canvas that the SVG then scales up: bigger text for projectors.
    const sc = opts.scale || 1;
    const W = Math.max(280, Math.round((el.clientWidth || 640) / sc)), H = Math.round((opts.height || 240) / sc), P = { l: 40, r: 12, t: 12, b: 26 };
    const series = (opts.series || []).filter((s) => s.values && s.values.length);
    el.classList.add('chart');
    if (!series.length) { el.innerHTML = `<div class="muted small center" style="padding:2rem 0">${esc(opts.empty || 'No data yet')}</div>`; return; }
    const n = Math.max(...series.map((s) => s.values.length));
    const x0 = opts.x0 ?? 1;
    const all = series.flatMap((s) => s.values.filter((v) => v != null));
    let lo = Math.min(0, ...all), hi = Math.max(1, ...all);
    if (hi === lo) hi = lo + 1;
    const span = hi - lo; hi += span * 0.06; if (lo < 0) lo -= span * 0.06;
    const step = niceStep((hi - lo) / 5);
    const yTicks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) yTicks.push(+v.toFixed(6));
    const X = (i) => P.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - P.l - P.r));
    const Y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
    const xEvery = Math.max(1, Math.ceil(n / 12));
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
    for (const v of yTicks) svg += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? '#bccad5' : '#e6ecf0'}" stroke-width="1"/><text x="${P.l - 6}" y="${Y(v) + 4}" fill="#8899a6" font-size="10" text-anchor="end">${fmt(v, step < 1 ? 1 : 0)}</text>`;
    for (let i = 0; i < n; i += xEvery) svg += `<text x="${X(i)}" y="${H - 8}" fill="#8899a6" font-size="10" text-anchor="middle">${i + x0}</text>`;
    for (const m of opts.markers || []) {
      const i = m.x - x0; if (i < 0 || i >= n) continue;
      svg += `<line x1="${X(i)}" x2="${X(i)}" y1="${P.t}" y2="${H - P.b}" stroke="#d97706" stroke-dasharray="3 4" opacity=".6"/><text x="${X(i) + 4}" y="${P.t + 10}" fill="#d97706" font-size="10">${esc(m.label)}</text>`;
    }
    series.forEach((s, si) => {
      const color = s.color || COLORS[si % COLORS.length];
      const pts = s.values.map((v, i) => (v == null ? null : [X(i), Y(v)]));
      const d = pts.reduce((acc, p, i) => (p ? acc + (acc && pts[i - 1] ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1) : acc), '');
      if (s.area) {
        const first = pts.find(Boolean), lastIdx = pts.length - 1 - [...pts].reverse().findIndex(Boolean);
        if (first) svg += `<path d="${d}L${pts[lastIdx][0]},${Y(Math.max(lo, 0))}L${first[0]},${Y(Math.max(lo, 0))}Z" fill="${color}" opacity=".12"/>`;
      }
      svg += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${s.width || 2.2}" stroke-linejoin="round" stroke-linecap="round" ${s.dashed ? 'stroke-dasharray="6 5"' : ''} vector-effect="non-scaling-stroke"/>`;
    });
    svg += `<line class="hair" x1="0" x2="0" y1="${P.t}" y2="${H - P.b}" stroke="#8899a6" opacity="0" stroke-dasharray="2 3"/>`;
    svg += `<rect class="hit" x="${P.l}" y="${P.t}" width="${W - P.l - P.r}" height="${H - P.t - P.b}" fill="transparent"/></svg>`;
    const legend = series.map((s, si) => `<span><i style="background:${s.color || COLORS[si % COLORS.length]}"></i>${esc(s.name)}</span>`).join('');
    el.innerHTML = svg + `<div class="legend">${legend}</div><div class="tip hidden"></div>`;
    const svgEl = el.querySelector('svg'), tip = el.querySelector('.tip'), hair = el.querySelector('.hair');
    const move = (ev) => {
      const r = svgEl.getBoundingClientRect();
      const cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left) * (W / r.width);
      const i = Math.max(0, Math.min(n - 1, Math.round(((cx - P.l) / (W - P.l - P.r)) * (n - 1))));
      hair.setAttribute('x1', X(i)); hair.setAttribute('x2', X(i)); hair.setAttribute('opacity', '.7');
      tip.innerHTML = `<b>${esc(opts.xLabel || 'Week')} ${i + x0}</b>` + series.map((s, si) => `<div><span style="color:${s.color || COLORS[si % COLORS.length]}">●</span> ${esc(s.name)}: <b style="display:inline">${fmt(s.values[i], 1)}</b></div>`).join('');
      tip.classList.remove('hidden');
      const px = (X(i) / W) * r.width;
      tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(0, px + 12)) + 'px';
      tip.style.top = '6px';
    };
    const leave = () => { tip.classList.add('hidden'); hair.setAttribute('opacity', '0'); };
    svgEl.addEventListener('mousemove', move); svgEl.addEventListener('touchmove', move, { passive: true });
    svgEl.addEventListener('mouseleave', leave);
  }

  function niceStep(raw) {
    if (raw <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  function bars(el, items, { format = money } = {}) {
    const max = Math.max(1, ...items.map((i) => i.value));
    el.classList.add('bars');
    el.innerHTML = items.map((i, k) => `<div class="bar"><div title="${esc(i.label)}" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(i.label)}</div><div class="track"><div class="fill" style="width:${(i.value / max) * 100}%;${i.color ? `background:${i.color}` : ''}"></div></div><div class="val">${format(i.value)}</div></div>`).join('') || '<div class="muted small">No data yet</div>';
  }

  function confetti() {
    const c = document.createElement('canvas'); c.className = 'confetti'; document.body.appendChild(c);
    const ctx = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
    const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * 0.5, vx: (Math.random() - 0.5) * 3, vy: 2 + Math.random() * 3, s: 4 + Math.random() * 6, c: COLORS[Math.floor(Math.random() * COLORS.length)], r: Math.random() * 6 }));
    let f = 0;
    (function loop() {
      ctx.clearRect(0, 0, c.width, c.height);
      ps.forEach((p) => { p.x += p.vx; p.y += p.vy; p.r += 0.1; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore(); });
      if (++f < 220) requestAnimationFrame(loop); else c.remove();
    })();
  }

  function stdev(a) {
    if (a.length < 2) return 0;
    const m = a.reduce((s, x) => s + x, 0) / a.length;
    return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
  }

  window.BW = { $, $$, esc, fmt, money, toast, call, lineChart, bars, confetti, stdev, COLORS };
})();
