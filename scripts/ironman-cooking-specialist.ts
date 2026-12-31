// Iron Man, new account to 99 Cooking with no supply from another player.
// 1. Take the knife beside Lumbridge castle. Kill the chickens of the Lumbridge pen for the feathers. A catch takes one
//    feather. The fights also give the levels that keep the dark wizards of Draynor away.
// 2. Chop a log and net shrimps at Draynor to Fishing 20.
// 3. Take the 25 coins of the tutorial from the Draynor bank. Buy a fly rod and the last feathers from Gerrant.
// 4. Catch trout and salmon at the Lumbridge river and cook them on fires beside it (runLumbridgeFlyCooking, FISH_COOK_ONLY).
// Each step looks at the pack and the levels first, so a stopped run goes on where it stands.
// Usage: bun scripts/ironman-cooking-specialist.ts <account> [CAP=7000] [FEATHERS=520] [PENS=3229,3298/3188,3278] [PEN_END=2000]
import { existsSync } from 'node:fs';
import { gatherItems } from '../packages/core/src/gather';
import type { Session } from '../packages/core/src/inprocess';
import { hasIronmanLossGate } from '../packages/core/src/ironman-loss-gate';
import { componentId } from '../packages/core/src/logout';
import { setCombatStyleSeen } from '../packages/core/src/open-board-style';
import { waitUntil } from '../packages/core/src/ticks';
import { parseWaitOffline, waitOfflineText } from '../packages/core/src/wait-offline';
import { getWorld } from '../packages/core/src/bot';
import { openShopNpc } from '../packages/workers/src/bank-artisan/amulet-trip';
import { createFishingDriver, runLumbridgeFlyCooking, runStagedFishing } from '../packages/workers/src/gather/fishing';
import { burstShopBuy, GERRANT_SHOP, LUMBRIDGE_PENS, runFeathersAtPens } from '../packages/workers/src/gather/foraging';
import { chopRiverLog, normalTrees } from '../packages/workers/src/gather/river-fire';
import { normalizeGatherConfig } from '../packages/workers/src/gather/types';
import { attachIronmanShopGuard } from '../packages/workers/src/market/ironman-shop-guard';
import { eatAnyFood, navigateWorld, restockAtBank } from '../packages/workers/src/shared/specialist-common';
import { finish, itemQty, openBot, skipTutorialFast, waitTicks } from './gathering-specialist-lib';

const COINS = 995, KNIFE = 946, LOGS = 1511, NET = 303, FLY_ROD = 309, FEATHER = 314, RAW_SHRIMPS = 317;
const BRONZE_AXE = 1351, TINDERBOX = 590, BRONZE_SWORD = 1277, WOODEN_SHIELD = 1171, BREAD = 2309, SHRIMPS = 315;
const XP_99 = 998_458;
/** The bank of a new account holds 25 coins (tutorial.rs2 tutorial_complete). A fly rod costs 5, a feather 2. */
const BANK_COINS = 25, ROD_COINS = 5;
/** Trees on the road into Draynor, and the net spots there. */
const ROAD_TREES = { x: 3104, z: 3257 }, DRAYNOR_SPOTS = { x: 3087, z: 3229 }, DRAYNOR_BANK = { x: 3092, z: 3245, level: 0 };
/** Fly fishing takes Fishing 20 (freshfish.rs2). */
const FLY_LEVEL = 20;
/** Bread heals 5 and shrimps 3. A chicken hits 1. */
const EAT_AT = 4;
const TRAVEL_KEEP: ReadonlySet<number> = new Set([COINS, KNIFE, LOGS, NET, FLY_ROD, FEATHER, RAW_SHRIMPS, BRONZE_AXE, TINDERBOX, BRONZE_SWORD, WOODEN_SHIELD, BREAD, SHRIMPS]);
const RIVER_KEEP: ReadonlySet<number> = new Set([KNIFE, LOGS, FLY_ROD, FEATHER, RAW_SHRIMPS, BRONZE_AXE, TINDERBOX]);
const USER_EVENTS = 5;

/** The feathers that the coins of the tutorial buy at 2 each, and a shortfall that the river worker gets itself. */
const SHOP_FEATHERS = 10, RIVER_SHORTFALL = 60;
/**
 * The tick of the script at which the route leaves the pens with the feathers it has, when these fill three loads or more.
 * Three seeds with free pens had all of them at 1,198 to 1,560. The river worker comes back for the rest.
 */
const PEN_END = 2_000, LEAST_FEATHERS = 66;
/** Gerrant gets a rod each 100 ticks (port_sarim.inv fishingshop). The runner waits that long logged out and plays the step again. */
const ROD_RESTOCK = 100;
export const noRodText = (): string => `next acquisition: Gerrant has no fly fishing rod, contested (${waitOfflineText(ROD_RESTOCK)})`;

