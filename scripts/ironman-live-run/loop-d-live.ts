// Strict Ironman live run, skill loop D (stage module for run-module.ts): trains Runecraft to 99 after the quest
// sweeps.

import { waitTicks } from '../../packages/core/src/ticks';
import { componentId } from '../../packages/core/src/logout';
import { tryDirectBankOpen } from '../../packages/workers/src/bank-artisan/burst';
import { runEssenceGatherer } from '../../packages/workers/src/gather/mining';
import { RING_OF_DUELING_IDS } from '../../packages/workers/src/runecraft/altars';
import { runRuneBankCraft } from '../../packages/workers/src/runecraft/bank-craft';
import type { QuestCtx } from '../ironman-live-test/audit-helpers';
import { assertSweep15Start, XP_99, xpPerHour } from './loop-a-live';
import type { RunnerContext } from '../ironman-live-test/runner';
import {
    DUELING_IDS,
    batchProcess5PerTick,
    bestOwnedPickaxeId,
    craftSpareTeleportJewellery,
    createOwnKillLootGuard,
    ensureBestPickaxe,
    ensureTransportWarchest,
    fastKillAndLoot,
    pickaxeTierById,
    PLAIN_FOOD_IDS,
    rechargeGloriesAtHeroes,
    safeEscapeCombat,
    safeFailQuest,
    safeTeleWithStaff,
    smartTravel,
    walkWithWeave,
} from './live-safety';

const ID = {
    runePick: 1275,
    runeEss: 1436,
    airTalisman: 1438,
    fireTalisman: 1442,
    bodyTalisman: 1446,
    lawTalisman: 1458,
    airRune: 556,
    waterRune: 555,
    lawRune: 563,
    bodyRune: 559,
    fireRune: 554,
    staffOfAir: 1381,
    staffOfWater: 1383,
    staffOfEarth: 1385,
    staffOfFire: 1387,
    natureRune: 561,
    headlessArrow: 53,
    adamantTips: 43,
};

const D4_MELEE_WEAPONS = [1305, 1434, 1333, 1319, 1303, 1215, 35];
const D4_ARMOR_SLOTS: ReadonlyArray<readonly number[]> = [
    [1540],
    [3751, 1163, 1165],
    [1127, 1113, 2499, 1125],
    [1079, 2493, 1077],
];
const D4_FOOD_IDS = [385, 373, 379, 329, 333, 3144];

const DUELING_RINGS = [...DUELING_IDS];
const CW_BANK = { x: 2443, z: 3083 };

const VARROCK_EAST_BANK = { x: 3253, z: 3420 };
const AIR_RUINS = { x: 2983, z: 3288 };
const FALADOR_EAST_BANK = { x: 3013, z: 3355 };
const EDGEVILLE_BANK = { x: 3094, z: 3491 };
const YANILLE_BANK = { x: 2613, z: 3092 };
const FALADOR_WEST_BANK = { x: 2946, z: 3368 };
const PORT_SARIM_MONK = { x: 3047, z: 3235 };
const LAW_RUINS = { x: 2858, z: 3378 };

async function clearModals(q: QuestCtx): Promise<void> {
    for (let i = 0; i < 6; i++) {
        const st = q.st();
        if (!st?.dialog?.isOpen && !st?.modalOpen && !st?.interface?.isOpen) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await waitTicks(q.s, 1);
    }
}

async function walkTo(q: QuestCtx, x: number, z: number, tol = 2): Promise<void> {
    if (q.cheb(x, z) <= tol) return;
    await clearModals(q);
    await q.walk(`walk ${x},${z}`, [{ x, z, tol }]);
}

async function enterAltar(q: QuestCtx, talismanId: number, ruinsPattern: RegExp): Promise<void> {
    for (let i = 0; i < 15; i++) {
        if ((q.pos()?.worldZ ?? 0) > 4500) return;
        const ruins = q.findLoc(l => ruinsPattern.test(l.name) || l.id === 2452 || l.id === 2456 || l.id === 2457 || l.id === 2459);
        const tal = q.inv().find((x: any) => x.id === talismanId);
        if (ruins && tal) {
            await q.s.direct({ type: 'useItemOnLoc', itemSlot: tal.slot, x: ruins.x, z: ruins.z, locId: ruins.id, reason: 'SDK' });
            if (await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 4500, 10)) return;
        } else {
            await waitTicks(q.s, 1);
        }
    }
    throw new Error(`Failed entering altar with talisman ${talismanId}`);
}

