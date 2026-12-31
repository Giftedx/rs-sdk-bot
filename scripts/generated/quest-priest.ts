// The Restless Ghost from preset quest_priest (Lumbridge church beside Father Aereck; every skill 99; Lumbridge
// teleport runes from a helper). Reward: 1 QP, 1,125 Prayer XP before 25x (quest_priest.rs2:94-98).
// Varp %prieststart: 0 -> 1 Aereck, 2 Urhney (amulet of ghostspeak), 3 the ghost (amulet worn), 4 skull taken,
// 5 skull in the coffin (queued completion).
// Server truth: areas/area_lumbridge/scripts/father_aereck.rs2:40-50, father_urhney.rs2:30-57,
// quests/quest_priest/scripts/restless_ghost.rs2, quest_priest.rs2.
import { openQuest } from './quest-lib';
import type { Session } from '../../packages/core/src/inprocess';
import {waitUntil} from '../../packages/core/src/ticks';
import {leaveGhostBasement,retainedGhostSkull,takeLumbridgeKnife,takesLumbridgeKnife} from '../../packages/workers/src/quest/helpers';
import {questFlags} from '../../packages/core/src/quest-status';
import {readSkullResume,validateSkullResume,SKULL_WAIT_TICKS} from '../ghost-skull-entry';

