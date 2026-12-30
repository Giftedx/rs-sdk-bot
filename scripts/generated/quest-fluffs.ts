// Gertrude's Cat from preset quest_fluffs (Gertrude's house west of Varrock; every skill 99; bucket of milk, seasoned
// sardine, 100 coins and Varrock teleport runes from a helper). Reward: 1 QP, a kitten, 1,525 Cooking XP before 25x
// (quest_fluffs.rs2:313-318).
// Varp %fluffs: 0 -> 1 Gertrude, 2 Shilop paid, 3 milk, 4 sardine (the kitten crate is set at random), 5 kitten
// given, 6 Gertrude (queued completion).
// Server truth: areas/area_varrock/scripts/gertrude.rs2, shilop.rs2, quests/quest_fluffs/scripts/quest_fluffs.rs2.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { questFlags } from '../../packages/core/src/quest-status';
import { fluffsJournalStage } from '../../packages/workers/src/quest/resume';
import { FLUFFS_FENCE, fluffsExit, inLumberYard } from '../../packages/workers/src/quest/sweep';
import { fluffsTalkSettled } from '../../packages/workers/src/quest/sweep-plan';
import { castRunes } from '../../packages/workers/src/quest/barcrawl';
import { guardianLoadedSight } from '../../packages/workers/src/quest/clue-guardian-travel';

const GERTRUDE = { x: 3151, z: 3410 };
const SHILOP = { x: 3221, z: 3434 };
const FENCE = FLUFFS_FENCE;                               // gertrudefence 2618 at 3305,3493: climbed from 3305,3492
const LADDER = { id: 1747, x: 3310, z: 3509 };            // laddertop 1746 on level 1
const ITEM = { milk: 1927, sardine: 1552, kitten: 1554 };
// Optimal crate search tour from ladder (3310,3508) verified by rsmod collision without crossing any crate NPC tile.
const CRATES: ReadonlyArray<{
    x: number;
    z: number;
    stand: { x: number; z: number };
    via: ReadonlyArray<{ x: number; z: number; tol: number }>;
}> = [
    { x: 3307, z: 3507, stand: { x: 3307, z: 3508 }, via: [] },
    { x: 3303, z: 3506, stand: { x: 3303, z: 3507 }, via: [] },
    { x: 3305, z: 3500, stand: { x: 3305, z: 3499 }, via: [{ x: 3306, z: 3506, tol: 1 }] },
    { x: 3310, z: 3499, stand: { x: 3311, z: 3499 }, via: [{ x: 3309, z: 3496, tol: 1 }] },
    { x: 3311, z: 3511, stand: { x: 3312, z: 3511 }, via: [{ x: 3312, z: 3505, tol: 1 }] },
    {
        x: 3298,
        z: 3514,
        stand: { x: 3297, z: 3514 },
        via: [{ x: 3312, z: 3515, tol: 1 }, { x: 3306, z: 3516, tol: 1 }, { x: 3300, z: 3513, tol: 1 }, { x: 3298, z: 3512, tol: 0 }],
    },
];
const SHILOP_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 2472, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2462, 'R', 'R', 'R', 'R', 'R', 'R'] as const;

export type FluffsBoyPos = { x: number; z: number; distance: number; name?: string };