// Body with a Falador Teleport home: bank at Falador west, walk 136 tiles to the ruins, craft, teleport (1 law, 3 air,
// staff of water worn), walk 26 tiles to the bank. Paths from the collision map (body-tele-path.ts): the Edgeville loop
// walks 116 tiles each way. Laws and airs ride in the pack, so a trip carries 25 essence.
const FALADOR_TELE_LANDING = { x: 2965, z: 3378 };
// West side of the 3x3 Body ruins (3052-3054, 3444-3446): 131 tiles from the Falador west bank against 136 to the
// south side (3053,3443) the loop reached through 3053,3440 (collision map, ruins-walk-path.ts).
const BODY_RUINS_NEAR = { x: 3051, z: 3446 };
async function bodyFaladorLoop(q: QuestCtx, helpers: any): Promise<{ trips: number; ticks: number; stop: string }> {
    const t0 = q.T();
    let trips = 0;
    const teleComp = componentId('magic:falador_teleport');
    await smartTravel(q, 'to falador west bank body loop', FALADOR_WEST_BANK);
    await helpers.openBankChecked(q);
    await helpers.depositAllExceptIds(q, new Set());
    if (!(q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfWater)) {
        await helpers.withdrawIds(q, [{ id: ID.staffOfWater, amount: 1 }]);
        await helpers.closeBankChecked(q);
        await helpers.equipById(q, ID.staffOfWater);
        await helpers.openBankChecked(q);
    }
    const laws = bankCount(q, ID.lawRune);
    await helpers.withdrawIds(q, [
        { id: ID.bodyTalisman, amount: 1 },
        { id: ID.lawRune, amount: laws },
        { id: ID.airRune, amount: Math.min(bankCount(q, ID.airRune), laws * 3) },
    ]);
    const keep = new Set([ID.bodyTalisman, ID.lawRune, ID.airRune]);
    for (;;) {
        if (q.xp('Runecraft') >= XP_99) return { trips, ticks: q.T() - t0, stop: 'runecraft 99' };
        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        if (q.cnt(ID.lawRune) < 1 || q.cnt(ID.airRune) < 3) return { trips, ticks: q.T() - t0, stop: 'out of teleport runes' };
        const keptSlots = q.inv().filter((i: any) => keep.has(i.id)).length;
        const ess = Math.min(28 - keptSlots, bankCount(q, ID.runeEss));
        if (ess < 1) return { trips, ticks: q.T() - t0, stop: 'no essence' };
        // Deposit the Body runes and withdraw the essence in one tick, then leave: the walk click closes the bank
        // (MoveClickHandler clearPendingAction -> closeModal). Practice trace: the step path took 5 ticks here.
        await helpers.bankTurnaround(q, { depositAllExcept: keep, withdraws: [{ id: ID.runeEss, amount: ess }], close: false });
        if (q.cnt(ID.runeEss) < ess) throw new Error(`body loop: withdrew ${q.cnt(ID.runeEss)} of ${ess} essence`);
        await q.s.direct({ type: 'walkTo', x: BODY_RUINS_NEAR.x, z: BODY_RUINS_NEAR.z, running: true, reason: 'SDK body loop leaves the bank' });
        await walkTo(q, BODY_RUINS_NEAR.x, BODY_RUINS_NEAR.z, 3);
        await enterAltar(q, ID.bodyTalisman, /mysterious ruins/i);
        await craftRunesAndExit(q, ess, true);
        for (let k = 0; k < 3 && q.cheb(FALADOR_TELE_LANDING.x, FALADOR_TELE_LANDING.z) > 8; k++) {
            await q.s.direct({ type: 'clickComponent', componentId: teleComp, reason: 'SDK body falador teleport' });
            await q.waitUntil(() => q.cheb(FALADOR_TELE_LANDING.x, FALADOR_TELE_LANDING.z) <= 8, 10);
        }
        if (q.cheb(FALADOR_TELE_LANDING.x, FALADOR_TELE_LANDING.z) > 8) throw new Error('body loop: Falador Teleport did not land');
        trips++;
        console.log(`LOOP_D_BODY_FALADOR_TRIP ${JSON.stringify({ trip: trips, ess, tick: q.T(), rcXp: q.xp('Runecraft'), laws: q.cnt(ID.lawRune) })}`);
        // Walk toward the bank and click the booth once it is within the direct-open range (14), so the bank
        // opens on arrival instead of one tick after a stop on the bank tile.
        await q.s.direct({ type: 'walkTo', x: FALADOR_WEST_BANK.x, z: FALADOR_WEST_BANK.z, running: true, reason: 'SDK body loop to bank' });
        await q.waitUntil(() => q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) <= 12, 20);
        // The west booth by 2945,3368: the nearest-to-player booth is an east one, 4 tiles off the way out (trace).
        const opened = await tryDirectBankOpen(q.s, { x: 2945, z: 3368, level: 0 }, { boundsRadius: 2, rangeRadius: 14, timeoutTicks: 15 }).catch(() => false);
        if (!opened) await helpers.openBankChecked(q);
    }
}

async function craftRunesAndExit(q: QuestCtx, targetEssCount: number, skipPortal = false): Promise<void> {
    const altar = q.findLoc(l => /altar/i.test(l.name) && l.distance <= 30);
    if (!altar) throw new Error('Altar not found inside temple');
    await q.opLoc(altar, 1);
    await q.waitUntil(() => q.cnt(ID.runeEss) === 0, 20);
    await waitTicks(q.s, 4); // runecraft.rs2 p_delay(3) + level-up modal
    await clearModals(q);
    if (q.cnt(ID.runeEss) !== 0) {
        throw new Error(`Expected 0 essence after altar craft (started=${targetEssCount}, left=${q.cnt(ID.runeEss)})`);
    }
    if (skipPortal) return;
    const portal = q.findLoc(l => (l.id === 2465 || l.id === 2469 || l.id === 2470 || l.id === 2472 || /portal/i.test(l.name)) && l.distance <= 30);
    if (portal) {
        await q.opLoc(portal, 1);
        await q.waitUntil(() => (q.pos()?.worldZ ?? 9999) < 4000, 15);
    }
}

function bankCount(q: QuestCtx, id: number): number {
    return (q.st()?.bank?.items ?? []).find((x: any) => x.id === id)?.count ?? 0;
}

