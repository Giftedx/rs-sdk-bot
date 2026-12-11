// Sheep Shearer from preset quest_sheep (inside Fred's farmhouse; every skill 99; 20 balls of wool from a helper).
// Reward: 1 QP, 60 coins, 1,500 Crafting XP before 25x (quest_sheep.rs2). Varp %sheep: 0 -> 1 started, +1 per ball
// given, 20 -> 21 done (queued completion).
// Server truth: areas/area_lumbridge/scripts/fred_the_farmer.rs2 (fred_give_wool gives one ball per p_delay(1),
// with if_close each time), quests/quest_sheep/scripts/quest_sheep.rs2.
import { openQuest } from './quest-lib';

const FRED = { x: 3189, z: 3273 };
const WOOL = 1759;
// fred_the_farmer.rs2:82-85 shows two final continue pages before queue(sheep_complete, 0, 0).
export const FRED_COMPLETE_PLAN = ['R', 'R'] as const;

export async function runSheepShearer(q: Awaited<ReturnType<typeof openQuest>>) {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const fred = /^fred the farmer$/i;
    const startWool = q.cnt(WOOL);
    // SHEEP_FROM=1, or the quest sweep's start for a started journal (packages/workers/src/quest/resume.ts): Fred is
    // past the quest offer and takes the balls on the first talk (fred_the_farmer.rs2:4-6, 57-66).
    const FROM = q.stageFrom('SHEEP_FROM');

    // 1. "I'm looking for a quest.", "Yes okay. I can do that." sets 1 (fred_yes_okay).
    if (FROM < 1) {
        await q.talk('fred 1', fred, [/looking for a quest/i, /yes okay/i], () => q.sawText(/see you when you have some wool/i), FRED);
        q.milestone(1);
    }

    // 2. The second talk gives the balls one a tick; the dialog closes between them, so the script only clicks pages
    // until the completion message (a new talk inside the loop could break the chain).
    await q.talk('fred 2', fred, [], () => q.cnt(WOOL) < startWool || questDone, FRED, 30, true);
    q.milestone('giving');
    await q.converse([], () => questDone, 60, true, FRED_COMPLETE_PLAN);
    q.milestone(21);
    off();
    // sheep_complete takes the last ball in the same script as the completion (quest_sheep.rs2), so the pack is
    // final when questDone is seen; balls kept for later quests stay.
    return { ok: questDone, woolLeft: q.cnt(WOOL) };
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    const q = await openQuest({ cap: 400, burst: true });
    try {
        const result = await runSheepShearer(q);
        await q.end(result.ok, `qp=1 woolLeft=${result.woolLeft}`);
    } catch (e) { await q.fail(String(e)); }
}
