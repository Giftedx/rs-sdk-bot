import { expect, test } from 'bun:test';
import { druidCrowdWatch } from '../src/bank-artisan/druid-site-census';
import { acquireHerbsAtArdyDruidTower, pickHerbPlace } from '../src/quest/watchtower-prep';

type Msg = { text: string; observationId: number; tick: number };
const GUAM = { clean: 249, grimy: 199, count: 2 };

// A handle at the door of the Ardougne tower. The state counts the ticks of the server, the session its own from the
// login, so a message of the state is always "later" than the session tick.
const STATE_AHEAD = 5_000;
function handle(o: { picksToOpen: number; others: number; guam: number; druids?: number }) {
    let tick = 0, x = 2565, obs = 10, picks = 0, pending = false;
    const items = new Map([[249, o.guam]]);
    const msgs: Msg[] = [{ text: 'You manage to pick the lock.', observationId: 10, tick: STATE_AHEAD }];
    const door = { id: 2554, x: 2565, z: 3356, name: 'Door', optionsWithIndex: [{ text: 'Open', opIndex: 1 }, { text: 'Pick-lock', opIndex: 5 }] };
    const step = () => {
        tick++;
        if (!pending) return;
        pending = false;
        if (++picks < o.picksToOpen) msgs.push({ text: 'You fail to pick the lock.', observationId: ++obs, tick: STATE_AHEAD + tick });
        else { x = 2564; msgs.push({ text: 'You manage to pick the lock.', observationId: ++obs, tick: STATE_AHEAD + tick }); }
    };
    const q: any = {
        s: { tick: () => tick, direct: async () => {}, client: { selfSlot: 1 }, bot: {} },
        pos: () => ({ worldX: x, worldZ: 3356, level: 0 }),
        st: () => ({
            gameMessages: msgs, groundItems: [], nearbyNpcs: [],
            nearbyPlayers: Array.from({ length: o.others }, (_, i) => ({ index: 50 + i, worldX: 2562, worldZ: 3355 + i, level: 0 })),
        }),
        cnt: (id: number) => items.get(id) ?? 0, has: (id: number) => (items.get(id) ?? 0) > 0, slot: () => undefined, xp: () => 0,
        cheb: () => 0, near: () => true, lvl: () => 0,
        guard: async () => {}, travel: async () => {}, walk: async () => {}, attackNpc: async () => {},
        findLoc: (pred: (l: any) => boolean) => [door].find(pred),
        opIndex: (target: any, re: RegExp) => target.optionsWithIndex.find((i: any) => re.test(i.text))?.opIndex ?? 0,
        opLoc: async (_: unknown, op: number) => { if (op === 1) x = 2565; else pending = true; },
        waitTicks: async (n = 1) => { for (let i = 0; i < n; i++) step(); },
        waitUntil: async (pred: () => boolean, max = 10) => { for (let i = 0; i < max && !pred(); i++) step(); return pred(); },
        fail: async (m: string) => { throw new Error(m); },
    };
    return { q, picks: () => picks, tick: () => tick, x: () => x };
}

// Live run, plan-64-slayer-99: the second visit to the tower used its 60 tries within a tick or two, because an answer of
// the first visit still matched.
test('each Pick Lock at the tower waits for its own answer', async () => {
    const h = handle({ picksToOpen: 4, others: 2, guam: 1 });
    expect(await acquireHerbsAtArdyDruidTower(h.q, [GUAM])).toBe('contested');
    expect(h.picks()).toBe(4);
    expect(h.x()).toBe(2565);
});

test('a tower with a player for each druid is left at its door, with the herbs that are short', async () => {
    const h = handle({ picksToOpen: 1, others: 4, guam: 1 });
    expect(await acquireHerbsAtArdyDruidTower(h.q, [GUAM])).toBe('contested');
    expect(h.picks()).toBe(0);
});

