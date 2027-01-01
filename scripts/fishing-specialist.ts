import { existsSync } from 'node:fs';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { createFishingDriver, runStagedFishing } from '../packages/workers/src/gather/fishing';
import { dropSlotsBurst } from '../packages/workers/src/gather/knife-reset';
import {
    clearStarterPack, crewFaults, CrewClock, FISHING_CREW_SUPPLIES, placeGuard, runFishingCaster, runFishingGuard, tilesBetween,
    travelToCaroline, travelToSeersRiver, CAROLINE_TILE, SEERS_RIVER_TILE,
} from '../packages/workers/src/logistics/fishing-crew';
import { CAMELOT_LANDING } from '../packages/workers/src/logistics/smithing-relay';
import { runSeaSlugQuest } from './generated/quest-seaslug';
import { FM_LIGHT_OPOBJ, OBJ_TINDERBOX, OBJ_OAK_LOGS } from './firemaking-specialist';
import {
    externalSupplierName,
    openHelperAndMain,
    skipTutorialFast,
    startHelperTradeArm,
    receiveTradeFast,
    settleHelper,
    rubTeleport,
    walkWaypointsSafe,
    sailBrimhavenToArdougne,
    slotOfId,
    SKILL_MULTI3_MAKE1_A,
    OBJ_COINS,
    OBJ_KNIFE,
    OBJ_LOGS,
    OBJ_GLORY_4,
} from './gathering-specialist-lib';

export const OBJ_FLY_ROD = 309;
export const OBJ_FEATHER = 314;
export const OBJ_TORCH_UNLIT = 596;
export const OBJ_SWAMP_PASTE = 1941;

export const FISHING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_FLY_ROD]: 1,
    [OBJ_FEATHER]: 1200,
    [OBJ_TORCH_UNLIT]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_COINS]: 100,
    [OBJ_LOGS]: 4,
    [OBJ_OAK_LOGS]: 4,
    [OBJ_GLORY_4]: 1,
    [OBJ_SWAMP_PASTE]: 1,
};

export const FISHING_GLORY_IDS = [1712, 1710, 1708, 1706] as const;

async function dropNonTinderboxTutorialItems(main: Session, stop: () => boolean): Promise<void> {
    for (let tick = 0; tick < 6 && !stop(); tick++) {
        let keptTinderbox = false;
        const dropList = main.sdk.getInventory().filter(it => {
            if (!keptTinderbox && it.id === OBJ_TINDERBOX) {
                keptTinderbox = true;
                return false;
            }
            return true;
        });
        if (dropList.length === 0) return;
        await dropSlotsBurst(a => main.direct(a), dropList.map(it => it.slot), { perTick: 5 });
        if (dropList.length > 5) await waitTicks(main, 1);
    }
}

const FISHING_FM_TILES: readonly [number, number][] = [
    [3222, 3222],
    [3221, 3222],
    [3220, 3222],
    [3219, 3222],
    [3222, 3221],
    [3221, 3221],
];

