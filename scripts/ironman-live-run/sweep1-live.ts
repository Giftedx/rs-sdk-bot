// Strict Ironman live run, quest sweep 1 (standalone script): its receipt passes at 3 quest points or more
// (stage-receipt.ts).

import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { openQuest } from '../../scripts/generated/quest-lib';
import {
    batchProcess5PerTick,
    buyShopResilient,
    createOwnKillLootGuard,
    fastKillAndLoot,
    installSafeProcessHooks,
    safeEndQuest,
    safeEscapeCombat,
    safeFailQuest,
    threeTickCutCycle,
    walkWithWeave,
} from './live-safety';
import {
    attachTracker,
    ensureTutorialSkipped,
    itemId,
    logCheckpoint,
    questStateOf,
    recordDiscrepancy,
    skillLvl,
} from '../ironman-live-test/audit-helpers';

const SWEEP = 1;

const ID = {
    coins: itemId('coins'),
    axe: itemId('bronze_axe'),
    tinderbox: itemId('tinderbox'),
    sword: itemId('bronze_sword'),
    shield: itemId('wooden_shield'),
    bronzeArrow: itemId('bronze_arrow'),
    knife: itemId('knife'),
    logs: itemId('logs'),
    arrowShaft: itemId('arrow_shaft'),
    feather: itemId('feather'),
    headlessArrow: itemId('headless_arrow'),
    ringMould: itemId('ring_mould'),
    necklaceMould: itemId('necklace_mould'),
    bronzeBar: itemId('bronze_bar'),
};

const q = await openQuest({ cap: 6000, lumbridgeOk: true, keepAlive: true, burst: true });
installSafeProcessHooks(() => [q.s], { watchAbortFlag: true });
const tracker = attachTracker(q);

async function attachHeldFeathers(): Promise<void> {
    if (!q.has(ID.feather) || !q.has(ID.arrowShaft) || skillLvl(q, 'Fletching') >= 10) return;
    const batches = Math.min(20, Math.ceil(Math.min(q.cnt(ID.feather), q.cnt(ID.arrowShaft)) / 15));
    await batchProcess5PerTick(q, Array.from({ length: batches }), () => {
        if (!q.has(ID.feather) || !q.has(ID.arrowShaft) || skillLvl(q, 'Fletching') >= 10) return Promise.resolve();
        const f = q.inv().find((i: any) => i.id === ID.feather);
        const s = q.inv().find((i: any) => i.id === ID.arrowShaft);
        if (!f || !s) return Promise.resolve();
        return q.s.direct({ type: 'useItemOnItem', sourceSlot: f.slot, targetSlot: s.slot, reason: 'SDK 5/t feathers' });
    });
}

async function ensureArrowShafts(minCombined: number): Promise<void> {
    if (q.cnt(ID.arrowShaft) + q.cnt(ID.headlessArrow) >= minCombined) return;
    await q.walk('to lumbridge trees for shafts', [{ x: 3194, z: 3255, tol: 2 }]);
    while (q.cnt(ID.logs) < 4 && q.cnt(ID.arrowShaft) + q.cnt(ID.headlessArrow) < minCombined) {
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK shaft modal' }).catch(() => {});
        const tr = q.findLoc((l: any) => /^tree$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)));
        if (!tr) { await waitTicks(q.s, 1); continue; }
        const chopOp = q.opIndex(tr, /chop/i) || 1;
        const px = q.pos()?.worldX ?? 0;
        const pz = q.pos()?.worldZ ?? 0;
        if (q.has(ID.knife) && q.has(ID.logs) && Math.max(Math.abs(px - tr.x), Math.abs(pz - tr.z)) <= 1) {
            await threeTickCutCycle(q, {
                family: 'delayed',
                interact: () => q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: chopOp, reason: 'SDK 3t shafts tree' }),
            });
        } else {
            const c0 = q.cnt(ID.logs);
            await q.s.direct({ type: 'interactLoc', x: tr.x, z: tr.z, locId: tr.id, optionIndex: chopOp, reason: 'SDK fast tree' });
            await q.waitUntil(() => q.cnt(ID.logs) > c0, 10);
        }
    }
    let lastWeaveTick = -10;
    await walkWithWeave(
        q,
        () => q.walk('to chicken gate', [{ x: 3237, z: 3295, tol: 1 }]),
        async () => {
            if (!q.has(ID.logs) || !q.has(ID.knife)) return;
            const now = q.T();
            if (now - lastWeaveTick < 3) return;
            lastWeaveTick = now;
            if (q.dialogOpen()) {
                await q.s.direct({ type: 'clickComponent', componentId: componentId('skill_multi3:make5_a'), reason: 'SDK weave make5 shafts' });
                return;
            }
            const kn = q.inv().find((i: any) => i.id === ID.knife);
            const lg = q.inv().find((i: any) => i.id === ID.logs);
            if (kn && lg) {
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: kn.slot, targetSlot: lg.slot, reason: 'SDK weave knife+log' });
            }
        },
    );
    while (q.has(ID.logs)) {
        await q.guard('fletch arrow shafts');
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK shaft modal' }).catch(() => {});
        const before = q.cnt(ID.logs);
        const kn = q.inv().find((i: any) => i.id === ID.knife);
        const lg = q.inv().find((i: any) => i.id === ID.logs);
        if (!kn || !lg) break;
        await q.s.direct({ type: 'useItemOnItem', sourceSlot: kn.slot, targetSlot: lg.slot, reason: 'SDK knife+log' });
        await q.waitUntil(() => q.dialogOpen(), 4);
        await q.s.direct({ type: 'clickComponent', componentId: componentId('skill_multi3:make5_a'), reason: 'SDK make5 shafts' });
        await q.waitUntil(() => q.cnt(ID.logs) < before || q.dialogOpen(), 8);
    }
    if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK close post shafts' }).catch(() => {});
}

