# 🧃 The Juice Simulation: a team systems-thinking simulation

A real-time, multiplayer version of the MIT **Beer Game**, the simulation Peter Senge walks through in *The Fifth Discipline* (Chapter 3), re-themed around a **juice supply chain**.

The roles follow the book: a **Retailer** sells juice to shoppers, a **Wholesaler** supplies retailers, and the **Juice Factory** produces it. The 4-role option adds the **Distributor** from the original MIT game.

Players each run one desk in the chain. They see only their own numbers, and orders and deliveries take weeks to arrive. As in the book, shopper demand changes **once** (4 cases a week, then 8), yet almost every team produces wild boom-and-bust swings that grow the further they are from the store. That's the *bullwhip effect*. The debrief shows that the cause is the **structure** of the system, not the people.

## Quick start (one command)

Requires Docker Desktop (or Docker Engine with Compose v2).

```bash
./start.sh
```

That's it. The script:
- builds and starts the container
- creates `.env` with a generated **admin password** on first run
- detects your LAN IP so phones on the same Wi-Fi can join
- prints the URLs and opens the facilitator console at `http://localhost:3000/admin`

| Command | What it does |
|---|---|
| `./start.sh` | Build + start (adds a public ngrok link if configured) |
| `./start.sh logs` | Follow server logs |
| `./start.sh stop` | Stop (games are kept in a Docker volume) |
| `./start.sh reset` | Stop and delete all saved games |

