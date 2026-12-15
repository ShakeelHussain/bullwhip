/*
 * The intro deck: what the facilitator shows before the simulation starts.
 * Everything comes from the session's own settings (roles, delays, costs, levers),
 * so the briefing always matches what players are about to experience.
 * Unlike the debrief, nothing here is a puzzle: each slide has one headline and shows its content at once.
 * The number of weeks is never mentioned unless the facilitator chose to show it (a known end changes behaviour).
 */
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const num = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

function context(game) {
  const th = game.theme, c = game.config;
  const roles = th.roles;
  const n = roles.length;
  const last = n - 1;
  return {
    th, c, roles, n, last,
    unit: th.unit,
    goods: th.goods || th.unit,
    cust: th.customer,
    custL: th.customer.toLowerCase(),
    custIcon: th.customerIcon || '👥',
    produce: (th.terms && th.terms.produce) || 'Produce',
    req: c.productionRequestDelay || 0,
    lead: (i) => (i === last ? c.productionDelay + (c.productionRequestDelay || 0) : c.orderDelay + c.shippingDelay),
  };
}

function roleSlide(x, i) {
  const r = x.roles[i];
  const isSource = i === x.last;
  const down = i === 0 ? `${x.custIcon} ${x.cust}` : `${x.roles[i - 1].icon} ${x.roles[i - 1].name}`;
  const up = isSource ? '🏭 Your own production line' : `${x.roles[i + 1].icon} ${x.roles[i + 1].name}`;
  const note = i === 0
    ? `The only role that sees ${x.custL} directly. Everyone else only sees orders.`
    : isSource
      ? (x.req ? `Unlimited raw ingredients, but a production request waits ${plural(x.req, 'week')}, then production takes ${plural(x.c.productionDelay, 'week')}.` : `Unlimited raw ingredients, but every batch takes ${plural(x.c.productionDelay, 'week')} to produce.`)
      : `Sees only the orders from the ${x.roles[i - 1].name} and the deliveries from the ${x.roles[i + 1].name}.`;
  return {
    id: `role-${i}`, kind: 'info', steps: 1, roleIdx: i,
    kicker: `Meet the roles · ${i + 1} of ${x.n}`,
    q: `${r.icon} The ${r.name}`,
    body: {
      role: {
        icon: r.icon, name: r.name, blurb: r.blurb || '', note,
        rows: [
          { k: 'Your customer', v: down },
          { k: 'Your supplier', v: up },
          { k: 'Each week you decide', v: isSource ? `How many ${x.unit} to ${x.produce.toLowerCase()}` : `How many ${x.unit} to order from the ${x.roles[i + 1].name}` },
          { k: 'It arrives in about', v: plural(x.lead(i), 'week') },
          { k: 'You start with', v: `${x.c.initialInventory} ${x.unit} in stock, ${x.c.initialFlow} a week already on the way` },
        ],
      },
    },
  };
}

