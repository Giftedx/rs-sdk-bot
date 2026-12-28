// MEASURED: 3/3 on practice in 449-455 ticks, see research/quest-plan.md section 1n.
// Sea Slug from preset quest_seaslug (beside Caroline), at the planner's state for the rival-seaslug row (tick
// 24,985; Firemaking 99, Fishing 1). Reward: 71,750 Fishing (x25: 179,375), 1 QP (caroline.rs2:33-48).
// Varp %seaslugquest (159, quest_seaslug.constant): 1 Caroline; 2 Holgart wants swamp paste; 3 the paste (helper item
// 1941), Holgart rows to the platform (holgart_ardougne.rs2:93-117); 4 Kennith, shouted to across the wall upstairs
// (kennith.rs2, quest_seaslug.rs2 kennithwall); 5 Holgart rows to the island (holgart_platform.rs2:83-89); 6 Kent
// (kent.rs2), then Holgart back to the platform; 7 the dry sticks rubbed with the torch in the pack (Firemaking 30,
// quest_seaslug.rs2:42-63); 8 Kennith; 9 kick the loose panel; 10 Kennith; 11 rotate the crane; Holgart to the shore;
// Caroline. The ladder up needs a lit torch from stage 6 (quest_seaslug.rs2:65-79). The boat from Ardougne (and from
// the island) puts a lit torch out (holgart_ardougne.rs2:152-167), so the torch is lit after the island.
// Paths below are under vendor/rs-sdk/server/content/scripts/.
import type { Session } from '../../packages/core/src/inprocess';
import { openQuest, type PlanToken } from './quest-lib';
import { fixBridgedLocChanges } from '../../packages/core/src/bridgefix';
import { countById } from '../../packages/core/src/inventory-count';
import { seaslugAtSea } from '../../packages/workers/src/quest/resume';
import { passingStopsOn, seaslugBearStop } from '../../packages/workers/src/quest/passing-stops';

const CAROLINE = { x: 2716, z: 3302 };
const HOLGART_LAND = { x: 2720, z: 3306 };
const PLATFORM = { x: 2782, z: 3273 };                     // ^seaslug_platform_coord
const ISLAND = { x: 2800, z: 3320 };                       // ^seaslug_island_coord
const SHORE = { x: 2722, z: 3305 };                        // ^seaslug_shore_coord
const LADDER = { x: 2784, z: 3286 };                       // slugladder (2517), maps/m43_51.jm2
const WALL = { x: 2764, z: 3287 };                         // kennithwall (2519)
const PANEL = { x: 2765, z: 3288 };                        // loosepanel (2518)
const CRANE = { x: 2768, z: 3286 };                        // fishingcrane (2520), 4x4; used from z >= 3289
const STICKS = { x: 2784, z: 3289 };                       // damp sticks (1467) spawn
const GLASS_DOOR = { x: 2765, z: 3287 };                  // loc_1533 east wall; broken glass (1469) at 2765,3289
const ITEM = { paste: 1941, torch: 596, lit: 594, damp: 1467, glass: 1469, dry: 1468, food: 379 };
const CAROLINE1_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R'] as const;
const HOLGART2_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 2462, 'R'] as const;
const SHOUT1_PLAN = ['R', 'R', 'R', 'R', 'R', 'R'] as const;
const SHOUT2_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const SHOUT3_PLAN = ['R', 'R', 'R', 'R', 'R', 'R'] as const;
const HOLGART_PLATFORM_PLAN = ['R', 'R', 'R', 'R'] as const;
const KENT_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const HOLGART_ISLAND_PLAN = ['R', 'R'] as const;
const BAILEY_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const HOLGART_HOME_PLAN = ['R', 'R', 'R'] as const;
const CAROLINE2_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;

type TorchQuest = Pick<Awaited<ReturnType<typeof openQuest>>,
    'has' | 'talk' | 'converse' | 'dialogOpen' | 'guard' | 'fail' | 's' | 'slot' | 'waitUntil' | 'msgCount'>;

