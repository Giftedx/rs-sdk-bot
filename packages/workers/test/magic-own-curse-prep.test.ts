import { afterEach, beforeEach, expect, test } from 'bun:test';
import { VAMBRACES_LEG_MIN_CASTS, VAMBRACES_THREAD_NEED, planOwnRuneCurseEssence, runOwnRuneCurse, vambracesLegBlock } from '../src/combat/magic-own-curse';
import { xpForLevel } from '../src/combat/xp';
import { openObservedRuneBank } from '../src/combat/tick-combat';

// The IronHaggis stage 66 bank: one blue hide, a needle, no thread, coins; Dommik's shelf showed no thread.
const live = {
    owned: 0,
    failedEarlier: false,
    craftLevel: 99,
    hides: 1,
    leather: 0,
    thread: 0,
    needle: 1,
    coins: 18_080,
    threadShelfEmpty: true,
    needleShelfEmpty: false,
};

test('vambracesLegBlock: no thread owned and an empty thread shelf keeps the leg home', () => {
    expect(vambracesLegBlock(live)).toBe('no-thread');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false })).toBeNull();
    expect(vambracesLegBlock({ ...live, thread: VAMBRACES_THREAD_NEED })).toBeNull();
});

test('vambracesLegBlock: owned, failed, level, hide, needle and coin blocks', () => {
    expect(vambracesLegBlock({ ...live, owned: 1 })).toBe('owned');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, failedEarlier: true })).toBe('failed-earlier');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, craftLevel: 65 })).toBe('crafting-level');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, hides: 0 })).toBe('no-hide');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, leather: 1, hides: 0 })).toBeNull();
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, needle: 0, needleShelfEmpty: true })).toBe('no-needle');
    // Tan 20 plus a Dommik visit 100.
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, coins: 119 })).toBe('coins');
    expect(vambracesLegBlock({ ...live, threadShelfEmpty: false, coins: 120 })).toBeNull();
    // Thread and needle owned, leather owned: no coins needed.
    expect(vambracesLegBlock({ ...live, thread: 2, leather: 1, hides: 0, coins: 0 })).toBeNull();
});

const logs: string[] = [];
const origLog = console.log;
beforeEach(() => {
    logs.length = 0;
    console.log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
});
afterEach(() => { console.log = origLog; });

function ironHaggisLike(o: { magicXp?: number; body?: number; water?: number } = {}) {
    let tick = 0;
    let gen = 0;
    let open = false;
    const skill = { magic: o.magicXp ? 98 : 94, mXp: o.magicXp ?? xpForLevel(94) };
    const inv: any[] = [];
    const eq: any[] = [];
    const bank: any[] = [
        { id: 1385, name: 'Staff of earth', count: 1 },
        { id: 1275, name: 'Rune pickaxe', count: 1 },
        { id: 1444, name: 'Water talisman', count: 1 },
        { id: 1446, name: 'Body talisman', count: 1 },
        { id: 1153, name: 'Iron full helm', count: 1 },
        { id: 1191, name: 'Iron kiteshield', count: 1 },
        { id: 1067, name: 'Iron platelegs', count: 1 },
        { id: 1115, name: 'Iron platebody', count: 1 },
        { id: 1751, name: 'Blue dragonhide', count: 1 },
        { id: 1733, name: 'Needle', count: 1 },
        { id: 995, name: 'Coins', count: 18_080 },
        { id: 555, name: 'Water rune', count: o.water ?? 100_000 },
        { id: 559, name: 'Body rune', count: o.body ?? 100_000 },
    ];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => { tick++; for (const f of listeners) f(); }, 1);
    const s: any = {
        name: 'own-curse-prep-mock',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (f: () => void) => { listeners.add(f); return () => listeners.delete(f); },
        bankObservation: () => (open ? { generation: gen, items: bank } : null),
        sdk: {
            getState: () => ({ player: { worldX: 3092, worldZ: 3243, level: 0, lifeId: 1 }, bank: { isOpen: open, items: bank }, inventory: inv, equipment: eq }),
            getInventory: () => inv,
            getEquipment: () => eq,
            getSkill: (n: string) => n === 'Magic'
                ? { baseLevel: skill.magic, level: skill.magic, experience: skill.mXp }
                : { baseLevel: 99, level: 99, experience: xpForLevel(99) },
            getSkillXp: (n: string) => n === 'Magic' ? skill.mXp : xpForLevel(99),
        },
        bot: {
            openBank: async () => { open = true; gen++; return { success: true }; },
            closeBank: async () => { open = false; return { success: true }; },
            withdrawItem: async (item: any, n: number) => {
                const row = bank.find(r => r.id === item.id);
                if (!row || row.count < n) return { success: false };
                row.count -= n;
                inv.push({ id: row.id, name: row.name, count: n, slot: inv.length });
                gen++;
                return { success: true };
            },
            equipItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                eq.push({ id: item.id, name: item.name, count: 1, slot: eq.length });
                return { success: true };
            },
            unequipItem: async (item: any) => {
                const idx = eq.indexOf(item);
                if (idx >= 0) eq.splice(idx, 1);
                inv.push({ id: item.id, name: item.name, count: 1, slot: inv.length });
                return { success: true };
            },
            depositItem: async (item: any) => {
                const idx = inv.indexOf(item);
                if (idx >= 0) inv.splice(idx, 1);
                const row = bank.find(r => r.id === item.id);
                if (row) row.count += item.count;
                else bank.push({ id: item.id, name: item.name, count: item.count });
                gen++;
                return { success: true };
            },
        },
    };
    return { s, skill, stop: () => clearInterval(timer) };
}

