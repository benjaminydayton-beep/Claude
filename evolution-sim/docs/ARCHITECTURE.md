# Architecture: Low-Poly Evolution Simulator

**Status:** Phase 0 draft, **awaiting approval**. No game code has been written yet.
**Last updated:** 2026-11-29

---

## 0. Plain-English summary

**What it is.** A 3D low-poly world, about 256 × 256 metres of game space. It has 8 biomes plus mountains and deep ocean. Plants grow back after being eaten. Creatures live, eat, mate and die. Each creature carries a list of about 45 numbers, its genes, and its body and behaviour are calculated from those numbers. Children get a shuffled mix of both parents' genes, plus small random changes. Nothing in the code ever says "make desert animals tougher". Creatures that suit their surroundings simply have more children, so their genes spread.

**How it's split up.**
- **The simulation** runs in its own background thread, the "worker", so heavy maths never makes the picture stutter. It's plain TypeScript and never touches graphics. That means I can also run it with no screen at all, which is how the automated tests work.
- **The renderer** (Three.js) draws whatever the simulation reports.
- **The UI** (panels, graphs, tools) sends your actions to the simulation as small "commands".

**Why it can be trusted.**
- Every random number comes from one seeded generator, so the same seed always replays the same history.
- An energy ledger checks that no creature or plant creates energy from nothing.
- The most important tests put identical creatures into a cold region and a hot region with no screen running. They then check that the populations evolve apart in the right direction, by clearly more than random chance would explain. If those tests fail, the game is broken, however good it looks.

**How it gets built.** In 8 stages, (a) to (h). Each stage ends playable, tested, saved in git and tagged so you can roll back.

**What I need from you:** see §12. There are five decisions there.

---

## 1. Big picture

```
┌──────────────── Main thread (browser tab) ─────────────────┐      ┌────────── Web Worker ───────────┐
│                                                             │      │                                 │
│  UI (DOM panels, charts, tools) ── commands ───────────────────────▶│  Simulation (pure TypeScript)   │
│        ▲                                                    │      │   fixed timestep, seeded RNG    │
│        │ stats, species, events, inspect results            │◀─────────  snapshots + reports        │
│  Renderer (Three.js) ◀── creature positions each frame ─────│      │                                 │
└─────────────────────────────────────────────────────────────┘      └─────────────────────────────────┘

Headless (Node, Vitest): tests import the same Simulation class directly, with no worker, no DOM, no Three.js.
```

**Hard rule:** nothing under `src/sim/` may import `three`, touch the DOM or `window`, or use `Math.random()` or `Date.now()`. A lint check in `npm run check` enforces this.

---

## 2. Folder layout

```
evolution-sim/
  package.json            npm install, npm run dev, npm run check
  index.html
  src/
    sim/                  ← PURE TS. Runs in the worker AND in Node.
      core/               rng.ts, clock.ts, hash.ts, config.ts, ledger.ts
      genetics/           genome layout, gametes/recombination, mutation, distance
      traits/             trait registry (data) + expression + cost functions
      world/              terrain gen, noise, biomes table, climate, water distance
      ecology/            plants, corpses, soil, energy flows, digestion
      creatures/          CreatureStore (struct-of-arrays), spawn/kill
      behavior/           needs, action registry (utility AI), perception
      spatial/            uniform spatial hash
      species/            clustering, phylogeny, naming, event detection
      tools/              player commands, world events (ice age…), undo stack
      persistence/        serialize / deserialize full sim state (bytes only)
      stats/              population & trait history sampling
      Simulation.ts       the one public entry point
      protocol.ts         message types shared with the main thread
    worker/               sim.worker.ts: thin wrapper (receives commands, posts snapshots)
    render/               Three.js scene, terrain mesh, water, plants, creature parts, LOD, day/night
    ui/                   panels, inspector, species browser, phylo tree, charts, tools, tutorial
    main.ts
  tests/
    unit/                 genetics, recombination, clustering, ledger, spatial hash, rng
    determinism/          same seed → same hash
    evolution/            cold vs hot, camouflage, predation (headless, the key tests)
    energy/               conservation over long runs
  bench/                  headless ticks/sec at 500 / 2,000 / 5,000
  e2e/                    Playwright: screenshots, console-error check, tool smoke tests
  scripts/check.ts        runs everything, prints the plain-English pass/fail summary
  docs/ARCHITECTURE.md  docs/PROGRESS.md  README.md
```

---

## 3. Time, determinism, randomness

| Item | Value (initial, tunable) |
|---|---|
| Tick length | 0.05 sim-seconds (20 ticks per sim-second) |
| 1x speed | 20 ticks per real second |
| 100x speed | 2,000 ticks per real second (see §8: may not be reachable at high populations) |
| Day | 60 sim-seconds = 1,200 ticks |
| Year (seasons) | 8 days by default; the season-speed slider changes it |
| Typical lifespan | 2 to 6 days; a generation is roughly 1.5 to 2 days |

- **Fixed timestep.** The simulation always advances in whole ticks. Rendering runs at whatever the frame rate is and smoothly interpolates positions between the last two snapshots.
- **One seed.** A world seed (a number, or text that gets hashed) creates one root generator, `sfc32`. Each subsystem gets its own stream split off from that root, such as world generation, mutation or behaviour. All streams come from the one seed, so the same seed gives the same result. Splitting also means a change in one subsystem's random draws doesn't reshuffle every other subsystem's, which keeps tests stable while I tune.
- **Player commands** are stamped with the tick they apply on and kept in a command log. Replaying seed plus command log reproduces a session exactly.
- **Fixed iteration order.** Creatures are always processed in slot order. Births and deaths are queued and applied at fixed points in the tick.
- **State hash.** FNV-1a over every state array plus the RNG states. The determinism test compares hashes.
- **Honest caveat.** Functions like `Math.exp` and `Math.sin` can differ in their last decimal place between browser engines. Determinism is guaranteed on the same engine: Node and Chrome both use V8. A Firefox run of the same seed may slowly drift apart from a Chrome run. This doesn't affect gameplay, tests or save files.

---

## 4. Data model

### 4.1 Creatures: `CreatureStore` (struct-of-arrays)

Creatures aren't objects. Each field is one typed array indexed by slot number, which is what makes 2,000 to 5,000 creatures fast. Default capacity is 8,192 slots, and it grows if needed.