// Holgart closes the conversation before p_delay(2). The next NPC's plan
// must not run against the arrival mesbox on the island or shore.
export async function takeSeaSlugBoat(
    q: Pick<TorchQuest, 'talk' | 'msgCount' | 'waitUntil' | 'fail' | 'dialogOpen' | 's'>,
    label: 'holgart 2' | 'holgart platform' | 'holgart island' | 'holgart home' | 'holgart land', arrived: () => boolean,
) {
    const [home, plan] = ({
        'holgart 2': [HOLGART_LAND, HOLGART2_PLAN],
        'holgart platform': [PLATFORM, HOLGART_PLATFORM_PLAN],
        'holgart island': [ISLAND, HOLGART_ISLAND_PLAN],
        'holgart home': [PLATFORM, HOLGART_HOME_PLAN],
        // A resume from land: "Will you take me there?" from 3 on (holgart_strangethings), no choice at 5
        // (holgart_back_kent rows to the island).
        'holgart land': [HOLGART_LAND, undefined],
    } as const)[label];
    const boarded = /you board the (?:small )?row boat/i;
    const before = q.msgCount(boarded);
    const choices = label === 'holgart land' ? [/will you take me there/i] : home === HOLGART_LAND ? [/okay, lets do it/i] : [];
    await q.talk(label, /^holgart$/i, choices,
        () => arrived() || q.msgCount(boarded) > before, home, 40, true, plan);
    if (!arrived() && !await q.waitUntil(arrived, 5)) await q.fail(label + ' did not arrive');
    if (q.dialogOpen()) {
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        if (home === PLATFORM && !await q.waitUntil(() => !q.dialogOpen(), 3)) await q.fail(label + ' arrival still open');
    }
}

// Pinned bailey.rs2 stage seaslug_spoken_kent gives torch_unlit (596); m43_51.jm2 NPC 695 at 2763,3276,0.
// Acquire before rubbing: quest_seaslug.rs2 advances stage even when successful rubbing has no torch to light.
export async function lightSeaSlugTorch(q: TorchQuest): Promise<void> {
    await q.guard('torch entry');
    if (!q.has(ITEM.torch) && !q.has(ITEM.lit)) {
        await q.talk('bailey torch', /^bailey$/i, [], () => q.has(ITEM.torch), { x: 2763, z: 3276 }, 60, true, BAILEY_PLAN);
        await q.converse([], () => !q.dialogOpen(), 10, true, ['R', 'R']);
        await q.guard('bailey torch receipt');
        if (!q.has(ITEM.torch)) await q.fail('Bailey torch not received');
    }
    for (let i = 0; i < 6 && !q.has(ITEM.lit); i++) {
        await q.guard('light torch');
        if (!q.has(ITEM.torch)) await q.fail('no unlit torch');
        if (!q.has(ITEM.dry)) await q.fail('no dry sticks');
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.dry)!, optionIndex: 1, reason: 'SDK' });
        await q.waitUntil(() => q.has(ITEM.lit) || q.msgCount(/smoke momentarily then die out\.$/i) > i, 6);
    }
    if (!q.has(ITEM.lit)) await q.fail('torch not lit');
}

type PasteQuest = Pick<Awaited<ReturnType<typeof openQuest>>,
    'has' | 'cnt' | 'near' | 'lvl' | 'guard' | 'fail' | 's' | 'st' | 'waitUntil'>;

