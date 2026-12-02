import { existsSync } from 'node:fs';
import { levelForXp, xpForLevel } from '../packages/planner/src/curve';
import {
    openHelperAndMain,
    skipTutorialFast,
    startHelperTradeArm,
    receiveTradeFast,
    finish,
    waitTicks,
    slotOfId,
} from './gathering-specialist-lib';

export const OBJ_HEADLESS_ARROW = 53;
export const OBJ_FEATHER = 314;

export interface FletchArrowTier {
    readonly name: string;
    readonly tipId: number;
    readonly reqLevel: number;
    readonly xpPerAction: number;
    readonly supplyTips: number;
}

// Exact 240 actions across 7 stackable slots (arrows-only ladder, 25x curve, 0 spare buffer).
export const FLETCHING_TIERS: readonly FletchArrowTier[] = [
    { name: 'bronze', tipId: 39, reqLevel: 1, xpPerAction: 487.5, supplyTips: 60 },
    { name: 'iron', tipId: 40, reqLevel: 15, xpPerAction: 937.5, supplyTips: 90 },
    { name: 'steel', tipId: 41, reqLevel: 30, xpPerAction: 1875, supplyTips: 135 },
    { name: 'mithril', tipId: 42, reqLevel: 45, xpPerAction: 2812.5, supplyTips: 225 },
    { name: 'adamant', tipId: 43, reqLevel: 60, xpPerAction: 3750, supplyTips: 495 },
    { name: 'rune', tipId: 44, reqLevel: 75, xpPerAction: 4687.5, supplyTips: 2595 },
];

// Opt-in dart tiers (darts.dbrow: 10 darts/action at 5 actions/tick -> Rune darts at 81 = 4,700 XP/action).
export const FLETCHING_DART_TIERS: readonly FletchArrowTier[] = [
    { name: 'bronze_dart', tipId: 819, reqLevel: 1, xpPerAction: 450, supplyTips: 50 },
    { name: 'iron_dart', tipId: 820, reqLevel: 22, xpPerAction: 950, supplyTips: 70 },
    { name: 'steel_dart', tipId: 821, reqLevel: 37, xpPerAction: 1875, supplyTips: 110 },
    { name: 'mithril_dart', tipId: 822, reqLevel: 52, xpPerAction: 2800, supplyTips: 180 },
    { name: 'adamant_dart', tipId: 823, reqLevel: 67, xpPerAction: 3750, supplyTips: 390 },
    { name: 'rune_dart', tipId: 824, reqLevel: 81, xpPerAction: 4700, supplyTips: 1600 },
];

export const FLETCHING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_HEADLESS_ARROW]: 3600,
    ...Object.fromEntries(FLETCHING_TIERS.map(t => [t.tipId, t.supplyTips])),
};

export function pickNextFletchDartTier(xp: number, counts: Readonly<Record<number, number>>): FletchArrowTier | null {
    const lvl = levelForXp(xp);
    if ((counts[OBJ_FEATHER] ?? 0) < 10) return null;
    for (let i = FLETCHING_DART_TIERS.length - 1; i >= 0; i--) {
        const tier = FLETCHING_DART_TIERS[i]!;
        if (lvl >= tier.reqLevel && (counts[tier.tipId] ?? 0) >= 10) return tier;
    }
    return null;
}

export function planFletchingActionCounts(): { actions: number; xp: number; byTier: Record<string, number> } {
    const goal = xpForLevel(99);
    let xp = 0;
    let actions = 0;
    const byTier: Record<string, number> = {};
    while (xp < goal) {
        const lvl = levelForXp(xp);
        const tier = [...FLETCHING_TIERS].reverse().find(t => lvl >= t.reqLevel)!;
        xp += tier.xpPerAction;
        actions++;
        byTier[tier.name] = (byTier[tier.name] ?? 0) + 1;
    }
    return { actions, xp, byTier };
}

export function pickNextFletchTier(xp: number, counts: Readonly<Record<number, number>>): FletchArrowTier | null {
    const lvl = levelForXp(xp);
    if ((counts[OBJ_HEADLESS_ARROW] ?? 0) < 15) return null;
    for (let i = FLETCHING_TIERS.length - 1; i >= 0; i--) {
        const tier = FLETCHING_TIERS[i]!;
        if (lvl >= tier.reqLevel && (counts[tier.tipId] ?? 0) >= 15) return tier;
    }
    return null;
}