| Field | Type | Meaning |
|---|---|---|
| `alive` | Uint8 | 0/1 |
| `id` | Uint32 | unique forever (slots get reused, ids never do) |
| `x, y, z` | Float32 | position (z follows the terrain, or the water surface) |
| `vx, vy`, `heading` | Float32 | velocity, facing |
| `energy` | Float32 | energy reserve, in energy units (eu) |
| `bodyEnergy` | Float32 | energy locked in body tissue (grows with age up to adult mass) |
| `hydration` | Float32 | 0–1 |
| `health` | Float32 | 0–1. Lowered by fights, poison, heat/cold damage, drowning and plague |
| `age`, `birthTick` | Uint32 | |
| `matingCooldown` | Uint16 | ticks until it can breed again |
| `action`, `targetId`, `actionTimer` | Uint8 / Int32 / Uint16 | current goal (shown in the inspector) |
| `speciesId` | Int32 | assigned by clustering (§6.9) |
| `parentA, parentB`, `generation` | Uint32 | lineage |
| `infected` | Uint16 | plague timer (0 = healthy) |
| `genome` | Float32[capacity × 2 × L] | two copies (alleles) per gene; L ≈ 45 genes |
| `traits` | Float32[capacity × T] | traits calculated once at birth from the genome; T ≈ 24 |

Traits are fixed for an individual's life. Juveniles scale up from birth size to adult size as `bodyEnergy` grows.

### 4.2 Genome

- **Diploid.** Each gene has two alleles, one from each parent. An allele is an unbounded real number centred on 0. A gene's value is the average of its two alleles (additive, no dominance). Diploidy hides variation that selection can later use, as it does in real populations.
- **4 chromosomes.** Genes are laid out in a fixed order, so genes near each other tend to be inherited together (linkage).
- **Gene groups:** body and physiology genes, colour genes, behaviour-weight genes, one mutation-rate gene, and **6 neutral marker genes**. The markers affect no trait. They drift randomly and act as a molecular clock, so populations kept apart by mountains slowly become genetically distinct even when selection on them is identical.

### 4.3 World grids (128 × 128 cells, 2 m per cell)

| Grid | Type | Meaning |
|---|---|---|
| `elevation` | Float32 | −1 to 1. Sea level is 0 |
| `waterDepth` | Float32 | >0 for ocean or lake |
| `waterDistance` | Uint8 | cells to the nearest drinkable water (updated when the terrain changes) |
| `baseTemp`, `baseMoist` | Float32 | from world generation (latitude, elevation, noise) |
| `tempOffset`, `moistOffset` | Float32 | local changes from biome painting and meteor craters |
| `temperature`, `moisture` | Float32 | current values = base + offsets + global climate + season + events |
| `biome` | Uint8 | reclassified from temperature, moisture and elevation every 200 ticks |
| `plant` | Float32 | edible plant biomass (eu) |
| `soil` | Float32 | nutrient level (raises plant growth rate) |

Temperature is in °C. Moisture runs 0 to 1.

### 4.4 Corpses
A pool of up to 4,096 corpses, each with x, y and energy. Carnivores and scavengers can eat them. They decay over time (§6.3).

### 4.5 Species records
```ts
interface SpeciesRecord {
  id: number; name: string; parentId: number | null;
  foundedTick: number; extinctTick: number | null;
  centroid: Float32Array;          // mean genome when it was last clustered
  population: number; peakPopulation: number;
  traitMeans: Float32Array;        // current
  history: { tick: number; pop: number; traitMeans: Float32Array }[];  // sampled
  homeBiome: number;               // the biome most of its members live in
}
```

### 4.6 Logs and stats
- **Event log:** speciation, extinction, migration (a species becoming established in a new biome), player actions and world events. Each entry has a tick.
- **Stats history:** total and per-species population, biome plant totals, and the energy ledger, sampled every 100 ticks (5 sim-seconds). Older samples are thinned so memory stays bounded.

---

## 5. Module interfaces (contracts written before any parallel work)

```ts
// core/rng.ts
interface Rng { next(): number; int(n: number): number; range(a: number, b: number): number;
                normal(): number; chance(p: number): boolean; fork(label: string): Rng;
                getState(): Uint32Array; setState(s: Uint32Array): void; }

// genetics/
interface GeneDef { id: string; chromosome: number; neutral?: boolean; }
interface Genetics {
  readonly L: number;                                   // number of genes
  geneValue(store: CreatureStore, slot: number, gene: number): number;
  makeChild(store: CreatureStore, a: number, b: number, child: number, rng: Rng): void; // gametes + mutation
  distance(store: CreatureStore, a: number, b: number): number;   // normalised genetic distance
  distanceToCentroid(store: CreatureStore, a: number, c: Float32Array): number;
}

// traits/
interface TraitDef {
  id: string; label: string; category: 'body'|'physiology'|'diet'|'senses'|'color'|'behavior'|'reproduction'|'genetics';
  genes: { gene: string; weight: number }[];            // polygenic + pleiotropic, all declared in data
  min: number; max: number;                              // expressed via a sigmoid into [min,max]
  upkeep?: (v: number, c: CostContext) => number;        // eu per tick, always paid
  describeCost: string;                                  // plain-English trade-off, shown in the UI
  visual?: (v: number, out: VisualParams) => void;       // optional: how it changes the mesh
}
// The registry is a single array: TRAITS: TraitDef[]. Everything else (expression, inheritance,
// inspector, histograms, species averages, save files) loops over it automatically.

// world/
interface BiomeDef { id: number; key: string; name: string; productivity: number; regrowth: number;
                     moveCost: number; palette: [number, number, number][]; /* OKLab */ }
interface World { readonly W: number; readonly H: number; cellSize: number;
                  cellAt(x: number, y: number): number; temperatureAt(x: number, y: number): number;
                  biomeAt(x: number, y: number): BiomeDef; moveCostAt(x: number, y: number, swim: number): number; }

// spatial/
interface SpatialHash { rebuild(store: CreatureStore): void;
                        forEachInRadius(x: number, y: number, r: number, fn: (slot: number) => void): void; }

// behavior/
interface ActionDef { id: number; key: string; label: string;
                      score(ctx: SimContext, slot: number, p: Perception): number;
                      begin(ctx: SimContext, slot: number, p: Perception): void;
                      update(ctx: SimContext, slot: number): void; }

// tools/
type Command =
  | { kind: 'terraform'; mode: 'raise'|'lower'|'flatten'; x: number; y: number; radius: number; strength: number }
  | { kind: 'paintBiome'; biome: number; x: number; y: number; radius: number }
  | { kind: 'water'; mode: 'add'|'remove'; x: number; y: number; radius: number }
  | { kind: 'climate'; globalTemp?: number; globalRain?: number; seasonSpeed?: number }
  | { kind: 'event'; event: 'iceAge'|'warming'|'meteor'|'drought'|'plague'|'foodBoom'; x?: number; y?: number }
  | { kind: 'spawn'; template: 'base'; x: number; y: number; count: number }
  | { kind: 'invasive'; fromSpecies: number; x: number; y: number; count: number }
  | { kind: 'cull'; x: number; y: number; radius: number }
  | { kind: 'food'; mode: 'add'|'remove'; x: number; y: number; radius: number }
  | { kind: 'undo' };

// Simulation.ts (the single public entry point)
class Simulation {
  constructor(cfg: SimConfig);                     // seed, world size, initial population, test-world overrides
  step(ticks: number): void;
  enqueue(cmd: Command): void;                     // applied at the next tick boundary
  renderSnapshot(out: RenderBuffers): void;        // positions etc. into transferable arrays
  inspect(id: number): CreatureReport;             // genome, traits, energy budget, lineage, goal
  speciesList(): SpeciesSummary[]; phylogeny(): PhyloNode[]; events(sinceTick: number): LogEntry[];
  stats(): StatsHistory; ledger(): LedgerTotals;
  hash(): string; serialize(): Uint8Array; static deserialize(bytes: Uint8Array): Simulation;
}

// protocol.ts: main ⇄ worker messages
type ToWorker = { t: 'init'; cfg: SimConfig } | { t: 'speed'; ticksPerSecond: number; paused: boolean }
  | { t: 'cmd'; cmd: Command } | { t: 'inspect'; id: number } | { t: 'query'; what: 'species'|'phylo'|'stats'|'events' }
  | { t: 'save' } | { t: 'load'; bytes: ArrayBuffer } | { t: 'bookmark'; label: string };
type FromWorker = { t: 'terrain'; data: TerrainData } | { t: 'frame'; buf: RenderBuffers; tick: number }
  | { t: 'newborns'; visuals: VisualBatch } | { t: 'report'; ... } | { t: 'saved'; bytes: ArrayBuffer } | { t: 'error'; msg: string };
```

