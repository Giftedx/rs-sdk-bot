import { test, expect } from 'bun:test';
import { applyLevers, bestSet, haggisActivities, haggisTravel, haggisUnsourceable, LEVERS, leverTable, loadSnapshot, overallRequirementsFor, RELOG_PENALTY_TICKS, schedule, scheduleOverall, scheduleQpSpecialist, SCENARIOS, suppliesFor, TRICKS, XP99, type Activity, type Board, type BoardId } from '../src/haggis';
import { scheduleSpecialist } from '../src/haggis/schedule';
import { overallInputs, stagedOverallOptions } from '../src/haggis/supplies';
import { boardsFromSnapshot } from '../src/haggis/boards';
import { REHEARSAL_ROUTE, SKILLS } from '../src/haggis/model';
import { leg, place, resolve, RUN_TICKS_PER_TILE, START_TICKS, TRAVEL_FILE, type TravelModel } from '../src/travel';
import { bestHaggisLeg } from '../src/haggis/travel';
import { join } from 'node:path';
import { xpForLevel } from '../src/curve';
import { loadItems } from '../../knowledge/src/runtime-catalog';
import { supplyBill } from '../src/supply-bill';
import practice from '../src/haggis-practice.json';

test('all three fresh practice samples have one finish per board and close Overall at the last skill', () => {
    expect(new Set(practice.runs).size).toBe(3);
    expect(practice.source).toMatch(/^[a-f0-9]{40}$/);
    const { overall, questpoints, ...skills } = practice.clocks;
    expect(Object.keys(skills).sort()).toEqual([...SKILLS, 'slayer'].sort());
    for (const row of Object.values(practice.clocks)) {
        expect(row.length).toBe(practice.runs.length);
        expect(row.every(n => Number.isSafeInteger(n) && n > 0)).toBe(true);
    }
    for (const i of practice.runs.keys()) {
        expect(overall[i]).toBe(Math.max(...Object.values(skills).map(row => row[i]!)));
        expect(questpoints[i]!).toBeGreaterThan(overall[i]!);
    }
});

test('the public fleet stages the same measured jobs as the Overall launch check', () => {
    const boards = boardsFromSnapshot({ takenAt: '', boards: [
        { board: 'Overall', rows: [{ name: 'leader', level: 1980, ticks: 99854 }] },
        { board: 'Quest Points', rows: [{ name: 'leader', level: 147, ticks: 147676 }] },
    ] });
    const options = stagedOverallOptions(boards, haggisTravel());
    const activities = haggisActivities();
    const plan = scheduleOverall(boards, activities, options);
    expect(plan.route).toMatchObject(REHEARSAL_ROUTE);
    const inputs = overallInputs(activities, options, plan);
    expect(inputs.unmeasured.map(a => a.id)).toEqual([]);
    expect(inputs.selected.some(a => a.id === 'slayer-early')).toBe(true);
    expect(stagedOverallOptions([], undefined).force).toBeUndefined();
    expect(stagedOverallOptions(boards, undefined, 'floor').mode).toBe('floor');
});

// Scheduler assertions run against a frozen hiscore snapshot so refreshing research/hiscores-live.json to the live
// records never changes what these tests prove.
const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

test.each([
    ['magic', 'sapphire ring', 1637, 1649],
    ['magic', 'emerald ring', 1639, 1650],
    ['magic', 'ruby ring', 1641, 1651],
    ['magic', 'diamond ring', 1643, 1652],
    ['magic', 'dragonstone amulet', 1702, 1683],
    ['ranged', 'magic shortbow', 861, 72],
    ['ranged', 'yew shortbow', 857, 68],
    ['trade-start', 'pot of flour', 1933, 2516],
    ['trade-start', 'raw shrimps', 317, 2514],
    ['trade-start', 'coins', 995, 617],
    ['woodcut', 'logs', 1511, 2511],
    ['fish', 'logs', 1511, 2511],
    ['fm-burn', 'logs', 1511, 2511],
] as const)('route supply identity: %s stages %s as native item %i', (activityId, item, itemId, otherId) => {
    const catalog = loadItems();
    const activity = haggisActivities().find(a => a.id === activityId)!;
    const disable = activityId === 'magic' ? new Set(['pvp-relog-combat', 'charge-spam']) : undefined;
    const demand = suppliesFor([activity], { mode: 'realistic', tricks: new Set(), ...(disable ? { disable } : {}) }).find(s => s.item === item)!;
    expect(demand).toMatchObject({ item, itemId });
    expect(demand.count).toBeGreaterThan(0);
    const otherStock = supplyBill([demand], catalog, [{ name: 'Other', bank: [{ id: otherId, count: demand.count }] }]);
    expect(otherStock).toMatchObject([{ itemId, ids: [itemId], owned: 0, short: demand.count }]);
    const usableStock = supplyBill([demand], catalog, [{ name: 'Usable', bank: [{ id: itemId, count: demand.count }] }]);
    expect(usableStock).toMatchObject([{ itemId, ids: [itemId], owned: demand.count, short: 0 }]);
});

test('selected runecraft route supplies enough full essence packs for 99', () => {
    const activeSupplies = suppliesFor(haggisActivities(), { mode: 'realistic', tricks: new Set() });
    const legacySupplies = suppliesFor(haggisActivities(), { mode: 'realistic', tricks: new Set(), disable: new Set(['spiders-combat', 'rival-altar-room-rc']) });
    let lawXp = 0, lawUsed = 0;
    while (lawXp < xpForLevel(99)) {
        lawXp += 27 * (lawXp < xpForLevel(20) ? 125 : lawXp < xpForLevel(54) ? 187.5 : 237.5);
        lawUsed += 27;
    }
    expect(activeSupplies.find(s => s.item === 'rune essence')!.count).toBeGreaterThanOrEqual(lawUsed);
    expect(activeSupplies).toContainEqual({ item: 'air talisman', count: 1 });
    expect(activeSupplies).toContainEqual({ item: 'body talisman', count: 1 });
    expect(activeSupplies).toContainEqual({ item: 'law talisman', count: 1 });
    expect(legacySupplies.find(s => s.item === 'rune essence')!.count).toBeGreaterThan(0);
});

const clock = (id: Board['id'], deadline: number): Board => ({ id, label: id, rule: { kind: 'clock', deadline } });
const job = (id: string, skill: Activity['serves'][number], ticks: number, extra: Partial<Activity> = {}): Activity => ({
    id, label: id, serves: [skill], ticks: { floor: ticks, realistic: ticks }, xp: { [skill]: 'to99' }, evidence: 'ESTIMATE', source: 'test', ...extra,
});
const opts = { mode: 'floor' as const, tricks: new Set<never>() };
const finish = (r: ReturnType<typeof schedule>, id: string) => r.boards.find(b => b.id === id)!;

test('the historical 19 skills and 145 QP cannot win public Overall or Quest Points', () => {
    const row = (board: string, level: number) => ({ board, rows: [{ name: 'leader', level, ticks: 500 }] });
    const acts = SKILLS.map(s => job(s, s, 1, s === 'attack' ? { qp: 145 } : {}));
    const run = (...boards: ReturnType<typeof row>[]) =>
        schedule(boardsFromSnapshot({ takenAt: '', boards }), acts, opts);
    const historical = run(row('Overall', 1881), row('Quest Points', 145));
    expect(finish(historical, 'overall').status).toBe('WIN');
    expect(finish(historical, 'questpoints').status).toBe('WIN');
    const current = run(row('Overall', 1980), row('Quest Points', 147), row('Slayer', 99));
    expect(current.overallFinish).toBeNull();
    expect(current.lastSkill).toBeNull();
    expect(current.partialSkillFinish).toBe(historical.overallFinish!);
    expect(overallRequirementsFor(acts, opts, current)).toEqual(overallRequirementsFor(acts, opts, historical));
    for (const id of ['overall', 'questpoints', 'slayer'])
        expect(finish(current, id)).toMatchObject({ finish: null, slack: null, status: 'NEVER' });
    expect(run(row('Overall', 1980)).overallFinish).toBeNull();
    expect(run(row('Overall', 1881), row('Slayer', 1)).overallFinish).toBeNull();
    expect(run(row('Overall', 1881), row('Quest Points', 147)).overallFinish).toBeNull();
    expect(finish(schedule([{ id: 'questpoints', label: 'QP', rule: { kind: 'qp', leaderPoints: 147, leaderTicks: 500, maxPoints: 145 } }], acts, opts), 'questpoints').status).toBe('NEVER');
});

