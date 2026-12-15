/*
 * The debrief deck: one concept per slide, asked as a one-line question.
 * Each concept has three steps the facilitator reveals in turn:
 *   0. the question (the team discusses and discovers)
 *   1. what happened, from this session's own data
 *   2. why it happened, with the idea from Peter Senge's "The Fifth Discipline"
 *
 * Quotes are short and attributed to the chapter they come from:
 *   Ch. 2 "Does Your Organization Have a Learning Disability?"
 *   Ch. 3 "Prisoners of the System, or Prisoners of Our Own Thinking?" (the Beer Game)
 *   Ch. 4 "The Laws of the Fifth Discipline"
 */
const E = require('./engine');

const BOOK = 'Peter Senge, The Fifth Discipline';
const STEP_LABELS = ['Question', 'What happened', 'Why'];
const ROLE_COLORS = ['#1d9bf0', '#22a55a', '#f59e0b', '#a855f7', '#e11d48', '#14b8a6'];
const INK = '#14171a';

const sum = (a) => a.reduce((s, x) => s + x, 0);
const r1 = (n) => Math.round(n * 10) / 10;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const maxIdx = (a) => a.reduce((bi, v, i) => (v > a[bi] ? i : bi), 0);

// Everything a slide needs, computed once.
function context(game) {
  const team = game.teams[0];
  const th = game.theme;
  const roles = team.roles;
  const W = roles[0].history.length;
  const n = roles.length;
  const col = (i, f) => roles[i].history.map(f);
  return {
    game, team, th, W, n,
    unit: th.unit,
    goods: th.goods || th.unit,
    cust: th.customer,
    custL: th.customer.toLowerCase(),
    names: th.roles.map((r) => r.name),
    icons: th.roles.map((r) => r.icon),
    label: (i) => `${th.roles[i].icon} ${th.roles[i].name}`,
    demand: game.demand.slice(0, W),
    orders: roles.map((_, i) => col(i, (h) => h.order)),
    inv: roles.map((_, i) => col(i, (h) => h.inventory)),
    bl: roles.map((_, i) => col(i, (h) => h.backlog)),
    net: roles.map((_, i) => col(i, (h) => h.inventory - h.backlog)),
    sl: roles.map((_, i) => col(i, (h) => (h.supplyLine == null ? null : h.supplyLine))),
    cost: roles.map((r) => r.totalCost),
    metrics: W ? E.teamMetrics(game, team) : null,
    lead: (i) => (i === n - 1 ? game.config.productionDelay : game.config.orderDelay + game.config.shippingDelay),
  };
}

const demandSeries = (c) => ({ name: `${c.cust} (real demand)`, values: c.demand, color: INK, dashed: true, width: 3 });
const roleSeries = (c, key) => c[key].map((v, i) => ({ name: c.label(i), values: v, color: ROLE_COLORS[i] }));

function demandRuns(d) {
  const runs = [];
  d.forEach((v, i) => { if (!runs.length || runs[runs.length - 1].v !== v) runs.push({ v, start: i + 1, len: 1 }); else runs[runs.length - 1].len++; });
  return runs;
}

function describeDemand(c) {
  const runs = demandRuns(c.demand);
  if (runs.length === 1) return `${c.cust} bought **${runs[0].v} ${c.unit} every week**. It never changed.`;
  if (runs.length <= 3) {
    const parts = runs.map((r, k) => `${k ? 'then ' : ''}**${r.v} a week** ${k === runs.length - 1 ? `for the remaining ${plural(r.len, 'week')}` : `for ${plural(r.len, 'week')}`}`);
    return `${c.cust} bought ${parts.join(', ')}. That was all.`;
  }
  const lo = Math.min(...c.demand), hi = Math.max(...c.demand);
  return `${c.cust} bought between **${lo} and ${hi} ${c.unit} a week**, averaging ${r1(sum(c.demand) / c.demand.length)}.`;
}

function firstWhere(a, f, from = 0) { for (let i = from; i < a.length; i++) if (f(a[i], i)) return i; return -1; }

