import { foodTotalHeal } from '../../packages/core/src/sustain';
import { describe, expect, test } from 'bun:test';
import { tbwtEarlyCatch } from '../generated/quest-tbwt';
import { karamjaVisit, lakeDeposits, prestageBankHubItems } from '../../packages/workers/src/quest/sweep-plan';
import { lakeDrops, LAKE_FREE_SLOTS, tbwtLubufuOnTheWay, wantsLegsFirst, BRIMHAVEN_SHIP_FARE, BRIMHAVEN_TRAP_SETTLE_TICKS, brimhavenOnDestSide, brimhavenTrapSettled, chooseTbwtFinalBank, chooseTbwtInitialBank, inGnomeStronghold, onKaramjaIsland, settleBrimhavenTrapLanding, SHILO_BANK, tbwtPotionGiven } from './tbwt-agility-potion';

// Journal lines from tbwt_journal.rs2, one component each.
const TIADECHE = '@dre@Tiadeche:| @dbl@He will only return to the village once he has caught a|@dre@Karambwan@dbl@.||';
const TAMAYU_HUNT = '@dre@Tamayu:| @dbl@He will only return to the village once he has slain @dre@Shaikahan@dbl@.| @dbl@He appears to be having difficulty in the hunt.||';

describe('tbwtPotionGiven', () => {
    test('a potion is still owed before Tamayu holds 4 doses', () => {
        expect(tbwtPotionGiven('Level 30 Cooking|Level 15 Agility|Level 5 Fishing|')).toBe(false);
        expect(tbwtPotionGiven(`${TIADECHE} ${TAMAYU_HUNT}`)).toBe(false);
        // tbwt_tamayu_slay_shaikahan (2) comes before the watched hunt (3), when he takes no potion yet.
        expect(tbwtPotionGiven('@dre@Tamayu:| @dbl@He will only return to the village once he has slain @dre@Shaikahan@dbl@.||')).toBe(false);
        expect(tbwtPotionGiven('')).toBeUndefined();
    });
    test('no potion once the journal shows his agility, his kill, his spear reward or the end', () => {
        // Live HaggisIron plan-66: the sweep gave the potion (MILESTONE tamayu), then the retry brewed another.
        expect(tbwtPotionGiven(`${TAMAYU_HUNT} @str@I have increased his agility to match the Shaikahan's.|`)).toBe(true);
        expect(tbwtPotionGiven('@str@Tamayu has given me a Karambwan poisoned rune spear|')).toBe(true);
        expect(tbwtPotionGiven('@str@Tamayu:| @str@He appears to be having difficulty in the hunt.|| @str@Tamayu has slain the Shaikahan!||')).toBe(true);
        expect(tbwtPotionGiven('@red@QUEST COMPLETE!')).toBe(true);
    });
});

describe('chooseTbwtInitialBank', () => {
    test('prefers Shilo Village bank without sailing whenever Shilo Village is unlocked on Karamja (saves Ardougne round-trip)', () => {
        const afterTotem = { worldX: 2792, worldZ: 3183, level: 0 };
        expect(onKaramjaIsland(afterTotem)).toBe(true);
        for (const coins of [0, BRIMHAVEN_SHIP_FARE, 1290]) {
            const plan = chooseTbwtInitialBank(afterTotem, coins, true);
            expect(plan.sailToMainlandFirst).toBe(false);
            expect(plan.bank).toEqual(SHILO_BANK);
        }
    });

    test('sails off Karamja to Ardougne North Bank when Shilo Village is locked and carrying the 30-coin ship fare', () => {
        const plan = chooseTbwtInitialBank({ worldX: 2792, worldZ: 3183, level: 0 }, BRIMHAVEN_SHIP_FARE, false);
        expect(plan.sailToMainlandFirst).toBe(true);
        expect(plan.bank).toEqual({ x: 2616, z: 3332, level: 0 });
    });

    test('fails clearly when on Karamja with under 30 coins and no Shilo Village access', () => {
        expect(() => chooseTbwtInitialBank({ worldX: 2792, worldZ: 3183, level: 0 }, 29, false)).toThrow(/need 30 coins.*Shilo Village/);
    });

    test('picks nearest mainland bank without sailing when already on the mainland', () => {
        expect(onKaramjaIsland({ worldX: 3201, worldZ: 3169, level: 0 })).toBe(false);
        const plan = chooseTbwtInitialBank({ worldX: 3201, worldZ: 3169, level: 0 }, 0, true);
        expect(plan.sailToMainlandFirst).toBe(false);
        expect(plan.bank).toEqual({ x: 3092, z: 3243, level: 0 });
    });
});