test('Waterfall can stage Prayer without borrowing later Thieving stuns', () => {
    const boards = boardsFromSnapshot({ takenAt: '', boards: [{ board: 'Overall', rows: [{ name: 'leader', level: 1980, ticks: 99854 }] }] });
    const acts = haggisActivities();
    for (const mode of ['floor', 'realistic'] as const) {
        const r = scheduleOverall(boards, acts, { mode, tricks: new Set(), travel: haggisTravel(),
            disable: new Set(['rival-bury-in-knife-wc']), force: { 'slayer-start': 'waterfall' } });
        expect(r.blocked).toEqual([]);
        expect(r.overallFinish).toBeGreaterThan(0);
        const prayer = r.order.find(p => p.id === 'prayer')!;
        expect(prayer.ticks).toBe(1260);
        expect(prayer.landsAt).toBeLessThanOrEqual(r.order.find(p => p.id === 'slayer-stage')!.start);
    }
});

test('public Overall can finish melee on Slayer and keep all 147 points on their own clock', () => {
    const row = (board: string, level: number) => ({ board, rows: [{ name: 'leader', level, ticks: 99_854 }] });
    const boards = boardsFromSnapshot({ takenAt: '', boards: [row('Overall', 1980), row('Quest Points', 147)] });
    const acts = haggisActivities();
    for (const mode of ['floor', 'realistic'] as const) {
        const options = { mode, tricks: new Set(TRICKS), travel: haggisTravel(), force: REHEARSAL_ROUTE };
        const r = scheduleOverall(boards, acts, options);
        expect(r.route['slayer-start']).toBe('waterfall');
        expect(r.blocked).toEqual([]);
        expect(r.qp).toBe(147);
        const byId = (id: string) => r.order.find(p => p.id === id)!;
        const grind = byId('slayer-early');
        expect(byId('slayer-stage').end).toBeLessThanOrEqual(byId('quest-zanaris').start);
        expect(byId('quests-medium').start).toBeGreaterThanOrEqual(grind.end);
        // The courier's clock belongs to the courier. Relogs are between the five player sessions.
        const joined = [40 + 403 + 51969, 40 + 410 + 58175, 40 + 398 + 49778,
            40 + 404 + 49726, 40 + 389 + 49787, 40 + 417 + 52041];
        expect(grind.ticks).toBe((mode === 'floor' ? Math.min(...joined) : Math.max(...joined)) + 12);
        expect(grind.relogs).toBe(2);
        expect(byId('slayer-stage').relogs).toBe(1);
        expect(byId('quest-zanaris').relogs).toBe(1);
        expect(grind.start).toBe(byId('quest-zanaris').end);
        expect(byId('rival-fight-arena').end).toBe(byId('thieve').start);
        expect(byId('thieve').relogs).toBe(mode === 'floor' ? 73 : 99);
        expect(byId('superheat-stun').ticks).toBe(0);
        expect(byId('cook-35').ticks + byId('magic-anvil').ticks).toBe(301);
        expect(overallInputs(acts, options, r).unmeasured.map(a => a.id)).toEqual([]);
        for (const id of ['witch', 'waterfall', 'quest-zanaris', 'slayer-stage']) expect(byId(id).end).toBeLessThanOrEqual(grind.start);
        for (const id of ['att-top', 'str-top', 'hp-top', 'def-top']) expect(byId(id).ticks).toBe(0);
        expect(byId('rival-mm').start).toBeGreaterThanOrEqual(r.overallFinish!);
        expect(byId('thieve').start).toBeGreaterThanOrEqual(grind.end);
        expect(r.overallFinish!).toBeGreaterThanOrEqual(grind.end);
        expect(r.overallFinish!).toBeLessThan(97_856);
        expect(finish(r, 'questpoints').finish!).toBeGreaterThan(r.overallFinish!);
        const demand = overallRequirementsFor(acts, options, r);
        expect(demand.supplies.some(s => s.item === 'law talisman')).toBe(false);
        const rc = byId('runecraft');
        expect(rc.inner).toBeGreaterThan(0);
        expect(rc.ticks - rc.inner!).toBe((mode === 'floor' ? 1751 : 1754) + 6);
        expect(demand.supplies.find(s => s.item === 'rune essence')?.count).toBe(201 * 27);
        expect(demand.supplies.find(s => s.item === 'body talisman')?.count).toBe(17);
        expect(demand.supplies.find(s => s.item === 'beer')?.itemId).toBe(1917);
        expect(demand.supplies.find(s => s.itemId === 561)?.count).toBeGreaterThanOrEqual(16 + 49);
        expect(demand.supplies.find(s => s.itemId === 4151)?.consumers).toContain('slayer-early');
        expect(demand.supplies.find(s => s.itemId === 1540)?.consumers).toContain('slayer-early');
        expect(demand.supplies.some(s => s.itemId === 1590)).toBe(false);
        expect(demand.supplies.find(s => s.itemId === 385)!.count).toBeGreaterThanOrEqual(68);
        expect(demand.supplies.some(s => s.itemId === 1231)).toBe(false);
        for (const [id, count] of [[1725, 1], [145, 24], [157, 24], [3853, 8], [385, 60], [563, 121]] as const) {
            const stock = demand.supplies.find(s => s.itemId === id)!;
            expect(stock.consumers).toContain(id === 157 || id === 3853 ? 'slayer-early' : 'slayer-stage');
            expect(stock.count).toBeGreaterThanOrEqual(count);
        }
        expect(demand.supplies.some(s => s.consumers.includes('qp-fenkenstrain'))).toBe(false);
        expect(suppliesFor(acts, options, boards).some(s => s.itemId === 1794)).toBe(true);
    }
    const qp = scheduleQpSpecialist(boards, acts, opts);
    expect(qp.qp).toBe(147);
    expect(qp.order.some(p => p.id.startsWith('slayer-'))).toBe(false);
    const dagger = { mode: 'realistic' as const, tricks: new Set(TRICKS), travel: haggisTravel(), force: REHEARSAL_ROUTE, disable: new Set(['slayer-whip']) };
    const fallback = scheduleOverall(boards, acts, dagger);
    expect(fallback.blocked).toEqual([]);
    expect(fallback.order.find(p => p.id === 'slayer-early')!.ticks).toBe(70_861);
    const stock = overallRequirementsFor(acts, dagger, fallback).supplies;
    expect(stock.find(s => s.itemId === 1231)?.consumers).toContain('slayer-early');
    expect(stock.some(s => s.itemId === 4151)).toBe(false);
    expect(stock.find(s => s.itemId === 157)?.count).toBeGreaterThanOrEqual(6);
    expect(stock.find(s => s.itemId === 2440)?.count).toBeGreaterThanOrEqual(5);
    expect(stock.some(s => s.itemId === 3853 && s.consumers.includes('slayer-early'))).toBe(false);
});

test('public Overall pays for Slayer, its unlocks and the whole kit even with no Slayer leader', () => {
    const row = (board: string, level: number) => ({ board, rows: [{ name: 'leader', level, ticks: 300_000 }] });
    const boards = boardsFromSnapshot({ takenAt: '', boards: [row('Overall', 1980), row('Quest Points', 147)] });
    const acts = haggisActivities();
    for (const mode of ['floor', 'realistic'] as const) {
        const options = { mode, tricks: new Set(TRICKS), travel: haggisTravel(), route: 'ticks' as const, force: { 'slayer-start': 'journal' } };
        const r = scheduleOverall(boards, acts, options);
        expect(r.blocked).toEqual([]);
        expect(r.qp).toBe(147);
        expect(r.lastSkill).toBe('slayer');
        const slayer = r.order.find(p => p.id === 'slayer-99')!;
        expect(slayer.ticks).toBe(mode === 'floor' ? 56638 : 62881);
        expect(slayer.relogs ?? 0).toBe(0);
        expect(slayer.end).toBe(r.overallFinish!);
        expect(finish(r, 'questpoints').finish!).toBeLessThanOrEqual(slayer.start);
        const fenk = r.order.find(p => p.id === 'qp-fenkenstrain')!;
        expect(fenk.ticks).toBe(mode === 'floor' ? 1713 : 1720);
        expect(fenk.start).toBeGreaterThanOrEqual(r.order.find(p => p.id === 'quests-medium')!.end);
        const demand = overallRequirementsFor(acts, options, r);
        expect(demand.supplies.find(s => s.itemId === 563)?.consumers).toContain('slayer-99');
        expect(demand.supplies.find(s => s.itemId === 1794)?.consumers).toContain('qp-fenkenstrain');
    }
    const qp = scheduleQpSpecialist(boards, acts, opts);
    expect(qp.qp).toBe(147);
    expect(qp.order.some(p => p.id === 'slayer-99')).toBe(false);
});

