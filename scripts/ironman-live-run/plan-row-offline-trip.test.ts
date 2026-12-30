import { describe, expect, test } from 'bun:test';
import { coldTripScope, type ColdTrip } from '../../packages/core/src/route-plan';
import { productionBankWalkFailure } from '../../packages/workers/src/bank-artisan/crafting-production';
import { healStep, mealDeath, inPlaceBehindPrep, inPlaceResumeStepIndex, inPlaceStepOrder, journalAsked, observedAccountView, parseStatusView, shelfWait, stepDecision, withOfflineTrip } from './plan-row-live';
import { noteShelf } from '../../packages/core/src/shop-seen';
import { parseWaitOffline, SHELF_LOOKS, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { planRowInfo, planStageForRow, type RowSpec } from './plan-stages';
import { STEP_RELEASE_HOLD, stepReleaseHold } from './session-plan';

// Live IronKilt plan-45: a 35-tile walk to Varrock West bank timed out at the 2 s live wait, and the production step
// failed with only "production bank unavailable". The offline trip retry never ran.
test('a production bank walk timeout plans the walk offline and runs the step again', async () => {
    const failure = productionBankWalkFailure({ ok: false, detail: 'route-service timeout (2002 ms)' });
    expect(failure).toBe('production bank unavailable: route-service timeout (2002 ms)');
    const trip: ColdTrip = { key: '3175,3475,0,3185,3440,0', prepare: async () => 'ok' };
    let runs = 0, logouts = 0;
    const result = await withOfflineTrip(async () => {
        runs++;
        if (runs > 1) return 'RESULT ok made=1';
        coldTripScope.getStore()!.trip = trip;
        return `RESULT fail {"ok":false,"recipe":"cut-bow:unstrung_magic_shortbow","failure":"Error: ${failure}"}`;
    }, async () => { logouts++; return true; }, () => {});
    expect(result).toBe('RESULT ok made=1');
    expect(runs).toBe(2);
    expect(logouts).toBe(1);
});

test('a walk failure with no detail keeps the plain text', () => {
    expect(productionBankWalkFailure(undefined)).toBe('production bank unavailable: no bank nearby');
    expect(productionBankWalkFailure({ ok: false })).toBe('production bank unavailable');
});

test('inPlaceResumeStepIndex skips pre-quest prep steps when resuming Dragon Slayer inside Elvarg lair', () => {
    const steps = [
        { text: 'scripts/route/steel-nails.ts 12 -- QUEST=dragon MITHRIL_AXE=1 ADAMANT_AXE=1', quest: 'Dragon Slayer' },
        { text: 'scripts/route/stall-cakes.ts 15', quest: 'Dragon Slayer' },
        { text: 'scripts/aio-quester.ts sweep dragon', quest: 'Dragon Slayer' },
    ];
    const hasShield = (id: number) => (id === 1540 ? 1 : 0);
    const noShield = () => 0;
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(2);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 3191, z: 3362, level: 0 }, held: hasShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 90, { here: { x: 2853, z: 9636, level: 0 }, held: noShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, 'dragon', 80, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(-1);
    expect(inPlaceResumeStepIndex(steps, undefined, 90, { here: { x: 2853, z: 9636, level: 0 }, held: hasShield })).toBe(-1);
});

test('offline wait release reload bypasses code-only pin via null drift', () => {
    expect(stepReleaseHold('old-sha', 'new-sha', [])).toBeNull();
    expect(stepReleaseHold('old-sha', 'new-sha', null)).toBe(STEP_RELEASE_HOLD);
});

const rowSteps = (row: string) => (planRowInfo(planStageForRow(row)!.id)!.spec as Extract<RowSpec, { steps: unknown }>).steps;

test('a started Morytania quest goes on in place before the supply step of the row', () => {
    const steps = rowSteps('qp-morytania-chain');
    const mortton = steps.findIndex(s => s.text.endsWith('sweep mortton'));
    const base = parseStatusView({ name: 'Iron', bank: [] }, 'Iron')!;
    const view = { ...base, completeQuests: new Set(['priest in peril', 'nature spirit']), startedQuests: new Set(['shades of mortton']) };
    expect(inPlaceBehindPrep(steps, view)).toBe('mortton');
    expect(inPlaceBehindPrep(steps, { ...view, startedQuests: new Set() })).toBeUndefined();
    expect(inPlaceBehindPrep(rowSteps('qp-troll-chain'), view)).toBeUndefined();
    const order = inPlaceStepOrder(steps, mortton);
    // The law visit (0) and the supply step (1) come after the quest in hand.
    expect(order.slice(0, mortton + 1)).toEqual([...steps.keys()].slice(2, mortton + 1).concat(0, 1));
    expect([...order].sort((a, b) => a - b)).toEqual([...steps.keys()]);
    expect(inPlaceStepOrder(steps, -1)).toEqual([...steps.keys()]);
});

// Live NotHaggis plan-51-watchtower: a stop at the lever (journal stage 10), and the next attempt bought arrows (234 ticks)
// and killed a blue dragon (592 ticks) for the bone that Toban had taken.
test('a prep step does not run again when the journal shows that the quest took its item', () => {
    const steps = rowSteps('watchtower'), prep = steps.slice(0, 4);
    const view = parseStatusView({ name: 'Iron', bank: [], quests: [{ name: 'Watch Tower', state: 'started' }] }, 'Iron')!;
    const at = (stage: number) => ({ ...view, questStages: new Map([['watch tower', stage]]) });
    const runs = (v: typeof view) => prep.map(s => stepDecision(s, v).run);
    // No stage read, or Toban still waits for the bone: a missing item costs more than a second prep.
    expect(runs(view)).toEqual([true, true, true, true]);
    expect(runs(at(2))).toEqual([true, true, true, true]);
    expect(runs(at(3))).toEqual([false, false, false, false]);
    expect(runs(at(10))).toEqual([false, false, false, false]);
    expect(stepDecision(prep[0]!, at(10)).why).toBe('Watch Tower took item 536 before journal stage 10');
    // At stage 2 Toban's relic part shows that he has the bone.
    expect(runs({ ...at(2), ownedIds: new Set([2375]) })).toEqual([false, false, false, false]);
    expect(steps.slice(4).map(s => stepDecision(s, at(10)).run)).toEqual([true, true]);
});

test('the journal is read only for a started quest that takes the item of the step', () => {
    const quest = (name: string, state: string) => parseStatusView({ name: 'Iron', bank: [], quests: [{ name, state }] }, 'Iron')!;
    const arrows = rowSteps('watchtower')[0]!;
    expect(journalAsked(arrows, quest('Watch Tower', 'started'))?.key).toBe('itwatchtower');
    expect(journalAsked(arrows, quest('Watch Tower', 'notstarted'))).toBeUndefined();
    expect(journalAsked(arrows, null)).toBeUndefined();
    // Dragon Slayer takes nails and planks, not the food of this step: the read would only cost ticks.
    const cakes = rowSteps('dragon-slayer').find(s => s.text.includes('stall-cakes'))!;
    expect(cakes.skipIfOwnedIds?.length).toBeGreaterThan(0);
    expect(journalAsked(cakes, quest('Dragon Slayer', 'started'))).toBeUndefined();
});

test('a kit step runs again until the journal shows that the quest took each of its items', () => {
    const [wire, bar, thread] = rowSteps('qp-fenkenstrain');
    const view = parseStatusView({ name: 'Iron', bank: [], quests: [{ name: 'Creature of Fenkenstrain', state: 'started' }] }, 'Iron')!;
    const runs = (stage: number) => [wire!, bar!, thread!].map(s => stepDecision(s, { ...view, questStages: new Map([['creature of fenkenstrain', stage]]) }).run);
    expect(runs(2)).toEqual([true, true, true]);
    expect(runs(3)).toEqual([true, true, false]);
    expect(runs(4)).toEqual([false, false, false]);
});

describe('healStep', () => {
    const status = (now: number, bank?: object[]) => parseStatusView({ name: 'Iron', skills: [{ name: 'Hitpoints', level: 99, currentLevel: now, xp: 1_000_000 }], inventory: [], ...(bank ? { bank } : {}) }, 'Iron')!;

    test('an account that a player killed eats at a bank before its row', () => {
        expect(healStep(status(1))).toBe('scripts/eat-to-full.ts AT=50 BANK=1');
        expect(healStep(status(25))).toBe('scripts/eat-to-full.ts AT=50 BANK=1');
    });

    test('an account that a lost connection left in the fight arena fights on, and a death there does not end its row', () => {
        const at = (x: number, z: number) => healStep({ ...status(4), pos: { x, z, level: 0 } });
        expect([at(2603, 3167), at(2600, 3142)]).toEqual([null, null]);
        expect(at(2617, 3172)).toBe('scripts/eat-to-full.ts AT=50 BANK=1');
        expect(mealDeath('scripts/eat-to-full.ts AT=8 BANK=1', 'RESULT fail died')).toBe(true);
        expect(mealDeath('scripts/eat-to-full.ts AT=8 BANK=1', 'RESULT fail no meal died=false')).toBe(false);
        expect(mealDeath('scripts/aio-quester.ts sweep arena', 'RESULT fail died')).toBe(false);
    });

    test('no meal above a quarter of the hitpoints, and none with no reading', () => {
        expect(healStep(status(26))).toBeNull();
        expect(healStep(parseStatusView({ name: 'Iron' }, 'Iron'))).toBeNull();
        expect(healStep(null)).toBeNull();
    });

    test('the session reading replaces the one of the status file', () => {
        expect(healStep(observedAccountView(status(99), status(1, [])))).toBeNull();
        expect(healStep(observedAccountView(status(1), status(99, [])))).not.toBeNull();
    });
});

test('a needed item that a shelf ran out of is bought at the same counter after a logged-out restock, 12 looks at most', () => {
    noteShelf('ThinShelf', { isOpen: true, title: "Jiminua's Jungle Store.", shopItems: [{ id: 175, name: 'Antipoison(3)', count: 0 }] }, 1_000);
    const fail = 'RESULT fail crest-prep Jiminua sold 1 antipoison too few  xp=magic=1 died=false msgs=You pay the 30 coins...';
    const ask = (result = fail, step: Parameters<typeof shelfWait>[1] = { text: 'scripts/route/crest-prep.ts' }, since = 900) => shelfWait('ThinShelf', step, result, since);
    const first = ask()!;
    expect(first.buy).toBe('scripts/route/shelf-buy.ts SHELF_SHOP=jiminuas-jungle-store SHELF_ITEM=175 SHELF_COUNT=1');
    expect(parseWaitOffline(first.result)).toBe(152);
    expect(shouldWaitOffline(first.result, SHELF_LOOKS - 1)).toBe(152);
    // A useful item, short coins, a death, an own wait and a shelf of an earlier step ask for nothing.
    expect(ask(fail, { text: 'x', tries: 1 })).toBeNull();
    for (const other of ['RESULT ok', 'RESULT fail no antipoison, missing 995:966', 'RESULT fail no antipoison  xp= died=true', 'RESULT fail no antipoison wait_offline=60']) expect(ask(other)).toBeNull();
    expect(ask(fail, null, 1_001)).toBeNull();
    for (let i = 2; i <= SHELF_LOOKS; i++) expect(ask()!.result).toContain(`look=${i}/${SHELF_LOOKS}`);
    expect(ask()).toMatchObject({ buy: null, result: expect.stringMatching(/^RESULT fail jiminuas-jungle-store had no Antipoison\(3\) on 12 looks: crest-prep/) });
});
