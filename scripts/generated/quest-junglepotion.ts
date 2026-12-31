// Jungle Potion from preset quest_junglepotion (Trufitus's hut, Tai Bwo Wannai; every skill 99; Druidic Ritual done).
// Reward: 1 QP, 775 Herblore XP before 25x (quest_junglepotion.rs2:79-84).
// Varp %junglepotion (175): Trufitus sets 1 (trufitus.rs2:273-283); each herb is found only at its own stage
// (get 1/3/5/7/9 -> found 2/4/6/8/10, quest_junglepotion.rs2:51-75), identified (Herblore), and given to Trufitus
// (trufitus.rs2:361-397), which sets the next get stage; 11 after the Rogues purse; the last talk queues completion
// (:421-423). The herbs cannot come from a helper: a herb picked before its stage leaves the stage unchanged.
import { openQuest } from './quest-lib';
import { QUIET_WALL } from '../../packages/workers/src/bank-artisan/purse';
import { leaveJogreCave } from './jogre-cave';
import { quietWay } from './quiet-way';

const TRUFITUS = { x: 2809, z: 3086 };
const POTHOLE = { id: 2584, x: 2824, z: 3118 };            // pothole_cave_entrance, jump to 2830,9520
// [label, full loc id, a spot, unidentified id, clean id, Trufitus's "Greetings" line]
const HERBS: Array<[string, number, { x: number; z: number }, number, number]> = [
    ['snake weed', 2575, { x: 2760, z: 3014 }, 1525, 1526],   // marshy jungle vine (maps/m43_47.jm2)
    ['ardrigal', 2577, { x: 2870, z: 3115 }, 1527, 1528],     // palm tree (m44_48)
    ['sito foil', 2579, { x: 2784, z: 3067 }, 1529, 1530],    // scorched earth (m43_47.jm2:5284, closer north spawn)
    ['volencia moss', 2581, { x: 2851, z: 3035 }, 1531, 1532], // rock (m44_47)
    ['rogues purse', 2583, { x: 2869, z: 9517 }, 1533, 1534], // fungus covered cavern wall (m44_148)
];

// JP_LOW_COMBAT=1: the quiet walk for an account that the jungle can kill. The way to the snake weed keeps clear of the
// tribesmen (poison for 11, spawns 2771,3014 and 2773,3017 in maps/m43_47.jm2) and comes to the vine from the south, round
// the west side of the village (the houses and fences close the middle). The
// sito foil lies 7 tiles from a third one, and the purse comes from the wall that no jogre reaches.
const SNAKE_WEED_WAY = [{ x: 2772, z: 3060 }, { x: 2789, z: 3042 }, { x: 2782, z: 3021 }, { x: 2779, z: 3009 }, { x: 2767, z: 3004 }, { x: 2761, z: 3010 }];
const SITO_WAY = [{ x: 2786, z: 3067 }];
const CAVE_IN = { x: 2831, z: 9521 };
// JP_STOP=purse: ends when Trufitus asks for the rogue's purse (stage 9). The cave wall gives herbs from that stage on
// (quest_junglepotion.rs2:32), and the hand-in takes a weak account past the jogres two more times.
const STOP_AT_PURSE = process.env.JP_STOP === 'purse';
const LOW_COMBAT = process.env.JP_LOW_COMBAT === '1';

const q = await openQuest({ cap: 3000, burst: true });
try {
    // A started quest goes on from its journal stage (junglepotionJournalStage in packages/workers/src/quest/resume.ts).
    const FROM = q.stageFrom('JP_FROM');
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const z = () => q.pos()?.worldZ ?? 0;
    const truf = /^trufitus$/i;

    // 1. Trufitus: "It's a nice village, where is everyone?", "Me? How can I help?", "It sounds like just the challenge"
    // sets 1 (trufitus.rs2:233-309).
    if (FROM < 1) {
        await q.talk('trufitus start', truf, [/where is everyone/i, /me\? how can i help/i, /just the challenge for me/i],
            () => q.sawText(/snake weed/i), TRUFITUS, 120);
        q.milestone(1);
    }

    for (const [i, [label, locId, spot, unid, clean]] of HERBS.entries()) {
        if (FROM > 2 * i + 2) continue;
        const cave = locId === 2583;
        if (cave && STOP_AT_PURSE) break;
        // A stop can come between the pick and Trufitus: the pack then holds the herb.
        const picked = FROM > 0 && (q.has(unid) || q.has(clean));
        if (cave && !picked && z() < 9000) {
            // The caverns to the north: Search the rocks, "Yes, I'll enter the cave." (quest_junglepotion.rs2:43-52).
            await q.walk('to pothole', [{ x: POTHOLE.x, z: POTHOLE.z + 2, tol: 2 }]);
            await q.step('enter cave', () => q.opLoc(POTHOLE, 2), () => q.dialogOpen() || z() > 9000, 8, 4);
            await q.converse([/yes, i'll enter the cave/i], () => z() > 9000, 20);
            if (z() < 9000) await q.fail('enter cave');
        }
        // Search the nearest full loc (the picked one turns empty for 100 ticks, :67-72).
        const full = () => q.findLoc(l => l.id === locId);
        if (!picked) {
            const way = !LOW_COMBAT ? undefined : i === 0 ? SNAKE_WEED_WAY : i === 2 ? SITO_WAY : cave ? [QUIET_WALL] : undefined;
            if (way) await quietWay(q, `to ${label}`, way); else await q.walk(`to ${label}`, [{ x: spot.x, z: spot.z, tol: 3 }]);
            await q.step(`search ${label}`, () => { const l = full(); return l ? q.opLoc(l, 2) : q.waitTicks(1); }, () => q.has(unid), 12, 5);
        }
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 4);
        const unidSlot = q.slot(unid);
        if (unidSlot !== undefined) await q.s.direct({ type: 'useInventoryItem', slot: unidSlot, optionIndex: 1, reason: 'SDK' });
        if (z() > 9000) {
            if (LOW_COMBAT) await quietWay(q, 'out of the cave', [CAVE_IN], 1);
            await leaveJogreCave(q);
        } else if (LOW_COMBAT && (i === 0 || i === 2)) await quietWay(q, `back from ${label}`, [...(i === 0 ? SNAKE_WEED_WAY.slice(0, -1).toReversed() : []), { x: TRUFITUS.x - 1, z: TRUFITUS.z }], 3);
        // identify_herb (herblore.rs2:2-7) has 0 p_delay: walk back on the same tick instead of firing a duplicate same-tick OpHeld.
        else if (!q.near(TRUFITUS.x, TRUFITUS.z, 6)) await q.walk(`back from ${label}`, [{ x: TRUFITUS.x, z: TRUFITUS.z, tol: 5 }]);
        if (!q.has(clean)) await q.step(`identify ${label}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(unid)!, optionIndex: 1, reason: 'SDK' }), () => q.has(clean), 4, 4);
        q.milestone(2 * i + 2);
        // Trufitus: "Of course!" takes the clean herb and names the next one (trufitus.rs2:311-397).
        await q.talk(`give ${label}`, truf, [/^of course/i], () => !q.has(clean), TRUFITUS, 80);
        q.milestone(2 * i + 3);
    }

    // 2. All 5 herbs given (11): the last talk queues the completion (trufitus.rs2:421-423).
    if (!STOP_AT_PURSE) {
        await q.talk('trufitus end', truf, [], () => questDone, TRUFITUS, 40);
        q.milestone(100);
    }
    off();
    await q.end(questDone || STOP_AT_PURSE, STOP_AT_PURSE ? 'stage=purse' : 'qp=1');
} catch (e) { await q.fail(String(e)); }