const AERECK = { x: 3244, z: 3206 };
const URHNEY = { x: 3235, z: 3153 };
const COFFIN = { x: 3249, z: 3192 };                      // shutghostcoffin 2145, open: restless_ghost_altar
const GHOST = { x: 3249, z: 3194 };                       // npc_add(0_50_49_49_58, ghostx)
const LADDER_TOP = { id: 2147, x: 3104, z: 3162 };
const LADDER_UP = { x: 3103, z: 9576 };
const SKULL_AT = { x: 3120, z: 9567 };                    // obj 553 in maps/m48_149.jm2 (0 48 31)
const ITEM = { amulet: 552, skull: 553 };
// Talk/converse plans matching exact server state transitions:
// father_aereck.rs2:45 sets %prieststart = 1 at token 4; father_urhney.rs2:50-51 sets %prieststart = 2 + adds amulet at token 11;
// restless_ghost.rs2:14-29,130-139 sets %prieststart = 3 at token 16 and closes page 17 on the same tick;
// quest_priest.rs2:55-64 shows three mesbox pages before queue(priest_quest_complete, 0, 0) executes.
export const AERECK_PLAN = ['R', 2473, 'R', 'R'] as const;
export const URHNEY_PLAN = ['R', 2472, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R'] as const;
export const GHOST_PLAN = ['R', 'R', 'R', 'R', 2471, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
export const COFFIN_COMPLETE_PLAN = ['R', 'R', 'R'] as const;

// aereckOnly ends after the Aereck talk (stage 1). A route that passes the church first starts the quest there; the
// full run then finds the quest started, and the Aereck talk and church door steps return at once.
// onionFirst picks one onion in Fred's field (onion locs 3188-3191,3266-3268 in m49_51) before the quest, for a route
// whose Witch's Potion follows (ironman-guide): Fred's house -> field -> coffin is 132 planner tiles against 108, and
// Hetty then skips the Rimmington field (Wydin -> field -> range 129 against 58).
const FRED_ONIONS = { x: 3189, z: 3267, tol: 1 };
const ONION = 1957;
export async function executePriest(q: Awaited<ReturnType<typeof openQuest>>, options: { aereckOnly?: boolean; onionFirst?: boolean; knife?: boolean; gloves?: boolean; logs?: boolean } = {}) {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    // The stops bring the gather code, which a run without them does not load. The load starts here and ends before the first stop.
    const stops = options.gloves || options.logs ? import('../../packages/workers/src/quest/passing-stops') : undefined;
    try {
    const inBasement = () => (q.pos()?.worldZ ?? 0) > 9000;
    // Line 139 of restless_ghost.rs2 runs strictly after %prieststart = ^priest_spoken_ghost at line 138. A ghost that told
    // his problem before asks for his skull (:52-56), so a run that goes on after that talk does not wait for the page again.
    const ghostState = () => q.sawText(/so dull being a ghost|finding my skull|somewhere in the tower south west/i);
    const state=()=>questFlags(q.s.client)?.find(f=>f.name==='The Restless Ghost')?.state??'unknown';
    await waitUntil(q.s,()=>state()!=='unknown',{timeoutTicks:20});
    const retained=retainedGhostSkull(state(),q.inv(),q.s.sdk.getEquipment());
    const openCoffin = async (label: string): Promise<void> => {
        if (!q.near(3246, 3193, 6)) await q.walk(`${label} shed`, [{ x: 3246, z: 3193, tol: 6 }]);
        await q.openDoor(`${label} shed door`, 3247, 3193);
        const shut = () => q.findLoc(l => l.x === COFFIN.x && l.z === COFFIN.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
        const open = () => q.findLoc(l => l.x === COFFIN.x && l.z === COFFIN.z && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
        if (!open()) return q.step(`${label} coffin`, () => { const c = shut(); return c ? q.opLoc(c, q.opIndex(c, /^open$/i)) : q.waitTicks(1); }, () => !!open(), 12, 4);
        // An opened coffin stays 300 ticks and the ghost 100, so a coffin that another player opened can stand there with
        // no ghost. The other click on the coffin calls the ghost too (quest_priest.rs2, check_restlessghost_spawn).
        const ghostHere = () => !!q.npc(/^restless ghost$/i);
        if (label === 'ghost' && !ghostHere()) await q.step('ghost call', () => { const c = open() ?? shut(); return c ? q.opLoc(c, q.opIndex(c, /^(open|close)$/i)) : q.waitTicks(1); }, ghostHere, 12, 4);
    };
    if (options.onionFirst && !q.has(ONION)) {
        await q.walk('onion field', [FRED_ONIONS]);
        const onion = () => q.findLoc(l => /^onion$/i.test(l.name ?? ''));
        await q.step('onion pick', () => { const l = onion(); return l ? q.opLoc(l, q.opIndex(l, /^pick$/i)) : q.waitTicks(1); }, () => q.has(ONION), 12, 4);
        console.log(`GHOST_ONION ${q.s.tick()}`);
    }
    if(retained)console.log('GHOST_RETAINED_SKULL '+JSON.stringify({state:state(),position:q.pos()&&{x:q.pos().worldX,z:q.pos().worldZ,level:q.pos().level}}));
    else{
    const resume=process.env.GHOST_ENTRY;
    if(resume&&resume!=='skull-pickup')throw Error('unsupported GHOST_ENTRY');
    if(resume){
        if(!process.env.GHOST_PRIOR_RUN)throw Error('skull resume needs GHOST_PRIOR_RUN');
        const proof=readSkullResume(process.env.GHOST_PRIOR_RUN),p=q.pos();
        validateSkullResume(proof.prior,proof.log,proof.logout,{name:process.argv[2]!,x:p?.worldX??-1,z:p?.worldZ??-1,level:p?.level??-1,inventory:q.s.sdk.getInventory(),equipment:q.s.sdk.getEquipment()});
        q.milestone(3);
    }else{
    // 1. Aereck: "I'm looking for a quest!" sets 1 at token 4 (father_aereck.rs2:45).
    if (options.aereckOnly && ((q.s as { lifecycle?: { domain?: string } }).lifecycle?.domain !== 'practice' || state() !== 'not started')) throw Error('Aereck checkpoint needs a practice session and an unstarted quest');
    await q.talk('aereck', /^father aereck$/i, [/looking for a quest/i], () => state() === 'started' || q.sawText(/father urhney is an expert/i), AERECK, 60, true, AERECK_PLAN);
    q.milestone(1);
    if (options.aereckOnly) {
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        if (!await q.waitUntil(() => state() === 'started' && !q.dialogOpen(), 10)) await q.converse([], () => state() === 'started' && !q.dialogOpen(), 10);
        if (state() !== 'started' || q.dialogOpen()) throw Error('Aereck checkpoint unobserved');
        return true;
    }

    // 2. Urhney's hut in the swamp (door loc_1530 at 3234,3156, north wall): "Father Aereck sent me to talk to you.",
    // "He's got a ghost haunting his graveyard." gives the amulet (2) at token 11. The church door is loc_1533 at 3238,3210.
    // A route whose Cook segment took the amulet already (cook-job routeUrhney) skips the walk.
    const amuletOwned = q.has(ITEM.amulet) || (q.s.sdk.getEquipment() ?? []).some((i: any) => i.id === ITEM.amulet);
    if (!amuletOwned) {
        await q.openDoor('church door', 3238, 3210);
        // GHOST_ROUTE_KNIFE=1: the knife of the 3-tick pickaxe (gather/knife-reset.ts), 76 planner tiles on each leg of
        // this quest against 162 on the way from the coffin to the Cook's egg.
        const at = q.pos();
        if (at && takesLumbridgeKnife(!!options.knife, { x: at.worldX, z: at.worldZ, level: at.level }, q.inv(), q.s.sdk.getEquipment()))
            await takeLumbridgeKnife(q.s, async to => { await q.walk('knife', [to]); return q.near(to.x, to.z, 3); });
        if (!q.near(3234, 3157, 6)) await q.walk('to urhney', [{ x: 3234, z: 3157, tol: 6 }]);
        await q.openDoor('urhney door', 3234, 3156);
        // GHOST_ROUTE_GLOVES=1: the leather gloves of Witch's House lie in this hut.
        if (options.gloves) await (await stops)?.urhneyGlovesStop(q);
        await q.talk('urhney', /^father urhney$/i, [/father aereck sent me/i, /got a ghost haunting/i], () => q.has(ITEM.amulet), URHNEY, 60, true, URHNEY_PLAN);
    }
    q.milestone(2);
    const amuletSlot = q.slot(ITEM.amulet);
    if (amuletSlot !== undefined) await q.s.direct({ type: 'useInventoryItem', slot: amuletSlot, optionIndex: 2, reason: 'SDK' });

    // 3. The graveyard shed (door loc_1530 at 3247,3193): open the coffin, which spawns the ghost; talk with the amulet
    // worn: "Yep, now tell me what the problem is." sets 3 (restless_ghost.rs2:16-29, 130-139).
    await openCoffin('trial');
    for (let n = 0; n < 40; n++) { if (n > 2 && !q.npc(/^restless ghost$/i)) break; await q.waitTicks(3); }
    console.log(`TRIAL coffin open with no ghost at ${q.s.tick()} ghost=${!!q.npc(/^restless ghost$/i)} open=${!!q.findLoc(l => l.x === COFFIN.x && l.z === COFFIN.z && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)))}`);
    await openCoffin('ghost');
    if (q.has(ITEM.amulet)) await q.step('wear amulet', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.amulet)!, optionIndex: 2, reason: 'SDK' }), () => !q.has(ITEM.amulet), 3, 3);
    await q.talk('ghost', /^restless ghost$/i, [/yep, now tell me what the problem is/i], ghostState, GHOST, 60, false, GHOST_PLAN);
    q.milestone(3);

    // 4. The skull in the Wizards' Tower basement: north door (3109,3166), diagonal inner door (3107,3162, opened
    // directly from the east side after the north door opens to avoid doors.rs2:12-16 west-side teleport delay),
    // ladder down, and the basement corridor door (loc_1530 at 3111,9559). Taking the skull spawns a skeleton
    // (quest_priest.rs2:68-80); the bot leaves it.
    if (!q.near(3109, 3167, 5)) await q.walk('tower', [{ x: 3109, z: 3167, tol: 5 }]);
    await q.openDoor('tower north door', 3109, 3166);
    await q.openDoor('tower inner door', 3107, 3162);
    // GHOST_ROUTE_LOGS=1: three logs of Tree Gnome Village lie beside the ladder.
    if (options.logs) await (await stops)?.towerLogsStop(q);
    await q.climb('ladder down', () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down/i, inBasement);
    await q.dash('corridor', 3109, 9560, 7);
    await q.openDoor('skull door', 3111, 9559);
    }
    const skullOnGround = (): any => (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.skull);
    if (!resume && !skullOnGround()) await q.walk('to skull', [{ x: SKULL_AT.x, z: SKULL_AT.z, tol: 1 }]);
    if(!await q.waitUntil(()=>!!skullOnGround(),SKULL_WAIT_TICKS))throw Error('shared skull unavailable within '+SKULL_WAIT_TICKS+' ticks');
    await q.step('take skull', () => { const g = skullOnGround(); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(ITEM.skull), 20, 5);
    q.milestone(4);
    }

    // 5. Lumbridge teleport, the coffin again (it shuts after 300 ticks, quest_priest.rs2:14), the skull on the open
    // coffin opens three mesboxes before queue(priest_quest_complete, 0, 0) executes (quest_priest.rs2:55-64).
    if(!q.canCast('magic:lumbridge_teleport'))await leaveGhostBasement({pos:q.pos,openDoor:q.openDoor,dash:q.dash,
        waitForLadder:()=>waitUntil(q.s,()=>!!q.locAt(LADDER_UP.x,LADDER_UP.z),{timeoutTicks:15}),
        climbLadder:()=>q.climb('skull ladder up',()=>q.locAt(LADDER_UP.x,LADDER_UP.z),/climb-up|climb/i,()=>!inBasement()),
        waitForLanding:()=>waitUntil(q.s,()=>!!q.locAt(LADDER_TOP.x,LADDER_TOP.z),{timeoutTicks:15})});
    await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218, { walkTo: { x: 3246, z: 3193 } });
    await openCoffin('skull');
    const altar = () => q.findLoc(l => l.x === COFFIN.x && l.z === COFFIN.z && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
    await q.step('skull in coffin', () => { const a = altar(); return a ? q.useOnLoc(ITEM.skull, a) : q.waitTicks(1); }, () => questDone || Boolean(q.sawText?.(/put the skull in the coffin/i)) || !q.has(ITEM.skull), 12, 4);
    await q.converse([], () => questDone && !q.dialogOpen(), 20, true, COFFIN_COMPLETE_PLAN);
    q.milestone(5);
    return questDone;
    } finally {
        off();
    }
}

if (import.meta.main || (globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) {
    const handed = !!(globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION;
    const aereckOnly = !handed && process.argv[3] === '--aereck-checkpoint';
    if (aereckOnly) {
        const account = process.argv[2] ?? '';
        if (!/^aiob[a-z0-9]+$/i.test(account)) throw Error('Aereck checkpoint needs a bench fixture account');
        const { serverFromEnv } = await import('../../packages/core/src/bot');
        const { isLocalServer } = await import('../../packages/core/src/localserver');
        const { resolveBotEnvPath } = await import('../../packages/core/src/practice-paths');
        if (!isLocalServer(serverFromEnv(await Bun.file(resolveBotEnvPath(account)).text()))) throw Error('Aereck checkpoint needs a local practice server');
    }
    // The checkpoint keeps auto retaliate as it found it, so the segments after it start from the settings they had.
    const q = await openQuest({ cap: 1500, lumbridgeOk: true, burst: true, preserveAutoRetaliate: aereckOnly });
    try {
        const on = (name: string) => process.env[name] === '1' || process.argv.includes(`${name}=1`);
        const done = await executePriest(q, { aereckOnly, onionFirst: !handed && process.argv.slice(3).includes('--onion-first'), knife: on('GHOST_ROUTE_KNIFE'), gloves: on('GHOST_ROUTE_GLOVES'), logs: on('GHOST_ROUTE_LOGS') });
        await q.end(done, aereckOnly ? 'ironman-aereck' : 'qp=1');
    } catch (e) {
        await q.fail(String(e));
    }
}