test('schedules by earliest deadline, not by input order', () => {
    const boards = [clock('mining', 100), clock('cooking', 20)];
    const r = schedule(boards, [job('mine', 'mining', 50), job('cook', 'cooking', 10)], opts);
    expect(r.order.map(p => p.id)).toEqual(['cook', 'mine']);
    expect(finish(r, 'cooking')).toMatchObject({ finish: 10, slack: 10, status: 'WIN' });
    expect(finish(r, 'mining')).toMatchObject({ finish: 60, slack: 40, status: 'WIN' });
});

test('a prerequisite inherits the earlier deadline of the activity that needs it', () => {
    const boards = [clock('agility', 1000), clock('attack', 100), clock('fishing', 500)];
    const acts = [
        job('fish', 'fishing', 30),
        job('agil', 'agility', 20),
        job('quest', 'attack', 10, { requires: ['agil'] }),
    ];
    const r = schedule(boards, acts, opts);
    expect(r.order.map(p => p.id)).toEqual(['agil', 'quest', 'fish']);
});

test('a background timer overlaps the next foreground activity', () => {
    const boards = [clock('cooking', 40), clock('fletching', 60)];
    const acts: Activity[] = [
        job('wine', 'cooking', 2, { background: { floor: 20, realistic: 20 } }),
        job('fletch', 'fletching', 49),
    ];
    const r = schedule(boards, acts, opts);
    expect(finish(r, 'cooking').finish).toBe(22); // 2 foreground + 20 timer
    expect(finish(r, 'fletching').finish).toBe(51); // starts at 2, not at 22
    expect(r.idle).toBe(0);
});

test('one activity feeding two skills finishes both (superheat, combat Hitpoints)', () => {
    const boards = [clock('smithing', 5000), clock('magic', 5000)];
    const superheat: Activity = { id: 'sh', label: 'sh', serves: ['smithing', 'magic'], train: { skill: 'smithing', toLevel: 99, xpPerTick: { floor: 500, realistic: 500 }, side: { magic: 1 } }, evidence: 'ESTIMATE', source: 'test' };
    const r = schedule(boards, [superheat], opts);
    const ticks = Math.ceil(XP99 / 500);
    expect(r.order[0]!.ticks).toBe(ticks);
    expect(finish(r, 'smithing').finish).toBe(ticks);
    expect(finish(r, 'magic').finish).toBe(ticks);
});

test('lump quest XP counts toward a later training activity', () => {
    const boards = [clock('attack', 10_000)];
    const quest: Activity = { id: 'q', label: 'q', serves: ['attack'], ticks: { floor: 100, realistic: 100 }, lump: true, xp: { attack: XP99 / 2 }, evidence: 'ESTIMATE', source: 'test' };
    const train: Activity = { id: 't', label: 't', serves: ['attack'], train: { skill: 'attack', toLevel: 99, xpPerTick: { floor: 1000, realistic: 1000 } }, requires: ['q'], evidence: 'ESTIMATE', source: 'test' };
    const r = schedule(boards, [quest, train], opts);
    expect(r.order[1]!.ticks).toBe(Math.ceil(XP99 / 2 / 1000));
    expect(finish(r, 'attack').finish).toBe(100 + Math.ceil(XP99 / 2 / 1000));
});

test('detects infeasible boards and reports by how much', () => {
    const boards = [clock('cooking', 38), clock('fletching', 58)];
    const r = schedule(boards, [job('cook', 'cooking', 40), job('fletch', 'fletching', 49)], opts);
    expect(finish(r, 'cooking')).toMatchObject({ status: 'LATE', slack: -2 });
    expect(finish(r, 'fletching')).toMatchObject({ status: 'LATE', slack: -31 });
});

test('a tie with #1 is not a win', () => {
    const r = schedule([clock('cooking', 10)], [job('cook', 'cooking', 10)], opts);
    expect(finish(r, 'cooking').status).toBe('TIE');
});

test('an unmet level requirement with no way to meet it is reported as blocked', () => {
    const r = schedule([clock('attack', 100)], [job('q', 'attack', 5, { minLevel: { agility: 25 } })], opts);
    expect(r.blocked).toEqual(['q']);
    expect(finish(r, 'attack').status).toBe('NEVER');
});

test('best set keeps achievable wins when a public skill has no model', () => {
    const boards = [clock('mining', 60), clock('cooking', 120), clock('slayer', 1000), clock('overall', 2000)];
    const acts = [job('cook', 'cooking', 50), job('mine', 'mining', 50)];
    const { result, sacrificed } = bestSet(boards, acts, opts);
    expect(sacrificed).toEqual(['slayer']);
    expect(finish(result, 'slayer').status).toBe('NEVER');
    expect(finish(result, 'mining')).toMatchObject({ finish: 50, status: 'WIN' });
    expect(finish(result, 'cooking')).toMatchObject({ finish: 100, status: 'WIN' });
});

test('best set moves the longest early job to the end (Moore-Hodgson)', () => {
    // EDF: a(10) ok, b(+50 = 60 > 40) late. Dropping b (longest) lets c win too.
    const boards = [clock('cooking', 20), clock('fletching', 40), clock('crafting', 45)];
    const acts = [job('a', 'cooking', 10), job('b', 'fletching', 50), job('c', 'crafting', 30)];
    const { result, sacrificed } = bestSet(boards, acts, opts);
    expect(sacrificed).toEqual(['fletching']);
    expect(result.boards.filter(b => b.status === 'WIN').map(b => b.id).sort()).toEqual(['cooking', 'crafting']);
});

test('variants: a trick option is used only when its flag is on, and only if it is faster', () => {
    const boards = [clock('cooking', 100)];
    const acts: Activity[] = [
        job('legal', 'cooking', 30, { variant: { group: 'c', option: 'legal' } }),
        job('trick', 'cooking', 10, { variant: { group: 'c', option: 'trick', trick: 'loginWine' } }),
    ];
    expect(schedule(boards, acts, opts).chosen).toEqual(['legal']);
    expect(schedule(boards, acts, { mode: 'floor', tricks: new Set(['loginWine'] as const) }).chosen).toEqual(['trick']);
});

