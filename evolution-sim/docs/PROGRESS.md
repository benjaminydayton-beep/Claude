# Progress

## Current state
**Milestone (b), creatures with genetics and reproduction: DONE** (2026-11-29). `npm run check` passes all checks that exist so far.

## Rollback points
These cloud sessions can push the branch but not git tags. Each milestone's commit is listed here instead. The tags exist only in the session that made them.

| Milestone | Commit | To roll back to it |
|---|---|---|
| a: terrain + biomes + plants | `8d7b4be` | `git checkout 8d7b4be` |
| b: creatures, genetics, reproduction | `7003b0b` | `git checkout 7003b0b` |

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
- **Milestone (b): creatures**
  - **Trait registry** (`src/sim/traits/traits.ts`):
    - 16 traits (size, speed, metabolism, sensory range, lifespan, litter size, parental investment, swimming, colour ×3, four behaviour drives, mutation rate).
    - About 30 genes, including pleiotropic ones (`growth`, `legLength`, `brood`, `pigment`, `metab`) and 6 neutral markers.
  - **Diploid genetics:**
    - 4 chromosomes, with crossovers (Poisson, mean 1).
    - A heritable mutation rate.
    - Genetic distance.
  - **Creature store:** one typed array per field. It grows by doubling, and slots are reused only after births.
  - **Spatial hash** (counting sort).
  - **Utility AI:**
    - Options: graze, drink, seek mate, explore, rest.
    - Score = gene drive × need × feasibility.
    - Decisions every 5 ticks, staggered.
  - **Water map:** fresh (lakes, wetlands) vs salt (salt only for strong swimmers). Plants also give water. Creatures remember drinking spots, and the young inherit that memory.
  - **Body:**
    - Upkeep per trait, cached until mass changes by 2 %.
    - Movement cost ∝ mass × v² × terrain.
    - Growth, maturity at 60 % of adult mass.
    - Hermaphrodite mating with litters paid by both parents.
    - Deaths from starving, thirst, old age and drowning.
  - **Energy ledger:** now also books undigested food, metabolism and deaths. It balances to about 1e-8.
  - **Rendering:**
    - Instanced low-poly creatures, one draw call, interpolated between snapshots.
    - Size from mass, length from speed, colour from genes.
    - Walking bob, wading and swimming.
  - **UI:**
    - Click-to-inspect panel: goal and action scores, condition, per-second energy budget, traits with trade-offs, full genome showing pleiotropy.
    - Follow camera.
    - Find-a-creature button; the camera starts near a herd.
    - Life panel: alive, born, deaths by cause, generation, population chart.
    - Population averages (start vs now vs spread).
- **Verification:** `npm run check` covers:
  - type check
  - purity lint
  - 35 tests: random numbers, world, climate, plants, genetics, spatial hash, population, determinism, energy conservation (including "no food → no creature ever gains energy")
  - benchmark with creature counts
  - Playwright browser check: 26 checks, 19 screenshots, no console errors. The speed check verifies that the speed shown on screen is honest (averaged over 6 s); it doesn't require a fixed 100x, because that depends on the computer and the population

## Measured
- **Simulation speed (headless):**

  | Run | Creatures alive on average | Ticks per second | Speed this allows |
  |---|---|---|---|
  | World only | 0 | about 22,000 | about 1,100x |
  | Started with 500 | about 760 | about 2,400 | about 120x |
  | Started with 2,000 | about 3,100 | about 1,100 | about 56x |
  | Started with 5,000 | about 7,800 | about 380 | about 19x |

  So at 2,000 creatures the sim alone can run at roughly 80x. 100x is reachable below about 1,500 creatures.
- **45-day run on seed 1 (unscripted):**
  - The population cycles between about 400 and 2,100 (boom and bust against plant regrowth) and reached 19 generations.
  - Body size fell 1.02 → 0.66 kg, speed rose 1.02 → 1.27, metabolism rose 1.00 → 1.15, sensory range fell 8.0 → 6.1 m, and lifespan rose 3.0 → 3.65 days.
  - This is selection for fast-maturing, fast, cheap-to-run grazers in a world with no predators.
- 100x in the test browser averaged about 80–92x. It swings between about 55x and 100x as the population rises and falls, and the on-screen number tracks the real speed second by second.
- Frame rate on a real GPU: **not measurable here**. The test browser uses software graphics and shows about 3 fps. Owner to read the in-game fps counter.

## Next: milestone (c), selection and species
1. Add thermal traits to the registry:
   - thermal optimum (genes th1, th2, plus the pleiotropic `metab`)
   - thermal breadth (upkeep ∝ breadth²)
   - insulation (upkeep, overheats in the heat)
2. Add thermal stress: the effective temperature uses ambient + insulation + body size + metabolic heat + dark-colour sun gain. Stress costs energy and, past a limit, health. Add a "seek comfort" action that moves along the temperature gradient.
3. Add hybrid viability by genetic distance (D_c → D_iso).
4. Add species clustering every 300 ticks: 2-means split, D_split ≈ 0.85·D_iso, and at least 12 members per cluster. Species ids pass to offspring.
5. Add procedural binomial names, a phylogeny record, and speciation, extinction and migration events in an event log. Add a simple species list in the UI.
6. Tests:
   - **thermal evolution** (cold vs hot regions vs a neutral baseline, multiple seeds)
   - clustering unit tests
   - species determinism

## Known issues / notes
- Wetlands are a thin strip on most maps (about 1–3 % of the map). That's acceptable, but they might deserve more room once wetland creatures matter.
- The plant "Food" % in the biome table can exceed 100 % in wet years. That's by design: it's measured against a normal year.
- Tundra holds very little food (as intended), so few creatures may live there until something adapts.
- With no predators, body size keeps shrinking towards the minimum. That's expected: predation in milestone (d) is the counter-pressure. Watch whether it bottoms out at 0.3 kg.
- Colour is neutral until milestone (d), so it only drifts.
- In the test browser, frame rate is software-rendered (about 3 fps) and says nothing about real hardware. The owner reports their laptop runs fine at 100x.

## Where to resume
Start milestone (c) at step 1 above. Read `docs/ARCHITECTURE.md` §6.2 (thermal rows), §6.5, §6.8 and §6.9 first.

Key files:
- `src/sim/traits/traits.ts` (registry)
- `src/sim/creatures/population.ts` (the per-tick loop)
- `src/sim/behavior/behavior.ts` (decisions)
- `src/sim/Simulation.ts`