test('a pack with each herb makes no trip', async () => {
    const h = handle({ picksToOpen: 1, others: 0, guam: 2 });
    expect(await acquireHerbsAtArdyDruidTower(h.q, [GUAM])).toBe('done');
    expect(h.tick()).toBe(0);
});

// The planner's trips from the citizens of Yanille to each place and on to Sanfew, and one guam: 4 herb drops.
const FROM_YANILLE = { yanille: 229, taverley: 355, ardougne: 288, citizens: 127 };
const FROM_TAVERLEY = { yanille: 306, taverley: 124, ardougne: 288, citizens: 300 };
const place = (o: Parameters<typeof pickHerbPlace>[0]) => pickHerbPlace(o)?.place;

test('the herbs come from the place with the lowest price, the crowd and the trips counted', () => {
    expect(place({ herbs: 4, others: { yanille: 3, taverley: 7, ardougne: 3 }, trips: FROM_TAVERLEY })).toBe('yanille');
    expect(place({ herbs: 4, others: { yanille: 3, taverley: 6, ardougne: 3 }, trips: FROM_YANILLE })).toBe('yanille');
    expect(place({ herbs: 4, others: { yanille: 3, taverley: 1, ardougne: 3 }, trips: FROM_TAVERLEY })).toBe('taverley');
});

test('without a lockpick the Yanille room is no choice', () => {
    const { yanille: _, ...trips } = FROM_YANILLE;
    expect(place({ herbs: 4, others: { yanille: 0, taverley: 0, ardougne: 9 }, trips })).toBe('taverley');
});

test('without a census the empty rates and the trips decide', () => {
    expect(place({ herbs: 4, others: {}, trips: FROM_TAVERLEY })).toBe('taverley');
    expect(place({ herbs: 4, others: {}, trips: FROM_YANILLE })).toBe('yanille');
});

test('the citizens are the choice only when each druid site costs more', () => {
    expect(place({ herbs: 4, others: { yanille: 5, taverley: 9, ardougne: 6 }, trips: FROM_YANILLE })).toBe('yanille');
    expect(place({ herbs: 4, others: { yanille: 14, taverley: 14, ardougne: 9 }, trips: FROM_YANILLE })).toBe('citizens');
});

test('druids that gave nothing twice are left, with the same players there', () => {
    const at = { herbs: 4, others: { yanille: 3, taverley: 6, ardougne: 3 }, trips: { ...FROM_YANILLE, yanille: 127, citizens: 169 } };
    expect(place(at)).toBe('yanille');
    expect(place({ ...at, starved: { yanille: 1 } })).toBe('yanille');
    expect(place({ ...at, starved: { yanille: 2 } })).toBe('citizens');
});

test('a census under way does not replace the players that the account counted itself', async () => {
    let answer = (_: { others: Record<string, number> }) => {};
    const crowd = druidCrowdWatch<'yanille' | 'taverley'>(() => new Promise(r => { answer = r; }));
    crowd.refresh();
    expect(crowd.pending()).toBe(true);
    crowd.seen('taverley', 7);
    answer({ others: { yanille: 3, taverley: 2 } });
    await Bun.sleep(0);
    expect(crowd.pending()).toBe(false);
    expect(crowd.others()).toEqual({ yanille: 3, taverley: 7 });
    crowd.refresh();
    answer({ others: { yanille: 4, taverley: 1 } });
    await Bun.sleep(0);
    expect(crowd.others()).toEqual({ yanille: 4, taverley: 1 });
});

test('three others inside give no experience for 40 ticks: the account leaves the tower', async () => {
    const h = handle({ picksToOpen: 1, others: 3, guam: 1 });
    expect(await acquireHerbsAtArdyDruidTower(h.q, [GUAM])).toBe('contested');
    expect(h.picks()).toBe(1);
    expect(h.tick()).toBeGreaterThanOrEqual(40);
    expect(h.tick()).toBeLessThan(50);
    expect(h.x()).toBe(2565);
});
