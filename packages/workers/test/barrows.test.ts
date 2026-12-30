import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BARROWS_KIT, combatKitTotals, validateCombatKit } from '../src/combat/trip-kit';
import { classifyRawWorkerExit } from '../../brain/src/outcome-classifier';
import { afterRun, barrowsResultText, doseDue, mustLeave, prayerReserve, tunnelFits, BROTHERS, BROTHER_DATA, BROTHER_ORDER, DOORS, EDGES, decodeRun, doorTiles, nextBrother, puzzleAnswer, tunnelNode, tunnelRoute, type Edge, type Room } from '../src/combat/barrows';

const CONTENT = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content');
const read = (p: string) => readFileSync(resolve(CONTENT, p), 'utf8');
const under = (x: number, z: number) => ({ x: 3520 + x, z: 9664 + z });
const CENTRES: Record<Room, [number, number]> = { g: [14, 13], b: [31, 13], i: [48, 13], l: [14, 30], chest: [31, 30], r: [48, 30], a: [14, 47], t: [31, 47], c: [48, 47] };

test('the door table is that of the server map, and each leaf lies in its passage or on the edge of its room', () => {
    const names = new Map([...read('pack/loc.pack').matchAll(/^(\d+)=barrows_door_([a-p])_[lr]$/gm)].map(m => [Number(m[1]), m[2] as Edge]));
    const map = new Map<Edge, Set<string>>();
    for (const m of read('maps/m55_151.jm2').split('==== LOC')[1]!.matchAll(/^0 (\d+) (\d+): (\d+)/gm)) {
        const edge = names.get(Number(m[3]));
        if (edge) map.set(edge, (map.get(edge) ?? new Set()).add(`${m[1]},${m[2]}`));
    }
    expect(map.size).toBe(16);
    for (const e of EDGES) expect(new Set(Object.values(DOORS[e]).flat().map(t => t.join()))).toEqual(map.get(e)!);
});

test('a tunnel tile names its room or its passage', () => {
    for (const [room, [x, z]] of Object.entries(CENTRES)) expect(tunnelNode(under(x, z))).toBe(room as Room);
    expect(tunnelNode(under(14, 39))).toBe('#c');
    expect(tunnelNode(under(23, 47))).toBe('#d');
    expect(tunnelNode(under(31, 22))).toBe('#l');
    expect(tunnelNode(under(40, 30))).toBe('#j');
    expect(tunnelNode(under(31, 58))).toBe('#a');
    expect(tunnelNode(under(3, 30))).toBe('#b');
    expect(tunnelNode({ x: 3565, z: 3290 })).toBeNull();
});

/** The doors that barrows_shuffle locks for one ladder chamber, its open door and the open door of the chest room. */
const CHAMBER: Record<'a' | 'c' | 'g' | 'i', Edge[]> = { a: ['a', 'b', 'c', 'd'], c: ['a', 'f', 'g', 'h'], g: ['b', 'k', 'n', 'p'], i: ['h', 'm', 'o', 'p'] };

test('each of the 64 layouts has a way from the ladder to the chest through open doors only', () => {
    for (const [ladder, doors] of Object.entries(CHAMBER) as ['a', Edge[]][]) {
        for (const open of doors) {
            for (const chest of ['e', 'i', 'j', 'l'] as const) {
                const locked = new Set<Edge>([...doors, 'e', 'i', 'j', 'l'].filter(e => e !== open && e !== chest) as Edge[]);
                const way = tunnelRoute(ladder, 'chest', locked)!;
                expect(way.at(-1)).toBe('chest');
                expect(way.at(-2)).toBe(`#${chest}`);
                expect(way[0]).toBe(`#${open}`);
                for (const n of way) if (n.startsWith('#')) expect(locked.has(n.slice(1) as Edge)).toBe(false);
                for (let i = 1; i < way.length; i++) expect(doorTiles(way[i - 1]!, way[i]!)).toHaveLength(2);
            }
        }
    }
    expect(tunnelRoute('chest', 'chest', new Set())).toEqual([]);
    expect(tunnelRoute('a', 'chest', new Set(CHAMBER.a))).toBeNull();
});

test('the two variables give the tunnel, the locked doors, the kills and the size of a chest roll', () => {
    const barrows = (1 << 4) | (1 << 8) | (1 << (10 + 1)) | (1 << (10 + 15)) | (3 << 29);
    const kills = 0b101010 | (300 << 6) | (5 << 17);
    const run = decodeRun(barrows, kills);
    expect(run).toMatchObject({ tunnel: 'torag', ladder: 'g', collapsing: false, puzzleSolved: true, potential: 306, kills: 5 });
    expect([...run.locked]).toEqual(['b', 'p']);
    expect([...run.killed]).toEqual(['dharok', 'karil', 'verac']);
    expect(decodeRun(barrows | (1 << 26), kills).collapsing).toBe(true);
    expect(decodeRun(0, 0).tunnel).toBeNull();
});

test('the brother of the tunnel is the last one', () => {
    const fresh = decodeRun(1 << 1, 0);
    expect(nextBrother(fresh)).toBe(BROTHER_ORDER[1]!);
    expect(nextBrother(decodeRun(1 << 1, 0b111101))).toBe('dharok');
});

test('the right puzzle answer is the first model of its six', () => {
    const option = (componentId: number, modelId: number) => ({ componentId, modelId });
    expect(puzzleAnswer([option(1, 6720), option(2, 6721), option(3, 6719)])).toBe(3);
    expect(puzzleAnswer([option(1, 6713), option(2, 6714), option(3, 6715)])).toBe(1);
    expect(puzzleAnswer([{ componentId: 9 }])).toBeNull();
});

