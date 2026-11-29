import { describe, it, expect } from 'vitest';
import { Session } from '../../src/sim/Session';
import { Simulation } from '../../src/sim/Simulation';
import { encodeSave, decodeSave, encodeSim, decodeSim } from '../../src/sim/save';
import { serialize, deserialize } from '../../src/sim/core/serialize';
import { gzip, gunzip } from '../../src/worker/compress';

function busySession(seed: number): Session {
  const s = new Session({ seed });
  s.step(1500);
  s.run({ kind: 'event', event: 'iceAge' });
  s.run({ kind: 'terraform', mode: 'wall', x: 120, y: 120, radius: 8 });
  s.run({ kind: 'event', event: 'plague' });
  s.step(400);
  return s;
}

describe('save and load', () => {
  it('a loaded world is identical (same state hash) and continues exactly like the original', async () => {
    const s = busySession(61);
    const bytes = await gzip(encodeSave(s.sim, s.log));
    const c = decodeSave(await gunzip(bytes));
    expect(c.sim.hash()).toBe(s.sim.hash());
    expect(c.log).toEqual(s.log);
    s.step(1200);
    c.sim.step(1200);
    expect(c.sim.hash()).toBe(s.sim.hash());
  });

  it('the command log in a save replays to the same world from the seed', () => {
    const s = busySession(62);
    const c = decodeSave(encodeSave(s.sim, s.log));
    const loaded = new Session(c.sim, c.log);
    expect(Session.replay({ seed: 62 }, loaded.log, loaded.sim.tick).hash()).toBe(s.sim.hash());
  });

  it('refuses files that are not saves, and objects it does not know how to save', () => {
    expect(() => decodeSave(new TextEncoder().encode('hello, this is not a save file'))).toThrow(/not a saved/);
    class Mystery {
      x = 1;
    }
    expect(() => serialize({ m: new Mystery() }, {})).toThrow(/add it to the save registry/);
  });

  it('keeps shared references shared, and odd numbers exact', () => {
    const shared = new Float32Array([1, 2, 3]);
    const data = { a: shared, b: shared, n: [-0, Infinity, -Infinity, NaN, 0.1 + 0.2], m: new Map([[1, 'x']]), s: new Set(['y']), u: undefined };
    const back = deserialize(serialize(data, {}), {}) as typeof data;
    expect(back.a).toBe(back.b);
    expect(Array.from(back.a)).toEqual([1, 2, 3]);
    expect(Object.is(back.n[0], -0)).toBe(true);
    expect(back.n.slice(1, 3)).toEqual([Infinity, -Infinity]);
    expect(Number.isNaN(back.n[3])).toBe(true);
    expect(back.n[4]).toBe(0.1 + 0.2);
    expect(back.m.get(1)).toBe('x');
    expect(back.s.has('y')).toBe(true);
    expect('u' in back && back.u === undefined).toBe(true);
  });
});

describe('bookmarks', () => {
  it('returning to a bookmark restores that moment exactly, and can itself be undone', async () => {
    const s = new Session({ seed: 63 });
    s.step(1000);
    const markHash = s.sim.hash();
    const b = s.addBookmark('day 0.8', await gzip(encodeSim(s.sim)));
    s.run({ kind: 'event', event: 'drought' });
    s.step(800);
    const laterHash = s.sim.hash();
    const laterLog = s.log.length;
    s.returnTo(b, decodeSim(await gunzip(b.data)));
    expect(s.sim.hash()).toBe(markHash);
    expect(s.log.length).toBe(0);
    const u = s.undo();
    expect(u?.label).toContain('day 0.8');
    expect(s.sim.hash()).toBe(laterHash);
    expect(s.log.length).toBe(laterLog);
  });

  it('keeps the last 10 bookmarks', () => {
    const s = new Session({ seed: 64, founders: 0 });
    for (let k = 0; k < 13; k++) s.addBookmark(`b${k}`, new Uint8Array(1));
    expect(s.bookmarks.length).toBe(Session.BOOKMARK_LIMIT);
    expect(s.bookmarks[0].label).toBe('b3');
  });

  it('a bookmarked world is a real copy: changing the game afterwards does not change it', async () => {
    const s = new Session({ seed: 65 });
    s.step(500);
    const sim2: Simulation = decodeSim(encodeSim(s.sim));
    s.run({ kind: 'cull', x: 128, y: 128, radius: 200 });
    expect(sim2.population.store.count).toBeGreaterThan(0);
  });
});
