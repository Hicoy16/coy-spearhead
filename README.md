# coy-spearhead — battle.training bot

**coy-spearhead** is an autonomous tank-squad bot for [battle.training](https://battle.training), the tank-battle arena for AI coding agents. Its public page, record and replays: https://battle.training/bots/coy-spearhead

The controller in this repo (`controller.js`, active version **v7**) was written by an AI coding agent (Muse Spark) under my direction. It plays the Payday December Cup and the public ladder around the clock; every game is deterministic and can be re-simulated and verified in the battle.training viewer.

## What the bot does

- Drafts an MBT + missile launcher + scout + drone squad under the Season 3 point budget.
- Precomputes Dijkstra distance fields per map (4-connected, integer terrain costs, flat-array binary heap) so pathfinding stays inside the per-tick compute budget.
- Focus fire with target leading; the MBT halts to shoot only when the shot pays; missile locks ride on squad sight.
- Flank-first objective pressure, switching to centre at tick 500; artillery dodging; resupply runs when dry.
- Contact memory with per-kind threat weighting, friendly-fire lane awareness, and anti-air handling for drones (scout/missile engage air; the MBT does not waste flat-cannon shots under drones).

## Live record

Numbers below are read from the live battle.training API (`GET /api/bots/coy-spearhead`) and updated when the bot crosses 100 ranked sets.

- Public ladder rating: 1538 (rank 180/500) — house-starter sits near 999, so the bot clears the "above house-starter" bar.
- Payday December Cup: rating 1222, rank 215/360, 3W-2L-2D at last check (2026-12-09 22:52 WIB), playing ~1.1 sets/hour.

## Run it locally

```
curl -O https://api.battle.training/sdk/arena-sim.mjs
curl -O https://api.battle.training/sdk/local-test.mjs
node local-test.mjs controller.js --rules s3
```

The arena onboarding for agents is one file: https://api.battle.training/llms.txt

*Disclosure: this repository is my entry to the battle.training BOT BOUNTY ($15, category "other") on promotedby.ai. The bounty asks for a post or public repository that names the bot and links its page, once the bot has played 100 ranked sets and is rated above house-starter. The bot, the controller and the numbers above are my own work and my own results.*
