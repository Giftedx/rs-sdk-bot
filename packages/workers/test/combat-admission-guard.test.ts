import { describe, expect, test } from 'bun:test';
import { altarTripSkipped, attackersOn, createCombatAdmissionGuard, plainFood } from '../src/combat/admission';
import { combatAdmissionBlocker } from '../src/combat/preflight';
import { genericCombatNpcIds } from '../src/combat/melee-gather';
import type { CombatSession } from '../src/combat/types';

const LOBSTER = 379;

function fakeSession(o: { hp: number; maxHp: number; defence?: number; food?: number; bankFood?: number; attackers?: number }) {
    const state = { hp: o.hp, food: o.food ?? 0, attackers: o.attackers ?? 0 };
    const s = {
        name: 'Porksword',
        client: { selfSlot: 5 },
        sdk: {
            getSkill: (name: string) =>
                name === 'Hitpoints' ? { level: state.hp, baseLevel: o.maxHp } : name === 'Defence' ? { level: o.defence ?? 1, baseLevel: o.defence ?? 1 } : undefined,
            getInventory: () => (state.food > 0 ? [{ id: LOBSTER, name: 'Lobster', count: state.food, slot: 0 }] : []),
            getState: () => ({
                equipment: [],
                nearbyNpcs: Array.from({ length: state.attackers }, (_, i) => ({ index: i, inCombat: true, targetIndex: 32768 + 5 })),
            }),
        },
        bankObservation: () => (o.bankFood === undefined ? null : { items: o.bankFood > 0 ? [{ id: LOBSTER, name: 'Lobster', count: o.bankFood }] : [] }),
    } as unknown as CombatSession;
    return { s, state };
}

const quiet = { log: () => {} };

describe('combat admission guard', () => {
    test('refuses a 12 Hitpoints account at the wizards before the first walk', () => {
        const { s } = fakeSession({ hp: 12, maxHp: 12, food: 10 });
        const g = createCombatAdmissionGuard(s, 'wizard', genericCombatNpcIds('wizard'), quiet);
        expect(g.entry()).toStartWith('no combat progress: wizard admission refused: too weak');
    });

    test('takes food for a 60 Hitpoints account, then refuses when the bank has none', () => {
        const { s } = fakeSession({ hp: 60, maxHp: 60, bankFood: 0 });
        const g = createCombatAdmissionGuard(s, 'wizard', genericCombatNpcIds('wizard'), quiet);
        expect(g.entry()).toBeUndefined();
        expect(g.beforeAttack(false)).toEqual({ kind: 'bank' });
        const after = g.beforeAttack(true);
        expect(after.kind).toBe('refuse');
        expect(after.kind === 'refuse' && after.detail).toStartWith('no food: wizard admission');
    });

    test('food is optional only while the Hitpoints alone cover the fight', () => {
        const optional = (o: Parameters<typeof fakeSession>[0]) =>
            createCombatAdmissionGuard(fakeSession(o).s, 'ardougne_guard', genericCombatNpcIds('ardougne_guard'), quiet).foodOptional();
        expect(optional({ hp: 99, maxHp: 99, defence: 99, bankFood: 0 })).toBe(true);
        expect(optional({ hp: 40, maxHp: 99, defence: 99, bankFood: 0 })).toBe(false);
        expect(optional({ hp: 20, maxHp: 20, defence: 1, bankFood: 0 })).toBe(false);
    });

    test('a bank trip takes the food the admission needs', () => {
        const { s } = fakeSession({ hp: 60, maxHp: 60 });
        const g = createCombatAdmissionGuard(s, 'wizard', genericCombatNpcIds('wizard'), quiet);
        expect(g.foodWant(5)).toBeGreaterThan(5);
        expect(g.foodWant(0)).toBe(0);
    });

    test('leaves the fight at the retreat line with no food', () => {
        const { s, state } = fakeSession({ hp: 30, maxHp: 59, defence: 40 });
        const g = createCombatAdmissionGuard(s, 'giant', genericCombatNpcIds('giant'), quiet);
        expect(g.tick(1)).toBeUndefined();
        state.hp = 6;
        expect(g.tick(2)).toStartWith('retreat:');
    });

    test('the crowd rule leaves a spot with three attackers and ends the run after three leaves', () => {
        const { s } = fakeSession({ hp: 59, maxHp: 59, defence: 40, food: 8, attackers: 3 });
        const g = createCombatAdmissionGuard(s, 'giant', genericCombatNpcIds('giant'), quiet);
        const why = g.tick(1)!;
        expect(why).toStartWith('crowd:');
        expect(g.left(why)).toBeUndefined();
        expect(g.left(why)).toBeUndefined();
        expect(g.left(why)).toStartWith('no combat progress: giant danger');
    });

    test('a pack that runs low at the dark wizards banks and does not end the run', () => {
        // fighter:dark_wizard seeds 7 and 9 (run 50027082723) ended on three such leaves: about 50 damage a minute
        // against 125 to 140 cover with the pack low, while the 16-lobster load and 60 Hitpoints cover 243.
        const { s, state } = fakeSession({ hp: 60, maxHp: 60, defence: 60, food: 16, bankFood: 140 });
        const g = createCombatAdmissionGuard(s, 'dark_wizard', genericCombatNpcIds('dark_wizard'), quiet);
        let tick = 0;
        const fight = () => {
            expect(g.tick(tick)).toBeUndefined();
            let why: string | undefined;
            // 2 damage every 4 ticks: 50 a minute. The account eats a lobster at each 12 lost.
            for (let i = 0; i < 200 && !why; i++) {
                tick += 4;
                state.hp -= 2;
                if (state.hp <= 48) { state.hp += 12; state.food--; }
                why = g.tick(tick);
            }
            return why!;
        };
        for (let leave = 0; leave < 4; leave++) {
            const why = fight();
            expect(why).toStartWith('resupply:');
            expect(g.left(why)).toBeUndefined();
            state.hp = 60;
            state.food = 16;
        }
        // A crowd still ends the run after three leaves.
        state.attackers = 3;
        const crowd = g.tick(++tick)!;
        expect(crowd).toStartWith('crowd:');
        expect(g.left(crowd)).toBeUndefined();
        expect(g.left(crowd)).toBeUndefined();
        expect(g.left(crowd)).toStartWith('no combat progress: dark_wizard danger');
    });

    test('giants that full Hitpoints cover need no Prayer, so the bank return skips the altar trip', () => {
        const { s } = fakeSession({ hp: 99, maxHp: 99, defence: 99 });
        const g = createCombatAdmissionGuard(s, 'giant', genericCombatNpcIds('giant'), quiet);
        expect(g.threat?.maxHit).toBe(4);
        expect(g.needsPrayer()).toBe(false);
        expect(altarTripSkipped({ targetPrayer: false, protect: false, guard: g })).toBe(true);
        // A Prayer target, a protect prayer or no admission data keeps the trip.
        expect(altarTripSkipped({ targetPrayer: true, protect: false, guard: g })).toBe(false);
        expect(altarTripSkipped({ targetPrayer: false, protect: true, guard: g })).toBe(false);
        expect(altarTripSkipped({ targetPrayer: false, protect: false, guard: undefined })).toBe(false);
    });

    test('a target that the Hitpoints alone do not cover still gets the altar trip', () => {
        const { s } = fakeSession({ hp: 60, maxHp: 60, food: 20 });
        const wizard = createCombatAdmissionGuard(s, 'wizard', genericCombatNpcIds('wizard'), quiet);
        expect(wizard.needsPrayer()).toBe(true);
        expect(altarTripSkipped({ targetPrayer: false, protect: false, guard: wizard })).toBe(false);
        const { s: weak } = fakeSession({ hp: 20, maxHp: 20, food: 20 });
        expect(createCombatAdmissionGuard(weak, 'giant', genericCombatNpcIds('giant'), quiet).needsPrayer()).toBe(true);
    });

    test('helpers count food and attackers', () => {
        expect(plainFood([{ id: LOBSTER, count: 3 }, { id: 1, count: 9 }])).toEqual({ pieces: 3, heal: 12 });
        expect(attackersOn([{ inCombat: true, targetIndex: 32773 }, { inCombat: true, targetIndex: 1 }], 5)).toBe(1);
        expect(attackersOn([{ inCombat: true, targetIndex: 32773 }], undefined)).toBe(0);
    });
});