// Server truth (quest_fluffs.rs2:38-47): .npc_find(npc_coord, $other_boy, 3, ^vis_lineofsight) checks line of sight
// from the talked-to boy to his brother; the else branch returns at page 6 without jumping to @fluffs_boy_single.
// Because rsmod hasLineOfSight is asymmetric around the 2x2 Varrock Square oak tree (3223..3224, 3434..3435) — e.g.
// (3223,3433)->(3222,3434) is false while (3222,3434)->(3223,3433) is true — pick a boy whose own tile has LoS to
// his brother and rotate away from a boy whose previous talk did not pay.
export function chooseFluffsBoy<T extends FluffsBoyPos>(
    s: T | undefined,
    w: T | undefined,
    hasLos: (from: FluffsBoyPos, to: FluffsBoyPos) => boolean,
    avoidName?: string,
): T | undefined {
    if (!s || !w) return undefined;
    if (Math.max(Math.abs(s.x - w.x), Math.abs(s.z - w.z)) > 3) return undefined;
    const sOk = hasLos(s, w);
    const wOk = hasLos(w, s);
    if (!sOk && !wOk) return undefined;
    if (sOk && !wOk) return s;
    if (wOk && !sOk) return w;
    if (avoidName) {
        const avoid = avoidName.toLowerCase();
        const sAvoid = s.name?.toLowerCase() === avoid;
        const wAvoid = w.name?.toLowerCase() === avoid;
        if (sAvoid && !wAvoid) return w;
        if (wAvoid && !sAvoid) return s;
    }
    return s.distance <= w.distance ? s : w;
}

type ObserveTalk = (q: Awaited<ReturnType<typeof openQuest>>, sent: number, drained: number) => Promise<() => void>;