test('variants: the route with the earlier Overall finish wins over the raw-tick-best one, per mode', () => {
    // 'split' trains Magic alone (100 ticks) and leaves Smithing to a 200-tick train row; 'combo' (150 floor, 400
    // realistic) gives both 99s. Raw ticks pick 'split' (100 < 150); Overall: floor split 300 vs combo 150.
    const boards = [clock('magic', 1000), clock('smithing', 2000), clock('overall', 5000)];
    const startXp = Object.fromEntries(['attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'cooking', 'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting', 'mining', 'herblore', 'agility', 'thieving', 'runecraft'].map(s => [s, XP99]));
    const acts: Activity[] = [
        job('split', 'magic', 100, { variant: { group: 'g', option: 'split' } }),
        { ...job('combo', 'magic', 150, { variant: { group: 'g', option: 'combo' } }), serves: ['magic', 'smithing'], ticks: { floor: 150, realistic: 400 }, xp: { magic: 'to99', smithing: 'to99' } },
        { id: 'smith', label: 'smith', serves: ['smithing'], train: { skill: 'smithing', toLevel: 99, xpPerTick: { floor: XP99 / 200, realistic: XP99 / 200 } }, evidence: 'ESTIMATE', source: 'test' },
    ];
    const run = (mode: 'floor' | 'realistic', route?: 'ticks') => schedule(boards, acts, { mode, tricks: new Set(), startXp, route });
    expect(run('floor', 'ticks').route).toEqual({ g: 'split' });
    expect(run('floor', 'ticks').overallFinish).toBe(300);
    expect(run('floor')).toMatchObject({ route: { g: 'combo' }, overallFinish: 150 });
    // Realistic: combo 400 > split 300, so the modes choose different routes.
    expect(run('realistic')).toMatchObject({ route: { g: 'split' }, overallFinish: 300, lastSkill: 'smithing' });
    // A forced option is kept; bestSet reports the same route as schedule.
    expect(schedule(boards, acts, { mode: 'floor', tricks: new Set(), startXp, force: { g: 'split' } }).route).toEqual({ g: 'split' });
    expect(bestSet(boards, acts, { mode: 'floor', tricks: new Set(), startXp }).result.route).toEqual({ g: 'combo' });
});

test('a supply made by a row of the route is not staged by a helper', () => {
    const boards = [clock('fletching', 100), clock('ranged', 1000)];
    const acts: Activity[] = [
        job('fletch', 'fletching', 10, { supplies: [{ item: 'arrowtips', count: 5 }] }),
        job('range', 'ranged', 50, { requires: ['fletch'], supplies: [{ item: 'arrow', count: 5, from: 'fletch' }, { item: 'bow', count: 1 }] }),
    ];
    expect(suppliesFor(acts, opts, boards).map(s => s.item)).toEqual(['arrowtips', 'bow']);
    expect(suppliesFor(acts.slice(1), opts, boards).map(s => s.item)).toEqual(['arrow', 'bow']);
});

test('Overall stages the started route rows and skips later goals and unchosen variants', () => {
    const acts: Activity[] = [
        job('make', 'fletching', 8, { supplies: [{ item: 'arrowtips', count: 5 }] }),
        job('range', 'ranged', 30, { variant:{group:'range',option:'bow'}, supplies: [
            { item: 'arrow', count: 5, from: 'make' },
            { item: 'bow', count: 1 },
            { item: 'food', count: 3, from: 'later' },
        ] }),
        job('alt', 'ranged', 2, { variant:{group:'range',option:'other'}, supplies: [{ item: 'alternate', count: 1 }] }),
        job('later', 'cooking', 5, { supplies: [{ item: 'raw food', count: 3 }] }),
    ];
    const row=(id:string,start:number,end:number)=>({id,label:id,start,end,landsAt:end,ticks:end-start,deadline:100});
    const plan={overallFinish:20,route:{range:'bow'},order:[row('make',0,8),row('range',8,38),row('later',38,43)]};
    expect(overallRequirementsFor(acts, opts, plan).supplies).toEqual([
        {item:'arrowtips',count:5,consumers:['make']},
        {item:'bow',count:1,consumers:['range']},
        {item:'food',count:3,consumers:['range']},
    ]);
    expect(() => overallRequirementsFor(acts, opts, {...plan,overallFinish:null})).toThrow('Overall has no modeled finish');
});

test('the real table loads, schedules without blocks, and covers all 24 boards', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    expect(boards).toHaveLength(24);
    const r = schedule(boards, haggisActivities(), { mode: 'realistic', tricks: new Set() });
    expect(r.blocked).toEqual([]);
    expect(r.boards.every(b => b.finish !== null)).toBe(true);
});

test('content level gates: gold superheat after Smithing 40, herb rows after Druidic Ritual (Herblore 3)', () => {
    // superheat.rs2:37 + smelting.struct:63 (gold 40); identify.param:1-3 and brew_potion.param:1-3 (Herblore 3).
    const acts = haggisActivities();
    const byId = new Map(acts.map(a => [a.id, a]));
    expect(byId.get('superheat')!.minLevel?.smithing).toBe(40);
    for (const id of ['herb-drops', 'herb-unf', 'herblore-10']) {
        expect(byId.get(id)!.minLevel?.herblore).toBe(3);
        expect(byId.get(id)!.requires).toContain('druid');
    }
    const boards = loadSnapshot(FROZEN_HISCORES);
    for (const mode of ['floor', 'realistic'] as const) {
        const r = schedule(boards, acts, { mode, tricks: new Set(), force: { 'magic-smithing': 'superheat', 'herblore-method':'herb-drops' } });
        const at = (id: string) => r.order.find(p => p.id === id)!;
        expect(at('smith-40').end).toBeLessThanOrEqual(at('superheat').start);
        expect(at('druid').landsAt).toBeLessThanOrEqual(at('herb-drops').start);
    }
});

test('a guest fills the dead ticks of its host; the rest runs right after the host', () => {
    const boards = [clock('thieving', 10_000), clock('magic', 10_000)];
    const acts: Activity[] = [
        job('thieve', 'thieving', 100, { deadTicks: { floor: 60, realistic: 60 } }),
        job('enchant', 'magic', 80, { inside: 'thieve' }),
    ];
    const r = schedule(boards, acts, opts);
    expect(finish(r, 'thieving').finish).toBe(100);
    expect(finish(r, 'magic').finish).toBe(120); // 60 of 80 absorbed, 20 after the host
    expect(r.order.find(p => p.id === 'enchant')!.ticks).toBe(20);
    // Without the host the guest runs alone.
    const alone = schedule([clock('magic', 10_000)], [job('enchant', 'magic', 80, { inside: 'thieve' })], opts);
    expect(finish(alone, 'magic').finish).toBe(80);
});

test('a guest that fits completely adds no foreground ticks, and waits for its host even with an earlier deadline', () => {
    const boards = [clock('magic', 50), clock('thieving', 10_000)];
    const acts: Activity[] = [
        job('thieve', 'thieving', 100, { deadTicks: { floor: 60, realistic: 60 } }),
        job('enchant', 'magic', 40, { inside: 'thieve' }),
    ];
    const r = schedule(boards, acts, opts);
    expect(r.order.map(p => p.id)).toEqual(['thieve', 'enchant']);
    expect(finish(r, 'magic').finish).toBe(100); // XP accrues over the host span
    expect(r.endTick).toBe(100);
});

test('stun relog is skipped when the guests use more stun ticks than relog saves', () => {
    const boards = [clock('thieving', 10_000), clock('magic', 10_000)];
    const host = job('thieve', 'thieving', 100, { deadTicks: { floor: 60, realistic: 60 }, trickSpeedup: { trick: 'stunRelog', factor: 0.8 } });
    const relog = { mode: 'floor' as const, tricks: new Set(['stunRelog'] as const) };
    const withGuest = schedule(boards, [host, job('enchant', 'magic', 50, { inside: 'thieve' })], relog);
    expect(finish(withGuest, 'thieving').finish).toBe(100); // 50 absorbed > 20 saved by relog
    const noGuest = schedule(boards, [host, job('enchant', 'magic', 50)], relog);
    expect(finish(noGuest, 'thieving').finish).toBe(80);
});

test('each relog adds RELOG_PENALTY_TICKS to the activity and every board after it', () => {
    const boards = [clock('cooking', 10_000), clock('fletching', 10_000)];
    const r = schedule(boards, [job('wine', 'cooking', 10, { relogs: { count: { floor: 2, realistic: 2 }, evidence: 'ESTIMATE', source: 'test' } }), job('fletch', 'fletching', 5)], opts);
    expect(RELOG_PENALTY_TICKS).toBe(6);
    expect(r.order.find(p => p.id === 'wine')).toMatchObject({ ticks: 22, relogs: 2 });
    expect(finish(r, 'fletching').finish).toBe(27);
    expect(r.relogs).toBe(2);
});

test('a train row relogs once for each xpPerRelog of the XP it still needs', () => {
    const boards = [clock('strength', 1_000_000)];
    const pvp: Activity = {
        id: 'pvp', label: 'pvp', serves: ['strength'], evidence: 'ESTIMATE', source: 'test',
        train: { skill: 'strength', toLevel: 99, xpPerTick: { floor: 1000, realistic: 1000 } },
        relogs: { xpPerRelog: 1250, evidence: 'ESTIMATE', source: 'test' },
    };
    const r = schedule(boards, [pvp], opts);
    const relogs = Math.ceil(XP99 / 1250);
    expect(r.order[0]).toMatchObject({ ticks: Math.ceil(XP99 / 1000) + relogs * 6, relogs });
});

test('stun relog is skipped when its relogs cost more than the stun ticks it saves', () => {
    const boards = [clock('thieving', 10_000)];
    const host = (perTrickTick: number) => job('thieve', 'thieving', 100, { trickSpeedup: { trick: 'stunRelog', factor: 0.8 }, relogs: { perTrickTick, evidence: 'ESTIMATE', source: 'test' } });
    const relog = { mode: 'floor' as const, tricks: new Set(['stunRelog'] as const) };
    // 3 relogs cost 18 ticks against 20 saved: 80 + 18 = 98.
    expect(finish(schedule(boards, [host(0.03)], relog), 'thieving').finish).toBe(98);
    // 4 relogs cost 24 ticks against 20 saved: the stuns stay.
    const kept = schedule(boards, [host(0.04)], relog);
    expect(finish(kept, 'thieving').finish).toBe(100);
    expect(kept.relogs).toBe(0);
});

test('levers: gameplay techniques need no owner approval; explicit disable remains a comparison option', () => {
    const boards = [clock('cooking', 100)];
    const acts: Activity[] = [
        job('old', 'cooking', 30, { lever: { id: 'L', role: 'drop' } }),
        job('new', 'cooking', 10, { lever: { id: 'L', role: 'add' } }),
        job('own', 'cooking', 1, { lever: { id: 'O', role: 'add', owner: true } }),
    ];
    expect(schedule(boards, acts, opts).chosen).toEqual(['new','own']);
    expect(schedule(boards, acts, { ...opts, disable: new Set(['L']) }).chosen).toEqual(['old','own']);
    expect(schedule(boards, acts, { ...opts, owner: new Set(['O']) }).chosen).toEqual(['new', 'own']);
});

test('lever patches set fields, add requirements and add side XP only while the lever is on', () => {
    const boards = [clock('defence', 100_000), clock('ranged', 100_000)];
    const def: Activity = {
        id: 'def', label: 'def', serves: ['defence'], evidence: 'ESTIMATE', source: 'test',
        train: { skill: 'defence', toLevel: 99, xpPerTick: { floor: 400, realistic: 400 } },
        patches: [{ lever: 'cannon', addRequires: ['cq'], addSide: { ranged: 1 } }],
    };
    const cq = job('cq', 'ranged', 7, { xp: {} });
    const on = schedule(boards, [def, cq], opts);
    expect(on.order.map(p => p.id)).toEqual(['cq', 'def']);
    expect(finish(on, 'ranged').finish).toBe(7 + Math.ceil(XP99 / 400));
    const off = schedule(boards, [def, cq], { ...opts, disable: new Set(['cannon']) });
    expect(finish(off, 'ranged').finish).toBe(null);
});

test('quest points: all points before the leader playtime is a secure win; more points later only holds', () => {
    const qp = (leaderPoints: number, leaderTicks: number): Board => ({ id: 'questpoints', label: 'qp', rule: { kind: 'qp', leaderPoints, leaderTicks, maxPoints: 5 } });
    const q = (id: string, ticks: number, points: number): Activity => ({ id, label: id, serves: ['questpoints'], ticks: { floor: ticks, realistic: ticks }, lump: true, qp: points, evidence: 'ESTIMATE', source: 'test' });
    const acts = [q('a', 10, 3), q('b', 10, 1), q('c', 10, 1)];
    expect(finish(schedule([qp(4, 100)], acts, opts), 'questpoints')).toMatchObject({ status: 'WIN', finish: 30, slack: 70, deadline: 100 });
    expect(finish(schedule([qp(4, 25)], acts, opts), 'questpoints')).toMatchObject({ status: 'HOLD', finish: 30, slack: -5 });
    expect(finish(schedule([qp(4, 25)], acts.slice(0, 2), opts), 'questpoints')).toMatchObject({ status: 'WIN', finish: 20, slack: 5 });
    expect(finish(schedule([qp(4, 15)], acts.slice(0, 2), opts), 'questpoints')).toMatchObject({ status: 'LATE', finish: 20 });
    expect(finish(schedule([qp(5, 25)], acts, opts), 'questpoints')).toMatchObject({ status: 'LATE', finish: 30 });
    // Leader already at the maximum (live: avery 145 at 1,022,262): only an earlier 145 wins.
    expect(finish(schedule([qp(5, 31)], acts, opts), 'questpoints')).toMatchObject({ status: 'WIN', finish: 30, slack: 1 });
});

test('rival levers (research/rival-gap-list.md): ESTIMATE rows, no blocks on or off, no extra quest points', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const ids = new Set<string>();
    for (const a of acts) {
        if (a.lever?.id.startsWith('rival-')) ids.add(a.lever.id);
        for (const p of a.patches ?? []) if (p.lever.startsWith('rival-')) ids.add(p.lever);
    }
    expect(ids.size).toBe(10);
    for (const a of acts.filter(x => x.id.startsWith('rival-'))) {
        // A rival row is the rival's estimate until we run it ourselves (rival-mm: research/quest-plan.md 1h).
        if (a.ticks?.evidence === 'MEASURED') expect(a.ticks.source).toContain('research/quest-plan.md');
        else {
            expect(a.ticks?.evidence).toBe('ESTIMATE');
            expect(a.ticks?.source).toContain('bleugreen/rs-sdk@3bd2ab0a');
        }
        expect(a.qp).toBe(0); // their points are inside quests-rest
    }
    for (const disable of [new Set<string>(), ids]) {
        const r = schedule(boards, acts, { mode: 'realistic', tricks: new Set(), disable });
        expect(r.blocked).toEqual([]);
        expect(r.qp).toBe(145); // MAX_QP: every quest (research/quest-points-board.md)
    }
    // A retired rival lever (rival-dragon-combat) only runs when named; Doric's 1 QP moves out of quests-short.
    const r = schedule(boards, acts, { mode: 'realistic', tricks: new Set(), disable: new Set(['pvp-relog-combat']), owner: new Set(['rival-dragon-combat']) });
    expect(r.blocked).toEqual([]);
    expect(r.qp).toBe(145);
    expect(r.order.findIndex(p => p.id === 'dragon')).toBeLessThan(r.order.findIndex(p => p.id === 'def-top'));
});

