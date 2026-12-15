/* Player app: a turn-based, animated "desk" in a value chain. */
(function () {
  const { $, $$, esc, fmt, money, toast, call, lineChart, bars, confetti } = window.BW;
  const socket = io({ transports: ['websocket', 'polling'] });
  const params = new URLSearchParams(location.search);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DEFAULT_AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐯', '🐙', '🦄', '🐝', '🐧', '🦉', '🐨', '🐵', '🦖', '🐳', '🌵', '🍄', '🚀', '🎧', '🧠', '⚡', '🐢', '🦩', '🐲', '🤖'];
  const DEFAULT_EMOTES = ['👍', '🔥', '😱', '🙏', '📦', '🐢', '🎉', '🤔', '😅', '💪'];

  const store = {
    code: (params.get('code') || localStorage.getItem('bw:code') || '').toUpperCase(),
    get pid() { return localStorage.getItem('bw:pid:' + this.code) || null; },
    set pid(v) { v ? localStorage.setItem('bw:pid:' + this.code, v) : localStorage.removeItem('bw:pid:' + this.code); },
  };

  let state = null;
  let clockOffset = 0;
  let currentScreen = null;
  let celebrated = false;

  // ======================= Sound (synthesised, no assets) =======================
  const SFX = (() => {
    let ctx = null;
    let on = localStorage.getItem('bw:sound') !== 'off';
    const ensure = () => {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    };
    function tone(freq, dur, type = 'sine', gain = 0.06, when = 0, slideTo = null) {
      const t0 = ctx.currentTime + when;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t0);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t0); o.stop(t0 + dur + 0.02);
    }
    const S = {
      chime: () => { tone(660, 0.14, 'sine', 0.06); tone(990, 0.22, 'sine', 0.05, 0.1); },
      pop: () => tone(480, 0.08, 'triangle', 0.07, 0, 960),
      arrive: () => { tone(220, 0.18, 'triangle', 0.05, 0, 330); tone(330, 0.12, 'triangle', 0.04, 0.12); },
      request: () => { tone(880, 0.06, 'square', 0.025); tone(1175, 0.08, 'square', 0.025, 0.08); },
      ship: () => tone(300, 0.3, 'sawtooth', 0.025, 0, 90),
      stamp: () => { tone(90, 0.16, 'square', 0.07, 0, 60); tone(1400, 0.05, 'triangle', 0.03, 0.02); },
      tick: () => tone(1200, 0.03, 'square', 0.025),
      click: () => tone(1500, 0.015, 'square', 0.015),
      win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.06, i * 0.12)),
      splash: () => { tone(392, 0.12, 'sine', 0.05); tone(523, 0.12, 'sine', 0.05, 0.09); tone(659, 0.2, 'sine', 0.05, 0.18); },
    };
    return {
      play(n) { if (!on) return; try { ensure(); S[n] && S[n](); } catch { /* audio unavailable */ } },
      toggle() { on = !on; localStorage.setItem('bw:sound', on ? 'on' : 'off'); if (on) this.play('pop'); return on; },
      get on() { return on; },
      unlock() { if (on) try { ensure(); } catch { /* ignore */ } },
    };
  })();
  document.addEventListener('pointerdown', () => SFX.unlock(), { once: true });
  const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* ignore */ } };
  function syncSoundButtons() { $$('.sound-toggle').forEach((b) => { b.textContent = SFX.on ? '🔊' : '🔇'; }); }
  $$('.sound-toggle').forEach((b) => (b.onclick = () => { SFX.toggle(); syncSoundButtons(); }));
  syncSoundButtons();

  // ======================= Screens & socket =======================
  function show(name) {
    if (currentScreen === name) return;
    currentScreen = name;
    ['join', 'lobby', 'play', 'follow', 'done'].forEach((s) => $('#screen-' + s).classList.toggle('hidden', s !== name));
    window.scrollTo(0, 0);
  }

  socket.on('connect', () => { setConn(true); rejoin(); });
  socket.on('disconnect', () => setConn(false));
  function setConn(on) { $$('.dot.conn').forEach((d) => { d.className = 'dot conn ' + (on ? 'on' : 'off'); d.title = on ? 'connected' : 'reconnecting…'; }); }
  socket.on('player:kicked', () => { store.pid = null; state = null; toast('You were removed from the session by the facilitator.', true); show('join'); });
  socket.on('player:state', (s) => { state = s; clockOffset = s.serverTime - Date.now(); render(); });
  socket.on('team:emote', onEmote);

  async function rejoin() {
    if (!store.code || !store.pid) { show('join'); return; }
    try { await call(socket, 'player:join', { code: store.code, playerId: store.pid }); }
    catch (err) { store.pid = null; show('join'); toast(err.message, true); }
  }

  function render() {
    const s = state;
    if (!s || !s.me) return show('join');
    const seated = s.me.teamId && s.team;
    if (seated && s.reveal) { renderDone(); return show('done'); }
    if (s.status === 'finished') { renderFollow(); return show('follow'); }
    if (seated && s.status !== 'lobby' && s.team.status !== 'waiting') { show('play'); return renderPlay(); }
    renderLobby();
    show('lobby');
  }

  const T = (k) => ((state && state.theme.terms) || {})[k] || k;
  const roleOf = (i) => state.theme.roles[i];

  // ======================= Join =======================
  let pickedAvatar = localStorage.getItem('bw:avatar') || DEFAULT_AVATARS[Math.floor(Math.random() * DEFAULT_AVATARS.length)];
  function renderAvatarGrid(el, current, onPick) {
    el.innerHTML = DEFAULT_AVATARS.map((a) => `<button type="button" class="${a === current ? 'sel' : ''}" data-a="${a}">${a}</button>`).join('');
    $$('button', el).forEach((b) => (b.onclick = () => { $$('button', el).forEach((x) => x.classList.remove('sel')); b.classList.add('sel'); SFX.play('click'); onPick(b.dataset.a); }));
  }
  renderAvatarGrid($('#join-avatars'), pickedAvatar, (a) => { pickedAvatar = a; });
  $('#join-code').value = store.code;
  $('#join-name').value = localStorage.getItem('bw:name') || '';
  let peekTimer;
  $('#join-code').addEventListener('input', (e) => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    clearTimeout(peekTimer);
    $('#join-peek').textContent = '';
    if (e.target.value.length === 5) peekTimer = setTimeout(() => peek(e.target.value), 200);
  });
  async function peek(code) {
    try {
      const r = await call(socket, 'player:peek', { code });
      $('#join-peek').innerHTML = `✅ <b>${esc(r.title)}</b> · ${esc(r.theme)} · <span class="badge ${r.status}">${esc(r.status)}</span>`;
    } catch (e) { $('#join-peek').innerHTML = `<span style="color:var(--bad)">${esc(e.message)}</span>`; }
  }
  if (store.code.length === 5) peek(store.code);
  $('#join-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('#join-code').value.trim().toUpperCase();
    const name = $('#join-name').value.trim();
    store.code = code;
    try {
      const r = await call(socket, 'player:join', { code, name, playerId: store.pid, avatar: pickedAvatar });
      store.pid = r.playerId;
      localStorage.setItem('bw:code', code); localStorage.setItem('bw:name', name); localStorage.setItem('bw:avatar', pickedAvatar);
      history.replaceState(null, '', '/?code=' + code);
      SFX.play('chime');
    } catch (err) { toast(err.message, true); }
  });

  // ======================= Lobby =======================
  let tutIdx = 0;
  let tutBuiltFor = null;
  let lastIntroKey = null;
  function renderIntroLive() {
    const s = state, it = s.intro, el = $('#lobby-intro');
    el.classList.toggle('hidden', !it);
    if (!it) { lastIntroKey = null; return; }
    const key = String(it.slide);
    const changed = key !== lastIntroKey;
    if (lastIntroKey !== null && changed) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); SFX.play('pop'); }
    lastIntroKey = key;
    $('#li-kicker').textContent = it.kicker;
    $('#li-q').textContent = it.q;
    $('#li-count').textContent = `${it.slide + 1} / ${it.total}`;
    let you = '';
    if (it.roleIdx != null) {
      const seat = s.seats[0] && s.seats[0].roles[it.roleIdx];
      if (s.me.teamId && s.me.roleIdx === it.roleIdx) { you = '<span class="il-you">👈 That\'s you!</span>'; if (changed) buzz([30, 40, 30]); }
      else if (seat && !seat.taken) you = '<span class="il-you open">🪑 This seat is still open: grab it below</span>';
      else if (seat && seat.playerName) you = `<span class="small muted">Played by ${esc(seat.avatar || '')} ${esc(seat.playerName)}</span>`;
    }
    $('#li-you').innerHTML = you;
  }

  function renderLobby() {
    const s = state;
    renderIntroLive();
    $('.lobby-title').textContent = s.title;
    $('.lobby-theme').textContent = s.theme.name;
    const st = $('#lobby-status'); st.className = 'badge ' + s.status; st.textContent = s.status === 'lobby' ? 'Lobby' : s.status;
    $('#me-av').firstChild.textContent = s.me.avatar || '🙂';
    $('#me-name').textContent = s.me.name;
    const seated = s.me.teamId && s.team;
    if (seated) {
      const r = roleOf(s.me.roleIdx);
      const mates = s.team.mates.filter((m) => m.idx !== s.me.roleIdx);
      $('#me-seat').innerHTML = `
        <div class="rolecard"><div class="ri">${r.icon}</div><b>${esc(r.name)}</b><span class="small muted">${esc(s.team.name)}</span>${r.blurb ? `<p class="small" style="margin:.4rem 0 0">${esc(r.blurb)}</p>` : ''}</div>
        <div class="small muted" style="margin-top:.6rem">Your crew: ${mates.map((m) => `${m.avatar || (m.bot ? '🤖' : '💤')} ${esc(m.playerName || (m.bot ? 'bot' : 'open'))}`).join(' · ')}</div>
        ${s.status === 'lobby' ? '<div class="orbit"></div><div class="small muted">Waiting for the facilitator to start…</div>' : s.status === 'finished' ? '<p class="muted">This simulation has finished.</p>' : ''}
        <button class="sm ghost" id="unseat" style="margin-top:.6rem">Switch seat</button>`;
      $('#unseat').onclick = async () => { try { await call(socket, 'player:leaveSeat', {}); } catch (e) { toast(e.message, true); } };
    } else {
      $('#me-seat').innerHTML = `<p class="muted" style="margin-top:.5rem">${s.status === 'finished' ? 'This simulation has finished.' : 'You\'re in! 👉 Choose your role in the chain.'}</p>`;
    }
    $('#auto-seat').disabled = !!seated || s.status === 'finished';
    $('#lobby-emotes').classList.toggle('hidden', !seated);
    renderEmoteBar($('#lobby-emotes .emotes'));

    $('#seat-list').innerHTML = s.seats.map((t) => {
      const mine = s.me.teamId === t.id;
      return `<div class="teamcard ${mine ? 'mine' : ''}">
        <div class="row between"><b>${esc(t.name)}</b><span class="badge ${t.status}">${t.status === 'waiting' ? `${t.roles.filter((r) => r.taken).length}/${t.roles.length} joined` : esc(t.status) + (t.week ? ' · wk ' + t.week : '')}</span></div>
        <div class="seatgrid">${t.roles.map((r) => {
          const me = mine && s.me.roleIdx === r.idx;
          const cls = me ? 'mine' : r.taken ? 'taken' : 'open';
          const who = me ? '<span class="tag">YOU</span>' : r.taken ? `<span>${r.avatar || '🙂'} ${esc(r.playerName)}</span>` : r.bot ? `<span>🤖 bot · tap to replace</span>` : '<span class="tag">OPEN SEAT</span>';
          return `<button class="seatbtn ${cls}" ${r.taken || me ? 'disabled' : ''} data-team="${t.id}" data-role="${r.idx}"><span class="ri">${r.icon}</span><b>${esc(r.name)}</b>${who}</button>`;
        }).join('')}</div></div>`;
    }).join('');
    $$('#seat-list .seatbtn:not([disabled])').forEach((b) => b.addEventListener('click', async () => {
      try { await call(socket, 'player:seat', { teamId: b.dataset.team, roleIdx: Number(b.dataset.role) }); SFX.play('pop'); buzz(20); }
      catch (e) { toast(e.message, true); }
    }));
    buildTutorial();
  }

  function tutorialSlides() {
    const th = state.theme, c = state.config;
    const my = state.me.roleIdx;
    const isSource = my != null && my === th.roles.length - 1;
    const lt = my != null ? c.leadTimes[my] : Math.max(...c.leadTimes.filter(Boolean));
    return [
      { art: [th.customerIcon || '👥', ...th.roles.map((r) => r.icon)].join('<span class="sm">◂</span>'), h: 'You are one link in a chain', p: `${esc(th.customer)} are served by ${th.roles.map((r) => esc(r.name)).join(' ← ')}. Together, you run the whole chain.` },
      { art: '🚛<span class="sm">→</span>🏬<span class="sm">→</span>🚚', h: 'Every week is one turn', p: `${esc(th.unit[0].toUpperCase() + th.unit.slice(1))} you asked for arrive from upstream. New requests arrive from downstream. You automatically ship as much as you can.` },
      { art: '📦<span class="sm">vs</span>🧾', h: 'Two ways to lose money', p: `Every unit sitting on your shelf costs <b>${money(c.holdingCost)}</b> a week. Every unit you owe but can't ship costs <b>${money(c.backlogCost)}</b> a week.` },
      { art: '🔢<span class="sm">+</span>⏳', h: 'You make one decision', p: `Each week you pick how many ${esc(th.unit)} to ${isSource ? 'start producing' : 'request from upstream'}. It takes about <b>${lt} weeks</b> to arrive, so think ahead!` },
      { art: '🙈<span class="sm">+</span>🤝', h: 'One chain, many blind spots', p: `Aim for a healthy chain: no piles of stock and nobody left waiting. You only see your own desk. React with emoji, but no sharing numbers! ${c.shareDemand ? 'This time, everyone sees real shopper demand.' : ''}` },
    ];
  }
  function buildTutorial() {
    const key = state.theme.name + state.me.roleIdx + state.config.shareDemand;
    if (tutBuiltFor === key) return;
    tutBuiltFor = key;
    const slides = tutorialSlides();
    $('#tut-slides').innerHTML = slides.map((s) => `<div class="slide"><div class="art">${s.art}</div><h3>${s.h}</h3><p>${s.p}</p></div>`).join('');
    $('#tut-dots').innerHTML = slides.map((_, i) => `<i data-i="${i}"></i>`).join('');
    $$('#tut-dots i').forEach((d) => (d.onclick = () => goTut(Number(d.dataset.i))));
    goTut(Math.min(tutIdx, slides.length - 1));
  }
  function goTut(i) {
    const n = $$('#tut-slides .slide').length;
    tutIdx = Math.max(0, Math.min(n - 1, i));
    $('#tut-slides').style.transform = `translateX(-${tutIdx * 100}%)`;
    $$('#tut-dots i').forEach((d, k) => d.classList.toggle('on', k === tutIdx));
    $('#tut-count').textContent = `${tutIdx + 1} / ${n}`;
    $('#tut-prev').disabled = tutIdx === 0;
    $('#tut-next').textContent = tutIdx === n - 1 ? 'Got it ✓' : 'Next →';
  }
  $('#tut-prev').onclick = () => { goTut(tutIdx - 1); SFX.play('click'); };
  $('#tut-next').onclick = () => {
    const n = $$('#tut-slides .slide').length;
    if (tutIdx === n - 1) { toast('You\'re ready! 🚀'); SFX.play('chime'); goTut(0); } else { goTut(tutIdx + 1); SFX.play('click'); }
  };
  (() => { // swipe
    let x0 = null;
    const el = $('#tut');
    el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 40) goTut(tutIdx + (dx < 0 ? 1 : -1));
    });
  })();

  $('#me-av').onclick = () => {
    const pop = document.createElement('div');
    pop.className = 'avatar-pop';
    pop.innerHTML = `<div class="card"><h3>Pick your avatar</h3><div class="avatar-grid"></div><button class="sm ghost block" style="margin-top:.8rem">Close</button></div>`;
    document.body.appendChild(pop);
    const close = () => pop.remove();
    pop.onclick = (e) => { if (e.target === pop) close(); };
    $('button.ghost', pop).onclick = close;
    renderAvatarGrid($('.avatar-grid', pop), state.me.avatar, async (a) => {
      pickedAvatar = a; localStorage.setItem('bw:avatar', a);
      try { await call(socket, 'player:avatar', { avatar: a }); } catch (e) { toast(e.message, true); }
      close();
    });
  };
  $('#auto-seat').onclick = async () => { try { await call(socket, 'player:seat', { auto: true }); SFX.play('pop'); toast('🎲 Seat assigned!'); } catch (e) { toast(e.message, true); } };
  $('#leave-game').onclick = async () => {
    if (!confirm('Leave this session? You will lose your seat.')) return;
    try { await call(socket, 'player:leave', {}); } catch { /* ignore */ }
    store.pid = null; state = null; show('join');
  };

  // ======================= Emotes =======================
  function renderEmoteBar(el) {
    const list = (state && state.emotes) || DEFAULT_EMOTES;
    if (el.dataset.built === list.join('')) return;
    el.dataset.built = list.join('');
    el.innerHTML = list.map((e) => `<button type="button" data-e="${e}" title="Send ${e} to your team">${e}</button>`).join('');
    $$('button', el).forEach((b) => (b.onclick = async () => {
      try { await call(socket, 'player:emote', { emoji: b.dataset.e }); buzz(10); } catch (e) { toast(e.message, true); }
    }));
  }
  function onEmote(ev) {
    SFX.play('pop');
    const node = $(`#track .cnode[data-idx="${ev.roleIdx}"]`);
    if (node && currentScreen === 'play') {
      const b = document.createElement('div');
      b.className = 'bubble'; b.textContent = ev.emoji;
      node.appendChild(b);
      setTimeout(() => b.remove(), 2500);
    }
    // Floating emoji burst
    const layer = $('#fx-layer');
    for (let i = 0; i < 5; i++) {
      const f = document.createElement('div');
      f.className = 'floaty'; f.textContent = ev.emoji;
      f.style.left = (10 + Math.random() * 80) + '%';
      f.style.animationDelay = (i * 0.12) + 's';
      f.style.fontSize = (1.4 + Math.random() * 1.2) + 'rem';
      layer.appendChild(f);
      setTimeout(() => f.remove(), 2600 + i * 120);
    }
    if (ev.roleIdx !== (state && state.me.roleIdx)) {
      const t = document.createElement('div');
      t.className = 'flash-toast'; t.textContent = `${ev.avatar || ''} ${ev.name} ${ev.emoji}`;
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 1800);
    }
  }

  // ======================= Play =======================
  let weekKey = null;
  let revealToken = 0;
  let revealing = false;
  let editing = false;
  let lastCost = null;
  let trackKey = null;
  let lastTick = null;

  function renderPlay() {
    const s = state, r = s.role, t = s.team, th = s.theme, c = s.config;
    const me = roleOf(r.idx);
    const cur = r.current || {};

    // HUD
    $('#h-av').firstChild.textContent = s.me.avatar || '🙂';
    $('#h-role-ic').textContent = me.icon;
    $('#h-role').textContent = me.name;
    $('#h-team').textContent = `${t.name} · ${s.title}`;
    $('#h-week').textContent = c.weeks ? `${t.week}/${c.weeks}` : t.week;
    const total = r.totalCost + (cur.cost || 0);
    $('#h-cost').textContent = money(total);
    if (lastCost !== null && total !== lastCost) { const coin = $('#h-coin'); coin.classList.remove('bump'); void coin.offsetWidth; coin.classList.add('bump'); }
    lastCost = total;
    $('#h-ring').classList.toggle('hidden', !c.roundSeconds);

    renderTrack();

    // Labels
    const up = r.isSource ? 'production' : th.roles[r.idx + 1].name;
    const down = r.idx === 0 ? th.customer : th.roles[r.idx - 1].name;
    $('#lg-goods').textContent = `${th.unit} flow to ${th.customer.toLowerCase()}`;
    $('#lane-out-lbl').textContent = 'to ' + shortName(down);
    $('#lane-in-lbl').textContent = 'from ' + shortName(up);
    $('#lbl-inv').textContent = '🏬 ' + T('inventory');
    $('#lbl-bl').textContent = '🧾 ' + T('backlog');

    // Facts
    const facts = [
      { k: '📦 ' + T('incomingShipment'), v: cur.arrived, s: 'from ' + up, id: 'arr' },
      { k: '📨 ' + T('incomingOrder'), v: cur.incoming, s: 'from ' + down, id: 'req' },
      { k: '🚚 ' + T('shipped'), v: cur.shipped, s: 'to ' + down, id: 'ship' },
    ];
    if (c.showSupplyLine) facts.push({ k: '⏳ On order', v: cur.supplyLine, s: 'not arrived yet', id: 'sl' });
    if (c.shareDemand && r.idx !== 0 && s.customerDemand) facts.push({ k: '👥 End demand', v: s.customerDemand[s.customerDemand.length - 1], s: 'real customers', id: 'dem' });
    const fEl = $('#facts');
    fEl.className = 'facts' + (facts.length > 3 ? ' five' : '');
    fEl.innerHTML = facts.map((f) => { const v = handsOnActive && f.id in shownFacts ? shownFacts[f.id] : f.v; return `<div class="fact" data-f="${f.id}"><div class="k">${esc(f.k)}</div><div class="v">${v == null ? '–' : typeof v === 'number' ? fmt(v) : esc(v)}</div><div class="s">${esc(f.s)}</div></div>`; }).join('');

    // New week → animated turn reveal
    const key = t.id + ':' + t.week;
    if (key !== weekKey) {
      const first = weekKey === null;
      weekKey = key;
      editing = false;
      const last = r.history.length ? r.history[r.history.length - 1].order : cur.incoming;
      setQty(last ?? 0, false);
      const alreadyLocked = r.pendingOrder !== null && r.pendingOrder !== undefined;
      closeSlip();
      if (t.status === 'playing' && !alreadyLocked && isHandsOn()) handsOnReveal(first);
      else if (t.status === 'playing' && !alreadyLocked && !reducedMotion) reveal(first);
      else { stopReveal(); setWarehouse(r.inventory, r.backlog, false); }
    } else if (!revealing) {
      setWarehouse(r.inventory, r.backlog, false);
    }

    renderMood();
    renderOrder();
    renderEmoteBar($('#emotes'));
    if ($('#insights').open) renderInsights();
  }

  const shortName = (n) => (n.length > 12 ? n.split(' ')[0] : n);

  function renderTrack() {
    const s = state, t = s.team, th = s.theme;
    const key = t.id + '|' + t.mates.map((m) => `${m.playerName}${m.avatar}${m.bot}`).join('|');
    if (key !== trackKey) {
      trackKey = key;
      let html = `<div class="cnode cust" data-idx="-1"><div class="av">${th.customerIcon || '👥'}</div><div class="nm">${esc(th.customer)}</div><div class="pl">end demand</div></div>`;
      t.mates.forEach((m) => {
        html += `<div class="link"><i class="g"></i><i class="o"></i></div>`;
        html += `<div class="cnode ${m.idx === s.me.roleIdx ? 'me' : ''}" data-idx="${m.idx}"><div class="av">${m.avatar || (m.bot ? '🤖' : '💤')}<span class="rb">${m.icon}</span></div><span class="st"></span><div class="nm">${esc(m.name)}</div><div class="pl">${m.idx === s.me.roleIdx ? 'You' : esc(m.playerName || (m.bot ? 'bot' : 'empty seat'))}</div></div>`;
      });
      $('#track').innerHTML = html;
    }
    t.mates.forEach((m) => {
      const node = $(`#track .cnode[data-idx="${m.idx}"]`);
      if (!node) return;
      node.classList.toggle('off', !m.bot && (!m.playerName || m.online === false));
      const st = $('.st', node);
      const want = t.status !== 'playing' ? '' : m.ready ? 'ok' : 'think';
      if (st.dataset.s !== want) { st.dataset.s = want; st.className = 'st ' + want; st.textContent = want === 'ok' ? '✓' : ''; if (want === 'ok' && m.idx !== s.me.roleIdx) SFX.play('click'); }
    });
  }

  // ----- Warehouse (crates + IOU tickets) -----
  const CRATE_CAP = 48, IOU_CAP = 30;
  function setPile(el, n, cls, cap, animate, emptyText) {
    const live = $$(`.${cls}:not(.out)`, el);
    const target = Math.min(n, cap);
    $$('.more, .empty-note', el).forEach((x) => x.remove());
    if (target > live.length) {
      for (let i = live.length; i < target; i++) {
        const d = document.createElement('div');
        d.className = cls + (animate ? ' in' : '');
        if (animate) d.style.animationDelay = Math.min(600, (i - live.length) * 22) + 'ms';
        el.appendChild(d);
      }
    } else if (target < live.length) {
      live.slice(target).reverse().forEach((d, k) => {
        if (!animate) { d.remove(); return; }
        d.classList.remove('in'); d.style.animationDelay = Math.min(600, k * 22) + 'ms'; d.classList.add('out');
        setTimeout(() => d.remove(), 1300);
      });
    }
    if (n > cap) { const m = document.createElement('span'); m.className = 'more'; m.textContent = `+${n - cap}`; el.appendChild(m); }
    if (n === 0) { const m = document.createElement('span'); m.className = 'empty-note'; m.textContent = emptyText; el.appendChild(m); }
  }
  const counters = new WeakMap();
  function countTo(el, to, animate) {
    const from = counters.has(el) ? counters.get(el) : to;
    counters.set(el, to);
    if (!animate || from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 650;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      el.textContent = fmt(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1 && counters.get(el) === to) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function setWarehouse(inv, bl, animate) {
    setPile($('#crates'), inv, 'crate', CRATE_CAP, animate, 'shelves empty');
    setPile($('#ious'), bl, 'iou', IOU_CAP, animate, 'nothing owed 🎉');
    countTo($('#inv-num'), inv, animate);
    countTo($('#bl-num'), bl, animate);
    $('#bl-head').classList.toggle('zero', bl === 0);
  }

  function banner(text, kind) {
    const slot = $('#banner-slot');
    slot.innerHTML = text ? `<div class="banner ${kind || ''}">${text}</div>` : '';
  }
  function ensureVisible(el) {
    const r = el.getBoundingClientRect();
    const top = 70; // below the sticky HUD
    if (r.top < top || r.bottom > window.innerHeight) el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: r.height > window.innerHeight - top ? 'start' : 'center' });
  }
  const shownFacts = {};
  function factVal(id, v) { shownFacts[id] = v; const el = $(`#facts .fact[data-f="${id}"] .v`); if (el) el.textContent = v == null ? '–' : typeof v === 'number' ? fmt(v) : v; }
  function hlFact(id) { const f = $(`#facts .fact[data-f="${id}"]`); if (f) { f.classList.remove('hl'); void f.offsetWidth; f.classList.add('hl'); } }
  function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

  function weekSplash(week) {
    const sp = document.createElement('div');
    sp.className = 'splash';
    const moods = ['Fresh week, fresh decisions.', 'The juice keeps flowing.', 'Trust the pipeline?', 'What are shoppers really buying?', 'Steady hands squeeze best.'];
    sp.innerHTML = `<div class="box"><small>WEEK</small><b>${week}</b><span>${moods[week % moods.length]}</span></div>`;
    document.body.appendChild(sp);
    setTimeout(() => sp.remove(), 1300);
  }

  async function reveal(first) {
    releaseTap();
    const token = ++revealToken;
    revealing = true;
    const s = state, r = s.role, th = s.theme;
    const c = r.current;
    const A = c.arrived, N = c.incoming, S = c.shipped;
    const invPrev = r.inventory + S - A;
    const blPrev = r.backlog + S - N;
    const up = r.isSource ? 'production' : th.roles[r.idx + 1].name;
    const down = r.idx === 0 ? th.customer : th.roles[r.idx - 1].name;
    const alive = () => token === revealToken;
    $('#skip').classList.remove('hidden');
    $('#order').classList.remove('yourmove');
    setWarehouse(Math.max(0, invPrev), Math.max(0, blPrev), false);

    weekSplash(s.team.week); SFX.play('splash'); buzz(30);
    ensureVisible($('#scene'));
    await sleep(first ? 1100 : 1000); if (!alive()) return;

    banner(`📦 +${A} ${esc(th.unit)} arrived from ${esc(up)}`);
    replay($('#truck-in'), 'drive-in'); hlFact('arr'); SFX.play('arrive');
    setWarehouse(invPrev + A, Math.max(0, blPrev), true);
    await sleep(1150); if (!alive()) return;

    banner(`📨 ${N} new request${N === 1 ? '' : 's'} from ${esc(down)}`, 'req');
    replay($('#ticket'), 'ticket-fly'); hlFact('req'); SFX.play('request');
    setWarehouse(invPrev + A, Math.max(0, blPrev) + N, true);
    await sleep(1150); if (!alive()) return;

    banner(`🚚 Shipped ${S} to ${esc(down)}${r.backlog ? ` · <span style="color:var(--bad)">${r.backlog} still owed</span>` : ' · all caught up ✨'}`, 'ship');
    replay($('#truck-out'), 'drive-out'); hlFact('ship'); SFX.play('ship');
    setWarehouse(r.inventory, r.backlog, true);
    await sleep(1150); if (!alive()) return;

    finishReveal(true);
  }
  function finishReveal(announce) {
    revealing = false;
    handsOnActive = false;
    $('#order').classList.remove('moves-pending');
    $$('.tapme').forEach((x) => x.classList.remove('tapme'));
    setMoves(isHandsOn() && state && state.role && state.role.pendingOrder == null && state.team.status === 'playing' ? 3 : null);
    if (state && state.role && state.role.current) { const c = state.role.current; factVal('arr', c.arrived); factVal('req', c.incoming); factVal('ship', c.shipped); }
    $('#skip').classList.add('hidden');
    if (state && state.role) setWarehouse(state.role.inventory, state.role.backlog, false);
    if (announce && state && state.role.pendingOrder == null) {
      banner('⚡ Your move!', 'go');
      $('#order').classList.add('yourmove');
      setTimeout(() => ensureVisible($('#order')), 500);
      replay($('#mood-face'), 'wobble');
      SFX.play('chime');
      setTimeout(() => { if (!revealing) banner(''); }, 1800);
    } else banner('');
  }
  function stopReveal() { revealToken++; releaseTap(); finishReveal(false); }
  $('#skip').onclick = () => { revealToken++; releaseTap(); $$('.splash').forEach((x) => x.remove()); finishReveal(true); };
  $('#scene').addEventListener('dblclick', () => { if (revealing && !handsOnActive) $('#skip').click(); });

  // ----- Hands-on weeks: unload, open the slip, load the truck, flick your order -----
  let handsOnActive = false;
  let tapWaiter = null;
  const isHandsOn = () => { const s = state; return !!(s && s.team && s.config.handsOnWeeks && s.team.week <= s.config.handsOnWeeks); };
  function releaseTap() { if (tapWaiter) tapWaiter(); }
  function waitTap(el) {
    return new Promise((resolve) => {
      el.classList.add('tapme');
      const done = () => { el.classList.remove('tapme'); el.removeEventListener('click', on); if (tapWaiter === done) tapWaiter = null; resolve(); };
      const on = (e) => { e.stopPropagation(); done(); };
      el.addEventListener('click', on);
      tapWaiter = done;
    });
  }
  function setMoves(i) {
    const m = $('#moves');
    if (i == null) { m.classList.add('hidden'); return; }
    m.classList.remove('hidden');
    $$('#moves span').forEach((x, k) => { x.className = k < i ? 'done' : k === i ? 'on' : ''; });
  }

  async function handsOnReveal(first) {
    releaseTap();
    const token = ++revealToken;
    revealing = true; handsOnActive = true;
    const s = state, r = s.role, th = s.theme;
    const c = r.current;
    const A = c.arrived, N = c.incoming, S = c.shipped;
    const invPrev = r.inventory + S - A;
    const blPrev = Math.max(0, r.backlog + S - N);
    const owed = blPrev + N;
    const up = r.isSource ? 'production' : th.roles[r.idx + 1].name;
    const down = r.idx === 0 ? th.customer : th.roles[r.idx - 1].name;
    const alive = () => token === revealToken;
    $('#skip').classList.remove('hidden');
    $('#order').classList.remove('yourmove');
    $('#order').classList.add('moves-pending');
    setMoves(0);
    ['arr', 'req', 'ship'].forEach((id) => factVal(id, '?'));
    setWarehouse(Math.max(0, invPrev), blPrev, false);
    weekSplash(s.team.week); SFX.play('splash'); buzz(30);
    ensureVisible($('#scene'));
    await sleep(first ? 1100 : 1000); if (!alive()) return;

    // 1. Unload the truck.
    if (A > 0) {
      banner(`🚛 Delivery from ${esc(up)}! <b>Tap the truck</b> to unload`);
      await waitTap($('#truck-in')); if (!alive()) return;
      replay($('#truck-in'), 'drive-in'); factVal('arr', A); hlFact('arr'); SFX.play('arrive'); buzz(15);
      setWarehouse(invPrev + A, blPrev, true);
      banner(`📦 +${A} ${esc(th.unit)} on the shelf`);
      await sleep(850); if (!alive()) return;
    } else {
      factVal('arr', 0);
      banner(`🚛 No delivery from ${esc(up)} this week`);
      await sleep(1300); if (!alive()) return;
    }

    // 2. Open the order slip.
    setMoves(1);
    const ticket = $('#ticket');
    replay(ticket, 'ticket-fly'); SFX.play('request');
    banner(`📨 An order slip from ${esc(down)}. <b>Tap it</b> to open`, 'req');
    await waitTap(ticket); if (!alive()) return;
    factVal('req', N); hlFact('req'); SFX.play('click'); buzz(15);
    setWarehouse(invPrev + A, owed, true);
    banner(`📨 ${esc(down)} wants <b>${N}</b>${blPrev ? ` · <span style="color:var(--bad)">${owed} owed in total</span>` : ''}`, 'req');
    await sleep(1200); if (!alive()) return;

    // 3. Load and ship: a few taps, each loads a share of what can go out.
    setMoves(2);
    if (S > 0) {
      const chunk = Math.max(1, Math.ceil(S / 4));
      let loaded = 0;
      while (loaded < S) {
        banner(`📦 <b>Tap the truck</b> to load it · ${loaded} / ${S}`, 'ship');
        await waitTap($('#truck-out')); if (!alive()) return;
        loaded = Math.min(S, loaded + chunk);
        factVal('ship', loaded);
        SFX.play('click'); buzz(10);
        setWarehouse(invPrev + A - loaded, owed - loaded, true);
      }
      replay($('#truck-out'), 'drive-out'); factVal('ship', S); hlFact('ship'); SFX.play('ship');
      banner(`🚚 Shipped ${S} to ${esc(down)}${r.backlog ? ` · <span style="color:var(--bad)">${r.backlog} still owed</span>` : ' · all caught up ✨'}`, 'ship');
    } else {
      factVal('ship', 0);
      banner(owed ? `😬 Empty shelves: nothing to ship · <span style="color:var(--bad)">${owed} owed</span>` : '✨ Nothing to ship this week', 'ship');
      SFX.play('ship');
    }
    setWarehouse(r.inventory, r.backlog, true);
    await sleep(1300); if (!alive()) return;
    finishReveal(true);
  }

  // The order slip: write it, then flick it up to your supplier.
  let slipSend = null;
  function closeSlip() { slipSend = null; const st = $('#slip-stage'); st.classList.add('hidden'); st.innerHTML = ''; }
  function bubbleOn(idx, emoji) {
    const node = $(`#track .cnode[data-idx="${idx}"]`);
    if (!node) return;
    const b = document.createElement('div'); b.className = 'bubble'; b.textContent = emoji;
    node.appendChild(b); setTimeout(() => b.remove(), 2500);
  }
  function showSlip(qty) {
    if (revealing) { revealToken++; releaseTap(); finishReveal(false); }
    const s = state, r = s.role, th = s.theme;
    const to = r.isSource ? `to ${T('produce').toLowerCase()}` : `from the ${th.roles[r.idx + 1].name}`;
    const stage = $('#slip-stage');
    stage.innerHTML = `<div class="slip" id="slip"><small>${r.isSource ? 'PRODUCTION REQUEST' : 'ORDER SLIP'} · WEEK ${s.team.week}</small><b>${qty}</b><span>${esc(th.unit)} ${esc(to)}</span><em>From: ${esc(roleOf(r.idx).name)}${s.me.avatar ? ' ' + s.me.avatar : ''}</em></div>
      <div class="slip-hint">👆 <b>Flick it up</b> to send, or tap it</div>
      <button class="sm ghost" id="slip-back">← Change the number</button>`;
    stage.classList.remove('hidden');
    SFX.play('click');
    const slip = $('#slip');
    let y0 = null, dy = 0, sending = false;
    const send = async () => {
      if (sending) return;
      sending = true;
      slip.style.transform = '';
      slip.classList.add('fly'); SFX.play('ship'); buzz(20);
      const ok = await sendOrder(qty);
      if (ok) {
        slipSend = null;
        bubbleOn(r.isSource ? r.idx : r.idx + 1, r.isSource ? '🏭' : '📝');
        setMoves(4);
        setTimeout(() => { if (slip.isConnected) { closeSlip(); if (!handsOnActive && !slipSend) setMoves(null); } }, 1400);
      } else { slip.classList.remove('fly'); sending = false; }
    };
    slipSend = send;
    slip.addEventListener('pointerdown', (e) => { y0 = e.clientY; dy = 0; slip.style.transition = 'none'; try { slip.setPointerCapture(e.pointerId); } catch { /* ignore */ } });
    slip.addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.min(0, e.clientY - y0); slip.style.transform = `translateY(${dy}px) rotate(${-2 + dy / 14}deg)`; });
    const end = () => {
      if (y0 == null) return;
      y0 = null; slip.style.transition = '';
      if (dy < -50 || Math.abs(dy) < 6) send(); else slip.style.transform = '';
    };
    slip.addEventListener('pointerup', end);
    slip.addEventListener('pointercancel', () => { y0 = null; slip.style.transition = ''; slip.style.transform = ''; });
    $('#slip-back').onclick = closeSlip;
  }

  // ----- Mood -----
  let lastMood = null;
  function renderMood() {
    const r = state.role, c = state.config, cur = r.current || {};
    const inv = r.inventory, bl = r.backlog, net = inv - bl;
    let face, title, sub;
    if (bl > 0) {
      face = bl > 15 ? '😱' : '😰';
      title = `${state.theme.customer} are ${bl > 15 ? 'furious' : 'waiting'}`;
      sub = `${bl} owed · costing ${money(bl * c.backlogCost)}/week`;
    } else if (inv > Math.max(20, (cur.incoming || 0) * 4)) {
      face = inv > 50 ? '🥵' : '😬';
      title = 'Stock is piling up on the shelves';
      sub = `${inv} held · costing ${money(inv * c.holdingCost)}/week`;
    } else if (inv === 0) {
      face = '😶'; title = 'Running on empty'; sub = 'Nothing owed, but nothing spare either';
    } else {
      face = '😌'; title = 'Nicely balanced'; sub = `${inv} on hand · costing ${money(inv * c.holdingCost)}/week`;
    }
    $('#mood-face').textContent = face;
    $('#mood-title').textContent = title;
    $('#mood-sub').textContent = sub;
    let pos;
    if (net < 0) pos = 40 + Math.max(-1, net / 40) * 40;
    else if (net <= 20) pos = 40 + (net / 20) * 20;
    else pos = 60 + Math.min(1, (net - 20) / 60) * 40;
    $('#mood-needle').style.left = Math.max(1, Math.min(99, pos)) + '%';
    if (lastMood && lastMood !== face) replay($('#mood-face'), 'wobble');
    lastMood = face;
  }

  // ----- Order -----
  function lastOrder() { const h = state.role.history; return h.length ? h[h.length - 1].order : null; }
  function sliderMax(q) {
    const r = state.role, cur = r.current || {};
    const want = Math.max(24, (cur.incoming || 0) * 3, (lastOrder() || 0) * 2, (r.backlog + (cur.incoming || 0)) * 1.5, q * 1.25);
    return Math.min(state.config.maxOrder, Math.ceil(want / 8) * 8);
  }
  function setQty(v, sound = true) {
    const max = state ? state.config.maxOrder : 999;
    const q = Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
    const input = $('#o-qty');
    if (String(q) !== input.value) { input.value = q; replay(input, 'tick'); if (sound) SFX.play('click'); }
    syncSlider(q);
    $('#o-lock').innerHTML = lockLabel(q);
    return q;
  }
  function syncSlider(q) {
    if (!state || !state.role) return;
    const sl = $('#o-slider');
    const max = sliderMax(q);
    sl.max = max; sl.value = q;
    sl.style.setProperty('--p', (q / max) * 100 + '%');
    const cur = state.role.current || {};
    const marks = [];
    if (cur.incoming != null) marks.push({ v: cur.incoming, cls: 'req', label: 'requests' });
    const lo = lastOrder();
    if (lo != null && lo !== cur.incoming) marks.push({ v: lo, cls: 'last', label: 'last' });
    $$('#o-slider-wrap .mark').forEach((m) => m.remove());
    marks.forEach((m) => {
      if (m.v > max) return;
      const el = document.createElement('div');
      el.className = 'mark ' + m.cls;
      el.style.left = `calc(${(m.v / max) * 100}% + ${15 - (m.v / max) * 30}px)`;
      el.innerHTML = `${m.label}<br>${m.v}`;
      $('#o-slider-wrap').appendChild(el);
    });
  }
  $('#o-slider').addEventListener('input', (e) => setQty(e.target.value));
  $('#o-qty').addEventListener('input', (e) => { if (e.target.value !== '') syncSlider(Math.max(0, parseInt(e.target.value, 10) || 0)); $('#o-lock').innerHTML = lockLabel(e.target.value || 0); });
  function lockLabel(q) { return isHandsOn() && !editing ? `📝 Write ${q} on the slip` : `🔒 Lock in ${q} ${esc(state ? state.theme.unit : '')}`; }
  $('#o-minus').onclick = () => setQty((parseInt($('#o-qty').value, 10) || 0) - 1);
  $('#o-plus').onclick = () => setQty((parseInt($('#o-qty').value, 10) || 0) + 1);
  let holdTimer = null;
  ['#o-minus', '#o-plus'].forEach((sel) => {
    const el = $(sel), d = sel === '#o-plus' ? 1 : -1;
    const stop = () => { clearInterval(holdTimer); holdTimer = null; };
    el.addEventListener('pointerdown', () => { stop(); const t0 = Date.now(); holdTimer = setInterval(() => { if (Date.now() - t0 > 400) setQty((parseInt($('#o-qty').value, 10) || 0) + d); }, 90); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => el.addEventListener(ev, stop));
  });
  document.addEventListener('keydown', (e) => {
    if (currentScreen !== 'play' || $('#order-open').classList.contains('hidden')) return;
    if (e.target.tagName === 'INPUT' && e.target.type === 'number' && e.key !== 'Enter') return;
    if (e.key === 'ArrowUp' || e.key === '+') { e.preventDefault(); setQty((parseInt($('#o-qty').value, 10) || 0) + 1); }
    if (e.key === 'ArrowDown' || e.key === '-') { e.preventDefault(); setQty((parseInt($('#o-qty').value, 10) || 0) - 1); }
    if (e.key === 'Enter') { e.preventDefault(); lock(); }
  });

  function renderOrder() {
    const s = state, r = s.role, t = s.team, th = s.theme, c = s.config, cur = r.current || {};
    const up = r.isSource ? null : th.roles[r.idx + 1].name;
    const locked = r.pendingOrder !== null && r.pendingOrder !== undefined;
    const showForm = t.status === 'playing' && (!locked || editing);
    $('#order-open').classList.toggle('hidden', !showForm);
    $('#order-locked').classList.toggle('hidden', showForm);
    $('#paused-veil').classList.toggle('hidden', s.status !== 'paused');
    if (!showForm || locked) $('#order').classList.remove('yourmove');
    if (locked && $('#slip-stage').classList.contains('hidden')) setMoves(null);

    $('#o-kicker').textContent = editing ? '✏️ Changing your order' : '⚡ Your move';
    $('#o-title').textContent = r.isSource ? `🏭 How many ${th.unit} to ${T('produce').toLowerCase()}?` : `📝 How many ${th.unit} to request from ${up}?`;
    $('#o-sub').innerHTML = `Arrives in about <b>${c.leadTimes[r.idx]} weeks</b>${r.isSource ? '' : ' (if they have it)'}.`;
    $('#o-unit').textContent = th.unit;
    const lo = lastOrder();
    const chips = [];
    const add = (v, label) => { if (v != null && !chips.find((x) => x.v === v)) chips.push({ v, label }); };
    add(0, 'nothing');
    add(lo, 'same as last');
    add(cur.incoming, 'match requests');
    add((cur.incoming || 0) + r.backlog, 'requests + owed');
    $('#o-chips').innerHTML = chips.map((x) => `<button type="button" data-q="${x.v}"><b>${x.v}</b><small>${esc(x.label)}</small></button>`).join('');
    $$('#o-chips button').forEach((b) => (b.onclick = () => setQty(b.dataset.q)));
    syncSlider(parseInt($('#o-qty').value, 10) || 0);
    $('#o-lock').disabled = s.status !== 'running';
    $('#o-hint').innerHTML = `Tip: ↑ ↓ and Enter work too · Previous order: <b>${lo ?? '–'}</b>`;

    if (!showForm) {
      if (t.status === 'finished') {
        $('#o-locked-qty').textContent = '✓';
        $('#o-waiting').textContent = 'All weeks played! Waiting for the facilitator…';
        $('#o-change').classList.add('hidden');
      } else {
        $('#o-locked-qty').textContent = r.pendingOrder;
        const waiting = t.mates.filter((m) => !m.ready);
        $('#o-waiting').textContent = waiting.length ? `Waiting for ${waiting.map((m) => m.playerName || m.name).join(', ')}…` : 'Everyone is in. Advancing…';
        $('#o-change').classList.toggle('hidden', s.status !== 'running');
      }
      $('#o-waitrow').innerHTML = t.mates.map((m) => `<div class="av ${m.ready || t.status === 'finished' ? 'done' : 'pending'}" title="${esc(m.playerName || m.name)}">${m.avatar || (m.bot ? '🤖' : '💤')}</div>`).join('');
    }
  }
  $('#o-change').onclick = () => { editing = true; setQty(state.role.pendingOrder, false); renderOrder(); };
  $('#o-lock').onclick = lock;
  async function lock() {
    if (slipSend) return slipSend();
    if (handsOnActive) return;
    const qty = parseInt($('#o-qty').value, 10);
    if (!Number.isFinite(qty) || qty < 0) return toast('Enter a whole number, 0 or more.', true);
    if (isHandsOn() && !editing) return showSlip(qty);
    return sendOrder(qty);
  }
  async function sendOrder(qty) {
    if (revealing) { revealToken++; releaseTap(); finishReveal(false); }
    $('#o-lock').disabled = true;
    try {
      await call(socket, 'player:order', { qty });
      editing = false;
      SFX.play('stamp'); buzz([25, 40, 25]);
      banner('');
      return true;
    } catch (err) { toast(err.message, true); $('#o-lock').disabled = false; return false; }
  }

  // ----- Insights -----
  $('#insights').addEventListener('toggle', () => { if ($('#insights').open) renderInsights(); });
  function renderInsights() {
    const r = state.role, c = state.config, h = r.history;
    lineChart($('#p-chart'), {
      height: 220, empty: 'Your history appears after week 1.',
      series: [
        { name: T('inventory'), values: h.map((x) => x.inventory), color: '#1d9bf0', area: true },
        { name: T('backlog'), values: h.map((x) => x.backlog), color: '#e11d48', area: true },
        { name: 'You ordered', values: h.map((x) => x.order), color: '#22a55a' },
        { name: T('incomingOrder'), values: h.map((x) => x.incoming), color: '#a855f7', dashed: true },
      ],
    });
    $('#p-ledger').innerHTML = `<thead><tr><th>Wk</th><th>Recv</th><th>Req</th><th>Sent</th><th>Ordered</th><th>Stock</th><th>Owed</th>${c.showSupplyLine ? '<th>On order</th>' : ''}<th>Cost</th></tr></thead><tbody>` +
      [...h].reverse().map((x) => `<tr><td>${x.week}</td><td>${x.arrived}</td><td>${x.incoming}</td><td>${x.shipped}</td><td><b>${x.order}</b></td><td>${x.inventory}</td><td>${x.backlog}</td>${c.showSupplyLine ? `<td>${x.supplyLine ?? ''}</td>` : ''}<td>${money(x.cost)}</td></tr>`).join('') + '</tbody>';
  }

  // ----- Timer ring -----
  setInterval(() => {
    if (!state || !state.team || !state.config.roundSeconds || currentScreen !== 'play') return;
    const t = state.team;
    const totalMs = state.config.roundSeconds * 1000;
    let ms = t.deadline ? t.deadline - (Date.now() + clockOffset) : t.remainingMs;
    if (ms == null) { $('#h-time').textContent = '--'; return; }
    ms = Math.max(0, ms);
    const sec = Math.ceil(ms / 1000);
    $('#h-time').textContent = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : sec;
    $('#h-ring circle.fg').style.strokeDashoffset = 106.8 * (1 - ms / totalMs);
    const low = sec <= 10 && !!t.deadline;
    $('#h-ring').classList.toggle('low', low);
    const locked = state.role && state.role.pendingOrder != null;
    $('#o-lock').classList.toggle('urgent', low && !locked);
    if (low && !locked && sec <= 5 && sec !== lastTick) { lastTick = sec; SFX.play('tick'); }
  }, 200);


  // ======================= Follow the debrief deck =======================
  let lastDeckKey = null;
  function renderFollow() {
    const s = state, d = s.deck;
    $('#f-sub').textContent = s.title;
    if (!d) return;
    const key = `${d.slide}:${d.step}`;
    if (lastDeckKey !== null && key !== lastDeckKey) {
      const card = $('#f-card'); card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop');
      SFX.play(d.step === 0 ? 'chime' : 'pop');
    }
    lastDeckKey = key;
    $('#f-kicker').textContent = d.kicker;
    $('#f-q').textContent = d.q;
    $('#f-hint').textContent = d.step === 0 ? d.hint || '' : '';
    $('#f-steps').innerHTML = d.steps > 1 ? ['❓ Question', '📊 What happened', '💡 Why'].map((l, i) => `<span class="${i === d.step ? 'on' : i < d.step ? 'done' : ''}">${l}</span>`).join('') : '';
    $('#f-status').textContent = d.slide === 0 ? 'The debrief is about to start.'
      : d.step === 0 ? '💬 Discuss with your team first. Then the facilitator reveals the answer.'
      : d.step === 1 ? '📊 Look up: this is what happened in our simulation.'
      : '💡 Look up: this is why it happened.';
    if (d.released && !(s.me.teamId && s.team)) $('#f-status').textContent += ' Personal results go to the people who held a seat.';
    $('#f-dots').innerHTML = Array.from({ length: d.total }, (_, i) => `<i class="${i === d.slide ? 'on' : ''}"></i>`).join('');
  }

  // ======================= Debrief =======================
  function awardsFor(mine, m, rv) {
    const me = rv.roles[state.me.roleIdx];
    const h = me.history;
    const maxBL = Math.max(0, ...h.map((x) => x.backlog));
    const maxInv = Math.max(0, ...h.map((x) => x.inventory));
    const maxOrd = Math.max(0, ...h.map((x) => x.order));
    const calm = h.filter((x) => x.backlog === 0 && x.inventory <= 16).length;
    const amp = mine.amplification;
    const out = [];
    if (amp != null && amp <= 1.5) out.push(['🧘', 'Zen Master', `Your orders barely amplified demand (${fmt(amp, 1)}×).`]);
    if (maxBL === 0) out.push(['🛡️', 'Never Let Them Down', 'Nobody waited on you, all simulation long.']);
    if (h.length && calm / h.length >= 0.5) out.push(['🎯', 'Sweet Spot', `${calm} of ${h.length} weeks lean and with nothing owed.`]);
    if (amp != null && amp >= 4) out.push(['🌊', 'Wave Maker', `Your orders swung ${fmt(amp, 1)}× more than real demand.`]);
    if (maxOrd >= Math.max(12, m.demandPeak * 3)) out.push(['📣', 'Panic Button', `Biggest order: ${maxOrd}. Peak real demand: ${m.demandPeak}.`]);
    if (maxBL >= 20) out.push(['🧯', 'Firefighter', `You lived through a backlog of ${maxBL}.`]);
    if (maxInv >= 40) out.push(['🐉', 'Dragon\'s Hoard', `You sat on a pile of ${maxInv} at the peak.`]);
    if (!out.length) out.push(['🎓', 'Systems Thinker in Training', 'You felt the bullwhip first-hand. Now you can see it.']);
    return out.slice(0, 4);
  }

  function renderDone() {
    const s = state, rv = s.reveal, th = s.theme;
    const m = rv.metrics;
    const mine = m.roles[s.me.roleIdx];
    $('#d-medal').textContent = roleOf(s.me.roleIdx).icon;
    $('#d-title').textContent = `Your ${roleOf(s.me.roleIdx).name} results`;
    $('#d-sub').textContent = `${m.weeks} weeks · our chain's total cost ${money(m.totalCost)} · ${th.name}`;
    $('#d-hud-sub').textContent = s.title;
    const upstream = m.roles[m.roles.length - 1];
    $('#d-stats').innerHTML = `
      <div class="stat"><div class="k">Cost at your desk</div><div class="v">${money(mine.totalCost)}</div></div>
      <div class="stat"><div class="k">Peak ${esc(th.customer.toLowerCase())} demand</div><div class="v">${fmt(m.demandPeak)}</div></div>
      <div class="stat warn"><div class="k">Peak ${esc(upstream.name)} order</div><div class="v">${fmt(upstream.peakOrder)}</div></div>
      <div class="stat bad"><div class="k">Your amplification</div><div class="v">${mine.amplification == null ? '–' : fmt(mine.amplification, 1) + '×'}</div></div>`;
    $('#d-awards').innerHTML = awardsFor(mine, m, rv).map(([i, t, d], k) => `<div class="award" style="animation-delay:${k * 0.15}s"><div class="ai">${i}</div><b>${esc(t)}</b><span>${esc(d)}</span></div>`).join('');
    const weeks = m.weeks;
    lineChart($('#d-chart'), {
      height: 280,
      series: [
        { name: `${th.customer} (real demand)`, values: rv.demand.slice(0, weeks), color: '#14171a', dashed: true, width: 3 },
        ...rv.roles.map((r, i) => ({ name: `${r.avatar || r.icon} ${r.name}${r.playerName ? ' (' + r.playerName + ')' : ''}`, values: r.history.map((h) => h.order), color: BW.COLORS[i] })),
      ],
    });
    lineChart($('#d-net'), { height: 240, series: rv.roles.map((r, i) => ({ name: r.name, values: r.history.map((h) => h.inventory - h.backlog), color: BW.COLORS[i] })) });
    bars($('#d-amp'), m.roles.map((r, i) => ({ label: r.name, value: r.amplification || 0, color: BW.COLORS[i] })), { format: (v) => fmt(v, 1) + '×' });
    const qs = [
      'Before the reveal, what did you believe shopper demand was doing? How far off were you?',
      'When did you first feel short? What did you do, and when did it actually arrive?',
      'Did you blame anyone, upstream or downstream? ("The enemy is out there.")',
      'Did you account for what you had already ordered but not yet received?',
      'Groups everywhere who run this simulation see a similar pattern. What does that say about blaming individuals?',
    ];
    qs.push('Where does this pattern show up in your own work: stock, hiring, budgets, requests between teams?');
    qs.push('What are the "delays" in your real systems, and who can see the whole flow?');
    qs.push('If you played again, what ONE rule would you follow, or what ONE piece of information would you ask for?');
    $('#d-questions').innerHTML = qs.map((q) => `<div class="qcard">${esc(q)}</div>`).join('');
    if (!celebrated) { celebrated = true; SFX.play('chime'); }
  }
})();