function buildIntro(game) {
  const x = context(game);
  const { c } = x;
  const chainNodes = [{ icon: x.custIcon, name: x.cust, sub: 'buy from the store' }, ...x.roles.map((r, i) => ({ icon: r.icon, name: r.name, sub: i === x.last ? 'produces' : 'orders upstream' }))];
  const ratio = c.holdingCost > 0 ? c.backlogCost / c.holdingCost : null;

  const rules = [
    '🙈 **You only see your own desk**: your stock, your orders, your deliveries.',
    '🤐 **No sharing numbers.** You can react to your team with emoji, nothing more.',
    '🤝 **One team, one goal**: keep the whole chain healthy, with the lowest total cost for everyone.',
  ];
  if (c.shareDemand) rules.push(`👀 **This time, everyone sees real ${x.custL} demand.**`);
  if (c.showSupplyLine) rules.push('📬 **You can see what is already on its way to you.**');
  if (c.roundSeconds) rules.push(`⏱️ **${c.roundSeconds} seconds per week.** If time runs out, your incoming orders are passed straight through.`);
  if (c.showWeekCount) rules.push(`📅 **The simulation runs for ${c.weeks} weeks.**`);

  const slides = [
    {
      id: 'welcome', kind: 'title', steps: 1,
      kicker: 'Welcome',
      q: x.th.name,
      sub: `${x.custIcon} ${x.cust} ← ${x.roles.map((r) => `${r.icon} ${r.name}`).join(' ← ')}`,
      hint: `Today we run a ${x.goods} supply chain together, one link each. Then we find out what really happened.`,
    },
    {
      id: 'chain', kind: 'info', steps: 1,
      kicker: 'The chain',
      q: `${cap(x.goods)} flows down. Orders flow up.`,
      body: {
        chain: chainNodes,
        flowDown: `${x.unit} flow to ${x.custL}`,
        flowUp: 'orders flow upstream',
        lines: [`Each of you runs **one link**. ${x.n === 4 ? 'This is the original MIT version of the game, with a Distributor.' : 'These are the three roles from the game in Peter Senge\'s The Fifth Discipline.'}`],
      },
    },
    ...x.roles.map((_, i) => roleSlide(x, i)),
    {
      id: 'week', kind: 'info', steps: 1,
      kicker: 'How a week works',
      q: 'Every week has five moves.',
      body: {
        steps: [
          { icon: '🚛', t: `**Unload the truck**: the ${x.unit} you ordered weeks ago arrive.` },
          { icon: '📨', t: '**Open the order slip** from your customer.' },
          { icon: '📦', t: '**Load and ship** what you can. Anything short becomes a backorder you still owe.' },
          { icon: '📝', t: `**Write your order slip** and flick it to your supplier (the ${x.roles[x.last].name} writes a production request).` },
          { icon: '📒', t: '**Your record sheet** fills itself in: stock, backorders and what you ordered.' },
        ],
        lines: c.handsOnWeeks ? [c.handsOnWeeks >= c.weeks || c.handsOnWeeks >= 100 ? 'You do these moves yourself **every week**.' : `For the **first ${plural(c.handsOnWeeks, 'week')}** you do these moves yourself. After that they play out automatically, so you can focus on your decision.`] : undefined,
      },
    },
    {
      id: 'delays', kind: 'info', steps: 1,
      kicker: 'Delays',
      q: `An order takes about ${plural(x.lead(0), 'week')} to arrive.`,
      body: {
        stats: [
          { k: 'Your order reaches your supplier', v: plural(c.orderDelay, 'week') },
          { k: `${cap(x.unit)} travel back to you`, v: plural(c.shippingDelay, 'week') },
          ...(x.req ? [{ k: `A production request waits`, v: plural(x.req, 'week') }] : []),
          { k: `The ${x.roles[x.last].name} produces`, v: plural(c.productionDelay, 'week') },
        ],
        lines: ['Whatever you decide this week only lands on your shelf weeks later. **Think ahead.**'],
      },
    },
    {
      id: 'costs', kind: 'info', steps: 1,
      kicker: 'Costs',
      q: 'Too much costs money. Too little costs more.',
      body: {
        stats: [
          { k: `Each ${x.unit.replace(/s$/, '')} in stock`, v: num(c.holdingCost), s: 'per week (storage)' },
          { k: `Each ${x.unit.replace(/s$/, '')} on backorder`, v: num(c.backlogCost), s: 'per week (customers waiting)', tone: 'bad' },
        ],
        lines: [
          ratio && ratio !== 1 ? `A backorder costs **${num(ratio)}×** as much as stock on the shelf.` : 'Stock and backorders cost the same.',
          'Backorders never disappear: you still have to deliver them later.',
        ],
      },
    },
    {
      id: 'rules', kind: 'info', steps: 1,
      kicker: 'The rules',
      q: 'The house rules.',
      body: { list: rules },
    },
    {
      id: 'join', kind: 'info', steps: 1,
      kicker: "Let's go",
      q: 'Take your seat.',
      body: { join: true, lines: ['Scan the code, pick an avatar and choose your role. Bots fill any empty seats.'] },
    },
  ];
  return { ready: true, slides };
}

// What phones in the lobby show while the facilitator presents.
function introMirror(game) {
  const st = game.intro;
  if (!st || !st.active || game.status !== 'lobby') return null;
  const { slides } = buildIntro(game);
  const sl = slides[Math.min(st.slide, slides.length - 1)];
  return { slide: st.slide, total: slides.length, kicker: sl.kicker, q: sl.q, roleIdx: sl.roleIdx == null ? null : sl.roleIdx };
}

module.exports = { buildIntro, introMirror };
