// Themes re-skin the same stock-and-flow structure for different audiences.
// Roles are ordered downstream -> upstream: index 0 faces the customer,
// the last role is the "source" that produces from nothing (with a production delay).
//
// The Juice Simulation mirrors the roles in Peter Senge's account (The Fifth Discipline, ch. 3):
// a retailer, a wholesaler and the producer. The 4-role option adds the distributor
// from the original MIT version of the game.

const THEMES = {
  juice: {
    id: 'juice',
    name: 'The Juice Simulation',
    tagline: 'Fresh juice from the factory to the store shelf.',
    unit: 'cases',
    customer: 'Shoppers',
    customerIcon: '🛒',
    goods: 'juice',
    roles: [
      { name: 'Retailer', icon: '🏪', blurb: 'Runs the corner store. Sells juice to shoppers and orders cases from the Wholesaler.' },
      { name: 'Wholesaler', icon: '📦', blurb: 'Keeps a regional warehouse. Supplies retailers and orders from upstream.' },
      { name: 'Distributor', icon: '🚚', blurb: 'Moves juice between the factory and wholesalers, and orders from the Factory.' },
      { name: 'Juice Factory', icon: '🍊', blurb: 'Squeezes and bottles the juice. New batches take time to produce.' },
    ],
    roles3: [0, 1, 3], // the book's version: Retailer, Wholesaler, Factory
    terms: {
      inventory: 'Cases in stock',
      backlog: 'Backorders',
      incomingOrder: 'Incoming orders',
      incomingShipment: 'Delivery received',
      shipped: 'Shipped',
      order: 'Order from upstream',
      produce: 'Squeeze',
      holding: 'Storage cost',
      backlogCost: 'Backorder cost',
    },
  },
  healthcare: {
    id: 'healthcare',
    name: 'Healthcare Supply',
    tagline: 'Vaccine doses moving from manufacturer to pharmacy.',
    unit: 'doses',
    customer: 'Patients',
    customerIcon: '🙋',
    roles: [
      { name: 'Pharmacy', icon: '💊', blurb: 'Serves patients and orders from the Hospital Supplier.' },
      { name: 'Hospital Supplier', icon: '🏥', blurb: 'Supplies pharmacies and orders from upstream.' },
      { name: 'Distributor', icon: '🚛', blurb: 'Supplies hospital suppliers and orders from the Manufacturer.' },
      { name: 'Manufacturer', icon: '🧬', blurb: 'Manufactures doses. Production takes time.' },
    ],
    roles3: [0, 1, 3],
    terms: {
      inventory: 'Stock on hand',
      backlog: 'Unfilled orders',
      incomingOrder: 'Incoming orders',
      incomingShipment: 'Delivery received',
      shipped: 'Shipped',
      order: 'Order from upstream',
      produce: 'Manufacture',
      holding: 'Storage cost',
      backlogCost: 'Shortage cost',
    },
  },
};

const DEFAULT_TERMS = THEMES.juice.terms;

// Build the concrete theme a game uses (handles 3 vs 4 roles and custom themes).
function resolveTheme(config) {
  if (config.themeId === 'custom' && config.customTheme) {
    const c = config.customTheme;
    const names = (c.roles || []).map((r) => String(r || '').trim()).filter(Boolean).slice(0, 6);
    const icons = ['🟧', '🟩', '🟨', '🟦', '🟪', '🟥'];
    const base = {
      id: 'custom',
      name: c.name || 'Custom Chain',
      tagline: c.tagline || 'A custom value chain.',
      unit: c.unit || 'units',
      customer: c.customer || 'Customers',
      roles: names.map((n, i) => ({ name: n, icon: (c.icons && c.icons[i]) || icons[i], blurb: '' })),
      terms: { ...DEFAULT_TERMS, inventory: 'In stock', produce: 'Produce' },
    };
    if (base.roles.length < 2) base.roles = THEMES.juice.roles;
    return base;
  }
  const base = THEMES[config.themeId] || THEMES.juice;
  const roles = config.roleCount === 3 ? base.roles3.map((i) => base.roles[i]) : base.roles;
  return { ...base, roles };
}

function listThemes() {
  return Object.values(THEMES).map((t) => ({
    id: t.id, name: t.name, tagline: t.tagline, unit: t.unit,
    roles: t.roles.map((r) => r.name), roles3: t.roles3.map((i) => t.roles[i].name),
  }));
}

module.exports = { THEMES, resolveTheme, listThemes };