test('rune prep reuses an observed open bank and refuses an unobserved one', async () => {
    const { s, stop } = ironHaggisLike();
    try {
        await s.bot.openBank();
        const gen = s.bankObservation().generation;
        await openObservedRuneBank(s, 'ready', () => false);
        expect(s.bankObservation().generation).toBe(gen);
        s.bankObservation = undefined;
        await expect(openObservedRuneBank(s, 'missing', () => false)).rejects.toThrow('bank observation unavailable');
    } finally { stop(); }
});

test('confirmed high alchemy recasts after five ticks even while the previous animation is visible', async () => {
    const { s, skill, stop } = ironHaggisLike({ magicXp: xpForLevel(99) - 3_250 });
    try {
        const state = s.sdk.getState;
        const bank = state().bank.items;
        bank.find((i: any) => i.id === 1115).count = 3;
        bank.push({ id: 554, name: 'Fire rune', count: 10 }, { id: 561, name: 'Nature rune', count: 2 });
        s.sdk.getState = () => ({ ...state(), player: { ...state().player, animId: 713 } });
        const casts: number[] = [];
        s.direct = async (action: any) => {
            if (action.type !== 'spellOnItem') throw Error('unexpected ' + action.type);
            casts.push(s.tick());
            for (const item of s.sdk.getInventory()) item.count -= item.id === 554 ? 5 : 1;
            skill.mXp += 1_625;
            if (casts.length === 2) {
                skill.magic = 99;
                s.sdk.getInventory().length = 0;
            }
            return { success: true };
        };
        const res = await runOwnRuneCurse(s, { target: 99, cap: 100 });
        expect(res.casts).toBe(2);
        expect(casts[1]! - casts[0]!).toBe(5);
        expect(bank.find((i: any) => i.id === 1115).count).toBe(1);
    } finally { stop(); }
});

// Round 0 stops on supplies, round 1 reaches 99: two prep passes.
const twoRoundSplash = (skill: { magic: number; mXp: number }) => {
    let calls = 0;
    return async () => {
        calls++;
        if (calls === 1) {
            return { ok: false, level: skill.magic, gained: 0, xp: 0, casts: 10, refused: 0, missed: 0, waited: 0, stop: 'supplies', quiet: '', hpMin: 99, ticks: 100 };
        }
        skill.magic = 99;
        skill.mXp = xpForLevel(99);
        return { ok: true, level: 99, gained: 5, xp: 1, casts: 10, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 99, ticks: 100 };
    };
};