// ---------- Travel (packages/planner/src/travel.ts) ----------

const travelModel = (): TravelModel => ({
    places: { a: { x: 3200, z: 3200 }, b: { x: 3260, z: 3200 }, far: { x: 3200, z: 3500 } },
    cache: {
        legs: { 'a>b': { runTicks: 40, tiles: 80 } },
        nearestBank: { b: { bank: 'bank:x', runTicks: 7, method: 'world.json' } },
        banks: { 'bank:x': { x: 3265, z: 3205 } },
    },
});

test.each(['hitpoints', 'fishing'] as const)('the Overall plan can relax %s for placement and keep its record deadline', skill => {
    const boards = [clock(skill, 100), clock('mining', 200), clock('overall', 1000)];
    const startXp = Object.fromEntries(['attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'magic',
        'cooking', 'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting', 'smithing', 'herblore', 'agility',
        'thieving', 'runecraft'].filter(s => s !== skill).map(s => [s, XP99]));
    const acts = [job('early', skill, 10, { at: 'b' }), job('mine', 'mining', 10, { at: 'a' })];
    const options = { ...opts, startXp, travel: { ...travelModel(), start: 'a' } };
    const baseline = schedule(boards, acts, options);
    const overall = scheduleOverall(boards, acts, options);
    expect(baseline.order.map(p => p.id)).toEqual(['early', 'mine']);
    expect(overall.order.map(p => p.id)).toEqual(['mine', 'early']);
    expect(overall.overallFinish!).toBeLessThan(baseline.overallFinish!);
    expect(finish(overall, skill)).toMatchObject({ deadline: 100, sacrificed: true });
    const opposite = { ...options, travel: { ...options.travel, start: 'b' } };
    expect(scheduleOverall(boards, acts, opposite)).toEqual(schedule(boards, acts, opposite));
});

test('the Overall plan tries prerequisites first when deadlines tie', () => {
    const boards = [clock('cooking', 1000), clock('fletching', 1000), clock('smithing', 1000), clock('overall', 1000)];
    const startXp = Object.fromEntries(['attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'magic',
        'woodcutting', 'fishing', 'firemaking', 'crafting', 'mining', 'herblore', 'agility', 'thieving', 'runecraft'].map(s => [s, XP99]));
    const acts = [job('smith', 'smithing', 10, { at: 'b' }), job('cook', 'cooking', 10, { at: 'a' }),
        job('fletch', 'fletching', 10, { at: 'b', requires: ['cook'] })];
    const options = { ...opts, startXp, travel: { ...travelModel(), start: 'a' } };
    const baseline = schedule(boards, acts, options);
    const overall = scheduleOverall(boards, acts, options);
    expect(baseline.order.map(p => p.id)).toEqual(['smith', 'cook', 'fletch']);
    expect(overall.order.map(p => p.id)).toEqual(['cook', 'smith', 'fletch']);
    expect(overall.overallFinish!).toBeLessThan(baseline.overallFinish!);
    const opposite = { ...options, travel: { ...options.travel, start: 'b' } };
    expect(scheduleOverall(boards, acts, opposite)).toEqual(schedule(boards, acts, opposite));
});