// ---------- The concepts ----------

const CONCEPTS = [
  {
    id: 'demand',
    kicker: 'Concept 1 · Hidden demand',
    q: (c) => `What do you think ${c.custL} actually bought each week?`,
    hint: 'Everyone sketch it on paper before we reveal it.',
    what(c) {
      const runs = demandRuns(c.demand);
      return {
        lines: [describeDemand(c), `Meanwhile, orders inside our chain swung from 0 to **${Math.max(...c.orders.flat())}**.`],
        stats: [
          { k: 'Lowest week', v: Math.min(...c.demand) },
          { k: 'Highest week', v: Math.max(...c.demand) },
          { k: 'Times it changed', v: runs.length - 1 },
        ],
        chart: { series: [demandSeries(c)], markers: runs.slice(1, 4).map((r) => ({ x: r.start, label: `week ${r.start}` })) },
      };
    },
    why: (c) => ({
      lines: [
        `Only the **${c.names[0]}** ever saw ${c.custL}. Everyone else saw orders, and orders are not demand.`,
        'Each of us guessed demand from the orders landing on our desk, and those were already distorted.',
        'From any single seat the real structure is invisible.',
      ],
      quote: { text: 'Structure in human systems is subtle.', src: `${BOOK}, Ch. 3` },
    }),
  },
  {
    id: 'bullwhip',
    kicker: 'Concept 2 · The bullwhip effect',
    q: (c) => `Why did orders swing harder the further you were from ${c.custL}?`,
    hint: 'Look at your own order history. Did you overreact?',
    what(c) {
      const last = c.n - 1;
      const amps = c.metrics.roles.map((r) => r.amplification);
      return {
        lines: [
          `${c.cust} never bought more than **${Math.max(...c.demand)}** a week, yet the ${c.names[last]} ordered up to **${Math.max(...c.orders[last])}**.`,
          `Each step further from ${c.custL} made the swings bigger.`,
        ],
        stats: c.names.map((nm, i) => ({ k: c.label(i), v: Math.max(...c.orders[i]), s: amps[i] == null ? 'peak order' : `peak order · ${r1(amps[i])}× swing`, tone: i === last ? 'bad' : '' })),
        chart: { series: [demandSeries(c), ...roleSeries(c, 'orders')] },
      };
    },
    why: () => ({
      lines: [
        'Each stage saw a late, distorted signal and added its own reaction on top.',
        'The overreactions stack: a small wobble at the store becomes a wave at the factory.',
        'This shape appears in almost every run of this simulation, whoever plays it.',
      ],
      quote: { text: 'Cause and effect are not closely related in time and space.', src: `${BOOK}, Ch. 4` },
    }),
  },
  {
    id: 'delays',
    kicker: 'Concept 3 · Delays',
    q: (c) => `How long did it take for an order to become ${c.goods} on your shelf?`,
    hint: 'And what did you do while you were waiting?',
    what(c) {
      const lines = [];
      const short = firstWhere(c.bl[0], (b) => b > 0);
      if (short >= 0) {
        const back = firstWhere(c.bl[0], (b) => b === 0, short);
        lines.push(`The ${c.names[0]} first ran short in **week ${short + 1}**${back >= 0 ? ` and only caught up in **week ${back + 1}**` : ' and never fully caught up'}.`);
      } else lines.push(`The ${c.names[0]} never ran short. Nicely done; watch how the others coped.`);
      const peaks = c.orders.map((o) => maxIdx(o) + 1);
      lines.push(`The wave travelled upstream: peak orders in week ${peaks.map((w, i) => `**${w}** (${c.names[i]})`).join(' → ')}.`);
      return {
        lines,
        stats: c.names.map((nm, i) => ({ k: c.label(i), v: `${c.lead(i)} wks`, s: i === c.n - 1 ? 'to produce' : 'order → delivery' })),
        chart: { series: roleSeries(c, 'net'), yZero: true, note: 'Stock minus backorders, by role' },
      };
    },
    why: (c) => ({
      lines: [
        `An order took about **${c.lead(0)} weeks** to arrive, so every decision played out a month later.`,
        'While we waited, the shortage kept hurting, so we ordered again, and again.',
        'Delays hide the link between what we did and what happened to us.',
      ],
      quote: { text: 'We learn best from experience but we never directly experience the consequences of many of our most important decisions.', src: `${BOOK}, Ch. 2` },
    }),
  },
  {
    id: 'supplyline',
    kicker: 'Concept 4 · The supply line',
    q: () => 'When you placed your biggest order, how much was already on its way?',
    hint: 'Think about what you were looking at when you decided.',
    what(c) {
      const rows = c.names.map((nm, i) => {
        const k = maxIdx(c.orders[i]);
        return { i, week: k + 1, order: c.orders[i][k], sl: c.sl[i][k], bl: c.bl[i][k] };
      });
      const known = rows.filter((r) => r.sl != null);
      const worst = known.length ? known.reduce((a, b) => ((b.sl / Math.max(1, b.order)) > (a.sl / Math.max(1, a.order)) ? b : a)) : null;
      const focus = worst ? worst.i : c.n - 1;
      return {
        lines: [
          worst ? `In week ${worst.week} the ${c.names[worst.i]} ordered **${worst.order}** while **${worst.sl}** were already ordered and not yet received.` : 'Supply-line data is not available for this session.',
          'Most of us were reacting to the empty shelf, not counting the pipeline.',
        ],
        stats: rows.map((r) => ({ k: c.label(r.i), v: r.order, s: r.sl == null ? `ordered in week ${r.week}` : `ordered in week ${r.week} · ${r.sl} already coming` })),
        chart: worst ? {
          series: [
            { name: `${c.names[focus]}: already on the way`, values: c.sl[focus], color: '#94a3b8', area: true },
            { name: `${c.names[focus]}: new order`, values: c.orders[focus], color: ROLE_COLORS[focus], width: 3 },
          ],
        } : null,
      };
    },
    why: () => ({
      lines: [
        'Forgetting what is already ordered means ordering the same cases twice.',
        'Pushing harder on the order button made the system push back harder later.',
        'Counting the supply line is the biggest single lever in this simulation.',
      ],
      quote: { text: 'The harder you push, the harder the system pushes back.', src: `${BOOK}, Ch. 4` },
    }),
  },
  {
    id: 'glut',
    kicker: 'Concept 5 · The glut',
    q: (c) => `Why did we suddenly end up drowning in ${c.goods}?`,
    hint: 'Where did all that stock come from, and when was it ordered?',
    what(c) {
      const avgD = Math.max(1, sum(c.demand) / c.demand.length);
      const peaks = c.inv.map((a) => ({ v: Math.max(...a), w: maxIdx(a) + 1 }));
      const big = maxIdx(peaks.map((p) => p.v));
      // Longest run of zero orders, per role.
      const zeroRun = c.orders.map((o) => { let best = 0, cur = 0; o.forEach((v) => { cur = v === 0 ? cur + 1 : 0; best = Math.max(best, cur); }); return best; });
      const zi = maxIdx(zeroRun);
      return {
        lines: [
          `In week ${peaks[big].w} the ${c.names[big]} was holding **${peaks[big].v} ${c.unit}**: about ${r1(peaks[big].v / avgD)} weeks of what ${c.custL} buy.`,
          zeroRun[zi] >= 2 ? `Then the ${c.names[zi]} ordered **nothing for ${zeroRun[zi]} weeks** in a row.` : 'Orders dropped sharply once the backlog cleared.',
        ],
        stats: c.names.map((nm, i) => ({ k: c.label(i), v: peaks[i].v, s: `most in stock · week ${peaks[i].w}`, tone: i === big ? 'warn' : '' })),
        chart: { series: roleSeries(c, 'inv') },
      };
    },
    why: () => ({
      lines: [
        'All the panic orders placed during the shortage arrived together, after the shortage had ended.',
        'Then everyone stopped ordering, and the wave rolled on upstream.',
        'Our fix for the shortage became the next problem.',
      ],
      quote: { text: "Today's problems come from yesterday's 'solutions.'", src: `${BOOK}, Ch. 4` },
    }),
  },
  {
    id: 'blame',
    kicker: 'Concept 6 · Blame',
    q: () => 'So whose fault was it?',
    hint: 'Be honest: who did you blame while it was happening?',
    what(c) {
      const hi = c.game.config.initialInventory * 1.5;
      const both = c.names.filter((_, i) => c.bl[i].some((b) => b > 0) && c.inv[i].some((v) => v > hi)).length;
      return {
        lines: [
          both === c.n ? `**Every role** hit a shortage and then got stuck with too much stock.` : `${both} of ${c.n} roles hit a shortage and then got stuck with too much stock.`,
          `Together we spent **${Math.round(sum(c.cost))}** in storage and backorder costs.`,
        ],
        stats: c.names.map((nm, i) => ({ k: c.label(i), v: Math.round(c.cost[i]), s: `${c.bl[i].filter((b) => b > 0).length} wks short · ${c.inv[i].filter((v) => v > hi).length} wks overstocked` })),
        chart: { series: roleSeries(c, 'net'), yZero: true, note: 'Stock minus backorders, by role' },
      };
    },
    why: () => ({
      lines: [
        'Each of us made sensible decisions with the information we had.',
        'Different people in the same seats produce the same pattern, so the cause is the system.',
        '**“I am my position”** and **“The enemy is out there”**: we optimised our own desk and blamed the next one.',
      ],
      quote: { text: 'When placed in the same system, people, however different, tend to produce similar results.', src: `${BOOK}, Ch. 3` },
    }),
  },
  {
    id: 'levels',
    kicker: 'Concept 7 · Events, patterns, structure',
    q: () => "Were we reacting to this week's numbers, or seeing the pattern?",
    hint: 'Name the moments you remember most.',
    what(c) {
      const ev = [];
      demandRuns(c.demand).slice(1, 2).forEach((r) => ev.push({ w: r.start, t: `${c.cust} start buying ${r.v} a week` }));
      c.names.forEach((nm, i) => {
        const s = firstWhere(c.bl[i], (b) => b > 0);
        if (s >= 0) ev.push({ w: s + 1, t: `${c.icons[i]} ${nm} runs out` });
      });
      const last = c.n - 1;
      ev.push({ w: maxIdx(c.orders[last]) + 1, t: `${c.icons[last]} ${c.names[last]} orders ${Math.max(...c.orders[last])}` });
      const big = maxIdx(c.inv.map((a) => Math.max(...a)));
      ev.push({ w: maxIdx(c.inv[big]) + 1, t: `${c.icons[big]} ${c.names[big]} is stuck with ${Math.max(...c.inv[big])} ${c.unit}` });
      return {
        lines: ['The events we felt, in order:'],
        timeline: ev.sort((a, b) => a.w - b.w).slice(0, 7),
        chart: { series: [demandSeries(c), ...roleSeries(c, 'orders')] },
      };
    },
    why: () => ({
      lines: [
        '**Events**: “We ran out this week.” We react: order more, now.',
        '**Patterns**: “Shortage, then glut, moving upstream.” We can anticipate.',
        '**Structure**: delays, hidden information and rules that ignore the pipeline. We can redesign.',
      ],
      quote: { text: 'Structure influences behavior.', src: `${BOOK}, Ch. 3` },
    }),
  },
  {
    id: 'leverage',
    kicker: 'Concept 8 · Leverage',
    q: () => 'What one change would have calmed the whole chain?',
    hint: 'Brainstorm first. Then we will test one idea against our own data.',
    what(c) {
      const cfg = { ...c.game.config, weeks: c.W };
      const sys = E.simulate(cfg, 'systems');
      const pass = E.simulate(cfg, 'passthrough');
      const ours = sum(c.cost);
      const last = c.n - 1;
      const pct = ours > 0 ? Math.round((1 - sys.metrics.totalCost / ours) * 100) : 0;
      return {
        lines: [
          pct > 0
            ? `A simple rule that **counts what is already on order** would have cost **${Math.round(sys.metrics.totalCost)}** instead of our **${Math.round(ours)}** (${pct}% less), on exactly the same demand.`
            : `We beat a simple supply-line rule (**${Math.round(ours)}** vs ${Math.round(sys.metrics.totalCost)}). What did we do that it didn't?`,
          `Just passing orders through, with no reaction at all, would have cost **${Math.round(pass.metrics.totalCost)}**.`,
        ],
        stats: [
          { k: 'Our chain', v: Math.round(ours), s: 'total cost' },
          { k: 'Supply-line rule', v: Math.round(sys.metrics.totalCost), s: 'same demand', tone: 'good' },
          { k: 'Pass orders through', v: Math.round(pass.metrics.totalCost), s: 'same demand' },
        ],
        chart: {
          series: [
            demandSeries(c),
            { name: `Our ${c.names[last]}`, values: c.orders[last], color: ROLE_COLORS[last], width: 3 },
            { name: `${c.names[last]} with the supply-line rule`, values: sys.orders[last], color: '#22a55a', dashed: true },
          ],
        },
      };
    },
    why: () => ({
      lines: [
        '**Count the supply line**: order what is missing, minus what is already coming.',
        '**Share real demand** along the chain, so nobody has to guess.',
        '**Shorten delays** and resist the urge to overreact.',
      ],
      quote: { text: 'Small changes can produce big results—but the areas of highest leverage are often the least obvious.', src: `${BOOK}, Ch. 4` },
    }),
  },
  {
    id: 'home',
    kicker: 'Concept 9 · Bring it home',
    q: () => 'Where does a bullwhip like this show up in our own work?',
    hint: 'Pick one real example and map its delays and blind spots.',
    what: () => ({
      lines: ["Senge's three lessons from the Beer Game, which this simulation recreates:"],
      list: [
        '**Structure influences behavior.** Look at the system before blaming people.',
        '**Structure in human systems is subtle.** It is delays, information and decision rules, not the org chart.',
        '**Leverage often comes from new ways of thinking.** Seeing the whole chain changes the decisions.',
      ],
    }),
    why: () => ({
      lines: [
        'Which of our own delays do we never measure?',
        'Who in our organisation sees real demand, and who only sees orders?',
        'What one agreement with our neighbours would dampen our bullwhip?',
      ],
      quote: { text: 'There is no blame.', src: `${BOOK}, Ch. 4` },
    }),
  },
];