describe('chooseTbwtFinalBank', () => {
    test('skips manual Gnome south-gate walk when Spirit Tree is unlocked so goTo rides Stronghold -> Khazard -> Ardougne North Bank', () => {
        const atSwamp = { worldX: 2421, worldZ: 3510, level: 0 };
        expect(inGnomeStronghold(atSwamp)).toBe(true);
        expect(chooseTbwtFinalBank(atSwamp, true)).toEqual({ bank: { x: 2616, z: 3332, level: 0 }, exitGnomeGateFirst: false });
    });

    test('exits Gnome gate to Ardougne North Bank when inside Stronghold without Spirit Tree access', () => {
        const atSwamp = { worldX: 2421, worldZ: 3510, level: 0 };
        expect(chooseTbwtFinalBank(atSwamp, false)).toEqual({ bank: { x: 2616, z: 3332, level: 0 }, exitGnomeGateFirst: true });
    });

    test('banks at Ardougne North Bank without gate exit when already outside Stronghold', () => {
        const mainland = { worldX: 2615, worldZ: 3332, level: 0 };
        expect(inGnomeStronghold(mainland)).toBe(false);
        expect(chooseTbwtFinalBank(mainland, true)).toEqual({ bank: { x: 2616, z: 3332, level: 0 }, exitGnomeGateFirst: false });
    });
});

describe('settleBrimhavenTrapLanding', () => {
    test('skips waiting when Agility XP already landed or player fell to pit', async () => {
        expect(brimhavenTrapSettled(1000, 1000, 3)).toBe(false);
        expect(brimhavenTrapSettled(1000, 1240, 3)).toBe(true);
        expect(brimhavenTrapSettled(1000, 1000, 0)).toBe(true);
        let waitCalled = false;
        const s = { sdk: { getSkill: () => ({ experience: 1240 }), getState: () => ({ player: { level: 3 } }) } } as any;
        const ok = await settleBrimhavenTrapLanding(s, 1000, (async () => { waitCalled = true; return true; }) as any);
        expect(ok).toBe(true);
        expect(waitCalled).toBe(false);
    });

    test('waits up to BRIMHAVEN_TRAP_SETTLE_TICKS (3) until trap Agility XP arrives', async () => {
        let xp = 1000;
        let seenTimeout = 0;
        let polls = 0;
        const s = { sdk: { getSkill: () => ({ experience: xp }), getState: () => ({ player: { level: 3 } }) } } as any;
        const fakeWait = (async (_s: any, pred: () => boolean, opts?: { timeoutTicks?: number }) => {
            seenTimeout = opts?.timeoutTicks ?? 0;
            for (let t = 1; t <= seenTimeout; t++) {
                polls++;
                if (t === 3) xp = 1240; // spikes/pressurepad/sawblades award XP at end of T+2 (free on T+3)
                if (pred()) return true;
            }
            return false;
        }) as any;
        const ok = await settleBrimhavenTrapLanding(s, 1000, fakeWait);
        expect(ok).toBe(true);
        expect(seenTimeout).toBe(BRIMHAVEN_TRAP_SETTLE_TICKS);
        expect(polls).toBe(3);
    });

    test('prior-obstacle XP arriving before reaching destination side refreshes baseline so trap settle still waits', async () => {
        // Reproduces s7 50691141045 t=1212..1220: walking east (3,3)->(4,3) (ncx=2805, ncz=9579),
        // prior obstacle XP arrives at (2794,9581) before landing at (2801,9579).
        expect(brimhavenOnDestSide({ worldX: 2794, worldZ: 9581 }, 2805, 9579, 1, 0)).toBe(false);
        expect(brimhavenOnDestSide({ worldX: 2799, worldZ: 9579 }, 2805, 9579, 1, 0)).toBe(false);
        expect(brimhavenOnDestSide({ worldX: 2801, worldZ: 9579 }, 2805, 9579, 1, 0)).toBe(true);
        expect(brimhavenOnDestSide({ worldX: 2794, worldZ: 9559 }, 2794, 9557, 0, -1)).toBe(true);
        let xp = 1018000;
        let baseline = xp;
        // Approach tick on start side: prior obstacle trailing XP lands and refreshes baseline.
        xp = 1018135;
        if (!brimhavenOnDestSide({ worldX: 2794, worldZ: 9581 }, 2805, 9579, 1, 0)) baseline = xp;
        expect(baseline).toBe(1018135);
        // Landing tick on destination side: baseline stays frozen at 1018135 so settle waits for 1018785.
        expect(brimhavenTrapSettled(baseline, xp, 3)).toBe(false);
        let polls = 0;
        const s = { sdk: { getSkill: () => ({ experience: xp }), getState: () => ({ player: { level: 3 } }) } } as any;
        const ok = await settleBrimhavenTrapLanding(s, baseline, (async (_s: any, pred: () => boolean, opts?: { timeoutTicks?: number }) => {
            for (let t = 1; t <= (opts?.timeoutTicks ?? 0); t++) {
                polls++;
                if (t === 1) xp = 1018785;
                if (pred()) return true;
            }
            return false;
        }) as any);
        expect(ok).toBe(true);
        expect(polls).toBe(1);
    });

    test('brimhavenTrapSettled and arena loops hold while player.delayed is true, and Mortton drops spare logs before opening Razmire shop', async () => {
        expect(brimhavenTrapSettled(1000, 1240, 3, true)).toBe(false);
        expect(brimhavenTrapSettled(1000, 1240, 3, false)).toBe(true);
        expect(brimhavenTrapSettled(1000, 1000, 0, true)).toBe(true);

        const { readFileSync } = await import('node:fs');
        const { resolve } = await import('node:path');
        const tbwtSrc = readFileSync(resolve(import.meta.dir, 'tbwt-agility-potion.ts'), 'utf8');
        expect(tbwtSrc).toContain('const waitNotDelayed = async () =>');
        expect(tbwtSrc).toContain('p.worldX === pClick.worldX && p.worldZ === pClick.worldZ && p.animId === -1 && !p.delayed;');

        const mortSrc = readFileSync(resolve(import.meta.dir, '../generated/quest-mortton.ts'), 'utf8');
        const buyStart = mortSrc.indexOf('const buy = async (label: string)');
        expect(buyStart).toBeGreaterThan(-1);
        const buySlice = mortSrc.slice(buyStart, buyStart + 1800);
        const dropIdx = buySlice.indexOf("type: 'dropItem'");
        const openIdx = buySlice.indexOf("await open(label, 'razmire', 4);");
        expect(dropIdx).toBeGreaterThan(-1);
        expect(openIdx).toBeGreaterThan(dropIdx);
    });
});