**Adding a trait** means one entry in `TRAITS` (its genes, range, upkeep cost and an English explanation of the cost), plus new gene definitions if it needs fresh genes. Inheritance, mutation, the inspector, histograms, species averages, saving and genetic distance all pick it up automatically.

**Honest caveat:** if the new trait should *do* something new, such as "night vision lets you hunt at night", that effect still needs a few lines in the system where it happens (perception, in that example). Most traits plug into existing hooks: thermal, movement, perception, combat, digestion or reproduction. The README will document those hooks.

**Adding a biome** means one entry in `BIOMES`: name, temperature and moisture range, productivity, regrowth rate, movement cost and palette. The classifier and renderer read the table.

---

## 6. System designs

### 6.1 Genetics
- **Gametes and recombination.** For each chromosome, a parent starts copying from one of its two alleles, chosen at random. It switches strand at 0 to 2 crossover points, drawn as a Poisson count with mean 1 per chromosome. The child gets one gamete from each parent.
- **Mutation.** Each allele mutates with probability μ. The mutation adds a normal random step of size σ = 0.15 + 2μ. μ is itself expressed from the `mutationRate` gene and limited to between 0.001 and 0.08. Lineages can therefore evolve to mutate faster or slower.
- **Mutation-rate cost.** Keeping μ low costs a little upkeep energy (DNA repair), proportional to 1 ⁄ μ. A high μ produces more badly-mismatched children. That is the real trade-off, and nobody scripts it.
- **Genetic distance.** The root-mean-square difference of gene values across all genes, each normalised by its spread in the founding population. It's used for species clustering and for hybrid viability.

### 6.2 Traits

Each trait value is calculated as follows. First a raw score: `raw = Σ (weight × gene value)` over the trait's listed genes. Then the trait value is `min + (max − min) · s(raw)`, where s is a sigmoid. The sigmoid stops traits running away to infinity while mutation keeps working.

Genes marked **(P)** are pleiotropic: they feed more than one trait. The P genes are `growth`, `metab`, `legLength`, `pigment`, `drive` and `brood`.

| Trait | Range | Genes | What it does | What it costs |
|---|---|---|---|---|
| Body size (adult mass) | 0.3–5 | size1, size2, size3, growth(P) | bigger bites, stores more energy, wins fights, too big for small predators to kill, keeps heat in (surface/volume) | basal metabolism ∝ mass³ᐟ⁴, takes longer to mature, needs more food, moves slower |
| Speed | 0.3–2.5 | spd1, spd2, legLength(P) | top speed for chasing and fleeing | moving costs ∝ mass·v², plus muscle upkeep ∝ speed·mass |
| Metabolic rate | 0.5–2 | met1, metab(P) | faster digestion and growth, more body heat, quicker reactions | multiplies basal cost |
| Thermal optimum | −20–40 °C | th1, th2, metab(P) | the temperature where it suffers no stress | no direct upkeep. The cost depends on location: wrong for wherever it isn't |
| Thermal breadth | 2–20 °C | tb1, tb2 | the width of its comfortable range | upkeep ∝ breadth² |
| Insulation | 0–1 | ins1, ins2, pigment(P) | holds heat in the cold | overheats in the heat, fur upkeep, swimming drag |
| Diet | 0 (plants)–1 (meat) | diet1, diet2, drive(P) | digests meat better (and plants worse) as it rises. Needed to attack | generalists digest both poorly (efficiency curves favour specialising); hunting is risky |
| Sensory range | 2–20 m | sen1, sen2 | perception radius for food, predators, mates and water | upkeep ∝ range² (brain tissue) |
| Colour hue / lightness / saturation | OKLab | hue1, hue2, lit1, lit2, pigment(P), sat1 | camouflage against the local palette; dark colours absorb sunlight | pigment upkeep ∝ saturation; dark overheats in hot sun, light loses heat in the cold |
| Aggression | 0–1 | agg1, drive(P) | wins contests over food and mates; required to attack prey | fight injuries, ignores danger (fear weight is lowered) |
| Sociality | 0–1 | soc1, soc2 | herding: shared vigilance and the dilution effect against predators | food competition, faster plague spread |
| Litter size | 1–8 | lit1, brood(P) | more offspring per breeding | each child gets a smaller share of the energy |
| Parental investment | 0.05–0.5 of adult mass | inv1, brood(P) (with opposite sign) | bigger, better-developed newborns that survive better | longer breeding cooldown and a larger energy outlay |
| Lifespan | 1–8 days | life1, growth(P) | more breeding seasons | repair upkeep ∝ lifespan; ageing raises the death risk past the maximum |
| Swimming | 0 (land)–1 (aquatic) | swim1, swim2, legLength(P) (with opposite sign) | cheap movement and algae food in water; can cross deep water at high values | expensive and slow on land at high values; land creatures drown in deep water |
| Defense / toxicity | 0–1 | def1, def2 | reduces attack success; hurts or poisons attackers | upkeep ∝ defense·mass; armour slows it down |
| Behaviour weights ×6 | 0–1 each | w_hunger, w_thirst, w_fear, w_mate, w_comfort, w_explore | how strongly each need drives decisions (§6.6) | normalised to a fixed "attention budget": more of one means less of the others |
| Mutation rate | 0.001–0.08 | mut1 | see §6.1 | repair cost when low; badly-mismatched children when high |

