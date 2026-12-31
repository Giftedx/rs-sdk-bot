import { expect, test } from 'bun:test';
import type { Session } from '../packages/core/src/inprocess';
import { KEBAB, pickAwake, thiefStats, type ThiefOwner } from './iron-thief-lib';

/** A warrior, a thief and kebabs, with the times of a hosted trace: pick, answer 1 tick later, damage 2 ticks after a failure. */
function palace(seed: number, clickDelay: number, meals: number, lateMeals: boolean) {
    let rng = seed, now = 0, hp = 10, low = 10, delayed = -1, stunned = -1, seen = 0;
    const roll = (n: number) => { rng = (Math.imul(rng, 1103515245) + 12345) >>> 0; return Math.floor(rng / 2 ** 32 * n); };
    const pack = Array.from({ length: meals }, (_, slot) => ({ id: KEBAB, slot, name: 'Kebab' }));
    const messages: { text: string; observationId: number }[] = [], todo: { at: number; run: () => void }[] = [], ticks = new Set<() => void>();
    const say = (text: string) => { messages.push({ text, observationId: ++seen }); };
    const hurt = (n: number) => { hp = Math.max(0, hp - n); low = Math.min(low, hp); };
    const pick = () => {
        if (now < delayed) return;
        if (now < stunned) return say("You're stunned!");
        delayed = now + 2;
        const good = roll(100) < 55;
        todo.push({ at: now + 1, run: () => say(good ? "You pick the warrior's pocket." : "You fail to pick the warrior's pocket.") });
        if (!good) { delayed = now + 3; todo.push({ at: now + 3, run: () => { hurt(2); stunned = now + 8; say("You've been stunned!"); } }); }
    };
    const eat = (slot: number) => {
        const i = pack.findIndex(x => x.slot === slot);
        if (i < 0) return;
        pack.splice(i, 1);
        const r = roll(32);
        if (r < 9) hp = Math.min(10, hp + 6);
        else if (r < 27) hp = Math.min(10, hp + 3);
        // More bad kebabs than the server has, so that few plays show the fault.
        else if (r < 30) { if (hp > 2) hurt(Math.min(hp - 2, 4)); } else if (r < 31 && hp > 4) hurt(3);
    };
    const session = {
        tick: () => now, onTick: (cb: () => void) => { ticks.add(cb); return () => ticks.delete(cb); },
        direct: async (a: { type: string; slot?: number }) => { todo.push({ at: now + clickDelay, run: () => a.type === 'interactNpc' ? pick() : eat(a.slot!) }); return { success: true }; },
        sdk: {
            getInventory: () => [...pack],
            getState: () => ({ player: { hp, maxHp: 10 }, gameMessages: [...messages], nearbyNpcs: [{ index: 1, name: 'Al-Kharid warrior', x: 0, z: 0, distance: 1, animId: -1, combatLevel: 9, optionsWithIndex: [{ text: 'Pickpocket', opIndex: 3 }] }] }),
        },
    } as unknown as Session;
    const owner: ThiefOwner = { lateMeals, session: () => session, relog: async () => session, failed: () => {}, check: () => { if (hp <= 0) throw Error('dead'); }, level: () => 40 };
    const step = async () => {
        now++;
        for (const a of todo.filter(x => x.at === now)) a.run();
        for (let i = todo.length - 1; i >= 0; i--) if (todo[i]!.at <= now) todo.splice(i, 1);
        for (const cb of [...ticks]) cb();
        for (let i = 0; i < 12; i++) await Promise.resolve();
    };
    return { owner, step, state: () => ({ now, hp, low, meals: pack.length }) };
}

for (const [clickDelay, lateMeals] of [[1, true], [2, true], [1, false], [2, false]] as const) {
    test(`a bad kebab and a failed pick never end the thief: clicks take ${clickDelay} tick, meals ${lateMeals ? 'between picks' : 'in the stun'}`, async () => {
        let deaths = 0, picks = 0, eaten = 0;
        for (let seed = 1; seed <= 400; seed++) {
            const world = palace(seed * 7919, clickDelay, 21, lateMeals), stats = thiefStats();
            let over = false;
            const play = pickAwake(world.owner, /warrior/i, 2, () => stats.picks >= 40, stats, 6).catch(e => { if (!/dead/.test(String(e))) throw e; }).finally(() => { over = true; });
            for (let i = 0; i < 1500 && !over; i++) await world.step();
            expect(over).toBe(true);
            await play;
            deaths += world.state().low <= 0 ? 1 : 0; picks += stats.picks; eaten += 21 - world.state().meals;
        }
        expect(picks).toBeGreaterThan(8000);
        expect(eaten).toBeGreaterThan(1500);
        expect(deaths).toBe(0);
    }, 30_000);
}
