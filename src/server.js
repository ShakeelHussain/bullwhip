const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const E = require('./engine');
const D = require('./debrief');
const B = require('./briefing');
const { listThemes } = require('./themes');

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'games.json');
const NGROK_API = process.env.NGROK_API || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const HOST_IP = process.env.HOST_IP || '';
const HOST_PORT = process.env.HOST_PORT || String(PORT);

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
if (!ADMIN_PASSWORD) ADMIN_PASSWORD = crypto.randomBytes(4).toString('hex');

// ---------- State & persistence ----------
const games = new Map();
const adminTokens = new Set();

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const g of raw.games || []) {
      Object.values(g.players || {}).forEach((p) => { p.online = false; });
      if (!g.deck) g.deck = { slide: 0, step: 0, released: !!(g.status === 'finished') };
      games.set(g.code, g);
    }
    (raw.adminTokens || []).forEach((t) => adminTokens.add(t));
    console.log(`Loaded ${games.size} game(s) from ${DATA_FILE}`);
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Could not load saved games:', e.message);
  }
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ games: [...games.values()], adminTokens: [...adminTokens].slice(-50) }));
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) { console.warn('Save failed:', e.message); }
  }, 800);
}

// ---------- Share URLs (LAN + ngrok) ----------
let ngrokCache = { url: null, at: 0 };
async function ngrokUrl() {
  if (!NGROK_API) return null;
  if (Date.now() - ngrokCache.at < 10000) return ngrokCache.url;
  try {
    const res = await fetch(`${NGROK_API}/api/tunnels`, { signal: AbortSignal.timeout(2000) });
    const j = await res.json();
    const t = (j.tunnels || []).find((x) => x.public_url && x.public_url.startsWith('https')) || (j.tunnels || [])[0];
    ngrokCache = { url: t ? t.public_url : null, at: Date.now() };
  } catch { ngrokCache = { url: null, at: Date.now() }; }
  return ngrokCache.url;
}

function lanUrls() {
  if (PUBLIC_URL) return [PUBLIC_URL];
  if (HOST_IP) return [`http://${HOST_IP}:${HOST_PORT}`];
  // Inside Docker the container's own IPs are useless to players; fall back to localhost.
  if (fs.existsSync('/.dockerenv')) return [`http://localhost:${HOST_PORT}`];
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${HOST_PORT}`);
  }
  return out.length ? out : [`http://localhost:${HOST_PORT}`];
}

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

app.get('/healthz', (req, res) => res.json({ ok: true, games: games.size }));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'admin.html')));
app.get('/join/:code', (req, res) => res.redirect(`/?code=${encodeURIComponent(req.params.code)}`));

app.get('/api/share', async (req, res) => {
  const code = String(req.query.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ng = await ngrokUrl();
  const lan = lanUrls();
  const best = ng || lan[0];
  const joinUrl = `${best}/${code ? `?code=${code}` : ''}`;
  const qr = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, color: { dark: '#0b1020', light: '#ffffff' } });
  res.json({ ngrokUrl: ng, lanUrls: lan, joinUrl, qr, ngrokConfigured: !!NGROK_API });
});

