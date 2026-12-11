import { describe, expect, test } from 'bun:test';
import {
    CONTEST_SAMPLE_SITE_TICKS,
    CONTESTED_MEMORY_TRIPS,
    UNCONTESTED_TICKS_PER_HERB,
    chooseContestAwareSite,
    createDruidContestCounter,
    expectedTicksPerHerb,
    forceContested,
    formatSiteSwitch,
    isSiteContested,
    parseDruidSiteList,
    rememberSiteTrip,
    shouldLeaveContestedSite,
    type ContestSite,
    type DruidContestSummary,
    type DruidContestTick,
} from '../src/bank-artisan/druid-site-contest';
import { parseHerbloreDruidsOptions } from '../src/bank-artisan/herblore-druids';

const ME = 33368;
const ROOM = { worldX: 2613, worldZ: 9485 };
const druid = (index: number, targetIndex: number, inCombat: boolean) =>
    ({ name: 'Chaos druid', index, x: 2612, z: 9486, targetIndex, inCombat, hp: 20 });

// Ticks shaped like the live crowded Yanille room: a refusal in about one tick of four, no free druid in about one of
// three, and a herb (Grimy ranarr 207) about each 150 ticks.
function crowdedTicks(n: number, startTick = 0): DruidContestTick[] {
    const out: DruidContestTick[] = [];
    let obs = 0;
    let herbs = 0;
    for (let i = 0; i < n; i++) {
        const t = startTick + i + 1;
        if (i % 4 === 0) obs++;
        if (i > 0 && i % 150 === 0) herbs++;
        out.push({
            tick: t,
            player: ROOM,
            selfRef: ME,
            npcs: i % 3 === 0 ? [druid(1, 33109, true)] : [druid(1, 33109, true), druid(2, -1, false)],
            messages: [{ text: 'Someone else is fighting that.', observationId: obs }],
            inventory: herbs ? [{ id: 207, count: herbs }] : [],
        });
    }
    return out;
}

const summaryOf = (site: ContestSite, ticks: DruidContestTick[]): DruidContestSummary => {
    const c = createDruidContestCounter(site, 0);
    for (const t of ticks) c.observe(t);
    return c.summary();
};