// shop-buyer stages owned paste in Ardougne south bank. Other missing-input starts refuse before travelling.
export async function takeSeaSlugPaste(q: PasteQuest): Promise<void> {
    await q.guard('paste entry');
    if (q.has(ITEM.paste)) return;
    if (q.lvl() !== 0 || !q.near(2654, 3283, 6)) await q.fail('missing held paste: start at Ardougne south bank');
    const generation = q.s.bankObservation?.()?.generation ?? -1;
    await q.guard('paste bank');
    if (!(await q.s.bot.openBank()).success) await q.fail('paste bank unavailable');
    await q.guard('paste bank observation');
    const fresh = await q.waitUntil(() => !!q.st()?.bank?.isOpen && (q.s.bankObservation?.()?.generation ?? -1) > generation, 6);
    if (!fresh) await q.fail('paste bank unobserved');
    const before = q.s.bankObservation!()!;
    const stored = (items: { id: number; count: number }[]) => countById(items, ITEM.paste);
    const bankBefore = stored(before.items), packBefore = q.cnt(ITEM.paste);
    const paste = q.st()?.bank?.items.find((i: { id: number }) => i.id === ITEM.paste);
    if (bankBefore < 1 || !paste) await q.fail('owned bank paste missing');
    await q.guard('paste withdrawal');
    if (!(await q.s.bot.withdrawItem(paste, 1, { asNote: false })).success) await q.fail('paste withdrawal refused');
    const received = await q.waitUntil(() => {
        const after = q.s.bankObservation?.();
        return !!after && after.generation > before.generation && stored(after.items) === bankBefore - 1 && q.cnt(ITEM.paste) === packBefore + 1;
    }, 6);
    await q.guard('paste receipt');
    if (!received) await q.fail('paste withdrawal unobserved');
    if (!(await q.s.bot.closeBank()).success) await q.fail('paste bank close refused');
    await q.guard('paste ready');
}

