import { describe, expect, test } from 'bun:test';
import { coldTripScope, type ColdTrip } from '../../packages/core/src/route-plan';
import { productionBankWalkFailure } from '../../packages/workers/src/bank-artisan/crafting-production';
import { cabbageSteps, contestedGiveUp, healStep, mealDeath, mealFlee, inPlaceBehindPrep, inPlaceResumeStepIndex, inPlaceStepOrder, journalAsked, observedAccountView, parseStatusView, playPastWaits, playWithShelf, shelfWait, stepDecision, withOfflineTrip } from './plan-row-live';
import { noteShelf } from '../../packages/core/src/shop-seen';
import { staffDetail } from '../../packages/workers/src/market/stock-staff';
import { OFFLINE_CONTESTED_MAX_RERUNS, parseWaitOffline, RESTOCK_MAX_RERUNS, shelfText, SHELF_LOOKS, shouldWaitOffline } from '../../packages/core/src/wait-offline';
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
    // The teleport out of Morytania stays with the last quest: a bank look from the mine walked 272 ticks to Canifis.
    const mine = steps.findIndex(s => /hauntedmine/.test(s.text));
    expect(steps[mine + 1]!.text).toBe('scripts/route/morytania-prep.ts exit');
    expect(inPlaceStepOrder(steps, mine).slice(mine - 2)).toEqual([mine, mine + 1, 0, 1, ...[...steps.keys()].slice(mine + 2)]);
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

    test('after a death with too little food it eats cabbages near the respawn tile', () => {
        const trout = (count: number) => [{ id: 333, name: 'Trout', count }];
        const steps = (count: number, at: number) => [`scripts/aio-skiller.ts foraging spawn 1965 ${count} HOLD=1 TICKS=600`, `scripts/eat-to-full.ts AT=${at} EAT=1965`];
        const view = (now: number, max: number, o: { bank?: object[]; pack?: number; at?: [number, number, number] } = {}) => {
            const [x, z, level] = o.at ?? [3221, 3218, 0];
            return parseStatusView({
                name: 'Iron', skills: [{ name: 'Hitpoints', level: max, currentLevel: now, xp: 1_000 }], pos: { x, z, level },
                inventory: Array.from({ length: o.pack ?? 0 }, () => ({ id: 1329, count: 1 })), ...(o.bank === undefined ? { bank: [] } : { bank: o.bank }),
            }, 'Iron')!;
        };
        // Half of the hitpoints and at least 20, but no more than all of them or the room of the pack.
        expect(cabbageSteps(view(1, 10))).toEqual(steps(9, 10));
        expect(cabbageSteps(view(1, 20))).toEqual(steps(19, 20));
        expect(cabbageSteps(view(1, 50))).toEqual(steps(24, 25));
        expect(cabbageSteps(view(1, 99, { pack: 4 }))).toEqual(steps(24, 25));
        expect(cabbageSteps(view(26, 99))).toEqual(steps(24, 50));
        expect(cabbageSteps(view(1, 50, { pack: 28 }))).toBeNull();
        // A walk rests for the last two.
        expect([view(8, 10), view(20, 50), view(28, 99)].map(cabbageSteps)).toEqual([null, null, null]);
        // 7 hitpoints for each trout.
        expect(cabbageSteps(view(1, 50, { bank: trout(1) }))).toEqual(steps(24, 25));
        expect(cabbageSteps(view(1, 50, { bank: trout(3) }))).toBeNull();
        // From Draynor's bank too, but not from a place that a later entry starts at: the Fight Arena, or a cellar.
        expect(cabbageSteps(view(1, 50, { at: [3092, 3243, 0] }))).toEqual(steps(24, 25));
        expect(cabbageSteps(view(1, 50, { at: [2617, 3166, 0] }))).toBeNull();
        expect(cabbageSteps(view(1, 50, { at: [3221, 3218, 1] }))).toBeNull();
        // The bank was not read: the meal step looks there first.
        expect(cabbageSteps({ ...view(1, 50), bankObserved: false })).toBeNull();
        expect(cabbageSteps({ ...view(1, 50), pos: undefined })).toBeNull();
        expect(cabbageSteps(null)).toBeNull();
    });

    test('an account that a lost connection left in the fight arena fights on, and a death there does not end its row', () => {
        const at = (x: number, z: number) => healStep({ ...status(4), pos: { x, z, level: 0 } });
        expect([at(2603, 3167), at(2600, 3142)]).toEqual([null, null]);
        expect(at(2617, 3172)).toBe('scripts/eat-to-full.ts AT=50 BANK=1');
        expect(mealDeath('scripts/eat-to-full.ts AT=8 BANK=1', 'RESULT fail died')).toBe(true);
        expect(mealDeath('scripts/eat-to-full.ts AT=8 BANK=1', 'RESULT fail no meal died=false')).toBe(false);
        expect(mealDeath('scripts/aio-quester.ts sweep arena', 'RESULT fail died')).toBe(false);
        // A flee on the way to the bank ends the login a few tiles on: the walk to the meals goes on from there.
        const fled = 'RESULT fail fled at low hitpoints: flee_guard id=95 at=2659,3580 ticks=5', walk = 'scripts/eat-to-full.ts AT=50 BANK=1';
        expect([1, 2, 3, 4].map(attempt => mealFlee(walk, fled, attempt))).toEqual([true, true, true, false]);
        expect([1, 3, 4].map(attempt => mealFlee('scripts/aio-skiller.ts foraging spawn 1965 24 HOLD=1 TICKS=600', fled, attempt))).toEqual([true, true, false]);
        expect(mealFlee('scripts/aio-skiller.ts foraging spawn 1939 1 TICKS=600', fled, 1)).toBe(false);
        expect(mealFlee(walk, 'RESULT fail no route', 1)).toBe(false);
        expect(mealFlee('scripts/aio-quester.ts sweep viking', fled, 1)).toBe(false);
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
    const ask = (result = fail, step: Parameters<typeof shelfWait>[1] = { text: 'scripts/route/crest-prep.ts' }, since = 900) => shelfWait('ThinShelf', step, result, since, SHELF_LOOKS);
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

test('the staff of fire of the alchemy row is bought at Zaff after the restock, in place of the walk to the Magic Guild', () => {
    noteShelf('NoStaff', { isOpen: true, title: "Zaff's Superior Staffs!", shopItems: [{ id: 1387, name: 'Staff of fire', count: 0 }, { id: 1381, name: 'Staff of air', count: 0 }] }, 1_000);
    const end = `RESULT fail stock-staff ${staffDetail({ ok: false, sold: { 847: 17 }, coins: 2_132, ticks: 68, empty: true })}  xp= at=3203,3433,0 ticks=68`;
    const wait = shelfWait('NoStaff', null, end, 900)!;
    expect(wait.buy).toBe('scripts/route/shelf-buy.ts SHELF_SHOP=zaffs-superior-staffs SHELF_ITEM=1387 SHELF_COUNT=1');
    expect(parseWaitOffline(wait.result)).toBe(1_002);
});

test('a contested step that still gains goes on past the cap of its reruns, and a dry one with no measured ticks ends there', async () => {
    const waits = async (progress: (play: number) => number) => {
        let plays = 0, n = 0;
        await playPastWaits({ account: 'Grove', rest: async () => { n++; return () => {}; },
            play: async () => { const has = progress(plays++); return has >= 5 ? 'RESULT ok' : `RESULT fail contested magic grove progress=${has} wait_offline=62`; } });
        return n;
    };
    expect(await waits(play => Math.floor(play / 20))).toBe(100);
    expect(await waits(() => 1)).toBe(OFFLINE_CONTESTED_MAX_RERUNS);
});

describe('a resource that other players hold', () => {
    const camped = 'RESULT fail rune-axe Error: runite: depleted after 0t wait_offline=2402 contested site=heroes-runite';
    const wayOut = 'When the site is free, give the job a new repair mark (--retry-repeat plan-39-rune-axe)';
    /** A row that is free at play `freeAt`. Each empty play is `online` ticks logged in, and each rest takes `rest` ticks, or what it was asked for. */
    const row = async (o: { freeAt?: number; online?: number; rest?: number; empty?: (play: number) => string }) => {
        let plays = 0, rested = 0;
        const waits: number[] = [], gaveUp: string[] = [];
        const result = await playPastWaits({
            account: 'Axe', rested: () => rested,
            play: async () => ++plays >= (o.freeAt ?? Infinity) ? 'RESULT ok rune-axe' : o.empty?.(plays) ?? camped,
            rest: async (_result, ticks) => { waits.push(ticks); rested += o.rest ?? ticks; return () => {}; },
            meter: () => () => o.online,
            gaveUp: (n, spent) => gaveUp.push(contestedGiveUp('plan-39-rune-axe', n, spent)),
        });
        return { result, waits, gaveUp };
    };

    test('a cheap row goes on when the 40th play finds one, with longer waits after the 36th', async () => {
        const { result, waits, gaveUp } = await row({ freeAt: 40, online: 2 });
        expect(result).toBe('RESULT ok rune-axe');
        expect(waits).toEqual([...Array(36).fill(2402), 3000, 3000, 3000]);
        expect(gaveUp).toEqual([]);
    });

    test('a day of cheap plays with no gain ends the row and names the way out', async () => {
        const { result, waits, gaveUp } = await row({ online: 2 });
        expect(result).toBe(camped);
        expect(waits).toHaveLength(80);
        expect(gaveUp).toEqual([`other players held the resource for 24.3 hours, 80 waits logged out, and the day of waits ended. ${wayOut}`]);
    });

    test('a row with dear plays ends when the later ones pass 500 ticks online', async () => {
        const { waits, gaveUp } = await row({ online: 260 });
        expect(waits).toHaveLength(38);
        expect(gaveUp[0]).toContain('38 waits logged out, and the later empty plays took 520 ticks online.');
        // Each gain starts the count again.
        const gains = await row({ online: 260, empty: play => `${camped} progress=${Math.min(play, 31)}` });
        expect(gains.waits).toHaveLength(30 + 38);
    });

    test('a row whose plays were not measured keeps the 36 waits', async () => {
        const { waits, gaveUp } = await row({});
        expect(waits).toHaveLength(OFFLINE_CONTESTED_MAX_RERUNS);
        expect(gaveUp[0]).toContain('and the ticks online of a play are not known.');
    });

    test('a rest counts with the time that it really took', async () => {
        // A spotter that wakes each login after 1,000 ticks: the day has 216 of those rests.
        expect((await row({ online: 2, rest: 1000 })).waits).toHaveLength(216);
        // A census that holds each login for 6,000 ticks.
        const held = await row({ online: 2, rest: 6000 });
        expect(held.waits).toHaveLength(36);
        expect(held.gaveUp[0]).toStartWith('other players held the resource for 24.0 hours, 36 waits');
    });

    test('a plain wait after the contested ones has its own count, once', async () => {
        const plain = (play: number) => `RESULT fail rune-axe Error: Doric is out, look ${play} wait_offline=50`;
        expect((await row({ online: 2, freeAt: 14, empty: play => play <= 10 ? camped : plain(play) })).result).toBe('RESULT ok rune-axe');
        const turns = await row({ online: 2, empty: play => play % 2 ? camped : plain(play) });
        expect(turns.waits.length).toBeLessThan(10);
    });
});

test('each shelf of a step has its own count of restock waits, and a shelf that comes again does not start a new one', async () => {
    const waits = async (shelfOf: (play: number) => string) => {
        let plays = 0, n = 0;
        await playPastWaits({ account: 'Cellar', rest: async () => { n++; return () => {}; },
            play: async () => `RESULT fail Lundail is short: ${shelfText(shelfOf(plays))} found ${plays++} (wait_restock=9000)` });
        return n;
    };
    expect(await waits(() => 'nature')).toBe(RESTOCK_MAX_RERUNS);
    // Eight looks for natures and then the laws: hosted run 52740753915 ended at 12 with one law short of the row.
    expect(await waits(play => play < 8 ? 'nature' : 'law')).toBe(8 + RESTOCK_MAX_RERUNS);
    expect(await waits(play => play % 2 ? 'nature' : 'law')).toBeLessThanOrEqual(2 * RESTOCK_MAX_RERUNS);
});

describe('a step that only an empty shelf ended', () => {
    const slayer = 'scripts/route/slayer-training.ts 99';
    const lack = 'RESULT fail Slayer Error: Slayer stock, cash or pack space short for 175: want 1 stock 0 price 432 coins 10273 pack 19';
    /** A world with one shelf. Each play of the step looks at it, and each wait can restock it. */
    const world = (o: { account: string; restockAfter?: number; counter?: boolean; fail?: string; see?: boolean; id?: number; name?: string }) => {
        const id = o.id ?? 175, name = o.name ?? 'Antipoison(3)', log: string[] = [];
        let count = 0, held = 0, waits = 0;
        const look = () => { if (o.see !== false) noteShelf(o.account, { isOpen: true, title: "Jiminua's Jungle Store.", shopItems: [{ id, name, count }] }); };
        const run = playPastWaits({
            account: o.account,
            play: playWithShelf({
                account: o.account, step: { text: slayer }, line: () => {},
                play: async () => { log.push('step'); look(); return held > 0 || count > 0 ? 'RESULT ok Slayer' : o.fail ?? lack; },
                buy: async () => {
                    log.push('buy');
                    if (o.counter === false) return 'RESULT fail shelf-buy no keeper of jiminuas-jungle-store at the counter';
                    look();
                    if (!count) return `RESULT fail shelf-buy bought 0 of 1 ${name}`;
                    held++;
                    return 'RESULT ok shelf-buy bought 1 of 1';
                },
            }),
            rest: async (_result, ticks) => { log.push(`wait ${ticks}`); if (++waits === (o.restockAfter ?? Infinity)) count = 1; return () => {}; },
        });
        return { run, log };
    };

    test('waits logged out for one restock, buys at the counter and plays the step again', async () => {
        const { run, log } = world({ account: 'ShelfBack', restockAfter: 1 });
        expect(await run).toBe('RESULT ok Slayer');
        expect(log).toEqual(['step', 'wait 152', 'buy', 'step']);
    });

    test('plays the step three times more at most when the counter is out of reach', async () => {
        const { run, log } = world({ account: 'ShelfFar', counter: false });
        expect(await run).toStartWith('RESULT fail jiminuas-jungle-store had no Antipoison(3) on 3 looks: ');
        expect(log.filter(l => l === 'step')).toHaveLength(4);
        expect(log.filter(l => l.startsWith('wait'))).toHaveLength(3);
    });

    test('ends after the looks at the counter', async () => {
        const { run, log } = world({ account: 'ShelfNever' });
        expect(await run).toStartWith('RESULT fail');
        expect(log.filter(l => l === 'step').length).toBeLessThanOrEqual(2);
        expect(log.filter(l => l.startsWith('wait')).length).toBeLessThanOrEqual(SHELF_LOOKS);
    });

    test('an item that no shelf shows or that no shop restocks fails at once', async () => {
        const nails = 'RESULT fail quest-sweep dragon missing 1539:12';
        for (const o of [{ account: 'NoShelf', see: false, fail: nails }, { account: 'NoSeller', id: 1539, name: 'Steel nails', fail: nails }]) {
            const { run, log } = world(o);
            expect(await run).toBe(nails);
            expect(log).toEqual(['step']);
        }
    });

    test('a step that asks for its own wait plays again three times while the shelf stays empty', async () => {
        const cake = 'RESULT fail stall-cakes Error: bought 0 of 1 Cake from 1 sellers wait_offline=809';
        const back = world({ account: 'OwnWait', id: 1891, name: 'Cake', fail: cake, restockAfter: 2 });
        expect(await back.run).toBe('RESULT ok Slayer');
        expect(back.log).toEqual(['step', 'wait 809', 'step', 'wait 809', 'step']);
        const never = world({ account: 'OwnNever', id: 1891, name: 'Cake', fail: cake });
        expect(await never.run).toBe(cake);
        expect(never.log.filter(l => l === 'step')).toHaveLength(4);
        // With no shelf behind it, the same result again ends the waits at once.
        const other = world({ account: 'OwnOther', see: false, fail: 'RESULT fail no ore wait_offline=60' });
        await other.run;
        expect(other.log).toEqual(['step', 'wait 60', 'step']);
    });
});
