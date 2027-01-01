import { describe, expect, test } from 'bun:test';
import { createProtectPulse, PULSE_OVERDUE_TICKS, protectPulse, type PulseView } from '../src/prayer-guard/pulse';
import { swungNpcs } from '../src/prayer-guard/threats';

/** One NPC against the pulse, in the order of the engine: inputs, NPC attack, prayer timer. `lag`: ticks that a button is late. */
function fight(o: { ticks: number; rate: number; param?: number; first?: number; lag?: number; steady?: boolean; reachUntil?: number }) {
    let now = 0, on = false, counter = 0, spent = 0, taken = 0, attacks = 0;
    const inbox: number[] = [];
    let view: PulseView = { attackers: [], hits: [], protectOn: false, points: 99, dialogOpen: false };
    let next = o.first ?? 3;
    const pulse = createProtectPulse({
        tick: () => now, view: () => view, rate: () => o.param ?? o.rate, steady: o.steady,
        toggle: () => inbox.push(now + 1 + (o.lag ?? 0)), hold: () => ({ release() {} }),
    });
    for (now = 1; now <= o.ticks; now++) {
        while (inbox.length && inbox[0]! <= now) { inbox.shift(); on = !on; }
        const hits: { tick: number; damage: number }[] = [];
        if (now >= next && now <= (o.reachUntil ?? Infinity)) { attacks++; const damage = on ? 0 : 5; taken += damage; hits.push({ tick: now, damage }); next = now + o.rate; }
        if (on) { counter += 12; if (counter >= 60) { spent++; counter -= 60; } }
        view = { attackers: [{ index: 7, id: 49 }], hits, protectOn: on, points: 99 - spent, dialogOpen: false };
        pulse.tick();
    }
    return { spent, taken, attacks, stats: pulse.stats(), pulse, view: () => view };
}