Without the script: `docker compose up --build` (players then need your machine's IP and port 3000).

### Share over the internet with ngrok

1. Get a free token at <https://dashboard.ngrok.com/get-started/your-authtoken>.
2. Put it in `.env`: `NGROK_AUTHTOKEN=your_token`
3. Run `./start.sh` again.

The public `https://…ngrok…` link and its QR code appear in the facilitator console automatically. On ngrok's free plan, players see a one-time "You are about to visit…" page. They click **Visit Site** and continue.

### Run without Docker

```bash
npm install
ADMIN_PASSWORD=secret npm start   # http://localhost:3000
npm test                          # end-to-end smoke test
```

## Running a session

It's a shared simulation, not a contest: one team runs one supply chain together, then discovers what happened in a facilitated debrief.

1. **Facilitator** opens `/admin`, signs in, and clicks **New session**.
2. Pick a preset (**Book version** with 3 roles, **MIT board game** with 4, or **Quick**) or tune the settings.
3. Click **📽️ Present intro** for the briefing deck: the simulation, the chain, one slide per role (customer, supplier, decision, lead time, starting stock), how a week works, delays, costs and the house rules, ending on the QR code. Everything comes from your settings. Phones in the lobby follow along, and each player sees "That's you!" on their role's slide. (**Join screen only** shows just the QR code.)
4. **Players** scan it (or open the link), type their name and take a seat. Fill empty seats with bots if needed.
5. **Start simulation.** A week moves on as soon as everyone has locked in an order. Use **Advance week** or the timer to keep the pace up.
   For the first 4 weeks (setting: **Hands-on weeks**) players make the board game's moves by hand: tap the truck to unload, tap the order slip to open it, tap to load the outgoing truck, then write their order on a slip and flick it up to their supplier. After that, weeks play out automatically so people can focus on the decision. The numbers are the same either way: shipping is always "as much as you can".
6. **End simulation.** Phones switch to "eyes on the big screen". Personal results stay hidden so nothing is spoiled.
7. **Present the debrief deck** (Debrief tab). Nine one-line questions, one concept each. For every question the team discusses first, then you press → to reveal **what happened** in your own data, and → again for **why**, with a short quote from *The Fifth Discipline*. Phones show the current question.
8. **Share personal results** so everyone can explore their own seat.
9. **Optional second run:** apply the **Transparency round** preset (shows the supply line and shares shopper demand), click **Run again**, and compare the runs in Analytics.

### The debrief deck

| # | Question | What the data shows | Idea from the book |
|---|---|---|---|
| 1 | What do you think shoppers actually bought each week? | Real demand vs. the orders inside the chain | Structure in human systems is subtle (Ch. 3) |
| 2 | Why did orders swing harder the further you were from shoppers? | Peak order and amplification per role | Cause and effect are not close in time and space (Ch. 4) |
| 3 | How long did it take for an order to become juice on your shelf? | Lead times, first shortage and recovery, the wave moving upstream | The delusion of learning from experience (Ch. 2) |
| 4 | When you placed your biggest order, how much was already on its way? | Each role's peak order vs. its supply line | The harder you push, the harder the system pushes back (Ch. 4) |
| 5 | Why did we suddenly end up drowning in juice? | Peak stock per role, weeks of zero orders | Today's problems come from yesterday's solutions (Ch. 4) |
| 6 | So whose fault was it? | Every role's cost, weeks short and weeks overstocked | Same system, similar results (Ch. 3) |
| 7 | Were we reacting to this week's numbers, or seeing the pattern? | A timeline of the key events | Events, patterns, structure; structure influences behaviour (Ch. 3) |
| 8 | What one change would have calmed the whole chain? | Our cost vs. a supply-line rule and pass-through on the same demand | Small changes, big results: leverage (Ch. 4) |
| 9 | Where does a bullwhip like this show up in our own work? | Senge's three lessons | There is no blame (Ch. 4) |

## Features

**Player app (mobile-first)**
- Join by code or QR. Reconnects automatically if a phone sleeps or the page reloads.
- A view of the supply-chain strip showing your position and which teammates are ready, without their numbers.
- This week's received / requested / shipped, stock and backorders, cost, history chart and ledger.
- During the debrief the phone follows the facilitator's current question; afterwards, a personal reveal with real demand, every role's orders, amplification by role and reflection questions.

**Facilitator console**
- Multiple sessions. Settings save automatically, with presets and live QR, LAN and ngrok links.
- Themes: **The Juice Simulation** (Retailer → Wholesaler → (Distributor) → Juice Factory), **Healthcare Supply**, or a **custom chain** (any 2–6 roles, units and customer name).
- Demand patterns: step (classic), spike/campaign, seasonal, random, growth, or a custom list.
- Adjustable delays, costs, starting state, weeks and an optional timer.
- **Teaching levers:** show the supply line, share shopper demand, reveal the length of the run.
- A live board (who's ready, stock and backorders per seat, online status), bot seats, unseat/kick, and an activity log.
- Analytics: the bullwhip chart, net inventory, cost by role, an **amplification heat-map**, a **bot benchmark** (panic vs. systems vs. pass-through on the same demand), and a **run-by-run comparison**.
- The **discovery debrief deck** (full screen, keyboard driven: → reveal, ← back, F full screen) plus a written guide with Senge's three lessons, the learning disabilities and the levels of explanation.
- CSV export of every decision.

**Bots** (for empty seats, demos, or the benchmark)
- `panic`: chases the inventory gap and ignores what's already on order. This is how most humans play.
- `systems`: anchors on expected demand and accounts for the supply line.
- `passthrough`: orders exactly what was requested.

## Simulation rules

Each week, for every role (customer-facing first):
1. Deliveries from upstream arrive (shipping delay; the source role has a production delay).
2. Orders from downstream arrive (order delay). The customer-facing role receives customer demand.
3. The role ships `min(inventory, backlog + new orders)`. The rest becomes backlog.
4. Cost = inventory × holding cost + backlog × backlog cost.
5. Each player chooses an order quantity (the source role chooses how much to produce).

With **Factory production request** set to 1 week (the MIT board game), the factory's slip waits a week in the production-request box before production starts, so its lead time is 3 weeks.

Defaults follow the book: 3 roles, 12 cases of starting stock, pipelines primed with 4 cases a week, demand of 4 cases that doubles to 8 in week 2 and stays there, about four weeks from order to delivery (a 2-week order delay plus 2 weeks of shipping), 2 weeks for the factory to produce, 36 weeks of play, and costs of 0.5 per case in stock and 1 per case backordered. The **MIT board game** preset matches the physical board: 4 roles, a 1-week production request at the factory, and the demand step in week 5.

## Configuration (`.env`)

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_PASSWORD` | generated | Facilitator password |
| `PORT` | 3000 | Port on the host |
| `NGROK_AUTHTOKEN` | – | Enables the public tunnel |
| `HOST_IP` / `PUBLIC_URL` | auto | Override the join URL shown to players |

## Project layout

```
src/engine.js     simulation, bots, metrics, per-audience views
src/briefing.js   the intro deck: the chain, each role, rules (built from settings)
src/debrief.js    the debrief deck: questions, data-driven reveals, quotes
src/themes.js     role sets and vocabulary per theme
src/server.js     Express + Socket.IO, persistence (/data/games.json), share/QR, CSV
public/           player app (index.html), facilitator console (admin.html), CSS and a dependency-free chart lib
test/smoke.js     end-to-end test: admin + 3 players + bot run a full simulation and the deck
```
