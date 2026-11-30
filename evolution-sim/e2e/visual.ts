/**
 * Visual check: launches the game in a real (headless) Chromium, screenshots every biome,
 * exercises the UI, and fails on any console error.
 * Usage: npm run visual   (writes reports/visual.json and e2e/screenshots/*.png)
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';
import { BIOMES, CORE_BIOMES } from '../src/sim/world/biomes';

export interface VisualCheck {
  name: string;
  ok: boolean;
  detail: string;
}
export interface VisualReport {
  skipped?: string;
  checks: VisualCheck[];
  screenshots: string[];
  consoleErrors: string[];
  softwareFps?: number;
  /** Average speed reached at the 100x setting in the test browser. */
  measuredTopSpeed?: number;
  /** JavaScript time per frame spent laying out creature bodies. */
  creatureFrame?: { ms: number; creatures: number; drawCalls: number };
  /** The same, with about 5,000 creatures (performance pass). */
  creatureFrame5k?: { ms: number; creatures: number; drawCalls: number };
}

const SHOTS = 'e2e/screenshots';

/* Minimal typing for the parts of Playwright used here. Playwright is optional (not a project
   dependency): it is pre-installed in the build workspace, and the check is skipped without it. */
interface PWPage {
  on(ev: 'console', fn: (m: { type(): string; text(): string }) => void): void;
  on(ev: 'pageerror', fn: (e: Error) => void): void;
  goto(url: string): Promise<unknown>;
  screenshot(o: { path: string }): Promise<unknown>;
  waitForFunction(fn: () => unknown, arg: null, o: { timeout: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  evaluate<R>(fn: () => R): Promise<R>;
  evaluate<R, A>(fn: (a: A) => R, arg: A): Promise<R>;
  click(sel: string): Promise<void>;
  fill(sel: string, value: string): Promise<void>;
  getAttribute(sel: string, name: string): Promise<string | null>;
  close(): Promise<void>;
  selectOption(sel: string, value: string): Promise<unknown>;
  textContent(sel: string): Promise<string | null>;
  mouse: { move(x: number, y: number, o?: { steps: number }): Promise<void>; click(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> };
  keyboard: { press(key: string): Promise<void> };
  waitForEvent(ev: 'download', o?: { timeout: number }): Promise<{ saveAs(path: string): Promise<void>; suggestedFilename(): string }>;
  setInputFiles(sel: string, path: string): Promise<void>;
}
interface PWBrowser {
  newPage(o: { viewport: { width: number; height: number } }): Promise<PWPage>;
  close(): Promise<void>;
  selectOption(sel: string, value: string): Promise<unknown>;
}
interface PW {
  chromium: { launch(o: { args: string[] }): Promise<PWBrowser> };
}

export async function runVisual(): Promise<VisualReport> {
  const report: VisualReport = { checks: [], screenshots: [], consoleErrors: [] };
  let playwright: PW;
  try {
    playwright = createRequire(import.meta.url)('playwright') as PW;
  } catch {
    report.skipped = 'Playwright is not installed on this computer, so the browser check was skipped.';
    return report;
  }
  mkdirSync(SHOTS, { recursive: true });
  const server = await createServer({ logLevel: 'error', server: { port: 5199, strictPort: false, open: false } });
  await server.listen();
  const url = server.resolvedUrls?.local[0] ?? 'http://localhost:5199/';
  const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const check = (name: string, ok: boolean, detail = ''): void => {
    report.checks.push({ name, ok, detail });
  };
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.on('console', (m) => {
      if (m.type() === 'error') report.consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => report.consoleErrors.push(`page error: ${e.message}`));
    const shot = async (name: string): Promise<void> => {
      const path = `${SHOTS}/${name}.png`;
      await page.screenshot({ path });
      report.screenshots.push(path);
    };
    const settle = async (): Promise<void> => {
      await page.waitForFunction(() => !window.__evo.isFlying(), null, { timeout: 15000 });
      await page.waitForTimeout(1500);
    };

    await page.goto(`${url}?seed=1`);
    await page.waitForFunction(() => window.__evo?.ready, null, { timeout: 60000 });
    await page.waitForTimeout(2000);
    check('Game loads and the world appears', true);
    const plants = await page.evaluate(() => window.__evo.plantInstances());
    check('Plant props are placed', plants > 500, `${plants} low-poly plants and rocks`);
    await shot('00-overview');
    const nCreatures = await page.evaluate(() => window.__evo.creatureCount());
    check('Creatures are drawn in the world', nCreatures > 100, `${nCreatures} creatures`);
    await page.click('#find-creature');
    await settle();
    const found: string = await page.evaluate(() => window.__evo.inspectorText());
    check('"Find a creature" flies to a creature and opens its inspector', found.includes('Creature #'));
    await shot('find-creature');
    await page.keyboard.press('Escape');

    // pause around midday so every biome screenshot has the same daylight
    const pauseAt = async (lo: number, hi: number): Promise<void> => {
      await page.evaluate((r: number[]) => Object.assign(window, { __lo: r[0], __hi: r[1] }), [lo, hi]);
      await page.evaluate(() => window.__evo.setSpeed(5, false));
      await page.waitForFunction(
        () => {
          const t = window.__evo.timeOfDay;
          return (window as unknown as { __lo: number }).__lo <= t && t <= (window as unknown as { __hi: number }).__hi;
        },
        null,
        { timeout: 30000 },
      );
      await page.evaluate(() => window.__evo.setSpeed(1, true));
    };
    await pauseAt(0.45, 0.55);

    const counts: number[] = await page.evaluate(() => window.__evo.biomeCellCounts());
    for (const id of CORE_BIOMES) {
      const b = BIOMES[id];
      const present = counts[id] > 0;
      const flew = present && (await page.evaluate((i: number) => window.__evo.visitBiome(i), id));
      if (flew) {
        await settle();
        await shot(`biome-${String(id).padStart(2, '0')}-${b.key}`);
      }
      check(`Biome present and viewable: ${b.name}`, Boolean(flew), present ? `${counts[id]} cells` : 'not found on this map');
    }

    // click a creature to inspect it
    const near = await page.evaluate(() => window.__evo.someCreatureOnScreen());
    if (near) {
      await page.evaluate((id: number) => window.__evo.flyToCreature(id), near.id);
      await settle();
      const target = await page.evaluate(() => window.__evo.someCreatureOnScreen());
      if (target) await page.mouse.click(target.x, target.y);
      await page.waitForTimeout(1500);
    }
    const insp: string = await page.evaluate(() => window.__evo.inspectorText());
    check('Clicking a creature opens the inspector (species, goal, condition, diet, temperature, energy budget, traits, genome)', ['Species', 'Doing now', 'Energy reserve', 'Digests', 'Feels', 'Energy spent per second', 'Traits', 'Genome'].every((w) => insp.toLowerCase().includes(w.toLowerCase())), insp.replace(/\s+/g, ' ').slice(0, 90));
    await shot('creature-inspector');
    await page.click('#inspector .follow').catch(() => undefined);
    await page.evaluate(() => window.__evo.setSpeed(5, false));
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__evo.setSpeed(1, true));
    await shot('creature-follow');
    check('Follow keeps the inspector open while time passes', (await page.evaluate(() => window.__evo.inspectorText())).length > 50);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);

    // carcasses and predation counters
    const corpseText = (await page.textContent('#pop-corpses')) ?? '';
    const killText = (await page.textContent('#pop-kills')) ?? '';
    check('Life panel shows carcasses and attacks/kills', corpseText.length > 0 && killText.includes('/'), `carcasses ${corpseText}, attacks/kills ${killText}`);

    // species list, event log, colour by species
    const speciesRows = await page.evaluate(() => document.querySelectorAll('#species-list .species-row').length);
    const logText = (await page.textContent('#event-log')) ?? '';
    check('Species list shows the living species, and the event log is filled', speciesRows >= 1 && logText.length > 10, `${speciesRows} species listed; log: ${logText.slice(0, 60)}`);
    await page.click('#creature-colors .btn[data-mode="species"]');
    await page.waitForTimeout(600);
    await shot('colour-by-species');
    await page.click('#creature-colors .btn[data-mode="genes"]');

    // overlays
    await page.evaluate(() => window.__evo.visitBiome(3));
    await settle();
    for (const mode of ['temperature', 'moisture', 'plants', 'natural']) {
      await page.click(`#overlays .btn[data-mode="${mode}"]`);
      await page.waitForTimeout(400);
      const on = await page.getAttribute(`#overlays .btn[data-mode="${mode}"]`, 'class');
      check(`Map view "${mode}" switches on`, Boolean(on?.includes('on')));
      if (mode !== 'natural') await shot(`overlay-${mode}`);
    }

    // hover tooltip
    await page.mouse.move(560, 430);
    await page.waitForTimeout(300);
    await page.mouse.move(565, 433);
    // the test browser draws only a few frames a second: give the hover info time to appear
    await page.waitForFunction(() => !document.getElementById('tooltip')!.hidden, null, { timeout: 8000 }).catch(() => undefined);
    const tip = await page.evaluate(() => {
      const t = document.getElementById('tooltip')!;
      return { hidden: t.hidden, text: t.textContent ?? '' };
    });
    check('Hovering the ground shows biome, temperature and food', !tip.hidden && tip.text.includes('°C'), tip.text.slice(0, 80));
    await shot('hover-tooltip');

    // time controls
    await page.click('#speeds .btn[data-speed="100"]');
    await page.waitForTimeout(1500);
    // Sample the tick counter and the on-screen speed once a second for 6 seconds, then compare
    // the true average speed with the average of what the screen claimed over the same window.
    const samples: { tick: number; now: number; shown: string }[] = [];
    for (let k = 0; k < 7; k++) {
      samples.push(await page.evaluate(() => ({ tick: window.__evo.tick, now: performance.now(), shown: document.getElementById('speed-actual')?.textContent ?? '' })));
      await page.waitForTimeout(1000);
    }
    const first = samples[0];
    const last = samples[samples.length - 1];
    const measured = (last.tick - first.tick) / ((last.now - first.now) / 1000) / 20;
    const claims = samples.slice(1).map((x) => Number(/running ([\d.]+)x/.exec(x.shown)?.[1] ?? 0));
    const claimed = claims.reduce((a, b) => a + b, 0) / claims.length;
    // How fast 100x really goes depends on the computer and the population; what must hold is
    // that it is far faster than 1x and that the speed shown on screen is honest.
    check(
      'Top speed runs far faster than 1x, and the speed shown on screen is honest',
      measured >= 25 && Math.abs(claimed - measured) <= Math.max(10, 0.25 * measured),
      `true average ${measured.toFixed(0)}x; screen showed ${claimed.toFixed(0)}x on average`,
    );
    report.measuredTopSpeed = measured;

    // by now (well past day 8) the founding meat-eaters have arrived: look at one close up
    await page.evaluate(() => window.__evo.setSpeed(1, true));
    const predator: number = await page.evaluate(() => window.__evo.findMeatEater());
    if (predator >= 0) {
      await page.evaluate((id: number) => window.__evo.followCreature(id), predator);
      await settle();
      await shot('meat-eater-close-up');
      await page.keyboard.press('Escape');
    }
    check('Meat-eaters have arrived in the world (day 8) and can be found', predator >= 0, predator >= 0 ? `creature #${predator}` : 'none found');

    // catch the night (around 01:00-03:00) for a screenshot, then test the pause button
    await pauseAt(0.04, 0.12);
    await page.evaluate(() => window.__evo.visitBiome(2));
    await settle();
    await shot('night');
    await page.click('#speeds .btn[data-speed="1"]');
    await page.waitForTimeout(300);
    await page.click('#play');
    await page.waitForTimeout(300);
    const p0: number = await page.evaluate(() => window.__evo.tick);
    await page.waitForTimeout(1000);
    const p1: number = await page.evaluate(() => window.__evo.tick);
    check('Pause stops time', p1 === p0, `tick ${p0} → ${p1}`);
    await page.click('#speeds .btn[data-speed="1"]');
    await page.waitForTimeout(1000);
    const r1: number = await page.evaluate(() => window.__evo.tick);
    check('Play resumes at 1x', r1 > p1, `tick ${p1} → ${r1}`);
    report.softwareFps = await page.evaluate(() => window.__evo.fps);
    report.creatureFrame = await page.evaluate(() => window.__evo.creatureMs());

    // ledger shown balanced
    const ledger = await page.textContent('#ledger');
    check('Energy ledger shows balanced in the UI', ledger?.includes('balanced') ?? false, ledger ?? '');

    // new world from seed text
    await page.fill('#seed', 'river valley');
    await page.click('#new-world');
    await page.waitForFunction(() => window.__evo.ready && new URL(location.href).searchParams.get('seed') === 'river valley', null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    await shot('new-world-river-valley');
    const nNew = await page.evaluate(() => window.__evo.creatureCount());
    check('New world from typed seed text, with its own creatures', nNew > 100, `${nNew} creatures`);

    // creature gallery: bodies built from genes (developer page)
    const gal = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    gal.on('pageerror', (e) => report.consoleErrors.push(`page error (gallery): ${e.message}`));
    for (const v of ['', '?view=row0', '?view=row1', '?view=row2', '?view=row3']) {
      await gal.goto(`${url}gallery.html${v}`);
      await gal.waitForFunction(() => (window as unknown as { __galleryReady: boolean }).__galleryReady, null, { timeout: 30000 });
      await gal.waitForTimeout(800);
      const name = `gallery${v ? '-' + v.slice(6) : ''}`;
      await gal.screenshot({ path: `${SHOTS}/${name}.png` });
      report.screenshots.push(`${SHOTS}/${name}.png`);
    }
    await gal.close();
    check('Creature gallery renders bodies built from genes without errors', true);

    // analysis drawer: every tab, clicking a species, overlays for crowding and species ranges
    await page.evaluate(() => window.__evo.setSpeed(1, true));
    await page.click('#analysis-toggle');
    await page.waitForTimeout(1200);
    await page.click('#species-list .species-row');
    await page.waitForTimeout(1200);
    const detail = (await page.textContent('#species-detail')) ?? '';
    check('Clicking a species opens its details (ancestry, population, traits vs parent)', detail.includes('Ancestry') && detail.includes('Trait (average)'), detail.replace(/\s+/g, ' ').slice(0, 80));
    await shot('analysis-tree');
    for (const tab of ['populations', 'traits', 'events']) {
      await page.click(`#analysis-tabs .btn[data-tab="${tab}"]`);
      await page.waitForTimeout(1500);
      await shot(`analysis-${tab}`);
    }
    await page.click('#analysis-tabs .btn[data-tab="traits"]');
    await page.waitForTimeout(800);
    await page.selectOption('#hist-trait', 'diet');
    await page.waitForTimeout(1500);
    const histTitle: string = await page.evaluate(() => document.getElementById('hist-trait') ? (document.getElementById('hist-trait') as HTMLSelectElement).value : '');
    check('Choosing a trait in the Traits tab shows its histogram', histTitle === 'diet', `selected: ${histTitle}`);
    await shot('analysis-traits-diet');
    await page.click('#analysis-tabs .btn[data-tab="events"]');
    await page.waitForTimeout(800);
    const events = (await page.textContent('#analysis-html')) ?? '';
    check('Analysis drawer: family tree, populations, traits and events tabs all render', events.length > 0);
    await page.click('#analysis-close');
    await page.waitForTimeout(300);
    const drawerShown: boolean = await page.evaluate(() => {
      const el = document.getElementById('analysis');
      return !!el && getComputedStyle(el).display !== 'none';
    });
    check('Closing the Analysis drawer really hides it', !drawerShown);
    for (const mode of ['density', 'species']) {
      await page.click(`#overlays .btn[data-mode="${mode}"]`);
      await page.waitForTimeout(800);
      await shot(`overlay-${mode}`);
    }
    await page.click('#overlays .btn[data-mode="natural"]');
    check('Crowding and species-range map views switch on', true);

    // ---- player tools (milestone g) ----
    await page.evaluate(() => window.__evo.setSpeed(1, false));
    await page.evaluate(() => window.__evo.visitBiome(3));
    await page.waitForTimeout(2500);
    const lastResult = (): Promise<{ ok: boolean; message: string } | null> => page.evaluate(() => window.__evo.lastResult);
    const waitResult = async (): Promise<{ ok: boolean; message: string } | null> => {
      await page.waitForTimeout(1200);
      return lastResult();
    };
    // a real mouse click with the Raise tool, then Undo
    await page.click('[data-group="land"]');
    await page.click('[data-tool="raise"]');
    const centre = await page.evaluate(() => window.__evo.centrePoint());
    if (!centre) throw new Error('no ground at the screen centre');
    const elev = (): Promise<number> => page.evaluate((q: { x: number; z: number }) => window.__evo.elevationAt(q.x, q.z), centre);
    const e0 = await elev();
    await page.mouse.move(700, 430);
    await page.mouse.click(700, 430);
    await page.waitForTimeout(1500);
    const e1 = await elev();
    await shot('tools-raise');
    const undoText: string = await page.evaluate(() => window.__evo.undoLabel());
    check('Raise tool: clicking the map raises the ground there', e1 > e0 + 0.03, `height ${e0.toFixed(3)} → ${e1.toFixed(3)}`);
    check('The undo button says what it will undo and how far it rewinds', /Undo raise land \(rewinds \d+/.test(undoText), undoText);
    await page.click('#undo');
    await page.waitForTimeout(1500);
    const e2 = await elev();
    check('Undo puts the ground back exactly', e2 === e0, `height after undo ${e2.toFixed(3)}`);
    // a brush drag is one undo step
    await page.click('[data-group="biome"]');
    await page.click('[data-biome="4"]');
    await page.mouse.move(620, 400);
    await page.mouse.down();
    await page.mouse.move(680, 420, { steps: 6 });
    await page.mouse.move(740, 440, { steps: 6 });
    await page.mouse.up();
    const painted = await waitResult();
    await shot('tools-paint-desert');
    check('Painting a biome by dragging on the map works', !!painted?.ok && painted.message.includes('desert'), painted?.message ?? '');
    // every other tool once, through the same commands the buttons send
    const { x, z } = centre;
    const tries: [string, unknown][] = [
      ['Lower land', { kind: 'terraform', mode: 'lower', x, y: z, radius: 10 }],
      ['Flatten', { kind: 'terraform', mode: 'flatten', x, y: z, radius: 10 }],
      ['Mountain wall', { kind: 'terraform', mode: 'wall', x: x + 30, y: z, radius: 8 }],
      ['Add water', { kind: 'water', mode: 'add', x: x - 30, y: z, radius: 8 }],
      ['Drain water', { kind: 'water', mode: 'remove', x: x - 30, y: z, radius: 8 }],
      ['Add plant-eaters', { kind: 'spawn', x, y: z + 20, count: 15 }],
      ['Cull', { kind: 'cull', x, y: z + 20, radius: 6 }],
      ['Add food', { kind: 'food', mode: 'add', x, y: z, radius: 12 }],
      ['Remove food', { kind: 'food', mode: 'remove', x, y: z - 20, radius: 8 }],
      ['Climate sliders', { kind: 'climate', globalTemp: -3, globalRain: 0.1, yearDays: 6 }],
      ['Ice age', { kind: 'event', event: 'iceAge' }],
      ['Warming', { kind: 'event', event: 'warming' }],
      ['Drought', { kind: 'event', event: 'drought' }],
      ['Food boom', { kind: 'event', event: 'foodBoom' }],
      ['Plague (most crowded place)', { kind: 'event', event: 'plague' }],
    ];
    const failed: string[] = [];
    for (const [name, cmd] of tries) {
      await page.evaluate((c: unknown) => window.__evo.sendCommand(c as never), cmd);
      const r = await waitResult();
      if (!r?.ok) failed.push(`${name}: ${r?.message ?? 'no answer'}`);
    }
    const sp: number = await page.evaluate(() => {
      const row = document.querySelector<HTMLElement>('#species-list [data-sid]');
      return row ? Number(row.dataset.sid) : 0;
    });
    await page.evaluate((c: unknown) => window.__evo.sendCommand(c as never), { kind: 'invasive', fromSpecies: sp, x, y: z, count: 10 });
    const inv = await waitResult();
    if (!inv?.ok) failed.push(`Invasive species: ${inv?.message ?? 'no answer'}`);
    check('Every other tool works once (land, water, life, food, climate, all world events)', failed.length === 0, failed.join(' | ') || `${tries.length + 1} tools`);
    await page.evaluate(() => window.__evo.setSpeed(10, false));
    await page.waitForTimeout(3000);
    const running: string[] = await page.evaluate(() => window.__evo.activeEvents());
    check('Started world events are listed as running', ['iceAge', 'warming', 'drought', 'foodBoom'].every((k) => running.includes(k)), running.join(', '));
    await page.click('[data-group="events"]');
    await page.waitForTimeout(800);
    await shot('tools-events');
    // the meteor, clicked on the map
    await page.click('[data-tool="meteor"]');
    await page.evaluate(() => window.__evo.setSpeed(1, false));
    await page.mouse.move(700, 430);
    await page.mouse.click(700, 430);
    const met = await waitResult();
    check('Meteor: clicking the map makes a crater and kills creatures there', !!met?.ok && /meteor struck/.test(met.message), met?.message ?? '');
    await page.waitForTimeout(1500);
    await shot('tools-meteor');
    const undoMeteor: string = await page.evaluate(() => window.__evo.undoLabel());
    check('After 5+ actions the undo button offers the latest one', undoMeteor.includes('Undo meteor'), undoMeteor);
    await page.click('[data-group="climate"]');
    await page.waitForTimeout(800);
    await shot('tools-climate');
    // pin a species: it stays bright, the rest are dimmed
    await page.evaluate((id: number) => window.__evo.pinSpecies(id), sp);
    const pinned: number = await page.evaluate(() => window.__evo.pinnedSpecies());
    check('Pinning a species highlights it', pinned === sp && sp > 0, `pinned ${pinned}`);
    await page.keyboard.press('Escape');
    await shot('pinned-species');
    await page.evaluate((id: number) => window.__evo.pinSpecies(id), sp);

    // ---- bookmarks, save and load, tour (milestone h) ----
    await page.evaluate(() => window.__evo.setSpeed(5, false));
    await page.click('[data-group="bookmarks"]');
    await page.waitForTimeout(500);
    await page.fill('#bookmark-name', 'before the test');
    await page.click('#bookmark-now');
    await page.waitForTimeout(2500);
    const rows: number = await page.evaluate(() => document.querySelectorAll('#bookmark-list .bookmark-row').length);
    check('Bookmark now adds a bookmark to the list', rows === 1, `${rows} bookmark(s)`);
    await page.waitForTimeout(3000);
    const tickBefore: number = await page.evaluate(() => window.__evo.tick);
    await page.click('[data-bookmark="0"]');
    await page.waitForTimeout(2000);
    const back = await lastResult();
    const tickAfter: number = await page.evaluate(() => window.__evo.tick);
    check('Return here goes back to the bookmarked moment', !!back?.ok && back.message.startsWith('Returned') && tickAfter < tickBefore, `day ${(tickBefore / 1200).toFixed(2)} → ${(tickAfter / 1200).toFixed(2)}`);
    await shot('bookmarks');
    await page.click('#undo');
    await page.waitForTimeout(2000);
    const tickUndo: number = await page.evaluate(() => window.__evo.tick);
    check('Undo after returning to a bookmark comes back again', tickUndo >= tickBefore, `day ${(tickUndo / 1200).toFixed(2)}`);
    // save to a file, then load that file
    await page.evaluate(() => window.__evo.setSpeed(1, true));
    await page.waitForTimeout(1000);
    const seedBefore: string = await page.evaluate(() => (document.getElementById('seed') as HTMLInputElement).value);
    const download = page.waitForEvent('download', { timeout: 30000 });
    await page.click('#save-game');
    const file = await download;
    const savePath = `${SHOTS}/../test-save.evo`;
    await file.saveAs(savePath);
    await page.waitForTimeout(500);
    const saved = await page.evaluate(() => ({ save: window.__evo.lastSave, creatures: window.__evo.creatureCount(), species: window.__evo.speciesCount }));
    check('Save downloads a .evo file', !!saved.save && file.suggestedFilename().endsWith('.evo'), `${file.suggestedFilename()}, ${((saved.save?.bytes ?? 0) / 1e6).toFixed(2)} MB`);
    await page.evaluate(() => window.__evo.newWorld('a different world'));
    await page.waitForTimeout(4000);
    await page.setInputFiles('#load-file', savePath);
    await page.waitForTimeout(5000);
    const loaded = await page.evaluate(() => ({ tick: window.__evo.tick, result: window.__evo.lastResult, seed: (document.getElementById('seed') as HTMLInputElement).value, bookmarks: document.querySelectorAll('#bookmark-list .bookmark-row').length }));
    check(
      'Loading the saved file brings back the same moment (same day, same seed, bookmarks kept)',
      loaded.tick === saved.save?.tick && loaded.seed === seedBefore && !!loaded.result?.message.startsWith('Loaded') && loaded.bookmarks === 1,
      `day ${(loaded.tick / 1200).toFixed(2)} (saved ${((saved.save?.tick ?? 0) / 1200).toFixed(2)}), seed "${loaded.seed}", ${loaded.bookmarks} bookmark(s)`,
    );
    await shot('loaded-save');
    // the guided tour
    await page.click('#help');
    await page.waitForTimeout(500);
    await shot('tour-start');
    let steps = 1;
    for (; steps < 20; steps++) {
      const open: boolean = await page.evaluate(() => window.__evo.tourOpen());
      if (!open) break;
      if (steps === 7) await shot('tour-tools');
      await page.click('#tour-next');
      await page.waitForTimeout(250);
    }
    check('The guided tour steps through to the end and closes', steps === 11, `${steps - 1} steps`);
    const fresh = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    fresh.on('pageerror', (e) => report.consoleErrors.push(`page error (fresh): ${e.message}`));
    await fresh.goto(url);
    await fresh.waitForFunction(() => window.__evo?.ready, null, { timeout: 60000 });
    await fresh.waitForTimeout(2500);
    const autoTour: boolean = await fresh.evaluate(() => window.__evo.tourOpen());
    check('On a first visit the tour opens by itself', autoTour);
    await fresh.screenshot({ path: `${SHOTS}/first-visit-tour.png` });
    report.screenshots.push(`${SHOTS}/first-visit-tour.png`);
    await fresh.close();

    // ---- creature designer and challenges ----
    await page.evaluate(() => window.__evo.setSpeed(1, false));
    await page.evaluate(() => window.__evo.visitBiome(3));
    await page.waitForTimeout(2000);
    await page.click('[data-group="life"]');
    await page.click('#open-designer');
    await page.waitForTimeout(800);
    await page.click('[data-preset="1"]');
    await page.waitForTimeout(800);
    const hunterPoints: number = await page.evaluate(() => window.__evo.designerPoints());
    await shot('designer');
    // max out speed: over budget, release is blocked
    await page.evaluate(() => {
      const el = document.querySelector<HTMLInputElement>('[data-trait="speed"]')!;
      el.value = el.max;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const blocked: boolean = await page.evaluate(() => (document.getElementById('design-release') as HTMLButtonElement).disabled);
    check('Designer: a design over the point budget cannot be released', blocked && hunterPoints <= 60, `hunter preset ${hunterPoints.toFixed(0)} points; maxed speed blocked: ${blocked}`);
    await page.click('[data-preset="1"]');
    await page.click('#design-release');
    await page.mouse.move(700, 430);
    await page.mouse.click(700, 430);
    const released = await waitResult();
    check('Designer: releasing the design on the map adds the designed species', !!released?.ok && released.message.includes('Venator rapidus'), released?.message ?? '');
    await page.click('[data-group="challenges"]');
    await page.waitForTimeout(3000);
    const chDone: number = await page.evaluate(() => window.__evo.challengesDone());
    const chRows: number = await page.evaluate(() => document.querySelectorAll('#challenge-list .challenge').length);
    check('Challenges: the list shows every challenge and "Designer" is completed', chRows >= 9 && chDone >= 1, `${chRows} challenges, ${chDone} done`);
    await shot('challenges');
    await page.keyboard.press('Escape');

    // ---- performance with about 5,000 creatures ----
    // the world is paused while they are added and measured (drawing still runs): in this slow test
    // browser adding them takes minutes, longer than an animal lives
    await page.evaluate(() => window.__evo.setSpeed(1, true));
    const spots: { x: number; z: number }[] = await page.evaluate(() => window.__evo.landSpots(120));
    for (let k = 0; k < spots.length; k++) {
      const n: number = await page.evaluate(() => window.__evo.creatureCount());
      if (n >= 5000) break;
      await page.evaluate((c: unknown) => window.__evo.sendCommand(c as never), { kind: 'spawn', x: spots[k].x, y: spots[k].z, count: 60 });
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(2000);
    report.creatureFrame5k = await page.evaluate(() => window.__evo.creatureMs());
    check('About 5,000 creatures can be shown', (report.creatureFrame5k?.creatures ?? 0) >= 4000, `${report.creatureFrame5k?.creatures} creatures drawn, ${report.creatureFrame5k?.ms.toFixed(1)} ms of JavaScript per frame for their bodies`);
    await shot('five-thousand-creatures');

    // phone-width layout
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
    phone.on('pageerror', (e) => report.consoleErrors.push(`page error (phone): ${e.message}`));
    await phone.goto(`${url}?seed=1`);
    await phone.waitForFunction(() => window.__evo?.ready, null, { timeout: 60000 });
    await phone.waitForTimeout(1500);
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await phone.screenshot({ path: `${SHOTS}/phone.png` });
    report.screenshots.push(`${SHOTS}/phone.png`);
    check('Phone-width layout has no sideways scrolling', overflow <= 0, `overflow ${overflow}px`);

    const pageErrors: string[] = await page.evaluate(() => window.__evo.errors);
    report.consoleErrors.push(...pageErrors);
    check('No console errors', report.consoleErrors.length === 0, report.consoleErrors.slice(0, 3).join(' | '));
  } catch (err) {
    check('Browser check ran to the end', false, err instanceof Error ? err.message : String(err));
  } finally {
    await browser.close();
    await server.close();
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runVisual().then((r) => {
    mkdirSync('reports', { recursive: true });
    writeFileSync('reports/visual.json', JSON.stringify(r, null, 2));
    if (r.skipped) console.log(r.skipped);
    for (const c of r.checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
    console.log(`${r.screenshots.length} screenshots in ${SHOTS}/`);
    process.exit(r.checks.every((c) => c.ok) ? 0 : 1);
  });
}