That gives roughly 45 genes including the 6 neutral markers, and 24 trait values. The **inspector shows every trait, its genes, and a per-tick energy budget bar** splitting where each creature's energy goes: basal, movement, upkeep per trait, thermal stress, reproduction. This is the main "legible depth" feature.

### 6.3 Energy model and ledger

The unit is the energy unit (**eu**). Energy can only enter through sunlight. These are the only flows:

```
sunlight ──photosynthesis──▶ plants ──eaten──▶ creature reserve ⇄ body tissue
                                                      │                  │
                                    metabolism, movement, upkeep,       death
                                    thermal stress, fighting ──▶ heat (lost)
                                                      │                  ▼
                                    offspring ◀── parents' reserve    corpse ──eaten──▶ creature
                                                                         │
                                                       decay ──▶ heat (lost) + soil nutrients
```

- **Plants:** logistic regrowth per cell, ΔP = r_b · f(soil) · f(T, moisture) · P · (1 − P ⁄ K_b) + s₀ · (1 − P ⁄ K_b). The small seed term s₀ lets bare cells recover. Here K_b is the biome's carrying capacity, set by productivity, global rainfall and events. Every unit of growth is booked as **sunlight in**.
- **Digestion:** plant efficiency e_p = 0.6 · (1 − d)^1.4 and meat efficiency e_m = 0.85 · d^1.4, where d is diet. The part that isn't absorbed is booked as **digestion loss**. Because of the exponent 1.4, a 50/50 generalist gets less total energy than a specialist. That makes diet a real trade-off.
- **Corpses:** energy = body + reserve at death. Decay rate is 1% per sim-second. 70% of decayed energy is booked as heat. 30% becomes soil nutrients, which raise plant growth rate. Nutrients are tracked as their own quantity, not energy, so the ledger stays honest.
- **Ledger check:** each tick, Σ energy now − Σ energy before = sunlight in − every recorded loss. This must match to within floating-point tolerance, using 64-bit totals. Player tools that add or remove food or creatures are booked as their own "player" entries. A test fails if any energy appears unbooked.

### 6.4 Biomes

| Biome | Typical temp | Moisture | Plant capacity K (eu/cell) | Regrowth | Move cost | Water | Palette (camouflage targets) |
|---|---|---|---|---|---|---|---|
| Tundra | −15 to −2 °C | any | 15 | slow | 1.3 | low (snow) | snow white, lichen grey-green, slate |
| Boreal forest | −5 to 5 | > 0.35 | 40 | slow | 1.4 | medium | dark spruce green, moss, brown needles |
| Temperate forest | 5 to 18 | 0.35–0.75 | 70 | medium | 1.3 | medium | leaf green, olive, bark brown |
| Grassland | 5 to 28 | 0.2–0.5 | 60 | fast | 1.0 | low | yellow-green, straw, olive |
| Desert | > 5 | < 0.2 | 8 | very slow | 1.2 | very low | sand, ochre, pale dust |
| Rainforest | > 20 | > 0.6 | 100 | fast | 1.6 | high | deep green, emerald, dark loam |
| Wetland | > 0 | > 0.8 (lowland) | 80 | fast | 1.8 | high | reed green, mud brown, murky teal |
| Shallow ocean / coast | (water) | n/a | 50 (algae) | medium | land 3.0 / swim 1.0 | salt water: drinking needs swim > 0.5 | sea teal, wet sand, deep blue |
| Lake (fresh water) | (water) | n/a | 35 | medium | land 3.0 / swim 1.0 | **fresh water**: the main drinking source for land animals | lake blue, reed green, deep teal |
| *Mountain* (barrier) | cold (lapse rate) | n/a | 2 | very slow | 5.0 | snowmelt | grey rock, snow |
| *Deep ocean* (barrier) | (water) | n/a | 0 | none | land creatures drown; swim > 0.8 can cross | n/a | n/a |

Classification uses a temperature × moisture lookup table (a Whittaker-style chart). Elevation overrides it for mountains and ocean. Borders blend in the rendering.

### 6.5 Climate
- **Cell temperature** = base (from latitude and elevation) + local offset + global slider + slow drift + season + day/night + active events.
- **Base temperature** cools with latitude (cold north, hot south) and with altitude (lapse rate).
- **Drift:** a slow random walk on global temperature and rainfall, about ±3 °C over many sim-years, reversible over time. The UI shows it.
- **Seasons:** a sine wave whose amplitude grows with latitude. The year length comes from the season-speed slider.
- **Day/night:** about ±3 °C. Lighting is rendered to match.
- **Biome shifts:** every 200 ticks, cells are reclassified. When the climate shifts, biome borders really move, and creatures must follow or adapt.

### 6.6 Behaviour (gene-weighted utility AI)
- **Needs (0–1):** hunger (from low energy), thirst, fear (from threats sensed within range), mating urge (mature, enough energy, cooldown done), temperature discomfort, and boredom (time without progress, which drives exploring).
- **Actions:** Graze, Hunt, Scavenge, Drink, Flee, SeekMate, Mate, SeekComfort (move along the temperature gradient), Herd, Explore and Rest.
- **Scoring:** score = gene weight for the need × need level × feasibility × distance factor, plus a small bonus for the current action so creatures don't flip-flop.
- **When creatures decide:** each creature re-decides every 5 ticks, offset by slot so the work spreads out. It also re-decides at once if a threat appears. Movement runs every tick.
- **Perception:** sensory range, minus camouflage. A predator sees prey at range × (1 − 0.6 × camouflage score). The camouflage score compares the prey's colour against the nearest colour in the local biome's palette, measured as OKLab distance. Herd members share threat alerts.
- The inspector shows the current goal and the scores of every action, so you can see *why* a creature did what it did.

### 6.7 Predation and combat
- **Who can attack:** any creature with diet > 0.35 and aggression > 0.3. Its hunt score rises with diet.
- **Attack success** = sigmoid(attacker strength − defender strength):
  - attacker strength = mass^0.7 × (0.5 + aggression) × diet
  - defender strength = mass^0.7 × (0.4 + 0.8 × defense) × herd dilution
  - herd dilution = 1 ⁄ √(1 + nearby same-species count) × 0.5 + 0.5
- **A successful attack** damages the prey's health. At 0 health the prey dies and becomes a corpse to eat.
- **Toxic prey** deal damage of toxicity × 0.5 to the attacker whether the attack succeeds or not. Toxic prey are eaten with an energy penalty.
- **Contests:** two creatures competing for the same food or mate compare mass × aggression. The loser is displaced, and both lose a little energy.
- **How carnivores appear** (risk §11-1): corpses are a free source of meat. Even a small increase in diet lets a creature scavenge them a bit better. That's an unscripted path from plant-eater, to scavenger, to opportunistic hunter of juveniles, to full predator.

