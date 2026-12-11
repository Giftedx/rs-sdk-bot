import { afterEach, beforeEach, expect, test } from 'bun:test';
import { VAMBRACES_THREAD_NEED, runOwnRuneCurse, vambracesLegBlock } from '../src/combat/magic-own-curse';
import { xpForLevel } from '../src/combat/xp';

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

function ironHaggisLike() {
    let tick = 0;
    let gen = 0;
    let open = false;
    const skill = { magic: 94, mXp: xpForLevel(94) };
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
        { id: 555, name: 'Water rune', count: 100_000 },
        { id: 559, name: 'Body rune', count: 100_000 },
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
                return { success: true };
            },
        },
    };
    return { s, skill, stop: () => clearInterval(timer) };
}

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
        // Round 1 plans for the armour it has: no vambraces.
        expect(planLines().map(p => p.unarmored)).toEqual([false, true]);
    } finally {
        stop();
    }
});

test('runOwnRuneCurse skips the vambraces leg when no thread is owned and the shelf is known empty', async () => {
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
        expect(dhideCalls).toBe(0);
        expect(prepLines().filter(l => l.leg === 'vambraces').map(l => l.detail)).toEqual(['no-thread', 'no-thread']);
        expect(prepLines().filter(l => l.leg === 'smith-iron').map(l => l.detail)).toEqual(['owned', 'owned']);
        expect(planLines().every(p => p.unarmored === true)).toBe(true);
    } finally {
        stop();
    }
});
