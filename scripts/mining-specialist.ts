import { existsSync } from 'node:fs';
import type { BotAction } from '../vendor/rs-sdk/sdk/types';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { xpForLevel } from '../packages/planner/src/curve';
import { finish, settle } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { miningProfiles, MINING_SITES, incidentalMiningGems, runRotationMining, siteTiles } from '../packages/workers/src/gather';
import { enterMine, IronBeatCaster, leaveCaster, leaveMine, localCaster, MEET, readyMiner, runIronBeat, warmPlan, watchTurn, type CasterLink } from '../packages/workers/src/gather/iron-beat-run';
import { casterFault, wearCasterArmour } from './companion-caster';
import {
    companionName,
    externalSupplierName,
    openCompanion,
    openHelperAndMain,
    skipTutorialFast,
    dropTutorialJunk,
    startHelperTradeArm,
    receiveTradeFast,
    settleHelper,
    rubTeleport,
    walkWaypointsSafe,
    sailBrimhavenToArdougne,
    isLiveSupplyVariant,
    itemQty,
    chebDist,
    SKILL_MULTI3_MAKE1_A,
    OBJ_KNIFE,
    OBJ_LOGS,
    OBJ_COINS,
    OBJ_GLORY_4,
    OBJ_DUELING_8,
    RING_OF_DUELING_IDS,
    OBJ_GAMES_8,
} from './gathering-specialist-lib';

export const OBJ_RUNE_PICKAXE = 1275;
export const OBJ_CLAY = 434;
export const OBJ_COPPER_ORE = 436;
export const OBJ_IRON_ORE = 440;
export const IRON_ORE_XP_25X = 875;

export const MINING_GLORY_IDS = [OBJ_GLORY_4, 1710, 1708, 1706] as const;

/**
 * The only way on foot from Castle Wars to Ardougne runs over a strip of three tiles past the spawn of a wolf (npc 106 at 2478,3200).
 * The walker closes it for an account with 10 Hitpoints, so the route clicks these two tiles itself: about 12 ticks at a run.
 */
export const WOLF_STRIP = { from: [2480, 3189], over: [[2479, 3201], [2483, 3209]] } as const;

async function runPastWolf(s: Session, stop: () => boolean): Promise<void> {
    for (const [x, z] of WOLF_STRIP.over) {
        const there = () => { const p = s.sdk.getState()?.player; return !!p && chebDist({ x, z }, { x: p.worldX, z: p.worldZ }) <= 1; };
        for (let tries = 0; tries < 4 && !stop() && !there(); tries++) {
            await s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
            await waitUntil(s, there, { timeoutTicks: 10 });
        }
    }
}

// 18 supply slots (no Super energy(4) — NODE_INFINITE_RUN=true): Doric's Quest (Mining 1->49) + Castle Wars -> Ardougne Zoo 3t knife.
export const MINING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_RUNE_PICKAXE]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_LOGS]: 2,
    [OBJ_CLAY]: 6,
    [OBJ_COPPER_ORE]: 4,
    [OBJ_IRON_ORE]: 2,
    [OBJ_GAMES_8]: 1,
    [OBJ_DUELING_8]: 1,
};

export const MINING_SPECIALIST_LIVE_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_RUNE_PICKAXE]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_LOGS]: 2,
    [OBJ_CLAY]: 6,
    [OBJ_COPPER_ORE]: 4,
    [OBJ_IRON_ORE]: 2,
    [OBJ_GLORY_4]: 1,
    [OBJ_DUELING_8]: 1,
};

/** IRON_BEAT=1: the hobgoblin mine with a helper that casts (packages/workers/src/gather/iron-beat-run.ts). The bow makes the hit set a delay of 1 tick. */
export const OBJ_SHORTBOW = 841;
const OBJ_SHARK = 385;
export const MINING_BEAT_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_RUNE_PICKAXE]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_LOGS]: 2,
    [OBJ_CLAY]: 6,
    [OBJ_COPPER_ORE]: 4,
    [OBJ_IRON_ORE]: 2,
    [OBJ_GLORY_4]: 1,
    [OBJ_SHORTBOW]: 1,
    [OBJ_SHARK]: 3,
};
export const isIronBeat = (): boolean => process.env.IRON_BEAT === '1';

