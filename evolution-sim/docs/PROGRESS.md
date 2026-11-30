# Progress

## Current state
**Milestone (h), save/load, bookmarks, tour, performance: DONE** (2026-11-30). Full `npm run check`: all 21 checks passed; the browser check passed 52 of 52. Speed: 541 ticks/s at about 2,200 creatures (27x) and 230 ticks/s at about 5,400 (12x). Drawing about 4,300 creature bodies costs 3.7 ms of JavaScript per frame. **All planned milestones (a)–(h) are done.**

**Milestone (g), player tools, world events and undo: DONE** (2026-11-29). Full `npm run check`: all 20 checks passed. The browser check passed 44 of 44. Speed: 518 ticks/s at about 2,200 creatures (26x). The evolution test results are identical to (f): the tools change nothing unless used.

**Milestone (f), UI, graphs and phylogeny: DONE** (2026-11-29). Full `npm run check`: all 19 checks passed. The browser check passed 34 of 34. Speed: 545 ticks/s at about 2,200 creatures (27x).

**Milestone (e), procedural creature bodies: DONE** (2026-11-29). `npm run check`: all 18 checks pass. The browser check is 30 of 30. Creature bodies cost 1.7 ms of JavaScript per frame for about 1,000 creatures, in 11 draw calls.

**Milestone (d), full ecology and predation: DONE, with one documented departure from the spec** (2026-11-29).
- The predation evolution test asserts the **camouflage** response, which is robust.
- Armour and speed are measured and reported, not asserted: a 6-seed measurement found no reliable armour response, and prey get slower under predation (see below).

## Rollback points
These cloud sessions can push the branch but not git tags. Each milestone's commit is listed here instead. The tags exist only in the session that made them.

| Milestone | Commit | To roll back to it |
|---|---|---|
| a: terrain + biomes + plants | `8d7b4be` | `git checkout 8d7b4be` |
| b: creatures, genetics, reproduction | `5201d4e` | `git checkout 5201d4e` |
| c: selection and species | `d66999f` | `git checkout d66999f` |
| d: full ecology and predation | `420fba1` | `git checkout 420fba1` |
| e: creature bodies | `e8773bf` | `git checkout e8773bf` |
| f: analysis, family tree, graphs | `cba3812` | `git checkout cba3812` |
| g: player tools, events, undo | `da7dcfe` | `git checkout da7dcfe` |
| h: save/load, bookmarks, tour | `b0da8cc` | `git checkout b0da8cc` |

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
- **Milestone (c): selection and species**
  - **Temperature traits:**
    - preferred temperature (with pleiotropic `metab`)
    - tolerance range (upkeep ∝ range²)
    - insulation (fur upkeep; overheats in heat)
    - comfort drive
  - **Felt temperature and stress:**
    - Felt temperature = air + insulation + body-size heat retention + metabolic heat + dark-colour sun gain.
    - Stress costs energy, and above 10 °C it also costs health.
    - "Seeking a better temperature" action.
    - New death cause: heat or cold.
  - **Hybrid viability** by parents' genetic distance (1.9 → 2.6). Failed hybrids are counted and their energy is booked as lost.
  - **Species tracker:**
    - 2-means split every 300 ticks.
    - Latin binomial names with synonyms.
    - Genus changes for far-drifted lineages.
    - Extinction, and establishment in new biomes.
    - Family tree via parent ids. Event log.
  - **Population-dynamics fixes** found during testing:
    - grazing refuge
    - gradual (Weibull) ageing
    - mate calls at 2.5 × sensory range
    - breeding at 40 % reserve, bite rate 4
    - softer founder thermal pressure

    See the ARCHITECTURE change log for why each was needed.
  - **UI:**
    - Species list (click to fly there, extinct species optional).
    - Event log (click to fly there).
    - "Creature colours: by species".
    - Inspector shows species, felt temperature, comfortable range and stress cost.
    - Life panel shows species alive and failed hybrid young.
- **Verification:** `npm run check` covers:
  - type check
  - purity lint
  - 41 tests: random numbers, world, climate, plants, genetics, spatial hash, population, species, determinism, energy conservation (including "no food → no creature ever gains energy"), and **the thermal evolution test** (3 seeds, plus a same-temperature control as the drift baseline)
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