test('the brothers have the ids, the hills and the crypts of the server', () => {
    const npcs = read('pack/npc.pack');
    const crypts = read('scripts/minigames/game_barrows/scripts/barrows_crypts.rs2');
    for (const b of BROTHERS) {
        const d = BROTHER_DATA[b];
        expect(npcs).toMatch(new RegExp(`^${d.npc}=barrows_${b}$`, 'm'));
        const [x0, z0, x1, z1] = d.dig;
        expect(crypts).toContain(`inzone(0_55_51_${x0}_${z0}, 0_55_51_${x1}_${z1}, coord) = true) return(3_55_151_${d.crypt.x}_${d.crypt.z})`);
    }
});

test('the trip kit has the tools of both fights and fits the pack', () => {
    const totals = combatKitTotals(BARROWS_KIT);
    for (const id of [952, 1387, 1201, 563, 554, 2434]) expect(totals[id]).toBe(1);
    expect(totals[562]).toBeGreaterThanOrEqual(100);
    // One slot for each stack and each shark: the worn items are not in the pack.
    const slots = BARROWS_KIT.filter(i => i.slot === undefined).reduce((n, i) => n + (i.id === 385 ? i.count : 1), 0);
    expect(slots).toBe(28);
    expect(validateCombatKit(BARROWS_KIT)).toContainEqual({ skill: 'Ranged', level: 70 });
});

test('the prayer stays for Karil only while he is still to come out of his own crypt', () => {
    const none = new Set<never>();
    expect(prayerReserve('verac', { killed: none, tunnel: 'ahrim' })).toBeGreaterThan(0);
    expect(prayerReserve('verac', { killed: none, tunnel: null })).toBeGreaterThan(0);
    expect(prayerReserve('karil', { killed: none, tunnel: 'ahrim' })).toBe(0);
    expect(prayerReserve('verac', { killed: new Set(['karil'] as const), tunnel: 'ahrim' })).toBe(0);
    // Seed 7: 44 points went to the drain of the crypts while Verac took 60 hitpoints.
    expect(prayerReserve('verac', { killed: none, tunnel: 'karil' })).toBe(0);
});

test('the potion is for Karil in the tunnel, and only when the points run out', () => {
    expect(doseDue('karil', { tunnel: 'karil' }, 0)).toBe(true);
    expect(doseDue('karil', { tunnel: 'karil' }, 40)).toBe(false);
    expect(doseDue('karil', { tunnel: 'ahrim' }, 0)).toBe(false);
    expect(doseDue('dharok', { tunnel: 'dharok' }, 0)).toBe(false);
});

test('without food the run leaves before the floor of the session acts', () => {
    expect(mustLeave(70, 70, 0, 104)).toBe(true);
    expect(mustLeave(70, 99, 0, 48)).toBe(false);
    // The floor escapes at two hits of 24 or less, for an account with 99 hitpoints.
    expect(mustLeave(64, 99, 0)).toBe(true);
    expect(mustLeave(65, 99, 0)).toBe(false);
    expect(mustLeave(30, 99, 1)).toBe(false);
});

test('the chest opens without Karil when the pack does not cover him', () => {
    const run = { killed: new Set<never>(), tunnel: 'karil' as const };
    const full = { points: 0, doses: 4, perDose: 31, food: 8 };
    expect(tunnelFits(run, full)).toBe(true);
    expect(tunnelFits(run, { ...full, food: 3 })).toBe(false);
    // Seed 14 without a potion: Karil took 343 hitpoints.
    expect(tunnelFits(run, { ...full, doses: 0, food: 16 })).toBe(false);
    expect(tunnelFits(run, { ...full, doses: 0, food: 17 })).toBe(true);
    expect(tunnelFits({ ...run, tunnel: 'verac' }, { ...full, doses: 0, food: 0 })).toBe(true);
    expect(tunnelFits({ ...run, killed: new Set(['karil'] as const) }, { ...full, doses: 0, food: 0 })).toBe(true);
});

test('the bench run with Karil in the tunnel is one that the server can deal', () => {
    const run = decodeRun(2_897_992, 0);
    expect(run).toMatchObject({ tunnel: 'karil', ladder: 'a', collapsing: false, puzzleSolved: false });
    expect([...run.locked].sort()).toEqual(['b', 'c', 'd', 'i', 'j', 'l']);
    expect(tunnelRoute('a', 'chest', run.locked)).not.toBeNull();
});

test('after a run the floor of the session has its own rule again', () => {
    expect(afterRun(-1, () => 5)).toBeUndefined();
    let tick = 1000;
    const rule = afterRun(1000, () => tick)!;
    expect(rule()).toBe(true);
    tick = 1091;
    expect(rule()).toBe(false);
});

test('the controller reads a trip without food as a missing supply, and a chest as one unit', () => {
    const fight = { hpLost: 90, foods: 11, hpMin: 18, supplies: { 562: -24 }, loot: {}, ammoUsed: 14, failure: '' };
    const early = barrowsResultText({ ticks: 550, failure: 'combat incomplete', banked: true, result: { ...fight, ok: false, chests: [], reason: 'out of food' } });
    const exit = { activityId: 'combat:barrows', account: 'CombatTester', reason: early, durationMs: 220_000 };
    expect(classifyRawWorkerExit({ ...exit, exitCode: 1, status: 'fail', stdout: `RESULT fail ${early}` }).kind).toBe('missing_supply');
    const full = barrowsResultText({ ticks: 1441, failure: '', banked: true, result: { ...fight, ok: true, chests: [{ ticks: 838 }], reason: 'out of food' } });
    expect(full).toContain('chests=1 units=1 ticks=1441 per=838');
    expect(classifyRawWorkerExit({ ...exit, reason: full, exitCode: 0, status: 'ok', stdout: `RESULT ok ${full}` }).kind).toBe('target_met');
});