async function tryBuyShantayFeathers(want: number): Promise<void> {
    if (want <= 0) return;
    const shopRes = await q.s.bot.openShop(/^shantay$/i);
    if (!shopRes.success && !q.st()?.shop?.isOpen) return;
    await q.waitUntil(() => !!q.st()?.shop?.isOpen, 15);
    const items: any[] = q.st()?.shop?.shopItems ?? [];
    const found = items.find(i => i.id === ID.feather || /^feather$/i.test(i.name ?? ''));
    if (found && found.count > 0) {
        const affordable = Math.floor(q.cnt(ID.coins) / 3);
        const take = Math.min(want, found.count, affordable);
        if (take > 0) {
            const before = q.cnt(ID.feather);
            await q.s.bot.buyFromShop(found, take);
            await q.waitUntil(() => q.cnt(ID.feather) >= before + take, 10);
            console.log(`Bought ${q.cnt(ID.feather) - before} Feathers from Shantay (remaining stock=${found.count - take})`);
        } else {
            console.log(`Skipping Shantay Feathers (coins=${q.cnt(ID.coins)}); falling back to Lumbridge east chickens`);
        }
    } else {
        console.log(`Shantay Feather stock is ${found?.count ?? 0}; falling back to Lumbridge east chickens`);
    }
    await q.s.bot.closeShop(5000);
    await q.waitUntil(() => !q.st()?.shop?.isOpen, 10);
}

async function gatherChickenFeathersAndFletch(): Promise<void> {
    if (skillLvl(q, 'Fletching') >= 10) return;

    const p = q.pos();
    const inPen = !!p && p.worldX >= 3225 && p.worldX <= 3236 && p.worldZ >= 3294 && p.worldZ <= 3301;
    if (!inPen) {
        // Walk north out of Al Kharid (0 gp toll) to the Lumbridge east chicken farm
        await q.walk('al kharid north gap to chicken gate', [
            { x: 3284, z: 3325, tol: 3 },
            { x: 3237, z: 3295, tol: 2 },
        ]);
        await ensureArrowShafts(20);
        if (q.cheb(3237, 3295) > 2) {
            await q.walk('to chicken gate', [{ x: 3237, z: 3295, tol: 1 }]);
        }
        await q.openDoor('chicken gate enter', 3237, 3295);
        await q.walk('inside chicken pen', [{ x: 3232, z: 3295, tol: 2 }]);
    } else {
        await ensureArrowShafts(20);
    }

    const s1Guard = createOwnKillLootGuard();
    await fastKillAndLoot(q, {
        label: 'chicken-feathers-s1',
        guard: s1Guard,
        npcFilter: n => /^chicken$/i.test(n.name ?? ''),
        lootIds: [ID.feather],
        stackableIds: new Set([ID.feather]),
        done: () => skillLvl(q, 'Fletching') >= 10,
        recenter: { x: 3232, z: 3295, radius: 5 },
        maxLootDist: 12,
        maxTicks: 400,
        onBeforeTick: async budget => {
            while (q.has(ID.feather) && q.has(ID.arrowShaft) && skillLvl(q, 'Fletching') < 10 && budget.consume(1)) {
                const f = q.inv().find((i: any) => i.id === ID.feather);
                const s = q.inv().find((i: any) => i.id === ID.arrowShaft);
                if (!f || !s) break;
                await q.s.direct({ type: 'useItemOnItem', sourceSlot: f.slot, targetSlot: s.slot, reason: 'SDK weave feathers' });
                break; // 1 batch (15 arrows) per tick before combat/pickup
            }
        },
    });

    await attachHeldFeathers();
    if (skillLvl(q, 'Fletching') < 10) {
        throw new Error(`Chicken feather fallback failed to reach Fletching 10 (level=${skillLvl(q, 'Fletching')}, feathers=${q.cnt(ID.feather)}, shafts=${q.cnt(ID.arrowShaft)})`);
    }

    // Exit pen to Al Kharid north gap directly (skip south Al Kharid Bank backtrack; Sweep 2 continues north to Varrock)
    await q.walk('chicken gate exit', [{ x: 3236, z: 3295, tol: 1 }]);
    await q.openDoor('chicken gate out', 3237, 3295);
    await q.walk('to al kharid north gap', [{ x: 3284, z: 3325, tol: 3 }]);
}