app.get('/api/games/:code/export.csv', (req, res) => {
  if (!adminTokens.has(String(req.query.token || ''))) return res.status(401).send('Unauthorized');
  const g = games.get(String(req.params.code).toUpperCase());
  if (!g) return res.status(404).send('Not found');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="juice-simulation-${g.code}.csv"`);
  res.send(E.toCSV(g));
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false }, pingInterval: 10000, pingTimeout: 8000 });

// ---------- Broadcasting (coalesced per game) ----------
const pending = new Set();
function broadcast(game, { list = false } = {}) {
  save();
  if (list) emitList();
  if (pending.has(game.code)) return;
  pending.add(game.code);
  setImmediate(() => {
    pending.delete(game.code);
    if (!games.has(game.code)) return;
    io.to(`admin:${game.code}`).emit('admin:game', E.adminView(game));
    const deck = deckMirror(game);
    const intro = B.introMirror(game);
    for (const pid of Object.keys(game.players)) io.to(`p:${game.code}:${pid}`).emit('player:state', { ...E.playerView(game, pid), deck, intro });
  });
}
// What players' phones show while the facilitator runs the debrief deck: only the current question.
function deckMirror(game) {
  if (game.status !== 'finished') return null;
  const o = D.outline(game);
  const d = game.deck || { slide: 0, step: 0, released: false };
  const sl = o[Math.min(d.slide, o.length - 1)];
  return { slide: d.slide, total: o.length, step: d.step, steps: sl.steps, released: !!d.released, kicker: sl.kicker, q: sl.q, hint: sl.hint, stepLabel: D.STEP_LABELS[d.step] || '' };
}

function emitList() {
  io.to('admins').emit('admin:list', [...games.values()].map(E.gameSummary).sort((a, b) => b.createdAt - a.createdAt));
}

const wrap = (fn) => async (payload, ack) => {
  const reply = typeof ack === 'function' ? ack : () => {};
  try { reply({ ok: true, ...(await fn(payload || {})) }); } catch (e) { reply({ ok: false, error: e.message || String(e) }); }
};

function getGame(code) {
  const g = games.get(String(code || '').toUpperCase().trim());
  if (!g) throw new Error('No game with that code.');
  return g;
}

function setOnline(game, playerId) {
  const p = game.players[playerId];
  if (!p) return;
  const room = io.sockets.adapter.rooms.get(`p:${game.code}:${playerId}`);
  p.online = !!(room && room.size);
}

io.on('connection', (socket) => {
  const authFails = { n: 0 };

  // ----- Players -----
  socket.on('player:peek', wrap(({ code }) => {
    const g = getGame(code);
    return { code: g.code, title: g.config.title, status: g.status, theme: g.theme.name };
  }));

  socket.on('player:join', wrap(({ code, name, playerId, avatar }) => {
    const g = getGame(code);
    const exists = playerId && g.players[playerId];
    if (!exists && !String(name || '').trim()) throw new Error('Please enter your name.');
    const p = E.addPlayer(g, String(name || '').trim() || undefined, playerId, avatar);
    if (!exists) E.log(g, `${p.name} joined`);
    if (socket.data.playerRoom) socket.leave(socket.data.playerRoom);
    socket.data.playerRoom = `p:${g.code}:${p.id}`;
    socket.data.game = g.code; socket.data.playerId = p.id;
    socket.join(socket.data.playerRoom);
    setOnline(g, p.id);
    broadcast(g, { list: !exists });
    return { playerId: p.id, code: g.code };
  }));

  const me = () => {
    const g = getGame(socket.data.game);
    if (!socket.data.playerId || !g.players[socket.data.playerId]) throw new Error('Please join the game again.');
    return { g, pid: socket.data.playerId };
  };

  socket.on('player:seat', wrap(({ teamId, roleIdx, auto }) => {
    const { g, pid } = me();
    if (g.status === 'finished') throw new Error('The game has finished.');
    if (auto) E.autoSeat(g, pid); else E.takeSeat(g, pid, teamId, Number(roleIdx));
    broadcast(g);
    return {};
  }));

  socket.on('player:leaveSeat', wrap(() => {
    const { g, pid } = me();
    E.leaveSeat(g, g.players[pid]);
    broadcast(g);
    return {};
  }));

  socket.on('player:order', wrap(({ qty }) => {
    const { g, pid } = me();
    E.submitOrder(g, pid, qty);
    broadcast(g);
    return {};
  }));

  socket.on('player:avatar', wrap(({ avatar }) => {
    const { g, pid } = me();
    E.setAvatar(g, pid, avatar);
    broadcast(g);
    return {};
  }));

  // Emoji reactions to teammates: social, but never numbers (true to the game's rules).
  let lastEmote = 0;
  socket.on('player:emote', wrap(({ emoji }) => {
    const { g, pid } = me();
    if (!E.EMOTES.includes(emoji)) throw new Error('Unknown reaction.');
    if (Date.now() - lastEmote < 700) return {};
    lastEmote = Date.now();
    const p = g.players[pid];
    if (!p.teamId) return {};
    const team = g.teams.find((t) => t.id === p.teamId);
    const payload = { roleIdx: p.roleIdx, emoji, name: p.name, avatar: p.avatar };
    team.roles.forEach((r) => { if (r.playerId) io.to(`p:${g.code}:${r.playerId}`).emit('team:emote', payload); });
    io.to(`admin:${g.code}`).emit('admin:emote', { ...payload, team: team.name });
    return {};
  }));

  socket.on('player:leave', wrap(() => {
    const { g, pid } = me();
    E.log(g, `${g.players[pid].name} left`);
    E.removePlayer(g, pid);
    socket.leave(socket.data.playerRoom);
    socket.data.playerId = null;
    broadcast(g, { list: true });
    return {};
  }));

  // ----- Admin -----
  const requireAdmin = () => { if (!socket.data.admin) throw new Error('Not authorised.'); };

  socket.on('admin:auth', wrap(({ password, token }) => {
    if (token && adminTokens.has(token)) {
      socket.data.admin = true;
    } else if (password) {
      if (authFails.n >= 8) throw new Error('Too many attempts. Reload the page.');
      const a = Buffer.from(String(password)); const b = Buffer.from(ADMIN_PASSWORD);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { authFails.n++; throw new Error('Wrong password.'); }
      socket.data.admin = true;
      token = crypto.randomBytes(16).toString('hex');
      adminTokens.add(token); save();
    } else {
      throw new Error('Please sign in.');
    }
    socket.join('admins');
    setImmediate(emitList);
    return { token, defaults: E.DEFAULT_CONFIG, themes: listThemes() };
  }));

  socket.on('admin:create', wrap(({ config }) => {
    requireAdmin();
    const g = E.createGame(config || {});
    while (games.has(g.code)) g.code = E.createGame(config || {}).code;
    games.set(g.code, g);
    E.log(g, 'Session created');
    broadcast(g, { list: true });
    return { code: g.code };
  }));

  socket.on('admin:watch', wrap(({ code }) => {
    requireAdmin();
    const g = getGame(code);
    for (const r of socket.rooms) if (r.startsWith('admin:')) socket.leave(r);
    socket.join(`admin:${g.code}`);
    return { game: E.adminView(g) };
  }));

  socket.on('admin:config', wrap(({ code, config }) => {
    requireAdmin();
    const g = getGame(code);
    E.updateConfig(g, config || {});
    broadcast(g, { list: true });
    return {};
  }));

  socket.on('admin:action', wrap(({ code, action, teamId, roleIdx, strategy, playerId, name, config }) => {
    requireAdmin();
    const g = getGame(code);
    const team = teamId ? g.teams.find((t) => t.id === teamId) : null;
    switch (action) {
      case 'start': E.startGame(g); break;
      case 'pause': E.pauseGame(g); break;
      case 'resume': E.resumeGame(g); break;
      case 'end': E.endGame(g); break;
      case 'reset': E.resetGame(g, config); break;
      case 'force': if (!team) throw new Error('Team not found.'); if (g.status !== 'running' && g.status !== 'paused') throw new Error('The simulation is not running.'); E.forceTeam(g, team); E.log(g, `Facilitator advanced ${team.name}`); break;
      case 'forceAll': if (g.status !== 'running' && g.status !== 'paused') throw new Error('The simulation is not running.'); g.teams.forEach((t) => E.forceTeam(g, t)); E.log(g, 'Facilitator filled in missing orders'); break;
      case 'bot': E.setBot(g, teamId, Number(roleIdx), strategy || null); break;
      case 'fillBots':
        g.teams.forEach((t) => t.roles.forEach((r, i) => { if (!r.playerId) E.setBot(g, t.id, i, strategy || null); }));
        E.log(g, strategy ? `Empty seats filled with "${strategy}" bots` : 'Bots removed from empty seats');
        break;
      case 'kick': E.removePlayer(g, playerId); io.to(`p:${g.code}:${playerId}`).emit('player:kicked'); break;
      case 'unseat': { const p = g.players[playerId]; if (p) E.leaveSeat(g, p); break; }
      case 'renameTeam': if (!team) throw new Error('Team not found.'); team.name = String(name || team.name).slice(0, 40); break;
      case 'delete':
        games.delete(g.code);
        io.to(`admin:${g.code}`).emit('admin:deleted', { code: g.code });
        for (const pid of Object.keys(g.players)) io.to(`p:${g.code}:${pid}`).emit('player:kicked');
        save(); emitList();
        return {};
      default: throw new Error('Unknown action.');
    }
    broadcast(g, { list: true });
    return {};
  }));

  // ----- Intro deck -----
  socket.on('admin:introData', wrap(({ code }) => {
    requireAdmin();
    return { deck: B.buildIntro(getGame(code)) };
  }));

  socket.on('admin:intro', wrap(({ code, slide, active }) => {
    requireAdmin();
    const g = getGame(code);
    const total = B.buildIntro(g).slides.length;
    const st = g.intro || (g.intro = { slide: 0, active: false });
    if (slide != null) st.slide = Math.max(0, Math.min(total - 1, Math.round(Number(slide)) || 0));
    if (active != null) st.active = !!active && g.status === 'lobby';
    broadcast(g);
    return { intro: st };
  }));

  // ----- Debrief deck -----
  socket.on('admin:deckData', wrap(({ code }) => {
    requireAdmin();
    return { deck: D.buildDeck(getGame(code)) };
  }));

  socket.on('admin:deck', wrap(({ code, slide, step, released }) => {
    requireAdmin();
    const g = getGame(code);
    const total = D.outline(g).length;
    const d = g.deck || (g.deck = { slide: 0, step: 0, released: false });
    if (slide != null) d.slide = Math.max(0, Math.min(total - 1, Math.round(Number(slide)) || 0));
    if (step != null) d.step = Math.max(0, Math.min(2, Math.round(Number(step)) || 0));
    if (released != null && !!released !== d.released) {
      d.released = !!released;
      E.log(g, d.released ? 'Personal results shared with players' : 'Personal results hidden from players');
    }
    broadcast(g);
    return { deck: d };
  }));

  socket.on('admin:simulate', wrap(({ code }) => {
    requireAdmin();
    const g = getGame(code);
    return { results: ['passthrough', 'panic', 'systems'].map((s) => E.simulate(g.config, s)) };
  }));

  socket.on('disconnect', () => {
    if (socket.data.game && socket.data.playerId) {
      const g = games.get(socket.data.game);
      if (g && g.players[socket.data.playerId]) { setOnline(g, socket.data.playerId); broadcast(g); }
    }
  });
});

// Round timers.
setInterval(() => {
  const now = Date.now();
  for (const g of games.values()) if (E.tick(g, now)) broadcast(g, { list: true });
}, 500);

load();
server.listen(PORT, async () => {
  const line = '─'.repeat(60);
  console.log(`\n${line}\n  🧃 The Juice Simulation is running\n${line}`);
  console.log(`  Players join:   ${lanUrls().join('  |  ')}`);
  console.log(`  Facilitator:    ${lanUrls()[0]}/admin`);
  console.log(`  Admin password: ${ADMIN_PASSWORD}${process.env.ADMIN_PASSWORD ? ' (from ADMIN_PASSWORD)' : ' (random; set ADMIN_PASSWORD to fix it)'}`);
  if (NGROK_API) {
    setTimeout(async () => {
      const u = await ngrokUrl();
      console.log(u ? `  🌍 Public URL:   ${u}   (admin: ${u}/admin)` : '  ngrok: tunnel not ready yet; the admin page shows it once it is up.');
    }, 4000);
  }
  console.log(line + '\n');
});

function shutdown() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify({ games: [...games.values()], adminTokens: [...adminTokens].slice(-50) }));
  } catch { /* ignore */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
