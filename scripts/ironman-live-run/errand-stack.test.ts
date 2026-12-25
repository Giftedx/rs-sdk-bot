import { describe, expect, test } from 'bun:test';
import type { Tile } from '../../packages/core/src/world-types';
import {
    carryStep, errandStep, ERRAND_FORAGE_TICKS, hostErrands, maxShopStock, planErrandRows, planQuest, questerKey, questFolder, shortShopGround, stackErrands, tileGap,
    type PlanQuest, type PlanRow, type PlanStep,
} from './errand-stack';
import { PLAN_ACCOUNT_ENV, planRowInfo, planStages } from './plan-stages';

const TAR = 1939, PLANK = 960;
const t = (x: number, z: number, level = 0): Tile => ({ x, z, level });
const SOURCE = t(100, 100), BANK = t(100, 130);

function quest(name: string, start: Tile, id: number, count: number, o: { takes?: boolean; fromBank?: boolean } = {}): PlanQuest {
    return {
        quest: name, start, needs: new Map([[id, count]]), ground: [{ id, count, for: id, forCount: count, how: 'spawn' }],
        takes: new Set(o.takes ?? true ? [id] : []), fromBank: o.fromBank ?? true,
    };
}
const place = (...anchors: Tile[]): PlanStep => ({ anchors });
const ask = (q: PlanQuest): PlanStep => ({ anchors: [q.start], quest: q });
const rows = (...steps: PlanStep[][]): PlanRow[] => steps.map((s, i) => ({ index: 30 + i, row: `row-${i}`, steps: s }));

// Two spawn tiles of each item at SOURCE, one bank 30 tiles from it.
function stack(r: PlanRow[], o: { owned?: (id: number) => number; tiles?: Tile[] } = {}) {
    const tiles = o.tiles ?? [SOURCE, t(99, 100)];
    return stackErrands(r, {
        owned: o.owned ?? (() => 0),
        sources: (_id, _how, near) => [...tiles].sort((a, b) => tileGap(a, near) - tileGap(b, near)),
        bankNear: () => BANK,
    });
}