const prepLines = () => logs.filter(l => l.startsWith('OWN_CURSE_PREP ')).map(l => JSON.parse(l.slice('OWN_CURSE_PREP '.length)));
const planLines = () => logs.filter(l => l.startsWith('OWN_CURSE_PLAN ')).map(l => JSON.parse(l.slice('OWN_CURSE_PLAN '.length)));
const replanLines = () => logs.filter(l => l.startsWith('OWN_CURSE_REPLAN ')).map(l => JSON.parse(l.slice('OWN_CURSE_REPLAN '.length)));

test('runOwnRuneCurse tries a failed vambraces leg once, not again in the next round', async () => {
    const { s, skill, stop } = ironHaggisLike();
    let dhideCalls = 0;
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                shelfEmpty: () => false,
                travel: async () => ({ ok: true }),
                craftBank: async () => ({ ok: true, level: 99, consumed: 0, crafted: 0, trips: 0, xp: 0 }),
                craftDhide: async () => {
                    dhideCalls++;
                    return { ok: false, produced: 0, ticks: 190, summary: 'dommik: needle=1 thread=0 of 2', failure: 'dommik: needle=1 thread=0 of 2' };
                },
                splash: twoRoundSplash(skill),
            },
        });
        expect(res.ok).toBe(true);
        expect(dhideCalls).toBe(1);
        const vamb = prepLines().filter(l => l.leg === 'vambraces');
        expect(vamb).toEqual([
            expect.objectContaining({ round: 0, result: 'failed', detail: 'dommik: needle=1 thread=0 of 2' }),
            { round: 1, leg: 'vambraces', result: 'skipped', ticks: 0, detail: 'failed-earlier' },
        ]);
        // Round 0 crafts for the vambraces the leg is expected to make; the runes held cover any margin, so the
        // round mines nothing. The failed leg replans as unarmored at once, and round 1 plans for the armour it has.
        expect(planLines().map(p => ({ unarmored: p.unarmored, mineUnarmored: p.mineUnarmored, mineNeeded: p.mineNeeded }))).toEqual([
            { unarmored: false, mineUnarmored: false, mineNeeded: 0 },
            { unarmored: true, mineUnarmored: false, mineNeeded: 0 },
        ]);
        expect(replanLines()).toEqual([expect.objectContaining({ round: 0, unarmored: true, craft: false, phases: [] })]);
    } finally {
        stop();
    }
});

// A bank with no Curse runes: the round must mine and craft. The craft mock turns essence into runes at the Runecraft
// 99 multipliers that the plan uses (Water 6x, Body 3x).
function craftingBank(skill: { magic: number; mXp: number }, s: any) {
    const bank: any[] = s.sdk.getState().bank.items;
    for (const id of [555, 559]) bank.find((r: any) => r.id === id).count = 0;
    bank.push({ id: 1436, name: 'Rune essence', count: 0 });
    const row = (id: number) => bank.find((r: any) => r.id === id);
    const events: string[] = [];
    let mined = 0;
    const deps = {
        shelfEmpty: () => false,
        travel: async () => ({ ok: true }),
        gatherEssence: (async (_s: any, o: { bankAt: number; maxTrips: number }) => {
            const n = o.bankAt * o.maxTrips;
            row(1436).count += n;
            mined += n;
            events.push(`mine:${n}`);
            return { ok: true, totalMined: n, totalBanked: n };
        }) as any,
        craftBank: async (_s: any, _t: any, o: any) => {
            const ess = o.essenceTarget as number;
            if (row(1436).count < ess) return { ok: false, level: 99, consumed: 0, crafted: 0, trips: 0, failure: 'no essence' };
            row(1436).count -= ess;
            const made = ess * (o.altar === 'water' ? 6 : 3);
            row(o.altar === 'water' ? 555 : 559).count += made;
            events.push(`craft:${o.altar}:${ess}`);
            return { ok: true, level: 99, consumed: ess, crafted: made, trips: 1, xp: 0 };
        },
        splash: async () => {
            events.push('splash');
            skill.magic = 99;
            skill.mXp = xpForLevel(99);
            return { ok: true, level: 99, gained: 5, xp: 1, casts: 10, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 99, ticks: 100 };
        },
    };
    return { deps, events, essence: () => row(1436).count, mined: () => mined, runes: () => ({ water: row(555).count, body: row(559).count }) };
}