## Measured in milestone (c)
- **Thermal evolution test** (64-cell test world, 9 °C vs 25 °C, 20 days, 3 seeds):
  - The hot half ends up preferring 9.1, 7.3 and 7.4 °C warmer than the cold half.
  - The same setup at equal temperatures gives 0.7, 1.5 and 0.9 °C (chance alone). The pass threshold is mean + 3 SD = 2.5 °C.
  - Insulation is a weaker signal: more fur in the cold on 2 of 3 seeds, so it is reported but not asserted.
- **Speciation in a split world:**
  - One species was placed in a cold half and a hot half (9 °C vs 25 °C).
  - At day 60 (generation 30) the cold side split off as *Stauregella frigidus*. It prefers 11.8 °C colder and is 26 % larger, matching the real-world pattern that cold-climate animals are bigger. Nothing scripted it.
- **Normal world, seed 1, 150 days, before the stricter split rule:**
  - Several cold-adapted lineages split off near mountains and coasts. One lineage moved into desert and another into a lake.
  - Extinctions and new-biome establishment were logged.
  - Many splits were tiny (12–16 animals) and short-lived, so the rule was tightened to at least 25 members per side and a gap of at least 1.3.

- **Speed after milestone (c)** (headless, measured alone): about 850 ticks/s with about 2,250 creatures (roughly 45x), and 370 ticks/s with about 5,500. That's about 15 % slower than (b), because of the temperature system.
- **Normal world, seed 1, 150 days, final rules:**
  - Four cold-adapted species split off between days 65 and 124 (26–51 animals each).
  - Three of them went extinct and four species are alive at day 150. All the splits are cold-adapted.
  - One became established in shallow coast, another in temperate forest.

## Milestone (d): what was built
- **Traits:**
  - diet (plant ↔ meat): plant efficiency 0.62·(1−d)^1.6, meat efficiency 0.85·d^0.8, meat 4× energy per bite
  - aggression
  - armour/toxins (resistance, hurts attackers, slows the animal)
  - herding
  - fear drive
  - pigment cost on colour strength
- **Carcasses:** deaths leave carcasses that can be scavenged and rot at 1 %/s. Rotting enriches the soil, which speeds plant growth by ×0.85 to ×1.45. The ledger books rotting.
- **Hunting:**
  - Hunters spot prey by sensing range × colour camouflage (OKLab vs the biome palette) × vegetation cover. They lock onto the most conspicuous animal in view.
  - Attacks are mostly unsuccessful (logistic odds).
  - Herds dilute risk, and hunters of the same species get in each other's way.
  - Armour and toxins hurt attackers.
- **Prey:**
  - flee from hunting or close predators
  - alarm calls spread fear through the herd
  - herding instinct keeps groups together
- **UI:**
  - carcasses drawn in the world
  - Life panel: meat-eaters, attacks/kills, carcasses
  - inspector: digestion, hiddenness, fear
  - hover info: soil fertility and cover
  - the ledger lists rotting
- **Tests:**
  - **camouflage evolution passes** on 3 of 3 seeds: colour match 0.53/0.52/0.54 with predators vs 0.49/0.45/0.47 without, against a chance margin of 0.018 (×2 = 0.036)
  - energy tests updated for carcasses
  - the browser check covers carcasses and kills

## Owner decisions (2026-11-29) and outcomes
1. **Predators:** new worlds include a small group of meat-eaters.
   - 20 founders from a simple template, in groups of 4 near herds, arriving on day 8. Their traits evolve freely after that.
   - Outcome: predators persisted in **5 of 5** test worlds (40 days), cycling between 43 and 216.
   - Arriving on day 0 they died out in 2–4 of 5 worlds, because they arrived during the plant-eaters' early population dip.