describe('the protection pulse', () => {
    test('is on for each attack and costs a quarter of a prayer that stays on', () => {
        const pulsed = fight({ ticks: 400, rate: 4 }), steady = fight({ ticks: 400, rate: 4, steady: true });
        expect(pulsed.attacks).toBe(100);
        expect(pulsed.taken).toBe(0);
        expect(steady.taken).toBe(0);
        expect(steady.spent).toBe(79);
        expect(pulsed.spent).toBeLessThanOrEqual(21);
    });

    test('learns an attack rate that is faster than the param', () => {
        const r = fight({ ticks: 200, rate: 4, param: 6 });
        expect(r.taken).toBeLessThanOrEqual(5);
        expect(r.stats.missed).toBeLessThanOrEqual(1);
    });

    test('goes on earlier when the buttons arrive a tick late', () => {
        const r = fight({ ticks: 400, rate: 6, lag: 1 });
        expect(r.stats.lead).toBe(1);
        expect(r.taken).toBeLessThanOrEqual(15);
    });

    test('goes on later again when the buttons work in the next tick', () => {
        // A summon delays the player: the server drops the buttons of the first three attacks. Hosted run 52638404001, seed 9,
        // Legends' Quest: after that the prayer stayed on for 3 of 5 ticks to the end of the fight.
        const p = protectPulse({ rate: () => 5 });
        let on = false, onTicks = 0, taken = 0, most = 0;
        for (let now = 1; now <= 200; now++) {
            const hit = now % 5 === 0;
            if (hit && !on) taken++;
            if (on && now > 100) onTicks++;
            const want = p.want(now, { attackers: [{ index: 1, id: 934 }], hits: hit ? [{ tick: now, damage: on ? 0 : 5 }] : [], protectOn: on, points: 50, dialogOpen: false });
            on = want && now > 15;
            most = Math.max(most, p.stats().lead);
        }
        expect(most).toBe(1);
        expect(p.stats().lead).toBe(0);
        expect(taken).toBe(3);
        expect(onTicks).toBe(20);
    });

    test('one early hit of something else does not change the attack rate for the rest of the hunt', () => {
        // Hosted run 52645056107, seed 9, Legends' Quest: Nezikchened attacks each 5 ticks, and after a hit of another NPC the
        // prayer was on for 2 of 5 ticks. The fight ended at 0 points.
        const p = protectPulse({ rate: () => 5 });
        let on = false, onTicks = 0, taken = 0;
        for (let now = 1; now <= 200; now++) {
            const hit = now % 5 === 0, other = now === 14;
            if (hit && !on) taken++;
            if (on && now > 100) onTicks++;
            on = p.want(now, { attackers: [{ index: 1, id: 934 }], hits: hit || other ? [{ tick: now, damage: 0 }] : [], protectOn: on, points: 50, dialogOpen: false });
        }
        // The attack in the tick after the early hit comes before the new phase.
        expect(taken).toBe(1);
        expect(onTicks).toBe(20);
    });

    test('attacks that come before they are due do not make the prayer go on earlier', () => {
        const p = protectPulse({ rate: () => 6 });
        // Each attack comes a tick before its button is due: a new phase, not a late button.
        for (let now = 10; now <= 22; now++) {
            const hits = [10, 15, 19, 22].includes(now) ? [{ tick: now, damage: 5 }] : [];
            p.want(now, { attackers: [{ index: 1, id: 110 }], hits, protectOn: false, points: 50, dialogOpen: false });
        }
        expect(p.stats()).toMatchObject({ attacks: 4, missed: 3, lead: 0 });
    });

    test('goes off when the NPC stops attacking', () => {
        const r = fight({ ticks: 60, rate: 4, reachUntil: 20 });
        expect(r.view().protectOn).toBe(false);
        expect(r.spent).toBeLessThan(6);
    });

    test('an attacker with no attack yet and two attackers keep it on; no attacker keeps it off', () => {
        const v = (n: number): PulseView => ({ attackers: Array.from({ length: n }, (_, i) => ({ index: i, id: 49 })), hits: [], protectOn: false, points: 50, dialogOpen: false });
        const p = protectPulse({ rate: () => 4 });
        expect(p.want(10, v(0))).toBe(false);
        expect(p.want(11, v(1))).toBe(true);
        expect(p.want(11 + PULSE_OVERDUE_TICKS + 1, v(1))).toBe(false);
        expect(p.want(30, v(2))).toBe(true);
        expect(p.want(31, { ...v(2), points: 0 })).toBe(false);
    });

    test('two attackers cost two pulses, and the one that stays after a kill is still blocked', () => {
        // Hosted run 52597608350, extra:slayer-haggis-plan-dagger: the prayer stayed off for the second fire giant after each kill.
        const giants = [{ index: 1, next: 3, from: 0 }, { index: 2, next: 5, from: 0 }];
        let on = false, onTicks = 0, taken = 0, attacks = 0, spawned = 2;
        const p = protectPulse({ rate: () => 4 });
        for (let now = 1; now <= 400; now++) {
            const hits: { tick: number; damage: number }[] = [];
            // Each 40 ticks the older giant dies, and another one comes 8 ticks later.
            if (now % 40 === 0) giants.shift();
            if (now % 40 === 8 && now > 40) giants.push({ index: ++spawned, next: now + 2, from: now });
            for (const g of giants) if (now === g.next) { attacks++; g.next += 4; const damage = on ? 0 : 5; taken += damage; hits.push({ tick: now, damage }); }
            if (on) onTicks++;
            on = p.want(now, { attackers: giants.map(g => ({ index: g.index, id: 110 })), hits, protectOn: on, points: 50, dialogOpen: false });
        }
        expect(p.stats().attacks).toBe(attacks);
        expect(taken).toBe(0);
        expect(onTicks).toBeLessThan(400 * 0.7);
    });

    test('the last attack of an NPC that the player leaves behind sets no time for the next one', () => {
        // White Wolf Mountain, run 52701789325 seed 22: the first wolf misses and falls behind in tick 1327, and the second
        // one, beside the player since that tick, hits in tick 1328.
        const p = protectPulse({ rate: () => 4 });
        const view = (attackers: number[], swung: number[] | undefined, hits: number[], protectOn: boolean): PulseView =>
            ({ attackers: attackers.map(index => ({ index, id: 97 })), swung, hits: hits.map(tick => ({ tick, damage: 0 })), protectOn, points: 45, dialogOpen: false });
        expect(p.want(1326, view([2282], [], [], true))).toBe(true);
        expect(p.want(1327, view([2281], [2282], [1327], true))).toBe(true);
        // The attack of the second wolf sets its time: off for the ticks between two attacks.
        expect([1328, 1329, 1330, 1331].map(t => p.want(t, view([2281], t === 1328 ? [2281] : [], t === 1328 ? [1328] : [], true)))).toEqual([false, false, false, true]);
        // Run 52704730748 play 5: in multi-combat `attackers` is empty in tick 37, so the pulse does not know the Big Wolf 2271.
        const q = protectPulse({ rate: () => 4 });
        expect(q.want(37, view([], [], [], true))).toBe(false);
        expect(q.want(38, view([2272], [2271], [38], true))).toBe(true);
        // Without swing data the pulse goes by the wolf that left. An empty list counts as no data: each hit has a swing, so the
        // view missed it, and a pulse that then waited for a swing would have the prayer on all the time.
        for (const swung of [undefined, []]) {
            const old = protectPulse({ rate: () => 4 });
            expect([old.want(1326, view([2282], swung, [], true)), old.want(1327, view([2281], swung, [1327], true))]).toEqual([true, true]);
            const only = protectPulse({ rate: () => 4 });
            expect([only.want(1, view([1], swung, [], true)), only.want(2, view([1], swung, [2], true))]).toEqual([true, false]);
        }
    });

    test('the state names the NPCs that swing at the player', () => {
        const npc = (index: number, targetIndex: number, animId: number) => ({ index, targetIndex, animId });
        const st = { nearbyNpcs: [npc(1, 32768 + 9, 75), npc(2, 32768 + 9, -1), npc(3, 32768 + 4, 75), npc(4, -1, 75)] };
        expect(swungNpcs(st, 9)).toEqual([1]);
        expect(swungNpcs(st, 5)).toEqual([]);
        expect(swungNpcs(st, undefined)).toBeUndefined();
    });

    test('a victim that hits back in the tick in which it targets the player is blocked', () => {
        // 29 hits of extra:slayer-haggis-plan-dagger seed 7 came in the first tick of a new fire giant.
        const run = (known: boolean) => {
            const p = protectPulse({ rate: () => 5 });
            let on = false, taken = 0;
            for (let now = 1; now <= 40; now++) {
                const hit = now >= 4 && (now - 4) % 5 === 0, giant = { index: 1, id: 110 };
                if (hit && !on) taken++;
                on = p.want(now, { attackers: now >= 4 ? [giant] : [], ...(known && now >= 2 ? { victim: giant } : {}), hits: hit ? [{ tick: now, damage: on ? 0 : 5 }] : [], protectOn: on, points: 50, dialogOpen: false });
            }
            return taken;
        };
        expect([run(false), run(true)]).toEqual([1, 0]);
    });

    test('release turns the prayer off once and gives the guard back', () => {
        const sent: number[] = [];
        let held = 0;
        const view: PulseView = { attackers: [{ index: 1, id: 49 }], hits: [], protectOn: true, points: 50, dialogOpen: false };
        const p = createProtectPulse({ tick: () => 5, view: () => view, rate: () => 4, toggle: i => sent.push(i), hold: () => { held++; return { release() { held--; } }; } });
        expect(p.release()).toBe(false);
        expect(p.tick()).toBe(false);
        expect(held).toBe(1);
        expect(p.release()).toBe(true);
        expect(p.release()).toBe(false);
        expect([sent, held]).toEqual([[14], 0]);
    });

    test('an open window is closed for protection only', () => {
        const sent: number[] = [];
        let view: PulseView = { attackers: [], hits: [], protectOn: true, points: 50, dialogOpen: true };
        const p = createProtectPulse({ tick: () => 5, view: () => view, rate: () => 4, toggle: i => sent.push(i), hold: () => ({ release() {} }) });
        expect(p.tick()).toBe(false);
        view = { ...view, attackers: [{ index: 1, id: 49 }], protectOn: false };
        expect(p.tick()).toBe(true);
        expect(sent).toEqual([14]);
    });
});

