# Low-Poly Evolution Simulator

A browser game where species evolve on their own across a low-poly world of biomes. Nothing about how creatures adapt is scripted. Every adaptation has to come from mutation, inheritance and selection.

> **Current stage: all milestones (a)–(h) built.** The last one added saving and loading, bookmarks, a guided tour, and a performance check with 5,000 creatures.
> - Worlds start with plant-eaters and a small group of simple meat-eaters (owner's decision: carnivory did not evolve from plant-eaters alone).
> - Every trait evolves freely from there: diet, aggression, armour/toxins, herding, fear, colour (camouflage), temperature, size, speed and more.
> - Carcasses are scavenged and rot into the soil.
> - Creatures' bodies are built from their genes: leg length, body shape, fins, spikes, fur, snout and teeth, head size, colour.
> - The Analysis drawer shows the species family tree, population history, trait distributions and an event log.
> - Player tools reshape the world: land, water, biomes, climate, world events (ice age, meteor, plague…), adding or removing life and food. **Undo** rewinds the world exactly to before your last action (up to 5).
> - **Save / Load** keeps whole worlds as files; **bookmarks** remember moments you can return to; the **❓ Tour** button explains the screen.
>
> See `docs/PROGRESS.md` for status and `docs/ARCHITECTURE.md` for the full design.

## How to run it

You need [Node.js](https://nodejs.org) version 20 or newer.

Open a terminal **inside the `evolution-sim` folder** and run:

```bash
npm install
```

```bash
npm run dev
```

Your browser should open the game automatically. If it doesn't, open <http://localhost:5173>. To stop the game, press `Ctrl + C` in the terminal.

### Controls

| What | How |
|---|---|
| Rotate the view | left-drag |
| Move around | right-drag, or the arrow keys |
| Zoom | mouse wheel / trackpad scroll |
| Pause / play | the ⏸ button or the space bar |
| Speed | the 1x to 100x buttons. Next to them, the game shows the speed it is really achieving |
| Inspect the ground | hover the mouse over it |
| Fly to a biome | the ◎ button in the Biomes table |
| Map overlays | "Map view": natural, temperature, moisture, plant food |
| Inspect a creature | click it. **Follow** keeps the camera on it; ✕ or Esc closes the panel |
| Species | "Species" in the side panel lists every living species (click one to fly there). "Creature colours: By species" paints each species its own colour |
| Event log | speciation, extinction and spread into new biomes; click an entry to fly there |
| Analysis | the **📊 Analysis** button (or the **A** key): family tree, populations over time, trait histograms, filtered events. Click any species for its details |
| More map views | **Crowding** (how many animals are in each spot) and **Species ranges** (who lives where) |
| Tools | the tool bar at the bottom. Pick a group (**Land**, **Biomes**, **Life**, **Events**, **Climate**), then a tool, then click or drag on the map. A ring shows where the tool will act. While a tool is picked, the left button uses the tool: right-drag still moves the camera, and **Esc** (or **🖐 Look**) puts the tool down |
| Undo | **↶ Undo** (or **Ctrl+Z**). It puts the whole world back exactly as it was just before your action, so the time since then is rewound too (the button says how much). The last 5 actions can be undone; one brush drag counts as one action |
| Pin a species | open its details (Analysis → click a species) and press **📌 Pin**: every other species is dimmed on the map and in the charts |
| Save / load | **💾 Save** (side panel, World) downloads the whole world as a `.evo` file, about 1 MB. **📂 Load** opens one; the world continues exactly where it was. The undo history is not saved |
| Bookmarks | **🔖 Bookmarks** in the tool bar (or the **B** key) remembers this exact moment; **Return here** goes back to it (undoable). The last 10 are kept, saved with the game, and marked on the Analysis timelines |
| Creature designer | **Life → 🧬 Design a creature…**: sliders for body, diet, senses, breeding, climate, behaviour and colour, with a live 3D preview. Strong traits cost points from a budget of 60 (diet, temperature, colour and behaviour are free); **Sandbox** removes the limit. **Release on the map**, then click where they should start: they become a new species with your name and evolve from there. Your last design is remembered in this browser |
| Challenges | **🏆 Challenges** in the tool bar: 9 optional goals (a species splitting off, keeping your design alive 10 days, a species in 7 biomes, 5 species at once, 80 predators, a comeback from 10 to 100, generation 40…) with progress bars and a notice when one is done |
| Tour | **❓ Tour** in the top bar: a short guided tour. It opens by itself on your first visit |
| New world | type any seed (a number or words) and press **New world**. The same seed always gives the same world |

## Sharing it with friends

A web version is published as a claude.ai page: https://claude.ai/artifact/CeJfHmNunxCW8vdChZfttv. It is private until you share it with **Share** on that page. In the shared web version, **💾 Save** can't download files (the page isn't allowed to); bookmarks, loading and everything else work.

To publish it somewhere else instead, run `npm run build` and upload the `dist` folder to any static web host (for example itch.io as an HTML game, Netlify or GitHub Pages). The build uses relative paths, so it works from any address.

## Other commands

| Command | What it does |
|---|---|
| `npm run check` | Runs **every** check (type check, all tests, benchmark, browser visual check) and prints a plain-English pass/fail summary. **Takes about an hour**: the predation evolution test runs six 60-day simulations |
| `npm test` | Just the automated tests |
| `npm run bench` | Just the speed benchmark |
| `npm run visual` | Just the browser check (needs Playwright; screenshots go to `e2e/screenshots/`) |
| `npm run build` | Builds a static version of the game into `dist/` |
| (while `npm run dev` runs) open <http://localhost:5173/gallery.html> | Developer page: a grid of creatures showing how genes shape bodies |

## How it is built

```
src/sim/       the simulation: pure TypeScript, no graphics. It runs in a background thread
               in the browser, and directly in Node for tests
  core/        seeded random numbers, the fixed timestep and calendar, the energy ledger, state hashing
  world/       terrain generation, biome table and classifier, climate (drift, seasons, day/night)
  ecology/     plants (and later corpses and soil)
  traits/      THE TRAIT REGISTRY: every trait's genes, range, cost and trade-off
  genetics/    diploid genome, gametes with crossover, mutation, genetic distance
  creatures/   creature storage (one typed array per field), body rules, the population loop
  behavior/    needs and the gene-weighted utility AI (what to do next), movement
  spatial/     the spatial hash for "who is near me?" without checking every pair
  species/     species detection by clustering, naming, family tree, event log
  stats/       history sampling for charts
  Simulation.ts  the one entry point
  protocol.ts    the messages exchanged with the browser page
src/worker/    runs the Simulation at the chosen speed and sends snapshots to the page
src/render/    Three.js: low-poly terrain, water, plant props, lighting and day/night, camera
src/ui/        panels, buttons, hover info
tests/         Vitest tests (unit, determinism, energy, and later evolution)
bench/  e2e/  scripts/check.ts
```

### How each system works (so far)

- **Randomness.** Everything random comes from one seeded generator (sfc32). Each subsystem gets its own stream split from the seed, so the same seed always replays the same history. `Math.random()` and the clock are banned inside `src/sim`, and a test enforces this.
- **Time.** The simulation advances in fixed ticks of 0.05 sim-seconds, 20 per second at 1x. A day is 60 sim-seconds and a year is 8 days. The renderer runs at its own frame rate.
- **Terrain.** A continent with an ocean ring around it, built from layered noise. Ridged noise makes mountain chains. Water not connected to the sea becomes fresh lakes.
- **Climate.**
  - **Temperature** goes from the cold north to the hot south, and falls with altitude.
  - **Moisture** comes from noise. It's higher near coasts and lakes, and there's a dry belt south of the middle of the map.
  - **Drift:** a slow random walk that keeps tending back to normal moves the global temperature and rainfall.
  - **Seasons** are stronger in the north. Day and night add a ±3 °C daily swing.
- **Biomes.** Every 200 ticks, each cell is classified from its long-term temperature, moisture and elevation, using a Whittaker-style chart. When the climate drifts, biome borders really move.
- **Plants.** Each cell holds edible plant energy that regrows logistically towards a capacity. The capacity depends on the biome, on rainfall compared with normal, and on the season. Cold slows growth, and plants die back in winter.
- **Creatures.**
  - **Genome.** Every creature has two copies (alleles) of about 30 genes on 4 chromosomes. Each trait is calculated from several genes (polygenic), and some genes feed several traits (pleiotropic).
  - **Breeding.** Each parent passes on one shuffled copy per chromosome, with crossovers. Each allele can then mutate. How likely that is depends on the parent's own mutation-rate gene.
  - **Body.** Creatures burn energy every second. The cost depends on their body size, metabolism, senses, lifespan and swimming, plus movement. They refill by grazing (plants), drink at lakes and wetlands, grow up, breed, and die of hunger, thirst, old age or drowning.
  - **Decisions.** Every quarter-second each creature scores its options: graze, drink, look for a mate, explore, rest. Each score is *drive (a gene) × need × possibility*, and the best option wins. The inspector shows the scores.
- **Temperature.**
  - A creature feels the air temperature plus its own warmth. Warmth comes from insulation, from body size (big bodies hold heat), from metabolism, and from dark colour soaking up sunshine.
  - Outside its comfortable range (preferred temperature ± tolerance), every degree costs energy, and severe stress costs health.
  - Creatures can move somewhere more comfortable, driven by their own comfort gene.
  - Nothing says which temperature is "right": cold and hot regions evolve apart because the better-suited breed more. A test checks this every time.
- **Food chain.**
  - Diet runs from plant-eater to meat-eater. Each end digests its own food well and the other badly.
  - Dead animals become carcasses that can be eaten, then rot and enrich the soil.
- **Hunting.**
  - Hunters spot prey from a distance that shrinks with the prey's camouflage (colour vs the local plants and ground) and with vegetation cover. They pick the most conspicuous animal.
  - Hunters sprint during a chase; prey that are faster get away.
  - Most attacks fail. Herds spread the risk, armour and toxins resist and hurt the attacker, and crowded hunters get in each other's way.
  - Prey flee from hunting predators, and alarm spreads through a herd.
- **Bodies.** Every creature is drawn from its own genes:
  - fast → long legs and a slim body
  - swimmer → fins, a tail fluke, short legs
  - armoured → spikes
  - insulated → fur clumps and a stockier body
  - meat-eater → a long pointed snout and fangs
  - keen senses → a bigger head

  Because these change smoothly with the genes, related species look related. Far-away creatures are drawn as simple blobs to stay fast.
- **Parental care.** A heritable trait: parents share food with their own young until they are grown, and the young stay close. It costs the parent the energy it gives away.
- **Mate choice.** Animals only mate with partners that look similar enough: colour, body size, and hunter or grazer build. How picky they are is their own heritable trait, "Mate choosiness". Being choosy costs mating opportunities, above all when their own kind is rare. This keeps hunters from breeding with their prey, and lets groups that come to look different stop interbreeding.
- **Species.**
  - Every 15 sim-seconds, each species is checked for a split, in two ways.
  - Genes: its genomes are split into two groups (2-means clustering). If the two groups' average genomes are far enough apart (about twice what a well-mixed population shows by chance), the further group becomes a new species.
  - Mate choice: if two groups that look different mostly refuse each other as mates while each still accepts its own kind, they are separate species.
  - Parents that are genetically far apart have fewer viable young, and none beyond a threshold.
  - Names are Latin-style and describe what changed (e.g. *frigidus* for a cold-loving split). Species never merge back, so the record is a family tree.
- **Player tools.** Every tool is a command applied between two ticks. The same seed plus the same commands at the same ticks always gives the same world; a test replays a command log to check this.
  - **Land:** raise, lower, flatten, mountain wall, add water (a lake, or sea if it touches the ocean), drain water (new land, such as a land bridge). Higher ground is colder, by the same altitude rule the world was built with. Lakes, drinking water and biomes are worked out again straight away.
  - **Biomes:** painting gives the ground the long-term temperature and moisture of the middle of that biome's range, so it really becomes that biome and creatures feel the new climate.
  - **Life:** add a group of simple plant-eaters (a new species, with low genetic variation, suited to the local climate, and by default with their own colouring so they don't simply merge into the local species), copy members of a species somewhere else (an invasive species: exact genetic copies), cull an area (bodies are left as carcasses), add or clear plant food.
  - **Climate:** global temperature and rainfall sliders and the year length (season speed), on top of the natural drift.
  - **World events** change only the environment, never genes: ice age (−12 °C over 2 days, 6 days cold, 4 to recover), warming (the reverse), drought (half the moisture, 4 days), food boom (+80 % plant capacity, 3 days), meteor (crater, deaths near it, then 2 days of dust winter: −4 °C and slower plant growth) and plague (spreads by contact, fastest in crowds; drains health; survivors are immune for 4 days; it does not target any trait).
  - **Undo** keeps an exact in-memory copy of the whole world before each action.
- **Saving.** A save file holds the entire simulation, every number exactly, plus your command log and bookmarks, compressed with gzip. Loading it gives a world whose state checksum matches the saved one, and it carries on exactly as the original would have. A test checks both.
- **Energy ledger.**
  - Energy can only enter through sunlight, which is booked as plants grow, or through your tools (adding creatures or food), which is booked separately. Every loss is booked too, including food you clear or a meteor burns.
  - The game checks that *current energy = start + sunlight − losses*. The result is shown live in the side panel, and the tests check it.

## How to add a biome

1. Add an entry to `BIOMES` in `src/sim/world/biomes.ts`. It needs a name, plant capacity, regrowth rate, movement cost, colour, camouflage palette and a one-line description. Keep `id` equal to its position in the list.
2. If the climate should produce it on its own, add a rule to `classifyLand` (or `classifyCell` for water) in the same file.
3. Optional: give it a plant prop style in `BIOME_PROPS` in `src/render/plants.ts`.

The legend, biome table, hover info, overlays, plant growth and tests all read the table automatically.

## How to add a trait

1. Add one entry to `TRAITS` in `src/sim/traits/traits.ts`:

```ts
{
  key: 'horns', label: 'Horn size', unit: 'cm', category: 'body', digits: 1,
  genes: [{ gene: 'horn1', weight: 1 }, { gene: 'horn2', weight: 1 }, { gene: 'growth', weight: 0.3 }],
  min: 0, max: 30, founder: 2,
  upkeep: (v, c) => 0.002 * v * c.mass,   // energy cost per second
  tradeoff: 'Bigger horns win fights but are heavy to carry.',
},
```

New gene names (`horn1`, `horn2`) are added to the genome automatically. Listing an existing gene (`growth`) makes that gene pleiotropic. Everything below then picks the trait up automatically:
- inheritance and mutation
- the energy cost (and the inspector's energy budget)
- the inspector's trait list
- population averages
- genetic distance

2. If the trait should *do* something, read it where it matters, for example `s.trait(slot, T.horns)` in the combat code. A trait with a cost but no effect is simply selected away, and the population averages will show that.