describe('stackErrands', () => {
    test('a later sweep errand runs before the earlier step that passes 10 tiles from the source', () => {
        const out = stack(rows([place(t(300, 300)), place(t(110, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]), { owned: () => 2 });
        // The horror sweep needs 1 tar; the account holds 2, so the pass sees no lack. Owning none makes the errand.
        expect(out).toEqual([]);
        const got = stack(rows([place(t(300, 300)), place(t(110, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]));
        expect(got).toEqual([{
            host: 30, before: 1, id: TAR, how: 'spawn', gather: 1, holdAfter: 1, source: SOURCE, hostTiles: 10, bank: BANK, bankTiles: 30,
            for: [{ index: 31, quest: 'horror', count: 1, ownTiles: 400 }],
        }]);
    });

    test('a place past ERRAND_REACH, or a saving under ERRAND_MIN_SAVE, keeps the errand with its quest', () => {
        expect(stack(rows([place(t(125, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]))).toEqual([]);
        // Own detour 2 x 40 tiles against the errand's 10 + 30 + 30 tiles: 10 tiles saved.
        expect(stack(rows([place(t(110, 100))], [ask(quest('horror', t(140, 100), TAR, 1))]))).toEqual([]);
        // 2 x 60 against 70: 50 tiles saved.
        expect(stack(rows([place(t(110, 100))], [ask(quest('horror', t(160, 100), TAR, 1))]))).toHaveLength(1);
    });

    test('the bank walk counts: a bank 200 tiles from the source cancels the errand', () => {
        const r = rows([place(t(110, 100))], [ask(quest('horror', t(300, 100), TAR, 1))]);
        expect(stack(r)).toHaveLength(1);
        expect(stackErrands(r, { owned: () => 0, sources: () => [SOURCE, t(99, 100)], bankNear: () => t(100, 300) })).toEqual([]);
    });

    test('only a place before the consumer hosts its errand', () => {
        expect(stack(rows([ask(quest('horror', t(500, 100), TAR, 1))], [place(t(110, 100))]))).toEqual([]);
        expect(stack(rows([ask(quest('horror', t(500, 100), TAR, 1)), place(t(110, 100))]))).toEqual([]);
        // A place of the consumer's own step is no host: the sweep gathers there itself.
        const own = quest('horror', t(500, 100), TAR, 1);
        expect(stack(rows([{ anchors: [own.start, t(110, 100)], quest: own }]))).toEqual([]);
    });

    test('the nearest place hosts, and the earliest of two equal places', () => {
        const near = stack(rows([place(t(120, 100)), place(t(105, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]));
        expect([near[0]!.host, near[0]!.before]).toEqual([30, 1]);
        const tie = stack(rows([place(t(110, 100))], [place(t(110, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]));
        expect([tie[0]!.host, tie[0]!.before]).toEqual([30, 0]);
    });

    test('two quests that use up the item share one errand; a kept item needs no second errand', () => {
        const taken = stack(rows([place(t(110, 100))], [ask(quest('horror', t(500, 100), TAR, 1))], [ask(quest('trolllove', t(600, 100), TAR, 1))]));
        expect(taken.map(e => [e.host, e.gather, e.holdAfter, e.for.map(f => f.quest)])).toEqual([[30, 2, 2, ['horror', 'trolllove']]]);
        const kept = stack(rows([place(t(110, 100))], [ask(quest('fishing', t(500, 100), TAR, 1, { takes: false }))], [ask(quest('other', t(600, 100), TAR, 1))]));
        expect(kept.map(e => [e.gather, e.for.map(f => f.quest)])).toEqual([[1, ['fishing']]]);
    });

    test('a quest that takes the item between the host and the consumer, and stays, stops the move', () => {
        // The quester mode at row 31 takes the tar the errand banked; the horror sweep would find none.
        const between = quest('mode', t(500, 100), TAR, 1, { fromBank: false });
        const r = rows([place(t(110, 100))], [ask(between)], [ask(quest('horror', t(600, 100), TAR, 1))]);
        expect(stack(r)).toEqual([]);
        // The same quest after the consumer does not stop it.
        const after = rows([place(t(110, 100))], [ask(quest('horror', t(600, 100), TAR, 1))], [ask(between)]);
        expect(stack(after)).toHaveLength(1);
    });

    test('a quester mode is no consumer: it may not take its items from the bank', () => {
        expect(stack(rows([place(t(110, 100))], [ask(quest('hetty', t(500, 100), TAR, 1, { fromBank: false }))]))).toEqual([]);
    });

    test('a forage step adds its count to the stock', () => {
        const forage: PlanStep = { anchors: [t(900, 900)], gives: { id: TAR, count: 1 } };
        expect(stack(rows([place(t(110, 100))], [forage], [ask(quest('horror', t(500, 100), TAR, 1))]))).toEqual([]);
    });

    test('an ingredient errand gathers only the units the account lacks', () => {
        const DYE = 1769, BERRY = 1951;
        const dye: PlanQuest = {
            quest: 'gobdip', start: t(500, 100), needs: new Map([[DYE, 1]]), takes: new Set([DYE]), fromBank: true,
            ground: [{ id: BERRY, count: 3, for: DYE, forCount: 1, how: 'spawn' }],
        };
        const tiles = [SOURCE, t(99, 100), t(100, 99)];
        const r = rows([place(t(110, 100))], [ask(dye)]);
        expect(stack(r, { tiles, owned: id => (id === BERRY ? 2 : 0) }).map(e => [e.id, e.gather, e.holdAfter])).toEqual([[BERRY, 1, 3]]);
        expect(stack(r, { tiles, owned: id => (id === BERRY ? 3 : 0) })).toEqual([]);
        // The first dye uses the 3 berries held; a second dye quest lacks all 3.
        const again = rows([place(t(110, 100))], [ask(dye)], [ask({ ...dye, quest: 'other' })]);
        expect(stack(again, { tiles, owned: id => (id === BERRY ? 3 : 0) }).map(e => [e.gather, e.for.map(f => f.quest)])).toEqual([[3, ['other']]]);
    });

    test('a ground spawn needs a tile for each unit near the source', () => {
        const r = rows([place(t(110, 100))], [ask(quest('observatory', t(500, 100), PLANK, 2))]);
        expect(stack(r, { tiles: [SOURCE] })).toEqual([]);
        expect(stack(r, { tiles: [SOURCE, t(140, 100)] })).toEqual([]);
        expect(stack(r, { tiles: [SOURCE, t(110, 100)] })).toHaveLength(1);
    });
});

test('a shop item that no shop stocks in the needed count is a ground gather when the ground has it', () => {
    // Wydin and the Varrock food shop hold 1 redberry each (knowledge/shops.json); general stores hold 2 to 10 buckets.
    expect(maxShopStock(1951)).toBe(1);
    expect(maxShopStock(1925)).toBe(10);
    const start = t(3047, 3256);
    expect(shortShopGround([{ id: 1951, count: 3, for: 1769, forCount: 1 }], start)).toEqual([{ id: 1951, count: 3, for: 1769, forCount: 1, how: 'spawn' }]);
    expect(shortShopGround([{ id: 1951, count: 1, for: 1769, forCount: 1 }], start)).toEqual([]);
    expect(shortShopGround([{ id: 1925, count: 3, for: 1925, forCount: 3 }], start)).toEqual([]);
    // No shop and no ground source for a cake: it stays a shop row.
    expect(shortShopGround([{ id: 1891, count: 15, for: 1891, forCount: 15 }], start)).toEqual([]);
    // Goblin Diplomacy's orange dye: 3 redberries from the ground, not from Wydin.
    expect(planQuest('gobdip', () => 50)!.ground.filter(g => g.id === 1951).map(g => [g.count, g.for, g.how])).toEqual([[3, 1769, 'spawn']]);
});

describe('quest keys', () => {
    test('questerKey reads sweep keys, cook jobs and quester modes, and no prep mode', () => {
        expect(questerKey('scripts/aio-quester.ts sweep horror')).toBe('horror');
        expect(questerKey('scripts/aio-quester.ts cook-job hetty')).toBe('hetty');
        expect(questerKey('scripts/aio-quester.ts cook-job')).toBe('cook');
        expect(questerKey('scripts/aio-quester.ts arrav')).toBe('arrav');
        expect(questerKey('scripts/aio-quester.ts watchtower-prep')).toBeUndefined();
        expect(questerKey('scripts/aio-skiller.ts foraging spawn 1939 1')).toBeUndefined();
    });

    test('every quester key of the plan has a quest folder', () => {
        const keys = new Set<string>();
        for (const s of planStages()) {
            const spec = planRowInfo(s.id)?.spec;
            if (spec && 'steps' in spec) for (const step of spec.steps) {
                const k = questerKey(step.text);
                if (k) keys.add(k);
            }
        }
        expect(keys.size).toBeGreaterThan(20);
        // Digsite (quest_itexam) has no quest points entry in knowledge/quests.json: planQuest counts it as taking all its items.
        expect([...keys].filter(k => !questFolder(k))).toEqual(['dig']);
    });
});

test('errandStep gathers the units and skips once the account holds them', () => {
    const e = stack(rows([place(t(110, 100))], [ask(quest('horror', t(500, 100), TAR, 1))]), { owned: id => (id === TAR ? 0 : 5) })[0]!;
    // NEAR is the planned source: the account starts at the step before, not at the host's place (live HaggisIron plan-33).
    const near = `${e.source.x},${e.source.z},${e.source.level}`;
    expect(errandStep(e)).toEqual({ text: `scripts/aio-skiller.ts foraging spawn ${TAR} 1 TICKS=${ERRAND_FORAGE_TICKS} NEAR=${near}`, skipIfOwnedIds: [TAR], skipIfOwnedMin: 1 });
});

describe('carried errands', () => {
    // A host sweep that gathers the errand's item at the same spawns as an ingredient (not in its needs).
    const host = (o: { needs?: boolean; fromBank?: boolean } = {}): PlanStep => {
        const q: PlanQuest = {
            quest: 'fluffs', start: t(110, 100), needs: new Map([[o.needs ? TAR : 1552, 1]]),
            ground: [{ id: TAR, count: 1, for: o.needs ? TAR : 1552, forCount: 1, how: 'spawn' }], takes: new Set([o.needs ? TAR : 1552]), fromBank: o.fromBank ?? true,
        };
        return ask(q);
    };
    const consumer = [ask(quest('chompybird', t(500, 100), TAR, 1))];
    const tiles = [SOURCE, t(99, 100), t(101, 100)];

    test('a host sweep that gathers the item at the same spawns carries the errand', () => {
        expect(stack(rows([host()], consumer), { tiles })[0]!.carry).toBe(true);
    });

    test('no carry for a host that needs the item itself, a non-sweep host, a far own source or too few spawns', () => {
        expect(stack(rows([host({ needs: true })], consumer), { tiles })[0]!.carry).toBeUndefined();
        expect(stack(rows([host({ fromBank: false })], consumer), { tiles })[0]!.carry).toBeUndefined();
        expect(stack(rows([place(t(110, 100))], consumer), { tiles })[0]!.carry).toBeUndefined();
        // Two spawn tiles for the host's unit and the errand's unit: one short.
        expect(stack(rows([host()], consumer), { tiles: [SOURCE, t(140, 140)] })[0]!.carry).toBeUndefined();
    });

    test('carryStep adds the units to own to the host step, beside its own carry list', () => {
        const e = stack(rows([host()], consumer), { tiles })[0]!;
        expect(carryStep('scripts/aio-quester.ts sweep fluffs', [e])).toBe(`scripts/aio-quester.ts sweep fluffs QUEST_SWEEP_CARRY=${TAR}:1`);
        expect(carryStep('scripts/aio-quester.ts sweep waterfall QUEST_SWEEP_CARRY=1059:1 X=1', [e])).toBe(`scripts/aio-quester.ts sweep waterfall QUEST_SWEEP_CARRY=1059:1,${TAR}:1 X=1`);
        expect(carryStep('scripts/aio-quester.ts sweep fluffs', [])).toBe('scripts/aio-quester.ts sweep fluffs');
    });

    // The plan's order decides: the Gertrude's Cat sweep carries Big Chompy Bird Hunting's doogle leaves only when it
    // comes first; when Big Chompy Bird Hunting comes first, it gathers its own leaves and the sweep hosts no errand.
    test('the plan carries doogle leaves on the Gertrude\'s Cat sweep when it comes before Big Chompy Bird Hunting', () => {
        const DOOGLE = 1573, FLUFFS = 'scripts/aio-quester.ts sweep fluffs';
        const view = { skills: {} as Record<string, number>, completeQuests: new Set<string>(), ownedCounts: new Map<number, number>() };
        const steps = planStages().flatMap(s => {
            const info = planRowInfo(s.id);
            return info && 'steps' in info.spec ? info.spec.steps.map((step, i) => ({ stage: s.id, i, text: step.text })) : [];
        });
        const fluffs = steps.findIndex(x => x.text === FLUFFS);
        const chompy = steps.findIndex(x => /^scripts\/aio-quester\.ts sweep chompybird\b/.test(x.text));
        expect(fluffs).toBeGreaterThanOrEqual(0);
        expect(chompy).toBeGreaterThanOrEqual(0);
        const host = steps[fluffs]!;
        const doogle = hostErrands(host.stage, view).find(e => e.id === DOOGLE && e.before === host.i);
        if (fluffs > chompy) {
            expect(doogle).toBeUndefined();
            return;
        }
        expect(doogle?.carry).toBe(true);
        expect(carryStep(FLUFFS, [doogle!])).toBe(`${FLUFFS} QUEST_SWEEP_CARRY=${DOOGLE}:1`);
    });
});

test('a step that keeps its item in the pack is no place for another errand', () => {
    const before = process.env[PLAN_ACCOUNT_ENV];
    process.env[PLAN_ACCOUNT_ENV] = 'HaggisNew';
    try {
        const free = planStages().find(s => planRowInfo(s.id)?.row === 'qp-free-late')!;
        const view = { skills: {} as Record<string, number>, completeQuests: new Set<string>(), ownedCounts: new Map<number, number>() };
        // The berries of Prince Ali Rescue: a log spawn lies 24 tiles from the bushes, and its bank trip took 65 ticks.
        expect(planErrandRows(free.id, view)[0]!.steps.filter(s => s.gives?.id === 1951)).toEqual([{ anchors: [], gives: { id: 1951, count: 1 } }]);
    } finally {
        if (before === undefined) delete process.env[PLAN_ACCOUNT_ENV];
        else process.env[PLAN_ACCOUNT_ENV] = before;
    }
});

test('the plan stacks swamp tar for Horror from the Deep and Troll Romance on the Lost City sweep', () => {
    const at = planStages().find(s => planRowInfo(s.id)?.row === 'qp-mid-skilling')!;
    const view = { skills: {} as Record<string, number>, completeQuests: new Set<string>(), ownedCounts: new Map<number, number>() };
    const steps = (planRowInfo(at.id)!.spec as { steps: { text: string }[] }).steps;
    const tar = hostErrands(at.id, view).find(e => e.id === TAR)!;
    expect(steps[tar.before]!.text).toBe('scripts/aio-quester.ts sweep zanaris');
    expect(tar.for.map(f => f.quest)).toEqual(['horror', 'trolllove']);
    expect(tar.gather).toBe(2);
    expect(tar.hostTiles).toBeLessThanOrEqual(24);
    expect(planErrandRows('no-such-stage', view)).toEqual([]);
    process.env.PLAN_ROW_ERRANDS = '0';
    try {
        expect(hostErrands(at.id, view)).toEqual([]);
    } finally {
        delete process.env.PLAN_ROW_ERRANDS;
    }
});

test('the molten glass that the Entrana row keeps leaves Horror from the Deep no sand errand', () => {
    const at = planStages().find(s => planRowInfo(s.id)?.row === 'qp-early-xp')!;
    const view = (crafting: number) => ({ skills: { Crafting: crafting } as Record<string, number>, completeQuests: new Set<string>(), ownedCounts: new Map<number, number>() });
    const SAND = 1783;
    // Live MoreHaggis plan-34 spent 290 ticks on the sand; plan-43 then left 1 glass and plan-47 took it from the bank.
    expect(hostErrands(at.id, view(102_757)).filter(e => e.id === SAND)).toEqual([]);
    // At Crafting 99 the glass row skips, so Horror from the Deep still asks for its own sand.
    expect(hostErrands(at.id, view(13_034_431)).filter(e => e.id === SAND).map(e => e.for.map(f => f.quest))).toEqual([['horror']]);
});