/** The account swings each 4 ticks, 2 later when it has to walk. Order of the engine: inputs, NPCs (the splat of the last tick's swing), swing, prayer timer. */
function swings(o: { ticks: number; spare?: (points: number) => boolean; poisonAt?: number; walkAt?: number; stopAt?: number }) {
    let now = 0, on = false, counter = 0, spent = 0, next = 3, boosted = 0, hits = 0, swung = false, queued = false, sent = 0;
    const inbox: number[] = [];
    const pulse = createProtectPulse({
        tick: () => now, rate: () => 4, hold: () => ({ release() {} }),
        view: () => ({ attackers: [], hits: [], protectOn: false, points: 99 - spent, dialogOpen: false }),
        toggle: i => { expect(i).toBe(10); sent++; inbox.push(now + 1); },
        boost: { prayer: 10, speed: () => 4, spare: o.spare ?? (() => true), view: () => ({ on, engaged: now < (o.stopAt ?? Infinity), swung }) },
    });
    for (now = 1; now <= o.ticks; now++) {
        while (inbox.length && inbox[0]! <= now) { inbox.shift(); on = !on; }
        swung = queued;
        queued = false;
        if (now === o.walkAt) next += 2;
        if (now >= next && now < (o.stopAt ?? Infinity)) { hits++; if (on) boosted++; queued = true; next = now + 4; }
        if (now === o.poisonAt) swung = true;
        if (on) { counter += 12; if (counter >= 60) { spent++; counter -= 60; } }
        pulse.tick();
    }
    return { spent, boosted, hits, on, sent, stats: pulse.stats() };
}