test("the toad's legs come before Tribal Totem only when the potion can then stay on Karamja", () => {
    const ready = { totem: 'not started', trio: 'not started', junglePotion: 'complete', shiloBank: true, spiritTree: true, legs: 0, potions: 0 };
    expect(wantsLegsFirst(ready)).toBe(true);
    for (const no of [{ totem: 'complete' }, { trio: 'started' }, { junglePotion: 'started' }, { shiloBank: false }, { spiritTree: false }, { legs: 2 }, { potions: 1 }]) {
        expect(wantsLegsFirst({ ...ready, ...no })).toBe(false);
    }
});

test('the pack after Tribal Totem gives the lake its slots: food, the totem key and low runes go, laws and quest items stay', () => {
    // NotHaggis plan-67 after Tribal Totem, with the net alone from the next quest's kit.
    const inv = [
        { id: 995, count: 1227 }, ...Array.from({ length: 11 }, () => ({ id: 329, count: 1 })), ...Array.from({ length: 5 }, () => ({ id: 373, count: 1 })),
        ...Array.from({ length: 2 }, () => ({ id: 385, count: 1 })), { id: 556, count: 12 }, { id: 555, count: 2 }, { id: 563, count: 2 }, { id: 275, count: 1 }, { id: 1, count: 1 }, { id: 303, count: 1 }, { id: 2152, count: 1 }, { id: 2152, count: 1 },
    ];
    const drops = lakeDrops(inv);
    expect(drops).not.toContain(563);
    expect(drops).not.toContain(303);
    expect(drops).not.toContain(2152);
    expect(drops).not.toContain(995);
    expect(28 - inv.filter(i => !drops.includes(i.id)).length).toBeGreaterThanOrEqual(LAKE_FREE_SLOTS);
    expect(lakeDrops([{ id: 554, count: 5000 }])).toEqual([]);
});

test('the leftovers of finished quests give the lake its last slots, and an open quest keeps its items', () => {
    // The practice pack of HaggisNew's plan after Tribal Totem (hosted run 51780264485, seed 8): 21 free slots of 22.
    const inv = [{ id: 995, count: 677 }, { id: 563, count: 2 }, { id: 314, count: 39 }, { id: 303, count: 1 }, { id: 555, count: 2 },
        ...Array.from({ length: 5 }, () => ({ id: 373, count: 1 })), ...Array.from({ length: 15 }, () => ({ id: 329, count: 1 })),
        { id: 2864, count: 1 }, { id: 2871, count: 1 }, { id: 3899, count: 1 }];
    const free = (drops: number[]) => 28 - inv.filter(i => !drops.includes(i.id)).length;
    const open = lakeDrops(inv, () => 'started');
    for (const id of [2864, 2871, 3899]) expect(open).not.toContain(id);
    expect(free(open)).toBe(21);
    const done = lakeDrops(inv, () => 'complete');
    expect(free(done)).toBe(24);
    expect(done).not.toContain(314);
});