export type CookStep = 'knife' | 'feathers' | 'shrimps' | 'rod' | 'river';
/** The next step of the route for what the account has. */
export function cookStep(o: { knife: boolean; rod: boolean; fishing: number; feathers: number; cookingXp: number; target: number; late?: boolean }): CookStep {
    if (!o.knife) return 'knife';
    const ready = o.rod && o.fishing >= FLY_LEVEL;
    // A run that stopped at the river comes back with fewer feathers and more Cooking XP.
    const need = ready ? Math.ceil(o.target * Math.max(0, 1 - o.cookingXp / XP_99)) - RIVER_SHORTFALL : o.target - SHOP_FEATHERS;
    if (o.feathers < (o.late ? Math.min(need, LEAST_FEATHERS) : need)) return 'feathers';
    return o.fishing < FLY_LEVEL ? 'shrimps' : o.rod ? 'river' : 'rod';
}

const base = (s: Session, skill: string) => s.sdk.getSkill(skill)?.baseLevel ?? 0;
const cookXp = (s: Session) => s.sdk.getSkillXp('Cooking') ?? 0;

async function dropExcept(s: Session, keep: ReadonlySet<number>, stop: () => boolean): Promise<void> {
    for (let i = 0; i < 8 && !stop(); i++) {
        const junk = s.sdk.getInventory().filter(x => !keep.has(x.id));
        if (!junk.length) return;
        await Promise.all(junk.slice(0, USER_EVENTS).map(x => s.direct({ type: 'dropItem', slot: x.slot, reason: 'SDK' })));
        await waitTicks(s, 1);
    }
}