describe('the boost of the own swings', () => {
    test('is on for each swing after the first and takes a point for 5 swings', () => {
        const r = swings({ ticks: 402 });
        expect(r.hits).toBe(100);
        expect(r.boosted).toBe(99);
        expect(r.spent).toBeLessThanOrEqual(20);
        expect(r.stats.boostTicks).toBe(99);
    });

    test('a poison splat between two swings does not move the next one', () => {
        const r = swings({ ticks: 202, poisonAt: 101 });
        expect(r.boosted).toBe(r.hits - 1);
    });

    test('waits for a swing that comes two ticks late', () => {
        const r = swings({ ticks: 202, walkAt: 100 });
        expect(r.boosted).toBe(r.hits - 1);
    });

    test('goes off without a target, and stays off without spare points', () => {
        expect(swings({ ticks: 60, stopAt: 30 }).on).toBe(false);
        const none = swings({ ticks: 60, spare: () => false });
        expect([none.boosted, none.sent, none.spent]).toEqual([0, 0, 0]);
    });

    test('a second prayer follows the same swings by its own rule, and the release ends both', () => {
        let now = 0, rich = true;
        const shown = new Map([[10, false], [11, false]]);
        const pulse = createProtectPulse({
            tick: () => now, rate: () => 4, hold: () => ({ release() {} }),
            view: () => ({ attackers: [], hits: [], protectOn: false, points: 99, dialogOpen: false }),
            toggle: i => { shown.set(i, !shown.get(i)); },
            boost: { prayer: 10, speed: () => 4, spare: () => true, view: () => ({ on: shown.get(10)!, engaged: true, swung: now % 4 === 0 }),
                second: { prayer: 11, on: () => shown.get(11)!, spare: () => rich } },
        });
        const run = (to: number) => { const on: number[] = []; for (; now < to; now++) { pulse.tick(); if (shown.get(11)) on.push(now); } return on; };
        const first = run(41);
        expect(first.length).toBeGreaterThanOrEqual(9);
        expect(shown.get(10)).toBe(shown.get(11));
        rich = false;
        run(43);
        expect(run(83)).toEqual([]);
        rich = true;
        while (!shown.get(11)) { pulse.tick(); now++; }
        expect(pulse.release()).toBe(true);
        expect([...shown.values()]).toEqual([false, false]);
    });

    test('opt-in firstSwing boosts the first swing and post-walk swings at 1 tick of drain per swing', () => {
        const run = (firstSwing: boolean) => {
            let now = 0, on = false, counter = 0, spent = 0, boosted = 0, hits = 0, swung = false, queued = false;
            const inbox: number[] = [];
            // Monster 1 engaged ticks 2..15 (swings at 3,7,11,15), gap ticks 16..20, Monster 2 engaged ticks 21..35 (swings at 22,26,30,34).
            const engagedAt = (t: number) => (t >= 2 && t <= 15) || (t >= 21 && t <= 35);
            const swingTicks = new Set([3, 7, 11, 15, 22, 26, 30, 34]);
            const pulse = createProtectPulse({
                tick: () => now, rate: () => 4, hold: () => ({ release() {} }),
                view: () => ({ attackers: [], hits: [], protectOn: false, points: 81 - spent, dialogOpen: false }),
                toggle: () => inbox.push(now + 1),
                boost: {
                    prayer: 10, firstSwing, speed: () => 4, spare: () => true,
                    view: () => ({ on, engaged: engagedAt(now), swung }),
                },
            });
            for (now = 1; now <= 40; now++) {
                while (inbox.length && inbox[0]! <= now) { inbox.shift(); on = !on; }
                swung = queued;
                queued = false;
                if (swingTicks.has(now)) { hits++; if (on) boosted++; queued = true; }
                if (on) { counter += 12; if (counter >= 60) { spent++; counter -= 60; } }
                pulse.tick();
            }
            return { hits, boosted, onTicks: pulse.stats().boostTicks, spent };
        };
        const legacy = run(false);
        const optIn = run(true);
        // Legacy misses tick 3 (first swing) and tick 22 (first swing after 6-tick walk gap).
        expect(legacy.hits).toBe(8);
        expect(legacy.boosted).toBe(6);
        // Opt-in firstSwing boosts all 8 swings with exactly 8 ticks on (1 tick per swing).
        expect(optIn.hits).toBe(8);
        expect(optIn.boosted).toBe(8);
        expect(optIn.onTicks).toBe(8);
        expect(optIn.spent).toBe(1);
    });

    test('opt-in fallback activates only when primary spare is false, keeps protection safe, and releases cleanly', () => {
        let now = 0, primaryRich = true, points = 81;
        const shown = new Map([[14, false], [10, false], [4, false]]);
        const inbox: { at: number; prayer: number }[] = [];
        let taken = 0, ultBoosted = 0, superBoosted = 0, swung = false, queued = false;
        const pulse = createProtectPulse({
            tick: () => now, rate: () => 5, hold: () => ({ release() {} }),
            view: () => ({
                attackers: [{ index: 1, id: 110 }],
                hits: now >= 5 && now % 5 === 0 ? [{ tick: now, damage: shown.get(14) ? 0 : 5 }] : [],
                protectOn: shown.get(14)!, points, dialogOpen: false,
            }),
            toggle: i => inbox.push({ at: now + 1, prayer: i }),
            boost: {
                prayer: 10, firstSwing: true, speed: () => 4, spare: () => primaryRich,
                fallback: { prayer: 4, on: () => shown.get(4)!, spare: p => p > 12 },
                view: () => ({ on: shown.get(10)!, engaged: now >= 2, swung }),
            },
        });
        for (now = 1; now <= 44; now++) {
            while (inbox.length && inbox[0]!.at <= now) { const m = inbox.shift()!; shown.set(m.prayer, !shown.get(m.prayer)); }
            swung = queued;
            queued = false;
            if (now >= 5 && now % 5 === 0 && !shown.get(14)) taken++;
            if (now >= 3 && (now - 3) % 4 === 0) {
                if (shown.get(10)) ultBoosted++;
                if (shown.get(4)) superBoosted++;
                expect(shown.get(10) && shown.get(4)).toBe(false);
                queued = true;
            }
            if (now === 20) primaryRich = false;
            pulse.tick();
        }
        expect(taken).toBe(0);
        expect(ultBoosted).toBeGreaterThanOrEqual(4);
        expect(superBoosted).toBeGreaterThanOrEqual(5);
        // Zero prayer never turns any boost prayer on.
        points = 0;
        pulse.release();
        while (inbox.length) { const m = inbox.shift()!; shown.set(m.prayer, !shown.get(m.prayer)); }
        expect([...shown.values()]).toEqual([false, false, false]);
    });

    test('opt-in skipProtect keeps protection off while running swing boosts, and immediately re-enables when false or careful', () => {
        let now = 0, hp = 99, careful = false, swung = false, queued = false, held = false, released = false;
        const shown = new Map([[14, false], [10, false]]);
        const inbox: { at: number; prayer: number }[] = [];
        let protOnAbove60 = 0, protBlockedBelow60 = 0, boosted = 0;
        const pulse = createProtectPulse({
            tick: () => now, rate: () => 4,
            hold: () => { held = true; return { release() { released = true; } }; },
            skipProtect: () => hp >= 60,
            careful: () => careful,
            view: () => ({
                attackers: [{ index: 1, id: 81 }],
                hits: now >= 4 && now % 4 === 0 ? [{ tick: now, damage: shown.get(14) ? 0 : 1 }] : [],
                protectOn: shown.get(14)!, points: 81, dialogOpen: false,
            }),
            toggle: i => inbox.push({ at: now + 1, prayer: i }),
            boost: {
                prayer: 10, firstSwing: true, speed: () => 4, spare: p => p > 12,
                view: () => ({ on: shown.get(10)!, engaged: now >= 2, swung }),
            },
        });
        for (now = 1; now <= 36; now++) {
            while (inbox.length && inbox[0]!.at <= now) { const m = inbox.shift()!; shown.set(m.prayer, !shown.get(m.prayer)); }
            swung = queued;
            queued = false;
            if (now <= 16 && shown.get(14)) protOnAbove60++;
            if (now >= 20 && now % 4 === 0 && shown.get(14)) protBlockedBelow60++;
            if (now >= 3 && (now - 3) % 4 === 0) {
                if (shown.get(10)) boosted++;
                queued = true;
            }
            if (now === 17) hp = 59; // Drop below 60%: phase was already tracked so tick 20 is blocked immediately.
            pulse.tick();
        }
        expect(held).toBe(true);
        expect(protOnAbove60).toBe(0);
        expect(protBlockedBelow60).toBe(5);
        expect(boosted).toBeGreaterThanOrEqual(7);
        expect(pulse.stats().missed).toBe(0);
        expect(pulse.stats().lead).toBe(0);
        // careful overrides skipProtect even above 60% HP.
        hp = 99;
        careful = true;
        now = 37;
        expect(protectPulse({ rate: () => 4, skipProtect: () => true, careful: () => true }).want(1, {
            attackers: [{ index: 1, id: 81 }], hits: [], protectOn: false, points: 81, dialogOpen: false,
        })).toBe(true);
        pulse.release();
        expect(released).toBe(true);
    });
});
