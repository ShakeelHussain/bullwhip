// The Juice Simulation simulation engine: a stock-and-flow supply chain (the MIT Beer Game structure,
// as described in Peter Senge's The Fifth Discipline, re-themed around juice).
//
// For every role i (0 = customer-facing, n-1 = source/factory):
//   inPipe[i]    shipments travelling to i (length = shipping delay, or production delay for the source)
//   orderPipe[i] orders travelling to i from role i-1 (length = order delay; unused for i = 0)
//
// Each team advances on its own: a week begins (deliveries + orders arrive, role ships what it can),
// players decide how much to order, and when every seat has decided the week is committed.

const crypto = require('crypto');
const { resolveTheme } = require('./themes');

const TEAM_NAMES = ['Aurora', 'Bolt', 'Comet', 'Delta', 'Echo', 'Falcon', 'Glacier', 'Horizon',
  'Ion', 'Jade', 'Kite', 'Lumen', 'Meteor', 'Nova', 'Orbit', 'Pulse'];

const DEFAULT_CONFIG = {
  title: 'Juice Simulation',
  themeId: 'juice',
  customTheme: null,
  roleCount: 3,               // the book's chain: Retailer, Wholesaler, Factory (4 adds the MIT Distributor)
  teamCount: 1,               // one team: a shared simulation, not a contest
  weeks: 36,
  orderDelay: 2,              // with 2 weeks shipping: ~4 weeks from order to delivery, as in the book
  shippingDelay: 2,
  productionDelay: 2,
  productionRequestDelay: 0,  // MIT board: the factory's slip waits 1 week in the "production request" box before brewing starts
  initialInventory: 12,
  initialFlow: 4,
  holdingCost: 0.5,
  backlogCost: 1,
  demand: { pattern: 'step', base: 4, stepTo: 8, stepWeek: 2, amplitude: 3, period: 12, noise: 2, spikeWeek: 8, spikeSize: 12, spikeLength: 2, growth: 0.3, custom: '', seed: 42 },
  roundSeconds: 0,           // 0 = no timer
  handsOnWeeks: 4,            // players unload, ship and pass their order slip by hand for the first N weeks (0 = off, 100 = always)
  showSupplyLine: false,      // lever: show "on order, not yet received"
  shareDemand: false,         // lever: everyone sees real end-customer demand
  showWeekCount: false,       // players see "week X of Y" (classic keeps the end hidden)
  maxOrder: 999,
};

const clampInt = (v, lo, hi, d) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return d;
  return Math.min(hi, Math.max(lo, n));
};
const clampNum = (v, lo, hi, d) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return Math.min(hi, Math.max(lo, n));
};

