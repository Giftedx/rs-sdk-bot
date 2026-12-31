// Sequential isolated rehearsal chaining Haggis Stage 1 (haggis-first-five: Tutorial -> Trade 1 -> Al Kharid bank wine ->
// Cook's Assistant -> Relog Login-Wine + Fletch 99) -> Stage 2..7 on a fresh level-1 account with zero Super energy(4).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import type { Session } from '../../packages/core/src/inprocess';
import { PRACTICE_STARTUP_GB } from '../../packages/core/src/memory';
import { RESERVED_ACCOUNTS } from '../../packages/core/src/specialist-boards';
import { createBot } from '../../packages/practice/src/bots';
import { CRAFTING, objId } from '../../packages/practice/src/floor-bands';
import {
    bankProduction, clearDialogs, RATE_X, type Job,
    bankOpen,
    countId,
    dialogOpen,
    inv,
    meter,
    openBank,
    send,
    tick,
    withdrawN,
} from '../../packages/practice/src/floor-lib';
import { rsSdkRoot } from '../../packages/practice/src/paths';
import { applyPreset, PRESETS } from '../../packages/practice/src/presets';
import { planOrderFor, planRowSpec } from '../ironman-live-run/plan-stages';
import { planQuest, questerKey } from '../ironman-live-run/errand-stack';
import { runBotName } from '../../packages/practice/src/prove';
import { ISOLATED, pointBotAt, startIsolatedStack } from '../../packages/practice/src/rehearse';
import { simStatFile } from '../../packages/practice/src/stack';
import type { QuestClock } from '../../packages/practice/src/save-endpoint';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { serverLineOf } from '../../packages/core/src/bot-env-server';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { withdrawItemsBatchFast } from '../../packages/workers/src/bank-artisan/burst';
import { equipBatchFastOrBot, unequipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { castTeleport } from '../../packages/workers/src/runecraft/teleport-loop';
import { rechargePrayerNearest } from '../../packages/core/src/altar';
import { PRAYER_ALTARS } from '../../packages/core/src/altar-catalog';
import { getWorld } from '../../packages/core/src/bot';
import { openBankOrChest } from '../../packages/core/src/bank-trip';
import { carrierAltar } from '../../packages/workers/src/runecraft/altars';
import { enterBody, leaveBody } from '../../packages/workers/src/runecraft/carrier-bank';
import { slayerDelivery } from './bench-case-helpers';
import { readPracticeSave, relogsOfSave, saveClock, saveMetaOf } from '../../packages/core/src/player-save';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { runChild } from '../../packages/core/src/run-child';
import { runPrayer } from '../../packages/workers/src/bank-artisan/prayer';
import { DRAGON_BONES } from '../../packages/core/src/prayer-bones';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { loadItems } from '../../packages/knowledge/src/catalog-items';
import { boardsFromSnapshot, haggisActivities, haggisTravel, overallInputs, REHEARSAL_ROUTE, scheduleOverall, TRICKS } from '../../packages/planner/src/haggis';
import { stagingRequirements } from '../../packages/planner/src/supply-bill';
import { GLORY_IDS } from '../fast-skills-lib';
import { reachMageArena, spamChargeTo99 } from '../magic-specialist';
import { runSpiderGrind, SPIDERS_CENTRE, walkEdgevilleToSpiders } from '../ranged-specialist';
import { pickupCannon } from '../../packages/workers/src/combat/cannon';
import publicBoards from '../../packages/planner/src/public-hiscores.json';
import { onCourse, type Pos } from '../../packages/workers/src/agility/courses';
import { runQuestMageArena } from '../generated/quest-magearena';
import { FLETCHING_SPECIALIST_SUPPLIES } from '../fletching-specialist';
import { runDeliveredBankPrep, windToDraynor } from './haggis-tt-prep';
import { measureVampire10hp } from './haggis-stage-fast';
import {
    HELPER_SPAWN,
    OBJ_COINS,
    OBJ_GLORY_4,
    openBot,
    receiveTradeFast,
    skipTutorialFast,
    dropTutorialJunk,
    rubTeleport,
    settle,
    settleHelper,
    startHelperTradeArm,
    waitUntil,
    walkWaypointsSafe,
} from '../gathering-specialist-lib';
import {
    DEFAULT_WINE_COUNT,
    assertSafeRehearsalAccounts,
    buildFirstFiveSupplies,
    runHaggisFirstFive,
    runFletch99,
    cookAtKitchen,
    type FirstFivePhases,
} from './haggis-first-five';
import {
    DRAYNOR_BANK,
    OBJ_TINDERBOX,
    assertSafeStage2Accounts,
    buildStage2Plan,
    runHaggisStage2,
    type Stage2Phases,
} from './haggis-stage2';
import { buildStage3Plan, runHaggisStage3, type Stage3Phases } from './haggis-stage3';
import { buildStage4Plan, runHaggisStage4, type Stage4Phases } from './haggis-stage4';
import { buildStage5Plan, completeDoricQuestStage5, DORIC_SPOT, runHaggisStage5, type Stage5Phases } from './haggis-stage5';
import { runQuestBall } from '../generated/quest-ball';
import { buildStage6Plan, OBJ_HAMMER, runHaggisStage6, runSmithingTo99, type SmithJob, VARROCK_WEST_BANK_SPOT, type Stage6Phases } from './haggis-stage6';
import { buildStage7Plan, EDGEVILLE_BANK_SPOT, finishHerblore, gloryToDraynor, gloryToEdgeville, IMP_BEAD_IDS, impRewardReceived, runDruidicRitualLowCombat, runHaggisStage7, runImpCatcher, type Stage7Phases } from './haggis-stage7';

export const SUPER_ENERGY_IDS = [3016, 3018, 3020, 3022] as const;
const BANKER_SUFFIXES = ['k', 'l', 'm'] as const;
const DRAYNOR_BANKER_POS = { x: 3092, z: 3244, level: 0 } as const;

export interface StageSeqAccountSet {
    readonly mainName: string;
    readonly stage1HelperName: string;
    readonly bankerNames: readonly string[];
    readonly fmHelperNames: readonly string[];
}

export interface StageSeqPlan {
    readonly stage1Supplies: Readonly<Record<number, number>>;
    readonly packLogsCounts: ReadonlyArray<{ id: number; count: number }>;
    readonly bankerBatches: ReadonlyArray<ReadonlyArray<{ id: number; count: number }>>;
    readonly stage2to7Bank: ReadonlyArray<{ id: number; count: number }>;
    readonly fmHelperChunks: ReturnType<typeof buildStage2Plan>['helperChunks'];
}

export interface StageSeqPhases {
    readonly stage1: FirstFivePhases;
    readonly stage1To2Ticks: number;
    readonly stage2: Stage2Phases;
    readonly stage3: Stage3Phases;
    readonly stage4: Stage4Phases;
    readonly stage5: Stage5Phases;
    readonly stage6: Stage6Phases;
    readonly stage7: Stage7Phases;
    readonly sumStageTicks: number;
    readonly endPlaytime: number | null;
}

/** Merges bank item stacks across sequential stages, summing counts for shared item IDs. */
export function mergeBankStacks(
    ...lists: ReadonlyArray<ReadonlyArray<{ id: number; count: number }>>
): { id: number; count: number }[] {
    const merged = new Map<number, number>();
    for (const list of lists) {
        for (const item of list) {
            merged.set(item.id, (merged.get(item.id) ?? 0) + item.count);
        }
    }
    return [...merged.entries()].map(([id, count]) => ({ id, count }));
}

/** Loads itemId -> noted certId mapping from rs-sdk obj.pack. */
export function loadCertIdMap(packPath = join(rsSdkRoot(), 'server', 'content', 'pack', 'obj.pack')): Map<number, number> {
    const raw = readFileSync(packPath, 'utf8');
    const idToName = new Map<number, string>();
    const nameToId = new Map<string, number>();
    for (const line of raw.split(/\r?\n/)) {
        const m = /^(\d+)=(.+)$/.exec(line.trim());
        if (!m) continue;
        const id = Number(m[1]);
        const name = m[2]!;
        idToName.set(id, name);
        nameToId.set(name, id);
    }
    const certMap = new Map<number, number>();
    for (const [id, name] of idToName) {
        const certId = nameToId.get(`cert_${name}`);
        if (certId !== undefined) certMap.set(id, certId);
    }
    return certMap;
}

/** Validates main, Stage-1 helper, Draynor banker mules, and Stage-2 FM helper account names. */
export function assertSafeStageSeqAccounts(mainName: string): StageSeqAccountSet {
    const cleanMain = mainName.trim();
    const stage2 = assertSafeStage2Accounts(cleanMain, buildStage2Plan().helperChunks.length);
    if (cleanMain.length > 11) throw Error(`haggis-stage-seq: mainName "${cleanMain}" exceeds 11 chars`);
    const stage1HelperName = `${cleanMain}h`;
    assertSafeRehearsalAccounts(cleanMain, stage1HelperName);
    const bankerNames = BANKER_SUFFIXES.map(s => `${cleanMain}${s}`);
    const reserved = new Set(RESERVED_ACCOUNTS.map(n => n.toLowerCase()));
    for (const name of bankerNames) {
        if (reserved.has(name.toLowerCase())) {
            throw Error(`haggis-stage-seq: refuses reserved banker account ${name}`);
        }
    }
    return {
        mainName: stage2.mainName,
        stage1HelperName,
        bankerNames,
        fmHelperNames: stage2.helperNames,
    };
}

/** Builds Stage 1 supplies, Draynor banker note batches, and unified Stage 2..7 bank counts. */
export function buildStageSeqPlan(wineCount = DEFAULT_WINE_COUNT): StageSeqPlan {
    const s2 = buildStage2Plan();
    const s3 = buildStage3Plan();
    const s4 = buildStage4Plan();
    const s5 = buildStage5Plan();
    const s6 = buildStage6Plan();
    const s7 = buildStage7Plan();
    const packLogsCounts = mergeBankStacks(s2.packLogs.map(p => ({ id: p.id, count: 1 })));
    const stage2to7Bank = mergeBankStacks(
        s2.mainBank,
        s3.mainBank,
        s4.mainBank,
        s5.mainBank,
        s6.mainBank,
        s7.mainBank,
        [{ id: OBJ_GLORY_4, count: 1 }, { id: OBJ_TINDERBOX, count: 1 }],
        packLogsCounts,
    );
    const certMap = loadCertIdMap();
    const tradeableStacks = stage2to7Bank.map(item => ({
        id: certMap.get(item.id) ?? item.id,
        count: item.count,
    }));
    const bankerBatches: { id: number; count: number }[][] = [];
    for (let i = 0; i < tradeableStacks.length; i += 28) {
        bankerBatches.push(tradeableStacks.slice(i, i + 28));
    }
    if (bankerBatches.length > BANKER_SUFFIXES.length) {
        throw Error(`haggis-stage-seq: need ${bankerBatches.length} banker batches > ${BANKER_SUFFIXES.length} suffixes`);
    }
    return {
        stage1Supplies: buildFirstFiveSupplies(wineCount),
        packLogsCounts,
        bankerBatches,
        stage2to7Bank,
        fmHelperChunks: s2.helperChunks,
    };
}

function readPlaytimeTicks(account: string): number | null {
    try {
        return saveClock(readFileSync(playerSavePath(account))).playtime;
    } catch {
        return null;
    }
}

function ensurePackedGameAssets(): void {
    const engineDir = join(rsSdkRoot(), 'server', 'engine');
    const packed = join(engineDir, 'data', 'pack', 'server', 'script.dat');
    if (existsSync(packed)) return;
    console.log('Packing rs-sdk engine game assets for sequential Stage 1..7 rehearsal...');
    const res = Bun.spawnSync(['bun', 'run', 'build'], { cwd: engineDir, stdio: ['inherit', 'inherit', 'inherit'], windowsHide: true });
    if (res.exitCode !== 0 || !existsSync(packed)) throw Error(`failed packing rs-sdk game assets (exit=${res.exitCode})`);
}

async function depositAllOpenBank(main: Session, m: ReturnType<typeof meter>, isStopped: () => boolean): Promise<void> {
    if (dialogOpen(main)) await send(main, m, { type: 'closeModal' });
    if (await openBank(main, m) < 0) throw Error('haggis-stage-seq: bank did not open');
    const seen = new Set<number>();
    for (const it of inv(main)) {
        if (seen.has(it.id)) continue;
        seen.add(it.id);
        await send(main, m, { type: 'bankDeposit', slot: it.slot, amount: -1 });
    }
    const cleared = await waitUntil(main, () => inv(main).length === 0 || isStopped(), { timeoutTicks: 15 });
    if (!cleared || inv(main).length > 0) throw Error('haggis-stage-seq: failed clearing inventory at bank');
}

/** AIO practice only. One save carries the trade through Entrana and the Slayer handoff. */
async function stageSlayer(name: string, mode: string, courier?: string) {
    const key = mode === 'key-pack', whip = key || mode === 'deliver-whip';
    if (!key && !whip && mode !== 'deliver-dagger') throw Error('unknown Slayer preparation');
    assertSafeRehearsalAccounts(name, courier);
    if (!/^aiob[a-z0-9_]{1,7}$/i.test(name) || (key ? courier !== undefined : courier !== name + 'b')) throw Error('expected bench actors');
    const endpoint = (actor: string) => serverLineOf(readFileSync(resolveBotEnvPath(actor), 'utf8'));
    const server = endpoint(name);
    if (!server || !isLocalServer(server) || (courier && endpoint(courier) !== server)) throw Error('expected one practice server');
    const kit = slayerDelivery(whip);
    let stopped = false;
    const onStop = async () => { stopped = true; };
    // receiveTradeFast pipelines offers before the receiver accepts. Give the courier the earlier world slot.
    const helper = courier ? await openBot(courier, { onStop }) : undefined;
    let helperSettled = false;
    const main = await openBot(name, { onStop }).catch(async e => {
        if (helper) await settle([helper], false, 'receiver login failed');
        throw e;
    });
    const start = main.tick(), stop = () => stopped || main.tick() - start > 400;
    const m = meter(main, 'Slayer');
    try {
        await tick(main, 2);
        if (helper) {
            const expected = Object.fromEntries(kit.offer.map(i => [i.id, i.count]));
            try {
                if (inv(main).length) throw Error('delivery requires a clear pack');
                if (!kit.offer.every(i => countId(helper, i.id) === i.count)) throw Error('courier pack differs from staged offer');
                const arm = startHelperTradeArm(helper, name, stop, undefined, new Set(kit.offer.map(i => i.id)));
                await receiveTradeFast(main, helper, expected, stop, arm);
                if (!kit.offer.every(i => countId(main, i.id) === i.count)) throw Error('trade quantities differ');
            } catch (e) {
                const state = (s: Session) => [s.sdk.getState()?.nearbyPlayers.length, s.sdk.getTradeState().screen, inv(s).length];
                console.log('TRADE_STOP peers,screen,slots', state(main), state(helper));
                throw e;
            }
            helperSettled = true;
            await settleHelper(helper);
        } else {
            if (!await castTeleport(main, { spell: 'magic:varrock_teleport', x: 3212, z: 3424 }, stop)) throw Error('return to Varrock');
            await walkWaypointsSafe(main, [[3253, 3420, 2]], stop);
        }
        await depositAllOpenBank(main, m, stop);
        const banked = () => kit.bank.every(i => main.sdk.getState()?.bank?.items.some(b => b.id === i.id && b.count >= i.count));
        if (!key && !await waitUntil(main, banked, { timeoutTicks: 8 })) throw Error('bank did not confirm the delivery');
        await takeSlayerPack(main, key, stop, kit);
        if (!key && !await castTeleport(main, { spell: 'magic:lumbridge_teleport', x: 3222, z: 3218 }, stop)) {
            throw Error('Lumbridge arrival');
        }
        if (stop()) throw Error('Slayer preparation stopped');
    } catch (e) {
        if (helper && !helperSettled) await settle([helper], false, 'trade incomplete').catch(() => {});
        await settle([main], false, String(e)).catch(() => {});
        throw e;
    }
    const label = key ? mode : 'delivery-' + (whip ? 'whip' : 'dagger');
    if (!await settle([main], true, label + ' ticks=' + (main.tick() - start))) throw Error('Slayer preparation logout failed');
}

/** Teleports post-Stage-1 account from Lumbridge Kitchen to Draynor Bank, banks Stage 2..7 supplies via trade, and equips Stage 2 kit. */
export async function transitionStage1To2(
    mainName: string,
    bankerNames: readonly string[],
    plan: StageSeqPlan,
    cap = 250,
): Promise<number> {
    let stopFlag = false;
    let settling = false;
    const main = await openBot(mainName, {
        onStop: async () => { stopFlag = true; },
        onSessionEnd: async (_s, detail) => { if (!settling) throw Error(`unexpected stage1->2 end: ${detail}`); },
    });
    const t0 = main.tick();
    const isStopped = () => stopFlag || main.tick() - t0 >= cap;
    const m = meter(main, 'Firemaking');

    try {
        await tick(main, 2);
        await rubTeleport(
            main,
            GLORY_IDS,
            /draynor/i,
            p => p.level === 0 && p.worldX >= 3098 && p.worldX <= 3115 && p.worldZ >= 3240 && p.worldZ <= 3260,
            isStopped,
        );
        await walkWaypointsSafe(main, [[DRAYNOR_BANK.x, DRAYNOR_BANK.z, 2]], isStopped);

        await depositAllOpenBank(main, m, isStopped);
        await send(main, m, { type: 'closeModal' });
        await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });

        await bankDeliveries(main, mainName, bankerNames, plan.bankerBatches, m, isStopped, () => { stopFlag = true; });

        const stage2Need: { id: number; count: number }[] = [
            { id: OBJ_GLORY_4, count: 1 },
            { id: OBJ_TINDERBOX, count: 1 },
            ...plan.packLogsCounts,
        ];
        for (const req of stage2Need) {
            const bankSlot = main.sdk.getState()?.bank?.items.find(x => x.id === req.id && x.count >= req.count);
            if (!bankSlot) throw Error(`haggis-stage-seq: Draynor bank missing Stage 2 item ${req.id} (need ${req.count})`);
            await withdrawN(main, m, bankSlot.slot, req.count);
            const got = await waitUntil(main, () => countId(main, req.id) >= req.count, { timeoutTicks: 10 });
            if (!got) throw Error(`haggis-stage-seq: Stage 2 withdraw ${req.id} timed out`);
        }
        await send(main, m, { type: 'closeModal' });
        await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });

        const elapsed = main.tick() - t0;
        settling = true;
        const ok = await settle([main], inv(main).length === 28 && countId(main, OBJ_TINDERBOX) === 1, 'stage1->stage2 ready');
        if (!ok) throw Error(`haggis-stage-seq: transitionStage1To2 end check failed (inv=${inv(main).length})`);
        return elapsed;
    } catch (error) {
        stopFlag = true;
        settling = true;
        await settle([main], false, String(error)).catch(() => {});
        throw error;
    }
}