2. **Armour/speed test:** investigate and keep the test strict.
   - Root causes found:
     - Prey were nearly all faster than stalking hunters.
     - Armour had too little variation and too little effect.
     - Kills were only about 10 % of deaths, so 36 days was too short.
   - Fixes: hunters sprint during chases, armour reworked, and the test runs 60 days.
   - It passed narrowly once: armour 0.229 vs 0.188, 0.230 vs 0.201, 0.223 vs 0.171, a mean gap of 0.040 against the 0.036 needed.
   - **After a small behavioural optimisation it failed again:** armour +0.029 / −0.012 / +0.011. The armour response is weak and fragile.
   - **Speed goes the other way:** prey evolve slower under predation (−0.14 / −0.03 / −0.15). Likely cause: fleeing costs energy ∝ speed², so fast animals pay more every time they run.
   - **Camouflage is robust in every run:** +0.09 / +0.06 / +0.19 in the latest.
   - Owner chose "measure it properly". 6 seeds × 60 days, with vs without predators:

     | Prey trait | Average difference | Seeds pointing up | Strength (t) |
     |---|---|---|---|
     | Camouflage | +0.109 | 6 of 6 | 4.9 |
     | Armour | +0.013 | 4 of 6 | 0.9 |
     | Speed | −0.064 | 1 of 6 | −2.35 |
     | Herding | +0.005 | 3 of 6 | 0.4 |

   - The test now asserts camouflage (strictly, every seed) and reports armour and speed.
   - **Known issue / departure from spec:** predation does not make prey faster or more armoured in this model. Candidate fix for later: a chase model with hunter stamina, so fast prey outlast hunters.

## Measured at the end of milestone (d)
- `npm run check`: **all 18 checks pass**. It takes about an hour, mostly the 60-day predation test.
- Thermal test: hot minus cold preferred temperature = 6.4 / 8.4 / 8.0 °C. Chance alone gives 2.3 / 0.6 / 0.1 °C.
- Predation test, colour match with vs without predators: 0.63 vs 0.54, 0.56 vs 0.50, 0.65 vs 0.46.
- Normal worlds (5 seeds, 40 days): the founding meat-eaters (arriving day 8) persisted in all 5, cycling between 43 and 216.
- **Speed:** about 430–550 ticks/s with about 2,200 creatures, so roughly 21–28× for the simulation alone in this workspace. That's about half of milestone (c), because of neighbour checks for prey, threats, herds and alarm calls. Optimisation is planned for milestone (h).

## Milestone (e): what was built
- `src/render/bodies.ts`: gene-built bodies from 10 instanced part meshes plus a blob LOD beyond 75 m, so 11 draw calls for all creatures.
  - Walk cycle (legs swing in pairs), tail wag, bobbing.
  - Swimmers float at the surface with legs hidden.
  - Juveniles are smaller with bigger heads.
- The render buffer now carries diet, armour, insulation, senses, swimming and adult mass (stride 15, field map `RB`).
- `gallery.html` + `src/gallery.ts`: developer page with 20 sample gene combinations, including a 5-step plant-eater → predator lineage. Screenshots are in the browser check.
- The browser check adds: a close-up of a real meat-eater (followed and selected), gallery screenshots, and the JavaScript cost of laying out creature bodies per frame.

## Milestone (f): what was built
- **Analysis drawer** (📊 button or the A key), with four tabs:
  - **Family tree:** each species is a line from founding to extinction or now, with children joined to their parent. Line thickness shows peak population; extinct species are dashed with a †. Drag to pan, scroll to zoom time, click to select.
  - **Populations:** stacked bands per species over time. Hover names a band, click selects it.
  - **Traits:** a histogram for any species (or everyone) and any trait, with the all-creature outline and mean lines.
  - **Events:** filter by kind; click an entry to fly there.
- **Species detail column:**
  - status, peak, founding day, home biome
  - ancestry chain (clickable)
  - population sparkline
  - every trait's average vs the parent species (▲▼ where they differ by more than 3 % of the trait's range)
  - buttons: fly there, show species ranges, trait histograms
- **New map views:** crowding and species ranges.
- **Bug fixed:** live-updating lists, logs and dropdowns used to swallow clicks and close open dropdowns. They now update in place.
- **Tests:**
  - unit: tree layout, population lookup, histogram counts
  - browser checks: species details, all tabs, choosing a trait, crowding and range map views