function sanitizeConfig(input = {}, prev = DEFAULT_CONFIG) {
  const c = { ...prev, ...input };
  const d = { ...DEFAULT_CONFIG.demand, ...(prev.demand || {}), ...(input.demand || {}) };
  const out = {
    title: String(c.title || 'Juice Simulation').slice(0, 80),
    themeId: ['juice', 'healthcare', 'custom'].includes(c.themeId) ? c.themeId : 'juice', // legacy ids map to juice
    customTheme: c.customTheme ? {
      name: String(c.customTheme.name || 'Custom Chain').slice(0, 60),
      unit: String(c.customTheme.unit || 'units').slice(0, 30),
      customer: String(c.customTheme.customer || 'Customers').slice(0, 30),
      roles: (Array.isArray(c.customTheme.roles) ? c.customTheme.roles : String(c.customTheme.roles || '').split(','))
        .map((r) => String(r).trim().slice(0, 30)).filter(Boolean).slice(0, 6),
      icons: Array.isArray(c.customTheme.icons) ? c.customTheme.icons.map((x) => String(x).slice(0, 4)) : undefined,
    } : null,
    roleCount: Number(c.roleCount) === 4 ? 4 : 3,
    teamCount: 1,
    weeks: clampInt(c.weeks, 5, 100, 30),
    orderDelay: clampInt(c.orderDelay, 1, 6, 1),
    shippingDelay: clampInt(c.shippingDelay, 1, 6, 2),
    productionDelay: clampInt(c.productionDelay, 1, 6, 2),
    productionRequestDelay: clampInt(c.productionRequestDelay, 0, 3, 0),
    initialInventory: clampInt(c.initialInventory, 0, 200, 12),
    initialFlow: clampInt(c.initialFlow, 0, 100, 4),
    holdingCost: clampNum(c.holdingCost, 0, 100, 0.5),
    backlogCost: clampNum(c.backlogCost, 0, 100, 1),
    demand: {
      pattern: ['step', 'random', 'seasonal', 'spike', 'growth', 'custom'].includes(d.pattern) ? d.pattern : 'step',
      base: clampInt(d.base, 0, 100, 4),
      stepTo: clampInt(d.stepTo, 0, 200, 8),
      stepWeek: clampInt(d.stepWeek, 1, 100, 5),
      amplitude: clampNum(d.amplitude, 0, 100, 3),
      period: clampInt(d.period, 2, 100, 12),
      noise: clampNum(d.noise, 0, 100, 2),
      spikeWeek: clampInt(d.spikeWeek, 1, 100, 8),
      spikeSize: clampInt(d.spikeSize, 0, 500, 12),
      spikeLength: clampInt(d.spikeLength, 1, 50, 2),
      growth: clampNum(d.growth, -10, 10, 0.3),
      custom: String(d.custom || '').slice(0, 1000),
      seed: clampInt(d.seed, 0, 1e9, 42),
    },
    roundSeconds: clampInt(c.roundSeconds, 0, 3600, 0),
    handsOnWeeks: clampInt(c.handsOnWeeks, 0, 100, 4),
    showSupplyLine: !!c.showSupplyLine,
    shareDemand: !!c.shareDemand,
    showWeekCount: !!c.showWeekCount,
    maxOrder: clampInt(c.maxOrder, 1, 100000, 999),
  };
  if (out.themeId === 'custom') {
    if (!out.customTheme || out.customTheme.roles.length < 2) {
      out.customTheme = { name: 'Custom Chain', unit: 'units', customer: 'Customers', roles: ['Front line', 'Middle', 'Source'] };
    }
  }
  return out;
}

// Deterministic RNG so every team faces exactly the same customer demand.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateDemand(config) {
  const d = config.demand;
  const rnd = mulberry32(d.seed || 1);
  const out = [];
  const customList = String(d.custom || '').split(/[\s,;]+/).map(Number).filter((x) => Number.isFinite(x) && x >= 0);
  for (let w = 1; w <= config.weeks; w++) {
    let v;
    switch (d.pattern) {
      case 'random': v = d.base + (rnd() * 2 - 1) * d.noise; break;
      case 'seasonal': v = d.base + d.amplitude * Math.sin((2 * Math.PI * (w - 1)) / d.period); break;
      case 'spike': v = w >= d.spikeWeek && w < d.spikeWeek + d.spikeLength ? d.spikeSize : d.base; break;
      case 'growth': v = d.base + d.growth * Math.max(0, w - d.stepWeek); break;
      case 'custom': v = customList.length ? customList[Math.min(w - 1, customList.length - 1)] : d.base; break;
      case 'step':
      default: v = w < d.stepWeek ? d.base : d.stepTo;
    }
    out.push(Math.max(0, Math.round(v)));
  }
  return out;
}

const id = (n = 8) => crypto.randomBytes(n).toString('hex');
const sum = (a) => a.reduce((s, x) => s + x, 0);

