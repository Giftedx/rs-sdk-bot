// Unit tests for the pure Runecraft craft cycle, Nature helper plan, and bench registration.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { entryLines } from '../../core/src/word-search';
import { xpForLevel } from '../../core/src/xp-curve';
import {
    craftOrderFromMessages,
    EMPTY_CRAFT_CYCLE_MEMORY,
    NATURE_DEFAULT_HELPERS,
    parseNatureRunecraftFlags,
    planNatureRunecraft,
    stepCraftCycle,
    type CraftAccountState,
    type CraftCycleMemory,
    type CraftHelperState,
    type CraftPacket,
} from '../src/runecraft/carrier-trade';

interface FakeHelperConfig {
    name: string;
    essence: number;
    refuseOpen?: boolean;
}

function runCraftCycleFake(opts: {
    order: 'helper-first' | 'account-first' | ((tick: number) => 'helper-first' | 'account-first');
    helpers: readonly FakeHelperConfig[];
    craftsWanted: number;
    maxTicks?: number;
    levelUpAfterCraft?: boolean;
    startEssence?: number;
}) {
    const altar = { id: 2486, x: 2399, z: 4840 };
    const accName = 'Spec';
    let accEss = opts.startEssence ?? 28;
    let accRunes = 0;
    let delayed = false;
    let delayedUntil = -1;
    let dialogOpen = false;
    let pendingLevelUp = false;

    const helpers = opts.helpers.map((h, i) => ({
        name: h.name,
        index: i + 1,
        essence: h.essence,
        refuseOpen: !!h.refuseOpen,
    }));

    type OpenTrade = {
        helper: (typeof helpers)[number];
        screen: 'offer' | 'confirm';
        offerEss: number;
        accAccepted: boolean;
        helperAccepted: boolean;
    };
    let trade = null as OpenTrade | null;
    const reqTarget = new Map<string, string>();
    const pendingOp = new Map<string, { type: 'trade'; target: string } | { type: 'altar' }>();

    const craftTicks: number[] = [];
    const droppedTicks: number[] = [];
    const helperTouchCount = new Map<string, number>();
    let tradeDeclines = 0;
    let memory: CraftCycleMemory = EMPTY_CRAFT_CYCLE_MEMORY;

    const closeTrade = () => {
        if (!trade) return;
        trade.helper.essence += trade.offerEss;
        trade = null;
    };

    const busy = (name: string) => {
        if (name === accName) return delayed || dialogOpen || trade !== null;
        return trade !== null && trade.helper.name === name;
    };

    const decodePacket = (actor: string, pkt: CraftPacket, tick: number) => {
        if (actor === accName && delayed) return;
        if (pkt.type === 'dropItem') {
            if (actor === accName) {
                dialogOpen = false;
                if (accRunes > 0) {
                    accRunes = 0;
                    droppedTicks.push(tick);
                }
            }
            return;
        }
        if (pkt.type === 'closeModal') {
            if (actor === accName) dialogOpen = false;
            if (trade && (actor === accName || trade.helper.name === actor)) closeTrade();
            return;
        }
        if (pkt.type === 'interactPlayer') {
            if (actor === accName) dialogOpen = false;
            if (trade && (actor === accName || trade.helper.name === actor)) closeTrade();
            const target = actor === accName ? helpers.find(h => h.index === pkt.playerIndex)?.name : accName;
            if (target) pendingOp.set(actor, { type: 'trade', target });
            return;
        }
        if (pkt.type === 'interactLoc') {
            if (actor === accName) {
                dialogOpen = false;
                if (trade) closeTrade();
                pendingOp.set(actor, { type: 'altar' });
            }
            return;
        }
        if (!trade || (actor !== accName && trade.helper.name !== actor)) return;
        if (pkt.type === 'clickComponentWithOption' && pkt.componentId === 3322 && actor === trade.helper.name && trade.screen === 'offer') {
            trade.offerEss += trade.helper.essence;
            trade.helper.essence = 0;
            trade.accAccepted = false;
            trade.helperAccepted = false;
            return;
        }
        if (pkt.type === 'clickComponent' && pkt.componentId === 3420 && trade.screen === 'offer') {
            if (actor === accName) trade.accAccepted = true;
            else trade.helperAccepted = true;
            if (trade.accAccepted && trade.helperAccepted) {
                const usedSlots = accEss + (accRunes > 0 ? 1 : 0);
                if (usedSlots + trade.offerEss > 28) {
                    tradeDeclines++;
                    closeTrade();
                } else {
                    trade.screen = 'confirm';
                    trade.accAccepted = false;
                    trade.helperAccepted = false;
                }
            }
            return;
        }
        if (pkt.type === 'clickComponent' && pkt.componentId === 3546 && trade.screen === 'confirm') {
            if (actor === accName) trade.accAccepted = true;
            else trade.helperAccepted = true;
            if (trade.accAccepted && trade.helperAccepted) {
                accEss += trade.offerEss;
                trade.offerEss = 0;
                trade = null;
                reqTarget.clear();
            }
        }
    };

    const runPlayerPhase = (actor: string, tick: number) => {
        if (actor === accName && delayed && tick >= delayedUntil) {
            delayed = false;
            if (pendingLevelUp) {
                dialogOpen = true;
                pendingLevelUp = false;
            }
        }
        const op = pendingOp.get(actor);
        pendingOp.delete(actor);
        if (!op) return;
        if (op.type === 'altar' && actor === accName) {
            if (accEss > 0) {
                accRunes += accEss;
                accEss = 0;
                delayed = true;
                delayedUntil = tick + 4;
                if (opts.levelUpAfterCraft) pendingLevelUp = true;
                craftTicks.push(tick);
            }
            return;
        }
        if (op.type === 'trade') {
            if (busy(op.target)) return;
            const hObj = helpers.find(h => h.name === (actor === accName ? op.target : actor));
            if (hObj?.refuseOpen) return;
            if (reqTarget.get(op.target) === actor && hObj) {
                reqTarget.delete(actor);
                reqTarget.delete(op.target);
                trade = { helper: hObj, screen: 'offer', offerEss: 0, accAccepted: false, helperAccepted: false };
            } else {
                reqTarget.set(actor, op.target);
            }
        }
    };

    const maxTicks = opts.maxTicks ?? 100;
    for (let tick = 0; tick < maxTicks && craftTicks.length < opts.craftsWanted; tick++) {
        const accountState: CraftAccountState = {
            name: accName,
            delayed,
            dialogOpen,
            essenceCount: accEss,
            dropRuneSlot: accRunes > 0 ? 0 : null,
            trade: trade
                ? {
                    isOpen: true,
                    screen: trade.screen,
                    partner: trade.helper.name,
                    myAccepted: trade.accAccepted,
                    partnerAccepted: trade.helperAccepted,
                    myOfferEssence: 0,
                    theirOfferEssence: trade.offerEss,
                }
                : { isOpen: false, screen: null, partner: null, myAccepted: false, partnerAccepted: false, myOfferEssence: 0, theirOfferEssence: 0 },
            altar,
        };
        const helperStates: CraftHelperState[] = helpers.map(h => {
            const myTrade = trade && trade.helper.name === h.name ? trade : null;
            return {
                name: h.name,
                playerIndex: h.index,
                accountPlayerIndex: 0,
                ready: true,
                essenceCount: h.essence,
                essenceSlot: h.essence > 0 ? 0 : null,
                trade: myTrade
                    ? {
                        isOpen: true,
                        screen: myTrade.screen,
                        partner: accName,
                        myAccepted: myTrade.helperAccepted,
                        partnerAccepted: myTrade.accAccepted,
                        myOfferEssence: myTrade.offerEss,
                        theirOfferEssence: 0,
                    }
                    : { isOpen: false, screen: null, partner: null, myAccepted: false, partnerAccepted: false, myOfferEssence: 0, theirOfferEssence: 0 },
            };
        });

        const res = stepCraftCycle(tick, accountState, helperStates, memory, { minEssence: 28 });
        memory = res.next;
        for (const p of res.packets) {
            if (p.actor !== accName) helperTouchCount.set(p.actor, (helperTouchCount.get(p.actor) ?? 0) + 1);
        }

        const dir = typeof opts.order === 'function' ? opts.order(tick) : opts.order;
        const actors = dir === 'helper-first' ? [...helpers.map(h => h.name), accName] : [accName, ...helpers.map(h => h.name)];

        // Server Phase 1: processClientsIn (in playerLoop order)
        for (const actor of actors) {
            for (const p of res.packets) {
                if (p.actor === actor) decodePacket(actor, p, tick);
            }
        }
        // Server Phase 2: processPlayers (in playerLoop order)
        for (const actor of actors) {
            runPlayerPhase(actor, tick);
        }
    }

    return { craftTicks, droppedTicks, helperTouchCount, tradeDeclines };
}

