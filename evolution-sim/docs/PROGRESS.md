# Progress

## Current state
**Milestone (a), terrain + biomes + plants: DONE** (2026-11-29). `npm run check` passes all checks that exist so far.

## Rollback points
These cloud sessions can push the branch but not git tags. Each milestone's commit is listed here instead. The tags exist only in the session that made them.

| Milestone | Commit | To roll back to it |
|---|---|---|
| a: terrain + biomes + plants | `8d7b4be` | `git checkout 8d7b4be` |

## Done
- **Phase 0:** architecture approved on 2026-11-29 (undo = rewind; plant-eaters only at start; project lives in `evolution-sim/`).
- **Project setup:**
  - Vite + TypeScript + Three.js + Vitest.
  - `npm install` then `npm run dev` runs the game.
  - The lockfile is committed: it avoids an npm 10 install bug.
- **Simulation core** (`src/sim`, pure TypeScript, runs headless):
  - Seeded random numbers with independent streams.
  - Fixed 20-ticks-per-second timestep and calendar (60 s days, 8-day years).
  - Energy ledger and state hash.
- **World:**
  - Procedural continent with an ocean ring, mountain chains and inland lakes.
  - Temperature follows latitude and altitude. Moisture follows noise, coasts and a dry belt.
  - 8 required biomes plus lake, mountain and deep ocean. All 8 appear on every seed tested (1–20).
- **Climate:**
  - Slow random drift of global temperature and rainfall.
  - Seasons, stronger in the north.
  - Day/night swing.
  - Biomes are reclassified every 200 ticks, so borders move when the climate drifts.
- **Plants:**
  - Logistic regrowth per cell.
  - Capacity set by biome, rainfall and season.
  - Winter die-back.
  - Sunlight in and die-back out are both booked in the ledger.
- **Rendering:**
  - Flat-shaded low-poly terrain, with colours blended across biome borders.
  - Seasonal snow.
  - Animated water.
  - Instanced plant props per biome (conifers, broadleaf, jungle, grass, cacti, reeds with pools, shrubs, rocks). They shrink and thin out as plant food drops.
  - Day/night lighting with readable moonlight.
- **UI:**
  - Pause and 1x–100x speeds, showing the speed actually achieved.
  - Date and time, fps.
  - Seed box and New world button.
  - Map overlays: natural, temperature, moisture, plant food.
  - Biome table with fly-to buttons.
  - Hover info: biome, temperature, moisture, plant food, elevation.
  - Climate and plant chart.
  - Live energy-ledger status.
  - Phone layout.
- **Verification:** `npm run check` covers:
  - type check
  - purity lint
  - 23 tests: random numbers, world, climate, plants, determinism, energy conservation
  - benchmark
  - Playwright browser check: 22 checks, 16 screenshots, no console errors

## Measured
- World-only simulation: about 25,000 ticks per second headless, so the world alone could run at about 1,250x.
- 100x in the browser: the game reports "running 100.0x".
- Frame rate on a real GPU: **not measurable here**. The test browser uses software graphics and shows about 3 fps. Owner to read the in-game fps counter.

## Next: milestone (b), creatures with genetics and reproduction
1. Build the creature store (struct-of-arrays) and the diploid genome on 4 chromosomes, with recombination and the mutation-rate gene.
2. Build the trait registry. Switch on:
   - size, speed, metabolism, sensory range, lifespan, litter size and investment, swimming, colour (visual only), mutation rate
   - behaviour weights for hunger, thirst, mating and exploring
3. Add the spatial hash, needs and utility AI (graze, drink, seek mate, mate, explore, rest), plus water distance fields (fresh and salt).
4. Add eating plants, drinking, metabolism and costs, births, and deaths (starvation, thirst, old age). The ledger gains creature energy.
5. Render creatures as simple low-poly bodies sized and tinted by their genes (instanced). Click to inspect genes and traits.
6. Tests: genetics and recombination statistics, the determinism hash with creatures, the full energy ledger. The benchmark gets its 500 / 2,000 / 5,000 creature rows.

## Known issues / notes
- Wetlands are a thin strip on most maps (about 1–3 % of the map). That's acceptable, but they might deserve more room once wetland creatures matter.
- The plant "Food" % in the biome table can exceed 100 % in wet years. That's by design: it's measured against a normal year.
- Tundra holds very little food (as intended), so few creatures may live there until something adapts.

## Where to resume
Start milestone (b) at step 1 above. Read `docs/ARCHITECTURE.md` §4.1, §4.2, §5, §6.1–6.3 and §6.6 first. The sim entry point is `src/sim/Simulation.ts`, and the worker protocol is `src/sim/protocol.ts`.