test('travel: the walk between two places is added before the second activity', () => {
    const boards = [clock('cooking', 1000), clock('fletching', 1000)];
    const acts = [job('cook', 'cooking', 10, { at: 'a' }), job('fletch', 'fletching', 20, { at: 'b', requires: ['cook'] })];
    const r = schedule(boards, acts, { ...opts, travel: travelModel() });
    const f = r.order.find(p => p.id === 'fletch')!;
    expect(f).toMatchObject({ travel: 40 + START_TICKS, from: 'a', to: 'b', method: 'path', start: 10 + 40 + START_TICKS });
    expect(finish(r, 'fletching').finish).toBe(10 + 42 + 20);
    expect(r.travel).toBe(42);
    // Without a cached leg the estimate is Chebyshev x RUN_TICKS_PER_TILE + start ticks.
    const est = schedule(boards, [job('cook', 'cooking', 10, { at: 'a' }), job('fletch', 'fletching', 20, { at: 'far', requires: ['cook'] })], { ...opts, travel: travelModel() });
    expect(est.order[1]).toMatchObject({ travel: Math.ceil(300 * RUN_TICKS_PER_TILE) + START_TICKS, method: 'estimate' });
});

test('travel: activities at the same place, or anywhere, add 0', () => {
    const boards = [clock('cooking', 1000), clock('fletching', 1000), clock('crafting', 1000)];
    const acts = [
        job('cook', 'cooking', 10, { at: 'a' }),
        job('fletch', 'fletching', 20, { at: 'a', requires: ['cook'] }),
        job('craft', 'crafting', 5, { at: 'anywhere', requires: ['fletch'] }),
    ];
    const r = schedule(boards, acts, { ...opts, travel: travelModel() });
    expect(r.travel).toBe(0);
    expect(r.order.map(p => p.travel ?? 0)).toEqual([0, 0, 0]);
    expect(finish(r, 'crafting').finish).toBe(35);
});

test('travel: bank = the nearest bank of the place (world.json); bank trips and via legs are inside the activity', () => {
    const m = travelModel();
    expect(resolve(m, 'b', 'bank')).toBe('bank:x');
    expect(leg(m, 'b', 'bank:x')).toEqual({ ticks: 7 + START_TICKS, method: 'world.json' });
    const boards = [clock('smithing', 10_000)];
    const r = schedule(boards, [job('smith', 'smithing', 100, { at: 'b', bankTrips: 3 })], { ...opts, travel: m });
    // Outbound is the recorded bank leg (9); return is a 5-tile estimate (5).
    expect(r.order[0]).toMatchObject({ ticks: 100 + 3 * (9 + 5), inner: 42, travel: 0 });
    const v = schedule([clock('runecraft', 10_000)], [job('rc', 'runecraft', 100, { at: 'a', via: ['b'] })], { ...opts, travel: m });
    expect(v.order[0]).toMatchObject({ ticks: 142, inner: 42 });
});

test('travel: a place on an island is reached through its port by boat', () => {
    const isl = { id: 'k', port: 'a', landing: 'b', boatTicks: 18, source: 'test' };
    const m: TravelModel = { places: { a: { x: 3200, z: 3200 }, b: { x: 3100, z: 3100, island: isl }, c: { x: 3110, z: 3100, island: isl } }, cache: { legs: {}, nearestBank: {}, banks: {} } };
    // a is the port: 0 walk, boat 18, then b -> c (estimate 10 x 0.6 -> 6, + 2)
    expect(leg(m, 'a', 'c').ticks).toBe(18 + Math.ceil(10 * RUN_TICKS_PER_TILE) + START_TICKS);
    expect(leg(m, 'b', 'c').method).toBe('estimate');
});

test('no gameplay or supply policy can exclude a route', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const out = acts.filter(a => a.out).map(a => a.id).sort();
    expect(out).toEqual([]);
    for(const id of ['charge','cook-35','fm-pyre','login-wine','mage-arena','mortton-oil','relog'])expect(acts.find(a=>a.id===id)?.out).toBeUndefined();
    expect(LEVERS.filter(l=>l.owner)).toEqual([]);
    expect(SCENARIOS[0]!.tricks).toEqual(TRICKS);
    for (const tricks of [new Set<never>(), new Set(TRICKS)]) {
        const r = schedule(boards, acts, { mode: 'realistic', tricks, owner: new Set(['charge-spam']), travel: haggisTravel() });
        for (const id of out) expect(r.chosen).not.toContain(id);
        expect(r.blocked).toEqual([]);
        expect(r.qp).toBe(145); // MAX_QP: every quest (research/quest-points-board.md)
    }
});

test('supply research is a procurement lead, not an availability cap or route ban', () => {
    expect(haggisUnsourceable().map(u=>u.item)).toContain('uncut dragonstone');
    const row=job('missing-stock','crafting',10,{supplies:[{item:'uncut dragonstone',count:305}],out:{reason:'old shortage',replacement:'other'}});
    expect(applyLevers([row],{}).map(a=>a.id)).toEqual(['missing-stock']);
    expect(suppliesFor([row],{mode:'realistic',tricks:new Set()})).toEqual([{item:'uncut dragonstone',count:305}]);
});

test('restored supply routes are alternatives, not duplicated training obligations',()=>{
    const acts=haggisActivities();
    for(const [first,second]of [['craft','craft-diamond'],['fletch','fletch-arrows'],['herb','herb-drops']]){
        const a=acts.find(a=>a.id===first)!,b=acts.find(a=>a.id===second)!;
        expect(a.variant?.group).toBeTruthy();expect(a.variant?.group).toBe(b.variant?.group);expect(a.variant?.option).not.toBe(b.variant?.option);
    }
    expect(acts.find(a=>a.id==='bank-wine')!.requires).not.toContain('cook-range-35');
    const live=applyLevers(acts,{}).map(a=>a.id);
    expect(live.includes('magic')&&live.includes('magic-teleport')).toBe(false);
});

test('every row of the real table has a known place, and the travel schedule has no blocks', () => {
    const m = haggisTravel();
    for (const a of haggisActivities()) {
        expect(a.at).toBeDefined();
        for (const p of [a.at!, a.endAt, ...(a.via ?? [])]) if (p && p !== 'anywhere' && p !== 'bank') expect(() => place(m, p)).not.toThrow();
    }
    const boards = loadSnapshot(FROZEN_HISCORES);
    const r = schedule(boards, haggisActivities(), { mode: 'floor', tricks: new Set(), travel: m });
    expect(r.blocked).toEqual([]);
    expect(r.travel).toBeGreaterThan(0);
});

test('waterfall-late and def-at-ranged-spot (research/combat-measure.md section 7): each saves Overall ticks as the last lever', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    for (const mode of ['floor', 'realistic'] as const) {
        const run = (disable: string[]) => schedule(boards, acts, { mode, tricks: new Set(), travel, disable: new Set(['pvp-relog-combat', ...disable]) });
        const all = run([]);
        expect(all.blocked).toEqual([]);
        const overall = finish(all, 'overall').finish!;
        // Defence trains right after the Ranged row, at the same place: no walk between them.
        const ids = all.order.map(p => p.id);
        const def = all.order[ids.indexOf('def-top')]!;
        expect(ids.indexOf('def-top')).toBe(ids.indexOf('ranged') + 1);
        expect(def.travel ?? 0).toBe(0);
        expect(finish(all, 'defence').finish!).toBeLessThan(overall);
        // Waterfall runs after Overall; Strength still reaches 99 before Overall.
        expect(all.order.find(p => p.id === 'waterfall')!.start).toBeGreaterThanOrEqual(overall);
        expect(finish(all, 'strength').finish!).toBeLessThan(overall);
        for (const lever of ['waterfall-late', 'def-at-ranged-spot']) expect(finish(run([lever]), 'overall').finish!).toBeGreaterThan(overall);
    }
});

test('anvil route finishes Magic and Smithing and beats Family Crest plus superheat', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const run = (option: string) => schedule(boards, haggisActivities(), { mode: 'realistic', tricks: new Set(TRICKS), travel: haggisTravel(), force: { 'magic-smithing': option } });
    const anvil = run('anvil'), superheat = run('superheat');
    const at = (r: typeof anvil, id: string) => r.boards.find(b => b.id === id)!.finish;
    expect(anvil.blocked).toEqual([]);
    expect(at(anvil, 'magic')).not.toBeNull();
    expect(at(anvil, 'smithing')).not.toBeNull();
    // Magic trains in the foreground: as a stun guest it would wait on thieving, which waits on Magic 75.
    expect(haggisActivities().find(a => a.id === 'magic-anvil')!.inside).toBeUndefined();
    expect(anvil.overallFinish!).toBeLessThan(superheat.overallFinish!);
});