async function mineWithCaster(main: Session, link: CasterLink, isStopped: () => boolean): Promise<{ made: number; note: string }> {
    await rubTeleport(main, MINING_GLORY_IDS, 1, p => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515, isStopped);
    await readyMiner(main);
    warmPlan();
    const turned = watchTurn(main);
    await walkWaypointsSafe(main, [[3112, 3560, 4], [3126, 3650, 4], [MEET.x, 3745, 1], [MEET.x, MEET.z, 0]], isStopped);
    const from = main.tick(), hit = await enterMine(main, isStopped, turned);
    turned.stop();
    console.log(`IRON_BEAT_ENTER helper=${hit} ticks=${main.tick() - from}`);
    if (!hit) throw Error('the helper did not cast at the meeting tile');
    const res = await runIronBeat(main, {
        stop: isStopped,
        done: () => (main.sdk.getSkill('Mining')?.baseLevel ?? 0) >= 99,
        link,
        trace: Number(process.env.BEAT_TRACE ?? 0),
    });
    return { made: res.made, note: ` rate=${res.rate.toFixed(3)} beat=${JSON.stringify(res)}` };
}

async function exitGamesRoomToBurthorpe(main: Awaited<ReturnType<typeof openHelperAndMain>>['main'], stop: () => boolean): Promise<void> {
    let lastClickLvl = -1;
    let lastClickAt = -10;
    for (let i = 0; i < 30 && !stop(); i++) {
        const p = main.sdk.getState()?.player;
        if (!p) {
            await waitTicks(main, 1);
            continue;
        }
        if (p.level === 0 && p.worldX >= 2890 && p.worldX <= 2910 && p.worldZ >= 3555 && p.worldZ <= 3575) return;
        const targetLocId = p.level === 0 ? 4622 : 4627;
        const locs = (main.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => l.id === targetLocId && (p.level !== 0 || l.x === 2207))
            .sort((a, b) => chebDist({ x: a.x, z: a.z }, { x: p.worldX, z: p.worldZ }) - chebDist({ x: b.x, z: b.z }, { x: p.worldX, z: p.worldZ }));
        const loc = locs[0];
        if (loc && (lastClickLvl !== p.level || i - lastClickAt >= 5)) {
            lastClickLvl = p.level;
            lastClickAt = i;
            await main.sdk.sendInteractLoc(loc.x, loc.z, loc.id, 1);
        }
        await waitTicks(main, 1);
    }
    throw Error('failed climbing Games Room stairs to Burthorpe');
}

export function remainingIronOresTo99(currentXp: number): number {
    return Math.max(0, Math.ceil((xpForLevel(99) - currentXp) / IRON_ORE_XP_25X));
}

async function completeDoricQuest(main: Awaited<ReturnType<typeof openHelperAndMain>>['main'], stop: () => boolean): Promise<void> {
    const converse = async (pats: readonly RegExp[], done: () => boolean, maxTicks = 25): Promise<void> => {
        for (let i = 0; i < maxTicks && !stop(); i++) {
            if (done()) return;
            const d = main.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opt = d.options.find(o => pats.some(re => re.test(o.text)));
                await main.direct({ type: 'clickDialogOption', optionIndex: opt ? opt.index : 0, reason: 'SDK' });
            }
            await waitTicks(main, 1);
        }
    };

    const talkDoric = async () => {
        for (let t = 0; t < 4 && !stop(); t++) {
            const npc = main.sdk.findNearbyNpc(/^doric$/i);
            if (npc && chebDist({ x: npc.x, z: npc.z }, { x: main.sdk.getState()!.player!.worldX, z: main.sdk.getState()!.player!.worldZ }) <= 5) {
                const r = await main.bot.talkTo(/^doric$/i);
                if (r.success || main.sdk.getDialog()?.isOpen) return;
            }
            await main.bot.walkTo(2952, 3451, 1);
            await waitTicks(main, 1);
        }
        throw Error('could not talk to Doric');
    };

    await talkDoric();
    let part1Open = false;
    await converse(
        [/wanted to use your anvils/i, /yes, i will get you materials/i],
        () => {
            const open = !!main.sdk.getDialog()?.isOpen;
            if (open) part1Open = true;
            return part1Open && !open;
        },
        25,
    );

    await talkDoric();
    await converse(
        [/have my materials/i, /yes/i],
        () => (main.sdk.getSkill('Mining')?.baseLevel ?? 1) >= 49,
        35,
    );
    if ((main.sdk.getSkill('Mining')?.baseLevel ?? 1) < 49) {
        throw Error(`Doric's Quest did not grant Mining 49 (level=${main.sdk.getSkill('Mining')?.baseLevel})`);
    }
}