## Milestone (g): what was built
- **Tool bar** at the bottom of the screen, with five groups. A ring on the ground shows where a tool will act. While a tool is picked, the left button uses it; right-drag still moves the camera; Esc puts it down.
  - **Land:** raise, lower, flatten, mountain wall, add water, drain water. Base temperature follows the new height (same altitude rule as world generation). Lakes vs ocean, drinking-water distances, biomes and plant capacity are rebuilt at once; the terrain mesh and plant props are rebuilt on screen.
  - **Biomes:** paint any of the 7 land biomes. It sets the cells' long-term temperature and moisture offsets to the middle of that biome's range. Wetland also lowers the land (wetland only forms low down). Mountains and water are left alone.
  - **Life:** add plant-eaters (base template, new species), invasive species (exact genome copies of chosen-species members), cull (bodies become carcasses), add food (fill to capacity), remove food.
  - **Events:** ice age, warming, drought and food boom (whole world, timed, smooth ramps; several can overlap), meteor (click: crater, deaths within 30 m, dust winter) and plague (click, or "most crowded place").
  - **Climate:** global temperature (±15 °C), rainfall (±30 %), year length 4–16 days. Changing the year length keeps the season and the date continuous.
- **Undo** (owner's choice A): before each action, the session keeps an exact in-memory copy of the whole world (`src/sim/core/snapshot.ts`, about 5 ms to copy). Undo restores it, rewinding the time since. The button shows what and how far ("Undo meteor (rewinds 42 s)"). The last 5 actions are kept, and one brush drag is one action. Ctrl+Z works too.
- **Command log:** every command is recorded with its tick (`src/sim/Session.ts`). Replaying the log from the seed rebuilds the identical world (tested).
- **Plague:** a new per-creature state (ill / immune). Infection is by contact within 1.6 m, so it spreads fastest in crowds. It drains health for 25–45 s and blocks healing; survivors are immune for 4 days. New causes of death are counted: plague, meteor, removed by you. Sick animals are tinted yellow-green and the inspector says so.
- **Pin a species** (📌 in its details): every other species is dimmed on the map and in the family tree and population chart.
- **Event log:** your actions are listed too ("Your actions" filter in the Analysis drawer).
- **Bug fixed from milestone (f):** the Analysis drawer could not be closed. Its ✕ button marked it hidden, but a style rule kept it on screen. Every panel now hides properly, and the browser check now verifies that closing works.
- **Tests:**
  - 17 new automated tests: every tool and event, an exact undo, the 5-step undo limit, one-stroke-one-undo, energy booking for all tools, and the same commands giving the same world (also by replaying the log).
  - Browser check: a real click with Raise, then Undo (the ground returns exactly), a drag with Paint, every other tool once, events listed as running, a meteor clicked on the map, pinning, and the drawer really closing.

## Milestone (h): what was built
- **Save / load.** `src/sim/core/serialize.ts` is an exact binary format: one JSON description of the object graph plus the raw bytes of every typed array. Classes are stored under stable names from a registry (`src/sim/save.ts`), so the shortened names of the production build don't matter. An unregistered class makes saving fail loudly instead of saving wrongly. Files are gzip-compressed in the worker (`src/worker/compress.ts`). A world with about 1,100 creatures is 4.5 MB raw, 1.1 MB compressed, and takes about 15 ms to encode. The undo history is not saved (too large, and of little use after loading).
- **Bookmarks** (🔖 in the tool bar, or B): a compressed copy of the whole world. The last 10 are kept, saved inside save files, and marked on the Analysis timelines. "Return here" is undoable.
- **Guided tour** (❓ Tour): 10 short steps pointing at each part of the screen. It opens by itself on a first visit (remembered in the browser; not when the address names a seed, so links and the browser test start without it).
- **Performance pass:**
  - Profiled about 2,000 creatures. The time is spread out: decisions 33 %, the per-creature update 12 %, the carcass search 10–12 %, movement 8 %, neighbour search 6 %. No single line takes more than about 5 %.
  - I tried a faster carcass search that skips empty and too-distant ground. It gave identical results, but timing the old and new versions on the same queries showed no difference beyond noise (this machine's timings vary ±15 %). I removed it rather than keep extra code that buys nothing.
  - The simulation runs about 20–25x real time at 2,000 creatures and about 12x at 5,000 on this shared 4-core machine, far above the spec's 1x.
  - The browser check now measures the drawing cost with about 5,000 creatures (see the check summary).
- **Tests:** 7 new automated tests (an exact save round trip that continues identically, replaying a saved command log, refusing bad files and unknown classes, edge-case numbers and shared references, bookmarks returning and undoing, the 10-bookmark limit). Browser checks: bookmark, return and undo; save to a real file and load it back; the tour start to finish and its first-visit opening; 5,000 creatures drawn.

## After milestone (h): genetic diversity and speciation (owner's request, 2026-11-30)
The owner reported: one species dominates and rarely branches; groups placed by the player die off quickly. The owner chose to keep the starting predators but wanted prey and predators to evolve in response to each other.

**What I measured first** (3 worlds × 40 days, about 20–35 generations):
- 0 species splits in every world.
- Mating took the nearest willing adult of *any* species, so hunters bred with their prey and every new variety was blended back.
- Placed groups: random ages up to 60 % of their lifespan, and they bred with the locals.
- Predators killed only 11–305 animals per world (old age killed 8,000–11,000). Predators lived mostly on carcasses.

**What changed:**
1. **Mate recognition** (`src/sim/creatures/mating.ts`) and a new heritable trait **Mate choosiness**. Animals only accept partners that look similar enough (OKLab colour, size, diet build); both partners must accept.
2. **Second speciation route:** two groups that look different and mostly refuse each other as mates (fewer than 25 % of cross pairs accept, more than 60 % within each group) become separate species.
3. **Split threshold for genomes** lowered from 1.3 to 0.9. A well-mixed population measures at most 0.44 by chance (tested over 8 worlds and 4 population sizes), so 0.9 still needs real divergence. Regional populations measured 0.5–1.25 apart.
4. **Fixed bug:** the 2-means distance always summed one entry per gene, which broke clustering on shorter vectors.
5. **Placed groups:** young adults (15–30 % of lifespan), low genetic variation (the spec's "base template, low variation"), suited to the local climate (preferred temperature and insulation of nearby plant-eaters, or the local average), and by default their own colouring.
6. **Deaths per species by cause**, shown in the species details.

**Results:**
- **Splits:** 2–6 per world in 40 days, with 3–6 species alive at day 40 (before: 0 splits). Without predators, no splits happen: the predators' own lineages and the prey's responses to them drive most of the branching.
- **Predation:** kills rose about 3×, to 700–960 per world (predators no longer dilute themselves by mating with prey), and predators persist in all test worlds.
- **Placed groups:** placing the original starting form near locals, their genes spread widely (their family line grew to 170–570 animals), but within days they were absorbed into the local species by interbreeding. With their own colouring and suited to the local climate, in 3 worlds they died out after 12 days, after about 20 days, and were still 34 strong after 20 days. Before, all were gone within 2–10 days, their young starving.

**Tried and rejected** (measured, no improvement):
- Faster carcass rotting (3 %/s, 2 %/s): predators died out in all test worlds; they need carcasses.
- Easier attacks: fewer kills and fewer splits.

**Still not achieved:** armour and speed do not evolve *because of* predators. Prey speed rose (1.04 → 1.23–1.33) but equally in worlds without predators, and armour differs only by about 0.01. Predation is still about 7 % of deaths, too little to select for costly defences. Camouflage remains the robust anti-predator response.

## Creature designer and challenges (owner's request, 2026-11-30)
Owner's choices: challenges as the engagement feature; a designer with a point budget plus a sandbox switch; designs may have any diet.
- **Designer** (`src/ui/designer.ts`): 19 traits on sliders, a live preview drawn by the real body renderer, 5 presets. Raising a strong trait above its starting value costs points (weights in the file); budget 60; sandbox removes the limit. Releasing uses the spawn command with a `design` (`tools.ts: spawnDesign`): trait values are clamped to each trait's range and turned into genes; low variation; young adults; the species gets the player's name and `origin: 'designed'`. The budget is a rule of the designer only: in the world every trait still costs energy.
- **Challenges** (`src/ui/challenges.ts`): 9 goals computed from the species reports (each species now reports where it came from and how many biomes it is established in). They are display-only and never change the world. They count again from zero for a new or loaded world.
- **Tests:** a designed release (traits applied, name, origin, clamping, refused in water); browser checks for the budget blocking a release, releasing a design on the map, and the challenges list.

## Predators living by hunting (owner's request, 2026-11-30): attempted, not achieved
Goal: predators get most of their food from hunting instead of carcasses. Each change was measured on 3 worlds × 40 days, against worlds without predators.

**Measured at the start:** only 4–11 % of predators' meat came from their own kills.

**Kept (they help or are neutral; predators survive in every test world):**
- Spines and toxins hurt an attacker only when its bite lands (before, every missed lunge cost it 0.1 health, which made hunting nearly suicidal). Kills rose to 995–1,397 per world.
- The hunter that makes a kill starts eating it at once.
- **Parental care**, a new heritable trait: a parent within 3 m shares food with its own young until they are grown, and the young follow it. It starts at 0.3 for everyone and 0.7 for the arriving predators; predators keep it near 0.66, plant-eaters near 0.3.
- Carcasses record their age and whether they came from a kill; meat eaten is counted by source. A carrion-staleness rule exists (`CARRION_FRESH_SECONDS`) but is switched off.

**Tried and removed (each made predators die out):**
- Carcasses going stale after 10, 30 or 60 s: predators extinct in all test worlds, with and without each change below.
- Chase commitment (a hunter keeps after the same prey): adults hunted far better (19 % of their time instead of 7 %, chases 7.6 s instead of 1.9 s, 81 % reaching the prey), but predators boomed and then their young starved (young predators are small and weak hunters): extinct in all 9 test worlds, and in 2 of 3 even with parental care.
- Judging a hunt by whole-chase success: no effect.

**Why it fails:** an adult predator (1.4 kg) burns about 1.3 eu/s, about one whole prey (≈70 eu) per day, so it needs roughly one kill a day; without commitment they manage about 0.5, and with commitment the population overshoots and crashes. Making predators live by hunting probably needs a different balance of body costs and prey energy, which would change the whole ecosystem. That is a larger redesign than this round.

## What is not done, or differs from the spec (all milestones)
- **Predation and evolution:** under predation only camouflage evolves reliably. Armour shows no reliable response and prey tend to get slower. The test asserts camouflage only; armour and speed are measured and reported (decided with the owner in milestone d).
- **Predators are seeded:** worlds start with a small group of simple meat-eaters (owner's decision); carnivory did not evolve from plant-eaters alone in practical time.
- **Undo history in files:** save files don't contain the undo history. Bookmarks and the command log are saved.
- **Frame rate:** the real frame rate can't be measured here (no graphics card). Only JavaScript cost per frame is measured. Check the fps counter on a real computer.
- **Git tags:** milestone tags couldn't be pushed (the git proxy refuses tags), so rollback points are commit hashes, listed above.

## Known issues / notes
- Wetlands are a thin strip on most maps (about 1–3 % of the map). That's acceptable, but they might deserve more room once wetland creatures matter.
- The plant "Food" % in the biome table can exceed 100 % in wet years. That's by design: it's measured against a normal year.
- Tundra holds very little food (as intended), so few creatures may live there until something adapts.
- With no predators, body size shrinks over time in warm places. Cold places now favour bigger bodies (heat retention), and predation in (d) is the other counter-pressure.
- The cold north (tundra, boreal) is still rarely colonised: plants grow slowly there and founders prefer 15 °C. Cold-adapted lineages do appear over time.
- The evolution test takes about 75 s, so `npm run check` now takes several minutes.
- Colour is neutral until milestone (d), so it only drifts.
- In the test browser, frame rate is software-rendered (about 3 fps) and says nothing about real hardware. The owner reports their laptop runs fine at 100x.

## Where to resume
All planned milestones are built. Possible next steps: more biomes or traits (see the README's how-to sections), more world events, or balancing work on predation (armour and speed).

Where things are:
- Undo uses in-memory copies (`core/snapshot.ts`); save files and bookmarks use `core/serialize.ts` with the class registry in `save.ts`. A new simulation class must be added to `SAVE_CLASSES`.
- UI panels: `src/ui/`.

Key files:
- `src/sim/traits/traits.ts` (registry)
- `src/sim/creatures/population.ts` (the per-tick loop)
- `src/sim/behavior/behavior.ts` (decisions)
- `src/sim/Simulation.ts`