function makeRole(config, idx, n) {
  const pipeLen = idx === n - 1 ? config.productionDelay + (config.productionRequestDelay || 0) : config.shippingDelay;
  return {
    idx,
    playerId: null,
    playerName: null,
    bot: null,
    inventory: config.initialInventory,
    backlog: 0,
    inPipe: Array(pipeLen).fill(config.initialFlow),
    orderPipe: idx === 0 ? [] : Array(config.orderDelay).fill(config.initialFlow),
    current: null,
    pendingOrder: null,
    history: [],
    totalCost: 0,
    botMemory: { expected: config.initialFlow },
  };
}

function makeTeam(config, i, roleCount) {
  return {
    id: id(4),
    name: i === 0 ? 'Our supply chain' : `Team ${TEAM_NAMES[i % TEAM_NAMES.length]}`,
    week: 0,
    status: 'waiting', // waiting | playing | finished
    deadline: null,
    remainingMs: null,
    roles: Array.from({ length: roleCount }, (_, r) => makeRole(config, r, roleCount)),
  };
}

function createGame(inputConfig) {
  const config = sanitizeConfig(inputConfig);
  const theme = resolveTheme(config);
  const code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(31)]).join('');
  const game = {
    code,
    createdAt: Date.now(),
    status: 'lobby', // lobby | running | paused | finished
    config,
    theme,
    demand: generateDemand(config),
    teams: [],
    players: {},
    events: [],
    deck: { slide: 0, step: 0, released: false },
    intro: { slide: 0, active: false },
  };
  rebuildTeams(game);
  return game;
}

// (Re)build teams from config while in the lobby, keeping seated players where possible.
function rebuildTeams(game) {
  const n = game.theme.roles.length;
  const old = game.teams || [];
  const teams = [];
  for (let i = 0; i < game.config.teamCount; i++) {
    const t = makeTeam(game.config, i, n);
    const prev = old[i];
    if (prev) {
      t.id = prev.id; t.name = /^Team /.test(prev.name) ? t.name : prev.name;
      prev.roles.forEach((r, ri) => {
        if (ri < n) { t.roles[ri].playerId = r.playerId; t.roles[ri].playerName = r.playerName; t.roles[ri].bot = r.bot; }
      });
    }
    teams.push(t);
  }
  // Unseat players whose seats vanished.
  for (const p of Object.values(game.players)) {
    const team = teams.find((t) => t.id === p.teamId);
    if (!team || !team.roles[p.roleIdx] || team.roles[p.roleIdx].playerId !== p.id) { p.teamId = null; p.roleIdx = null; }
  }
  game.teams = teams;
}

function updateConfig(game, input) {
  if (game.status !== 'lobby') throw new Error('Settings can only change before the simulation starts.');
  game.config = sanitizeConfig(input, game.config);
  game.theme = resolveTheme(game.config);
  game.demand = generateDemand(game.config);
  rebuildTeams(game);
}

function log(game, msg) {
  game.events.push({ t: Date.now(), msg });
  if (game.events.length > 200) game.events.shift();
}

// ---------- Players & seats ----------

const AVATARS = ['🦊', '🐼', '🐸', '🦁', '🐯', '🐙', '🦄', '🐝', '🐧', '🦉', '🐨', '🐵', '🦖', '🐳', '🌵', '🍄', '🚀', '🎧', '🧠', '⚡', '🐢', '🦩', '🐲', '🤖'];
const EMOTES = ['👍', '🔥', '😱', '🙏', '📦', '🐢', '🎉', '🤔', '😅', '💪'];
const cleanAvatar = (a) => (AVATARS.includes(a) ? a : null);

function setAvatar(game, playerId, avatar) {
  const p = game.players[playerId];
  const a = cleanAvatar(avatar);
  if (p && a) p.avatar = a;
}

const avatarOf = (game, playerId) => (playerId && game.players[playerId] ? game.players[playerId].avatar || null : null);