function intro(c) {
  return {
    id: 'intro', kind: 'title', steps: 1,
    kicker: `${c.th.name} · Debrief`,
    q: "Let's discover what really happened.",
    sub: `${c.icons.map((ic, i) => `${ic} ${c.names[i]}`).join(' ← ')} · ${plural(c.W, 'week')}`,
    hint: 'One question at a time. Discuss first, then we look at the data.',
  };
}

// Just the questions: cheap enough for every player broadcast.
function outline(game) {
  const c = context(game);
  return [intro(c), ...CONCEPTS.map((k) => ({ id: k.id, kicker: k.kicker, q: k.q(c), hint: k.hint, steps: 3 }))];
}

// The full deck with this session's data.
function buildDeck(game) {
  const c = context(game);
  if (!c.W) return { ready: false, stepLabels: STEP_LABELS, slides: [intro(c)] };
  const slides = [intro(c)];
  for (const k of CONCEPTS) {
    let what = null, why = null;
    try { what = k.what(c); } catch (e) { what = { lines: ['Not enough data yet for this one.'] }; }
    try { why = k.why(c); } catch (e) { why = { lines: [] }; }
    slides.push({ id: k.id, kicker: k.kicker, q: k.q(c), hint: k.hint, steps: 3, what, why });
  }
  return { ready: true, stepLabels: STEP_LABELS, slides };
}

module.exports = { buildDeck, outline, STEP_LABELS };