test('the bank stop of Tribal Totem leaves the lake its slots', () => {
    // The practice pack before Tribal Totem in the order of the next account (seed 7), with the net that the stop takes.
    const inv = [{ id: 995, count: 885 }, { id: 946, count: 1 }, { id: 1755, count: 1 }, { id: 2152, count: 1 }, { id: 2152, count: 1 }, { id: 1351, count: 1 },
        { id: 2864, count: 4 }, { id: 314, count: 31 }, { id: 2871, count: 1 }, { id: 1231, count: 1 }, { id: 303, count: 1 }, { id: 563, count: 2 }, { id: 555, count: 2 }];
    const free = (pack: typeof inv) => 28 - pack.filter(i => !lakeDrops(pack, () => 'complete').includes(i.id)).length;
    expect(free(inv)).toBeLessThan(LAKE_FREE_SLOTS);
    const gone = lakeDeposits(inv, id => [995, 563, 555].includes(id));
    expect(gone.map(i => i.id)).toEqual([946, 1755, 1351, 2864, 314, 2871, 1231]);
    expect(free(inv.filter(i => !gone.some(g => g.id === i.id)))).toBeGreaterThanOrEqual(LAKE_FREE_SLOTS);
    expect(karamjaVisit('totem', ['tbwt', 'misc'], [], { QUEST_KARAMJA_VISIT: '1' })).toBe(true);
    expect(karamjaVisit('totem', ['tbwt', 'misc'], [], {})).toBe(false);
    expect(karamjaVisit('totem', ['tbwt'], [{ id: 3032, count: 1 }], { QUEST_KARAMJA_VISIT: '1' })).toBe(false);
    // The totem of a resumed quest and the food stay in the pack.
    expect(lakeDeposits([{ id: 1857, count: 1 }, { id: 373, count: 3 }, { id: 946, count: 1 }], id => id === 1857).map(d => d.id)).toEqual([946]);
    expect(karamjaVisit('totem', ['misc'], [], { QUEST_KARAMJA_VISIT: '1' })).toBe(false);
});

test('the potion step serves Lubufu only on Karamja, before the quest starts and with the levels for a karambwan', () => {
    const ready = {
        onKaramja: true, toadflaxShort: 2, trio: 'not started', junglePotion: 'complete', nets: 1,
        level: () => 99,
    };
    expect(tbwtLubufuOnTheWay(ready)).toBe(true);
    for (const no of [{ onKaramja: false }, { toadflaxShort: 0 }, { trio: 'started' }, { trio: undefined }, { junglePotion: 'started' }, { nets: 0 },
        { level: (s: string) => (s === 'Fishing' ? 64 : 99) }, { level: (s: string) => (s === 'Hitpoints' ? 89 : 99) }]) {
        expect(tbwtLubufuOnTheWay({ ...ready, ...no })).toBe(false);
    }
    // Coins, net and 2 vials of water: 23 karambwanji and the seaweed fill the pack.
    expect(tbwtEarlyCatch({ invLength: 4, hasSeaweed: false })).toBe(23);
    expect(tbwtEarlyCatch({ invLength: 5, hasSeaweed: true })).toBe(23);
});

test('the bank stop of Tribal Totem takes the banked toad legs along, and no eater takes them', () => {
    const kit = (pack: { id: number; count: number }[], bank: { id: number; count: number }[]) =>
        prestageBankHubItems('totem', ['tbwt', 'misc'], { x: 2655, z: 3283, level: 0 }, pack, bank, [], 20).find(i => i.id === 2152)?.count;
    const coins = { id: 995, count: 900 };
    expect(kit([coins], [{ id: 2152, count: 2 }])).toBe(2);
    expect(kit([coins, { id: 2152, count: 1 }], [{ id: 2152, count: 2 }])).toBe(1);
    expect(kit([coins, { id: 2152, count: 1 }, { id: 2152, count: 1 }], [{ id: 2152, count: 2 }])).toBeUndefined();
    expect(kit([coins], [{ id: 2152, count: 2 }, { id: 3032, count: 1 }])).toBeUndefined();
    expect(foodTotalHeal(2152)).toBeUndefined();
});