function addPlayer(game, name, existingId, avatar) {
  if (existingId && game.players[existingId]) {
    if (name) game.players[existingId].name = String(name).slice(0, 30);
    if (cleanAvatar(avatar)) game.players[existingId].avatar = avatar;
    const p = game.players[existingId];
    const team = p.teamId && game.teams.find((t) => t.id === p.teamId);
    if (team && team.roles[p.roleIdx] && team.roles[p.roleIdx].playerId === p.id) team.roles[p.roleIdx].playerName = p.name;
    return p;
  }
  const p = { id: existingId && /^[a-f0-9]{16}$/.test(existingId) ? existingId : id(8), name: String(name || 'Player').slice(0, 30), avatar: cleanAvatar(avatar) || AVATARS[crypto.randomInt(AVATARS.length)], teamId: null, roleIdx: null, joinedAt: Date.now() };
  game.players[p.id] = p;
  return p;
}

function leaveSeat(game, player) {
  if (!player.teamId) return;
  const team = game.teams.find((t) => t.id === player.teamId);
  const role = team && team.roles[player.roleIdx];
  if (role && role.playerId === player.id) { role.playerId = null; role.playerName = null; }
  player.teamId = null; player.roleIdx = null;
}

function takeSeat(game, playerId, teamId, roleIdx) {
  const p = game.players[playerId];
  if (!p) throw new Error('Unknown player. Please re-join.');
  const team = game.teams.find((t) => t.id === teamId);
  if (!team) throw new Error('Team not found.');
  const role = team.roles[roleIdx];
  if (!role) throw new Error('Role not found.');
  if (role.playerId && role.playerId !== playerId) throw new Error('That seat is taken.');
  leaveSeat(game, p);
  role.playerId = p.id; role.playerName = p.name; role.bot = null;
  p.teamId = team.id; p.roleIdx = roleIdx;
  log(game, `${p.name} took ${game.theme.roles[roleIdx].name} in ${team.name}`);
}

function autoSeat(game, playerId) {
  // Fill the team with the most humans missing, prefering the downstream seats first.
  let best = null;
  for (const t of game.teams) {
    const free = t.roles.filter((r) => !r.playerId);
    if (!free.length) continue;
    if (!best || free.length > best.free.length) best = { t, free };
  }
  if (!best) throw new Error('All seats are taken.');
  takeSeat(game, playerId, best.t.id, best.free[0].idx);
}

function removePlayer(game, playerId) {
  const p = game.players[playerId];
  if (!p) return;
  leaveSeat(game, p);
  delete game.players[playerId];
}

// ---------- Simulation ----------

function supplyLine(team, i) {
  const r = team.roles[i];
  let s = sum(r.inPipe);
  if (i < team.roles.length - 1) {
    const up = team.roles[i + 1];
    s += sum(up.orderPipe) + up.backlog;
  }
  return s;
}

function leadTime(game, i) {
  const n = game.theme.roles.length;
  return i === n - 1 ? game.config.productionDelay + (game.config.productionRequestDelay || 0) : game.config.orderDelay + game.config.shippingDelay;
}

function beginWeek(game, team) {
  team.week += 1;
  const n = team.roles.length;
  const demand = game.demand[team.week - 1] ?? game.demand[game.demand.length - 1];
  // 1. Deliveries arrive.
  const arrived = team.roles.map((r) => r.inPipe.shift() || 0);
  team.roles.forEach((r, i) => { r.inventory += arrived[i]; });
  // 2. Orders arrive.
  const incoming = team.roles.map((r, i) => (i === 0 ? demand : r.orderPipe.shift() || 0));
  // 3. Ship what we can (incoming + backlog).
  team.roles.forEach((r, i) => {
    const owed = r.backlog + incoming[i];
    const shipped = Math.min(r.inventory, owed);
    r.inventory -= shipped;
    r.backlog = owed - shipped;
    if (i > 0) team.roles[i - 1].inPipe.push(shipped);
    const cost = r.inventory * game.config.holdingCost + r.backlog * game.config.backlogCost;
    r.current = { week: team.week, arrived: arrived[i], incoming: incoming[i], shipped, cost, demand: i === 0 ? demand : null };
    r.pendingOrder = null;
  });
  team.roles.forEach((r, i) => { r.current.supplyLine = supplyLine(team, i); });
  team.status = 'playing';
  team.deadline = game.config.roundSeconds && game.status === 'running' ? Date.now() + game.config.roundSeconds * 1000 : null;
  team.remainingMs = game.config.roundSeconds && game.status !== 'running' ? game.config.roundSeconds * 1000 : null;
  // Bots decide immediately.
  team.roles.forEach((r, i) => { if (!r.playerId && r.bot) r.pendingOrder = botOrder(game, team, i, r.bot); });
}