test('specialist ranged and agility routes beat live targets without double-counting', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const only = (id: string) => new Set(boards.filter(b => b.id !== id).map(b => b.id));
    const soloRanged = schedule(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel, sacrificed: only('ranged'), disable: new Set(['pvp-relog-combat']) });
    const soloAgility = schedule(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), sacrificed: only('agility'), disable: new Set(['pvp-relog-combat']) });
    expect(soloRanged.blocked).toEqual([]);
    expect(finish(soloRanged, 'ranged').status).toBe('WIN');
    expect(finish(soloRanged, 'ranged').finish!).toBeLessThanOrEqual(4379);
    expect(soloAgility.blocked).toEqual([]);
    expect(finish(soloAgility, 'agility').status).toBe('WIN');
    expect(finish(soloAgility, 'agility').finish!).toBeLessThanOrEqual(6031);
});

test('overall route uses teleports, spirit trees, stun-guest chaining, and keeps 145 QP', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const floor = scheduleOverall(boards, acts, { mode: 'floor', tricks: new Set(TRICKS), travel });
    const real = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel });
    expect(floor.blocked).toEqual([]);
    expect(real.blocked).toEqual([]);
    expect(floor.qp).toBe(145);
    expect(real.qp).toBe(145);
    // Ceilings 1% above the model at 6 ticks per relog (pvp-relog-combat retired): floor 32,752, realistic 34,056.
    expect(floor.overallFinish!).toBeLessThanOrEqual(33100);
    expect(real.overallFinish!).toBeLessThanOrEqual(34400);
    // No row of the route relogs: each relog method costs more than it saves at 6 ticks per relog.
    expect(real.relogs).toBe(0);
    expect(real.order.some(p => p.label.includes('PvP relog'))).toBe(false);
    // Spirit tree cuts travel after tree completes, and deep Wildy exits via lever rather than teleporting.
    expect(bestHaggisLeg(travel, 'lady-servil', 'narnode', 55, new Map([['tree', 1]]), false).method).toBe('spirit-tree');
    expect(real.order.some(p => (p.method ?? '').startsWith('teleport:'))).toBe(true);
    const deepWildy = new Set(['mage-arena-lever', 'deserted-keep-lever', 'wilderness-course']);
    const deepExits = real.order.filter(p => deepWildy.has(p.from ?? '') && !deepWildy.has(p.to ?? ''));
    expect(deepExits.length).toBeGreaterThan(0);
    expect(deepExits.every(p => p.method === 'wildy-exit-lever' || p.method === 'estimate')).toBe(true);
    expect(deepExits.some(p => p.method === 'wildy-exit-lever')).toBe(true);
    expect(real.order.some(p => deepWildy.has(p.from ?? '') && (p.method ?? '').startsWith('teleport:'))).toBe(false);
}, 15_000);

test('legacy stun-guest route absorbs superheat-stun and charge inside thieve when pvp-relog-combat is disabled', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const legacyReal = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel, disable: new Set(['pvp-relog-combat']) });
    expect(legacyReal.order.find(p => p.id === 'superheat-stun')!.ticks).toBe(0);
    expect(legacyReal.order.find(p => p.id === 'charge')!.ticks).toBe(0);
}, 15_000);

test('superheat-stun and q-burst levers reduce smithing and burst quests cleanly', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const force = {
        cooking: 'loginWine', 'fletching-method': 'fletch', 'crafting-method': 'craft',
        'herblore-method': 'herb', firemaking: 'burn', 'magic-smithing': 'anvil',
        'agility-route': 'grandtree', 'ranged-entry-method': 'melee-cannon',
    };
    const real = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel, force, disable: new Set(['pvp-relog-combat']) });
    const noSuperheat = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel, force, disable: new Set(['pvp-relog-combat', 'superheat-stun']) });
    const noBurst = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel, force, disable: new Set(['pvp-relog-combat', 'q-burst']) });
    expect(real.order.find(p => p.id === 'smith-anvil')!.ticks).toBeLessThan(noSuperheat.order.find(p => p.id === 'smith-anvil')!.ticks);
    expect(real.order.find(p => p.id === 'tree')!.ticks).toBe(noBurst.order.find(p => p.id === 'tree')!.ticks - 114);
    expect(real.order.find(p => p.id === 'druid')!.ticks).toBe(noBurst.order.find(p => p.id === 'druid')!.ticks - 31);
    expect(real.order.find(p => p.id === 'imp-catcher')!.ticks).toBe(noBurst.order.find(p => p.id === 'imp-catcher')!.ticks - 29);
});

test('a Haggis travel model built with a leg cache path prices the same route as the default model', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const finish = (travel: TravelModel) => scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel }).overallFinish;
    const model = haggisTravel(undefined, TRAVEL_FILE);
    expect((model as { start?: string }).start).toBe('lumbridge-spawn');
    expect(finish(model)).toBe(finish(haggisTravel()));
}, 15_000);

test('jewellery teleports (Amulet of glory, Ring of dueling) unlock after trade-start and quests-rest uses 3-seed measurements', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const real = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel });
    const floor = scheduleOverall(boards, acts, { mode: 'floor', tricks: new Set(TRICKS), travel });
    const tradeStartAt = real.order.find(p => p.id === 'trade-start')!.landsAt;
    const jewelleryLegs = real.order.filter(p => p.method?.startsWith('teleport:glory-') || p.method?.startsWith('teleport:dueling-'));
    expect(jewelleryLegs.length).toBeGreaterThan(0);
    for (const p of jewelleryLegs) expect(p.start).toBeGreaterThanOrEqual(tradeStartAt);
    expect(real.travel).toBeLessThan(2800);
    expect(floor.overallFinish!).toBeLessThan(33100);
    expect(real.overallFinish!).toBeLessThan(34400);
    const questsRest = acts.find(a => a.id === 'quests-rest')!;
    expect(questsRest.evidence).toBe('MEASURED');
    expect(questsRest.ticks).toMatchObject({ floor: 12951, realistic: 14145, evidence: 'MEASURED' });
    // Quest Points schedules before value boards (runite) and reflects verified burst quest savings.
    const qpFinish = finish(real, 'questpoints').finish!;
    expect(qpFinish).toBeLessThan(93000);
    expect(finish(floor, 'questpoints').finish!).toBeLessThan(86500);
    expect(real.order.find(p => p.id === 'runite')!.start).toBeGreaterThanOrEqual(qpFinish);
}, 15_000);

test('dedicated Quest Points specialist omits non-quest 99s and beats #1 stunquestv3 within <= 72,388t margin', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const floor = scheduleQpSpecialist(boards, acts, { mode: 'floor', tricks: new Set(TRICKS), travel });
    const real = scheduleQpSpecialist(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel });
    expect(floor.blocked).toEqual([]);
    expect(real.blocked).toEqual([]);
    expect(floor.qp).toBe(145);
    expect(real.qp).toBe(145);
    expect(finish(floor, 'questpoints').status).toBe('WIN');
    expect(finish(real, 'questpoints').status).toBe('WIN');
    expect(finish(floor, 'questpoints').finish!).toBeLessThanOrEqual(65000);
    expect(finish(real, 'questpoints').finish!).toBeLessThanOrEqual(72388);
    expect(real.order.some(p => p.id === 'quests-rest')).toBe(true);
    expect(real.order.some(p => p.id === 'runecraft' || p.id === 'mine' || p.id === 'att-top')).toBe(false);
}, 15_000);

