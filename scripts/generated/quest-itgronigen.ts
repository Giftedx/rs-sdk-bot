// Observatory Quest from preset quest_itgronigen (beside the professor in the reception north of the observatory; every
// skill 99; 3 planks, a bronze bar and a molten glass from a helper). Reward: 2 QP, 22,500 Crafting XP before 25x, an
// uncut sapphire and a random constellation gift (quest_itgronigen.rs2:220-270).
// Varp %itgronigen: 1 after "Sounds interesting, what can I do for you?", then one talk each for the planks (2), the
// bronze bar (3), the molten glass (4), the lens mould (5, he gives the glass back) and the lens (6)
// (observatory_professor.rs2:16-100,132-180). The mould lies under a sack in the goblin keep of the cavern below
// (quest_itgronigen.rs2:164-172); the keep gate is locked from the north until the keep key from a chest opens it
// (:85-150). The lens is the glass used on the mould (:174-185). The telescope in the observatory, with the second
// professor within 7 tiles, ends the quest (:152-162,187-266). The observatory has no way in on foot: its ladder comes
// up from the cavern (loc_2189, :20-22).
// The sweep's resume (packages/workers/src/quest/resume.ts itgronigenJournalStage) or ITGRONIGEN_FROM=<varp stage>
// starts later at the professor; a held keep key or mould skips its part of the cavern. Benches: extra:sweep-itgronigen-resume-*.
import { openQuest, type PlanToken } from './quest-lib';
import { awaitConstellation } from '../../packages/workers/src/quest/helpers';

const PROF = { x: 2438, z: 3186 };
const LADDER_RECEPTION = { id: 2187, x: 2444, z: 3191 };   // -> 0_37_147_52_51 = 2420,9459
const UP_RECEPTION = { id: 2188, x: 2420, z: 9460 };       // -> 2444,3192
const UP_OBSERVATORY = { id: 2189, x: 2423, z: 9439 };     // -> 0_38_49_8_29 = 2440,3165
const KEY_CHEST = { x: 2428, z: 9419 };                    // loc_2197 shut, loc_2198 open
const GATE = { id: 2199, x: 2391, z: 9457 };
const SACK = { id: 2212, x: 2389, z: 9454 };
const TELESCOPE = { id: 2210, x: 2440, z: 3157 };
const ITEM = { plank: 960, bronze: 2349, glass: 1775, key: 601, mould: 602, lens: 603 };

