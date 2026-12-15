/* Facilitator console */
(function () {
  const { $, $$, esc, fmt, money, toast, call, lineChart, bars, COLORS } = window.BW;
  const socket = io({ transports: ['websocket', 'polling'] });
  let token = localStorage.getItem('bw:admin') || '';
  let authed = false;
  let themes = [];
  let list = [];
  let code = localStorage.getItem('bw:admin:code') || '';
  let game = null;
  let tab = 'setup';
  let share = null;
  let simCache = null;
  let clockOffset = 0;
  let deckCache = null; // { key, deck }

  const show = (name) => ['login', 'console'].forEach((s) => $('#screen-' + s).classList.toggle('hidden', s !== name));

  // ---------- Auth ----------
  async function auth(payload) {
    const r = await call(socket, 'admin:auth', payload);
    authed = true;
    if (r.token) { token = r.token; localStorage.setItem('bw:admin', token); }
    themes = r.themes;
    $('[name=themeId]').innerHTML = themes.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('') + '<option value="custom">✏️ Custom chain…</option>';
    show('console');
    if (code) watch(code);
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await auth({ password: $('#login-pass').value }); } catch (err) { toast(err.message, true); }
  });
  $('#logout').onclick = () => { localStorage.removeItem('bw:admin'); token = ''; location.reload(); };

  socket.on('connect', async () => {
    $('#conn-dot').className = 'dot on';
    if (token) { try { await auth({ token }); return; } catch { localStorage.removeItem('bw:admin'); token = ''; } }
    show('login');
  });
  socket.on('disconnect', () => { $('#conn-dot').className = 'dot off'; });

  // ---------- Sessions ----------
  socket.on('admin:list', (l) => {
    list = l;
    $('#session-list').innerHTML = l.map((g) => `
      <button class="item ${g.code === code ? 'active' : ''}" data-code="${g.code}">
        <div class="row between"><span class="t">${esc(g.title)}</span><span class="badge ${g.status}">${g.status}</span></div>
        <div class="s mono">${g.code} · ${esc(g.theme)} · ${g.players} player${g.players === 1 ? '' : 's'}</div>
      </button>`).join('') || '<div class="small muted">No sessions yet.</div>';
    $$('#session-list .item').forEach((b) => (b.onclick = () => watch(b.dataset.code)));
    if (!l.length) { $('#empty').classList.remove('hidden'); $('#game').classList.add('hidden'); }
    else if (!code || !l.find((g) => g.code === code)) watch(l[0].code);
  });

  async function newSession() {
    try {
      const r = await call(socket, 'admin:create', { config: { title: `Juice Simulation ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} #${list.length + 1}` } });
      await watch(r.code);
      setTab('setup');
      toast('Session created. Share the code!');
    } catch (e) { toast(e.message, true); }
  }
  $('#new-session').onclick = newSession;
  $('#new-session-2').onclick = newSession;

  async function watch(c) {
    try {
      const r = await call(socket, 'admin:watch', { code: c });
      if (code !== c) { share = null; simCache = null; formFilledFor = null; }
      code = c; localStorage.setItem('bw:admin:code', c);
      $$('#session-list .item').forEach((b) => b.classList.toggle('active', b.dataset.code === c));
      setGame(r.game);
      loadShare();
    } catch (e) {
      if (/No game/.test(e.message)) { code = ''; localStorage.removeItem('bw:admin:code'); } else toast(e.message, true);
    }
  }
  socket.on('admin:game', (g) => { if (g.code === code) setGame(g); });
  socket.on('admin:deleted', ({ code: c }) => { if (c === code) { code = ''; game = null; $('#game').classList.add('hidden'); } });

  // ---------- Tabs ----------
  function setTab(t) {
    tab = t;
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    ['setup', 'live', 'analytics', 'debrief'].forEach((x) => $('#tab-' + x).classList.toggle('hidden', x !== t));
    renderTab();
  }
  $$('.tab').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));

  // ---------- Controls ----------
  $$('#controls [data-act]').forEach((b) => (b.onclick = () => act(b.dataset.act)));
  async function act(action, extra = {}) {
    const confirms = {
      end: 'End the simulation now? Players\' phones switch to the debrief and follow your slides. Their personal results stay hidden until you share them.',
      reset: 'Run the simulation again? This run is saved for comparison in Analytics, and everyone keeps their seat.',
      delete: 'Delete this session permanently? This cannot be undone.',
      start: game && game.teams.some((t) => t.roles.some((r) => !r.playerId && !r.bot)) ? 'Some seats are empty and have no bot. The simulation will wait for them until the timer runs out or you advance the week. Start anyway?' : null,
    };
    if (confirms[action] && !confirm(confirms[action])) return;
    try {
      await call(socket, 'admin:action', { code, action, ...extra });
      if (action === 'start') { toast('Simulation started!'); setTab('live'); }
      if (action === 'end') { toast('Simulation ended. Time for the debrief.'); setTab('debrief'); }
      if (action === 'reset') { simCache = null; deckCache = null; toast('Ready to run again. Adjust settings and start.'); setTab('setup'); }
    } catch (e) { toast(e.message, true); }
  }

  // ---------- Render ----------
  function setGame(g) {
    game = g;
    clockOffset = g.serverTime - Date.now();
    $('#empty').classList.add('hidden');
    $('#game').classList.remove('hidden');
    $('#g-title').textContent = g.config.title;
    $('#g-code').textContent = g.code;
    const st = $('#g-status'); st.className = 'badge ' + g.status; st.textContent = g.status;
    $('#g-round').textContent = 'Round ' + ((g.rounds || []).length + 1);
    const online = g.players.filter((p) => p.online).length;
    $('#g-sub').textContent = `${g.theme.name} · ${g.theme.roles.map((r) => r.icon + ' ' + r.name).join(' ← ')} · ${g.config.weeks} weeks · ${online}/${g.players.length} people online`;
    const vis = { start: g.status === 'lobby', pause: g.status === 'running', resume: g.status === 'paused', forceAll: g.status === 'running' || g.status === 'paused', end: g.status === 'running' || g.status === 'paused', reset: g.status !== 'lobby', delete: true };
    $$('#controls [data-act]').forEach((b) => b.classList.toggle('hidden', !vis[b.dataset.act]));
    $('#ctl-deck').classList.toggle('hidden', g.status !== 'finished');
    $('#ctl-intro').classList.toggle('hidden', g.status !== 'lobby');
    $('#export').href = `/api/games/${g.code}/export.csv?token=${encodeURIComponent(token)}`;
    $('#db-demand').textContent = summarizeDemand(g.demand);
    renderTab();
    renderPresentCount();
    if (deckOpen()) renderDeckChrome();
  }

  function renderTab() {
    if (!game) return;
    if (tab === 'setup') renderSetup();
    if (tab === 'live') renderLive();
    if (tab === 'analytics') renderAnalytics();
    if (tab === 'debrief') renderDebrief();
  }

  function summarizeDemand(d) {
    const parts = []; let start = 0;
    for (let i = 1; i <= d.length; i++) {
      if (i === d.length || d[i] !== d[start]) { parts.push(i - start > 1 ? `${d[start]} (wk ${start + 1}–${i})` : `${d[start]} (wk ${i})`); start = i; }
    }
    return parts.length > 8 ? parts.slice(0, 8).join(', ') + ', …' : parts.join(', ');
  }

  // ----- Setup -----
  let formFilledFor = null;
  const form = $('#cfg');
  function getPath(cfg, name) {
    if (name.startsWith('d.')) return cfg.demand[name.slice(2)];
    if (name.startsWith('ct.')) { const v = (cfg.customTheme || {})[name.slice(3)]; return Array.isArray(v) ? v.join(', ') : v; }
    return cfg[name];
  }
  function fillForm(cfg) {
    $$('input, select', form).forEach((el) => {
      const v = getPath(cfg, el.name);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
    });
    syncFormVisibility();
  }
  function readForm() {
    const cfg = { demand: {}, customTheme: {} };
    $$('input, select', form).forEach((el) => {
      const v = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? undefined : Number(el.value)) : el.value;
      if (el.name.startsWith('d.')) cfg.demand[el.name.slice(2)] = v;
      else if (el.name.startsWith('ct.')) cfg.customTheme[el.name.slice(3)] = v;
      else cfg[el.name] = v;
    });
    if (cfg.themeId !== 'custom') cfg.customTheme = null;
    else cfg.customTheme.roles = String(cfg.customTheme.roles || '').split(',').map((s) => s.trim()).filter(Boolean);
    return cfg;
  }
  function syncFormVisibility() {
    const theme = $('[name=themeId]').value;
    $('#custom-wrap').classList.toggle('hidden', theme !== 'custom');
    $('#rc-wrap').classList.toggle('hidden', theme === 'custom');
    const p = $('[name="d.pattern"]').value;
    $$('[data-p]', form).forEach((el) => el.classList.toggle('hidden', !el.dataset.p.split(' ').includes(p)));
  }
  let saveT = null;
  form.addEventListener('input', () => {
    syncFormVisibility();
    clearTimeout(saveT);
    saveT = setTimeout(saveConfig, 450);
  });
  async function saveConfig() {
    if (!game || game.status !== 'lobby') return;
    try { await call(socket, 'admin:config', { code, config: readForm() }); simCache = null; }
    catch (e) { toast(e.message, true); }
  }

  const PRESETS = {
    book: { themeId: 'juice', roleCount: 3, weeks: 36, orderDelay: 2, shippingDelay: 2, productionDelay: 2, productionRequestDelay: 0, initialInventory: 12, initialFlow: 4, holdingCost: 0.5, backlogCost: 1, roundSeconds: 0, showSupplyLine: false, shareDemand: false, showWeekCount: false, demand: { pattern: 'step', base: 4, stepTo: 8, stepWeek: 2 } },
    mit: { themeId: 'juice', roleCount: 4, weeks: 36, orderDelay: 2, shippingDelay: 2, productionDelay: 2, productionRequestDelay: 1, initialInventory: 12, initialFlow: 4, holdingCost: 0.5, backlogCost: 1, roundSeconds: 0, showSupplyLine: false, shareDemand: false, showWeekCount: false, demand: { pattern: 'step', base: 4, stepTo: 8, stepWeek: 5 } },
    quick: { weeks: 20, roundSeconds: 45, orderDelay: 1, shippingDelay: 2, productionDelay: 2 },
    transparent: { showSupplyLine: true, shareDemand: true },
  };
  $$('[data-preset]').forEach((b) => (b.onclick = async () => {
    const p = PRESETS[b.dataset.preset];
    const merged = { ...readForm(), ...p, demand: { ...readForm().demand, ...(p.demand || {}) } };
    if (game.status === 'lobby') {
      try { await call(socket, 'admin:config', { code, config: merged }); formFilledFor = null; toast('Preset applied'); } catch (e) { toast(e.message, true); }
    } else if (confirm('A round is in progress or finished. Start a NEW round with this preset? (Results so far are kept in the round history.)')) {
      try { await call(socket, 'admin:action', { code, action: 'reset', config: merged }); formFilledFor = null; toast('New round ready with preset'); } catch (e) { toast(e.message, true); }
    }
  }));

  function renderSetup() {
    const g = game;
    const locked = g.status !== 'lobby';
    const editing = form.contains(document.activeElement);
    const key = g.code + ':' + JSON.stringify(g.config);
    if (!editing && formFilledFor !== key) { fillForm(g.config); formFilledFor = key; }
    $$('input, select', form).forEach((el) => { el.disabled = locked; });
    $('#settings-lock').textContent = locked ? '🔒 Locked during a round. Use 🔁 New round (or a preset) to change settings.' : 'Changes save automatically';
    lineChart($('#demand-preview'), { height: 150, series: [{ name: 'Shopper demand per week (players never see this unless shared)', values: g.demand, color: '#1d9bf0', area: true }] });

    // Seats
    const total = g.teams.reduce((s, t) => s + t.roles.length, 0);
    const humans = g.teams.reduce((s, t) => s + t.roles.filter((r) => r.playerId).length, 0);
    const botsN = g.teams.reduce((s, t) => s + t.roles.filter((r) => !r.playerId && r.bot).length, 0);
    $('#seat-count').textContent = `${humans} humans · ${botsN} bots · ${total - humans - botsN} empty`;
    $('#seat-overview').innerHTML = g.teams.map((t) => `<div style="margin-bottom:.5rem"><b>${esc(t.name)}</b><div class="row" style="gap:.35rem;margin-top:.25rem">${t.roles.map((r) => `<span class="badge" title="${esc(r.name)}">${r.icon} ${r.playerName ? esc(r.playerName) : r.bot ? '🤖 ' + esc(r.bot) : '<span style="opacity:.6">open</span>'}</span>`).join('')}</div></div>`).join('');
    const unseated = g.players.filter((p) => !p.teamId);
    if (unseated.length) $('#seat-overview').innerHTML += `<div class="callout warn small">Joined but not seated: ${unseated.map((p) => esc(p.name)).join(', ')}</div>`;
    renderShare();
  }

  $('#fill-bots').onclick = () => act('fillBots', { strategy: $('#fill-strategy').value });
  $('#clear-bots').onclick = () => act('fillBots', { strategy: null });

  async function loadShare() {
    if (!code) return;
    try {
      const r = await fetch('/api/share?code=' + code).then((x) => x.json());
      share = r; renderShare();
    } catch { /* ignore */ }
  }
  setInterval(() => { if (share && !share.ngrokUrl && share.ngrokConfigured) loadShare(); }, 8000);
  function renderShare() {
    if (!share) return;
    $('#qr').innerHTML = share.qr;
    $('#join-url').value = share.joinUrl;
    const lines = [];
    if (share.ngrokUrl) lines.push(`🌍 <b>Public (ngrok):</b> <a href="${esc(share.ngrokUrl)}" target="_blank">${esc(share.ngrokUrl)}</a>`);
    else if (share.ngrokConfigured) lines.push('🌍 ngrok is starting… the public link appears here.');
    lines.push(`🏠 <b>Same network:</b> ${share.lanUrls.map((u) => `<a href="${esc(u)}/?code=${code}" target="_blank">${esc(u)}</a>`).join(', ')}`);
    if (!share.ngrokConfigured) lines.push('<span class="muted">Want a public link? Restart with <span class="mono">NGROK_AUTHTOKEN</span> set (see README).</span>');
    $('#share-info').innerHTML = lines.map((l) => `<div style="margin-bottom:.25rem">${l}</div>`).join('');
  }
  $('#copy-url').onclick = async () => { try { await navigator.clipboard.writeText($('#join-url').value); toast('Link copied'); } catch { $('#join-url').select(); } };

  // Present mode
  $('#present').onclick = () => {
    if (!share) return;
    $('#present-qr').innerHTML = share.qr;
    $('#present-url').textContent = share.joinUrl;
    $('#present-code').textContent = code;
    $('#present-overlay').classList.remove('hidden');
    renderPresentCount();
  };
  const closePresent = () => $('#present-overlay').classList.add('hidden');
  $('#present-close').onclick = closePresent;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePresent(); });
  function renderPresentCount() {
    if (!game) return;
    const seated = game.players.filter((p) => p.teamId).length;
    $('#present-count').textContent = `${game.players.length} joined · ${seated} seated`;
  }

  // ----- Live -----
  function renderLive() {
    const g = game;
    const playing = g.teams.filter((t) => t.status === 'playing');
    const finished = g.teams.filter((t) => t.status === 'finished').length;
    const avgWeek = g.teams.length ? g.teams.reduce((s, t) => s + t.week, 0) / g.teams.length : 0;
    const waitingOn = playing.reduce((s, t) => s + t.roles.filter((r) => !r.ready).length, 0);
    $('#live-stats').innerHTML = `
      <div class="stat"><div class="k">Status</div><div class="v" style="font-size:1.2rem;text-transform:capitalize">${esc(g.status)}</div></div>
      <div class="stat"><div class="k">Avg week</div><div class="v">${fmt(avgWeek, 1)}<span class="small muted"> / ${g.config.weeks}</span></div></div>
      <div class="stat ${waitingOn ? 'warn' : ''}"><div class="k">Decisions pending</div><div class="v">${waitingOn}</div></div>
      <div class="stat"><div class="k">Teams finished</div><div class="v">${finished}<span class="small muted"> / ${g.teams.length}</span></div></div>`;
    const now = Date.now() + clockOffset;
    $('#team-cards').innerHTML = g.teams.map((t) => {
      const m = t.metrics;
      const pct = (t.status === 'finished' ? g.config.weeks : Math.max(0, t.week - 1)) / g.config.weeks * 100;
      const secs = t.deadline ? Math.max(0, Math.ceil((t.deadline - now) / 1000)) : null;
      return `<div class="card team-card">
        <div class="row between"><div class="row" style="gap:.4rem"><b class="tname" data-team="${t.id}" title="Click to rename" style="cursor:text">${esc(t.name)}</b><span class="badge ${t.status}">${t.status === 'waiting' ? 'ready' : t.status}</span></div>
          <div class="small muted">Week <b style="color:var(--text)">${t.week || '–'}</b>/${g.config.weeks}${secs != null ? ` · ⏱ <span data-deadline="${t.deadline}">${secs}s</span>` : ''} · 💸 <b style="color:var(--text)">${money(m.totalCost)}</b></div></div>
        <div class="progress" style="margin:.5rem 0"><div style="width:${pct}%"></div></div>
        <div class="roles">
          <div class="r head"><span></span><span>Seat</span><span class="num">Inv</span><span class="num">Owed</span><span class="num">Cost</span><span></span></div>
          ${t.roles.map((r) => `<div class="r">
            <span title="${esc(r.name)}">${r.icon}</span>
            <span style="min-width:0">${r.playerId
              ? `<span class="dot ${r.online ? 'on' : 'off'}"></span> <b>${esc(r.playerName)}</b> <span class="tiny muted">${esc(r.name)}</span> <button class="sm ghost" style="padding:.05rem .35rem" data-unseat="${r.playerId}" title="Unseat">✕</button>`
              : `<select data-bot data-team="${t.id}" data-role="${r.idx}" title="${esc(r.name)}" style="width:auto;max-width:100%"><option value="" ${!r.bot ? 'selected' : ''}>— ${esc(r.name)} (open) —</option><option value="systems" ${r.bot === 'systems' ? 'selected' : ''}>🤖 systems bot</option><option value="panic" ${r.bot === 'panic' ? 'selected' : ''}>😱 panic bot</option><option value="passthrough" ${r.bot === 'passthrough' ? 'selected' : ''}>➡️ pass-through</option></select>`}</span>
            <span class="num">${t.status === 'waiting' ? '–' : r.inventory}</span>
            <span class="num" style="${r.backlog ? 'color:var(--bad)' : ''}">${t.status === 'waiting' ? '–' : r.backlog}</span>
            <span class="num">${money(r.totalCost)}</span>
            <span title="${r.ready ? 'Order locked: ' + r.pendingOrder : 'Deciding…'}">${t.status === 'playing' ? (r.ready ? '<span class="ok">✓</span>' : '<span class="wait pulse">…</span>') : ''}</span>
          </div>`).join('')}
        </div>
        ${t.status === 'playing' ? `<div class="row" style="margin-top:.6rem;justify-content:flex-end"><button class="sm" data-force="${t.id}" title="Missing seats pass through their incoming orders">⏭ Advance this team</button></div>` : ''}
      </div>`;
    }).join('');
    $$('#team-cards [data-force]').forEach((b) => (b.onclick = () => act('force', { teamId: b.dataset.force })));
    $$('#team-cards [data-unseat]').forEach((b) => (b.onclick = () => act('unseat', { playerId: b.dataset.unseat })));
    $$('#team-cards select[data-bot]').forEach((s) => (s.onchange = () => act('bot', { teamId: s.dataset.team, roleIdx: Number(s.dataset.role), strategy: s.value || null })));
    $$('#team-cards .tname').forEach((el) => (el.onclick = () => {
      const name = prompt('Rename team', el.textContent);
      if (name && name.trim()) act('renameTeam', { teamId: el.dataset.team, name: name.trim() });
    }));

    $('#player-list').innerHTML = g.players.length ? `<table><thead><tr><th>Player</th><th style="text-align:left">Seat</th><th></th></tr></thead><tbody>${g.players.map((p) => {
      const t = g.teams.find((x) => x.id === p.teamId);
      const seat = t ? `${g.theme.roles[p.roleIdx].icon} ${esc(g.theme.roles[p.roleIdx].name)} · ${esc(t.name)}` : '<span class="muted">not seated</span>';
      return `<tr><td><span class="dot ${p.online ? 'on' : 'off'}"></span> ${esc(p.name)}</td><td style="text-align:left">${seat}</td><td><button class="sm danger" data-kick="${p.id}">Remove</button></td></tr>`;
    }).join('')}</tbody></table>` : '<div class="muted">Nobody has joined yet. Share the code or QR from the Setup tab.</div>';
    $$('#player-list [data-kick]').forEach((b) => (b.onclick = () => { if (confirm('Remove this player from the session?')) act('kick', { playerId: b.dataset.kick }); }));
    $('#events').innerHTML = [...g.events].reverse().map((e) => `<div style="padding:.2rem 0;border-bottom:1px solid rgba(42,55,104,.5)"><span class="muted mono tiny">${new Date(e.t).toLocaleTimeString()}</span> ${esc(e.msg)}</div>`).join('');
  }
  setInterval(() => {
    $$('[data-deadline]').forEach((el) => {
      const s = Math.max(0, Math.ceil((Number(el.dataset.deadline) - (Date.now() + clockOffset)) / 1000));
      el.textContent = s + 's';
    });
  }, 500);

  // ----- Analytics -----
  $('#an-team').onchange = () => renderAnalytics();
  function renderAnalytics() {
    const g = game;
    const sel = $('#an-team');
    const prev = sel.value;
    sel.innerHTML = g.teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    sel.value = g.teams.find((t) => t.id === prev) ? prev : (g.teams[0] || {}).id;
    const t = g.teams.find((x) => x.id === sel.value);
    if (t) {
      const weeks = t.roles[0].history.length;
      lineChart($('#an-orders'), {
        height: 300, empty: 'Charts fill in as weeks are played.',
        series: weeks ? [
          { name: `${g.theme.customer} (real demand)`, values: g.demand.slice(0, weeks), color: '#14171a', dashed: true, width: 3 },
          ...t.roles.map((r, i) => ({ name: `${r.icon} ${r.name}${r.playerName ? ' (' + r.playerName + ')' : r.bot ? ' (🤖)' : ''}`, values: r.history.map((h) => h.order), color: COLORS[i] })),
        ] : [],
      });
      lineChart($('#an-net'), { height: 240, empty: 'No data yet', series: weeks ? t.roles.map((r, i) => ({ name: r.name, values: r.history.map((h) => h.inventory - h.backlog), color: COLORS[i] })) : [] });
    }
    if (t) bars($('#an-board'), t.roles.map((r, i) => ({ label: `${r.icon} ${r.name}`, value: r.totalCost, color: COLORS[i] })));
    // Amplification matrix
    const heat = (v) => {
      if (v == null) return '';
      const k = Math.min(1, Math.max(0, (v - 1) / 6));
      return `background:rgba(249,115,22,${0.06 + k * 0.55})`;
    };
    $('#an-amp').innerHTML = `<table><thead><tr><th>Team</th>${g.theme.roles.map((r) => `<th>${r.icon} ${esc(r.name)}</th>`).join('')}<th>Total cost</th></tr></thead><tbody>${g.teams.map((x) => `<tr><td>${esc(x.name)}</td>${x.metrics.roles.map((r) => `<td style="${heat(r.amplification)}">${r.amplification == null ? '–' : fmt(r.amplification, 1) + '×'}</td>`).join('')}<td>${money(x.metrics.totalCost)}</td></tr>`).join('')}</tbody></table>`;
    renderSim();
    // Rounds
    const rounds = g.rounds || [];
    $('#rounds-card').classList.toggle('hidden', !rounds.length);
    if (rounds.length) {
      const cur = { n: rounds.length + 1, levers: { showSupplyLine: g.config.showSupplyLine, shareDemand: g.config.shareDemand }, teams: g.teams.map((x) => ({ name: x.name, totalCost: x.metrics.totalCost, weeks: x.metrics.weeks, amplification: x.metrics.roles.map((r) => r.amplification) })), current: true };
      const all = [...rounds, cur];
      $('#rounds').innerHTML = `<table><thead><tr><th>Run</th><th style="text-align:left">Levers</th><th>Total cost</th><th>Most upstream amplification</th></tr></thead><tbody>${all.map((r) => {
        const played = r.teams.filter((x) => x.weeks);
        const avg = played.length ? played.reduce((s, x) => s + x.totalCost, 0) / played.length : null;
        const ups = played.map((x) => x.amplification[x.amplification.length - 1]).filter((v) => v != null);
        const lev = [r.levers.showSupplyLine && 'supply line', r.levers.shareDemand && 'shared demand'].filter(Boolean).join(' + ') || 'blind (classic)';
        return `<tr><td>${r.n}${r.current ? ' (current)' : ''}</td><td style="text-align:left">${lev}</td><td>${avg == null ? '–' : money(avg)}</td><td>${ups.length ? fmt(ups.reduce((s, v) => s + v, 0) / ups.length, 1) + '×' : '–'}</td></tr>`;
      }).join('')}</tbody></table>`;
    }
  }


  // ----- Debrief deck -----
  const md = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const deckKey = () => game && `${game.code}:${game.status}:${game.teams[0] ? game.teams[0].metrics.weeks : 0}:${(game.rounds || []).length}`;
  async function loadDeck(force) {
    if (!force && deckCache && deckCache.key === deckKey()) return deckCache.deck;
    const r = await call(socket, 'admin:deckData', { code });
    deckCache = { key: deckKey(), deck: r.deck };
    return r.deck;
  }

  function renderDebrief() {
    const g = game;
    const finished = g.status === 'finished';
    const weeks = g.teams[0] ? g.teams[0].metrics.weeks : 0;
    $('#open-deck').disabled = !weeks;
    $('#deck-note').textContent = !weeks ? 'The deck fills in from your data once some weeks have been played.'
      : finished ? 'Tip: put the deck on the big screen. → reveals the next step, ← goes back, F is full screen.'
      : 'The simulation is still running. You can preview the deck, but players only follow it once the simulation ends.';
    syncReleaseButtons();
    loadDeck().then((d) => {
      const cur = (game.deck || {}).slide || 0;
      $('#deck-outline').innerHTML = d.slides.slice(1).map((sl, i) => `<li class="${finished && cur === i + 1 ? 'now' : ''}"><div><small>${esc(sl.kicker)}</small>${esc(sl.q)}</div></li>`).join('');
    }).catch(() => {});
  }

  function syncReleaseButtons() {
    const rel = !!(game && game.deck && game.deck.released);
    const fin = game && game.status === 'finished';
    const txt = rel ? '🔓 Results shared with players' : '🔒 Share personal results with players';
    ['#release-results', '#deck-release'].forEach((sel) => { const b = $(sel); b.textContent = txt; b.disabled = !fin; b.classList.toggle('violet', rel); });
  }
  const toggleRelease = async () => {
    try { await call(socket, 'admin:deck', { code, released: !(game.deck && game.deck.released) }); }
    catch (e) { toast(e.message, true); }
  };
  $('#release-results').onclick = toggleRelease;
  $('#deck-release').onclick = toggleRelease;

  let deck = null;
  let deckMode = 'debrief'; // 'debrief' | 'intro'
  const dk = { slide: 0, step: 0 };
  const deckOpen = () => !$('#deck').classList.contains('hidden');
  async function openDeck(mode = 'debrief') {
    deckMode = mode;
    try {
      deck = mode === 'intro' ? (await call(socket, 'admin:introData', { code })).deck : await loadDeck(true);
      if (mode === 'intro' && !share) await loadShare();
    } catch (e) { return toast(e.message, true); }
    $('#deck').classList.toggle('intro', mode === 'intro');
    const d = (mode === 'intro' ? game.intro : game.deck) || {};
    dk.slide = Math.min(d.slide || 0, deck.slides.length - 1);
    dk.step = Math.min(d.step || 0, (deck.slides[dk.slide].steps || 1) - 1);
    $('#deck').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    renderDeck();
    if (mode === 'intro') syncDeck();
  }
  function closeDeck() {
    if (deckMode === 'intro') call(socket, 'admin:intro', { code, active: false }).catch(() => {});
    $('#deck').classList.add('hidden');
    document.body.style.overflow = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (tab === 'debrief') renderDebrief();
  }
  $('#open-deck').onclick = () => openDeck('debrief');
  $('#ctl-deck').onclick = () => { setTab('debrief'); openDeck('debrief'); };
  $('#open-intro').onclick = () => openDeck('intro');
  $('#ctl-intro').onclick = () => openDeck('intro');
  $('#deck-close').onclick = closeDeck;
  $('#deck-fs').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $('#deck').requestFullscreen()).catch(() => {});

  const stepsOf = (i) => deck.slides[i].steps || 1;
  function deckGo(delta) {
    let { slide, step } = dk;
    if (delta > 0) {
      if (step < stepsOf(slide) - 1) step++;
      else if (slide < deck.slides.length - 1) { slide++; step = 0; } else return;
    } else if (step > 0) step--;
    else if (slide > 0) { slide--; step = stepsOf(slide) - 1; } else return;
    dk.slide = slide; dk.step = step;
    renderDeck(); syncDeck();
  }
  function deckJump(i) { dk.slide = i; dk.step = 0; renderDeck(); syncDeck(); }
  const syncDeck = () => (deckMode === 'intro'
    ? call(socket, 'admin:intro', { code, slide: dk.slide, active: true })
    : call(socket, 'admin:deck', { code, slide: dk.slide, step: dk.step })).catch(() => {});
  $('#deck-prev').onclick = () => deckGo(-1);
  $('#deck-next').onclick = () => deckGo(1);

  function renderDeckChrome() {
    if (!deck) return;
    const online = game.players.filter((p) => p.online).length;
    const following = deckMode === 'intro' ? game.status === 'lobby' : game.status === 'finished';
    $('#deck-phones').textContent = following ? `📱 ${online} phone${online === 1 ? '' : 's'} following` : deckMode === 'intro' ? '📱 Phones follow while in the lobby' : '📱 Phones follow once the simulation ends';
    $('#deck-release').classList.toggle('hidden', deckMode === 'intro');
    syncReleaseButtons();
    if (deckMode === 'intro' && deck) {
      const sl = deck.slides[dk.slide];
      const jc = $('#deck-join-count');
      if (sl && sl.body && sl.body.join && jc) jc.textContent = joinCount();
    }
  }

  function renderDeck() {
    const sl = deck.slides[dk.slide];
    const last = dk.slide === deck.slides.length - 1 && dk.step === stepsOf(dk.slide) - 1;
    $('#deck').classList.toggle('revealed', dk.step > 0);
    $('#deck').classList.toggle('info', sl.kind === 'info');
    $('#deck-kicker').textContent = sl.kicker;
    $('#deck-count').textContent = `${dk.slide + 1} / ${deck.slides.length}`;
    $('#deck-steps').innerHTML = sl.steps > 1 ? deck.stepLabels.map((l, i) => `<span class="${i === dk.step ? 'on' : i < dk.step ? 'done' : ''}">${['❓', '📊', '💡'][i]} ${esc(l)}</span>`).join('') : '';
    const q = $('#deck-q'); q.textContent = sl.q; q.style.animation = 'none'; void q.offsetWidth; q.style.animation = '';
    $('#deck-hint').innerHTML = sl.kind === 'title' ? `<div class="deck-sub">${esc(sl.sub)}</div>${esc(sl.hint)}` : sl.kind === 'info' ? '' : `💬 ${esc(sl.hint || 'Discuss with your team.')}`;
    const next = $('#deck-next');
    next.textContent = last ? (deckMode === 'intro' ? 'Ready!' : 'The end') : deckMode === 'intro' ? 'Next →' : dk.step === 0 && sl.steps > 1 ? 'Reveal what happened →' : dk.step === 1 ? 'Why? →' : 'Next question →';
    next.disabled = last;
    $('#deck-prev').disabled = dk.slide === 0 && dk.step === 0;
    $('#deck-dots').innerHTML = deck.slides.map((_, i) => `<i class="${i === dk.slide ? 'on' : i < dk.slide ? 'seen' : ''}" data-i="${i}" title="${esc(deck.slides[i].q)}"></i>`).join('');
    $$('#deck-dots i').forEach((d) => (d.onclick = () => deckJump(Number(d.dataset.i))));
    renderDeckChrome();

    const body = $('#deck-body');
    body.className = 'deck-body';
    if (sl.kind === 'info') { body.classList.add('one', 'intro-body'); body.innerHTML = infoBody(sl.body || {}); renderDeckChrome(); return; }
    if (dk.step === 0 || !sl.what) { body.innerHTML = ''; return; }
    if (dk.step === 1) {
      const w = sl.what;
      const left = `<div class="deck-panel"><h4>📊 What happened in our simulation</h4>
        <div class="deck-lines">${(w.lines || []).map((l) => `<p>${md(l)}</p>`).join('')}</div>
        ${w.list ? `<ul class="deck-list">${w.list.map((l) => `<li>${md(l)}</li>`).join('')}</ul>` : ''}
        ${w.timeline ? `<ul class="deck-timeline">${w.timeline.map((e) => `<li><span>Week ${e.w}</span>${esc(e.t)}</li>`).join('')}</ul>` : ''}
        ${w.stats ? `<div class="deck-stats">${w.stats.map((x) => `<div class="deck-stat ${x.tone || ''}"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div>${x.s ? `<div class="s">${esc(x.s)}</div>` : ''}</div>`).join('')}</div>` : ''}
      </div>`;
      if (!w.chart) { body.classList.add('one'); body.innerHTML = left; return; }
      body.innerHTML = left + `<div class="deck-panel"><div id="deck-chart"></div>${w.chart.note ? `<div class="deck-note">${esc(w.chart.note)}</div>` : ''}</div>`;
      const h = Math.max(260, Math.min(520, window.innerHeight * 0.5));
      lineChart($('#deck-chart'), { ...w.chart, height: h, scale: 1.45 });
      return;
    }
    const y = sl.why || {};
    body.innerHTML = `<div class="deck-panel"><h4>💡 Why it happened</h4><div class="deck-lines why">${(y.lines || []).map((l) => `<p>${md(l)}</p>`).join('')}</div></div>`
      + (y.quote ? `<div class="deck-panel quote"><blockquote class="deck-quote">“${esc(y.quote.text)}”<cite>${esc(y.quote.src)}</cite></blockquote></div>` : '');
  }


  // Intro slides: content shows at once, built from the session settings.
  const joinCount = () => { const seated = game.teams.reduce((n, t) => n + t.roles.filter((r) => r.playerId).length, 0); return `${game.players.length} joined · ${seated} of ${game.theme.roles.length} seats taken`; };
  function infoBody(b) {
    let h = '';
    if (b.chain) {
      h += `<div class="deck-panel"><div class="ic-chain">${b.chain.map((n, i) => `${i ? '<span class="ic-arrow">←</span>' : ''}<div class="ic-node ${i === 0 ? 'cust' : ''}" style="animation-delay:${i * 0.12}s"><div class="ic-icon">${n.icon}</div><b>${esc(n.name)}</b><small>${esc(n.sub || '')}</small></div>`).join('')}</div>
        <div class="ic-flows"><span class="g">◂ ◂ ${esc(b.flowDown)}</span><span class="o">${esc(b.flowUp)} ▸ ▸</span></div></div>`;
    }
    if (b.role) {
      const r = b.role;
      h += `<div class="role-slide"><div class="deck-panel role-hero"><div class="rh-icon">${r.icon}</div><b>${esc(r.name)}</b><p>${esc(r.blurb)}</p></div>
        <div class="deck-panel"><dl class="role-rows">${r.rows.map((x) => `<div><dt>${esc(x.k)}</dt><dd>${esc(x.v)}</dd></div>`).join('')}</dl>
        <div class="role-note">💡 ${esc(r.note)}</div></div></div>`;
    }
    if (b.steps) h += `<div class="deck-panel"><ol class="beats">${b.steps.map((x, i) => `<li style="animation-delay:${i * 0.1}s"><span class="bi">${x.icon}</span><span class="bn">${i + 1}</span><p>${md(x.t)}</p></li>`).join('')}</ol></div>`;
    if (b.stats) h += `<div class="deck-stats big">${b.stats.map((x) => `<div class="deck-stat ${x.tone || ''}"><div class="k">${esc(x.k)}</div><div class="v">${esc(x.v)}</div>${x.s ? `<div class="s">${esc(x.s)}</div>` : ''}</div>`).join('')}</div>`;
    if (b.list) h += `<div class="deck-panel"><ul class="rules">${b.list.map((l) => `<li>${md(l)}</li>`).join('')}</ul></div>`;
    if (b.join) {
      h += `<div class="deck-panel join-slide"><div class="qr">${share ? share.qr : ''}</div><div>
        <div class="tiny muted">JOIN CODE</div><div class="code-big" style="font-size:clamp(3rem,7vw,5.5rem)">${esc(code)}</div>
        <div class="mono" style="font-size:1.1rem;margin-top:.4rem">${esc(share ? share.joinUrl : '')}</div>
        <div class="muted" id="deck-join-count" style="margin-top:.6rem">${esc(joinCount())}</div></div></div>`;
    }
    if (b.lines) h += `<div class="deck-lines intro-lines">${b.lines.map((l) => `<p>${md(l)}</p>`).join('')}</div>`;
    return h;
  }

  document.addEventListener('keydown', (e) => {
    if (!deckOpen()) return;
    if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); deckGo(1); }
    else if (['ArrowLeft', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); deckGo(-1); }
    else if (e.key === 'Home') deckJump(0);
    else if (e.key === 'End') deckJump(deck.slides.length - 1);
    else if (e.key === 'f' || e.key === 'F') $('#deck-fs').click();
    else if (e.key === 'Escape' && !document.fullscreenElement) closeDeck();
  });
  window.addEventListener('resize', () => { if (deckOpen() && dk.step === 1) renderDeck(); });

  $('#run-sim').onclick = async () => {
    try { const r = await call(socket, 'admin:simulate', { code }); simCache = r.results; renderSim(); }
    catch (e) { toast(e.message, true); }
  };
  function renderSim() {
    const out = $('#sim-out');
    if (!simCache) { out.innerHTML = ''; return; }
    const labels = { panic: '😱 Panic bots', systems: '🤖 Systems bots', passthrough: '➡️ Pass-through bots' };
    const items = [
      ...game.teams.filter((t) => t.metrics.weeks).map((t) => ({ label: `👥 Our chain${t.metrics.weeks < game.config.weeks ? ` (${t.metrics.weeks} wks so far)` : ''}`, value: t.metrics.totalCost, color: '#8b5cf6' })),
      ...simCache.map((s) => ({ label: labels[s.strategy], value: s.metrics.totalCost, color: s.strategy === 'panic' ? '#e11d48' : s.strategy === 'systems' ? '#22a55a' : '#eab308' })),
    ].sort((a, b) => a.value - b.value);
    out.innerHTML = `<div id="sim-bars"></div><div class="grid two" style="margin-top:.8rem"><div><div class="small muted">😱 Panic bots: orders by role</div><div id="sim-panic"></div></div><div><div class="small muted">🤖 Systems bots: orders by role</div><div id="sim-systems"></div></div></div>`;
    bars($('#sim-bars'), items);
    const chart = (el, s) => lineChart(el, { height: 180, series: [{ name: 'Demand', values: game.demand.slice(0, s.orders[0].length), color: '#14171a', dashed: true }, ...s.orders.map((o, i) => ({ name: game.theme.roles[i].name, values: o, color: COLORS[i] }))] });
    chart($('#sim-panic'), simCache.find((s) => s.strategy === 'panic'));
    chart($('#sim-systems'), simCache.find((s) => s.strategy === 'systems'));
  }
})();