function botOrder(game, team, i, strategy) {
  const r = team.roles[i];
  const seen = r.current.incoming;
  const m = r.botMemory;
  m.expected = m.expected + 0.3 * (seen - m.expected);
  const target = game.config.initialInventory;
  const net = r.inventory - r.backlog;
  let q;
  switch (strategy) {
    case 'passthrough': q = seen; break;
    case 'panic': // What most humans do: chase the inventory gap, forget what is already on order.
      q = m.expected + 0.5 * (target - net); break;
    case 'systems': default: {
      const desiredSL = m.expected * leadTime(game, i);
      q = m.expected + 0.25 * (target - net) + 0.25 * (desiredSL - r.current.supplyLine);
    }
  }
  return Math.max(0, Math.min(game.config.maxOrder, Math.round(q)));
}

function teamReady(team) {
  return team.status === 'playing' && team.roles.every((r) => r.pendingOrder !== null);
}

function submitOrder(game, playerId, qty) {
  const p = game.players[playerId];
  if (!p || !p.teamId) throw new Error('You are not seated.');
  if (game.status !== 'running') throw new Error(game.status === 'paused' ? 'The simulation is paused.' : 'The simulation is not running.');
  const team = game.teams.find((t) => t.id === p.teamId);
  if (!team || team.status !== 'playing') throw new Error('Your team is not playing right now.');
  const role = team.roles[p.roleIdx];
  if (role.playerId !== p.id) throw new Error('You are not in this seat.');
  const n = Math.round(Number(qty));
  if (!Number.isFinite(n) || n < 0 || n > game.config.maxOrder) throw new Error(`Order must be between 0 and ${game.config.maxOrder}.`);
  role.pendingOrder = n;
  return tryAdvance(game, team);
}

// Default order for a seat that didn't decide in time: pass incoming orders through.
function forceTeam(game, team) {
  if (team.status !== 'playing') return false;
  team.roles.forEach((r) => { if (r.pendingOrder === null) r.pendingOrder = r.current ? r.current.incoming : game.config.initialFlow; });
  return tryAdvance(game, team);
}

// Commit weeks while every seat has decided (an all-bot team plays straight through).
function tryAdvance(game, team) {
  let advanced = false;
  while (game.status !== 'finished' && teamReady(team)) {
    advanced = true;
    commitWeek(game, team);
    if (team.week >= game.config.weeks) {
      team.status = 'finished'; team.deadline = null;
      log(game, `${team.name} finished all ${game.config.weeks} weeks`);
      if (game.teams.every((t) => t.status === 'finished')) { game.status = 'finished'; log(game, 'All teams finished'); }
    } else {
      beginWeek(game, team);
    }
  }
  return advanced;
}

function commitWeek(game, team) {
  const n = team.roles.length;
  team.roles.forEach((r, i) => {
    const order = r.pendingOrder;
    if (i < n - 1) team.roles[i + 1].orderPipe.push(order);
    else r.inPipe.push(order); // source starts production
    r.totalCost += r.current.cost;
    r.history.push({ ...r.current, order, inventory: r.inventory, backlog: r.backlog, totalCost: r.totalCost, by: r.playerId ? 'human' : (r.bot || 'auto') });
    r.pendingOrder = null;
  });
}