test('runOwnRuneCurse mines the unarmored margin before the vambraces leg and crafts it after a failed leg, in one round', async () => {
    const { s, skill, stop } = ironHaggisLike();
    const m = craftingBank(skill, s);
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                ...m.deps,
                craftDhide: async () => {
                    m.events.push('vambraces');
                    return { ok: false, produced: 0, ticks: 190, summary: 'x', failure: 'x' };
                },
            },
        });
        expect(res.ok).toBe(true);
        const [plan] = planLines();
        expect(planLines()).toHaveLength(1);
        expect(plan).toMatchObject({ round: 0, unarmored: false, mineUnarmored: true });
        const unarmoredPlan = planOwnRuneCurseEssence({ magicXp: xpForLevel(94), targetLevel: 99, rcXp: xpForLevel(99), ownedBody: 0, ownedWater: 0, ownedEssence: 0, magicLevel: 94, unarmored: true });
        expect(plan.mineNeeded).toBe(unarmoredPlan.mineNeeded);
        expect(m.mined()).toBe(unarmoredPlan.mineNeeded);
        // Armoured crafts, the failed leg, the shortfall crafts, then one splash: no second mine or round.
        const vambAt = m.events.indexOf('vambraces');
        expect(m.events.slice(0, vambAt).filter(e => e.startsWith('mine:')).length).toBeGreaterThan(0);
        expect(m.events.slice(vambAt + 1).some(e => e.startsWith('craft:'))).toBe(true);
        expect(m.events.slice(vambAt + 1).some(e => e.startsWith('mine:'))).toBe(false);
        expect(m.events.at(-1)).toBe('splash');
        expect(m.events.filter(e => e === 'splash')).toHaveLength(1);
        expect(replanLines()).toEqual([expect.objectContaining({ round: 0, craft: true, mineNeeded: 0 })]);
        expect(m.runes().body).toBeGreaterThanOrEqual(unarmoredPlan.bodyNeeded);
        expect(m.runes().water).toBeGreaterThanOrEqual(unarmoredPlan.waterNeeded);
    } finally {
        stop();
    }
});

test('runOwnRuneCurse keeps the spare essence banked when the vambraces leg makes its item', async () => {
    const { s, skill, stop } = ironHaggisLike();
    const m = craftingBank(skill, s);
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                ...m.deps,
                craftDhide: async () => {
                    s.sdk.getState().bank.items.push({ id: 2487, name: "Blue d'hide vambraces", count: 1 });
                    return { ok: true, produced: 1, ticks: 600, summary: '' };
                },
            },
        });
        expect(res.ok).toBe(true);
        expect(replanLines()).toEqual([]);
        const armoured = planOwnRuneCurseEssence({ magicXp: xpForLevel(94), targetLevel: 99, rcXp: xpForLevel(99), ownedBody: 0, ownedWater: 0, ownedEssence: 0, magicLevel: 94 });
        expect(m.essence()).toBe(m.mined() - armoured.totalEssenceNeeded);
        expect(m.essence()).toBeGreaterThan(0);
    } finally {
        stop();
    }
});

test('runOwnRuneCurse sends the vambraces leg when only Dommik\'s thread shelf is known empty', async () => {
    const { s, skill, stop } = ironHaggisLike();
    let dhideCalls = 0;
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                shelfEmpty: (shop, id) => shop === 'dommiks-crafting-store' && id === 1734,
                travel: async () => ({ ok: true }),
                craftBank: async () => ({ ok: true, level: 99, consumed: 0, crafted: 0, trips: 0, xp: 0 }),
                craftDhide: async () => {
                    dhideCalls++;
                    return { ok: false, produced: 0, ticks: 190, summary: 'x', failure: 'x' };
                },
                splash: twoRoundSplash(skill),
            },
        });
        expect(res.ok).toBe(true);
        expect(dhideCalls).toBe(1);
    } finally {
        stop();
    }
});

