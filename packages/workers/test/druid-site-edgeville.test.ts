import { describe, expect, test } from 'bun:test';
import {
    CONTESTED_MEMORY_TRIPS,
    DRUID_SITE_BOUNDS,
    UNCONTESTED_TICKS_PER_HERB,
    chooseContestAwareSite,
    createDruidContestCounter,
    formatDruidTrip,
    parseDruidSiteList,
    rememberSiteDanger,
    shouldLeaveContestedSite,
    forceContested,
    type DruidContestTick,
} from '../src/bank-artisan/druid-site-contest';
import {
    EDGEVILLE_DRUID_SPOT,
    chooseDruidSite,
    druidWildLevel,
    edgevilleDruidThreat,
    parseHerbloreDruidsOptions,
} from '../src/bank-artisan/herblore-druids';

const ME = { worldX: 3110, worldZ: 9936, combatLevel: 126 };
const player = (name: string, combatLevel: number, x = 3112, z = 9937) => ({ name, combatLevel, x, z });

describe('Edgeville chaos druid site', () => {
    test('DRUID_SITE takes edgeville alone or in a list', () => {
        expect(parseDruidSiteList('edgeville')).toEqual(['edgeville']);
        expect(parseDruidSiteList('edgeville,taverley')).toEqual(['edgeville', 'taverley']);
        expect(parseHerbloreDruidsOptions(['99', 'DRUID_SITE=edgeville'], {})).toMatchObject({ site: 'edgeville' });
        expect(parseHerbloreDruidsOptions(['99', 'DRUID_SITE=edgeville'], {})).not.toHaveProperty('sites');
        expect(parseHerbloreDruidsOptions(['99', 'DRUID_SITE=yanille,taverley,ardougne,edgeville', 'DRUID_CONTEST_FORCE=edgeville'], {})).toMatchObject({
            site: 'yanille',
            sites: ['yanille', 'taverley', 'ardougne', 'edgeville'],
            forceContestSite: 'edgeville',
        });
        expect(chooseDruidSite({ agility: 99, thieving: 99, hasLockpick: true, preferred: 'edgeville' })).toBe('edgeville');
    });

    test('the site bounds hold the 11 druid spawns and the trip spot', () => {
        const b = DRUID_SITE_BOUNDS.edgeville;
        // The druid spawns stand at 3104-3115,9925-9943 (maps/m48_155.jm2).
        for (const [x, z] of [[3104, 9925], [3115, 9943]] as const) {
            expect(x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ).toBe(true);
        }
        expect(EDGEVILLE_DRUID_SPOT.x >= b.minX && EDGEVILLE_DRUID_SPOT.x <= b.maxX).toBe(true);
        expect(EDGEVILLE_DRUID_SPOT.z >= b.minZ && EDGEVILLE_DRUID_SPOT.z <= b.maxZ).toBe(true);
        // South of the Wilderness gate (z 9917) is not the site.
        expect(b.minZ).toBeGreaterThan(9917);
    });

    test('the contest meter counts herbs at the Edgeville site only', () => {
        const ticks: DruidContestTick[] = [0, 1, 2, 3].map(i => ({
            tick: i + 1,
            player: i < 3 ? { worldX: 3110, worldZ: 9936 } : { worldX: 3131, worldZ: 9915 },
            selfRef: 33000,
            npcs: [{ name: 'Chaos druid', index: 5, x: 3108, z: 9934, inCombat: false, hp: 20 }],
            messages: [],
            inventory: [{ id: 207, count: i < 3 ? i : 5 }],
        }));
        const c = createDruidContestCounter('edgeville', 0);
        for (const t of ticks) c.observe(t);
        const sum = c.summary();
        expect(sum.siteTicks).toBe(3);
        expect(sum.herbs).toBe(2);
        expect(sum.noFreeTicks).toBe(0);
    });

    test('Wilderness level reads the dungeon under the Wilderness', () => {
        expect(druidWildLevel(3110, 9925)).toBe(1);
        expect(druidWildLevel(3110, 9936)).toBe(3);
        expect(druidWildLevel(3110, 9943)).toBe(3);
        // South of the gate, the Edgeville bank and outside the Wilderness x range.
        expect(druidWildLevel(3131, 9915)).toBe(0);
        expect(druidWildLevel(3094, 3491)).toBe(0);
        expect(druidWildLevel(2933, 9849)).toBe(0);
    });

    test('a player who can attack the account is a threat; others are not', () => {
        const ours = new Set(['ironhaggis', 'balls']);
        // Wilderness level 3 at 9936: combat 123 to 129 can attack combat 126.
        expect(edgevilleDruidThreat(ME, [player('Pker', 124)], ours)).toMatchObject({ name: 'Pker', combatLevel: 124 });
        expect(edgevilleDruidThreat(ME, [player('Pker', 129)], ours)).not.toBeNull();
        expect(edgevilleDruidThreat(ME, [player('Low', 100), player('Mid', 122)], ours)).toBeNull();
        // The lower of the two levels counts: a combat 124 player at level 1 (z 9925) cannot attack a gap of 2.
        expect(edgevilleDruidThreat(ME, [player('Edge', 124, 3110, 9925)], ours)).toBeNull();
        expect(edgevilleDruidThreat(ME, [player('Edge', 125, 3110, 9925)], ours)).not.toBeNull();
        // South of the gate a player is out of the Wilderness.
        expect(edgevilleDruidThreat(ME, [player('Gate', 126, 3131, 9915)], ours)).toBeNull();
        // Fleet accounts do not count, any case of the name.
        expect(edgevilleDruidThreat(ME, [player('Balls', 126)], ours)).toBeNull();
        // The account itself out of the Wilderness: no threat.
        expect(edgevilleDruidThreat({ worldX: 3094, worldZ: 3491, combatLevel: 126 }, [player('Pker', 126, 3095, 3491)], ours)).toBeNull();
        expect(edgevilleDruidThreat(null, [player('Pker', 126)], ours)).toBeNull();
    });

    test('a danger trip makes the next trip go to another site', () => {
        const order = ['edgeville', 'taverley'] as const;
        const eligible = () => true;
        const memory = rememberSiteDanger({}, 'edgeville', 1, 900);
        expect(memory.edgeville).toEqual({ ticksPerHerb: 4 * UNCONTESTED_TICKS_PER_HERB.edgeville, untilTrip: 1 + CONTESTED_MEMORY_TRIPS, tick: 900 });
        expect(chooseContestAwareSite({ order: [...order], eligible, memory, trip: 1, tick: 900, from: 'edgeville' })).toBe('taverley');
        // A slower measured rate stays.
        expect(rememberSiteDanger({ edgeville: { ticksPerHerb: 500, untilTrip: 2 } }, 'edgeville', 1).edgeville?.ticksPerHerb).toBe(500);
        // With Edgeville the only site, the run stays there.
        expect(chooseContestAwareSite({ order: ['edgeville'], eligible, memory, trip: 1, tick: 900, from: 'edgeville' })).toBe('edgeville');
    });

    test('a forced Edgeville contest leaves for Taverley after the sample', () => {
        const c = createDruidContestCounter('edgeville', 0);
        for (let i = 1; i <= 320; i++) {
            c.observe({ tick: i, player: { worldX: 3110, worldZ: 9936 }, selfRef: 1, npcs: [], messages: [], inventory: [] });
        }
        const sum = forceContested(c.summary());
        const d = shouldLeaveContestedSite({ sum, order: ['edgeville', 'taverley'], eligible: () => true, memory: {}, trip: 1, tick: 320 });
        expect(d).toMatchObject({ leave: true, to: 'taverley' });
    });

    test('the trip line carries site, ticks, herbs and danger', () => {
        const c = createDruidContestCounter('edgeville', 100);
        c.observe({ tick: 101, player: { worldX: 3110, worldZ: 9936 }, selfRef: 1, npcs: [], messages: [], inventory: [] });
        c.observe({ tick: 240, player: { worldX: 3110, worldZ: 9936 }, selfRef: 1, npcs: [], messages: [], inventory: [{ id: 207, count: 2 }] });
        const line = formatDruidTrip(c.summary(), 4, 'attackable player Pker (combat 126) at 3112,9934');
        expect(line.startsWith('DRUID_TRIP ')).toBe(true);
        expect(JSON.parse(line.slice('DRUID_TRIP '.length))).toEqual({
            site: 'edgeville', trip: 4, tripTicks: 140, siteTicks: 2, herbs: 2, ticksPerHerb: 70, refusals: 0,
            danger: 'attackable player Pker (combat 126) at 3112,9934',
        });
    });
});
