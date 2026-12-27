// The tail search from a live account's own state (LiveStart): its skill XP, coins and law runes after the played rows,
// in place of a new account that played the same rows.
import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { SKILLS } from '../src/haggis/model';
import {
    fastSimulateForTest, liveStartFromStatus, loadIronmanAccountOrder, loadIronmanActivities, simulateIronmanSchedule,
} from '../src/ironman-model';
import type { LiveStart } from '../src/ironman-schedule';

const SNAP = { takenAt: 'none', boards: new Map() };

// HaggisIron's status after its 30 played rows (cook-catherby): Magic 99,500 and 9,038 coins.
const HAGGIS_30: Record<typeof SKILLS[number], number> = {
    attack: 2021602, defence: 1420777, strength: 1715427, hitpoints: 1111210, ranged: 0, prayer: 303237, magic: 99500,
    cooking: 1000200, woodcutting: 999500, fletching: 1375, fishing: 999425, firemaking: 1000250, crafting: 103397,
    smithing: 447422, mining: 1021125, herblore: 76125, agility: 315175, thieving: 1011652, runecraft: 0,
};
const LIVE: LiveStart = { at: 30, xp: HAGGIS_30, coins: 9038, laws: 0 };

const moveAfter = (order: readonly string[], moves: [string, string][]) => {
    const o = [...order];
    for (const [row, anchor] of moves) { o.splice(o.indexOf(row), 1); o.splice(o.indexOf(anchor) + 1, 0, row); }
    return o;
};

test('liveStartFromStatus reads skill XP, and coins and laws from the bank and pack', () => {
    const skills = SKILLS.map(k => ({ name: k[0]!.toUpperCase() + k.slice(1), xp: HAGGIS_30[k] }));
    const status = { skills: [...skills, { name: 'Stat18', xp: 0 }], bank: [{ id: 995, count: 9000 }, { id: 563, count: 4 }], inventory: [{ id: 995, count: 38 }] };
    expect(liveStartFromStatus(status, 30)).toEqual({ ...LIVE, laws: 4 });
    expect(() => liveStartFromStatus({ ...status, bank: null }, 30)).toThrow(/has not read the bank/);
    expect(() => liveStartFromStatus({ ...status, skills: skills.slice(1) }, 30)).toThrow(/no XP for attack/);
});

test('the Magic tail move is better from a new account and worse from HaggisIron\'s live state', () => {
    // The order before the Superheat row: its Magic XP before the alch row changes the Magic rows the move is about.
    const acts = loadIronmanActivities().filter(a => a.id !== 'smith-superheat-shop-99');
    const base = loadIronmanAccountOrder('HaggisIron')!.filter(id => id !== 'smith-superheat-shop-99');
    const moved = moveAfter(base, [
        ['rune-mysteries', 'craft-flax'], ['water-talisman', 'rune-mysteries'], ['curse-kit', 'smith-iron-furnace'],
        ['body-talisman', 'magic-alch-lundail'], ['magic-66-curse', 'body-talisman'], ['magic-curse-99', 'magic-66-curse'],
    ]);
    expect(moved.slice(0, 30)).toEqual(base.slice(0, 30));
    const sum = (order: string[], live?: LiveStart) => simulateIronmanSchedule(order, acts, SNAP, 'realistic', live).boardTickSum;
    expect(sum(moved) - sum(base)).toBeLessThan(0);
    expect(sum(moved, LIVE) - sum(base, LIVE)).toBeGreaterThan(0);
    // From the live state, Magic is 99 at the alch row, so the curse rows after it have no Magic left to train.
    const live = simulateIronmanSchedule(base, acts, SNAP, 'realistic', LIVE);
    const alch = live.order.find(s => s.id === 'magic-alch-lundail')!;
    expect(live.boards.find(b => b.id === 'magic')!.finish).toBeLessThanOrEqual(alch.end);
}, 30_000);

test('the fast simulation gives the same score as trySimulate from a live state', () => {
    const acts = loadIronmanActivities();
    const base = loadIronmanAccountOrder('HaggisIron')!;
    const slow = simulateIronmanSchedule(base, acts, SNAP, 'realistic', LIVE);
    const fast = fastSimulateForTest(base, acts, SNAP, 'realistic', undefined, LIVE);
    expect(fast.ok && fast.boardTickSum).toBe(slow.boardTickSum);
    // A skill at 99 in the live state and not in the simulation finishes at the end of the played rows.
    const at99 = { ...LIVE, xp: { ...HAGGIS_30, herblore: 1_000_000 } };
    const r = simulateIronmanSchedule(base, acts, SNAP, 'realistic', at99);
    expect(r.boards.find(b => b.id === 'herblore')!.finish).toBe(r.order[29]!.end);
    expect(fastSimulateForTest(base, acts, SNAP, 'realistic', undefined, at99)).toMatchObject({ ok: true, boardTickSum: r.boardTickSum });
}, 30_000);

test('ironman-cli --account searches from the live status and refuses a missing one without --from-new', () => {
    const cli = join(import.meta.dir, '..', 'src', 'ironman-cli.ts');
    const r = Bun.spawnSync([process.execPath, cli, '--account', 'HaggisIron', '--keep', '30', '--status', join(import.meta.dir, 'no-such-status.json'), '--write-account'], { stderr: 'pipe', stdout: 'pipe' });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr.toString()).toContain('--from-new');
});