test('schedule walks after an initial bank-at activity without start and tracks sequential guest start ticks', () => {
    const boards: Board[] = [
        { id: 'cooking', label: 'Cooking', rule: { kind: 'clock', deadline: 10_000 } },
        { id: 'fletching', label: 'Fletching', rule: { kind: 'clock', deadline: 10_000 } },
        { id: 'crafting', label: 'Crafting', rule: { kind: 'clock', deadline: 10_000 } },
        { id: 'overall', label: 'Overall', rule: { kind: 'clock', deadline: 10_000 } },
    ];
    const travelModel: TravelModel = {
        places: { spotA: { x: 3200, z: 3200 }, spotB: { x: 3250, z: 3200 } },
        cache: {
            legs: { 'spotA>spotB': { runTicks: 25, tiles: 50 } },
            nearestBank: {},
            banks: { bankA: { x: 3201, z: 3200 } },
        },
    };
    const acts: Activity[] = [
        { id: 'prep', label: 'prep at bank', serves: ['cooking'], at: 'bank', ticks: { floor: 10, realistic: 10 }, evidence: 'CODE-READ', source: 'test' },
        { id: 'cook', label: 'cook at A', serves: ['cooking'], requires: ['prep'], at: 'spotA', ticks: { floor: 20, realistic: 20 }, deadTicks: { floor: 15, realistic: 15 }, evidence: 'CODE-READ', source: 'test' },
        { id: 'g1', label: 'guest 1', serves: ['fletching'], inside: 'cook', ticks: { floor: 30, realistic: 30 }, evidence: 'CODE-READ', source: 'test' },
        { id: 'g2', label: 'guest 2', serves: ['crafting'], inside: 'cook', requires: ['g1'], ticks: { floor: 10, realistic: 10 }, evidence: 'CODE-READ', source: 'test' },
        { id: 'moveB', label: 'move to B', serves: ['cooking'], requires: ['cook'], at: 'spotB', ticks: { floor: 5, realistic: 5 }, evidence: 'CODE-READ', source: 'test' },
    ];
    const res = schedule(boards, acts, { mode: 'realistic', tricks: new Set(), travel: travelModel });
    expect(res.travel).toBeGreaterThan(0);
    const moveB = res.order.find(p => p.id === 'moveB')!;
    expect(moveB.from).toBe('spotA');
    expect(moveB.to).toBe('spotB');
    const g1 = res.order.find(p => p.id === 'g1')!;
    const g2 = res.order.find(p => p.id === 'g2')!;
    expect(g1.end).toBe(45);
    expect(g2.start).toBe(45);
    expect(g2.end).toBe(55);
});

test('Overall route supplies map cleanly to rev-289 items and omit 0-tick train rows', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const options = { mode: 'realistic' as const, tricks: new Set(TRICKS), travel: haggisTravel() };
    const plan = scheduleOverall(boards, acts, options);
    const { supplies } = overallRequirementsFor(acts, options, plan);
    const bill = supplyBill(supplies, loadItems(), []);
    expect(bill.filter(r => !r.ids.length)).toEqual([]);
    // Zero-tick magic (patched to level 44 under pvp-relog-combat) must not inject 453 dragonstone amulets or high-tier enchant runes.
    expect(supplies.some(s => s.item === 'dragonstone amulet')).toBe(false);
    expect(supplies.some(s => s.item === 'varrock teleport')).toBe(false);
    expect(supplies.some(s => s.item === 'chaos rune' && s.consumers.includes('vampire'))).toBe(true);
    // Zero-tick synthetic train row is excluded from requirements when ticks === 0 and not absorbed inside a host.
    const synthActs: Activity[] = [
        { id: 't0', label: 'zero train', serves: ['magic'], train: { skill: 'magic', toLevel: 99, xpPerTick: { floor: 100, realistic: 100 } }, suppliesLadder: { skill: 'magic', margin: 1 }, at: 'anywhere', evidence: 'ESTIMATE', source: 'test' },
        job('main', 'overall', 50, { at: 'anywhere' }),
    ];
    const synthPlan = {
        overallFinish: 50,
        order: [
            { id: 't0', label: 'zero train', serves: ['magic'] as BoardId[], start: 0, ticks: 0, landsAt: 0, end: 0, deadline: 50 },
            { id: 'main', label: 'main', serves: ['overall'] as BoardId[], start: 0, ticks: 50, landsAt: 50, end: 50, deadline: 50 },
        ],
        route: {},
    };
    expect(overallRequirementsFor(synthActs, { mode: 'realistic', tricks: new Set() }, synthPlan).supplies).toEqual([]);
});

test('insideIdx propagates guest deadlines to hosts and solo Prayer runs standalone without Woodcutting', () => {
    const edfBoards: Board[] = [clock('woodcutting', 10_000), clock('mining', 500), clock('prayer', 100)];
    const edfActs: Activity[] = [
        job('wc', 'woodcutting', 80, { deadTicks: { floor: 40, realistic: 40 } }),
        job('pry', 'prayer', 40, { inside: 'wc' }),
        job('mine', 'mining', 40),
    ];
    const edfRes = schedule(edfBoards, edfActs, opts);
    expect(edfRes.order.findIndex(p => p.id === 'wc')).toBeLessThan(edfRes.order.findIndex(p => p.id === 'mine'));

    const boards = loadSnapshot(FROZEN_HISCORES);
    const soloBoards = new Set(boards.filter(b => b.id !== 'prayer').map(b => b.id));
    const soloPlan = schedule(boards, haggisActivities(), {
        mode: 'realistic',
        tricks: new Set(TRICKS),
        travel: haggisTravel(),
        disable: new Set(['pvp-relog-combat']),
        sacrificed: soloBoards,
    });
    const prayerFinish = finish(soloPlan, 'prayer').finish!;
    expect(prayerFinish).toBeLessThan(1500);
    expect(soloPlan.order.find(p => p.id === 'prayer')!.end).toBe(prayerFinish);
    expect(overallRequirementsFor(haggisActivities(), { mode: 'realistic', tricks: new Set(TRICKS), disable: new Set(['pvp-relog-combat']) }, { overallFinish: prayerFinish, order: soloPlan.order, route: soloPlan.route }).supplies.map(s => s.item)).toEqual(['dragon bones']);
});

test('craft schedules after trade-start at Castle Wars, realistic travel exceeds floor, and wilderness pockets are cached', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const floor = scheduleOverall(boards, acts, { mode: 'floor', tricks: new Set(TRICKS), travel });
    const real = scheduleOverall(boards, acts, { mode: 'realistic', tricks: new Set(TRICKS), travel });
    const trade = real.order.find(p => p.id === 'trade-start')!;
    const craft = real.order.find(p => p.id === 'craft')!;
    expect(craft.start).toBeGreaterThanOrEqual(trade.landsAt);
    expect(craft.to).toBe('dueling-castle-wars');
    expect(real.travel).toBeGreaterThan(floor.travel);
    expect(place(travel, 'glider-karamja').island?.id).toBe('karamja');
    expect(leg(travel, 'deserted-keep-lever', 'mage-arena-lever').method).toBe('path');
});

test('OPT-011: scheduleSpecialist isolates solo specialist routes from Overall pvp-relog-combat', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const acts = haggisActivities();
    const travel = haggisTravel();
    const soloRanged = scheduleSpecialist(boards, acts, 'ranged', { mode: 'realistic', tricks: new Set(TRICKS), travel });
    expect(soloRanged.blocked).toEqual([]);
    expect(finish(soloRanged, 'ranged').status).toBe('WIN');
    expect(finish(soloRanged, 'ranged').finish!).toBeLessThanOrEqual(4379);
    expect(soloRanged.order.some(p => p.label.includes('Deserted Keep'))).toBe(false);

    const soloQp = scheduleSpecialist(boards, acts, 'questpoints', { mode: 'realistic', tricks: new Set(TRICKS), travel });
    expect(finish(soloQp, 'questpoints').status).toBe('WIN');
    expect(soloQp.qp).toBe(145);
});

test('every trick scenario has its own trick set', () => {
    const keys = SCENARIOS.map(sc => [...sc.tricks].sort().join(','));
    expect(new Set(keys).size).toBe(SCENARIOS.length);
});

test('a retired lever row turns the lever on and shows its Overall finish delta', () => {
    const boards = loadSnapshot(FROZEN_HISCORES);
    const table = leverTable(boards, haggisActivities(), haggisTravel());
    const safe = LEVERS.filter(l => !l.retired).map(l => l.id);
    for (const id of LEVERS.filter(l => l.retired).map(l => l.id)) {
        const row = table.row(id);
        expect(row.cls).toBe('retired');
        for (const m of ['floor', 'realistic'] as const) {
            expect(row.savedAlone[m]).toBe(table.base(m).fin - table.run(m, safe, [id]).fin);
            expect(row.savedLast[m]).toBe(table.all(m).fin - table.run(m, [], [id]).fin);
        }
    }
    // Cannon during melee top-ups was measured to lose ticks (model.ts LEVERS), so its savings are losses.
    expect(table.row('cannon-melee').savedAlone.realistic).toBeLessThan(0);
    // One relog per swing at 6 ticks per relog loses more than the 1-tick swings save.
    expect(table.row('pvp-relog-combat').savedLast.realistic).toBeLessThan(0);
    expect(table.row('magic-teleports').cls).toBe('safe');
});
