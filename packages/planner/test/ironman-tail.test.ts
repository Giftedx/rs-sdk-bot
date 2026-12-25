// The tail search of a live account's order (ironman-cli.ts --account <name> --keep <n>) and the quest rows split by
// what their XP is worth: the rows with no XP, or XP only in skills at 99 by then, wait until after Hero's Quest.
import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    IRONMAN_SEEDS_FILE, loadIronmanAccountOrder, loadIronmanActivities, loadIronmanNextOrder, loadIronmanSeeds,
    loadIronmanAccountCuts, optimizeIronmanTail, simulateIronmanSchedule, writeIronmanAccountOrder, writeIronmanSeed,
} from '../src/ironman-model';

const SNAP = { takenAt: 'none', boards: new Map() };

test('optimizeIronmanTail keeps the played rows in place and is never worse than the base order', () => {
    const acts = loadIronmanActivities();
    const base = loadIronmanAccountOrder('HaggisIron')!;
    const baseSum = simulateIronmanSchedule(base, acts, SNAP, 'realistic').boardTickSum;
    const keep = 40;
    const r = optimizeIronmanTail(acts, SNAP, 'realistic', base, keep);
    const order = r.order.map(s => s.id);
    expect(order.slice(0, keep)).toEqual(base.slice(0, keep));
    expect([...order].sort()).toEqual([...base].sort());
    expect(r.boardTickSum).toBeLessThanOrEqual(baseSum);
    // A base that misses rows gets them after the kept rows; unknown kept rows are refused.
    const short = base.filter(id => id !== 'qp-early-late');
    expect(optimizeIronmanTail(acts, SNAP, 'realistic', short, keep).order.map(s => s.id)).toContain('qp-early-late');
    expect(() => optimizeIronmanTail(acts, SNAP, 'realistic', ['no-such-row', ...base], 1)).toThrow(/not all known rows/);
}, 60_000);

test('the late quest rows hold only quests whose XP is dead or none; HaggisIron runs them after Hero\'s Quest', () => {
    const byId = new Map(loadIronmanActivities().map(a => [a.id, a]));
    // Server quest scripts: stat_advance tenths x2.5 at 25x. Shield of Arrav and the five free quests give no XP.
    expect(byId.get('qp-free-early')!.xp).toBeUndefined();
    expect(byId.get('qp-free-late')!.xp).toBeUndefined();
    expect(byId.get('qp-early-xp')!.xp).toEqual({ crafting: 96400 });
    expect(byId.get('qp-early-late')!.xp).toEqual({ thieving: 37500, woodcutting: 50000, cooking: 38125 });
    expect(byId.get('qp-mid-late')!.xp).toEqual({ thieving: 44375 });
    // QP of the parts adds up to the old rows: 17, 22 and 10.
    const qp = (...ids: string[]) => ids.reduce((n, id) => n + (byId.get(id)!.qp ?? 0), 0);
    expect([qp('qp-free-early', 'qp-free-late'), qp('qp-early-xp', 'qp-early-late'), qp('qp-mid-skilling', 'qp-mid-late')]).toEqual([17, 22, 10]);
    // Hero's Quest needs Shield of Arrav and Lost City, so those stay in the early rows.
    expect(byId.get('heroes-quest')!.requires).toEqual(expect.arrayContaining(['qp-free-early', 'qp-mid-skilling']));
    const own = loadIronmanAccountOrder('HaggisIron')!;
    const heroes = own.indexOf('heroes-quest');
    for (const id of ['qp-free-late', 'qp-early-late', 'qp-mid-late']) expect(own.indexOf(id)).toBeGreaterThan(heroes);
    // The rows the account played keep the shared order's index (plan-stages.test.ts PLAYED).
    expect(own.slice(0, 30)).toEqual(loadIronmanSeeds('realistic')[0]!.slice(0, 30));
});

test('writeIronmanAccountOrder stores one account order or the next order and keeps the rest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seeds-'));
    try {
        const path = join(dir, 'seeds.json');
        writeFileSync(path, readFileSync(IRONMAN_SEEDS_FILE, 'utf8'));
        writeIronmanAccountOrder('Other', ['a', 'b'], path);
        expect(loadIronmanAccountOrder('Other', path)).toEqual(['a', 'b']);
        expect(loadIronmanAccountOrder('HaggisIron', path)).toEqual(loadIronmanAccountOrder('HaggisIron'));
        expect(loadIronmanNextOrder(path)).toEqual(loadIronmanNextOrder());
        writeIronmanAccountOrder(undefined, ['c'], path);
        expect(loadIronmanNextOrder(path)).toEqual(['c']);
        expect(loadIronmanAccountOrder('Other', path)).toEqual(['a', 'b']);
        expect(loadIronmanSeeds('realistic', path)).toEqual(loadIronmanSeeds('realistic'));
        // Both writers keep the cuts of the accounts.
        writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), cuts: { Other: ['x'] } }));
        writeIronmanAccountOrder('Third', ['d'], path);
        writeIronmanSeed('floor', ['e'], path);
        expect(loadIronmanAccountCuts('Other', path)).toEqual(['x']);
        expect(loadIronmanAccountCuts('Third', path)).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