function startGame(game) {
  if (game.status !== 'lobby') throw new Error('The simulation has already started.');
  game.status = 'running';
  game.startedAt = Date.now();
  game.deck = { slide: 0, step: 0, released: false };
  if (game.intro) game.intro.active = false;
  log(game, 'Simulation started');
  game.teams.forEach((t) => beginWeek(game, t));
  game.teams.forEach((t) => tryAdvance(game, t));
}

function pauseGame(game) {
  if (game.status !== 'running') return;
  game.status = 'paused';
  game.teams.forEach((t) => { if (t.deadline) { t.remainingMs = Math.max(0, t.deadline - Date.now()); t.deadline = null; } });
  log(game, 'Simulation paused');
}

function resumeGame(game) {
  if (game.status !== 'paused') return;
  game.status = 'running';
  game.teams.forEach((t) => { if (t.status === 'playing' && t.remainingMs != null) { t.deadline = Date.now() + t.remainingMs; t.remainingMs = null; } });
  game.teams.forEach((t) => tryAdvance(game, t));
  log(game, 'Simulation resumed');
}

function endGame(game) {
  game.status = 'finished';
  game.teams.forEach((t) => { if (t.status !== 'finished') { t.status = 'finished'; t.deadline = null; } });
  log(game, 'Simulation ended by facilitator');
}

function snapshotRound(game) {
  if (!game.teams.some((t) => t.roles[0].history.length)) return;
  game.rounds = game.rounds || [];
  game.rounds.push({
    n: game.rounds.length + 1,
    at: Date.now(),
    levers: { showSupplyLine: game.config.showSupplyLine, shareDemand: game.config.shareDemand, roundSeconds: game.config.roundSeconds },
    demandPattern: game.config.demand.pattern,
    teams: game.teams.map((t) => {
      const m = teamMetrics(game, t);
      return { name: t.name, totalCost: m.totalCost, weeks: m.weeks, amplification: m.roles.map((r) => r.amplification) };
    }),
  });
}

// Run the same scenario with an all-bot team, for a "what would a policy have done?" benchmark.
function simulate(config, strategy) {
  const g = createGame({ ...config, teamCount: 1 });
  g.teams[0].roles.forEach((r, i) => { r.bot = strategy; });
  startGame(g);
  const t = g.teams[0];
  return { strategy, metrics: teamMetrics(g, t), orders: t.roles.map((r) => r.history.map((h) => h.order)), net: t.roles.map((r) => r.history.map((h) => h.inventory - h.backlog)) };
}

function resetGame(game, newConfig) {
  snapshotRound(game);
  if (newConfig) {
    game.config = sanitizeConfig(newConfig, game.config);
    game.theme = resolveTheme(game.config);
  }
  game.status = 'lobby';
  game.deck = { slide: 0, step: 0, released: false };
  game.demand = generateDemand(game.config);
  // Fresh teams, same people in the same seats.
  game.teams = game.teams.map((t) => ({ ...t, roles: t.roles.map((r) => ({ playerId: r.playerId, playerName: r.playerName, bot: r.bot })) }));
  rebuildTeams(game);
  log(game, `Reset for round ${(game.rounds || []).length + 1}`);
}

function setBot(game, teamId, roleIdx, strategy) {
  const team = game.teams.find((t) => t.id === teamId);
  if (!team || !team.roles[roleIdx]) throw new Error('Seat not found.');
  const r = team.roles[roleIdx];
  if (strategy && r.playerId) {
    const p = game.players[r.playerId];
    if (p) { p.teamId = null; p.roleIdx = null; }
    r.playerId = null; r.playerName = null;
  }
  r.bot = strategy || null;
  if (r.bot && team.status === 'playing' && r.pendingOrder === null && r.current) {
    r.pendingOrder = botOrder(game, team, roleIdx, r.bot);
    tryAdvance(game, team);
  }
}