async function trainFiremakingTo30(main: Session, stop: () => boolean): Promise<void> {
    const plan = [
        OBJ_LOGS, OBJ_LOGS,
        OBJ_OAK_LOGS, OBJ_OAK_LOGS, OBJ_OAK_LOGS, OBJ_OAK_LOGS,
    ];
    const runOn = () => ((main.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
    if (!runOn() && (main.sdk.getState()?.player?.runEnergy ?? 0) >= 10) {
        await main.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
    }
    for (let i = 0; i < plan.length && !stop(); i++) {
        if ((main.sdk.getSkill('Firemaking')?.baseLevel ?? 1) >= 30) return;
        const itemId = plan[i]!;
        const [tx, tz] = FISHING_FM_TILES[i]!;
        while (!stop()) {
            const p = main.sdk.getState()?.player;
            if (p && p.worldX === tx && p.worldZ === tz) break;
            if (main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen) {
                await main.direct({ type: 'closeModal', reason: 'SDK' });
            }
            if (p && Math.max(Math.abs(p.worldX - tx), Math.abs(p.worldZ - tz)) <= 8) {
                await main.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                const moved = await waitUntil(
                    main,
                    () => {
                        const me = main.sdk.getState()?.player;
                        return stop() || (!!me && me.worldX === tx && me.worldZ === tz);
                    },
                    { timeoutTicks: 6 },
                );
                if (moved) break;
            }
            await main.bot.walkTo(tx, tz, 0);
        }
        if (stop()) return;
        const tboxSlot = slotOfId(main, OBJ_TINDERBOX);
        const logSlot = slotOfId(main, itemId);
        if (tboxSlot === undefined || logSlot === undefined) {
            throw Error(`missing tinderbox/log for FM 30 step ${i} tbox=${tboxSlot} log=${logSlot}`);
        }
        const beforeXp = main.sdk.getSkillXp('Firemaking') ?? 0;
        const sentTick = main.tick();
        const lightInvOp = { type: 'useItemOnItem', sourceSlot: tboxSlot, targetSlot: logSlot, reason: 'SDK' } as const;
        const lightGroundOp = { type: 'interactGroundItem', x: tx, z: tz, itemId, optionIndex: FM_LIGHT_OPOBJ, reason: 'SDK' } as const;
        const groundHas = () =>
            ((main.sdk.getState() as { groundItems?: { id: number; x: number; z: number }[] } | undefined)?.groundItems ?? []).some(
                g => g.id === itemId && g.x === tx && g.z === tz,
            );
        if (main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen) {
            await Promise.all([main.direct({ type: 'closeModal', reason: 'SDK' }), main.direct(lightInvOp)]);
        } else {
            await main.direct(lightInvOp);
        }
        while (!stop() && (main.sdk.getSkillXp('Firemaking') ?? 0) === beforeXp) {
            await waitTicks(main, 1);
            if ((main.sdk.getSkillXp('Firemaking') ?? 0) !== beforeXp) break;
            const dlgOpen = !!(main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen);
            const elapsed = main.tick() - sentTick;
            const retryInvSlot = !groundHas() && elapsed >= 4 ? slotOfId(main, itemId) : undefined;
            const retryTboxSlot = retryInvSlot !== undefined ? slotOfId(main, OBJ_TINDERBOX) : undefined;
            const retryOp = groundHas()
                ? lightGroundOp
                : retryInvSlot !== undefined && retryTboxSlot !== undefined
                    ? ({ type: 'useItemOnItem', sourceSlot: retryTboxSlot, targetSlot: retryInvSlot, reason: 'SDK' } as const)
                    : null;
            if (dlgOpen && retryOp) {
                await Promise.all([main.direct({ type: 'closeModal', reason: 'SDK' }), main.direct(retryOp)]);
            } else if (dlgOpen) {
                await main.direct({ type: 'closeModal', reason: 'SDK' });
            } else if (elapsed >= 4 && elapsed % 4 === 0 && retryOp) {
                await main.direct(retryOp);
            }
        }
    }
}

/** Sea Slug from Caroline: 179,375 Fishing XP, level 74. The run mode goes on again when the server turns it off. */
async function seaSlug(main: Session, isStopped: () => boolean, ticksLeft: () => number): Promise<void> {
    let lastQuestRunClick = -10;
    const offQuestRunWatch = main.onTick(() => {
        if (isStopped()) return;
        const p = main.sdk.getState()?.player;
        if (!p) return;
        const now = main.tick();
        const runOn = ((main.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
        if (!runOn && p.runEnergy >= 10 && now - lastQuestRunClick >= 2) {
            lastQuestRunClick = now;
            void main.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
        }
    });
    try {
        const done = await runSeaSlugQuest(main, {
            keepAlive: true,
            eatAt: 0,
            stop: isStopped,
            cap: Math.max(400, ticksLeft()),
        });
        if (!done) throw Error('Sea Slug did not finish');
    } finally {
        offQuestRunWatch();
    }
}

async function flyFishTo99(main: Session, isStopped: () => boolean, ticksLeft: () => number): Promise<void> {
    const driver = createFishingDriver(main, isStopped);
    const knife = process.env.FISH_KNIFE === '0' ? undefined : { make1: SKILL_MULTI3_MAKE1_A, drop: true };

    if ((main.sdk.getSkill('Fishing')?.baseLevel ?? 1) < 99) {
        await runStagedFishing(driver, {
            method: 'fly',
            amount: 3000,
            untilLevel: 99,
            cap: Math.max(200, ticksLeft()),
            maxAttempts: 2500,
            progressTicks: 420,
            xpRate: 25,
            knife,
        });
    }
}

/** `CASTER=name GUARD=name` as arguments or in the environment. Both or none. */
export function fishingCrew(argv: readonly string[], env: Record<string, string | undefined>): { caster: string; guard: string } | undefined {
    const value = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) || env[key] || undefined;
    const caster = value('CASTER'), guard = value('GUARD');
    if (!caster && !guard) return undefined;
    if (!caster || !guard) throw Error(`the fishing crew needs CASTER and GUARD, ${caster ? 'GUARD' : 'CASTER'} is missing`);
    return { caster, guard };
}

/** The route with a caster and a guard (packages/workers/src/logistics/fishing-crew.ts). All four accounts run in this process. */
async function runWithCrew(account: string, helperName: string, crew: { caster: string; guard: string }, cap: number): Promise<void> {
    let halt = false;
    const onStop = async () => { halt = true; };
    const stopFile = () => existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all');
    const clock = new CrewClock();
    await tilesBetween(CAMELOT_LANDING, CAROLINE_TILE);
    await tilesBetween(CAMELOT_LANDING, SEERS_RIVER_TILE);

    // The clock of the new account starts at its login, so the helpers stand ready before it.
    const guard = await openBot(crew.guard, { onStop });
    const helper = await openBot(helperName, { onStop });
    const caster = await openBot(crew.caster, { onStop });
    const faults = crewFaults(helper.sdk.getInventory(), { magic: caster.sdk.getSkill('Magic')?.level ?? 1, items: caster.sdk.getInventory() });
    if (faults.length === 0) await placeGuard(guard, () => halt).catch(e => { faults.push(`guard: ${String(e)}`); });
    if (faults.length > 0 || halt || stopFile()) {
        await finish([guard, helper, caster], false, `the crew is not ready: ${faults.join(', ') || 'stopped'}`);
        return;
    }

    const main = await openBot(account, { onStop });
    const t0 = main.tick(), since = () => main.tick() - t0;
    const isStopped = () => halt || stopFile() || since() >= cap;
    const guardJob = runFishingGuard(guard, clock, isStopped).catch(e => { console.log(`WARN fishing guard: ${String(e)}`); });
    let casterOnline = true, helperDone: Promise<void> | undefined, readyForTrade = false, ok = false, detail = '';
    const casterJob = runFishingCaster(caster, main.name, clock, isStopped)
        .then(async () => { await settleHelper(caster); casterOnline = false; })
        .catch(e => { console.log(`WARN fishing caster: ${String(e)}`); });
    const arm = startHelperTradeArm(helper, main.name, isStopped, () => readyForTrade);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        await clearStarterPack(main, isStopped);
        readyForTrade = true;
        const tradeTicks = await receiveTradeFast(main, helper, FISHING_CREW_SUPPLIES, isStopped, arm);
        helperDone = settleHelper(helper).catch(err => { console.log(`WARN helper settle: ${String(err)}`); });
        clock.set('traded');
        await travelToCaroline(main, clock, isStopped);
        const fmDone = since();
        await seaSlug(main, isStopped, () => cap - since());
        const questDone = since();
        await travelToSeersRiver(main, clock, isStopped);
        const flyStart = since();
        await flyFishTo99(main, isStopped, () => cap - since());
        const lvl = main.sdk.getSkill('Fishing')?.baseLevel ?? 0;
        ok = lvl >= 99;
        detail = `level=${lvl} xp=${main.sdk.getSkillXp('Fishing') ?? 0} ticks=${since()} tut=${tutTicks} trade=${tradeTicks} fmDone=${fmDone} seaSlug=${questDone} flyStart=${flyStart}`;
    } catch (error) {
        detail = `${String(error)} ticks=${since()}`;
    } finally {
        arm.close();
        clock.set('over');
    }
    await Promise.all([guardJob, casterJob, helperDone]);
    await finish([main, guard, ...(casterOnline ? [caster] : []), ...(helperDone ? [] : [helper])], ok, detail);
}

if (import.meta.main) {
    const account = process.argv[2];
    const helperName = process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`;
    const cap = Number(process.env.CAP ?? 3600);
    if (!account) throw Error('usage: bun scripts/fishing-specialist.ts <account> [helperAccount] [CASTER=account GUARD=account]');
    const crew = fishingCrew(process.argv.slice(3), process.env);
    if (crew) {
        if (externalSupplierName()) throw Error('the fishing crew runs its supplier in this process: remove SUPPLIER');
        await runWithCrew(account, helperName, crew, cap);
        process.exit(process.exitCode ?? 0);
    }

    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let helperDone: Promise<void> | undefined;
    let ok = false;
    let detail = '';

    let readyForTrade = false;
    const arm = startHelperTradeArm(helper, main.name, isStopped, () => readyForTrade);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        await dropNonTinderboxTutorialItems(main, isStopped);
        readyForTrade = true;
        const tradeTicks = await receiveTradeFast(main, helper, FISHING_SPECIALIST_SUPPLIES, isStopped, arm, { [OBJ_GLORY_4]: [1710, 1708] });
        helperDone = settleHelper(helper).catch(err => {
            console.log(`WARN helper settle: ${String(err)}`);
        });

        await trainFiremakingTo30(main, isStopped);
        const fmDone = main.tick() - t0;

        // Karamja Glory option 2 -> Brimhaven dock -> Ardougne dock -> Witchaven Caroline for Sea Slug (179,375 Fishing XP).
        await rubTeleport(
            main,
            FISHING_GLORY_IDS,
            2,
            p => p.worldX >= 2900 && p.worldX <= 2960 && p.worldZ >= 3140 && p.worldZ <= 3200,
            isStopped,
        );
        await walkWaypointsSafe(main, [[2890, 3175, 4], [2850, 3175, 4], [2818, 3188, 4], [2788, 3212, 4], [2774, 3228, 3]], isStopped);
        await sailBrimhavenToArdougne(main, isStopped);
        await walkWaypointsSafe(main, [[2716, 3302, 2]], isStopped);

        await seaSlug(main, isStopped, () => cap - (main.tick() - t0));
        const questDone = main.tick() - t0;

        // Edgeville Glory option 1 -> Barbarian Village river west bank (3109,3434).
        await rubTeleport(
            main,
            FISHING_GLORY_IDS,
            1,
            p => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515,
            isStopped,
        );
        await walkWaypointsSafe(
            main,
            [[3098, 3465, 3], [3109, 3434, 1]],
            isStopped,
        );

        const flyStart = main.tick() - t0;
        await flyFishTo99(main, isStopped, () => cap - (main.tick() - t0));

        const totalTicks = main.tick() - t0;
        const lvl = main.sdk.getSkill('Fishing')?.baseLevel ?? 0;
        const xp = main.sdk.getSkillXp('Fishing') ?? 0;
        ok = lvl >= 99;
        detail = `level=${lvl} xp=${xp} ticks=${totalTicks} tut=${tutTicks} trade=${tradeTicks} fmDone=${fmDone} seaSlug=${questDone} flyStart=${flyStart}`;
    } catch (error) {
        detail = String(error);
    } finally {
        arm.close();
    }

    await helperDone;
    await finish(helper ? [main, helper] : [main], ok, detail);
}