/** Runs Stages 1 -> 2 -> 3 -> 4 -> 5 -> 6 -> 7 sequentially on a fresh level-1 Tutorial Island account. */
export async function runHaggisStageSeq(
    accounts: StageSeqAccountSet,
    plan: StageSeqPlan,
    wineCount = DEFAULT_WINE_COUNT,
): Promise<StageSeqPhases> {
    const timed = async <T>(name: string, fn: () => Promise<T>, ticksOf: (v: T) => number): Promise<T> => {
        const startMs = Date.now();
        console.log(`STAGE_SEQ start step=${name}`);
        const out = await fn();
        if (name !== 's1') {
            const { inventories } = readPracticeSave(playerSavePath(accounts.mainName));
            const necklaces = Object.entries(inventories).flatMap(([bag, items]) =>
                items.filter(it => it.id >= 3853 && it.id <= 3868).map(it => `${bag}/${it.id}x${it.count}`));
            console.log(`STAGE_STOCK step=${name} necklaces=${necklaces.join(',') || 'none'}`);
        }
        console.log(`STAGE_SEQ done step=${name} ticks=${ticksOf(out)} wallMs=${Date.now() - startMs}`);
        return out;
    };
    const stage1 = (await timed('s1', () => runHaggisFirstFive(accounts.mainName, accounts.stage1HelperName, {
        wineCount,
        savePort: ISOLATED.save,
        cap: 600,
    }), r => r.phases.totalElapsedTicks)).phases;
    const stage1To2Ticks = await timed('s1To2', () => transitionStage1To2(accounts.mainName, accounts.bankerNames, plan), t => t);
    const stage2 = (await timed('s2', () => runHaggisStage2(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const stage3 = (await timed('s3', () => runHaggisStage3(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const stage4 = (await timed('s4', () => runHaggisStage4(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const stage5 = (await timed('s5', () => runHaggisStage5(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const stage6 = (await timed('s6', () => runHaggisStage6(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const stage7 = (await timed('s7', () => runHaggisStage7(accounts.mainName), r => r.phases.totalElapsedTicks)).phases;
    const sumStageTicks = stage1.totalElapsedTicks
        + stage1To2Ticks
        + stage2.totalElapsedTicks
        + stage3.totalElapsedTicks
        + stage4.totalElapsedTicks
        + stage5.totalElapsedTicks
        + stage6.totalElapsedTicks
        + stage7.totalElapsedTicks;
    const endPlaytime = readPlaytimeTicks(accounts.mainName);
    return { stage1, stage1To2Ticks, stage2, stage3, stage4, stage5, stage6, stage7, sumStageTicks, endPlaytime };
}

/** A public Overall rehearsal has a fixed opponent. No fleet inventory or credentials enter practice. */
/** Prayer potion(4), Super strength(4) and Super attack(3) for the Slayer leg. */
export const SLAYER_POTIONS = [{ id: 2434, count: 60 }, { id: 2440, count: 18 }, { id: 145, count: 18 }] as const;

export function buildStagingPlan(opener = false, sendCarriers = false, stageFires = false, drops = false) {
    const row = (board: string, level: number) => ({ board, rows: [{ name: 'leader', level, ticks: 99_854 }] });
    const boards = boardsFromSnapshot({ takenAt: '', boards: [row('Overall', 1980), row('Quest Points', 147)] });
    const acts = haggisActivities();
    const force = drops ? { ...REHEARSAL_ROUTE, 'crafting-method': 'craft-diamond', 'herblore-method': 'herb-drops' } : REHEARSAL_ROUTE;
    const options = { mode: 'realistic' as const, tricks: new Set(TRICKS), travel: haggisTravel(), force };
    const plan = scheduleOverall(boards, acts, options);
    if (plan.blocked.length || !plan.overallFinish) throw Error('No complete Overall schedule');
    const { selected, requirements: { supplies } } = overallInputs(acts, options, plan);
    const catalog = loadItems();
    const stock = mergeBankStacks(stagingRequirements(supplies, catalog).map(r => {
        const item = catalog.find(i => i.id === r.itemId);
        if (!item?.tradeable || !Number.isSafeInteger(r.count) || r.count < 1) throw Error(`Cannot stage ${r.item} x${r.count}`);
        return { id: item.id, count: r.count };
    }));
    // The Slayer leg drinks these with both attack prayers on.
    if (stageFires) for (const extra of SLAYER_POTIONS) {
        const row = stock.find(i => i.id === extra.id);
        if (row) row.count += extra.count; else stock.push({ ...extra });
    }
    const player = stock.map(i => ({ ...i }));
    const fires = stageFires ? buildStage2Plan().helperChunks : [];
    for (const log of fires.flat()) {
        const stack = player.find(i => i.id === log.id);
        if (!stack || --stack.count < 0) throw Error('Insufficient firemaking stock ' + log.id);
    }
    const carriers: { name: string; altar: 'air' | 'body'; loads: number }[] = [];
    if (sendCarriers) {
        const essence = player.find(i => i.id === 1436);
        if (!essence || essence.count % 27) throw Error('Incomplete essence loads');
        for (const altar of ['air', 'body'] as const) {
            const talismans = player.find(i => i.id === carrierAltar(altar).talisman);
            const count = (talismans?.count ?? 0) - 1;
            const loads = altar === 'air' ? 7 : essence.count / 27;
            if (!talismans || count < 2 || count > 16 || loads < count) throw Error('Incomplete carrier bill ' + altar);
            for (let i = 0; i < count; i++) {
                carriers.push({ name: runBotName('hr' + altar, i + 1), altar,
                    loads: Math.floor(loads / count) + Number(i < loads % count) });
            }
            talismans.count = 1;
            essence.count -= loads * 27;
        }
    }
    const slots = tradeSlots(player, catalog);
    const starter = new Set([...Object.keys(FLETCHING_SPECIALIST_SUPPLIES).map(Number), 558, 1381, OBJ_GLORY_4]);
    const batches = opener ? [slots.filter(i => starter.has(i.id))] : [];
    const bank = opener ? slots.filter(i => !starter.has(i.id)) : slots;
    for (let i = 0; i < bank.length; i += 28) batches.push(bank.slice(i, i + 28));
    const questKit = (id: string) => stagingRequirements(selected.find(a => a.id === id)?.supplies ?? [], catalog).map(r => {
        if (r.itemId === undefined) throw Error(`Unresolved ${id} supply ${r.item}`);
        return { id: r.itemId, amount: r.count };
    });
    const vampire = questKit('vampire');
    // The chickens use one of the four glory charges to reach Draynor.
    vampire.push({ id: 1710, amount: 1 });
    const falador = mergeBankStacks([
        ...questKit('doric'), ...questKit('witch'),
        // The player still wears the fire staff from Superheat.
        { id: 563, amount: 1 }, { id: 555, amount: 1 }, { id: 556, amount: 3 },
    ].map(({ id, amount }) => ({ id, count: amount }))).map(({ id, count }) => ({ id, amount: count }));
    const druid = questKit('druid');
    return { stock, batches, vampire, falador, druid, carriers, fires };
}

function tradeSlots(stock: readonly { id: number; count: number }[], catalog: ReturnType<typeof loadItems>) {
    const certs = loadCertIdMap();
    return stock.filter(i => i.count > 0).flatMap(({ id, count }) => {
        const note = certs.get(id);
        if (count === 1 || catalog.find(i => i.id === id)?.stackable) return [{ id, count }];
        if (note !== undefined) return [{ id: note, count }];
        return Array.from({ length: count }, () => ({ id, count: 1 }));
    });
}

// Reuse the solo prerequisite order. Restless Ghost uses a direct script in that order.
export function questContinuation() {
    const done = new Set(['cook', 'doric', 'waterfall', 'arena', 'imp', 'ball', 'druid',
        'desertrescue', 'seaslug', 'zanaris', 'vampire', 'dwarfcannon']);
    const order = planOrderFor(undefined);
    const pending = new Set(['priest']);
    for (const row of order) {
        const spec = planRowSpec(row, order);
        if (!spec || !('steps' in spec)) throw Error('Missing route steps for ' + row);
        for (const step of spec.steps) {
            const key = questerKey(step.text);
            if (key && !done.has(key)) pending.add(key);
        }
    }
    const keys = [...pending];
    if (keys.length + done.size !== publicBoards.questCount) throw Error('Incomplete quest schedule');
    const catalog = loadItems();
    // Work backwards so an item consumed late can cover an earlier reusable requirement.
    const needs = new Map<number, number>();
    for (const key of keys.slice().reverse()) {
        const plan = planQuest(key, () => 99);
        if (!plan) throw Error('Missing quest bill for ' + key);
        for (const [id, count] of plan.needs) {
            if (!catalog.find(i => i.id === id)?.tradeable) continue;
            const n = needs.get(id) ?? 0;
            needs.set(id, plan.takes.has(id) ? n + count : Math.max(n, count));
        }
    }
    // Drezel takes 50 essence across multiple trips. Keep a reserve for fares, shops and teleports.
    needs.set(1436, Math.max(50, needs.get(1436) ?? 0));
    for (const [id, count] of [[995, 50000], [563, 250], [556, 1000], [555, 500], [554, 500], [557, 500], [385, 100]] as const) {
        needs.set(id, (needs.get(id) ?? 0) + count);
    }
    const stock = [...needs].map(([id, count]) => ({ id, count }));
    const slots = tradeSlots(stock, catalog);
    const batches = [];
    for (let i = 0; i < slots.length; i += 28) batches.push(slots.slice(i, i + 28));
    return { keys, stock, batches };
}

async function delivery(main: Session, mainName: string, helper: string, batch: StageSeqPlan['bankerBatches'][number],
    isStopped: () => boolean, stop: () => void) {
    const banker = await openBot(helper, { onStop: async () => { stop(); } });
    const arm = startHelperTradeArm(banker, mainName, isStopped);
    const expected: Record<number, number> = {};
    for (const item of batch) expected[item.id] = (expected[item.id] ?? 0) + item.count;
    try {
        await receiveTradeFast(main, banker, expected, isStopped, arm);
    } finally {
        arm.close();
        await settleHelper(banker);
    }
}

async function bankDeliveries(main: Session, mainName: string, bankerNames: readonly string[],
    batches: StageSeqPlan['bankerBatches'], m: ReturnType<typeof meter>, isStopped: () => boolean, stop: () => void) {
    for (let b = 0; b < batches.length; b++) {
        await delivery(main, mainName, bankerNames[b]!, batches[b]!, isStopped, stop);
        await depositAllOpenBank(main, m, isStopped);
        if (b < batches.length - 1) {
            await send(main, m, { type: 'closeModal' });
            await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
        }
    }
}

/** First possible finish from the delivered gems. A smashed gem is checked against earned XP at the bank. */
export function gemJobs(stock: readonly { id: number; count: number }[]): Job[] {
    const jobs: Job[] = [];
    let xp = 0;
    for (const band of CRAFTING) {
        const use = objId(Object.keys(band.inputs)[0]!);
        const have = stock.find(i => i.id === use)?.count ?? 0;
        if (xp < xpForLevel(band.from)) throw Error('Crafting ladder short at ' + band.name);
        for (let i = 0; i < have; i++) {
            jobs.push({ use, on: objId('chisel'), level: band.from, band: band.name, xp: band.xp });
            xp += band.xp * RATE_X;
            if (xp >= xpForLevel(99)) return jobs;
        }
    }
    throw Error('Crafting stock short of 99');
}

export function kitchenPack(anvil: boolean) {
    const pack = [1944, 1927, 1933, 563, 557, 556].map(id => ({ id, amount: id === 556 ? 3 : 1 }));
    if (anvil) {
        for (const stack of pack) if (stack.id === 563 || stack.id === 556) stack.amount *= 2;
        pack.push({ id: 554, amount: 1 }, { id: OBJ_HAMMER, amount: 1 });
    }
    return pack;
}

async function gemsAndKitchen(main: Session, jobs: Job[], stop: () => boolean, anvil: boolean, smithing?: SmithJob[]) {
    const m = meter(main, 'Crafting');
    await clearDialogs(main, m);
    await rubTeleport(main, GLORY_IDS, /draynor/i,
        p => p.level === 0 && p.worldX >= 3098 && p.worldX <= 3115 && p.worldZ >= 3240 && p.worldZ <= 3260, stop);
    await walkWaypointsSafe(main, [[3092, 3243, 2]], stop);
    const start = main.tick();
    const cut = (batch: Job[]) => bankProduction(main, m, batch, { keep: /^chisel$/i, pairSlots: 1, perLoad: 27, closeWhileProducing: true });
    if (!await cut(jobs)) throw Error('Crafting load failed');
    const xpLeft = xpForLevel(99) - (main.sdk.getSkillXp('Crafting') ?? 0);
    if (xpLeft > 0) {
        const last = jobs.at(-1)!;
        if (!await cut(Array(Math.ceil(xpLeft / (last.xp * RATE_X))).fill(last))) throw Error('Crafting top-up failed');
    }
    console.log('GEMS ticks=' + (main.tick() - start));
    await clearDialogs(main, m);
    await depositAllOpenBank(main, m, stop);
    const pack = kitchenPack(anvil);
    const take = await withdrawItemsBatchFast(main, pack, { stop });
    if (!take.ok || !pack.every(i => countId(main, i.id) === i.amount)) throw Error('Kitchen pack ' + JSON.stringify(take));
    await send(main, m, { type: 'closeModal' });
    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
    if (!await castTeleport(main, { spell: 'magic:lumbridge_teleport', x: 3222, z: 3218 }, stop)) throw Error('Kitchen teleport');
    await walkWaypointsSafe(main, [[3207, 3218, 1]], stop);
    await cookAtKitchen(main);
    if (!anvil) return;
    const travel = main.tick();
    await clearDialogs(main, m);
    if (!await castTeleport(main, { spell: 'magic:varrock_teleport', x: 3212, z: 3424 }, stop)) throw Error('Anvil teleport');
    await walkWaypointsSafe(main, [[VARROCK_WEST_BANK_SPOT.x, VARROCK_WEST_BANK_SPOT.z, 1]], stop);
    const smith = meter(main, 'Smithing');
    await runSmithingTo99(main, smith, stop, smithing);
    console.log(`ANVIL travel=${smith.t0 - travel} ticks=${main.tick() - smith.t0} actions=${smith.actions} trips=${smith.bankCycles} xp=${main.sdk.getSkillXp('Smithing')}`);
}

export function druidPack(meats: ReturnType<typeof buildStagingPlan>['druid'], bank: readonly { id: number; count: number }[]) {
    const glory = GLORY_IDS.find(id => bank.some(i => i.id === id && i.count > 0));
    if (!glory) throw Error('No charged glory for the return to Edgeville');
    return [...meats, { id: glory, amount: 1 }];
}

async function faladorQuests(main: Session, pack: ReturnType<typeof buildStagingPlan>['falador'], stop: () => boolean,
    meats?: ReturnType<typeof buildStagingPlan>['druid']) {
    const start = main.tick();
    const m = meter(main, 'Mining');
    await walkWaypointsSafe(main, [[VARROCK_WEST_BANK_SPOT.x, VARROCK_WEST_BANK_SPOT.z, 1]], stop);
    await depositAllOpenBank(main, m, stop);
    if (meats) pack = [...pack, ...druidPack(meats, main.sdk.getState()?.bank?.items ?? [])];
    const take = await withdrawItemsBatchFast(main, pack, { stop });
    if (!take.ok || !pack.every(i => countId(main, i.id) === i.amount)) throw Error('Falador pack ' + JSON.stringify(take));
    await send(main, m, { type: 'closeModal' });
    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
    if (!(await equipBatchFastOrBot(main, [1387, 1059], { stop })).ok) throw Error('Missing fire staff or gloves');
    if (!await castTeleport(main, { spell: 'magic:falador_teleport', x: 2965, z: 3378 }, stop)) throw Error('Falador teleport');
    await walkWaypointsSafe(main, [[DORIC_SPOT.x, DORIC_SPOT.z, 1]], stop);
    const doric = main.tick();
    await completeDoricQuestStage5(main, stop);
    const witch = main.tick();
    console.log(`DORIC travel=${doric - start} ticks=${witch - doric} mining=${main.sdk.getSkillXp('Mining')}`);
    await walkWaypointsSafe(main, [[2928, 3456, 2]], stop);
    await runQuestBall({ session: main, stop, keepAlive: true });
    console.log(`WITCH ticks=${main.tick() - witch} hp=${main.sdk.getSkillXp('Hitpoints')}`);
}

async function druidAndHerblore(main: Session, stop: () => boolean, woods: boolean, drops: boolean, herbs?: Job[]) {
    const m = meter(main, 'Herblore');
    await runDruidicRitualLowCombat(main, m, 800, stop, 'taverley');
    const back = main.tick();
    if ((main.sdk.getSkillXp('Herblore') ?? 0) < 6250) throw Error('Missing Druidic Ritual reward');
    console.log(`DRUID ticks=${back - m.t0} xp=${main.sdk.getSkillXp('Herblore')}`);
    const bank = woods ? DRAYNOR_BANK : EDGEVILLE_BANK_SPOT;
    await (woods ? gloryToDraynor : gloryToEdgeville)(main, stop);
    await walkWaypointsSafe(main, [[bank.x, bank.z, 1]], stop);
    await depositAllOpenBank(main, m, stop);
    const start = main.tick();
    await finishHerblore(main, m, drops, herbs);
    console.log(`HERB travel=${start - back} ticks=${main.tick() - start} xp=${main.sdk.getSkillXp('Herblore')}`);
    if (!woods) return;
    await depositAllOpenBank(main, m, stop);
    const tools = [{ id: 1359, amount: 1 }, { id: 946, amount: 1 }];
    const take = await withdrawItemsBatchFast(main, tools, { stop });
    if (!take.ok || !tools.every(i => countId(main, i.id) === i.amount)) throw Error('Woodcut pack ' + JSON.stringify(take));
    await send(main, m, { type: 'closeModal' });
    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
}

type HandoffClock = { playtime: number; relogs: number };

function readHandoffClock(path: string): HandoffClock {
    const raw = readFileSync(path);
    const stamp = relogsOfSave(raw);
    if (!stamp) throw Error('Missing practice relog stamp');
    return { playtime: saveClock(raw).playtime, relogs: stamp.relogs };
}

export function slayerReceipt(bank: HandoffClock, end: HandoffClock, skills: readonly { xp: number }[]) {
    const ticks = end.playtime - bank.playtime, relogs = end.relogs - bank.relogs;
    const levels = [0, 1, 2, 3, 18].map(i => skills[i]?.xp ?? 0);
    if (!(ticks > 0 && relogs >= 3 && levels.every(x => x >= xpForLevel(99)))) {
        throw Error('Incomplete Slayer handoff ' + JSON.stringify({ bank, end, levels }));
    }
    return { ticks, relogs, charged: ticks + relogs * RELOG_PENALTY_TICKS };
}

export function woodcutReceipt(bank: HandoffClock, end: HandoffClock & { woodcutting: number; prayer: number }) {
    const ticks = end.playtime - bank.playtime, relogs = end.relogs - bank.relogs;
    if (!(ticks > 0 && relogs >= 1 && end.woodcutting >= xpForLevel(99) && end.prayer >= xpForLevel(99))) {
        throw Error('Incomplete woodcut handoff ' + JSON.stringify({ bank, end }));
    }
    return { ticks, relogs, charged: ticks + relogs * RELOG_PENALTY_TICKS };
}

async function cutAndBury(name: string) {
    assertSafeRehearsalAccounts(name);
    const server = serverLineOf(readFileSync(resolveBotEnvPath(name), 'utf8'));
    if (!server || !isLocalServer(server)) throw Error('Woodcut handoff requires the practice server');
    const path = playerSavePath(name);
    const bank = readHandoffClock(path);
    const result = await runChild(['scripts/generated/woodcutting.ts', name], {
        ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0', WC_GIVERS: '', WC_SITE: 'draynor',
        TARGET: '99', PRAYER_TARGET: '99', WC_BANK_BONES: '1', WC_BURY: '1', CAP: '9000',
    });
    if (!/^RESULT ok\b/.test(result)) throw Error(result);
    const { skills } = readPracticeSave(path);
    const receipt = woodcutReceipt(bank, { ...readHandoffClock(path), woodcutting: skills[8]?.xp ?? 0, prayer: skills[5]?.xp ?? 0 });
    console.log('WOODS ' + JSON.stringify(receipt));
}

async function impFromTrees(name: string) {
    const path = playerSavePath(name);
    const before = readPracticeSave(path).skills[6]!.xp;
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick();
    const stop = () => stopped || main.tick() - start >= 500;
    try {
        await tick(main, 2);
        await impLeg(main, stop, 500 - (main.tick() - start));
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Imp Catcher handoff') && pass) throw Error('Imp Catcher logout failed');
    }
    const now = readPracticeSave(path).skills[6]!.xp;
    if (!impRewardReceived(before, now)) throw Error('Missing Imp Catcher reward in save');
    console.log(`IMP magicGain=${now - before}`);
}

export function checkArenaReward(before: number, after: number, stage: number | undefined) {
    const gain = after - before;
    if (stage !== 14 || gain !== 54_375) throw Error(`Fight Arena saved stage=${stage} Thieving gain=${gain}`);
    return gain;
}

export const magePack = [
    { id: 565, amount: 900 }, { id: 556, amount: 1100 }, { id: 554, amount: 900 },
    { id: 946, amount: 1 }, { id: 2434, amount: 1 }, { id: 385, amount: 3 },
    { id: 563, amount: 2 }, { id: 555, amount: 2 }, { id: 557, amount: 1 },
];

export function checkMageSave(stage: number | undefined, magic: number) {
    if (stage !== 8 || !(magic >= xpForLevel(99))) throw Error(`Incomplete Mage Arena stage=${stage} Magic=${magic}`);
}

export const mageBankFirst = (occupied: number, worn: number) => occupied + worn > 28;

async function chargeFromKnights(name: string) {
    const path = playerSavePath(name);
    const before = readHandoffClock(path);
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick(), deadline = start + 1600;
    const stop = () => stopped || main.tick() >= deadline;
    try {
        await tick(main, 2);
        await chargeLeg(main, stop, deadline);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Charge') && pass) throw Error('Charge logout failed');
    }
    const saved = readPracticeSave(path);
    checkMageSave(saved.vars[267], saved.skills[6]!.xp);
    console.log(`MAGIC ticks=${readHandoffClock(path).playtime - before.playtime}`);
}

async function knightsFromArena(name: string) {
    const { before, after } = await sweepFromSave(name, 'arena');
    const gain = checkArenaReward(before.skills[17]!.xp, after.skills[17]!.xp, after.vars[17]);
    console.log(`ARENA thievingGain=${gain}`);
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick();
    const stop = () => stopped || main.tick() - start >= 320;
    try {
        await tick(main, 2);
        await knightPackLeg(main, stop);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Ardougne bank') && pass) throw Error('Knight bank logout failed');
    }
    const result = await runChild(['scripts/aio-skiller.ts', name, 'thieving', 'knights',
        'TARGET_LEVEL=99', 'TICKS=6000', 'STUN_RELOG=auto', 'STUN_SUPERHEAT_IRON=to80'], {
        ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0',
    });
    if (!/^RESULT ok\b/.test(result)) throw Error(result);
    const { skills } = readPracticeSave(playerSavePath(name));
    if (!(skills[17]!.xp >= xpForLevel(99) && skills[6]!.xp >= xpForLevel(80))) throw Error('Missing Thieving 99 or Magic 80');
}

export function checkDesertReward(before: number, after: number, stage: number | undefined) {
    const gain = after - before;
    if (stage !== 30 || gain < 232_500 || !Number.isSafeInteger(gain)) {
        throw Error(`The Tourist Trap saved stage=${stage} Agility gain=${gain}`);
    }
    return gain;
}

async function sweepFromSave(name: string, quest: string, env: Record<string, string> = {}) {
    assertSafeRehearsalAccounts(name);
    const server = serverLineOf(readFileSync(resolveBotEnvPath(name), 'utf8'));
    if (!server || !isLocalServer(server)) throw Error('Quest handoff requires the practice server');
    const path = playerSavePath(name);
    const before = readPracticeSave(path);
    const start = readPlaytimeTicks(name);
    const result = await runChild(['scripts/aio-quester.ts', name, 'sweep', quest], {
        ...process.env, ...env, DEMO_OK: '', RANDOM_EVENTS: '0', QUEST_SWEEP_STRICT_SOURCES: '1',
    });
    if (!/^RESULT ok\b/.test(result)) throw Error(result);
    const after = readPracticeSave(path);
    const end = readPlaytimeTicks(name);
    if (start === null || end === null || start >= end) throw Error('Missing saved quest clock ' + quest);
    console.log(`QUEST ${quest} ticks=${end - start}`);
    return { before, after };
}

async function altarFromSave(name: string, altar: 'air' | 'body', carriers: ReturnType<typeof buildStagingPlan>['carriers']) {
    const a = carrierAltar(altar), air = altar === 'air', target = air ? 44 : 99;
    const crew = carriers.filter(h => h.altar === altar).map(h => h.name);
    const before = readPlaytimeTicks(name);
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick();
    const stop = () => stopped || main.tick() - start >= 500;
    try {
        await tick(main, 2);
        const m = meter(main, 'Runecraft');
        if (air) {
            await walkWaypointsSafe(main, [[3304, 3115, 1]], stop);
            const gate = main.sdk.getState()?.nearbyLocs.find(l => l.id === 4031);
            if (!gate || !(await main.sdk.sendInteractLoc(gate.x, gate.z, gate.id, 1)).success ||
                !await waitUntil(main, () => (main.sdk.getState()?.player?.worldZ ?? 0) >= 3118, { timeoutTicks: 10 })) {
                throw Error('Shantay exit not confirmed');
            }
            await walkWaypointsSafe(main, [[3306, 3121, 1]], stop);
            if (!(await openBankOrChest(main)).success) throw Error('Shantay chest unavailable');
        } else {
            await leaveBody(main, carrierAltar('air'));
            await walkWaypointsSafe(main, [[3013, 3355, 2]], stop);
        }
        await depositAllOpenBank(main, m, stop);
        const kit = [{ id: a.talisman, amount: 1 }];
        if (air) kit.push({ id: 563, amount: 1 }, { id: 555, amount: 1 }, { id: 556, amount: 3 });
        const take = await withdrawItemsBatchFast(main, kit, { stop });
        if (!take.ok || !kit.every(i => countId(main, i.id) === i.amount)) throw Error('Altar pack ' + JSON.stringify(take));
        await send(main, m, { type: 'closeModal' });
        await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
        if (air && !await castTeleport(main, { spell: 'magic:falador_teleport', x: 2965, z: 3378 }, stop)) throw Error('Air altar teleport');
        await enterBody(main, a);
        await walkWaypointsSafe(main, [[a.crafter.x, a.crafter.z, 0]], stop);
        if (stop()) throw Error('Altar approach stopped ' + altar);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Ruins ' + altar) && pass) throw Error('Ruins handoff failed ' + altar);
    }
    const result = await runChild(['scripts/aio-skiller.ts', name, 'runecraft', 'bank-craft', ...crew, `--staged=${altar}:${target}`],
        { ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0', CAP: '2800' });
    if (!/^RESULT ok\b/.test(result)) throw Error(result);
    const xp = readPracticeSave(playerSavePath(name)).skills[20]!.xp, after = readPlaytimeTicks(name);
    if (before === null || after === null || after <= before || !(xp >= xpForLevel(target))) throw Error('Incomplete altar save ' + altar);
    console.log(`ALTAR ${altar} ticks=${after - before} xp=${xp}`);
}

export function firemakingPack() {
    const logs = buildStage2Plan().packLogs.map(p => ({ id: p.id, count: 1 }));
    return mergeBankStacks([{ id: OBJ_TINDERBOX, count: 1 }], logs).map(({ id, count }) => ({ id, amount: count }));
}

export function checkWesternSave(vars: Record<number, number>, firemaking: number) {
    if (!(firemaking >= xpForLevel(99)) || vars[0] !== 11 || vars[65] !== 10 || vars[147] !== 6) {
        throw Error(`Incomplete western save FM=${firemaking} cannon=${vars[0]} waterfall=${vars[65]} zanaris=${vars[147]}`);
    }
}

async function burnFromAltar(name: string) {
    const before = readPlaytimeTicks(name);
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick();
    const stop = () => stopped || main.tick() - start >= 600;
    try {
        await tick(main, 2);
        await leaveBody(main);
        const bank = carrierAltar('body').bank, m = meter(main, 'Firemaking');
        await walkWaypointsSafe(main, [[bank.x, bank.z, 2]], stop);
        await depositAllOpenBank(main, m, stop);
        const pack = firemakingPack();
        const take = await withdrawItemsBatchFast(main, pack, { stop });
        if (!take.ok || !pack.every(i => countId(main, i.id) === i.amount)) throw Error('Firemaking pack ' + JSON.stringify(take));
        await send(main, m, { type: 'closeModal' });
        await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
        const first = buildStage2Plan().packLogs[0]!;
        await walkWaypointsSafe(main, [[first.x, first.z, 0]], stop);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Firemaking pack') && pass) throw Error('Firemaking pack logout failed');
    }
    const { phases } = await runHaggisStage2(name, { fromLine: true });
    const after = readPlaytimeTicks(name);
    if (before === null || after === null || after <= before || !(readPracticeSave(playerSavePath(name)).skills[11]!.xp >= xpForLevel(99))) {
        throw Error('Missing Firemaking 99');
    }
    console.log(`FIRES ticks=${after - before} lit=${phases.logsLit} burn=${phases.fmBurnTicks}`);
}

export function checkArdougneSave(quest: number | undefined, mining: number, fishing: number) {
    if (quest !== 12 || !(mining >= xpForLevel(99) && fishing >= xpForLevel(99))) {
        throw Error(`Incomplete Ardougne save Sea Slug=${quest} Mining=${mining} Fishing=${fishing}`);
    }
}

async function gatherFromFalls(name: string) {
    const path = playerSavePath(name);
    const start = readHandoffClock(path);
    const mine = await runChild(['scripts/route/zoo-iron.ts', name, '99'], { ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0' });
    if (!/^RESULT ok\b/.test(mine)) throw Error(mine);
    const mined = readHandoffClock(path);
    console.log(`MINE ticks=${mined.playtime - start.playtime}`);
    const { phases } = await runHaggisStage4(name, { featherCount: 800 });
    const { skills, vars } = readPracticeSave(path);
    checkArdougneSave(vars[159], skills[14]!.xp, skills[10]!.xp);
    const end = readHandoffClock(path);
    if (!(mined.playtime > start.playtime && end.playtime > mined.playtime && end.relogs - start.relogs >= 2)) {
        throw Error('Missing Ardougne clock');
    }
    console.log(`FISH ticks=${end.playtime - mined.playtime} seaSlug=${phases.seaSlugTicks} fly=${phases.flyFishingTicks}`);
}

export const wildPack = [
    ...[6, 8, 10, 12, 1333, 861, 2497, 2491].map(id => ({ id, amount: 1 })),
    { id: 2, amount: 1700 }, { id: 892, amount: 850 },
    { id: 2448, amount: 2 }, { id: 2444, amount: 2 }, { id: 3024, amount: 4 },
    { id: 1897, amount: 2 }, { id: 385, amount: 8 },
];

export function checkOverall(skills: readonly { xp: number }[]) {
    const short = publicBoards.categoriesAfterOverall.filter((skill, i) => skill && !((skills[i]?.xp ?? 0) >= xpForLevel(99)));
    if (short.length) throw Error('Missing Overall finishes ' + short.join(', '));
}

function overallClocks(name: string, initial: number) {
    const path = playerSavePath(name);
    const save = readPracticeSave(path);
    checkOverall(save.skills);
    const levelPlaytime = saveMetaOf(save)?.levelPlaytime;
    const raw = readFileSync(path), end = saveClock(raw), stamp = relogsOfSave(raw);
    if (!stamp) throw Error('Missing Overall relogs');
    const finishes: Record<string, number> = {};
    for (const [i, skill] of publicBoards.categoriesAfterOverall.entries()) {
        if (!skill) continue;
        const at = levelPlaytime?.[i] ?? 0, count = stamp.levelRelogs[i] ?? -1;
        if (!(at > initial && at <= end.playtime && count >= 0 && count <= stamp.relogs)) throw Error('Invalid clock for ' + skill);
        finishes[skill] = at - initial + count * RELOG_PENALTY_TICKS;
    }
    console.log('OVERALL ' + JSON.stringify({ ...finishes, Overall: Math.max(...Object.values(finishes)), qp: save.vars[101] }));
}

// Cross north of the Lava Maze. The line through the maze ends at a blocked tile.
export const toRidge: readonly [number, number, number][] = [[3249, 3844, 2], [3224, 3904, 2], [3012, 3904, 2], [2998, 3916, 1]];

async function spidersFromRiver(name: string) {
    const path = playerSavePath(name);
    const start = readHandoffClock(path);
    let pass = false, stopped = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const t = main.tick(), stop = () => stopped || main.tick() - t >= 8000;
    try {
        await tick(main, 2);
        await spidersLeg(main, stop);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Wilderness ridge') && pass) throw Error('Spider logout failed');
    }
    const pack = readPracticeSave(path);
    if (!(pack.skills[4]!.xp >= xpForLevel(99)) || ![6,8,10,12].every(id => pack.inventories[93]?.some(i => i.id === id))) {
        throw Error('Ranged or recovered cannon missing from save');
    }
    const ridge = readHandoffClock(path);
    console.log(`RANGED ticks=${ridge.playtime - start.playtime}`);
    const result = await runChild(['scripts/aio-skiller.ts', name, 'agility', 'order', 'wilderness', '99',
        'AGI_POTION=0', 'AGI_MAX_LAPS=100', 'AGI_MAX_TICKS=8500', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400'],
        { ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0' });
    if (!/^RESULT ok\b/.test(result) || !(readPracticeSave(path).skills[16]!.xp >= xpForLevel(99))) throw Error(result);
    console.log(`AGILITY ticks=${readHandoffClock(path).playtime - ridge.playtime}`);
}

export function needsRidgeExit(p: Pos | null | undefined) {
    if (!p) throw Error('Missing position after Wilderness laps');
    return onCourse('wilderness', p);
}

async function leaveRidge(name: string) {
    let pass = false, stopped = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const t = main.tick(), stop = () => stopped || main.tick() - t >= 650;
    try {
        await tick(main, 2);
        await ridgeExitLeg(main, stop);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Edgeville') && pass) throw Error('Wilderness logout failed');
    }
}

async function westernQuests(name: string, gather: boolean, wild: boolean) {
    await burnFromAltar(name);
    const cannon = await sweepFromSave(name, 'dwarfcannon');
    if (cannon.after.vars[0] !== 11) throw Error('Missing Dwarf Cannon completion');
    const falls = await sweepFromSave(name, 'waterfall');
    if (falls.after.vars[65] !== 10 || falls.after.skills[2]!.xp - falls.before.skills[2]!.xp < 343750) {
        throw Error('Missing Waterfall reward');
    }
    if (gather) await gatherFromFalls(name);
    if (wild) {
        await spidersFromRiver(name);
        await leaveRidge(name);
    }
    const { after } = await sweepFromSave(name, 'zanaris');
    checkWesternSave(after.vars, after.skills[11]!.xp);
}

async function takeSlayerPack(main: Session, key: boolean, stop: () => boolean, kit = slayerDelivery(true)) {
    const pack = key ? kit.key : kit.swamp;
    const take = await withdrawItemsBatchFast(main, pack.map(({ id, count }) => ({ id, amount: count })), { stop });
    if (!take.ok || !pack.every(i => countId(main, i.id) === i.count)) throw Error('pack short: ' + JSON.stringify(take));
    await send(main, meter(main, 'Slayer'), { type: 'closeModal' });
    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
    if (key && !(await equipBatchFastOrBot(main, [4151, 1725], { stop })).ok) throw Error('key trip gear');
}

async function slayerFromShed(name: string) {
    assertSafeRehearsalAccounts(name);
    const server = serverLineOf(readFileSync(resolveBotEnvPath(name), 'utf8'));
    if (!server || !isLocalServer(server)) throw Error('Slayer handoff requires the practice server');
    const path = playerSavePath(name);
    const bank = readHandoffClock(path);
    let stopped = false, pass = false;
    const main = await openBot(name, { onStop: async () => { stopped = true; } });
    const start = main.tick(), stop = () => stopped || main.tick() - start >= 400;
    try {
        await tick(main, 2);
        await slayerPackLeg(main, stop);
        pass = !stop();
        if (!pass) throw Error('Slayer preparation stopped');
    } finally {
        if (!await settle([main], pass, 'key-pack') && pass) throw Error('Key pack logout failed');
    }
    const env = { ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0' };
    const key = await runChild(['scripts/aio-quester.ts', name, 'dusty-key'], env);
    if (!/^RESULT ok\b/.test(key) || !readPracticeSave(path).inventories[93]?.some(i => i.id === 1590 && i.count > 0)) {
        throw Error('Missing dusty key ' + key);
    }
    const result = await runChild(['scripts/route/slayer-training.ts', name, '99', 'CAP=150000'], env);
    if (!/^RESULT ok Slayer\b/.test(result)) throw Error(result);
    console.log('SLAYER ' + JSON.stringify(slayerReceipt(bank, readHandoffClock(path), readPracticeSave(path).skills)));
}

/** The beads of the imps from Draynor to the Wizards' Tower. */
export async function impLeg(main: Session, stop: () => boolean, left: number): Promise<void> {
    const start = main.tick(), m = meter(main, 'Magic');
    await walkWaypointsSafe(main, [[DRAYNOR_BANK.x, DRAYNOR_BANK.z, 1]], stop);
    await depositAllOpenBank(main, m, stop);
    const beads = IMP_BEAD_IDS.map(id => ({ id, amount: 1 }));
    const take = await withdrawItemsBatchFast(main, beads, { stop });
    if (!take.ok || !beads.every(i => countId(main, i.id) === 1)) throw Error('Bead pack ' + JSON.stringify(take));
    await send(main, m, { type: 'closeModal' });
    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
    await runImpCatcher(main, left - (main.tick() - start));
}

/** Ardougne bank, the Mage Arena, Charge to 99 and the altar of Lumbridge. */
export async function chargeLeg(main: Session, stop: () => boolean, deadline: number,
    wanted: readonly { id: number; amount: number }[] | ((banked: (id: number) => number) => readonly { id: number; amount: number }[]) = magePack): Promise<void> {
    const start = main.tick();
    await walkWaypointsSafe(main, [[2654, 3283, 2]], stop);
    const worn = main.sdk.getEquipment().filter(item => item.id !== 1387);
    const occupied = inv(main).length;
    if (mageBankFirst(occupied, worn.length)) {
        await depositAllOpenBank(main, meter(main, 'Magic'), stop);
        await main.bot.closeBank();
    }
    if (!await unequipBatchFastOrBot(main, worn, { stop })) throw Error('Mage Arena equipment still worn');
    console.log(`MAGE_BANK occupied=${occupied} removed=${worn.map(i => i.id)}`);
    await depositAllOpenBank(main, meter(main, 'Magic'), stop);
    const pack = typeof wanted === 'function' ? wanted(id => main.sdk.getState()?.bank?.items.find(b => b.id === id)?.count ?? 0) : wanted;
    const take = await withdrawItemsBatchFast(main, pack, { stop });
    const missing = pack.filter(i => countId(main, i.id) !== i.amount);
    if (!take.ok || missing.length) throw Error('Mage pack ' + JSON.stringify({ take, missing }));
    await main.bot.closeBank();
    const bank = main.tick();
    await reachMageArena(main, start, deadline);
    if (stop()) throw Error('Mage Arena cellar unreachable');
    await runQuestMageArena({ session: main, stop, keepAlive: true, stopAtStaff: true, god: 'zamorak', mode: 'pray' });
    const arena = main.tick();
    if (stop() || !main.sdk.getEquipment().some(i => i.id === 2417)) throw Error('Mage Arena did not award the staff');
    await spamChargeTo99(main, 99, deadline);
    if (stop() || (main.sdk.getSkillXp('Magic') ?? 0) < xpForLevel(99)) throw Error('Charge short of 99');
    console.log(`CHARGE bank=${bank - start} arena=${arena - bank} charge=${main.tick() - arena}`);
    if (!await castTeleport(main, { spell: 'magic:lumbridge_teleport', x: 3222, z: 3218 }, stop)) throw Error('Mage Arena exit');
    // Kolodion leaves about 22 points. The guard spares them, and the captain of The Tourist Trap wins (hosted run 52912840985).
    const prayed = main.tick(), altar = await rechargePrayerNearest(main, await getWorld(), { altars: PRAYER_ALTARS.filter(a => a.name === 'Lumbridge Church Altar') });
    console.log(`CHURCH ok=${altar.ok} ticks=${main.tick() - prayed} ${altar.detail}`);
    if (!altar.ok) throw Error('Lumbridge altar ' + altar.detail);
}

export async function knightPackLeg(main: Session, stop: () => boolean): Promise<void> {
    await walkWaypointsSafe(main, [[2654, 3283, 2]], stop);
    await depositAllOpenBank(main, meter(main, 'Thieving'), stop);
    const kit = [{ id: 561, amount: 49 }, { id: 379, amount: 4 }];
    if (!main.sdk.getEquipment().some(i => i.id === 1387)) kit.push({ id: 1387, amount: 1 });
    const take = await withdrawItemsBatchFast(main, kit, { stop });
    if (!take.ok || !kit.every(i => countId(main, i.id) === i.amount)) throw Error('Knight pack ' + JSON.stringify(take));
    await main.bot.closeBank();
    if (countId(main, 1387) && !(await equipBatchFastOrBot(main, [1387], { stop })).ok) throw Error('Missing fire staff');
}

export async function spidersLeg(main: Session, stop: () => boolean, wild = wildPack): Promise<void> {
    await walkWaypointsSafe(main, [[3094, 3491, 2]], stop);
    await depositAllOpenBank(main, meter(main, 'Ranged'), stop);
    const take = await withdrawItemsBatchFast(main, wild, { stop });
    const missing = wild.filter(i => countId(main, i.id) !== i.amount);
    if (!take.ok || missing.length) throw Error('Spider pack ' + JSON.stringify({ take, missing }));
    await main.bot.closeBank();
    if (!(await equipBatchFastOrBot(main, [1333, 892], { stop })).ok) throw Error('Missing spider gear');
    await walkEdgevilleToSpiders(main, SPIDERS_CENTRE, stop);
    const grind = await runSpiderGrind(main, 'msb', SPIDERS_CENTRE, stop);
    if (!await pickupCannon(main, grind.cannon)) throw Error('Failed to recover cannon');
    if (stop() || (main.sdk.getSkillXp('Ranged') ?? 0) < xpForLevel(99)) throw Error('Incomplete spider trip');
    await walkWaypointsSafe(main, toRidge, stop);
}

export async function ridgeExitLeg(main: Session, stop: () => boolean): Promise<void> {
    if (needsRidgeExit(main.sdk.getState()?.player)) {
        await walkWaypointsSafe(main, [[2998, 3931, 2]], stop);
        const gate = main.sdk.getState()?.nearbyLocs.find(l => l.id === 2307 || l.id === 2308);
        if (!gate || !(await main.sdk.sendInteractLoc(gate.x, gate.z, gate.id, 1)).success ||
            !await waitUntil(main, st => {
                const p = st?.player;
                return !!p && !onCourse('wilderness', p) && (p.worldZ <= 3917 || p.worldX !== 2998);
            }, { timeoutTicks: 32 })) throw Error('Wilderness gate exit unconfirmed');
    }
    await walkWaypointsSafe(main, [[3040, 3820, 5], [3100, 3690, 6], [3100, 3559, 4], [3094, 3491, 2]], stop);
}

export async function slayerPackLeg(main: Session, stop: () => boolean): Promise<void> {
    await walkWaypointsSafe(main, [[3092, 3243, 2]], stop);
    await depositAllOpenBank(main, meter(main, 'Slayer'), stop);
    await takeSlayerPack(main, true, stop);
}

export interface BankOpening extends Pick<ReturnType<typeof buildStagingPlan>, 'stock' | 'vampire' | 'falador' | 'druid'> {
    prayerGoal: number; quest: boolean; kitchen: boolean; anvil: boolean; west: boolean; herb: boolean; woods: boolean; drops: boolean;
    /** Jobs from other stock than the bill of the practice run. */
    prep?: (main: Session) => Promise<string>; gems?: Job[]; smithing?: SmithJob[]; herbs?: Job[];
}

/** From the delivered items at the bank of Draynor to Herblore 99. */
export const OPENING_STEPS = ['prep', 'prayer', 'vampire', 'gems', 'falador', 'herb'] as const;
export type OpeningStep = (typeof OPENING_STEPS)[number];
export async function bankOpening(main: Session, isStopped: () => boolean, prayerCap: number, o: BankOpening, only?: OpeningStep): Promise<void> {
    const m = meter(main, 'Runecraft'), plays = (step: OpeningStep) => !only || only === step;
    if (plays('prep')) console.log('DELIVERED ' + await (o.prep ?? runDeliveredBankPrep)(main));
    // The route needs protection now and buries the rest at the trees. The bank-only control uses the same session budget.
    if (plays('prayer')) {
    const prayer = await runPrayer(main, { target: o.prayerGoal, cap: prayerCap, maximum: 560, bone: DRAGON_BONES, held: true, reserve: 0, stop: isStopped });
    if (!prayer.targetMet) throw Error('Prayer incomplete ' + JSON.stringify(prayer));
    console.log(`PRAYER target=${o.prayerGoal} buried=${prayer.buried} xp=${prayer.finalXp} ticks=${prayer.ticks}`);
    }
    if (!o.quest) return;
    if (plays('vampire')) {
        await depositAllOpenBank(main, m, isStopped);
        const take = await withdrawItemsBatchFast(main, o.vampire, { stop: isStopped });
        if (!take.ok || !o.vampire.every(i => countId(main, i.id) === i.amount)) throw Error('Vampire pack ' + JSON.stringify(take));
        await send(main, m, { type: 'closeModal' });
        await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
        await walkWaypointsSafe(main, [[3097, 3268, 2]], isStopped);
        const result = await measureVampire10hp(main, 'magic:fire_bolt', isStopped);
        console.log('VAMPIRE ' + JSON.stringify(result));
    }
    if (o.kitchen && plays('gems')) await gemsAndKitchen(main, o.gems ?? gemJobs(o.stock), isStopped, o.anvil, o.smithing);
    if (o.west && plays('falador')) await faladorQuests(main, o.falador, isStopped, o.herb ? o.druid : undefined);
    if (o.herb && plays('herb')) await druidAndHerblore(main, isStopped, o.woods, o.drops, o.herbs);
}

type BillMode = 'bill' | 'opening' | 'bank-prayer' | 'vampire' | 'kitchen' | 'anvil' | 'falador' | 'herb' | 'woods' | 'imp' | 'desert' | 'altars' | 'western' | 'slayer' | 'ardougne' | 'charge' | 'wild' | 'overall';
export function journalFinish(log: string, name: string, before: number, start: HandoffClock, end: HandoffClock) {
    const prefix = 'qp ' + name + ' ';
    const changes = log.split('\n').filter(line => line.startsWith(prefix));
    if (changes.length !== 1) throw Error('Missing or ambiguous Quest Points transition');
    const stamp: QuestClock = JSON.parse(changes[0]!.slice(prefix.length));
    const { playtime, relogs } = stamp;
    if (stamp.before !== before || stamp.qp !== publicBoards.maxQuestPoints || before >= stamp.qp ||
        !Number.isSafeInteger(playtime) || playtime <= start.playtime || playtime > end.playtime ||
        relogs === undefined || !Number.isSafeInteger(relogs) || relogs < start.relogs || relogs > end.relogs) {
        throw Error('Invalid Quest Points clock');
    }
    return playtime + relogs * RELOG_PENALTY_TICKS;
}

async function finishJournal(name: string, plan: ReturnType<typeof questContinuation>, couriers: string[]) {
    const env = { ...process.env, DEMO_OK: '', RANDOM_EVENTS: '0', HERO_HELPER_ASSIST: '1' };
    const step = async (script: string, ...args: string[]) => {
        const result = await runChild([script, name, ...args], env);
        if (!/^RESULT ok\b/.test(result)) throw Error(result);
        console.log(result);
    };
    const bank = (x: number, z: number) => step('scripts/aio-logistics.ts', 'bank-all', String(x), String(z), '0');
    await bank(DRAYNOR_BANK.x, DRAYNOR_BANK.z);
    let stopped = false, pass = false;
    const stop = () => { stopped = true; };
    const main = await openBot(name, { onStop: async () => stop() });
    const start = main.tick();
    try {
        await tick(main, 2);
        await bankDeliveries(main, name, couriers, plan.batches, meter(main, 'Magic'),
            () => stopped || main.tick() - start >= 500, stop);
        pass = true;
    } finally {
        if (!await settle([main], pass, 'Journal delivery') && pass) throw Error('Journal logout failed');
    }
    const path = playerSavePath(name);
    const points = () => readPracticeSave(path).vars[101] ?? 0;
    console.log(`JOURNAL items=${plan.stock.length} deliveries=${couriers.length} qp=${points()}`);
    for (const key of plan.keys) {
        const before = points();
        const last = key === plan.keys.at(-1);
        const startClock = readHandoffClock(path);
        const stats = simStatFile('rehearse');
        const offset = last ? Bun.file(stats).size : 0;
        if (key === 'crest') {
            await step('scripts/route/crest-prep.ts');
            await sweepFromSave(name, key);
        } else if (key === 'itwatchtower') {
            await step('scripts/aio-quester.ts', 'watchtower-prep');
            await step('scripts/aio-quester.ts', key);
        } else if (key === 'regicide') {
            await step('scripts/route/regicide-prep.ts');
            await sweepFromSave(name, key);
        } else if (key === 'priestperil') {
            await step('scripts/route/morytania-prep.ts');
            // The first Drezel trip takes 23 essence. Leave the Troll Romance supplies at Varrock.
            await bank(3253, 3420);
            await sweepFromSave(name, key);
        } else if (key === 'tbwt') {
            // Store the previous kit at the sweep's bank. Lubufu needs room for 20 unstackable fish.
            await bank(2655, 3283);
            await sweepFromSave(name, key);
        } else if (key === 'legends') {
            await step('scripts/route/morytania-prep.ts', 'exit');
            const result = await runChild(['scripts/aio-quester.ts', name, key, 'solo'], {
                ...env, LEG_SOLO: '1', LEG_TRAIN: 'Prayer,Prayer,Prayer,Herblore',
            });
            if (!/^RESULT ok\b/.test(result)) throw Error(result);
        } else if (key === 'dragon') {
            // Use the route's sailing repack and Elvarg entry checks on this practice save.
            await sweepFromSave(name, key, { IRONMAN_LIVE_STAGE: '1' });
        } else if (key === 'junglepotion') {
            // Leave the Dragon Slayer kit behind. Take the Shilo supplies on the first Karamja trip.
            await bank(DRAYNOR_BANK.x, DRAYNOR_BANK.z);
            await sweepFromSave(name, key, { QUEST_CHAIN_NEXT: 'zombiequeen' });
        } else if (key === 'arrav') {
            await bank(3185, 3436);
            await step('scripts/aio-quester.ts', key, name + 'p');
        } else if (key === 'hero') {
            await step('scripts/route/hero-prep.ts');
            await step('scripts/aio-quester.ts', key, name + 'h');
        } else await sweepFromSave(name, key);
        const after = points();
        const endClock = readHandoffClock(path);
        console.log(`JOURNAL ${key} qp=${after} ticks=${endClock.playtime - startClock.playtime} relogs=${endClock.relogs - startClock.relogs}`);
        if (after <= before) throw Error('No saved quest reward for ' + key);
        if (last) {
            const log = await Bun.file(stats).slice(offset).text();
            console.log('QUEST_POINTS charged=' + journalFinish(log, name, before, startClock, endClock));
        }
    }
    if (points() !== publicBoards.maxQuestPoints) throw Error('Missing Quest Points finish');
}

async function stageBill(mode: BillMode, option?: 'journal' | 'drops') {
    const journal = option === 'journal', drops = option === 'drops';
    const prayerGoal = mode === 'bill' ? undefined : mode === 'bank-prayer' ? 99 : 43;
    const wild = mode === 'wild' || mode === 'overall';
    const charge = mode === 'charge' || wild;
    const ardougne = mode === 'ardougne' || charge;
    const western = mode === 'western' || mode === 'slayer' || ardougne;
    const altars = mode === 'altars' || western;
    const desert = mode === 'desert' || altars;
    const imp = mode === 'imp' || desert;
    const woods = mode === 'woods' || imp;
    const herb = mode === 'herb' || woods;
    const west = mode === 'falador' || herb;
    const anvil = mode === 'anvil' || west;
    const kitchen = mode === 'kitchen' || anvil;
    const quest = mode === 'vampire' || kitchen;
    const opener = prayerGoal !== undefined;
    const { stock, batches, vampire, falador, druid, carriers, fires } = buildStagingPlan(opener, altars, western, drops);
    if (kitchen) vampire.push({ id: objId('chisel'), amount: 1 });
    const pen = { x: 3229, z: 3298, level: 0 };
    const mainName = runBotName('hbill', 1);
    const fireNames = fires.length ? assertSafeStage2Accounts(mainName, fires.length).helperNames : [];
    const helpers = batches.map((_, i) => runBotName('hpack', i + 1));
    const continuation = journal ? questContinuation() : undefined;
    const couriers = continuation?.batches.map((_, i) => runBotName('hqpack', i + 1)) ?? [];
    const partners = continuation ? [mainName + 'p', mainName + 'h'] : [];
    const created: string[] = [];
    const botDir = (name: string) => join(rsSdkRoot(), 'bots', name);
    try {
        for (const [i, name] of [mainName, ...helpers, ...carriers.map(c => c.name), ...fireNames, ...couriers, ...partners].entries()) {
            if (RESERVED_ACCOUNTS.some(n => n.toLowerCase() === name) || existsSync(botDir(name)) || existsSync(playerSavePath(name))) {
                throw Error('Staging needs unused practice names');
            }
            const bot = await createBot(name);
            created.push(name);
            pointBotAt(bot.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');
            // Only helpers and quest partners get presets on a fresh run.
            if (wild && i === 0) continue;
            if (partners.includes(name)) {
                await applyPreset(name, name === partners[0] ? PRESETS.quest_arrav_staged! : PRESETS.quest_hero_assist_staged!);
                continue;
            }
            const batch = continuation?.batches[couriers.indexOf(name)];
            if (batch) {
                await applyPreset(name, { position: DRAYNOR_BANKER_POS, inventory: batch, varps: { 281: 1000, 173: 1 } });
                continue;
            }
            const carrier = carriers.find(c => c.name === name);
            const chunk = fires[fireNames.indexOf(name)];
            if (chunk) {
                await applyPreset(name, {
                    position: { x: chunk[0]!.x, z: chunk[0]!.z, level: 0 }, varps: { 281: 1000, 173: 1 },
                    inventory: chunk.map(p => ({ id: p.id, count: 1 })),
                });
                continue;
            }
            if (carrier) {
                const a = carrierAltar(carrier.altar);
                await applyPreset(name, {
                    position: { ...a.staging, level: 0 }, varps: { 281: 1000, 173: 1 },
                    inventory: [{ id: a.talisman, count: 1 }, ...Array.from({ length: 27 }, () => ({ id: 1436, count: 1 }))],
                    bank: carrier.loads > 1 ? [{ id: 1436, count: (carrier.loads - 1) * 27 }] : [],
                });
                continue;
            }
            await applyPreset(name, {
                position: opener && i < 2 ? { ...pen, x: pen.x + i } : i ? DRAYNOR_BANKER_POS : DRAYNOR_BANK,
                varps: { 281: 1000, 173: 1 }, inventory: i ? batches[i - 1]! : [], bank: [],
            });
        }
        const initial = wild ? 0 : readPlaytimeTicks(mainName);
        if (initial === null) throw Error('Missing practice start clock');
        const previous = process.env.SIM_QUEST_PLAYER;
        if (journal) process.env.SIM_QUEST_PLAYER = mainName;
        const stack = await startIsolatedStack().finally(() => {
            if (previous === undefined) delete process.env.SIM_QUEST_PLAYER;
            else process.env.SIM_QUEST_PLAYER = previous;
        });
        try {
            let stopped = false;
            const stop = () => { stopped = true; };
            const main = await openBot(mainName, { onStop: async () => stop() });
            const start = main.tick();
            let pass = false;
            try {
                await tick(main, 2);
                const m = meter(main, 'Runecraft');
                const cap = herb ? 5000 : anvil ? 4000 : opener ? 2000 : 500;
                const isStopped = () => stopped || main.tick() - start >= cap;
                if (wild) {
                    const tutorial = await skipTutorialFast(main, isStopped);
                    const drop = inv(main).length + batches[0]!.length - 28;
                    if (drop > 0) await dropTutorialJunk(main, isStopped, drop);
                    await walkWaypointsSafe(main, [[pen.x, pen.z, 1]], isStopped);
                    console.log(`TUTORIAL ticks=${tutorial} toCourier=${main.tick() - start}`);
                }
                if (opener) {
                    await delivery(main, mainName, helpers[0]!, batches[0]!, isStopped, stop);
                    if (!(await equipBatchFastOrBot(main, [1381], { stop: isStopped })).ok) throw Error('Missing air staff');
                    console.log('FLETCH ticks=' + await runFletch99(main, isStopped));
                    await windToDraynor(main, isStopped);
                    await depositAllOpenBank(main, m, isStopped);
                    await send(main, m, { type: 'closeModal' });
                    await waitUntil(main, () => !bankOpen(main), { timeoutTicks: 8 });
                }
                const from = opener ? 1 : 0;
                await bankDeliveries(main, mainName, helpers.slice(from), batches.slice(from), m, isStopped, stop);
                if (opener) {
                    await bankOpening(main, isStopped, 2000 - (main.tick() - start), { prayerGoal: prayerGoal!, quest, kitchen, anvil, west, herb, woods, drops, vampire, falador, druid, stock });
                }
                pass = true;
            } finally {
                if (!await settle([main], pass, 'Overall supply handoff') && pass) throw Error('Staging logout failed');
            }
            if (woods) await cutAndBury(mainName);
            if (imp) await impFromTrees(mainName);
            if (desert) {
                await knightsFromArena(mainName);
                if (charge) await chargeFromKnights(mainName);
                const { before, after } = await sweepFromSave(mainName, 'desertrescue', {
                    TOURIST_TRAP_PICKS: 'agility,agility', TOURIST_TRAP_STRENGTH: '1',
                });
                const gain = checkDesertReward(before.skills[16]!.xp, after.skills[16]!.xp, after.vars[197]);
                console.log(`DESERT agilityGain=${gain}`);
                if (altars) {
                    await altarFromSave(mainName, 'air', carriers);
                    await altarFromSave(mainName, 'body', carriers);
                    if (western) await westernQuests(mainName, ardougne, wild);
                    if (mode === 'slayer' || mode === 'overall') await slayerFromShed(mainName);
                    if (mode === 'overall') overallClocks(mainName, initial);
                    if (continuation) await finishJournal(mainName, continuation, couriers);
                }
            }
        } finally {
            await stack.stop();
        }
        const save = readPracticeSave(playerSavePath(mainName));
        const final = readPlaytimeTicks(mainName);
        if (final === null || final <= initial) throw Error('Practice clock did not advance');
        const clock = `playtime=${final} initial=${initial} loggedTicks=${final - initial}`;
        if (opener) {
            if (quest && (save.skills[0]?.xp ?? 0) < 120625) throw Error('Missing Vampire Slayer Attack reward');
            if (kitchen && (save.skills[12]?.xp ?? 0) < xpForLevel(99)) throw Error('Missing Crafting 99');
            if (west && ((save.skills[14]?.xp ?? 0) < xpForLevel(49) || (save.skills[3]?.xp ?? 0) < 158125)) throw Error('Missing Falador quest rewards');
            if (herb && (save.skills[15]?.xp ?? 0) < xpForLevel(99)) throw Error('Missing Herblore 99');
            for (const [index, target] of [[9, 99], [7, 99], [6, 75], [13, anvil ? 99 : 20], [5, prayerGoal]] as const) {
                const skill = save.skills.find(s => s.index === index);
                // The saved current level includes Prayer points spent protecting the fight.
                if (!skill || skill.xp < xpForLevel(target)) throw Error(`Opening skill ${index} saved at ${skill?.xp} XP, need ${xpForLevel(target)}`);
            }
            const { relogs } = readHandoffClock(playerSavePath(mainName));
            console.log(`OPENING pass deliveries=${batches.length} ${clock} relogs=${relogs} charged=${final - initial + relogs * RELOG_PENALTY_TICKS}`);
            return;
        }
        const bank = save.inventories[95] ?? [];
        const missing = stock.filter(i => !bank.some(s => s.id === i.id && s.count === i.count));
        if (missing.length || bank.length !== stock.length) throw Error(`Staging mismatch: ${bank.length} bank slots, expected ${JSON.stringify(missing)}`);
        console.log(`STAGING pass items=${stock.length} deliveries=${batches.length} ${clock}`);
    } finally {
        for (const name of created) {
            rmSync(botDir(name), { recursive: true, force: true });
            rmSync(playerSavePath(name), { force: true });
        }
    }
}

async function runIsolated(mode: 'sequence' | 'journal' | 'drops' | BillMode = 'sequence'): Promise<void> {
    const freeGiB = freemem() / 2 ** 30;
    if (freeGiB < PRACTICE_STARTUP_GB) {
        throw Error(`haggis-stage-seq --isolated needs ${PRACTICE_STARTUP_GB} GiB free (currently ${freeGiB.toFixed(1)} GiB); run via hosted CI measure_script`);
    }
    ensurePackedGameAssets();
    process.env.SIM_LOCKSTEP = '1';
    process.env.REHEARSE_TICK_MS ??= '25';
    process.env.RANDOM_EVENTS ??= '0';
    process.env.DEMO_OK = '';
    if (mode === 'journal' || mode === 'drops') return stageBill('overall', mode);
    if (mode !== 'sequence') return stageBill(mode);

    const wineCount = Number(process.env.WINE_COUNT ?? DEFAULT_WINE_COUNT);
    const plan = buildStageSeqPlan(wineCount);
    const accounts = assertSafeStageSeqAccounts(runBotName('hseq', 1));
    const botsDir = join(rsSdkRoot(), 'bots');
    const allNames = [
        accounts.mainName,
        accounts.stage1HelperName,
        ...accounts.bankerNames.slice(0, plan.bankerBatches.length),
        ...accounts.fmHelperNames,
    ];
    const cleanup = () => {
        for (const n of allNames) {
            rmSync(join(botsDir, n), { recursive: true, force: true });
            rmSync(playerSavePath(n), { force: true });
        }
    };
    cleanup();

    try {
        const createdMain = await createBot(accounts.mainName);
        pointBotAt(createdMain.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');

        const createdS1H = await createBot(accounts.stage1HelperName);
        pointBotAt(createdS1H.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');
        await applyPreset(accounts.stage1HelperName, {
            position: HELPER_SPAWN,
            coins: plan.stage1Supplies[OBJ_COINS],
            inventory: Object.entries(plan.stage1Supplies)
                .filter(([id]) => Number(id) !== OBJ_COINS)
                .map(([id, count]) => ({ id: Number(id), count })),
        });

        for (let b = 0; b < plan.bankerBatches.length; b++) {
            const bName = accounts.bankerNames[b]!;
            const createdBanker = await createBot(bName);
            pointBotAt(createdBanker.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');
            await applyPreset(bName, {
                position: { ...DRAYNOR_BANKER_POS },
                varps: { 281: 1000, 173: 1 },
                inventory: [...plan.bankerBatches[b]!],
            });
        }

        for (let k = 0; k < plan.fmHelperChunks.length; k++) {
            const hName = accounts.fmHelperNames[k]!;
            const chunk = plan.fmHelperChunks[k]!;
            const createdHelper = await createBot(hName);
            pointBotAt(createdHelper.envPath, ISOLATED.engine, ISOLATED.gateway, 'localhost');
            await applyPreset(hName, {
                position: { x: chunk[0]!.x, z: chunk[0]!.z, level: 0 },
                varps: { 173: 1 },
                inventory: chunk.map(p => ({ id: p.id, count: 1 })),
            });
        }

        const stack = await startIsolatedStack();
        try {
            const res = await runHaggisStageSeq(accounts, plan, wineCount);
            console.log(
                `STAGE_SEQ pass playtime=${res.endPlaytime} sumStages=${res.sumStageTicks}`
                + ` s1=${res.stage1.totalElapsedTicks} s1To2=${res.stage1To2Ticks}`
                + ` s2=${res.stage2.totalElapsedTicks}`
                + ` s3=${res.stage3.totalElapsedTicks}`
                + ` s4=${res.stage4.totalElapsedTicks}`
                + ` s5=${res.stage5.totalElapsedTicks}`
                + ` s6=${res.stage6.totalElapsedTicks}`
                + ` s7=${res.stage7.totalElapsedTicks}`,
            );
        } finally {
            await stack.stop();
        }
    } finally {
        cleanup();
    }
}

if (import.meta.main) {
    try {
        const [name, mode, courier] = process.argv.slice(2);
        if ((!name || name === '--isolated') && !mode) await runIsolated();
        else if (name === '--isolated-bill' && !mode) await runIsolated('bill');
        else if (name === '--isolated-opening' && !mode) await runIsolated('opening');
        else if (name === '--isolated-vampire' && !mode) await runIsolated('vampire');
        else if (name === '--isolated-kitchen' && !mode) await runIsolated('kitchen');
        else if (name === '--isolated-anvil' && !mode) await runIsolated('anvil');
        else if (name === '--isolated-falador' && !mode) await runIsolated('falador');
        else if (name === '--isolated-herb' && !mode) await runIsolated('herb');
        else if (name === '--isolated-woods' && !mode) await runIsolated('woods');
        else if (name === '--isolated-imp' && !mode) await runIsolated('imp');
        else if (name === '--isolated-desert' && !mode) await runIsolated('desert');
        else if (name === '--isolated-altars' && !mode) await runIsolated('altars');
        else if (name === '--isolated-western' && !mode) await runIsolated('western');
        else if (name === '--isolated-slayer' && !mode) await runIsolated('slayer');
        else if (name === '--isolated-ardougne' && !mode) await runIsolated('ardougne');
        else if (name === '--isolated-charge' && !mode) await runIsolated('charge');
        else if (name === '--isolated-wild' && !mode) await runIsolated('wild');
        else if (name === '--isolated-overall' && !mode) await runIsolated('overall');
        else if (name === '--isolated-journal' && !mode) await runIsolated('journal');
        else if (name === '--isolated-drops' && !mode) await runIsolated('drops');
        else if (name === '--isolated-bank-prayer' && !mode) await runIsolated('bank-prayer');
        else if (name && mode) await stageSlayer(name, mode, courier);
        else throw Error('Expected --isolated or a practice account and a Slayer preparation mode');
        process.exit(0);
    } catch (err) {
        console.error(`STAGE_SEQ fail ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
    }
}