function tick(game, now) {
  if (game.status !== 'running') return false;
  let changed = false;
  for (const t of game.teams) {
    if (t.status === 'playing' && t.deadline && now >= t.deadline) { forceTeam(game, t); changed = true; }
  }
  return changed;
}

// ---------- Metrics ----------

function stdev(a) {
  if (a.length < 2) return 0;
  const m = sum(a) / a.length;
  return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1));
}

function teamMetrics(game, team) {
  const weeks = team.roles[0].history.length;
  const demand = game.demand.slice(0, weeks);
  const dSd = stdev(demand);
  const roles = team.roles.map((r, i) => {
    const orders = r.history.map((h) => h.order);
    const sd = stdev(orders);
    return {
      idx: i,
      name: game.theme.roles[i].name,
      totalCost: r.totalCost,
      amplification: dSd > 0 ? sd / dSd : (sd > 0 ? null : 1),
      peakOrder: orders.length ? Math.max(...orders) : 0,
      peakBacklog: r.history.length ? Math.max(...r.history.map((h) => h.backlog)) : 0,
      peakInventory: r.history.length ? Math.max(...r.history.map((h) => h.inventory)) : 0,
    };
  });
  return { weeks, totalCost: sum(team.roles.map((r) => r.totalCost)), demandPeak: demand.length ? Math.max(...demand) : 0, roles };
}

// ---------- Views (what each audience is allowed to see) ----------

function publicSeats(game) {
  return game.teams.map((t) => ({
    id: t.id, name: t.name, status: t.status, week: t.week,
    roles: t.roles.map((r, i) => ({ idx: i, name: game.theme.roles[i].name, icon: game.theme.roles[i].icon, playerName: r.playerName, avatar: avatarOf(game, r.playerId), taken: !!r.playerId, bot: r.bot })),
  }));
}

function playerView(game, playerId) {
  const p = game.players[playerId];
  const base = {
    code: game.code,
    title: game.config.title,
    status: game.status,
    theme: game.theme,
    config: {
      showSupplyLine: game.config.showSupplyLine, shareDemand: game.config.shareDemand,
      showWeekCount: game.config.showWeekCount, weeks: game.config.showWeekCount ? game.config.weeks : null,
      roundSeconds: game.config.roundSeconds, maxOrder: game.config.maxOrder, handsOnWeeks: game.config.handsOnWeeks,
      holdingCost: game.config.holdingCost, backlogCost: game.config.backlogCost,
      leadTimes: game.theme.roles.map((_, i) => (game.teams[0] ? leadTime(game, i) : null)),
    },
    me: p ? { id: p.id, name: p.name, avatar: p.avatar, teamId: p.teamId, roleIdx: p.roleIdx } : null,
    avatars: AVATARS,
    emotes: EMOTES,
    seats: publicSeats(game),
    serverTime: Date.now(),
  };
  if (!p || !p.teamId) return base;
  const team = game.teams.find((t) => t.id === p.teamId);
  if (!team) return base;
  const r = team.roles[p.roleIdx];
  // Personal results stay hidden until the facilitator shares them, so the debrief questions are discovered, not spoiled.
  const reveal = game.status === 'finished' && !!(game.deck && game.deck.released);
  base.team = {
    id: team.id, name: team.name, week: team.week, status: team.status, deadline: team.deadline, remainingMs: team.remainingMs,
    mates: team.roles.map((m, i) => ({ idx: i, name: game.theme.roles[i].name, icon: game.theme.roles[i].icon, playerName: m.playerName, avatar: avatarOf(game, m.playerId), online: m.playerId ? !!(game.players[m.playerId] || {}).online : null, bot: m.bot, ready: m.pendingOrder !== null })),
  };
  base.role = {
    idx: p.roleIdx,
    isSource: p.roleIdx === team.roles.length - 1,
    inventory: r.inventory, backlog: r.backlog, totalCost: r.totalCost,
    current: r.current ? { ...r.current, supplyLine: game.config.showSupplyLine ? r.current.supplyLine : undefined } : null,
    pendingOrder: r.pendingOrder,
    history: r.history.map((h) => ({ week: h.week, arrived: h.arrived, incoming: h.incoming, shipped: h.shipped, order: h.order, inventory: h.inventory, backlog: h.backlog, cost: h.cost, supplyLine: game.config.showSupplyLine ? h.supplyLine : undefined })),
  };
  if (game.config.shareDemand) base.customerDemand = game.demand.slice(0, team.week);
  if (reveal) {
    base.reveal = {
      demand: game.demand,
      roles: team.roles.map((m, i) => ({ name: game.theme.roles[i].name, icon: game.theme.roles[i].icon, playerName: m.playerName, avatar: avatarOf(game, m.playerId), bot: m.bot, history: m.history, totalCost: m.totalCost })),
      metrics: teamMetrics(game, team),
    };
  }
  return base;
}