test('runOwnRuneCurse skips the vambraces leg when no thread is owned and every thread shelf is known empty', async () => {
    const { s, skill, stop } = ironHaggisLike();
    let dhideCalls = 0;
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                shelfEmpty: (shop, id) => (shop === 'dommiks-crafting-store' || shop === 'fancy-clothes-store') && id === 1734,
                travel: async () => ({ ok: true }),
                craftBank: async () => ({ ok: true, level: 99, consumed: 0, crafted: 0, trips: 0, xp: 0 }),
                craftDhide: async () => {
                    dhideCalls++;
                    return { ok: false, produced: 0, ticks: 190, summary: 'x', failure: 'x' };
                },
                splash: twoRoundSplash(skill),
            },
        });
        expect(res.ok).toBe(true);
        expect(dhideCalls).toBe(0);
        expect(prepLines().filter(l => l.leg === 'vambraces').map(l => l.detail)).toEqual(['no-thread', 'no-thread']);
        expect(prepLines().filter(l => l.leg === 'smith-iron').map(l => l.detail)).toEqual(['owned', 'owned']);
        expect(planLines().every(p => p.unarmored === true)).toBe(true);
    } finally {
        stop();
    }
});

test('planOwnRuneCurseEssence: one Curse left with 1 body and 2 water held needs no craft trip, unarmored or not', () => {
    const base = { magicXp: xpForLevel(99) - 700, targetLevel: 99, rcXp: xpForLevel(62), ownedBody: 1, ownedWater: 2, ownedEssence: 0, magicLevel: 98 };
    for (const unarmored of [false, true]) {
        const plan = planOwnRuneCurseEssence({ ...base, unarmored });
        expect(plan).toMatchObject({ casts: 1, bodyNeeded: 1, waterNeeded: 2, bodyShort: 0, waterShort: 0, phases: [], mineNeeded: 0 });
    }
    // Short of the Curse runes: a trip is due, and it carries the unarmored margin.
    const short = planOwnRuneCurseEssence({ ...base, ownedWater: 1, unarmored: true });
    expect(short.waterNeeded).toBeGreaterThan(2);
    expect(short.phases.length).toBeGreaterThan(0);
});

test('runOwnRuneCurse sends no vambraces leg for the last casts when the runes held cover them', async () => {
    // Round 3 of the live stage: Magic 98, one Curse left, 1 body and 2 water held, no vambraces, thread on the shelf.
    const { s, skill, stop } = ironHaggisLike({ magicXp: xpForLevel(99) - 700, body: 1, water: 2 });
    let dhideCalls = 0;
    let crafts = 0;
    try {
        const res = await runOwnRuneCurse(s, {
            target: 99,
            cap: 20_000,
            deps: {
                shelfEmpty: () => false,
                travel: async () => ({ ok: true }),
                craftBank: async () => { crafts++; return { ok: true, level: 99, consumed: 0, crafted: 0, trips: 0, xp: 0 }; },
                craftDhide: async () => { dhideCalls++; return { ok: true, produced: 1, ticks: 600, summary: '' }; },
                splash: async () => {
                    skill.magic = 99;
                    skill.mXp = xpForLevel(99);
                    return { ok: true, level: 99, gained: 1, xp: 725, casts: 1, refused: 0, missed: 0, waited: 0, stop: '', quiet: '', hpMin: 99, ticks: 67 };
                },
            },
        });
        expect(res.ok).toBe(true);
        expect(1).toBeLessThan(VAMBRACES_LEG_MIN_CASTS);
        expect(dhideCalls).toBe(0);
        expect(crafts).toBe(0);
        expect(planLines()[0]).toMatchObject({ casts: 1, bodyShort: 0, waterShort: 0, phases: [] });
        expect(prepLines().find(l => l.leg === 'vambraces')).toMatchObject({ result: 'skipped', detail: 'few-casts' });
    } finally {
        stop();
    }
});