export async function runQuestFluffs(observeTalk?: ObserveTalk): Promise<void> {
const q = await openQuest({ cap: 1500, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const levelIs = (lv: number) => () => q.lvl() === lv;
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const gert = /^gertrude$/i;
    // The last leg, from the yard to Gertrude, is the longest: the walk to the boys casts only with a second set.
    q.keepForQuest(castRunes(['magic:varrock_teleport']));
    const cat = () => q.npc(/^gertrudes cat$/i);
    const down = (label: string) => q.climb(label, () => q.findLoc(l => l.x === LADDER.x && l.z === LADDER.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { ...LADDER, id: 1746 }, /climb-down/i, levelIs(0));
    // The way to the ladder that crosses no crate npc.
    const toLadder = async (label: string): Promise<void> => {
        if (x() <= 3302 && z() >= 3512) {
            await q.walk(`${label} ladder`, [{ x: 3298, z: 3512, tol: 1 }, { x: 3304, z: 3512, tol: 1 }, { x: 3310, z: 3508, tol: 1 }]);
        } else if (z() <= 3506) {
            await q.walk(`${label} ladder`, [{ x: 3306, z: 3506, tol: 1 }, { x: 3310, z: 3508, tol: 1 }]);
        } else {
            await q.walk(`${label} ladder`, [{ x: LADDER.x, z: LADDER.z - 1, tol: 1 }]);
        }
    };
    const up = async (label: string): Promise<void> => {
        await toLadder(label);
        await q.climb(`${label} ladder up`, () => q.locAt(LADDER.x, LADDER.z) ?? LADDER, /climb-up/i, levelIs(1));
    };

    // The varp is not sent, so a started quest reads its stage from the journal and leaves out the steps below it. The
    // pack cannot tell the crate search (4) from the kitten given (5): both hold no milk, no sardine and no kitten.
    const journal = () => questFlags((q.s as any).client)?.find(f => /^gertrude's cat$/i.test(f.name))?.state ?? 'unknown';
    await q.waitUntil(() => journal() !== 'unknown', 20);
    const stage = journal() === 'started' ? await readQuestJournalStage(q as never, 'fluffs', /gertrude's cat/i, fluffsJournalStage) : 0;
    if (stage) {
        console.log(`NOTE gertrude's cat resumed at ${stage}: ${journal()} at ${q.pos()?.worldX},${q.pos()?.worldZ},${q.pos()?.level}`);
        q.milestone(stage);
    }
    if (stage < 1) {
        // 1. Gertrude: "Well, I suppose I could." sets 1 (gertrude.rs2:105-113). Wait for the final page (:113) to close
        // so q.walk('to shilop') does not cast Varrock Teleport while dialog.isOpen is still true on the burst tick.
        await q.talk('gertrude 1', gert, [/i suppose i could/i], () => !q.dialogOpen() && q.sawText(/shilop and wilough/i), GERTRUDE);
        q.milestone(1);
    }
    if (stage < 2) {
        // 2. Shilop in the market (door loc_1530 at 3150,3412): Wilough must be within 3 tiles in LoS (quest_fluffs.rs2:38).
        await q.openDoor('gertrude door', 3150, 3412);
        await q.walk('to shilop', [{ x: SHILOP.x, z: SHILOP.z, tol: 3 }]);
        const paid = () => q.sawText(/broken fence/i);
        const coins = q.cnt(995);
        const charged = () => q.cnt(995) < coins;
        const rawSight = typeof (q.s.client as any)?.ensureCollision === 'function' ? guardianLoadedSight(q.s.client) : null;
        const boySight = (from: FluffsBoyPos, to: FluffsBoyPos) =>
            rawSight ? rawSight({ x: from.x, z: from.z, level: 0 }, { x: to.x, z: to.z, size: 1 }) : true;
        let avoidBoy: string | undefined;
        for (let tries = 0; tries < 8 && !paid(); tries++) {
            await q.guard('shilop');
            if (charged() || paid()) break;
            const s = q.npc(/^shilop$/i), w = q.npc(/^wilough$/i);
            const boy = chooseFluffsBoy(s, w, boySight, avoidBoy);
            if (!boy) { await q.waitTicks(1); tries--; if (q.T() > 600) break; continue; }
            const plan = q.dialogOpen() ? undefined : SHILOP_PLAN;
            const sent = q.T();
            if (plan) {
                await q.talkTo(boy);
                if (!await q.waitUntil(() => q.dialogOpen(), 12)) continue;
            }
            const drained = q.T() + Math.ceil((plan?.length ?? 0) / 5);
            const settled = fluffsTalkSettled(drained);
            const observed = observeTalk ? await observeTalk(q, sent, drained) : undefined;
            await q.converse([/what will make you tell me/i, /okay then, i'll pay/i],
                () => settled(q.T(), q.dialogOpen(), paid(), charged()), 80, !!plan, plan);
            if (q.dialogOpen()) await q.fail('shilop dialogue still open');
            observed?.();
            if (!paid() && !charged()) avoidBoy = boy.name;
        }
        if (!paid()) await q.fail('shilop not paid');
        q.milestone(2);
    }
    if (stage < 5 && !inLumberYard(q.pos())) {
        // 3. The lumber yard: the broken fence from the south, the ladder, Fluffs on level 1: milk (3), sardine (4).
        await q.walk('to fence', [{ x: FENCE.x, z: FENCE.z - 1, tol: 0 }]);
        const inYard = () => (q.pos()?.worldZ ?? 0) >= FENCE.z;
        await q.step('fence', () => q.opLoc(q.locAt(FENCE.x, FENCE.z) ?? FENCE, 1), inYard, 8, 4);
    }
    if (stage < 4) {
        if (q.lvl() !== 1) await up('cat 1');
        const useOnCat = async (label: string, item: number): Promise<void> => {
            await q.step(label, () => { const c = cat(); return c ? q.useOnNpc(item, c) : q.waitTicks(1); }, () => !q.has(item), 12, 4);
        };
        // inv_del(milk) executes after p_delay(0) (quest_fluffs.rs2:208); inv_del(sardine) runs 1t before %fluffs_crate (:216-228).
        if (stage < 3) await useOnCat('milk', ITEM.milk);
        q.milestone(3);
        await useOnCat('sardine', ITEM.sardine);
        await q.waitTicks(1);
        q.milestone(4);
    }
    if (stage < 5 && !q.has(ITEM.kitten)) {
        // 4. Down, search the crates (op1 on the kittens_mew npc, p_delay(4) each) until the kitten.
        if (q.lvl() === 1) await down('ladder down');
        else await toLadder('crates');
        await q.waitUntil(() => (q.st()?.nearbyNpcs ?? []).some((m: any) => /crate/i.test(m.name)), 8);
        for (const c of CRATES) {
            if (q.has(ITEM.kitten)) break;
            await q.guard('crates');
            const n = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.x === c.x && m.z === c.z && /crate/i.test(m.name));
            if (!n) { console.log(`WARN no crate npc at ${c.x},${c.z}`); continue; }
            await q.walk(`crate ${c.x},${c.z}`, [...c.via, { ...c.stand, tol: 0 }]);
            const m0 = q.msgCount(/you find nothing/i);
            await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.[0]?.opIndex ?? 1, reason: 'SDK' });
            await q.waitUntil(() => q.has(ITEM.kitten) || q.dialogOpen() || q.msgCount(/you find nothing/i) > m0, 12);
            if (q.dialogOpen()) await q.converse([], () => q.has(ITEM.kitten) || !q.dialogOpen(), 6, true, ['R']);
        }
        if (!q.has(ITEM.kitten)) await q.fail('no kitten');
        q.milestone('kitten');
    }
    if (stage < 5) {
        // 5. The kitten on Fluffs (5): %fluffs = ^fluffs_rescued is set before the closing mesbox (quest_fluffs.rs2:246-249).
        if (q.lvl() !== 1) await up('cat 2');
        await q.step('kitten', () => { const c = cat(); return c ? q.useOnNpc(ITEM.kitten, c) : q.waitTicks(1); }, () => !q.has(ITEM.kitten), 12, 4);
        await q.waitUntil(() => !cat(), 15);
        q.milestone(5);
    }

    // 6. Out of the yard and to Gertrude, who queues the completion (gertrude.rs2:41-60). Without Varrock Teleport no
    // walker leaves the yard: down the ladder, the fence from 3305,3494 to 3305,3492, then the walk.
    if (fluffsExit(q.canCast('magic:varrock_teleport'), q.pos()) === 'fence') {
        const from = q.pos();
        if (q.lvl() === 1) await down('yard ladder down');
        // The crate npcs block the planner's straight line from the ladder (it plans without npcs): the walk stalled at
        // 3307,3508 for 900 ticks (route run 47670915599, all seeds). One walk per leg of the crate tour, which never
        // crosses a crate tile, keeps the planner from cutting the corner; the 3305,3499 stand leads south to the fence.
        if (z() >= 3500) {
            if (x() >= 3306 && z() >= 3507) await q.walk('yard fence west', [{ x: 3303, z: 3507, tol: 0 }]);
            await q.walk('yard fence south', [{ x: 3306, z: 3506, tol: 1 }, { x: 3305, z: 3499, tol: 0 }]);
        }
        await q.walk('yard fence', [{ x: FENCE.x, z: FENCE.z + 1, tol: 0 }]);
        await q.step('yard fence out', () => q.opLoc(q.locAt(FENCE.x, FENCE.z) ?? FENCE, 1), () => q.lvl() === 0 && (q.pos()?.worldZ ?? FENCE.z) < FENCE.z, 8, 4);
        console.log(`QUEST_FLUFFS_YARD_EXIT ${JSON.stringify({ fence: FENCE, from: from && { x: from.worldX, z: from.worldZ, level: from.level }, at: { x: q.pos()?.worldX, z: q.pos()?.worldZ, level: q.lvl() } })}`);
    }
    await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424, { walkTo: { x: 3150, z: 3413 } });
    if (!q.near(3150, 3413, 2)) await q.walk('to gertrude', [{ x: 3150, z: 3413, tol: 1 }]);
    await q.openDoor('gertrude door in', 3150, 3412);
    // gertrude.rs2 closes the final kitten page before the pet, food and queued
    // quest reward. A second talk during those delays cannot advance the quest.
    const handedIn = () => questDone || (!q.dialogOpen() && q.sawText(/Gertrude gives you a kitten/i));
    await q.talk('gertrude 2', gert, [], handedIn, GERTRUDE, 60, true);
    if (!questDone && !await q.waitUntil(() => questDone, 16)) await q.fail('missing Gertrude quest completion');
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(6);
    off();
    await q.end(questDone, `qp=1 questMsg=${questDone}`);
} catch (e) { await q.fail(String(e)); }
}
if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) await runQuestFluffs();