### 6.8 Reproduction and reproductive isolation
- **Hermaphroditic.** Any two mature, willing creatures that meet can mate. This keeps the model simple and is common in real invertebrates.
- **Litter:** n = round(litter-size trait) children. Each child gets investment × adult mass in eu, split evenly between both parents' reserves. A parent that can't afford it doesn't mate.
- **Hybrid viability** depends on the genetic distance D between the parents. Viability is 1 when D ≤ D_c. It falls in a straight line to 0 at D_iso, the reproductive-isolation threshold. Each child is rolled against it, and failed children cost their energy anyway, which is the real cost of hybridising.
- **Mate choice:** creatures prefer mates whose colour is similar to their own (weak and fixed). This is a common real driver of speciation, and the colour itself is still evolved.

### 6.9 Species, phylogeny, naming
- **Inheritance of species labels.** Children inherit a parent's species id. If the two parents differ, the child takes the id of the parent it is genetically closer to.
- **Split check (every 300 ticks), for each species:**
  - Run a 2-cluster split on members' gene values: farthest-point start, then 3 rounds of 2-means.
  - If the two cluster centres are more than D_split apart (D_split ≈ 0.85 · D_iso, so most cross-cluster pairs can barely interbreed) **and** both clusters have at least 12 members, the cluster farther from the old centroid becomes a **new species**.
  - The new species gets parent = the old species, a founding tick, and a log entry.
  - Cost: O(members × genes × 4). That's under 5 ms for 5,000 creatures.
- **No re-merging.** Species never merge back together, so the phylogeny stays a proper tree. Convergence is visible in the trait histograms instead.
- **Extinction:** a species with 0 living members is marked extinct and logged.
- **Names** are procedural Latin-style binomials, built from seeded syllables. The genus is inherited until a lineage drifts far from its genus founder, then a new genus is coined. The epithet describes the species' most distinctive trait at founding: *frigidus* (cold), *velox* (fast), *carnivorus*, *natans* (swimmer), *armatus*, *gregarius*, and so on. The name describes what evolved. It never causes anything.
- **Migration events:** logged when at least 15% of a species becomes established for at least 2 days in a biome where it previously had under 3%.

### 6.10 Player tools, world events, undo
- Tools are `Command`s (§5) applied at a tick boundary. They're deterministic and recorded in the command log.
- **Terraform** changes elevation and water. Water distance and biomes are recomputed locally, and so is the terrain mesh, which is sent to the renderer as a changed patch. **Paint biome** sets the painted cells' temperature and moisture offsets to that biome's centre values. Creatures then really experience the new climate, and the cells classify as the painted biome.
- **Events** are timed modifiers. Each one changes the environment only, never creature genes:

| Event | What happens |
|---|---|
| Ice age | −12 °C over 2 days, holds for 6 days, recovers over 4 |
| Warming period | the reverse |
| Meteor | crater, deaths within the blast radius, then a global "dust winter" (−4 °C, −40% plant growth for 2 days) |
| Drought | −50% moisture for 4 days |
| Plague | infects the densest areas; spreads by contact with probability rising with local crowding; drains health. It applies pressure on sociality and density, not on any specific trait |
| Food boom | +80% plant capacity for 3 days |

- **Life tools:**
  - Spawn: base template, low variation, herbivore.
  - Invasive: copies genomes from an existing species somewhere else on the map and places them where you click.
  - Cull: removes creatures in an area; their bodies become corpses.
  - Add or remove food in an area.
- **Observation:**
  - Follow camera.
  - Pin a species: highlighted on the map and charts.
  - Bookmark: a marker on the timeline and charts, which also stores a compressed snapshot. The last 10 are kept, and you can return to any of them.
- **Undo** (proposed, see §12): before each tool action, the sim keeps an in-memory snapshot. Undo **restores that snapshot**, which also rewinds the time that has passed since the action. That's the only kind of undo that is always exactly correct. For example, it brings back creatures a meteor killed and un-mutates the children born since. The undo button shows how far back it will rewind ("Undo meteor (rewinds 42 s)"). The last 5 actions can be undone.

### 6.11 Rendering (low poly)
- **Terrain:** a 128 × 128 grid with flat-shaded triangles and per-vertex colour from the biome palette, blended across borders. Snow caps sit on peaks, and there's a translucent water plane with depth-tinted colour.
- **Plants:** instanced low-poly props per biome (conifers, broadleaf trees, grass tufts, cacti, reeds, kelp). Density follows the `plant` grid, so grazed areas visibly thin out.
- **Creatures** are built from parts. Each part is one instanced mesh: body, head, legs ×4, tail, snout/jaw, fins, spikes, fur tufts and eyes. Each creature's part sizes and positions come from its genes:

| Feature | Driven by |
|---|---|
| Body length and width | size and speed (fast means slender) |
| Leg length | the speed and swimming genes |
| Fins and tail fluke | swimming |
| Spikes, 0–6 | defense |
| Fur tufts | insulation |
| Pointed snout and jaw | diet |
| Head and eye size | sensory range |
| Colour | the colour genes |

  Because these are continuous functions of genes, **related species look related**, and differences appear gradually.
- **Draw calls:** about 12 for any number of creatures.
- **LOD:** creatures far from the camera switch to a single low-poly blob.
- **Animation:** procedural leg swing and swimming wiggle.
- **Day/night:** a moving directional light and a sky colour cycle.
- **Overlays:** biome, temperature, moisture, plant biomass and population density, as colour tints on the terrain.

### 6.12 UI
Vanilla TypeScript with DOM, and hand-written canvas charts, so there are no extra libraries to break.
- **Top bar:** pause, 1x, 2x, 5x, 10x, 25x, 50x, 100x, the speed actually being achieved, sim date, fps.
- **Inspector:** click any creature to see its genome (gene bars), traits, energy budget bar, current goal and action scores, parents, children and species.
- **Species browser:** sortable list with name, population, founding time, ancestor and trait averages.
- **Phylogenetic tree:** interactive zoom and pan; click a species to select it; branches are coloured by species colour.
- **Charts:** population over time (stacked by species) and a trait histogram per species (choose the trait).
- **Event log:** filterable; click an entry to jump the camera there.
- **Tool palette:** with an undo button.
- **New-game dialog:** with seed entry.
- **Save/load:** to a file, plus browser storage slots.
- **First-time tutorial overlay:** six steps covering the camera, time, inspector, species, tools and undo. It can be reopened from the help button.