try {
    await ensureTutorialSkipped(q, SWEEP);

    const starterGear = [ID.sword, ID.shield, ID.bronzeArrow]
        .map(id => q.inv().find((i: any) => i.id === id))
        .filter((it): it is NonNullable<typeof it> => !!it);
    if (starterGear.length > 0) {
        await batchProcess5PerTick(q, starterGear, it => {
            const op = (it.optionsWithIndex ?? []).find((o: any) => /wear|wield/i.test(o.text ?? ''))?.opIndex ?? 2;
            return q.s.direct({ type: 'useInventoryItem', slot: it.slot, optionIndex: op, reason: 'SDK 1t starter equip' });
        });
        await waitTicks(q.s, 1);
    }

    const requiredComplete = ["Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost'];
    for (const qName of requiredComplete) {
        if (questStateOf(q, qName) !== 'complete') {
            throw new Error(`sweep1-live requires prior completion of "${qName}" (state=${questStateOf(q, qName)})`);
        }
    }
    const requiredStarted = ['Rune Mysteries Quest', 'Lost City', 'Prince Ali Rescue'];
    for (const qName of requiredStarted) {
        const st = questStateOf(q, qName);
        if (st !== 'started' && st !== 'complete') {
            throw new Error(`sweep1-live requires prior start of "${qName}" (state=${st})`);
        }
    }

    // Ensure Dommik moulds (only if somehow missing)
    if (!q.has(ID.ringMould) || !q.has(ID.necklaceMould)) {
        await q.walk('to dommik', [{ x: 3321, z: 3194, tol: 1 }]);
        await q.openDoor('dommik door', 3321, 3192);
        await buyShopResilient(q, /^dommik$/i, [
            ...(!q.has(ID.ringMould) ? [{ nameOrRe: 'Ring mould', id: ID.ringMould, wantTotal: 1, stackable: false }] : []),
            ...(!q.has(ID.necklaceMould) ? [{ nameOrRe: 'Necklace mould', id: ID.necklaceMould, wantTotal: 1, stackable: false }] : []),
        ]);
        if (!q.has(ID.ringMould) || !q.has(ID.necklaceMould)) throw new Error('Missing Dommik moulds');
    }

    // Ensure 6 Bronze bars at Shantay Pass + opportunistically grab Feathers if in stock
    const needBars = Math.max(0, 6 - q.cnt(ID.bronzeBar));
    const needFeathersBefore = skillLvl(q, 'Fletching') >= 10 ? 0 : Math.max(0, 20 - q.cnt(ID.feather));
    if (needBars > 0 || needFeathersBefore > 0) {
        await q.walk('to shantay', [{ x: 3304, z: 3123, tol: 2 }]);
        if (needBars > 0) {
            await buyShopResilient(q, /^shantay$/i, [
                { nameOrRe: 'Bronze bar', id: ID.bronzeBar, wantTotal: 6, stackable: false },
            ]);
            if (q.cnt(ID.bronzeBar) < 6) throw new Error(`Shantay Bronze bars ${q.cnt(ID.bronzeBar)}/6`);
        }
        if (needFeathersBefore > 0) {
            await tryBuyShantayFeathers(needFeathersBefore);
            await attachHeldFeathers();
        }
    }

    if (skillLvl(q, 'Fletching') < 10) {
        await gatherChickenFeathersAndFletch();
    } else if (q.has(ID.feather) && q.has(ID.arrowShaft)) {
        await attachHeldFeathers();
    }

    logCheckpoint(q, SWEEP, tracker, {
        expectedQp: 3,
        expectedCompleted: ["Cook's Assistant", 'Sheep Shearer', 'The Restless Ghost'],
        expectedStarted: ['Rune Mysteries Quest', 'Lost City', 'Prince Ali Rescue'],
        expectedMinLevels: { Prayer: 47, Cooking: 30, Crafting: 22, Woodcutting: 11, Fletching: 10, Hitpoints: 10 },
        maxExitSlots: 20,
    });

    await safeEndQuest(q, true, `Sweep 1 complete ticks=${q.T()}`);
} catch (e) {
    await safeEscapeCombat(q.s).catch(() => {});
    recordDiscrepancy(SWEEP, 'Sweep 1 Live Execution Error', 'Clean completion', String(e), 'bug', q.T());
    await safeFailQuest(q, String(e));
}