if (import.meta.main) {
    const account = process.argv[2];
    const helperName = process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`;
    const cap = Number(process.env.CAP ?? 200);
    if (!account) throw Error('usage: bun scripts/fletching-specialist.ts <account> [helperAccount]');

    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let ok = false;
    let detail = '';

    const arm = startHelperTradeArm(helper, main.name, isStopped);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        const tradeTicks = await receiveTradeFast(main, helper, FLETCHING_SPECIALIST_SUPPLIES, isStopped, arm);
        const fletchStart = main.tick() - t0;

        let actionsSent = 0;
        const goalXp = xpForLevel(99);

        while (!isStopped()) {
            const lvl = main.sdk.getSkill('Fletching')?.baseLevel ?? 1;
            const xp = main.sdk.getSkillXp('Fletching') ?? 0;
            if (lvl >= 99 || xp >= goalXp) {
                ok = true;
                break;
            }

            const headlessSlot = slotOfId(main, OBJ_HEADLESS_ARROW);
            const featherSlot = slotOfId(main, OBJ_FEATHER);
            if (headlessSlot === undefined && featherSlot === undefined) throw Error('missing headless arrows or feathers after trade');

            const inv = main.sdk.getInventory();
            const counts: Record<number, number> = {};
            const slots: Record<number, number> = {};
            for (const item of inv) {
                counts[item.id] = (counts[item.id] ?? 0) + item.count;
                if (slots[item.id] === undefined) slots[item.id] = item.slot;
            }

            let simXp = xp;
            let burst = 0;
            const acts: Promise<unknown>[] = [];
            while (burst < 5 && simXp < goalXp) {
                const dartTier = featherSlot !== undefined ? pickNextFletchDartTier(simXp, counts) : null;
                const arrowTier = headlessSlot !== undefined ? pickNextFletchTier(simXp, counts) : null;
                if (dartTier && (!arrowTier || dartTier.xpPerAction >= arrowTier.xpPerAction)) {
                    const tipSlot = slots[dartTier.tipId];
                    if (tipSlot === undefined || featherSlot === undefined) break;
                    acts.push(main.direct({ type: 'useItemOnItem', sourceSlot: tipSlot, targetSlot: featherSlot, reason: 'SDK' }));
                    counts[OBJ_FEATHER] = (counts[OBJ_FEATHER] ?? 0) - 10;
                    counts[dartTier.tipId] = (counts[dartTier.tipId] ?? 0) - 10;
                    simXp += dartTier.xpPerAction;
                    burst++;
                    actionsSent++;
                } else if (arrowTier && headlessSlot !== undefined) {
                    const tipSlot = slots[arrowTier.tipId];
                    if (tipSlot === undefined) break;
                    acts.push(main.direct({ type: 'useItemOnItem', sourceSlot: tipSlot, targetSlot: headlessSlot, reason: 'SDK' }));
                    counts[OBJ_HEADLESS_ARROW] = (counts[OBJ_HEADLESS_ARROW] ?? 0) - 15;
                    counts[arrowTier.tipId] = (counts[arrowTier.tipId] ?? 0) - 15;
                    simXp += arrowTier.xpPerAction;
                    burst++;
                    actionsSent++;
                } else {
                    break;
                }
            }
            if (burst === 0) throw Error(`stalled at xp=${xp} counts=${JSON.stringify(counts)}`);
            await Promise.all(acts);
            await waitTicks(main, 1);
        }

        const totalTicks = main.tick() - t0;
        const finalLvl = main.sdk.getSkill('Fletching')?.baseLevel ?? 0;
        const finalXp = main.sdk.getSkillXp('Fletching') ?? 0;
        ok = ok && finalLvl >= 99;
        detail = `level=${finalLvl} xp=${finalXp} ticks=${totalTicks} tut=${tutTicks} trade=${tradeTicks} fletchStart=${fletchStart} actions=${actionsSent}`;
    } catch (error) {
        detail = String(error);
    } finally {
        arm.close();
    }

    await finish([helper, main].filter((s): s is NonNullable<typeof s> => !!s), ok, detail);
}