test('stepCraftCycle crafts every 7 ticks in helper-first order and drops finished runes on the trade request tick', () => {
    for (const levelUpAfterCraft of [false, true]) {
        const res = runCraftCycleFake({
            order: 'helper-first',
            helpers: [
                { name: 'H1', essence: 28 },
                { name: 'H2', essence: 28 },
                { name: 'H3', essence: 28 },
                { name: 'H4', essence: 28 },
            ],
            craftsWanted: 5,
            levelUpAfterCraft,
        });
        expect(res.craftTicks).toEqual([0, 7, 14, 21, 28]);
        expect(res.droppedTicks).toEqual([5, 12, 19, 26]);
        expect(res.tradeDeclines).toBe(0);
    }
});

test('stepCraftCycle crafts every 8 ticks in account-first order', () => {
    const res = runCraftCycleFake({
        order: 'account-first',
        helpers: [
            { name: 'H1', essence: 28 },
            { name: 'H2', essence: 28 },
            { name: 'H3', essence: 28 },
            { name: 'H4', essence: 28 },
        ],
        craftsWanted: 5,
        levelUpAfterCraft: true,
    });
    expect(res.craftTicks).toEqual([0, 8, 16, 24, 32]);
    expect(res.droppedTicks).toEqual([5, 13, 21, 29]);
    expect(res.tradeDeclines).toBe(0);
});