### 6.13 Persistence
- The core turns the entire state into bytes: every typed array, RNG states, species records, logs, stats and the command log. The format is versioned, with a header and a checksum.
- The UI layer compresses the bytes with gzip using the browser's built-in `CompressionStream`, then offers a download or stores them in IndexedDB.
- The expected size is about 1–3 MB at 2,000 creatures.
- A test checks that save → load → N ticks gives the same hash as running N ticks with no save.

---

## 7. Order of work inside one tick

1. Apply queued commands for this tick.
2. Climate: update global modifiers. Every 20 ticks, update the cell temperature and moisture fields. Every 200 ticks, reclassify biomes.
3. Plants: grow one quarter of the grid rows each tick using 4·dt, so every cell updates every 4 ticks.
4. Rebuild the spatial hash with a counting sort: O(n), no allocation.
5. Perception and decisions for creatures whose turn it is (slot + tick) mod 5 = 0, plus any interrupted by threats.
6. Actions and movement for all creatures (terrain cost, swim cost, water and land rules).
7. Interactions: eating, drinking, attacks, contests, mating. Births are queued.
8. Physiology: basal metabolism, trait upkeep, thermal stress, hydration, growth, ageing, plague, health. Deaths are queued.
9. Apply deaths (creating corpses), then births, in slot order.
10. Corpse decay.
11. Ledger update (assertions when running in test mode).
12. Every 100 ticks: stats sample. Every 300 ticks: species clustering, then extinction, speciation and migration detection.

---

## 8. Performance plan

- **Targets:**
  - 60 fps rendering with 2,000 or more creatures at 1x speed.
  - 1x at 2,000 creatures means 40,000 creature updates per second, which is easily within budget.
  - The real stress is high speed: 100x at 2,000 creatures is 4 million creature updates per second. That gives about 250 ns each on the worker thread.
- **Techniques:**
  - Typed arrays only, with zero memory allocation inside the tick loop.
  - Staggered decisions.
  - Spatial hash with a cell size of 8 m.
  - Plants updated in batches.
  - Render data passed between threads with no copying, using two alternating buffers.
  - Newborns' visual parameters sent once, not every frame.
  - About 12 draw calls for all creatures.
  - LOD.
- **What the UI shows:** the speed actually achieved (e.g. "requested 100x, running 63x") whenever the sim can't keep up. It never silently lies.
- **Benchmark:** `npm run bench` reports headless ticks/sec at 500, 2,000 and 5,000 creatures. It also reports browser fps and the cost per frame of the JavaScript side of rendering.

---

## 9. Verification (`npm run check`)

| # | Check | Pass condition |
|---|---|---|
| 1 | Type check | `tsc --noEmit` clean |
| 2 | Purity lint | no `three`, DOM, `window`, `Math.random` or `Date.now` under `src/sim/` |
| 3 | Unit tests (Vitest) | genetics, recombination (linkage statistics), mutation-rate gene, genetic distance, clustering splits a known two-cluster population and doesn't split one cluster, spatial hash matches a brute-force check, RNG streams, plant logistic growth, biome classifier |
| 4 | Determinism | same seed + same commands → identical state hash after 5,000 ticks, run twice. Save/load round-trip also gives the same hash |
| 5 | Energy conservation | 20,000-tick run with predators. The ledger balances every tick. No creature's energy ever rises without a booked source (eating or inheritance) |
| 6 | **Evolution: thermal** | A uniform founding population is placed in a cold region and a hot region, separated by a barrier. After about 40 generations, mean thermal optimum is higher in the hot population than the cold one. Their difference also beats the neutral baseline, where both regions share one temperature, measured over 5 seeds: divergence > baseline mean + 3 SD. The thermal costs must also change in the right direction |
| 7 | **Evolution: camouflage** | Light-palette and dark-palette regions with visual predators present. Prey colour distance to the local palette falls significantly more than in a control with no predators |
| 8 | **Evolution: predation** | Prey with predators versus prey without. Mean speed or defense rises significantly more than in the control |
| 9 | Benchmark | prints ticks/sec at 500 / 2,000 / 5,000 creatures, plus browser fps. Fails only on a crash or a large drop from the last recorded result |
| 10 | Visual (Playwright) | launches the game, screenshots each of the 8 biomes and several evolved species after fast-forwarding, opens every panel, uses every tool once, checks undo, and fails if any console error appears. Screenshots are saved to `e2e/screenshots/` |

Notes:
- The evolution tests use small, purpose-built **test worlds**: the same simulation code with a custom map. Nothing in them pushes traits, only the environment differs.
- Each runs several seeds, so one lucky run can't pass.
- Expected total run time is a few minutes.
- The summary prints like this:
  `✅ Creatures in cold regions evolved higher cold tolerance (difference 9.1 °C; random drift alone: 1.2 ± 0.8 °C)`

---

## 10. Milestone plan

Each milestone ends with every check that applies so far passing, a git commit plus tag (`milestone-a` …), an update to PROGRESS.md, and a note to you on what to look at.

| Milestone | Playable result | Checks that come online |
|---|---|---|
| **a. Terrain + biomes + plants** | Fly around a seeded low-poly world with 8 biomes, mountains, ocean, plants that regrow, day/night, seasons and climate drift. Basic time controls and a seed box. Hover a spot to see its biome, temperature, moisture and plant level. Overlays | 1–4 (terrain/plant parts), ledger for plants, biome screenshots |
| **b. Creatures, genetics, reproduction** | Simple low-poly creatures (one coloured body shape, sized and tinted by genes) graze, drink, wander, mate, have litters and die of starvation, thirst or age. Click to see genes and traits. Traits active: size, speed, metabolism, sensory, lifespan, litter and investment, swimming, colour (visual only for now), mutation rate, hunger/thirst/mate/explore weights | genetics unit tests, determinism with creatures, full energy ledger |
| **c. Selection + species** | Thermal optimum and breadth, insulation and comfort-seeking become active. Species clustering, auto-names, speciation and extinction log, simple species list | **thermal evolution test**, clustering tests |
| **d. Full ecology + predation** | Diet spectrum, scavenging, hunting, corpses and soil, aggression, defense/toxicity, sociality and herding, fear, camouflage | **camouflage and predation evolution tests**, conservation with predators |
| **e. Procedural creature meshes** | Part-based creatures with LOD and animation. Related species look related | visual check of species variety |
| **f. UI, graphs, phylogeny** | Full inspector with energy budget and action scores, species browser, interactive tree, population and histogram charts, overlays, event log with camera jumps | UI smoke tests in Playwright |
| **g. Player tools + events** | All terraform, climate, event, life and observation tools, plus undo | tool smoke tests, determinism with commands |
| **h. Save/load, tutorial, performance** | Save/load files and slots, bookmarks, tutorial, performance tuning | save/load hash test, final benchmark at 500 / 2k / 5k |