if (import.meta.main) {
    for (const a of process.argv.slice(3)) if (/^[A-Z_]+=/.test(a)) process.env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
    const account = process.argv[2];
    const helperName = process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`;
    const cap = Number(process.env.CAP ?? 4400);
    if (!account) throw Error('usage: bun scripts/mining-specialist.ts <account> [helperAccount]');

    // This process also plays the helper that casts (CASTER or TANKS), because both accounts must send in one server tick.
    // scripts/companion-caster.ts prepares the helper.
    let caster: Session | undefined, halted = false;
    if (isIronBeat()) {
        const casterName = companionName('CASTER');
        if (!casterName) throw Error('the iron mine needs a helper that casts: name it in CASTER or TANKS');
        process.env.STALL_TICKS ??= '3000';
        caster = await openCompanion(casterName, () => { halted = true; }, async s => { await wearCasterArmour(s); return casterFault(s); });
    }
    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => halted || stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let helperDone: Promise<void> | undefined;
    let ok = false;
    let detail = '';

    const supplies = isIronBeat() ? MINING_BEAT_SUPPLIES : isLiveSupplyVariant() ? MINING_SPECIALIST_LIVE_SUPPLIES : MINING_SPECIALIST_SUPPLIES;
    let readyForTrade = false;
    const arm = startHelperTradeArm(helper, main.name, isStopped, () => readyForTrade);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        await dropTutorialJunk(main, isStopped, 13);
        readyForTrade = true;
        const tradeTicks = await receiveTradeFast(main, helper, supplies, isStopped, arm, { [OBJ_GLORY_4]: MINING_GLORY_IDS },
            // A rehearsal names every helper. The first one holds the kit.
            helper?.name ?? externalSupplierName()?.split(',')[0]);
        helperDone = settleHelper(helper).catch(err => {
            console.log(`WARN helper settle: ${String(err)}`);
        });

        if (itemQty(main, OBJ_GAMES_8) > 0) {
            await rubTeleport(
                main,
                [OBJ_GAMES_8],
                1,
                p => p.level === 0 && p.worldX >= 2195 && p.worldX <= 2220 && p.worldZ >= 4925 && p.worldZ <= 4950,
                isStopped,
            );
            await exitGamesRoomToBurthorpe(main, isStopped);
            await walkWaypointsSafe(main, [[2952, 3451, 2]], isStopped);
        } else if (MINING_GLORY_IDS.some(id => itemQty(main, id) > 0)) {
            await rubTeleport(
                main,
                MINING_GLORY_IDS,
                1,
                p => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515,
                isStopped,
            );
            await walkWaypointsSafe(main, [[3020, 3425, 4], [2952, 3451, 2]], isStopped);
        } else {
            await walkWaypointsSafe(
                main,
                [[3140, 3260, 4], [3075, 3315, 4], [3072, 3375, 4], [3010, 3408, 4], [2952, 3451, 2]],
                isStopped,
            );
        }

        await completeDoricQuest(main, isStopped);
        const doricTicks = main.tick() - t0;

        if (isIronBeat()) {
            const local = new IronBeatCaster(caster!, main.name);
            const off = caster!.onTick(() => void local.step());
            const res = await mineWithCaster(main, localCaster(local), isStopped);
            if (typeof off === 'function') off();
            const lvl = main.sdk.getSkill('Mining')?.baseLevel ?? 0;
            ok = lvl >= 99;
            detail = `level=${lvl} xp=${main.sdk.getSkillXp('Mining') ?? 0} ticks=${main.tick() - t0} tut=${tutTicks} trade=${tradeTicks} doric=${doricTicks} ores=${res.made}${res.note} casts=${local.casts} casterMagic=${caster!.sdk.getSkill('Magic')?.baseLevel}`;
            console.log(`MINING_DONE ${detail}`);
            await Promise.all([leaveMine(main), leaveCaster(caster!)]);
        } else {
        const useDueling = RING_OF_DUELING_IDS.some(id => itemQty(main, id) > 0);
        if (useDueling) {
            await rubTeleport(
                main,
                RING_OF_DUELING_IDS,
                /castle wars/i,
                p => p.level === 0 && p.worldX >= 2430 && p.worldX <= 2455 && p.worldZ >= 3075 && p.worldZ <= 3105,
                isStopped,
            );
            await walkWaypointsSafe(main, [[...WOLF_STRIP.from, 1]], isStopped);
            await runPastWolf(main, isStopped);
            await walkWaypointsSafe(main, [[2603, 3234, 1]], isStopped);
        } else {
            await rubTeleport(
                main,
                MINING_GLORY_IDS,
                2,
                p => p.worldX >= 2900 && p.worldX <= 2960 && p.worldZ >= 3140 && p.worldZ <= 3200,
                isStopped,
            );
            await walkWaypointsSafe(main, [[2774, 3228, 3]], isStopped);
            await sailBrimhavenToArdougne(main, isStopped);
            await walkWaypointsSafe(main, [[2603, 3234, 1]], isStopped);
        }

        const mineStart = main.tick() - t0;
        const ironProfile = miningProfiles().find(p => p.name === 'iron_rock_table');
        if (!ironProfile) throw Error('missing iron_rock_table profile');
        const site = MINING_SITES.find(s => s.key === 'ardougne-zoo-iron');
        if (!site) throw Error('missing ardougne-zoo-iron site');
        const rocks = siteTiles(ironProfile, site);
        const need = remainingIronOresTo99(main.sdk.getSkillXp('Mining') ?? 0);

        const keepIds = [OBJ_RUNE_PICKAXE, ...MINING_GLORY_IDS, ...RING_OF_DUELING_IDS, OBJ_COINS];
        type MiningSendActions = Parameters<NonNullable<Parameters<typeof runRotationMining>[0]['send']>>[0];
        const makeMiningDriver = () => ({
            state: () => main.sdk.getState(),
            tick: () => main.tick(),
            stop: isStopped,
            mine: (l: { x: number; z: number; id: number }) => main.sdk.sendInteractLoc(l.x, l.z, l.id, 1).then(r => r.success),
            wait: (test: () => boolean, ticks: number) => waitUntil(main, test, { timeoutTicks: ticks }),
            step: () => waitTicks(main, 1),
            clearModal: () => main.direct({ type: 'closeModal', reason: 'SDK' }).then(() => {}),
            send: async (acts: MiningSendActions) => {
                const st = main.sdk.getState();
                const all: BotAction[] = [];
                if ((st?.dialog?.isOpen || st?.modalOpen) && !acts.some(a => a.type === 'closeModal') && acts.length < 5) {
                    all.push({ type: 'closeModal', reason: 'SDK' });
                }
                for (const a of acts) all.push({ ...(a as BotAction), reason: 'SDK' });
                await Promise.all(all.map(a => main.direct(a)));
            },
        });
        // The knife reset stays on to level 99: without it a rune pickaxe takes 4.3 ticks an ore from level 41 on, with it 3.2
        // (extra:specialist-mining-live, seeds 7 and 8: 3,828 and 3,809 ticks, and no 99 in 4,400 without it).
        const rot = need > 0 && !isStopped()
            ? await runRotationMining(
                  makeMiningDriver(),
                  ironProfile,
                  {
                      maximum: need,
                      cap: Math.max(200, cap - (main.tick() - t0)),
                      idleTicks: 240,
                      knife: process.env.MINING_KNIFE !== '0',
                      drop: true,
                      make1: SKILL_MULTI3_MAKE1_A,
                      rocks,
                      pick: 'roll',
                      keep: keepIds,
                  },
                  2,
                  incidentalMiningGems,
              )
            : { made: 0 };

        const totalTicks = main.tick() - t0;
        const lvl = main.sdk.getSkill('Mining')?.baseLevel ?? 0;
        const xp = main.sdk.getSkillXp('Mining') ?? 0;
        ok = lvl >= 99;
        detail = `level=${lvl} xp=${xp} ticks=${totalTicks} tut=${tutTicks} trade=${tradeTicks} doric=${doricTicks} mineStart=${mineStart} ores=${rot.made}`;
        }
    } catch (error) {
        detail = String(error);
    } finally {
        arm.close();
    }

    await helperDone;
    // The run of the miner has one LOGOUT line and one RESULT line of its own.
    if (caster) await settle([caster], true, 'the helper is out', { log: l => console.log(`HELPER ${l}`) });
    await finish([main, ...(helper ? [helper] : [])], ok, detail);
}
