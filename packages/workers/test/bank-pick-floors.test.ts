import { expect, test } from 'bun:test';
import { knownBankRecords, knownBankRecordsFor, planTripOutcome } from '../../core/src/trip';
import { createWorld, rsPathLength } from '../../core/src/world';
import { BANK_FLOOR_TILES, UNDERGROUND_Z, bankRetryTarget, nearestBankRecord, openableBankRecords } from '../src/quest/prep-utils';
import { ALL_ALTARS, altarExit } from '../src/runecraft/altars';
import { nearestBanks } from '../src/quest/sweep-plan';

const banks = () => knownBankRecords().filter(b => !/duel-arena|chest|mage-bank/i.test(b.site ?? ''));

test('the Yanille Magic Guild upper floor banks at Yanille, not at the Gnome Stronghold upper floor', () => {
    // Live IronKilt stood at 2595,3088 level 1 (the guild store floor) and walked to the Gnome Stronghold bank.
    const pick = nearestBankRecord(banks(), { worldX: 2595, worldZ: 3088, level: 1 });
    expect(pick).toBeDefined();
    expect(pick!.level).toBe(0);
    expect(Math.max(Math.abs(pick!.x - 2595), Math.abs(pick!.z - 3088))).toBeLessThanOrEqual(30);
});

test('a floor change costs BANK_FLOOR_TILES tiles, so a bank on the same floor wins when it is as near', () => {
    const list = [{ x: 10, z: 0, level: 0 }, { x: 10 + BANK_FLOOR_TILES - 1, z: 0, level: 1 }];
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 0, level: 1 })).toBe(list[1]);
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 0, level: 0 })).toBe(list[0]);
    expect(nearestBankRecord([], { worldX: 0, worldZ: 0, level: 0 })).toBeUndefined();
});

test('an open with no target that fails walks to the nearest openable bank once', () => {
    const banks = [
        { site: 'bank:ardougne-south', x: 2655, z: 3283, level: 0 },
        { site: 'bank:ardougne-north', x: 2618, z: 3332, level: 0 },
        { site: 'chest:castle-wars', x: 2443, z: 3083, level: 0 },
    ];
    // Route chain 50031089695 seed 9: the knight farm ended at 2666,3312 with no booth in reach.
    const at = { worldX: 2666, worldZ: 3312, level: 0 };
    expect(bankRetryTarget(undefined, banks, at)?.site).toBe('bank:ardougne-south');
    // A caller's bank, or a bank already walked to, is not retried; nor is a chest site.
    expect(bankRetryTarget({ x: 2618, z: 3332 }, banks, at)).toBeUndefined();
    expect(bankRetryTarget(undefined, banks, undefined)).toBeUndefined();
    expect(openableBankRecords(banks).map(b => b.site)).toEqual(['bank:ardougne-south', 'bank:ardougne-north']);
});

test('the Troll Stronghold underground banks on the surface near it, not in the Mage Arena cellar', () => {
    // Live IronKilt plan-61 stood at 2827,10065 level 1 and walked to the cellar bank at 2534,4714 with no route.
    const pick = nearestBankRecord(openableBankRecords(knownBankRecords()), { worldX: 2827, worldZ: 10065, level: 1 });
    expect(pick?.site).toBe('bank:seers-village-bank:0');
});

test('a player in a rune altar banks near the exit of the altar', () => {
    const pick = (x: number, z: number) => nearestBankRecord(openableBankRecords(knownBankRecords()), { worldX: x, worldZ: z, level: 0 });
    // Live Haggisnt stood in the Air altar at 2843,4832 and walked to Seers Village. The portal leads to 2983,3288.
    expect(pick(2843, 4832)).toMatchObject({ x: 3013, z: 3355 });
    // Each altar takes the bank that its outside tile takes.
    for (const a of ALL_ALTARS) expect([a.name, pick(a.inside.x, a.inside.z)]).toEqual([a.name, pick(a.outside.x, a.outside.z)]);
    // The rune essence mine is no altar.
    expect(altarExit({ worldX: 2911, worldZ: 4832, level: 0 })).toBeUndefined();
});