test('craftOrderFromMessages reads the newest answer to the trade request', () => {
    expect(craftOrderFromMessages([{ text: 'Spec is busy at the moment.' }])).toBe('before');
    expect(craftOrderFromMessages([{ text: 'Spec is busy at the moment.' }, { text: 'Sending trade offer...' }])).toBe('after');
    expect(craftOrderFromMessages([{ text: 'Accepted trade.' }])).toBeNull();
});

test('the account clicks the altar while the client of the helper still shows the tick before', () => {
    const altar = { id: 2486, x: 2399, z: 4840 };
    const offer = { isOpen: true, screen: 'offer', partner: 'Spec', myAccepted: true, partnerAccepted: false, myOfferEssence: 28, theirOfferEssence: 0 } as const;
    const helper: CraftHelperState = { name: 'Helper', playerIndex: 2, accountPlayerIndex: 1, ready: true, essenceCount: 0, essenceSlot: null, trade: offer };
    const account: CraftAccountState = { name: 'Spec', delayed: false, dialogOpen: false, essenceCount: 0, dropRuneSlot: null, altar,
        trade: { ...offer, screen: 'confirm', partner: 'Helper', myOfferEssence: 0, theirOfferEssence: 28 } };
    const clicks = (a: CraftAccountState) => stepCraftCycle(7, a, [helper]).packets.filter(p => p.actor === 'Spec').map(p => p.type);
    expect(clicks(account)).toEqual(['interactLoc']);
    expect(clicks({ ...account, essenceCount: 28, trade: { ...offer, isOpen: false } })).toEqual(['interactLoc']);
});

test('stepCraftCycle skips a helper without essence', () => {
    const res = runCraftCycleFake({
        order: 'helper-first',
        helpers: [
            { name: 'Empty', essence: 0 },
            { name: 'Ready', essence: 28 },
        ],
        craftsWanted: 2,
    });
    expect(res.craftTicks).toEqual([0, 7]);
    expect(res.helperTouchCount.get('Empty') ?? 0).toBe(0);
    expect(res.helperTouchCount.get('Ready')).toBeGreaterThan(0);

    // Delayed tick emits no packets and releases any prior active helper claim.
    const delayedRes = stepCraftCycle(
        8,
        {
            name: 'Spec',
            delayed: true,
            dialogOpen: false,
            essenceCount: 0,
            dropRuneSlot: 0,
            trade: { isOpen: false, screen: null, partner: null, myAccepted: false, partnerAccepted: false, myOfferEssence: 0, theirOfferEssence: 0 },
            altar: { id: 2486, x: 2399, z: 4840 },
        },
        [],
        { activeHelper: 'Ready', requestSentTick: 5, skippedUntil: {}, earlyCraftTick: 7 },
    );
    expect(delayedRes.packets).toEqual([]);
    expect(delayedRes.next.activeHelper).toBeNull();
    expect(delayedRes.next.earlyCraftTick).toBeNull();
});