Every trait is in the registry from milestone b onward, but **a trait is only switched on in the milestone where its effect is fully built**. Before that its genes simply aren't added yet. That way no finished milestone contains a stubbed or fake system.

---

## 11. Risks and honest caveats

1. **Predators may be slow to evolve from a plant-eater start.** The scavenging path (§6.7) is designed to make it possible. It's still the biggest emergence risk. If testing shows it takes impractically long, I'll tell you and propose a fix. Options are a "predator starter" template in the spawn tool (founders only, never trait pushing), or making corpses richer. Either way you decide, and the predation evolution test works regardless because it places predators on purpose.
2. **100x with 2,000+ creatures** may not be reachable on a mid-range laptop. 1x and 10x will be. The game will show the real speed, and the benchmark will report actual numbers.
3. **I can't measure your laptop's real frame rate.** My workspace has no graphics card, so browser fps there uses software rendering and is far lower than a real GPU would give. I'll report simulation speed precisely, and the JavaScript cost per frame. True fps on your machine is shown by the in-game fps counter. Please read it to me at milestones e and h.
4. **Tuning is not scripting.** Constants like cost coefficients will need tuning so populations survive and trade-offs matter. Tuning changes how harsh the environment is. It never decides which trait wins where. The evolution tests guard this.
5. **Trait plug-in limit:** see the caveat in §5.
6. **Determinism across browsers:** see §3. Saves and tests aren't affected.
7. **Scope cuts I'm proposing now:**
   - Hermaphroditic mating (no sexes).
   - One combined defense/toxicity trait, rather than separate armour and poison.
   - No learned predator avoidance, which also means no evolved warning colours.
   - No disease-resistance gene. The plague still creates selection pressure through density and sociality.

   Each could be added later, using the registry.

---

## 12. Decisions (approved by the owner on 2026-11-29)

1. **Architecture:** approved as written.
2. **Undo style:** option A. Undo rewinds to the snapshot taken just before the action, and the button shows how much time that rewinds. The last 5 actions can be undone.
3. **Starting life:** plant-eaters only. Predators must evolve. If they don't evolve in practical time, report it to the owner (risk #1).
4. **Location:** `evolution-sim/` inside this repository.
5. **Owner's computer:** Node.js is installed.

---

## 13. Changes made during building (log)