test('an underground tile counts at its surface z against surface banks', () => {
    const list = [{ x: 0, z: 3700, level: 0 }, { x: 0, z: 4700, level: 0 }];
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 3600 + UNDERGROUND_Z, level: 0 })).toBe(list[0]);
    expect(nearestBankRecord(list, { worldX: 0, worldZ: 4600, level: 0 })).toBe(list[1]);
});

test('a bank off the walker map is not openable', () => {
    const list = [{ site: 'bank:mage-arena-bank:0', x: 2534, z: 4714, level: 0 }, { site: 'bank:seers-village-bank:0', x: 2727, z: 3493, level: 0 }];
    expect(openableBankRecords(list).map(b => b.site)).toEqual(['bank:seers-village-bank:0']);
    expect(openableBankRecords(knownBankRecords()).some(b => b.x === 2534 && b.z === 4714)).toBe(false);
});

test('on the Morytania surface, Fenkenstrain castle banks at Canifis and plans teleports from Canifis bank', async () => {
    const fenk = { x: 3552, z: 3548, level: 0 };
    const pick = nearestBankRecord(openableBankRecords(knownBankRecordsFor(fenk)), { worldX: fenk.x, worldZ: fenk.z, level: 0 });
    expect(pick?.site).toBe('bank:canifis-bank:0');
    // Outside Morytania, Canifis bank stays excluded.
    expect(knownBankRecordsFor({ x: 3254, z: 3420, level: 0 }).some(b => b.site === 'bank:canifis-bank:0')).toBe(false);
    // Underground Paterdomus cellar (z >= 6400) is not on the Morytania surface: nearestBanks must not pick Canifis.
    expect((nearestBanks({ x: 3425, z: 9895, level: 0 }) as Array<{ site?: string }>).some(b => b.site === 'bank:canifis-bank:0')).toBe(false);
    expect((nearestBanks(fenk)[0] as { site?: string } | undefined)?.site).toBe('bank:canifis-bank:0');
    // Standing at Canifis bank with teleport runes banked, planTripOutcome withdraws runes at Canifis instead of walking out.
    const world = createWorld({ pathLength: await rsPathLength() });
    const acct = { skills: { attack: 80, defence: 99, hitpoints: 95, magic: 70, agility: 70 }, varps: {}, items: [], counts: {}, coins: 0, unlocks: ['complete:priestperil'] };
    const stock = { coins: 40_000, items: { lawrune: 10, airrune: 100, waterrune: 50, earthrune: 50 } };
    const out = planTripOutcome(world, { x: 3512, z: 3480, level: 0 }, { x: 3046, z: 3236, level: 0 }, acct, stock);
    expect(out.plan?.bank?.at).toEqual({ x: 3512, z: 3480, level: 0 });
    expect(out.plan?.bank?.then.some(l => l.kind === 'travel' && l.travel.kind === 'spell')).toBe(true);
}, 30_000);

test('an account inside Shilo Village banks there, and Shilo stays closed to all others', () => {
    // Live HaggisBTW and HaggisAgain plan-25 stood at this bank and went 172 ticks to Draynor for the Dig Site kit.
    const site = (at: { x: number; z: number; level: number }) => (nearestBanks(at)[0] as { site?: string } | undefined)?.site;
    expect(site({ x: 2852, z: 2955, level: 0 })).toBe('bank:shilo-village-bank:0');
    expect(site({ x: 2824, z: 2959, level: 0 })).toBe('bank:shilo-village-bank:0');
    for (const at of [{ x: 2767, z: 3122, level: 0 }, { x: 3254, z: 3420, level: 0 }, { x: 2880, z: 2952, level: 0 }]) {
        expect(knownBankRecordsFor(at).some(b => b.site === 'bank:shilo-village-bank:0')).toBe(false);
    }
});
