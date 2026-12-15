// End-to-end smoke test: boots the server, plays a full game with 3 human sockets + 1 bot.
// Usage: npm test
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { io } = require('socket.io-client');

const PORT = 3900 + Math.floor(Math.random() * 90);
const URL = `http://localhost:${PORT}`;
const PASS = 'smoke-test-pass';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-'));

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); };
const call = (s, ev, p) => new Promise((res, rej) => s.timeout(5000).emit(ev, p, (e, r) => (e ? rej(e) : r.ok ? res(r) : rej(new Error(r.error)))));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, PORT, ADMIN_PASSWORD: PASS, DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(URL + '/healthz')).ok) break; } catch { /* booting */ } await wait(100); }

    const admin = io(URL, { transports: ['websocket'] });
    await call(admin, 'admin:auth', { password: 'wrong' }).then(() => assert(false, 'bad password accepted'), () => {});
    const auth = await call(admin, 'admin:auth', { password: PASS });
    assert(auth.token, 'token issued');
    const { code } = await call(admin, 'admin:create', { config: { title: 'Smoke', themeId: 'juice', roleCount: 4, teamCount: 1, weeks: 8 } });
    await call(admin, 'admin:watch', { code });
    console.log('✓ admin created game', code);

    const names = ['Rita (Retailer)', 'Walt (Wholesaler)', 'Dina (Distributor)'];
    const players = [];
    for (const [i, name] of names.entries()) {
      const s = io(URL, { transports: ['websocket'] });
      const st = { last: null };
      s.on('player:state', (v) => { st.last = v; });
      const r = await call(s, 'player:join', { code, name });
      await call(s, 'player:seat', { auto: true });
      players.push({ s, st, id: r.playerId, i });
    }
    await wait(150);
    // The 4th seat (Juice Factory) becomes a bot.
    const team = players[0].st.last.seats[0];
    const freeIdx = team.roles.findIndex((r) => !r.taken);
    assert(freeIdx === 3, 'factory seat free, got ' + freeIdx);
    await call(admin, 'admin:action', { code, action: 'bot', teamId: team.id, roleIdx: freeIdx, strategy: 'systems' });
    console.log('✓ 3 players seated + 1 bot');

    // Players cannot see each other's numbers.
    const v = players[1].st.last;
    assert(v.team && v.team.mates[0].inventory === undefined, 'teammate stocks hidden');
    assert(!v.customerDemand, 'demand hidden by default');

    // Intro deck: built from settings, phones in the lobby follow it.
    const intro = (await call(admin, 'admin:introData', { code })).deck;
    const roleSlides = intro.slides.filter((x) => x.roleIdx != null);
    assert(roleSlides.length === 4 && roleSlides.every((x) => x.body.role.rows.length >= 4), 'one intro slide per role');
    await call(admin, 'admin:intro', { code, slide: intro.slides.indexOf(roleSlides[1]), active: true });
    await wait(120);
    assert(players[1].st.last.intro && players[1].st.last.intro.roleIdx === 1, 'lobby phones follow the intro');
    console.log('✓ intro deck:', intro.slides.length, 'slides,', roleSlides.map((x) => x.q).join(', '));
    await call(admin, 'admin:action', { code, action: 'start' });
    await wait(150);
    let weeks = 0;
    while (true) {
      const st = players[0].st.last;
      if (st.status === 'finished') break;
      assert(st.status === 'running', 'running');
      for (const p of players) await call(p.s, 'player:order', { qty: 4 + p.i * 2 + weeks });
      weeks++;
      await wait(120);
      assert(weeks <= 8, 'too many weeks');
    }
    // Finished: phones follow the debrief deck and results stay hidden until shared.
    let st = players[0].st.last;
    assert(st.status === 'finished' && !st.reveal, 'results hidden until shared');
    assert(st.deck && st.deck.slide === 0 && st.deck.total === 10 && st.deck.q, 'phones show the deck');
    const { deck } = await call(admin, 'admin:deckData', { code });
    assert(deck.ready && deck.slides.length === 10, 'deck has 10 slides');
    for (const sl of deck.slides.slice(1)) {
      assert(sl.q && sl.q.length <= 90 && !sl.q.includes('\n'), 'one-line question: ' + sl.q);
      assert(sl.what && sl.why && sl.why.quote && sl.why.quote.src.includes('Fifth Discipline'), 'what, why and quote for ' + sl.id);
    }
    await call(admin, 'admin:deck', { code, slide: 2, step: 1 });
    await wait(120);
    st = players[0].st.last;
    assert(st.deck.slide === 2 && st.deck.step === 1 && st.deck.q === deck.slides[2].q, 'phones follow the presenter');
    console.log('✓ debrief deck:', deck.slides.length, 'slides, phones follow, e.g. "' + deck.slides[2].q + '"');
    await call(admin, 'admin:deck', { code, released: true });
    await wait(120);
    const end = players[0].st.last;
    assert(end.reveal && !end.reveal.leaderboard, 'results shared, no leaderboard');
    assert(end.reveal.demand.length === 8, 'demand revealed');
    assert(end.reveal.roles.length === 4 && end.reveal.roles[0].history.length === 8, '8 weeks of history');
    console.log(`✓ played ${weeks} weeks, team cost ${end.reveal.metrics.totalCost}, amplification`, end.reveal.metrics.roles.map((r) => r.amplification && r.amplification.toFixed(1)).join(' / '));

    // Duplicate order after finishing is rejected.
    await call(players[0].s, 'player:order', { qty: 1 }).then(() => assert(false, 'order after finish accepted'), () => {});

    const csv = await (await fetch(`${URL}/api/games/${code}/export.csv?token=${auth.token}`)).text();
    assert(csv.split('\n').length === 1 + 4 * 8, 'csv rows');
    assert((await fetch(`${URL}/api/games/${code}/export.csv?token=nope`)).status === 401, 'csv protected');
    console.log('✓ CSV export (', csv.split('\n').length - 1, 'rows ) and auth check');

    const sim = await call(admin, 'admin:simulate', { code });
    console.log('✓ benchmark:', sim.results.map((r) => `${r.strategy}=${r.metrics.totalCost}`).join(', '));

    await call(admin, 'admin:action', { code, action: 'reset', config: { showSupplyLine: true, shareDemand: true } });
    await wait(150);
    const after = players[0].st.last;
    assert(after.status === 'lobby' && after.me.teamId, 'reset keeps seats');
    assert(after.config.showSupplyLine && after.config.shareDemand, 'round 2 levers');
    console.log('✓ new round keeps seats with transparency levers on');

    const share = await (await fetch(`${URL}/api/share?code=${code}`)).json();
    assert(share.qr.startsWith('<svg'), 'qr svg');
    console.log('✓ share endpoint:', share.joinUrl);

    [admin, ...players.map((p) => p.s)].forEach((s) => s.close());
    {
      // MIT board timing: the factory's production request adds a week, and flat demand stays in balance.
      const E = require('../src/engine');
      const g = E.createGame({ roleCount: 4, productionRequestDelay: 1, weeks: 12, demand: { pattern: 'step', base: 4, stepTo: 4, stepWeek: 2 } });
      g.teams[0].roles.forEach((r, i) => E.setBot(g, g.teams[0].id, i, 'passthrough'));
      E.startGame(g);
      assert(g.teams[0].roles[3].inPipe.length === 3, 'factory pipeline includes the request week');
      assert(g.teams[0].roles.every((r) => r.inventory === 12 && r.backlog === 0), 'flat demand stays in balance with board timing');
      const v = E.playerView(g, 'nobody');
      assert(v.config.leadTimes[3] === 3 && v.config.handsOnWeeks === 4, 'lead time and hands-on weeks reach phones');
      const B = require('../src/briefing');
      const week = B.buildIntro(g).slides.find((x) => x.id === 'week');
      assert(week.body.steps.length === 5 && /first 4 weeks/.test(week.body.lines[0]), 'intro explains the five moves and hands-on weeks');
      console.log('✓ board timing: factory lead', v.config.leadTimes[3], 'weeks · hands-on for', v.config.handsOnWeeks, 'weeks');
    }
    console.log('\nALL SMOKE TESTS PASSED');
  } catch (e) {
    console.error('\nSMOKE TEST FAILED:', e.message);
    process.exitCode = 1;
  } finally {
    srv.kill('SIGTERM');
    setTimeout(() => process.exit(), 300);
  }
})();