| Date | Change | Why |
|---|---|---|
| 2026-11-29 | Added a **Lake** biome (fresh water, id 8). Mountain and deep ocean moved to ids 9 and 10 | Inland water needed to be told apart from the salt-water coast, because thirst (milestone b) depends on fresh water |
| 2026-11-29 | Soil nutrients and their effect on plant growth are **deferred to milestone d** | There are no corpses before then, so a soil system would be a stub. Plant growth currently depends on biome, rainfall, season and temperature |
| 2026-11-29 | Vite 8.1.7 with a committed `package-lock.json` | Older npm versions (npm 10) hit a known installer bug when building the dependency tree from scratch. The lockfile avoids it |
| 2026-11-29 | Milestone b: **colour has no cost yet**. Colour genes exist and are inherited, and creatures are drawn in their colour, but colour stays neutral (no pigment cost) until camouflage gives it a benefit in milestone d | A cost with no possible benefit would just bleach every lineage grey before camouflage could matter. The rule "every trait has a cost" applies from milestone d |
| 2026-11-29 | Milestone b: **hybrid viability** (genetic distance limits fertile matings) moved to milestone c, together with species | It is part of the species definition. In b any two adults can breed |
| 2026-11-29 | Milestone b: juveniles pay **mass-scaled** sense, swimming and gene-repair costs, and bite size scales with mass^0.6 | With adult-sized fixed costs, newborns starved before growing up |
| 2026-11-29 | Milestone b: creatures get water from grazing on moist plants as well as by drinking. Thirst takes about 2.5 min. Young inherit a parent's remembered drinking spot | Fresh water covers only about 2 % of the map, and the first version died out of thirst within 9 days. Wet biomes are now easy and deserts are hard, which is real selection pressure |
| 2026-11-29 | Worker → page **back-pressure**: the worker sends a new frame only when the page has acknowledged earlier ones (at most 2 in flight) | When the page was slow, frames queued up without limit, so the picture lagged further and further behind and memory grew |
| 2026-11-29 | Milestone c: **temperature model**. Felt temperature = air + insulation × 14 °C + 3 °C per doubling of mass + 4 °C × (metabolism − 1) + dark-colour sun gain. Stress costs 0.02 eu/s per °C (× mass^0.75). Above 10 °C of stress it also damages health. Founders prefer 15 °C ± 7 | The first settings (founders at 12 °C ± 6, 0.04 eu/s per °C) wiped out most founders before they could adapt |
| 2026-11-29 | Milestone c: **grazing refuge**. The last 15 % of a cell's plant capacity can't be grazed | Animals stripped plants to zero and then starved together, so populations crashed tenfold |
| 2026-11-29 | Milestone c: **gradual ageing** (Weibull hazard, shape 4, scale = lifespan gene) replaces "health drains after the lifespan" | Whole age groups died at once, which drove boom-and-bust collapses |
| 2026-11-29 | Milestone c: mates are found by call/scent at 2.5 × sensory range. Breeding needs 40 % of a full reserve (was 50 %). Bite rate 4 (was 3) | Low-density survivors couldn't find each other, and adults needed most of their life to afford breeding. Populations were below replacement |
| 2026-11-29 | Milestone c: **species thresholds** were measured, not guessed. Within-population genetic distance stays about 1.45. Separated populations' averages drift apart about 0.025²/generation. Split = cluster averages ≥ 1.3 apart, ≥ 25 members each. Hybrid viability falls from 1 at distance 1.9 to 0 at 2.6 | With these numbers separated populations speciate after about 30–60 generations: minutes at high speed. A single mixed population splits into two halves only about 0.26 apart, so it never splits by accident |
| 2026-11-29 | Milestone d: **digestion curves**. Plant efficiency = 0.62·(1−d)^1.6. Meat efficiency = 0.85·d^0.8. Meat is 4× as energy-dense per bite as plants | The first curves (exponent 1.2 on both, meat 2×) gave plant-eaters essentially nothing from carcasses, so selection could never start toward meat. Real meat is roughly 3–5× more energy-dense than leaves and grass |
| 2026-11-29 | Milestone d: **all rotted corpse energy is booked as lost**. Soil fertility is a nutrient level that speeds plant growth (×0.85 to ×1.45). It is not stored energy | The energy test caught 30 % of rotted energy leaving the books unrecorded when it was treated as "going into the soil" |
| 2026-11-29 | Milestone d: **vegetation cover** per biome (forest 0.35–0.55, grassland 0.1, desert 0) hides prey together with colour camouflage | Without refuges, placed predators wiped out local prey and then starved within about 12 days |
| 2026-11-29 | Milestone d: **realistic hunts**. An evenly matched attack succeeds about 15 % of the time. Hunters stalk at 90 % of top speed while prey flee at 100 %. Prey flee only from predators that are hunting or very close | Attacks succeeded 74 % of the time, and prey panicked at any meat-eater in sight. The constant fear starved them (prey fell to 71 vs 320 in the control while only 67 were actually killed) |
| 2026-11-29 | Milestone d: **hunter interference**. Success is divided by (1 + 0.5 × nearby hunters of the same species) | Predator populations boomed and crashed. Crowding among hunters is a known stabiliser in real ecosystems |
| 2026-11-29 | Milestone d: the predation and camouflage tests keep **predation pressure constant** with steady predator immigration (at least 8 present) | Whether predators can sustain themselves in a small test world is a separate question from whether predation drives prey evolution. The test checks the second one. No trait is ever set after founding |
| 2026-11-29 | Milestone d: **risk #1 confirmed**. Carnivory did not emerge from a plant-eater start in any 150-day run, including a start at diet 0.12. Diet slides back down in every run. Decision for the owner: see PROGRESS.md | Carcasses are a real but small food source. With everyone interbreeding, a separate scavenger or predator lineage can't split off from the plant-eaters |
| 2026-11-29 | **Owner decision: new worlds include meat-eaters.** 20 founders from a simple template (diet 0.85, aggression 0.5, 1.4 kg, speed 1.15), in groups of 4 next to plant-eater herds. They arrive on **day 8** and their traits then evolve freely | Carnivory did not emerge from plant-eaters (risk #1). Arriving on day 0, the predators starved during the plant-eaters' early population dip in 2–4 of 5 worlds. Arriving on day 8, they persisted in 5 of 5 worlds (40-day check) |
| 2026-11-29 | Milestone d: **hunters sprint at 1.1 × top speed** during a chase, paying the cost of speed squared | At 0.9 × almost every prey animal outran its hunter, so speed made no difference to who was caught |
| 2026-11-29 | Milestone d: **armour** founder 0.2 (was 0.1), resistance = mass^0.7·(0.3 + 1.5·armour), toxins cost the attacker 0.5 × armour health per attack, upkeep 0.06·armour·mass | At founder 0.1 there was almost no variation for selection to act on, and +0.1 armour changed attack success by only about 6 % |
| 2026-11-29 | Milestone d: **hunters target the most conspicuous visible prey** (value × visibility). Pigment cost lowered to 0.02 | A probe showed attacked prey were no less camouflaged than average (0.482 vs 0.489), so colour had no effect on who was caught |
| 2026-11-29 | Milestone d: the **predation test runs 60 days** with at least 24 predators present | A probe showed real selection differentials (attacked prey are slower and less armoured by about 0.3 SD), but kills were only about 10 % of deaths. At 36 days the response was lost in seed-to-seed noise |
| 2026-11-29 | **Predation test re-scoped by measurement (owner: "measure it properly").** 6 seeds × 60 days, with vs without predators: camouflage +0.109 (6/6, t = 4.9); armour +0.013 (4/6, t = 0.9); speed −0.064 (1/6, t = −2.35); herding +0.005 (t = 0.4). The test now asserts camouflage and reports armour and speed | Armour passed once narrowly, then failed after a tiny code change, so it was not a real effect. Tuning until it passed would fake the result. **This departs from the spec's "speed or defense".** The likely cause for speed: escaping costs energy ∝ speed². A future chase redesign (e.g. hunter stamina) could change it |
| 2026-11-29 | Milestone e: **creature bodies**. 10 part meshes (body, head with eyes and ears, snout, teeth, legs ×4, tail, fluke, back fin, spikes ×5, fur tufts ×4) plus a distant-blob LOD beyond 75 m: 11 draw calls for all creatures. The render buffer carries the visual genes (stride 15). A developer page `gallery.html` shows a grid of gene combinations, including a plant-eater → predator lineage | Related creatures look related because every part is a smooth function of the genes. Spikes appear only above armour 0.28, so the founders' 0.2 shows none. Fur clumps appear above insulation 0.25 |
| 2026-11-29 | Milestone f: **Analysis drawer** (`src/ui/analysis.ts`, opened with 📊 or the A key) with four tabs: family tree (`src/ui/phylo.ts`, a pure layout function that is unit-tested), stacked populations, trait histograms (computed on request by the simulation, bins span the values present) and a filtered event log. A species detail column shows ancestry, a population sparkline, and traits vs the parent species. Two new map views: crowding and species ranges | Lists, logs and dropdowns update in place and rebuild only when their content changes. The first version rebuilt several times a second, which swallowed clicks and would have snapped open dropdowns shut |
| 2026-11-29 | Milestone g: **player tools** as `Command`s (`src/sim/tools/commands.ts`, effects in `tools.ts`), applied between ticks by `Simulation.apply`. A new `Session` (`src/sim/Session.ts`) owns the simulation, the command log and the undo stack. **Undo** keeps exact in-memory copies made by a generic object-graph copy (`core/snapshot.ts`), rather than `serialize/deserialize` as §5 sketched. Timed **world events** live in `world/events.ts` and act through climate and plant multipliers. **Plague** is per-creature state in the store. Season speed uses a continuous season clock in `Climate` | Copying the live objects is exact by construction and needs no per-field code, so nothing can be forgotten when a field is added (a test runs a copy and the original side by side and compares hashes). A byte format is still needed for save files in (h). Bookmarks moved to (h) for the same reason |
| 2026-11-29 | Milestone h: **save files and bookmarks** use a generic exact binary format (`core/serialize.ts`: a JSON description of the object graph plus raw typed-array bytes), with a registry of stable class names (`save.ts`), gzip in the worker. It replaces the per-module `serialize/deserialize` sketched in §5. The **tour** is `src/ui/tutorial.ts`. The performance pass changed no simulation code (see PROGRESS) | A generic format can't forget a field and round-trips bit-identically (tested by state hash, and by continuing both worlds). Stable class names survive the production build's renaming |
| 2026-11-30 | **Mate choice and a second speciation route** (`creatures/mating.ts`, trait "Mate choosiness"): partners must look similar enough to each other (colour, size, build). Species also split when two look-groups mostly refuse each other as mates. Genome split threshold 1.3 → 0.9 (chance level measured ≤ 0.44). Player-added groups: young adults, low variation, suited to the local climate, optionally their own colouring. Deaths are counted per species | Measured: with nearest-adult mating no species ever split in 40 days and hunters bred with prey; with these changes 2–6 splits per world and three times the predation. Details and rejected alternatives in PROGRESS |
