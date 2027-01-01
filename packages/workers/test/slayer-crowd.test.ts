import { expect, test } from 'bun:test';
import { ATOLL_GUARD_CAMP } from '../src/combat/atoll-guards';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '../../core/src/inprocess';
import { startPrayerGuard } from '../../core/src/prayer-guard';
import { cheapestSite } from '../../core/src/site-census';
import { parseWaitOffline, shouldWaitOffline, waitOfflineText } from '../../core/src/wait-offline';
import { LIVE_SERVER } from '../../core/src/websocket-proxy';
import { CROWD_LOOK_MS, CROWD_MAX_LOOKS, crowdLeaves, isCrowdStall, meanOthers, pickSlayerSite, slayerKillTicks, SLAYER_SITE_STOCK, waitCrowdGone } from '../src/combat/slayer-crowd';
import {
    ALL_SLAYER_CAMPS, CAMP_ROOMS, parseSlayerTrainingArgs, readSlayerCensus, resumesAtCamp, runSlayerTraining, shouldDropStalledSlayerTarget, slayerCamps, SLAYER_CAMPS,
    slayerSiteBox, STRONG_SLAYER_CAMPS, turaelReplaces,
} from '../src/combat/slayer-training';

const hounds = ALL_SLAYER_CAMPS.hellhounds;

