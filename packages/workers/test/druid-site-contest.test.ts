import { describe, expect, test } from 'bun:test';
import {
    CONTEST_SAMPLE_SITE_TICKS,
    CONTESTED_REFUSALS_PER_100,
    CONTESTED_MEMORY_ALL_TICKS,
    CONTESTED_MEMORY_TRIPS,
    SITE_SWITCH_MARGIN,
    SITE_SWITCH_TRAVEL_TICKS,
    SITE_TRIP_TICKS,
    TRIP_END_MIN_SITE_TICKS,
    UNCONTESTED_TICKS_PER_HERB,
    DRUID_SPAWNS,
    censusAfterTrip,
    censusTicksPerHerb,
    chooseContestAwareSite,
    createDruidContestCounter,
    expectedTicksPerHerb,
    forceContested,
    formatSiteSwitch,
    isSiteContested,
    parseDruidSiteList,
    rememberSiteTrip,
    shouldLeaveContestedSite,
    withSwitchTravel,
    type ContestSite,
    type DruidContestSummary,
    type DruidContestTick,
    type SiteCensus,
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

    test('"already under attack" is the account\'s own combat window, not another player on the druid', () => {
        const c = createDruidContestCounter('yanille', 100);
        c.observe({ tick: 100, player: ROOM, selfRef: ME, npcs: [], messages: [], inventory: [] });
        c.observe({ tick: 101, player: ROOM, selfRef: ME, npcs: [druid(1, -1, false)], messages: [{ text: "I'm already under attack!", observationId: 1 }], inventory: [] });
        c.observe({ tick: 102, player: ROOM, selfRef: ME, npcs: [druid(1, -1, false)], messages: [{ text: 'Someone else is fighting that.', observationId: 2 }], inventory: [] });
        expect(c.summary().refusals).toBe(1);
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

    // The IronHaggis live sequence with every site crowded: Yanille 162.5 ticks a herb (early exit at tick 532),
    // Taverley 501 (early exit at 1061), Ardougne 254.5 (trip end at 1727).
    const live = (site: ContestSite, ticksPerHerb: number, siteTicks = CONTEST_SAMPLE_SITE_TICKS): DruidContestSummary => ({
        site, tripTicks: siteTicks + 25, siteTicks, refusals: Math.round(siteTicks / 5), noFreeTicks: 0, herbs: 2,
        refusalsPer100: 20, noFreeShare: 0, ticksPerHerb,
    });

    test('every site crowded: the run stays at the best measured site and does not cycle', () => {
        const order: ContestSite[] = ['yanille', 'taverley', 'ardougne'];
        const eligible = () => true;
        let memory: Parameters<typeof rememberSiteTrip>[0] = {};
        expect(shouldLeaveContestedSite({ sum: live('yanille', 162.5), order, eligible, memory, trip: 0, tick: 532 })).toMatchObject({ leave: true, to: 'taverley' });
        memory = rememberSiteTrip(memory, live('yanille', 162.5), 0, undefined, 532);
        expect(shouldLeaveContestedSite({ sum: live('taverley', 501), order, eligible, memory, trip: 1, tick: 1061 })).toMatchObject({ leave: true, to: 'ardougne' });
        memory = rememberSiteTrip(memory, live('taverley', 501), 1, undefined, 1061);
        memory = rememberSiteTrip(memory, live('ardougne', 254.5, 215), 2, undefined, 1727);
        const scope = { sites: order, tick: 1733 };
        // Trip 3: Yanille's 3-trip memory has run out, but every site is crowded, so it keeps its measured 162.5.
        expect(chooseContestAwareSite({ order, eligible, memory, trip: 3, tick: 1733, from: 'ardougne' })).toBe('yanille');
        expect(expectedTicksPerHerb('yanille', memory, 3, scope)).toBe(162.5);
        // At Yanille again at about the same rate: Ardougne 254.5 and Taverley 501 do not beat it, so the trip stays.
        let tick = 1733;
        for (let trip = 3; trip < 12; trip++) {
            tick += 500;
            expect(shouldLeaveContestedSite({ sum: live('yanille', 165), order, eligible, memory, trip, tick })).toEqual({ leave: false });
            memory = rememberSiteTrip(memory, live('yanille', 165), trip, undefined, tick);
            expect(chooseContestAwareSite({ order, eligible, memory, trip: trip + 1, tick, from: 'yanille' })).toBe('yanille');
        }
        // After CONTESTED_MEMORY_ALL_TICKS from the Taverley sample, Taverley counts as empty again: one re-probe.
        expect(chooseContestAwareSite({ order, eligible, memory, trip: 12, tick: 1061 + CONTESTED_MEMORY_ALL_TICKS, from: 'yanille' })).toBe('taverley');
    });

    test('a switch pays its walk: a small gain over one trip does not move the run', () => {
        expect(withSwitchTravel(58, 'yanille', 'taverley')).toBeCloseTo(58 * (1 + SITE_SWITCH_TRAVEL_TICKS / SITE_TRIP_TICKS.taverley), 6);
        expect(withSwitchTravel(58, 'taverley', 'taverley')).toBe(58);
        expect(withSwitchTravel(58, undefined, 'taverley')).toBe(58);
        const order: ContestSite[] = ['yanille', 'taverley'];
        // 70 beats Taverley's 58 by more than SITE_SWITCH_MARGIN alone (66.7), but not with the walk (72.8).
        expect(70 > 58 * SITE_SWITCH_MARGIN).toBe(true);
        expect(shouldLeaveContestedSite({ sum: live('yanille', 70), order, eligible: () => true, memory: {}, trip: 1, tick: 400 }).leave).toBe(false);
        expect(shouldLeaveContestedSite({ sum: live('yanille', 80), order, eligible: () => true, memory: {}, trip: 1, tick: 400 }).leave).toBe(true);
        // At trip end: crowded Yanille at 60 against empty Taverley at 58 plus the walk stays at Yanille.
        const memory = rememberSiteTrip({}, live('yanille', 60), 1, undefined, 400);
        expect(chooseContestAwareSite({ order, eligible: () => true, memory, trip: 2, tick: 410, from: 'yanille' })).toBe('yanille');
    });

    test('the fixed walk outweighs a faster site for two herbs unless the current site is contested', () => {
        const trip = { order: ['taverley', 'yanille'] as const, from: 'taverley' as const, eligible: () => true, trip: 2, memory: {} };
        expect(withSwitchTravel(39, 'taverley', 'yanille', 2)).toBeCloseTo(39 + SITE_SWITCH_TRAVEL_TICKS / 2);
        expect(chooseContestAwareSite({ ...trip, herbsLeft: 2 })).toBe('taverley');
        expect(chooseContestAwareSite({ ...trip, herbsLeft: 30 })).toBe('yanille');
        const memory = rememberSiteTrip({}, live('taverley', 130), 1);
        expect(chooseContestAwareSite({ ...trip, memory, herbsLeft: 2 })).toBe('yanille');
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
        expect(parseDruidSiteList('auto')).toEqual(['yanille', 'edgeville', 'taverley', 'ardougne']);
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

describe('census of other players a druid spawn', () => {
    // Live IronKilt plan-72 restart: DRUID_SITE_CENSUS {"order":["ardougne","edgeville","yanille","taverley"],
    // "others":{"yanille":7,"edgeville":5,"taverley":14,"ardougne":3}}. The 36 trips before it gave Edgeville 85.8
    // ticks a herb, Yanille 143.3, Taverley 131.2 and Ardougne 324.1.
    const others = { yanille: 7, edgeville: 5, taverley: 14, ardougne: 3 };
    const census: SiteCensus = { others, tick: 0 };
    const rawOrder: ContestSite[] = ['ardougne', 'edgeville', 'yanille', 'taverley'];
    const eligible = () => true;
    const trip = (site: ContestSite, tripTicks: number, siteTicks: number, herbs: number, refusals: number): DruidContestSummary => ({
        site, tripTicks, siteTicks, refusals, noFreeTicks: 0, herbs,
        refusalsPer100: (100 * refusals) / siteTicks, noFreeShare: 0, ticksPerHerb: tripTicks / herbs,
    });

    test('the spawn counts are those of the server maps', () => {
        expect(DRUID_SPAWNS).toEqual({ yanille: 7, taverley: 6, ardougne: 4, edgeville: 11 });
    });

    test('Ardougne with 3 players at 4 druids ranks below Edgeville with 5 at 11', () => {
        const t = Object.fromEntries(rawOrder.map(s => [s, censusTicksPerHerb(s, others[s])])) as Record<ContestSite, number>;
        expect([...rawOrder].sort((a, b) => t[a] - t[b])).toEqual(['edgeville', 'yanille', 'ardougne', 'taverley']);
        expect(t.edgeville).toBeLessThan(t.ardougne);
        // No count or an empty site: the empty rate.
        expect(censusTicksPerHerb('yanille', undefined)).toBe(UNCONTESTED_TICKS_PER_HERB.yanille);
        expect(censusTicksPerHerb('yanille', 0)).toBe(UNCONTESTED_TICKS_PER_HERB.yanille);
    });

    test('the first trip of a restart goes to Edgeville, not to the first site of the list', () => {
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory: {}, trip: 0, tick: 0, census })).toBe('edgeville');
        // Without a census the list order decides (the live first trip: Ardougne, 203.5 ticks a herb).
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory: {}, trip: 0, tick: 0 })).toBe('ardougne');
        // A site with no measured rate takes its census rate.
        expect(expectedTicksPerHerb('yanille', {}, 1, { sites: rawOrder, tick: 0, census })).toBe(censusTicksPerHerb('yanille', 7));
    });

    test('after the live Ardougne trip the run goes to Edgeville, not to Yanille at its empty rate', () => {
        // DRUID_TRIP {"site":"ardougne","trip":1,"tripTicks":407,"siteTicks":301,"herbs":2,"refusals":41} at tick 688.
        const memory = rememberSiteTrip({}, trip('ardougne', 407, 301, 2, 41), 1, TRIP_END_MIN_SITE_TICKS, 688);
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory, trip: 1, tick: 701, from: 'ardougne', census })).toBe('edgeville');
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory, trip: 1, tick: 701, from: 'ardougne' })).toBe('yanille');
    });

    test('Edgeville at 79 ticks a herb stays: Taverley with 14 players is no better', () => {
        // DRUID_SITE_SWITCH {"reason":"early","from":"edgeville","to":"taverley","expectedTicksPerHerb":58,
        // "tripTicks":474,"siteTicks":300,"herbs":6,"refusals":17} after Ardougne 203.5 and Yanille 421.
        let memory = rememberSiteTrip({}, trip('ardougne', 407, 301, 2, 41), 1, TRIP_END_MIN_SITE_TICKS, 688);
        memory = rememberSiteTrip(memory, trip('yanille', 421, 308, 1, 89), 2, TRIP_END_MIN_SITE_TICKS, 1122);
        const sum = trip('edgeville', 474, 300, 6, 17);
        expect(shouldLeaveContestedSite({ sum, order: rawOrder, eligible, memory, trip: 3, tick: 1596, census })).toEqual({ leave: false });
        // Without the census the empty Taverley rate of 58 draws the run away: the live fault.
        expect(shouldLeaveContestedSite({ sum, order: rawOrder, eligible, memory, trip: 3, tick: 1596 })).toMatchObject({ leave: true, to: 'taverley' });
    });

    test('after the Edgeville trip at 90.8 the next trip stays: unmeasured Taverley takes its census rate', () => {
        // DRUID_TRIP {"site":"edgeville","trip":3,"tripTicks":545,"siteTicks":300,"herbs":6,"refusals":17}, then live
        // DRUID_SITE_SWITCH {"reason":"choose","from":"edgeville","to":"taverley","tick":1681,"expectedTicksPerHerb":58}
        // and DRUID_TRIP {"site":"taverley","trip":4,"tripTicks":617,"siteTicks":305,"herbs":2,"refusals":41}.
        let memory = rememberSiteTrip({}, trip('ardougne', 407, 301, 2, 41), 1, TRIP_END_MIN_SITE_TICKS, 688);
        memory = rememberSiteTrip(memory, trip('yanille', 421, 308, 1, 89), 2, TRIP_END_MIN_SITE_TICKS, 1122);
        memory = rememberSiteTrip(memory, trip('edgeville', 545, 300, 6, 17), 3, TRIP_END_MIN_SITE_TICKS, 1667);
        expect(memory.edgeville?.ticksPerHerb).toBeCloseTo(90.8, 1);
        expect(memory.taverley).toBeUndefined();
        const scope = { sites: rawOrder, tick: 1681, census };
        expect(expectedTicksPerHerb('taverley', memory, 3, scope)).toBeGreaterThan(200);
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory, trip: 3, tick: 1681, from: 'edgeville', census })).toBe('edgeville');
        // Without the census the empty Taverley rate of 58 beats the measured 90.8: the live fault.
        expect(chooseContestAwareSite({ order: rawOrder, eligible, memory, trip: 3, tick: 1681, from: 'edgeville' })).toBe('taverley');
    });

    test('a census older than CONTESTED_MEMORY_ALL_TICKS gives the empty rate again', () => {
        const scope = (tick: number) => ({ sites: rawOrder, tick, census });
        expect(expectedTicksPerHerb('taverley', {}, 1, scope(CONTESTED_MEMORY_ALL_TICKS - 1))).toBe(censusTicksPerHerb('taverley', 14));
        expect(expectedTicksPerHerb('taverley', {}, 1, scope(CONTESTED_MEMORY_ALL_TICKS))).toBe(UNCONTESTED_TICKS_PER_HERB.taverley);
    });

    test('a whole trip that measures its site free clears the census count; a contested or short trip keeps it', () => {
        const free = trip('yanille', 2000, 1800, 40, 20);
        expect(isSiteContested(free, TRIP_END_MIN_SITE_TICKS)).toBe(false);
        expect(censusAfterTrip(census, free)?.others).toEqual({ ...others, yanille: 0 });
        expect(censusAfterTrip(census, trip('yanille', 421, 308, 1, 89))).toBe(census);
        expect(censusAfterTrip(census, trip('yanille', 120, TRIP_END_MIN_SITE_TICKS - 1, 1, 0))).toBe(census);
        expect(censusAfterTrip(undefined, free)).toBeUndefined();
    });
});

describe('contention limit', () => {
    const sample = (refusals: number, siteTicks: number) => ({ siteTicks, refusalsPer100: (100 * refusals) / siteTicks });

    test('an empty site never counts as contested', () => {
        // Bench with no other players: 0 "Someone else" refusals in each trip (run 49089913650).
        expect(isSiteContested(sample(0, 1157))).toBe(false);
        // A stray refusal or two in the 300-tick sample does not move the run.
        expect(isSiteContested(sample(2, CONTEST_SAMPLE_SITE_TICKS))).toBe(false);
        expect(isSiteContested(sample(11, CONTEST_SAMPLE_SITE_TICKS))).toBe(false);
    });

    test('the crowded live sites stay contested after the own-window refusals come off', () => {
        // Live combined rates less the largest bench own-window rate (6.4 a 100 site ticks).
        for (const combined of [18.7, 31, 34.3, 29, 30.7, 14.8, 19.5]) {
            const other = combined - 6.4;
            expect(isSiteContested({ siteTicks: CONTEST_SAMPLE_SITE_TICKS, refusalsPer100: other })).toBe(true);
            expect(other).toBeGreaterThanOrEqual(2 * CONTESTED_REFUSALS_PER_100);
        }
    });
});