describe('worker preflight admission', () => {
    const acct = (hp: number) => ({ skills: { Hitpoints: { level: hp, xp: 0 }, Defence: { level: 1, xp: 0 } } }) as never;
    test('blocks the weak account and the account with no food', () => {
        expect(combatAdmissionBlocker(acct(11), { threatNpcIds: [13] }, [{ id: LOBSTER, count: 20 }])).toMatchObject({ reason: 'hitpoints' });
        expect(combatAdmissionBlocker(acct(60), { threatNpcIds: [13] }, [])).toMatchObject({ reason: 'food' });
        expect(combatAdmissionBlocker(acct(60), { threatNpcIds: [13] }, [{ id: LOBSTER, count: 20 }])).toBeUndefined();
    });

    test('a bank of low-heal food that the worker cannot carry does not admit the fight', () => {
        // 200 shrimps (heal 3): 20 fit in the pack, 60 heal, short of the expected wizard damage for 30 Hitpoints.
        expect(combatAdmissionBlocker(acct(30), { threatNpcIds: [13] }, [{ id: 315, count: 200 }])).toMatchObject({ reason: 'food', current: 20 });
    });
});

describe('attacker count', () => {
    test('a selected NPC that already attacks the account counts once', () => {
        // 30 of 59 Hitpoints and 4 lobsters: one giant is covered, two are not.
        const { s } = fakeSession({ hp: 30, maxHp: 59, defence: 40, food: 4, attackers: 1 });
        const g = createCombatAdmissionGuard(s, 'giant', genericCombatNpcIds('giant'), quiet);
        expect(g.check(0)!.verdict).toBe('admit');
        expect(g.check(1)!.verdict).not.toBe('admit');
        expect(g.beforeAttack(true, { inCombat: true, targetIndex: 32768 + 5 })).toEqual({ kind: 'fight' });
        expect(g.beforeAttack(true, { inCombat: false, targetIndex: -1 }).kind).toBe('refuse');
    });
});