async function wield(s: Session, id: number, stop: () => boolean): Promise<void> {
    const worn = () => s.sdk.getEquipment().some(e => e.id === id);
    const item = s.sdk.getInventory().find(i => i.id === id);
    const op = item?.optionsWithIndex?.find(o => /^(wield|wear)$/i.test(o.text));
    if (worn() || !item || !op) return;
    await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op.opIndex, reason: 'SDK' });
    await waitUntil(s, () => stop() || worn(), { timeoutTicks: 3 });
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    const account = args.find(a => !a.includes('='));
    if (!account) throw Error('usage: bun scripts/ironman-cooking-specialist.ts <account> [CAP=7000] [FEATHERS=520]');
    const setting = (key: string, fallback: string) => args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? process.env[key] ?? fallback;
    const cap = Number(setting('CAP', '7000')), target = Number(setting('FEATHERS', '520')), penEnd = Number(setting('PEN_END', String(PEN_END)));
    let stopFlag = false, stopReason = '';
    const main = await openBot(account, {
        onStop: async (_s, why) => { stopReason ||= why; stopFlag = true; },
        onSessionEnd: async (sess, detail) => { await finish([sess], false, `unexpected end: ${detail}`); },
    });
    const start = main.tick();
    const elapsed = () => main.tick() - start;
    const stop = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;
    const at = () => main.sdk.getState()?.player;
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} at=${at()?.worldX},${at()?.worldZ} coins=${itemQty(main, COINS)} feathers=${itemQty(main, FEATHER)} fishing=${base(main, 'Fishing')} cooking=${base(main, 'Cooking')} hp=${at()?.hp}`);
    const walk = (to: { x: number; z: number; level?: number }) => navigateWorld(main, to.x, to.z, to.level ?? 0);
    const step = () => cookStep({
        knife: itemQty(main, KNIFE) > 0, rod: itemQty(main, FLY_ROD) > 0, fishing: base(main, 'Fishing'),
        feathers: itemQty(main, FEATHER), cookingXp: cookXp(main), target, late: elapsed() >= penEnd,
    });
    const chopOne = () => chopRiverLog(main, { log: LOGS, over: stop, pick: trees => [...trees].sort((a, b) => a.distance - b.distance)[0] });
    const off = hasIronmanLossGate(main.client) ? attachIronmanShopGuard(main, { account }) : undefined;

    const steps: Record<Exclude<CookStep, 'river'>, () => Promise<void>> = {
        knife: async () => {
            await dropExcept(main, TRAVEL_KEEP, stop);
            await wield(main, BRONZE_SWORD, stop);
            await wield(main, WOODEN_SHIELD, stop);
            const why = await gatherItems(main, await getWorld(), [{ id: KNIFE, count: 1, how: 'spawn' }], undefined, { destination: { ...DRAYNOR_SPOTS, level: 0 } });
            if (why) throw Error(`knife: ${why}`);
        },
        shrimps: async () => {
            if (itemQty(main, LOGS) < 1 && !normalTrees(main.sdk.getState()?.nearbyLocs ?? []).some(l => l.distance <= 12)) await walk(ROAD_TREES);
            phase('trees');
            if (itemQty(main, LOGS) < 1 && !(await chopOne())) throw Error('no tree gave a log for the knife reset');
            phase('log');
            await walk(DRAYNOR_SPOTS);
            phase('draynor');
            // The knife reset gives a roll in 3 ticks in place of 5. A spot that moves away ends a catch, and the next look finds it.
            await runStagedFishing(createFishingDriver(main, stop), {
                method: 'net', amount: 28, cap: Math.max(1, cap - elapsed()), maxAttempts: 200, progressTicks: 200, xpRate: 25,
                untilLevel: FLY_LEVEL, knife: { make1: componentId('skill_multi3:make1_a') },
            });
        },
        rod: async () => {
            if (itemQty(main, COINS) < ROD_COINS) {
                await restockAtBank(main, DRAYNOR_BANK, COINS, BANK_COINS, TRAVEL_KEEP, stop, main.tick() + 80);
                phase('bank');
            }
            await walk(GERRANT_SHOP);
            await openShopNpc(main, /^gerrant$/i, 'fly fishing');
            await waitUntil(main, () => stop() || (main.sdk.getState()?.shop?.shopItems ?? []).length > 0, { timeoutTicks: 5 });
            const rods = main.sdk.getState()?.shop?.shopItems.find(i => i.id === FLY_ROD);
            if (rods?.count === 0) {
                await main.direct({ type: 'closeModal', reason: 'SDK' });
                throw Error(noRodText());
            }
            await burstShopBuy(main, /^fly fishing rod$/i, 1, stop);
            if (itemQty(main, FLY_ROD) > 0) await burstShopBuy(main, /^feather$/i, target, stop);
            await main.direct({ type: 'closeModal', reason: 'SDK' });
            if (itemQty(main, FLY_ROD) < 1) throw Error('Gerrant sold no fly fishing rod');
        },
        feathers: async () => {
            await wield(main, BRONZE_SWORD, stop);
            // Style 1 of a sword is the aggressive stab: a higher hit kills a chicken of 3 Hitpoints in one blow.
            const style = await setCombatStyleSeen(main, () => main.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' }),
                () => main.sdk.getState()?.combatStyle?.currentStyle === 1);
            if (!style) throw Error('the sword kept its style');
            await runFeathersAtPens(main, {
                pens: setting('PENS', LUMBRIDGE_PENS.join('/')).split('/'), target: target - SHOP_FEATHERS, ticks: Math.max(1, cap - elapsed()),
                stop: () => stop() || (elapsed() >= penEnd && itemQty(main, FEATHER) >= LEAST_FEATHERS),
                guard: async () => { if ((at()?.hp ?? 10) <= EAT_AT) await eatAnyFood(main); },
            });
        },
    };

    let ok = false, detail = '';
    try {
        await skipTutorialFast(main, stop);
        phase('tutorial');
        let faults = 0;
        for (let next = step(); next !== 'river' && !stop(); next = step()) {
            try {
                await steps[next]();
            } catch (e) {
                // A spot that moved, a random event or a full shop queue: the same step plays again from the pack.
                if (stop() || ++faults > 6 || parseWaitOffline(String(e)) !== null) throw e;
                console.log(`COOK_AGAIN ${next} ${String((e as Error)?.message ?? e).slice(0, 160)}`);
                await waitTicks(main, 1);
            }
            phase(next);
        }
        if (!stop()) {
            await wield(main, BRONZE_AXE, stop);
            await dropExcept(main, RIVER_KEEP, stop);
            const out = await runLumbridgeFlyCooking(main, normalizeGatherConfig({
                skill: 'fishing', method: 'staged', args: ['FISH_KNIFE=1', 'FISH_COOK_99=1', 'FISH_COOK_ONLY=1', `CAP=${Math.max(1, cap - elapsed())}`],
            }), stop);
            console.log(`RIVER ${out.resultLine ?? out.detail}`);
            if (!out.ok) detail = String(out.detail);
        }
        ok = cookXp(main) >= XP_99;
    } catch (e) { detail = String((e as Error)?.stack ?? e).slice(0, 400); }
    off?.();
    await finish([main], ok, `level=${base(main, 'Cooking')} xp=${cookXp(main)} totalTicks=${elapsed()} coins=${itemQty(main, COINS)} at=${at()?.worldX},${at()?.worldZ},${at()?.level} ${detail}${stopReason ? ` stop=${stopReason}` : ''}`);
}