function adminView(game) {
  return {
    code: game.code,
    status: game.status,
    createdAt: game.createdAt,
    config: game.config,
    theme: game.theme,
    demand: game.demand,
    players: Object.values(game.players).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, teamId: p.teamId, roleIdx: p.roleIdx, online: !!p.online })),
    teams: game.teams.map((t) => ({
      id: t.id, name: t.name, week: t.week, status: t.status, deadline: t.deadline, remainingMs: t.remainingMs,
      metrics: teamMetrics(game, t),
      roles: t.roles.map((r, i) => ({
        idx: i, name: game.theme.roles[i].name, icon: game.theme.roles[i].icon,
        playerId: r.playerId, playerName: r.playerName, bot: r.bot,
        online: r.playerId ? !!(game.players[r.playerId] || {}).online : null,
        inventory: r.inventory, backlog: r.backlog, totalCost: r.totalCost,
        current: r.current, ready: r.pendingOrder !== null, pendingOrder: r.pendingOrder,
        supplyLine: r.current ? r.current.supplyLine : null,
        history: r.history,
      })),
    })),
    events: game.events.slice(-40),
    rounds: game.rounds || [],
    deck: game.deck || { slide: 0, step: 0, released: false },
    intro: game.intro || { slide: 0, active: false },
    serverTime: Date.now(),
  };
}

function gameSummary(game) {
  return {
    code: game.code, title: game.config.title, status: game.status, createdAt: game.createdAt,
    theme: game.theme.name, teams: game.teams.length,
    players: Object.keys(game.players).length,
    seats: game.teams.reduce((s, t) => s + t.roles.length, 0),
  };
}

function toCSV(game) {
  const rows = [['team', 'role', 'player', 'controlled_by', 'week', 'customer_demand', 'incoming_order', 'received', 'shipped', 'order_placed', 'inventory', 'backlog', 'supply_line', 'week_cost', 'cumulative_cost']];
  for (const t of game.teams) {
    t.roles.forEach((r, i) => {
      for (const h of r.history) {
        rows.push([t.name, game.theme.roles[i].name, r.playerName || '', h.by, h.week, game.demand[h.week - 1], h.incoming, h.arrived, h.shipped, h.order, h.inventory, h.backlog, h.supplyLine, h.cost, h.totalCost]);
      }
    });
  }
  return rows.map((row) => row.map((v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\n');
}

module.exports = {
  DEFAULT_CONFIG, sanitizeConfig, generateDemand, createGame, updateConfig,
  AVATARS, EMOTES, setAvatar,
  addPlayer, takeSeat, autoSeat, leaveSeat, removePlayer, submitOrder, forceTeam,
  startGame, pauseGame, resumeGame, endGame, resetGame, setBot, tick, simulate,
  playerView, adminView, gameSummary, teamMetrics, toCSV, log,
};