// quest-sweep imports with an already owned session.
export async function runSeaSlugQuest(
    session?: Session,
    opts: { cap?: number; eatAt?: number; keepAlive?: boolean; stop?: () => boolean } = {},
): Promise<boolean> {
const q = await openQuest({
    session,
    stop: opts.stop,
    cap: opts.cap ?? 2000,
    eatAt: opts.eatAt ?? 40,
    food: [ITEM.food],
    burst: true,
    keepAlive: opts.keepAlive,
});
if (!fixBridgedLocChanges((q.s as any).client)) console.log('WARN bridge fix not applied');
try {
    let questDone = false;
    const offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+sea slug/i) > 0) questDone = true; });
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => (a.distance ?? 0) - (b.distance ?? 0))[0];
    const pickUp = async (label: string, id: number): Promise<void> => {
        if (q.has(id)) return;
        await q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 15, 5);
    };
    const listLocs = (r = 6) => q.locs().filter((l: any) => l.distance <= r).map((l: any) => `${l.name}#${l.id}@${l.x},${l.z}:${(l.optionsWithIndex ?? []).map((o: any) => o.text).join('/')}`).join(' ');
    const ladder = (re: RegExp) => () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 25 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const locOp = async (label: string, id: number, at: { x: number; z: number }, ok: () => boolean, ticks = 12): Promise<void> => {
        await q.step(label, () => {
            const l = q.findLoc(l => l.id === id || (l.x === at.x && l.z === at.z && (l.optionsWithIndex ?? []).length > 0));
            if (!l) { console.log(`WARN ${label}: no loc; ${listLocs()}`); return q.waitTicks(1); }
            return q.opLoc(l, 1);
        }, ok, ticks, 4);
    };
    const shout = async (label: string, ok: () => boolean, plan?: readonly PlanToken[]): Promise<void> => {
        // South of the wall (Kennith is 2 tiles north, quest_seaslug.rs2:119-122), in the room behind door loc_1530
        // (2764,3285, a bridged tile: fixBridgedLocChanges).
        await q.walk(`to wall ${label}`, [{ x: WALL.x, z: WALL.z - 1, tol: 0 }]);
        await locOp(`shout ${label}`, 2519, WALL, () => q.dialogOpen() || ok(), 10);
        await q.converse([], () => ok() && !q.dialogOpen(), 30, true, plan);
        if (!ok()) await q.fail(`shout ${label}`);
    };

    // The varp stage to go on from (the sweep's resume, packages/workers/src/quest/resume.ts seaslugJournalStage), where
    // the account stands: the start tile on land, or the platform or the island after a stop at sea (resume inPlace).
    // Benches: extra:sweep-seaslug-resume-<stage>.
    const FROM = q.stageFrom('SEASLUG_FROM');
    const where = () => { const p = q.pos(); return p ? seaslugAtSea({ x: p.worldX, z: p.worldZ }) ?? 'land' : 'land'; };
    const onPlatform = () => q.near(PLATFORM.x, PLATFORM.z, 6);
    const getDrySticks = async (): Promise<void> => {
        if (q.has(ITEM.dry)) return;
        // The damp sticks and the broken glass on the platform; dried at once (no stage check, quest_seaslug.rs2:29-40).
        await q.walk('to sticks', [{ x: STICKS.x, z: STICKS.z, tol: 1 }]);
        await pickUp('damp sticks', ITEM.damp);
        // Broken glass at 2765,3289, in the room under Kennith's room. The room door (loc_1533, 2765,3287) is on a
        // bridged tile; fixBridgedLocChanges (packages/core/src/bridgefix.ts) makes the lite client route through it
        // once it is open. Without it the lite collision keeps the closed door and the pickup is "I can't reach that!".
        await q.walk('to glass door', [{ x: GLASS_DOOR.x + 1, z: GLASS_DOOR.z, tol: 0 }]);
        const closedDoor = () => q.findLoc(l => l.id === 1533 && l.x === GLASS_DOOR.x && l.z === GLASS_DOOR.z);
        if (closedDoor()) await q.step('open glass door', () => q.opLoc(closedDoor(), 1), () => !closedDoor(), 6, 3);
        await pickUp('broken glass', ITEM.glass);
        await q.step('dry sticks', () => q.useOnItem(ITEM.glass, ITEM.damp), () => q.has(ITEM.dry), 6, 3);
        q.milestone('sticks');
    };
    const ladderDown = async (label: string): Promise<void> => {
        if (q.lvl() === 0) return;
        await q.walk(`to ladder top ${label}`, [{ x: LADDER.x - 3, z: LADDER.z, tol: 3 }]); // the top is 2784,3286,1 (loc 1746)
        await q.climb(`ladder down ${label}`, ladder(/climb-down/i), /climb-down/i, () => q.lvl() === 0);
    };

    if (FROM < 3) await takeSeaSlugPaste(q);

    // 1-3. Caroline; Holgart twice (the paste); the row boat to the platform.
    if (FROM < 1) {
        await q.talk('caroline 1', /^caroline$/i, [/i suppose so/i], () => q.sawText(/i'll reward you for your time/i), CAROLINE, 40, false, CAROLINE1_PLAN);
        q.milestone(1);
    }
    if (FROM < 2) {
        await q.talk('holgart 1', /^holgart$/i, [], () => q.sawText(/i'll give you a ride in my boat/i), HOLGART_LAND, 40);
        q.milestone(2);
    }
    if (FROM < 3) {
        await takeSeaSlugBoat(q, 'holgart 2', onPlatform);
        q.milestone(3);
    } else if (FROM < 11 && where() === 'land') {
        // Holgart on land rows to the island at 5 and to the platform at any other stage (holgart_ardougne.rs2).
        await takeSeaSlugBoat(q, 'holgart land', FROM === 5 ? () => q.near(ISLAND.x, ISLAND.z, 8) : onPlatform);
    }
    // On the island after Kent (or a stop there): Holgart rows back to the platform at any stage but 5 (holgart_island.rs2).
    if (FROM >= 6 && where() === 'island') await takeSeaSlugBoat(q, 'holgart island', onPlatform);

    // 4. Up the ladder (free before stage 6), shout across to Kennith, down again.
    if (FROM < 4) {
        await getDrySticks();
        await q.walk('to ladder', [{ x: LADDER.x, z: LADDER.z - 1, tol: 1 }]);
        await q.climb('ladder up 1', ladder(/climb-up/i), /climb-up/i, () => q.lvl() === 1);
        await shout('1', () => q.sawText(/try and find your father/i), SHOUT1_PLAN);
        q.milestone(4);
    }

    // 5-6. Holgart to the island (platform Holgart only at 4); Kent; Holgart back.
    if (FROM < 6) {
        if (where() === 'platform') {
            await ladderDown('1');
            await takeSeaSlugBoat(q, 'holgart platform', () => q.near(ISLAND.x, ISLAND.z, 8));
        }
        q.milestone(5);
        // Kent sets stage 6 after "get my boy", then closes the talk (if_close, p_delay) before the slug part (kent.rs2:14-17).
        await q.talk('kent', /^kent$/i, [], () => q.sawText(/thanks kent|please go back and get my boy/i), { x: 2793, z: 3321 }, 60, true, KENT_PLAN);
        // Only "Traveller wait!" is ready before the three p_delay(1) effects.
        await q.converse([], () => q.msgCount(/Kent reaches behind your neck/i) > 0 || q.sawText(/thanks kent/i), 12, true, ['R']);
        if (!q.sawText(/thanks kent/i)) {
            await q.waitUntil(() => q.dialogOpen(), 9);
            await q.converse([], () => q.sawText(/thanks kent/i) && !q.dialogOpen(), 12, true, ['R', 'R']);
        }
        q.milestone(6);
        await takeSeaSlugBoat(q, 'holgart island', onPlatform);
    }

    // 7-11. The torch (the boat puts a lit one out), then upstairs: Kennith, the panel, Kennith, the crane.
    if (FROM < 11) {
        if (q.lvl() === 0) {
            // The free Bailey torch also supports normal prepared entry at Firemaking 30. Bailey gives one from 6 to 9.
            if (!q.has(ITEM.lit)) await getDrySticks();
            await lightSeaSlugTorch(q);
            q.milestone(7);
            // End Bailey's approach on the west face. A queued step south takes
            // the player off the ladder face and drops the pending climb.
            await q.walk('to ladder 2', [{ x: LADDER.x - 1, z: LADDER.z, tol: 0 }]);
            await q.climb('ladder up 2', ladder(/climb-up/i), /climb-up/i, () => q.lvl() === 1);
        }
        if (FROM < 8) {
            await shout('2', () => q.sawText(/figure another way to get you out/i), SHOUT2_PLAN);
            q.milestone(8);
        }
        if (FROM < 10) {
            await q.walk('to panel', [{ x: PANEL.x + 1, z: PANEL.z, tol: 1 }]);
            // The wood crumbles halfway through the kick. Only the opening releases movement. The journal shows 8 and 9
            // alike: at 9 the panel is open and the kick says "nothing interesting happens" (quest_seaslug.rs2 loosepanel).
            await locOp('kick panel', 2518, PANEL, () => q.msgCount(/opening big enough for Kennith|nothing interesting happens/i) > 0, 12);
            q.milestone(9);
            await shout('3', () => q.sawText(/when you have i'll come out/i), SHOUT3_PLAN);
            q.milestone(10);
        }
        await q.walk('to crane', [{ x: CRANE.x + 1, z: CRANE.z + 3, tol: 1 }]);
        await locOp('crane', 2520, CRANE, () => q.msgCount(/lower kennith to the row boat/i) > 0, 15);
        q.milestone(11);
    }

    // Holgart to the shore from the platform (or the island, through the platform); Caroline ends it on land at 11.
    if (where() === 'island') await takeSeaSlugBoat(q, 'holgart island', onPlatform);
    if (where() === 'platform') {
        await ladderDown('2');
        await takeSeaSlugBoat(q, 'holgart home', () => q.near(SHORE.x, SHORE.z, 6));
    }
    await q.talk('caroline 2', /^caroline$/i, [], () => questDone, CAROLINE, 60, true, CAROLINE2_PLAN);
    await q.waitUntil(() => questDone, 10);
    q.milestone('complete');
    offDone();
    if (questDone && passingStopsOn()) await seaslugBearStop(q);
    await q.end(questDone, `qp=1 questMsg=${questDone}`);
    return questDone;
} catch (e) { return await q.fail(String(e)); }
}

if (import.meta.main || (globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runSeaSlugQuest();
}