test('stepCraftCycle advances to the next helper when a trade does not open within 3 ticks', () => {
    const res = runCraftCycleFake({
        order: 'helper-first',
        helpers: [
            { name: 'Stuck', essence: 28, refuseOpen: true },
            { name: 'Backup', essence: 28 },
        ],
        craftsWanted: 2,
    });
    // Craft 1 at tick 0 -> delay clears tick 4 -> Stuck tried at ticks 5, 6, 7 -> tick 8 switches to Backup -> craft 2 at tick 10.
    expect(res.craftTicks).toEqual([0, 10]);
    expect(res.helperTouchCount.get('Stuck')).toBe(3);
    expect(res.helperTouchCount.get('Backup')).toBeGreaterThan(0);
});

test('stepCraftCycle recovers cleanly if player processing order flips on confirm tick', () => {
    const res = runCraftCycleFake({
        order: tick => (tick === 7 ? 'account-first' : 'helper-first'),
        helpers: [{ name: 'H1', essence: 28 }],
        craftsWanted: 2,
    });
    expect(res.craftTicks).toHaveLength(2);
    expect(res.craftTicks[1]!).toBeGreaterThan(7);
});

test('planNatureRunecraft and flag parsing distinguish full starter packs from returning carriers', () => {
    const full = planNatureRunecraft({ helperCount: NATURE_DEFAULT_HELPERS });
    expect(full.airCrafts).toBe(7);
    expect(full.airPacks).toBe(6);
    expect(full.refillMethod).toBe('trade');
    expect(full.airHelpers).toBe(7);
    expect(full.natureFeeders).toBe(23);
    expect(full.helperCount).toBe(35);
    expect(full.openingPacks).toBe(2);
    expect(full.feederPacks).toBe(172);
    expect(full.naturePacks).toBe(174);
    expect(full.totalPacks).toBe(180);
    expect(full.totalEssence).toBe(4537);
    const air = full.airStarterEssence + full.airPacks * full.airPackSize;
    const xp = air * 125 + (full.openingPacks * 28 + full.feederPacks * 25) * 225;
    expect(air * 125).toBeGreaterThanOrEqual(xpForLevel(44));
    expect(xp).toBe(1002725);
    expect(xp - 25 * 225).toBeLessThan(xpForLevel(99));
    expect(full.natureFeedersZeroWait).toBe(22);
    expect(full.minTotalHelpersZeroWait).toBe(34);
    expect(full.zeroWait).toBe(true);
    expect(planNatureRunecraft({ helperCount: 33 }).zeroWait).toBe(false);
    expect(full.fullPackFloorTicks).toBeLessThan(1357);
    expect(full.phaseTicks.totalGood).toBe(1478);
    expect(planNatureRunecraft({ target: 44 }).naturePacks).toBe(0);

    const small = planNatureRunecraft({ helperCount: 12 });
    expect(small.zeroWait).toBe(false);
    expect(small.fixedSupportHelpers + small.airHelpers + small.natureStandingHelpers + small.natureFeeders).toBe(12);

    expect(parseNatureRunecraftFlags(['--nature', 'RcSpec', '--helpers=18', 'CAP=1500'])).toEqual({
        nature: true,
        helperCountOpt: 18,
        rest: ['RcSpec', 'CAP=1500'],
    });
    expect(parseNatureRunecraftFlags(['RcSpec', 'CAP=2300'])).toEqual({
        nature: false,
        helperCountOpt: undefined,
        rest: ['RcSpec', 'CAP=2300'],
    });
    expect(() => parseNatureRunecraftFlags(['--nature', '--helpers=0'])).toThrow(/invalid --helpers/);
});

test('bench manifest registers extra:runecraft-specialist-nature next to skiller:runecraft:specialist and matches bench --list runecraft', () => {
    const src = readFileSync(resolve(import.meta.dir, '../../../scripts/measure/specialist-fast-skills-cases.ts'), 'utf8');
    const keys = [...src.matchAll(/key:\s*'([^']+)'/g)].map(m => m[1]!);
    expect(new Set(keys).size).toBe(keys.length);
    const bodyIdx = keys.indexOf('skiller:runecraft:specialist');
    const natureIdx = keys.indexOf('extra:runecraft-specialist-nature');
    expect(bodyIdx).toBeGreaterThanOrEqual(0);
    expect(natureIdx).toBe(bodyIdx + 1);
    const listed = entryLines(
        'case',
        keys.map(name => ({ name, more: 'scripts/runecraft-specialist.ts --nature' })),
        ['runecraft'],
        "bun run bench '^<key>$'",
    );
    expect(listed.some(l => l.includes('skiller:runecraft:specialist'))).toBe(true);
    expect(listed.some(l => l.includes('extra:runecraft-specialist-nature'))).toBe(true);
});