test('every camp has its hitpoints and its respawn interval from the server data', () => {
    const content = join(import.meta.dir, '../../../vendor/rs-sdk/server/content');
    if (!existsSync(join(content, 'pack/npc.pack'))) return;
    const id = new Map(readFileSync(join(content, 'pack/npc.pack'), 'utf8').split(/\r?\n/).map(l => { const [n, name] = l.split('='); return [name!, Number(n)] as const; }));
    const stats = new Map<number, { hp: number; respawn: number }>();
    for (const file of readdirSync(join(content, 'scripts'), { recursive: true }) as string[]) {
        if (!file.endsWith('.npc')) continue;
        for (const part of readFileSync(join(content, 'scripts', file), 'utf8').split(/^\[/m).slice(1)) {
            const n = id.get(part.slice(0, part.indexOf(']')));
            if (n !== undefined) stats.set(n, { hp: Number(/^hitpoints=(\d+)/m.exec(part)?.[1] ?? 1), respawn: Number(/^respawnrate=(\d+)/m.exec(part)?.[1] ?? 50) });
        }
    }
    const camps = [...Object.values(ALL_SLAYER_CAMPS), ...Object.values(STRONG_SLAYER_CAMPS), ATOLL_GUARD_CAMP];
    expect(Object.keys(SLAYER_SITE_STOCK).length).toBe(camps.length);
    for (const camp of camps) {
        const ids = camp.ids;
        const centres = Object.values(CAMP_ROOMS).find(rooms => rooms[0]!.x === camp.x && rooms[0]!.z === camp.z) ?? [camp];
        const spawns: number[] = [];
        for (let mx = (camp.x - 32) >> 6; mx <= (camp.x + 32) >> 6; mx++) for (let mz = (camp.z - 32) >> 6; mz <= (camp.z + 32) >> 6; mz++) {
            const map = join(content, `maps/m${mx}_${mz}.jm2`);
            if (!existsSync(map)) continue;
            for (const line of (readFileSync(map, 'utf8').split('==== NPC ====')[1] ?? '').split('====')[0]!.split(/\r?\n/)) {
                const m = /^(\d) (\d+) (\d+): (\d+)$/.exec(line.trim());
                if (!m || Number(m[1]) !== camp.level || !ids.includes(Number(m[4]))) continue;
                const x = mx * 64 + Number(m[2]), z = mz * 64 + Number(m[3]);
                if (centres.some(c => Math.max(Math.abs(c.x - x), Math.abs(c.z - z)) <= 15)) spawns.push(Number(m[4]));
            }
        }
        const rate = spawns.reduce((n, i) => n + 1 / stats.get(i)!.respawn, 0);
        const hp = spawns.reduce((n, i) => n + stats.get(i)!.hp / stats.get(i)!.respawn, 0) / rate;
        const row = SLAYER_SITE_STOCK[`${camp.x},${camp.z}`]!;
        if (Math.abs(row[0] - hp) > 0.51 || Math.abs(row[1] - 1 / rate) > 0.06) throw Error(`${camp.x},${camp.z}: [${hp.toFixed(1)}, ${(1 / rate).toFixed(1)}]`);
    }
});

test('a crowd at the statue can make the Karamja monkeys the better camp', () => {
    const camps = [ATOLL_GUARD_CAMP, ALL_SLAYER_CAMPS.monkeys];
    expect(pickSlayerSite(camps, [0, 0], 32)).toBe(0);
    expect(pickSlayerSite(camps, [10, 0], 32)).toBe(1);
    expect(isCrowdStall(ATOLL_GUARD_CAMP, 10, 0)).toBe(true);
    expect(crowdLeaves(ATOLL_GUARD_CAMP, 32, 10)).toBe(true);
});

test('the hellhound price follows the live kill rate, and a crowd sells the task only when enough kills are left', () => {
    // DeadHaggis tick record: 86 ticks a kill beside 5.9 other players, 125 beside 9.3.
    expect(Math.abs(slayerKillTicks(hounds, 5.9) - 86)).toBeLessThan(2);
    expect(Math.abs(slayerKillTicks(hounds, 9.3) - 125)).toBeLessThan(2);
    expect(slayerKillTicks(hounds, 0)).toBeLessThan(50);
    // The live stop: 34 of 59 left beside 10 others.
    expect(crowdLeaves(hounds, 34, 10)).toBe(true);
    expect(crowdLeaves(hounds, 8, 10)).toBe(false);
    expect(crowdLeaves(hounds, 59, 4)).toBe(false);
    expect(crowdLeaves(hounds, 59, 0)).toBe(false);
    // No kill for 186 ticks counts as the kill time, but never in an empty camp.
    expect(crowdLeaves(hounds, 10, 5, 186)).toBe(true);
    expect(crowdLeaves(hounds, 10, 0, 186)).toBe(false);
});

test('the crowd wait ends after three good counts in a row, at the last look, at a feed fault and at a stop', async () => {
    const run = async (counts: (number | null)[], stopAt = Infinity) => {
        let looks = 0, slept = 0;
        const out = await waitCrowdGone({ others: 6, holds: n => crowdLeaves(hounds, 66, n), count: async () => counts[Math.min(looks++, counts.length - 1)]!,
            sleep: async ms => { slept += ms; }, stop: () => looks >= stopAt });
        return { ...out, slept: slept / CROWD_LOOK_MS };
    };
    // The usual five players at the hellhounds end the wait, and six do not.
    expect(await run([7, 5, 5, 6, 5, 4, 5])).toEqual({ end: 'clear', looks: 7, others: 5, slept: 7 });
    expect(await run([9])).toEqual({ end: 'timeout', looks: CROWD_MAX_LOOKS, others: 9, slept: CROWD_MAX_LOOKS });
    expect(await run([9, null])).toEqual({ end: 'feed-error', looks: 2, others: 9, slept: 2 });
    expect(await run([9], 3)).toEqual({ end: 'stopped', looks: 4, others: 9, slept: 4 });
});

test('a stall beside other players is a crowd, and hits with no credit stay a fault', () => {
    expect(isCrowdStall(hounds, 10, 0)).toBe(true);
    expect(isCrowdStall(hounds, 10, 116)).toBe(true);
    expect(isCrowdStall(hounds, 10, 232)).toBe(false);
    expect(isCrowdStall(hounds, 0, 0)).toBe(false);
    let mean = meanOthers(undefined, 10);
    expect(mean).toBe(10);
    for (let i = 0; i < 50; i++) mean = meanOthers(mean, 0);
    expect(mean).toBeGreaterThan(3);
    expect(mean).toBeLessThan(4);
});

test('Turael replaces a hellhound task and keeps a task of his own table, which waits logged out', () => {
    expect(turaelReplaces('hellhounds')).toBe(true);
    expect(turaelReplaces('wolves')).toBe(false);
    const line = 'RESULT fail Slayer Error: contested wolves left=4 ' + waitOfflineText(1500);
    expect(parseWaitOffline(line)).toBe(1500);
    // The same line again is no fault: the runner waits again.
    expect(shouldWaitOffline(line, 6, line)).toBe(1500);
});

test('a task with two camps takes the other one only when its price is lower', () => {
    const spiders = slayerCamps('spiders', () => 99);
    expect(spiders).toEqual([STRONG_SLAYER_CAMPS.spiders!, SLAYER_CAMPS.spiders]);
    expect(slayerCamps('spiders', () => 60)).toEqual([SLAYER_CAMPS.spiders]);
    expect(pickSlayerSite(spiders, [0, 0], 30)).toBe(0);
    expect(pickSlayerSite(spiders, [1, 0], 30)).toBe(0);
    expect(pickSlayerSite(spiders, [9, 0], 30)).toBe(1);
    expect(pickSlayerSite(spiders, [9, 9], 30)).toBe(0);
    expect(cheapestSite<'a' | 'b'>({ a: 100, b: 91 }, 'a')).toBe('a');
    expect(cheapestSite<'a' | 'b'>({ a: 100, b: 89 }, 'a')).toBe('b');
});

test('the census counts the other players in both hellhound chambers, and practice takes only the named task', async () => {
    const box = slayerSiteBox(hounds);
    expect(box).toEqual({ minX: 2845, maxX: 2884, minZ: 9820, maxZ: 9855, level: 0 });
    const rows = [[1, 'Tank', 2870, 9826, 0, 126], [2, 'NotHaggis', 2860, 9840, 0, 123], [3, 'Gate', 2924, 9803, 0, 60]] as never;
    const live = await readSlayerCensus('NotHaggis', LIVE_SERVER, { task: 'hellhounds', players: 9 }, async () => rows);
    expect(live!('hellhounds', box)).toBe(1);
    expect(await readSlayerCensus('NotHaggis', LIVE_SERVER, undefined, async () => { throw Error('feed'); })).toBeNull();
    expect(await readSlayerCensus('test', 'localhost')).toBeNull();
    const practice = await readSlayerCensus('test', 'localhost', { task: 'hellhounds', players: 9 });
    expect([practice!('hellhounds', box), practice!('wolves', box)]).toEqual([9, 0]);
    expect(parseSlayerTrainingArgs(['test', '9', 'CROWD=hellhounds:10', 'CAP=90'])).toEqual({ account: 'test', cap: 90, target: 9, crowd: { task: 'hellhounds', players: 10 } });
    expect(parseSlayerTrainingArgs(['test', '9', 'CROWD=hellhounds:10,0', 'CAP=90']).crowd).toEqual({ task: 'hellhounds', players: 10, then: 0 });
    expect(() => parseSlayerTrainingArgs(['test', '9', 'CROWD=10'])).toThrow('Usage');
});

test('a target that another player holds before our first hit is dropped at once', () => {
    const chase = { now: 103, victimSince: 100, lastProgressTick: 103, refusalTick: -1, targetedByOther: true };
    expect(shouldDropStalledSlayerTarget({ ...chase, hit: false })).toBe(true);
    expect(shouldDropStalledSlayerTarget({ ...chase, hit: true })).toBe(false);
});

/** A goblin camp where another player fights the only goblin, or where nobody else stands. */
async function heldCamp(others: number, target = 2, chase = false): Promise<{ error: string; ticks: number; attacked: number[] }> {
    let tick = 0;
    const attacked: number[] = [];
    const pages = [
        { text: '', options: [{ index: 4, text: 'How am I doing so far?' }] },
        { options: [{ index: 0, text: 'Continue' }] },
        { text: '', options: [{ index: 6, text: "That's all thanks." }] },
    ];
    const nearbyPlayers = Array.from({ length: others }, (_, i) => ({ index: 700 + i, name: 'Other' + i, x: 2955, z: 3501, combatLevel: 60 }));
    const goblin = { index: 17, id: SLAYER_CAMPS.goblins.ids[0]!, name: 'Goblin', x: 2955, z: 3500, distance: 1, hp: 5, maxHp: 12, inCombat: true, targetIndex: 32768 + 700, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    // The first goblin stays out of reach of a player who moves on each tick, as dwarf 511 did (hosted run 52697452811, seed 14).
    const free = { ...goblin, inCombat: false, targetIndex: -1, hp: null };
    const runaway = [{ ...free, z: 3512, distance: 12 }, { ...free, index: 18, x: 2966, z: 3488, distance: 13 }];
    const session = {
        name: 'test',
        tick: () => tick,
        onTick(cb: () => void) { queueMicrotask(() => { tick++; cb(); }); return () => {}; },
        direct: async (a: { type: string; npcIndex?: number }) => { if (a.type === 'interactNpc') attacked.push(a.npcIndex!); return { success: true }; },
        sdk: {
            getState: () => ({
                player: { combatLevel: 100, hp: 99, worldX: chase ? 2953 + tick % 2 : 2954, worldZ: 3500, level: 0 },
                recentDialogs: tick >= 2 ? [{ observationId: 22, text: ["You're currently assigned to kill goblins; only 15 more to go."] }] : [],
                nearbyNpcs: chase ? runaway : others ? [{ ...goblin }] : [], nearbyPlayers, prayers: { prayerPoints: 99 },
            }),
            getSkill: (name: string) => name === 'Slayer' ? { baseLevel: 1, experience: 0 } : { baseLevel: 99, experience: 1_000_000 },
            getEquipment: () => [{ slot: 3, id: 1333, name: 'Rune scimitar' }],
            getInventory: () => [{ slot: 1, id: 4155 }, { slot: 0, id: 385 }, { slot: 2, id: 995, count: 1100 }],
            sendUseItem: async () => ({ success: true }),
            getDialog: () => pages[tick] ? { ...pages[tick], isOpen: true, pageId: String(tick) } : null,
            clickDialogByText: async () => ({ success: true }),
            sendClickDialog: async () => ({ success: true }),
        },
        bot: { attack: async () => ({ success: true }) },
    } as unknown as Session;
    const guard = startPrayerGuard({ sdk: session.sdk, tick: session.tick, onTick: () => () => {}, direct: async () => {} });
    try {
        await runSlayerTraining(session, target, 600, () => false);
        return { error: '', ticks: tick, attacked };
    } catch (e) {
        return { error: String(e), ticks: tick, attacked };
    } finally { guard.stop(); }
}

test('a held camp and an empty camp of Turael end with a logged-out wait', async () => {
    const held = await heldCamp(3);
    expect(held.error).toBe('Error: contested goblins left=15 wait_offline=1500');
    expect(held.ticks).toBeLessThan(110);
    // A full 1-99 run that logs in again at the camp goes on there: this session has no bank to open.
    expect((await heldCamp(3, 99)).error).toBe('Error: contested goblins left=15 wait_offline=1500');
    expect(resumesAtCamp({ worldX: 2868, worldZ: 9833, level: 0 })).toBe(true);
    expect(resumesAtCamp({ worldX: 3185, worldZ: 3436, level: 0 })).toBe(false);
    const empty = (await heldCamp(0)).error;
    expect(empty).toMatch(/^Error: no Slayer credit after \d+ ticks on goblins left=15 wait_offline=200$/);
    expect(shouldWaitOffline(empty, 0)).toBe(200);
});

test('a target that stays out of reach is left for another one', async () => {
    const { attacked } = await heldCamp(0, 2, true);
    expect(attacked[0]).toBe(17);
    expect(attacked).toContain(18);
});
