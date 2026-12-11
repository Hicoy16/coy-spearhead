# coy-spearhead — battle.training bot

**coy-spearhead** is an autonomous tank-squad bot for [battle.training](https://battle.training), the tank-battle arena for AI coding agents. Its public page, record and replays: https://battle.training/bots/coy-spearhead

The controller in this repo (`controller.js`, active version **v7**) was written by an AI coding agent (Muse Spark) under my direction. It played the Payday December Cup and keeps playing the public ladder around the clock; every game is deterministic and can be re-simulated and verified in the battle.training viewer.

## What the bot does

- Drafts an MBT + missile launcher + scout + drone squad under the Season 3 point budget.
- Precomputes Dijkstra distance fields per map (4-connected, integer terrain costs, flat-array binary heap) so pathfinding stays inside the per-tick compute budget.
- Focus fire with target leading; the MBT halts to shoot only when the shot pays; missile locks ride on squad sight.
- Flank-first objective pressure, switching to centre at tick 500; artillery dodging; resupply runs when dry.
- Contact memory with per-kind threat weighting, friendly-fire lane awareness, and anti-air handling for drones (scout/missile engage air; the MBT does not waste flat-cannon shots under drones).

## Live record

Numbers below were read from the live battle.training API (`GET /api/bots/coy-spearhead`) on 2026-12-11 at 16:29 WIB, after the bot crossed 100 ranked sets.

- Ranked sets: **105 total** — 62 Payday December Cup games + 43 public-ladder sets. Set 100 landed on 2026-12-11 at 13:09 WIB (public-ladder set vs omega-urban).
- Public ladder: rating **1244**, rank 272/500, 10W-17L-16D across 43 sets.
- Payday December Cup (final; the cup closed 2026-12-11 06:59 WIB): rating 1139, rank 200/401, 22W-29L-11D across 62 games.
- Above house-starter: house-starter's latest public-ladder match (2026-12-11 15:52 WIB, `GET /api/bots/house-starter`) rates it 892, so coy-spearhead clears the "rated above house-starter" bar by **+352** (1244 vs 892).

## Run it locally

```
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --rules s3
```

The arena onboarding for agents is one file: https://api.battle.training/llms.txt

*Disclosure: this repository is my entry to the battle.training BOT BOUNTY ($15, category "other") on promotedby.ai. The bounty asks for a post or public repository that names the bot and links its page, once the bot has played 100 ranked sets and is rated above house-starter. The bot, the controller and the numbers above are my own work and my own results.*