describe('druid site contention', () => {
    test('counts refusals once each, ticks with no free druid, and herbs gained at the site', () => {
        const c = createDruidContestCounter('yanille', 100);
        const msgs = [{ text: 'Welcome to RuneScape.', observationId: 1 }];
        // The first tick primes the message cursor: messages from before the trip are not refusals.
        c.observe({ tick: 100, player: { worldX: 2613, worldZ: 3092 }, selfRef: ME, npcs: [], messages: [...msgs, { text: 'Someone else is fighting that.', observationId: 2 }], inventory: [] });
        const fight = { text: 'Someone else is fighting that.', observationId: 3 };
        c.observe({ tick: 101, player: ROOM, selfRef: ME, npcs: [druid(1, 33109, true)], messages: [...msgs, fight], inventory: [] });
        // The same message seen again is not a new refusal; our own druid counts as free.
        c.observe({ tick: 102, player: { ...ROOM, combatTargetIndex: 5 }, selfRef: ME, npcs: [druid(5, ME, true)], messages: [...msgs, fight], inventory: [{ id: 207, count: 1 }] });
        // A herb dropped (junk) lowers the count and adds nothing; a new one adds one.
        c.observe({ tick: 103, player: ROOM, selfRef: ME, npcs: [druid(6, -1, false)], messages: [], inventory: [] });
        c.observe({ tick: 104, player: ROOM, selfRef: ME, npcs: [druid(6, -1, false)], messages: [], inventory: [{ id: 259, count: 1 }] });
        const sum = c.summary();
        expect(sum).toMatchObject({ siteTicks: 4, refusals: 1, noFreeTicks: 1, herbs: 2, tripTicks: 4 });
        expect(sum.refusalsPer100).toBe(25);
        expect(sum.noFreeShare).toBe(0.25);
        expect(sum.ticksPerHerb).toBe(2);
    });

    test('a crowded Yanille sample is contested; an empty one with a slow start is not', () => {
        const crowded = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS));
        expect(crowded.refusalsPer100).toBeCloseTo(25, 0);
        expect(isSiteContested(crowded)).toBe(true);
        const empty = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS).map(t => ({ ...t, messages: [] })));
        expect(isSiteContested(empty)).toBe(false);
        // Too few ticks at the site: no verdict yet.
        expect(isSiteContested(summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS - 1)))).toBe(false);
    });

    test('crowded Yanille leaves for Taverley, and the next trips go to Taverley until the memory ends', () => {
        const sum = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS));
        const order: ContestSite[] = ['yanille', 'taverley', 'ardougne'];
        const eligible = () => true;
        const d = shouldLeaveContestedSite({ sum, order, eligible, memory: {}, trip: 1 });
        expect(d).toEqual({ leave: true, to: 'taverley', altTicksPerHerb: UNCONTESTED_TICKS_PER_HERB.taverley });
        const memory = rememberSiteTrip({}, sum, 1);
        expect(memory.yanille!.ticksPerHerb).toBeGreaterThan(UNCONTESTED_TICKS_PER_HERB.taverley);
        for (let k = 1; k < 1 + CONTESTED_MEMORY_TRIPS; k++) {
            expect(chooseContestAwareSite({ order, eligible, memory, trip: k })).toBe('taverley');
        }
        expect(chooseContestAwareSite({ order, eligible, memory, trip: 1 + CONTESTED_MEMORY_TRIPS })).toBe('yanille');
        // An ineligible Taverley (not on the list) keeps the run at Yanille.
        expect(shouldLeaveContestedSite({ sum, order: ['yanille'], eligible, memory: {}, trip: 1 }).leave).toBe(false);
    });

    test('both sites crowded: the run takes the better measured rate', () => {
        const order: ContestSite[] = ['yanille', 'taverley'];
        const eligible = () => true;
        const yan = { ...summaryOf('yanille', crowdedTicks(1500)), ticksPerHerb: 110 };
        const tav = { ...summaryOf('taverley', crowdedTicks(1500).map(t => ({ ...t, player: { worldX: 2933, worldZ: 9849 }, npcs: [] }))), ticksPerHerb: 140 };
        let memory = rememberSiteTrip({}, yan, 1);
        memory = rememberSiteTrip(memory, tav, 2);
        expect(expectedTicksPerHerb('yanille', memory, 2)).toBe(110);
        expect(expectedTicksPerHerb('taverley', memory, 2)).toBe(140);
        expect(chooseContestAwareSite({ order, eligible, memory, trip: 2 })).toBe('yanille');
        // At Yanille again at 110: Taverley's measured 140 does not beat it, so the trip stays.
        expect(shouldLeaveContestedSite({ sum: yan, order, eligible, memory, trip: 2 }).leave).toBe(false);
    });

    test('a contested trip with no herb leaves and stays away, also from a remembered slow Taverley', () => {
        const order: ContestSite[] = ['yanille', 'taverley'];
        const eligible = () => true;
        const zero = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS).map(t => ({ ...t, inventory: [] })));
        expect(zero.herbs).toBe(0);
        const memory = { taverley: { ticksPerHerb: 200, untilTrip: 5 } };
        const d = shouldLeaveContestedSite({ sum: zero, order, eligible, memory, trip: 1 });
        expect(d).toMatchObject({ leave: true, to: 'taverley' });
        const after = rememberSiteTrip(memory, zero, 1);
        expect(after.yanille!.ticksPerHerb).toBe(zero.ticksPerHerb);
        expect(after.yanille!.ticksPerHerb).toBeGreaterThan(200 * 1.15);
        expect(chooseContestAwareSite({ order, eligible, memory: after, trip: 1 })).toBe('taverley');
    });

    test('the list order is the preference: an empty first site is taken even with a faster later one', () => {
        expect(chooseContestAwareSite({ order: ['taverley', 'yanille'], eligible: () => true, memory: {}, trip: 0 })).toBe('taverley');
        expect(chooseContestAwareSite({ order: ['yanille', 'taverley'], eligible: s => s !== 'yanille', memory: {}, trip: 0 })).toBe('taverley');
    });

    test('a forced contest makes an empty practice site crowded and slow', () => {
        const empty = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS).map(t => ({ ...t, messages: [] })));
        const forced = forceContested(empty);
        expect(isSiteContested(forced)).toBe(true);
        expect(forced.ticksPerHerb).toBeGreaterThanOrEqual(4 * UNCONTESTED_TICKS_PER_HERB.yanille);
        expect(shouldLeaveContestedSite({ sum: forced, order: ['yanille', 'taverley'], eligible: () => true, memory: {}, trip: 1 }).leave).toBe(true);
    });

    test('a contested site that comes back empty is counted as empty again', () => {
        const sum = summaryOf('yanille', crowdedTicks(600));
        const memory = rememberSiteTrip({}, sum, 1);
        const empty = summaryOf('yanille', crowdedTicks(600).map(t => ({ ...t, messages: [] })));
        expect(rememberSiteTrip(memory, empty, 2).yanille).toBeUndefined();
    });

    test('DRUID_SITE takes one site, an ordered list or auto', () => {
        expect(parseDruidSiteList('yanille')).toEqual(['yanille']);
        expect(parseDruidSiteList(' Yanille, taverley ,ardougne,yanille')).toEqual(['yanille', 'taverley', 'ardougne']);
        expect(parseDruidSiteList('auto')).toEqual(['yanille', 'taverley', 'ardougne']);
        expect(parseDruidSiteList(undefined)).toBeUndefined();
        expect(() => parseDruidSiteList('yanille,varrock')).toThrow();
        expect(parseHerbloreDruidsOptions(['99', 'DRUID_SITE=yanille'], {})).not.toHaveProperty('sites');
        expect(parseHerbloreDruidsOptions(['99', 'DRUID_SITE=yanille,taverley,ardougne'], {})).toMatchObject({
            site: 'yanille',
            sites: ['yanille', 'taverley', 'ardougne'],
        });
        expect(() => parseHerbloreDruidsOptions(['99', 'DRUID_SITE=lumbridge'], {})).toThrow();
    });

    test('the decision line carries the numbers', () => {
        const sum = summaryOf('yanille', crowdedTicks(CONTEST_SAMPLE_SITE_TICKS));
        const line = formatSiteSwitch({ reason: 'early', from: 'yanille', to: 'taverley', sum, expected: 58, tick: 500 });
        expect(line.startsWith('DRUID_SITE_SWITCH ')).toBe(true);
        expect(JSON.parse(line.slice('DRUID_SITE_SWITCH '.length))).toMatchObject({
            reason: 'early', from: 'yanille', to: 'taverley', tick: 500, expectedTicksPerHerb: 58, siteTicks: CONTEST_SAMPLE_SITE_TICKS,
        });
    });
});