export function computeLoopDEssencePlan(
    rcXp: number,
    fireRingCount: number,
    hasFireTalisman: boolean,
    hasBodyTalisman: boolean,
): { airEssNeed: number; fireEssNeed: number; bodyOrLawEssNeed: number; totalEssNeed: number } {
    const airEssNeed = rcXp < 3105 ? Math.ceil((3105 - rcXp) / 125) : 0;
    const rcAfterAir = Math.max(rcXp, rcXp + airEssNeed * 125);
    const remXp = Math.max(0, XP_99 - rcAfterAir);
    const fireEssCap = hasFireTalisman ? Math.max(0, fireRingCount) * 4 * 26 : 0;
    const fireEssNeed = Math.min(fireEssCap, Math.ceil(remXp / 175));
    const remAfterFire = Math.max(0, remXp - fireEssNeed * 175);
    const tailRate = hasBodyTalisman ? 187.5 : 175;
    const bodyOrLawEssNeed = remAfterFire > 0 ? Math.ceil(remAfterFire / tailRate) : 0;
    return {
        airEssNeed,
        fireEssNeed,
        bodyOrLawEssNeed,
        totalEssNeed: airEssNeed + fireEssNeed + bodyOrLawEssNeed,
    };
}

export async function run(ctx: RunnerContext): Promise<void> {
    const { helpers } = ctx;
    const q = await ctx.openQuest({ cap: 300000, eatAt: 35, food: [...PLAIN_FOOD_IDS], lumbridgeOk: true, burst: true });

    try {
        assertSweep15Start(q, helpers, 'LOOP_D');
        // A resume can log in inside a rune altar (live: 2523,4826 in the Body altar after a restart). The travel
        // router read that tile as the Mage Arena bank and failed, so leave through the exit portal first.
        // The essence mine (2880-2945, 4800-4865) has its own exit in the essence worker.
        const inRuneAltar = () => {
            const p = q.pos();
            return !!p && p.worldZ > 4500 && !(p.worldX >= 2880 && p.worldX <= 2945 && p.worldZ >= 4800 && p.worldZ <= 4865);
        };
        for (let k = 0; k < 3 && inRuneAltar(); k++) {
            const portal = q.findLoc(l => (l.id === 2465 || l.id === 2469 || l.id === 2470 || l.id === 2472 || /portal/i.test(l.name ?? '')) && l.distance <= 30);
            if (!portal) break;
            await q.opLoc(portal, 1);
            await q.waitUntil(() => !inRuneAltar(), 20);
        }
        if (inRuneAltar()) throw new Error(`loop-d start: inside a rune altar and the exit portal did not work at ${q.pos()?.worldX},${q.pos()?.worldZ}`);
        console.log(`LOOP_D_START_POS ${JSON.stringify({ x: q.pos()?.worldX, z: q.pos()?.worldZ })}`);
        // At Runecraft 99 the stage has no work: end here, so a run that only records the receipt does not walk to the
        // Falador bank and the Heroes' Guild first.
        if (q.xp('Runecraft') >= XP_99) {
            await q.end(true, `Loop D complete: Runecraft already 99 at start (RC=${q.xp('Runecraft')})`);
            return;
        }

        const rcLootGuard = createOwnKillLootGuard();

        // ==================================================================
        // Phase D1: Rune Essence Mining (Aubury -> Varrock East Bank)
        // ==================================================================
        // Past the Air stage the Body loop banks at Falador west, so a resume starts there: banking at Varrock east
        // and then Edgeville cost about 370 logged-in ticks before the first Falador trip (live restart).
        const d1Bank = q.xp('Runecraft') >= 3105 ? FALADOR_WEST_BANK : VARROCK_EAST_BANK;
        await smartTravel(q, 'to loop-d bank', d1Bank);
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        // Unequip ALL gear so Entrana Law trips stay clean
        await helpers.closeBankChecked(q);
        await batchProcess5PerTick(
            q,
            [...(q.st()?.equipment ?? [])].filter((eq: any) => eq?.id),
            (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}),
        );
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        if (bankCount(q, ID.lawRune) + q.cnt(ID.lawRune) < 5) {
            await ensureTransportWarchest(q, {
                minCoins: 0,
                targetCoins: 0,
                minLaw: 5,
                targetLaw: 15,
                ensureStaves: false,
                reopenBank: true,
            });
        }
        await rechargeGloriesAtHeroes(q);
        if (bankCount(q, 2357) > 0 && bankCount(q, 564) > 0 && bankCount(q, 1605) > 0) {
            await craftSpareTeleportJewellery(q, { targetDuelRings: 20, targetGamesNecks: 2 });
        }
        if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        const bankedFireRings = DUELING_RINGS.reduce((sum, id) => sum + bankCount(q, id), 0);
        const hasFireTalismanD1 = bankCount(q, ID.fireTalisman) > 0;
        const { airEssNeed, totalEssNeed } = computeLoopDEssencePlan(q.xp('Runecraft'), bankedFireRings, hasFireTalismanD1, true);
        let essBanked = bankCount(q, ID.runeEss);
        let essMined = 0;
        let essTrips = 0;
        const essStartTick = q.T();

        if (essBanked < totalEssNeed) {
            if (bestOwnedPickaxeId(q) !== 1275) {
                await helpers.openBankChecked(q);
                await ensureBestPickaxe(q, { reopenBank: false, dropObsolete: true });
            }
            if (!q.st()?.bank?.isOpen) await helpers.openBankChecked(q);
            const d1PickId = bestOwnedPickaxeId(q) ?? ID.runePick;
            const d1Tier = pickaxeTierById(d1PickId);
            await helpers.withdrawIds(q, [{ id: d1PickId, amount: 1 }]);
            await helpers.closeBankChecked(q);
            if (d1Tier && (q.s.sdk.getSkill('Mining')?.baseLevel ?? 1) >= d1Tier.minMining && (q.s.sdk.getSkill('Attack')?.baseLevel ?? 1) >= d1Tier.minAttack) {
                await helpers.equipById(q, d1PickId).catch(() => {});
            }

            // Shared essence worker (packages/workers/src/gather/mining.ts runEssenceGatherer): direct booth/Aubury/rock/portal
            // interactions and one-tick bank turnaround. allowShopUpgrade:false keeps the pickaxe shop path unreachable;
            // the worker has no GE, trade or ground-loot call. maxTrips bounds the batch to the essence this loop needs.
            // Distentor (Yanille guild, Magic 66) has 11-12 tick bank legs against Aubury's 24 (Varrock east bank door
            // faces north): 4.64 against 5.51 ticks an essence on IrnBru's practice save (ess-trace-dist/base.log).
            const essSite: 'distentor' | 'aubury' =
                process.env.LOOP_D_ESS_SITE === 'aubury' || (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) < 66 ? 'aubury' : 'distentor';
            if (essSite === 'distentor') await smartTravel(q, 'to yanille bank loop-d essence', YANILLE_BANK);
            console.log(`LOOP_D_ESSENCE_SITE ${JSON.stringify({ site: essSite, essBanked, totalEssNeed })}`);
            let essFailStreak = 0;
            for (let batch = 0; essBanked < totalEssNeed; batch++) {
                // A trip carries 28 (pickaxe worn). Full trips first, then one short trip for the rest, so the
                // bank stops on the target: ceil(remaining / 27) full trips overshot by 77 essence live.
                const remaining = totalEssNeed - essBanked;
                const fullTrips = Math.floor(remaining / 28);
                const maxTrips = Math.max(1, fullTrips);
                const bankAt = fullTrips > 0 ? 28 : remaining;
                const res = await runEssenceGatherer(q.s, {
                    cap: maxTrips * 400 + 1000,
                    bankAt,
                    maxTrips,
                    allowShopUpgrade: false,
                    site: essSite,
                });
                essMined += res.totalMined;
                essBanked += res.totalBanked;
                essTrips += res.trips;
                console.log(`LOOP_D_ESSENCE_BATCH ${JSON.stringify({ batch, ok: res.ok, totalMined: res.totalMined, totalBanked: res.totalBanked, trips: res.trips, held: res.held, essBanked, totalEssNeed, failure: res.failure })}`);
                // The worker can report a late Aubury teleport as a failure ("Aubury not found in shop" from inside
                // the mine; practice trip 17). It starts again from the mine, so retry a bounded number of times.
                if (res.ok && res.totalBanked > 0) { essFailStreak = 0; continue; }
                essFailStreak++;
                if (essFailStreak >= 5) throw new Error(`loop-d essence worker failed ${essFailStreak}x in a row: ${res.failure ?? 'banked no essence'}`);
                console.log(`LOOP_D_ESSENCE_RETRY ${JSON.stringify({ streak: essFailStreak, failure: res.failure ?? null, banked: res.totalBanked })}`);
            }
            if (q.st()?.bank?.isOpen) await helpers.closeBankChecked(q);
            // Unequip & deposit Rune pickaxe so Entrana Law trips remain weapon-free
            await batchProcess5PerTick(
                q,
                [...(q.st()?.equipment ?? [])].filter((eq: any) => eq?.id),
                (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}),
            );
            if (q.inv().length > 0) {
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                await helpers.closeBankChecked(q);
            }
            // D3 picks its bank by distance; from Yanille it would walk to Edgeville.
            if (essSite === 'distentor') await smartTravel(q, 'to loop-d bank after distentor', d1Bank);
        } else {
            await helpers.closeBankChecked(q);
        }

        const essTicks = q.T() - essStartTick;
        console.log(`LOOP_D_ESSENCE ${JSON.stringify({ essMined, essBanked, totalEssNeed, trips: essTrips, ticks: essTicks })}`);

        // ==================================================================
        // Phase D2: Air Altar (1 -> 20)
        // ==================================================================
        let airGain = 0;
        if (q.xp('Runecraft') < 3105) {
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            if (bankCount(q, ID.airTalisman) < 1) {
                await helpers.closeBankChecked(q);
                // Farm Air talisman from nearby Dark Wizards / Barbarians / Men if not in bank
                await walkTo(q, 3230, 3370, 3);
                await fastKillAndLoot(q, {
                    label: 'farm-air-talisman-d',
                    guard: rcLootGuard,
                    npcFilter: x => /dark wizard|man/i.test(x.name ?? ''),
                    lootIds: [ID.airTalisman],
                    done: () => q.has(ID.airTalisman),
                    recenter: { x: 3230, z: 3370, radius: 6 },
                    maxLootDist: 12,
                    maxTicks: 400,
                });
                if (!q.has(ID.airTalisman)) throw new Error('Failed farming Air talisman in loop-d');
                await walkTo(q, VARROCK_EAST_BANK.x, VARROCK_EAST_BANK.z, 2);
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set([ID.airTalisman]));
            }
            await helpers.withdrawIds(q, [
                { id: ID.airRune, amount: Math.min(15, q.cnt(ID.airRune) + bankCount(q, ID.airRune)) },
                { id: ID.waterRune, amount: Math.min(5, q.cnt(ID.waterRune) + bankCount(q, ID.waterRune)) },
                { id: ID.lawRune, amount: Math.min(5, q.cnt(ID.lawRune) + bankCount(q, ID.lawRune)) },
                ...(bankCount(q, ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                ...(bankCount(q, ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
            ]);
            await helpers.closeBankChecked(q);
            await safeTeleWithStaff(q, 'fally tele for air altar', 'magic:falador_teleport', 2965, 3378);
            await walkTo(q, FALADOR_EAST_BANK.x, FALADOR_EAST_BANK.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            await helpers.withdrawIds(q, [
                { id: ID.airTalisman, amount: 1 },
                { id: ID.runeEss, amount: Math.min(25, airEssNeed) },
            ]);
            await helpers.closeBankChecked(q);

            const airStartXp = q.xp('Runecraft');
            await walkTo(q, AIR_RUINS.x, AIR_RUINS.z, 2);
            await enterAltar(q, ID.airTalisman, /mysterious ruins/i);
            await craftRunesAndExit(q, Math.min(25, airEssNeed));
            airGain = q.xp('Runecraft') - airStartXp;
            console.log(`LOOP_D_AIR ${JSON.stringify({ xpGain: airGain, endXp: q.xp('Runecraft'), level: helpers.skillLvl(q, 'Runecraft') })}`);
        }

        // ==================================================================
        // Phase D3: Fire Altar via Rings of Dueling (14 -> 99, 175 XP/ess, ~15t/trip) when ring+talisman banked
        // ==================================================================
        let fireGain = 0;
        // Bank tiles match knowledge/banks.json (trip.ts knownBanks) so runRuneBankCraft treats the start as its entry
        // bank (bank-craft.ts:951-956 needs <= 2 tiles) and opens it in place instead of walking to Al Kharid.
        const d3Bank = q.cheb(VARROCK_EAST_BANK.x, VARROCK_EAST_BANK.z) <= 30
            ? { x: 3254, z: 3420 }
            : q.cheb(FALADOR_EAST_BANK.x, FALADOR_EAST_BANK.z) <= 30
              ? FALADOR_EAST_BANK
              : q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) <= 30
                ? FALADOR_WEST_BANK
              : q.cheb(CW_BANK.x, CW_BANK.z) <= 30
                ? CW_BANK
                : EDGEVILLE_BANK;
        await walkTo(q, d3Bank.x, d3Bank.z, 1);
        await helpers.openBankChecked(q);
        await helpers.depositAllExceptIds(q, new Set());
        const hasFireTalisman = bankCount(q, ID.fireTalisman) > 0;
        const hasAnyDuelRing = DUELING_RINGS.some(id => bankCount(q, id) > 0);
        if (q.xp('Runecraft') >= 2100 && q.xp('Runecraft') < XP_99 && hasFireTalisman && hasAnyDuelRing) {
            const fireStartTick = q.T();
            const fireStartXp = q.xp('Runecraft');
            let fireTrips = 0;
            // Shared ring loop (packages/workers/src/runecraft/bank-craft.ts runRuneBankCraft, altar 'fire'):
            // Castle Wars bank -> ring to Duel Arena -> Fire ruins -> craft -> ring to Castle Wars straight from the altar,
            // one-tick bank burst (planFastBankTurnaround). essenceTarget stops it when the banked rings run out;
            // without it the worker continues by foot through Al Kharid (bank-craft.ts:196-197, 384, 984).
            // Each ring gives ceil(charges / 2) Duel Arena trips of 26 essence (28 slots - talisman - ring).
            // No stop callback: the target already ends at XP_99, and a stop inside the altar would leave the account there.
            const ringTrips = RING_OF_DUELING_IDS.reduce((sum, id, idx) => sum + bankCount(q, id) * Math.ceil((8 - idx) / 2), 0);
            const fireEssTarget = Math.min(
                Math.ceil((XP_99 - q.xp('Runecraft')) / 175),
                ringTrips * 26,
                bankCount(q, ID.runeEss),
            );
            await helpers.closeBankChecked(q);
            if (fireEssTarget >= 1) {
                const fireRes = await runRuneBankCraft(q.s, 99, {
                    altar: 'fire',
                    essenceTarget: fireEssTarget,
                    cap: Math.ceil(fireEssTarget / 26) * 120 + 1000,
                });
                fireTrips = fireRes.trips;
                const failure = 'failure' in fireRes ? String(fireRes.failure) : '';
                const stopReason = 'stopReason' in fireRes ? fireRes.stopReason : undefined;
                console.log(`LOOP_D_FIRE_WORKER ${JSON.stringify({ ok: fireRes.ok, essenceTarget: fireEssTarget, ringTrips, consumed: fireRes.consumed, crafted: fireRes.crafted, trips: fireRes.trips, ticks: fireRes.ticks, stopReason, failure })}`);
                // A missing supply ("next acquisition: ...") hands off to D4 / the Law tail; any other failure surfaces.
                if (!fireRes.ok && !/next acquisition/i.test(failure)) {
                    throw new Error(`loop-d fire worker failed: ${failure || stopReason || 'unbalanced ledger'}`);
                }
            }
            fireGain = q.xp('Runecraft') - fireStartXp;
            console.log(`LOOP_D_FIRE ${JSON.stringify({ trips: fireTrips, xpGain: fireGain, endXp: q.xp('Runecraft'), level: helpers.skillLvl(q, 'Runecraft'), ticks: q.T() - fireStartTick })}`);
            await helpers.openBankChecked(q).catch(async () => {
                await walkTo(q, CW_BANK.x, CW_BANK.z, 3).catch(() => {});
                await helpers.openBankChecked(q);
            });
            await helpers.depositAllExceptIds(q, new Set([ID.airRune, ID.fireRune, ID.lawRune, ID.staffOfAir, ID.staffOfFire]));
            if (q.xp('Runecraft') < XP_99) {
                await helpers.withdrawIds(q, [
                    ...(q.cnt(ID.airRune) < 3 && bankCount(q, ID.airRune) > 0 ? [{ id: ID.airRune, amount: Math.min(10, bankCount(q, ID.airRune)) }] : []),
                    ...(q.cnt(ID.fireRune) < 1 && bankCount(q, ID.fireRune) > 0 ? [{ id: ID.fireRune, amount: Math.min(5, bankCount(q, ID.fireRune)) }] : []),
                    ...(q.cnt(ID.lawRune) < 1 && bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: Math.min(5, bankCount(q, ID.lawRune)) }] : []),
                    ...(!q.has(ID.staffOfAir) && bankCount(q, ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                    ...(!q.has(ID.staffOfFire) && bankCount(q, ID.staffOfFire) > 0 ? [{ id: ID.staffOfFire, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await smartTravel(q, 'to varrock east edgeville fallback loop-d', EDGEVILLE_BANK);
            } else {
                await helpers.closeBankChecked(q);
            }
        } else {
            await helpers.closeBankChecked(q);
        }

        // ==================================================================
        // Phase D4: Body Altar (Edgeville 3094,3491 <-> 3050,3442, 187.5 XP/ess -> 99 RC)
        // Replaces slow Port Sarim -> Entrana Law Altar boat bottleneck (-24,569t)
        // ==================================================================
        let bodyGain = 0;
        if (q.xp('Runecraft') < XP_99) {
            // A bank IrnBru stands by does the talisman check; the Falador loop and the Edgeville worker travel themselves.
            const d4Bank = q.cheb(FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z) <= 30 ? FALADOR_WEST_BANK : EDGEVILLE_BANK;
            await walkTo(q, d4Bank.x, d4Bank.z, 2);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set());
            // Where the Body step will bank, read while this bank is open: the guard farm returns there directly
            // (the Edgeville return cost about 100-150 ticks before the Falador loop travelled on).
            const bodyBank = process.env.LOOP_D_BODY_ROUTE !== 'edgeville'
                && (bankCount(q, ID.staffOfWater) > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfWater))
                && bankCount(q, ID.lawRune) + q.cnt(ID.lawRune) >= 1
                && (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 37
                ? FALADOR_WEST_BANK
                : EDGEVILLE_BANK;
            if (bankCount(q, ID.bodyTalisman) < 1) {
                const weaponId = D4_MELEE_WEAPONS.find(id => bankCount(q, id) > 0);
                const armorIds = D4_ARMOR_SLOTS
                    .map(group => group.find(id => bankCount(q, id) > 0))
                    .filter((id): id is number => id !== undefined);
                const foodId = D4_FOOD_IDS.find(id => bankCount(q, id) > 0);
                const foodTake = foodId ? Math.min(8, bankCount(q, foodId)) : 0;
                const toWithdraw = [
                    ...(weaponId !== undefined ? [{ id: weaponId, amount: 1 }] : []),
                    ...armorIds.map(id => ({ id, amount: 1 })),
                    ...(foodId !== undefined && foodTake > 0 ? [{ id: foodId, amount: foodTake }] : []),
                ];
                if (toWithdraw.length > 0) await helpers.withdrawIds(q, toWithdraw);
                await helpers.closeBankChecked(q);
                for (const id of [weaponId, ...armorIds]) {
                    if (id !== undefined && q.has(id)) await helpers.equipById(q, id).catch(() => {});
                }
                // Farm Body talisman from Edgeville Guards via the fastKillAndLoot own-kill guard. Barbarians never drop it
                // (drop tables/scripts/barbarian.rs2 has no talisman); guard.rs2 drops body_talisman on 3 of 128 kills.
                // guard1 (category=guard) spawns at 3109-3114,3512-3517 (knowledge/npcs.json), south of the Wilderness ditch.
                // 3/128 per kill: one 1200-tick round can miss (practice), and Law is ~31% slower than Body,
                // so farm up to 4 rounds. Hitpoints XP gained stands in for kills in the marker.
                // The Varrock palace courtyard guards (3206-3215,3462-3465) die at 21.7 ticks a kill against 57.3 at
                // Edgeville (practice seed 1, 800 ticks each, guard-trace-palace/edge.log), about 930 against 2,460
                // expected ticks for one talisman.
                const farm = process.env.LOOP_D_GUARD_SITE === 'edge' ? { x: 3111, z: 3514 } : { x: 3211, z: 3463 };
                if (farm.x !== 3111) await smartTravel(q, 'to varrock palace guards loop-d', { x: farm.x, z: farm.z, tol: 3 });
                for (let round = 1; round <= 4 && !q.has(ID.bodyTalisman); round++) {
                    await walkTo(q, farm.x, farm.z, 3);
                    const farmT0 = q.T(), hpXp0 = q.xp('Hitpoints');
                    let farmErr = '';
                    await fastKillAndLoot(q, {
                        label: 'guard-body-talisman-d4',
                        guard: rcLootGuard,
                        npcFilter: n => /^guard$/i.test(n.name ?? ''),
                        lootIds: [ID.bodyTalisman],
                        done: () => q.has(ID.bodyTalisman),
                        recenter: { x: farm.x, z: farm.z, radius: 6 },
                        maxLootDist: 12,
                        maxTicks: 1200,
                    }).catch((e: unknown) => { farmErr = String(e).slice(0, 160); });
                    console.log(`LOOP_D_BODY_FARM ${JSON.stringify({ round, ticks: q.T() - farmT0, hpXp: q.xp('Hitpoints') - hpXp0, got: q.has(ID.bodyTalisman), at: q.pos() ? `${q.pos()!.worldX},${q.pos()!.worldZ}` : null, err: farmErr || undefined })}`);
                }
                if (farm.x !== 3111 || bodyBank !== EDGEVILLE_BANK) await smartTravel(q, 'to body bank after guards loop-d', bodyBank);
                await walkTo(q, bodyBank.x, bodyBank.z, 2);
                // Unequip combat gear cleanly before banking so any Entrana Law fallback stays weapon/armor-free
                await batchProcess5PerTick(
                    q,
                    [...(q.st()?.equipment ?? [])].filter((eq: any) => eq?.id),
                    (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}),
                );
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set([ID.bodyTalisman]));
            }
            const hasBodyTalisman = q.has(ID.bodyTalisman) || bankCount(q, ID.bodyTalisman) > 0;
            // Read while the bank is open: the Falador-teleport Body loop needs a staff of water and law runes.
            const hasWaterStaff = bankCount(q, ID.staffOfWater) > 0 || (q.st()?.equipment ?? []).some((e: any) => e?.id === ID.staffOfWater);
            const lawsOwned = bankCount(q, ID.lawRune) + q.cnt(ID.lawRune);
            await helpers.closeBankChecked(q);

            if (hasBodyTalisman) {
                const bodyStartTick = q.T();
                const bodyStartXp = q.xp('Runecraft');
                if (process.env.LOOP_D_BODY_ROUTE !== 'edgeville' && hasWaterStaff && lawsOwned >= 1
                    && (q.s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 37 && q.xp('Runecraft') < XP_99) {
                    const fal = await bodyFaladorLoop(q, helpers);
                    console.log(`LOOP_D_BODY_FALADOR ${JSON.stringify({ ...fal, rcXp: q.xp('Runecraft'), level: helpers.skillLvl(q, 'Runecraft') })}`);
                }
                // Shared bank loop (bank-craft.ts runRuneBankCraft, altar 'body'): Edgeville bank (altars.ts:103) burst,
                // direct ruin entry, exact craft wait. No essenceTarget: it stops at Runecraft 99 or when the bank has no
                // essence left (bank-craft.ts:196-197), and skips the exact multi-rune receipt of production mode.
                // At 99 after the Falador loop the worker is skipped: live, it walked to Edgeville, crafted 0 and returned
                // ok:false, which failed the stage at Runecraft 99.
                if (q.xp('Runecraft') >= XP_99) {
                    bodyGain = q.xp('Runecraft') - bodyStartXp;
                    console.log(`LOOP_D_BODY ${JSON.stringify({ trips: 0, xpGain: bodyGain, endXp: q.xp('Runecraft'), level: helpers.skillLvl(q, 'Runecraft'), ticks: q.T() - bodyStartTick, workerSkipped: true })}`);
                } else {
                    const bodyRes = await runRuneBankCraft(q.s, 99, {
                        altar: 'body',
                        cap: Math.max(2000, Math.ceil((XP_99 - q.xp('Runecraft')) / 187.5 / 27) * 250 + 2000),
                    });
                    const bodyTrips = bodyRes.trips;
                    const bodyFailure = 'failure' in bodyRes ? String(bodyRes.failure) : '';
                    const bodyStopReason = 'stopReason' in bodyRes ? bodyRes.stopReason : undefined;
                    console.log(`LOOP_D_BODY_WORKER ${JSON.stringify({ ok: bodyRes.ok, consumed: bodyRes.consumed, crafted: bodyRes.crafted, trips: bodyRes.trips, ticks: bodyRes.ticks, bankEssence: 'bankEssence' in bodyRes ? bodyRes.bankEssence : undefined, stopReason: bodyStopReason, failure: bodyFailure })}`);
                    // A missing supply ("next acquisition: ...") hands off to the Law tail; any other failure surfaces.
                    if (!bodyRes.ok && !/next acquisition/i.test(bodyFailure)) {
                        throw new Error(`loop-d body worker failed: ${bodyFailure || bodyStopReason || 'unbalanced ledger'}`);
                    }
                    bodyGain = q.xp('Runecraft') - bodyStartXp;
                    console.log(`LOOP_D_BODY ${JSON.stringify({ trips: bodyTrips, xpGain: bodyGain, endXp: q.xp('Runecraft'), level: helpers.skillLvl(q, 'Runecraft'), ticks: q.T() - bodyStartTick })}`);
                }
            } else {
                console.log('LOOP_D_BODY_FALLBACK_LAW {"reason":"no body talisman after guard farm"}');
            }
        }

        // Optional Law Altar tail only if XP still < XP_99 (e.g., if runeEss ran slightly short or resuming partial run)
        if (q.xp('Runecraft') < XP_99) {
            // Ensure zero equipped combat gear before heading to Entrana Law Altar
            if ((q.st()?.equipment ?? []).some((eq: any) => eq?.id)) {
                await batchProcess5PerTick(
                    q,
                    [...(q.st()?.equipment ?? [])].filter((eq: any) => eq?.id),
                    (eq: any) => q.s.bot.unequipItem(eq).catch(() => {}),
                );
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                await helpers.closeBankChecked(q);
            }
            await walkTo(q, FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z, 2).catch(async () => {
                await helpers.openBankChecked(q);
                await helpers.depositAllExceptIds(q, new Set());
                await helpers.withdrawIds(q, [
                    { id: ID.airRune, amount: Math.min(10, q.cnt(ID.airRune) + bankCount(q, ID.airRune)) },
                    { id: ID.waterRune, amount: Math.min(5, q.cnt(ID.waterRune) + bankCount(q, ID.waterRune)) },
                    { id: ID.lawRune, amount: Math.min(5, q.cnt(ID.lawRune) + bankCount(q, ID.lawRune)) },
                    ...(bankCount(q, ID.staffOfAir) > 0 ? [{ id: ID.staffOfAir, amount: 1 }] : []),
                    ...(bankCount(q, ID.staffOfWater) > 0 ? [{ id: ID.staffOfWater, amount: 1 }] : []),
                ]);
                await helpers.closeBankChecked(q);
                await safeTeleWithStaff(q, 'fally tele law start', 'magic:falador_teleport', 2965, 3378);
                await walkTo(q, FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z, 2);
            });
        }

        const lawStartTick = q.T();
        const lawStartXp = q.xp('Runecraft');
        let lawTrips = 0;
        let lawEssCrafted = 0;

        while (q.xp('Runecraft') < XP_99) {
            const remEss = Math.ceil((XP_99 - q.xp('Runecraft')) / 237.5);
            const load = Math.min(24, remEss);
            await helpers.openBankChecked(q);
            await helpers.depositAllExceptIds(q, new Set([ID.lawTalisman, ID.airRune, ID.waterRune, ID.lawRune]));
            // Note: crafting Law runes creates +load Law runes in inventory, so after trip 1 we already hold Law runes!
            await helpers.withdrawIds(q, [
                ...(q.has(ID.lawTalisman) ? [] : [{ id: ID.lawTalisman, amount: 1 }]),
                { id: ID.airRune, amount: Math.min(3, q.cnt(ID.airRune) + bankCount(q, ID.airRune)) },
                { id: ID.waterRune, amount: Math.min(1, q.cnt(ID.waterRune) + bankCount(q, ID.waterRune)) },
                ...(q.cnt(ID.lawRune) < 1 && bankCount(q, ID.lawRune) > 0 ? [{ id: ID.lawRune, amount: 1 }] : []),
                { id: ID.runeEss, amount: load },
            ]);
            await helpers.closeBankChecked(q);

            await walkTo(q, PORT_SARIM_MONK.x, PORT_SARIM_MONK.z, 2);
            await q.talk('sail entrana law', /monk of entrana/i, [/yes, okay, i'm ready to go/i], () => (q.pos()?.worldX ?? 9999) < 2900 && (q.pos()?.worldZ ?? 0) >= 3325, PORT_SARIM_MONK, 45);
            if (q.lvl() === 1) {
                const plank = q.findLoc(l => /gangplank/i.test(l.name));
                if (plank) {
                    await q.opLoc(plank, 1);
                    await q.waitUntil(() => q.lvl() === 0, 15);
                }
            }
            await walkTo(q, LAW_RUINS.x, LAW_RUINS.z, 2);
            await enterAltar(q, ID.lawTalisman, /mysterious ruins/i);
            await craftRunesAndExit(q, load);
            lawTrips++;
            lawEssCrafted += load;

            await safeTeleWithStaff(q, 'fally tele back', 'magic:falador_teleport', 2965, 3378, {
                allowStaff: false,
                onFallbackWalk: async () => {
                    await walkTo(q, 2834, 3335, 2);
                    await q.talk('sail back port sarim', /monk of entrana/i, [/yes/i], () => (q.pos()?.worldX ?? 0) >= 2950, { x: 2834, z: 3335 }, 45);
                    return (q.pos()?.worldX ?? 0) >= 2950;
                },
            });
            await walkTo(q, FALADOR_WEST_BANK.x, FALADOR_WEST_BANK.z, 2);
        }

        const lawTicks = q.T() - lawStartTick;
        const lawGain = q.xp('Runecraft') - lawStartXp;
        console.log(`LOOP_D_LAW ${JSON.stringify({
            trips: lawTrips,
            essCrafted: lawEssCrafted,
            xpGain: lawGain,
            endXp: q.xp('Runecraft'),
            level: helpers.skillLvl(q, 'Runecraft'),
            ticks: lawTicks,
            xpPerHr: xpPerHour(lawGain, lawTicks),
        })}`);

        await q.end(true, `Loop D complete: Ess=${essMined} Air=${airGain} Fire=${fireGain} Body=${bodyGain} Law=${lawGain} (RC=${q.xp('Runecraft')})`);
    } catch (err) {
        await safeEscapeCombat(q.s).catch(() => {});
        await safeFailQuest(q, String(err));
    }
}