const q = await openQuest({ cap: 3000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const z = () => q.pos()?.worldZ ?? 0;
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    const prof = (label: string, pats: RegExp[], ok: () => boolean, stopOpen = false, plan?: readonly PlanToken[]) =>
        q.talk(label, /^observatory professor$/i, pats, ok, PROF, 80, stopOpen, plan);
    const up = async (label: string, l: { id: number; x: number; z: number }) => {
        if (!q.near(l.x, l.z, 4)) await q.walk(`to ${label}`, [{ x: l.x, z: l.z + 1, tol: 3 }]);
        await q.step(label, () => q.opLoc(loc(l), 1), () => z() < 9000, 10, 4);
    };
    // Ladder down triggers two warning chat pages before if_close + p_delay(1) + telejump (quest_itgronigen.rs2:5-11).
    const climbDownReception = async (label: string) => {
        if (!q.near(LADDER_RECEPTION.x, LADDER_RECEPTION.z, 4)) await q.walk(`to ${label}`, [{ x: LADDER_RECEPTION.x, z: LADDER_RECEPTION.z + 1, tol: 3 }]);
        for (let i = 0; i < 4 && z() <= 9000; i++) {
            await q.guard(label);
            const t0 = q.T();
            await q.opLoc(loc(LADDER_RECEPTION), 1);
            await q.waitUntil(() => z() > 9000 || (q.T() > t0 && q.dialogOpen()), 6);
            if (q.dialogOpen()) await q.converse([], () => z() > 9000, 10, true, ['R', 'R']);
            else if (z() <= 9000) await q.waitUntil(() => z() > 9000, 4);
        }
        if (z() <= 9000) await q.fail(`step ${label}`);
    };

    const FROM = q.stageFrom('ITGRONIGEN_FROM');
    // 1. The professor: start, then planks (2), bronze (3), glass (4); stop as soon as items are consumed (observatory_professor.rs2:26-57).
    if (FROM < 1) {
        await prof('start', [/look through that telescope/i, /sounds interesting/i], () => q.sawText(/three planks of wood for the tripod/i));
        q.milestone(1);
    }
    if (FROM < 2) await prof('planks', [], () => !q.has(ITEM.plank), true);
    if (FROM < 3) await prof('bronze', [], () => !q.has(ITEM.bronze), true);
    if (FROM < 4) {
        await prof('glass', [], () => !q.has(ITEM.glass), true);
        q.milestone(4);
    }

    // 2. Down into the cavern; shortest rsmod-verified path to the chest, keep gate, and mould under the sack. A key or a
    // mould from an earlier try skips its part (the chest and the sack check ~obj_gettotal, quest_itgronigen.rs2:85-98,164-172).
    const fetchMould = async (): Promise<void> => {
        await climbDownReception('reception ladder');
        if (!q.has(ITEM.key)) {
            await q.walk('to key chest', [
                { x: 2426, z: 9464, tol: 3 }, { x: 2400, z: 9456, tol: 3 }, { x: 2388, z: 9466, tol: 3 },
                { x: 2386, z: 9453, tol: 3 }, { x: 2397, z: 9446, tol: 3 }, { x: 2387, z: 9442, tol: 3 },
                { x: 2371, z: 9443, tol: 3 }, { x: 2372, z: 9429, tol: 3 }, { x: 2400, z: 9421, tol: 3 },
                { x: 2409, z: 9413, tol: 3 }, { x: KEY_CHEST.x - 1, z: KEY_CHEST.z, tol: 3 },
            ]);
            const chest = () => q.findLoc(l => l.x === KEY_CHEST.x && l.z === KEY_CHEST.z);
            await q.step('open chest', () => { const c = chest(); return c ? q.opLoc(c, 1) : q.waitTicks(1); }, () => chest()?.id === 2198, 8, 4);
            await q.step('search chest', () => { const c = chest(); return c ? q.opLoc(c, 2) : q.waitTicks(1); }, () => q.dialogOpen() || q.has(ITEM.key), 8, 4);
            if (!q.has(ITEM.key)) await q.converse([], () => q.has(ITEM.key), 6, true, ['R']);
            q.milestone('key');
        }

        // From the chest round the west of the cavern; with a held key straight from the ladder (its first waypoints).
        await q.walk('to keep gate', [
            ...(q.near(KEY_CHEST.x, KEY_CHEST.z, 8) ? [
                { x: 2418, z: 9412, tol: 3 }, { x: 2395, z: 9425, tol: 3 }, { x: 2371, z: 9434, tol: 3 },
                { x: 2371, z: 9448, tol: 3 }, { x: 2391, z: 9441, tol: 3 },
            ] : [{ x: 2426, z: 9464, tol: 3 }, { x: 2400, z: 9456, tol: 3 }, { x: 2388, z: 9466, tol: 3 }]),
            { x: 2386, z: 9458, tol: 3 }, { x: GATE.x, z: GATE.z + 1, tol: 1 },
        ]);
        // Gate unlocks + p_teleports across (z <= 9457) before chatplayer; close it before walking to sack.
        await q.step('keep gate', () => q.useOnLoc(ITEM.key, loc(GATE)), () => z() <= GATE.z, 8, 5);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 4, true, ['R']);
        await q.step('sack', () => q.opLoc(loc(SACK), 1), () => q.has(ITEM.mould), 8, 4);
        q.milestone('mould');

        // 3. Out of the keep, up to reception: mould (5, glass returned before ~objbox), lens craft, lens (6).
        await q.walk('to gate south', [{ x: GATE.x, z: GATE.z, tol: 0 }]);
        await q.step('gate out', async () => {
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 4, true, ['R']);
            await q.opLoc(loc(GATE), 1);
        }, () => z() > GATE.z && !q.dialogOpen(), 8, 5);
        await q.walk('to reception area', [{ x: 2404, z: 9455, tol: 3 }, { x: 2417, z: 9466, tol: 3 }]);
        await up('reception up', UP_RECEPTION);
    };
    if (FROM < 5) {
        if (!q.has(ITEM.mould)) await fetchMould();
        await prof('mould', [], () => q.has(ITEM.glass), true);
    }
    if (FROM < 6) {
        // A resume at 5 that lost the mould takes another from the sack; the professor keeps it until the lens.
        if (!q.has(ITEM.lens) && !q.has(ITEM.mould)) await fetchMould();
        if (!q.has(ITEM.lens)) await q.step('lens', () => q.useOnItem(ITEM.glass, ITEM.mould), () => q.has(ITEM.lens), 6, 4);
        await prof('lens', [], () => !q.has(ITEM.lens), true);
        q.milestone(6);
    }

    // 4. Down again, through the cavern to the observatory ladder, then the telescope.
    await climbDownReception('reception ladder 2');
    await q.walk('to observatory ladder', [
        { x: 2426, z: 9464, tol: 3 }, { x: 2400, z: 9456, tol: 3 }, { x: 2388, z: 9466, tol: 3 },
        { x: 2386, z: 9453, tol: 3 }, { x: 2397, z: 9446, tol: 3 }, { x: 2387, z: 9442, tol: 3 },
        { x: 2371, z: 9443, tol: 3 }, { x: 2372, z: 9429, tol: 3 }, { x: 2400, z: 9421, tol: 3 },
        { x: 2411, z: 9429, tol: 3 }, { x: UP_OBSERVATORY.x + 1, z: UP_OBSERVATORY.z - 1, tol: 3 },
    ]);
    await q.step('observatory ladder', () => q.opLoc(loc(UP_OBSERVATORY), 1), () => z() < 9000, 10, 4);
    const views = () => q.msgCount(/look through the telescope/i);
    const crafting = q.xp('Crafting');
    // constellation_reward grants Crafting XP alongside the quest points before the final chat and completion queue.
    const rewarded = () => questDone || q.xp('Crafting') > crafting;
    const ready = () => q.dialogOpen();
    const found = await awaitConstellation({
        views, ready, rewarded,
        look: async before => {
            const viewed = () => rewarded() || views() > before;
            await q.step('telescope', () => q.opLoc(loc(TELESCOPE), 1), () => q.dialogOpen() || viewed(), 10, 4);
            if (q.dialogOpen() && !viewed()) await q.converse([], () => !q.dialogOpen() || viewed(), 6, true, ['R']);
            if (!viewed()) await q.waitUntil(viewed, 6);
        },
        waitForChoice: async () => {
            if (q.st()?.interface?.isOpen) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.waitUntil(() => ready() || rewarded(), 6);
        },
        answer: async () => {
            await q.converse([/i can see a constellation/i], () => questDone, 16, false);
        },
    });
    if (!found) await q.fail('telescope: no constellation reward');
    if (!questDone) await q.converse([], () => questDone, 24, false);
    await q.waitUntil(() => questDone, 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
