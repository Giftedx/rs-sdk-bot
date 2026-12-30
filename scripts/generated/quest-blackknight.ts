// Black Knights' Fortress from preset quest_blackknight (level 2 of Falador castle beside Sir Amik Varze; Haggis at the
// qp-filler row: every skill 99, the combat rune set; iron chainbody, bronze med helm, a cabbage and two Falador
// teleports' runes from a helper). Reward: 3 QP, 2,500 coins (quest_blackknight.rs2:152-157). Needs 12 QP
// (sir_amik_varze.rs2:15).
// Varp %spy (130): 0 -> 1 Sir Amik, 2 the grill, 3 the cabbage in the hole, 4 Sir Amik (queued completion).
// Server truth: areas/area_falador/scripts/sir_amik_varze.rs2, quests/quest_blackknight/scripts/quest_blackknight.rs2.
// Map: maps/m47_54.jm2 (fortress), maps/m46_52.jm2 (castle).
import { PROTECT, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { blackknightNeedsHelm } from '../../packages/workers/src/quest/sweep-needs';
import { FORTRESS_FRONT, FORTRESS_WEST_DOORS, fortressRoom, fortressWay, type FortressRoom } from '../../packages/workers/src/quest/fortress';
import { openQuest, type Loc } from './quest-lib';

const AMIK = { x: 2960, z: 3336 };                                    // level 2
const PEKSA_OUT = { x: 3076, z: 3426 };                               // south of Peksa's Helmet Shop door (3076,3427)
const PEKSA_DOOR = { x: 3076, z: 3427 };                              // loc_1530, Barbarian Village helmet shop door
const ITEM = { chain: 1101, helm: 1139, cabbage: 1965 };
const L = {
    grill: { id: 2342, x: 3025, z: 3507 },          // witchgrill, level 0 (:132-146)
    hole: { id: 2336, x: 3031, z: 3507 },           // blackknighthole, level 1 (:91-117)
    stairs0: { id: 1738, x: 2954, z: 3338 },        // castle spiralstairs, level 0
    stairs1: { id: 1738, x: 2960, z: 3338 },        // castle spiralstairs, level 1
};
const GRILL_PLAN = Array(9).fill('R') as readonly 'R'[];

const q = await openQuest({ cap: 1500, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    // The journal stage (%spy) that a started quest goes on from (resume.ts blackknight).
    const from = q.stageFrom('BKF_FROM');
    const lvlIs = (lv: number) => () => q.lvl() === lv;
    const z = (): number => q.pos()?.worldZ ?? 0;
    const x = (): number => q.pos()?.worldX ?? 0;
    const where = (): string => `${x()},${z()},${q.lvl()}`;
    const dump = (): void => { if (process.env.BKF_DUMP) console.log('LOCS ' + q.locs().filter((l: any) => l.distance <= 9 && (l.optionsWithIndex ?? []).length).map((l: any) => `${l.name}@${l.x},${l.z}[${(l.optionsWithIndex ?? []).map((o: any) => o.text).join('/')}]`).join(' ')); };
    const climb = (label: string, l: Loc, arrived: () => boolean) => q.climb(label, () => q.locAt(l.x, l.z) ?? l, /climb/i, arrived);
    const worn = (id: number, slot: number) => (q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id === id);
    const wearUniform = async (): Promise<void> => {
        await q.step('wear uniform', () => {
            const c = q.slot(ITEM.chain), h = q.slot(ITEM.helm);
            if (!worn(ITEM.chain, 4) && c !== undefined) void q.s.direct({ type: 'useInventoryItem', slot: c, optionIndex: 2, reason: 'SDK' });
            if (!worn(ITEM.helm, 0) && h !== undefined) void q.s.direct({ type: 'useInventoryItem', slot: h, optionIndex: 2, reason: 'SDK' });
            return q.waitTicks(1);
        }, () => worn(ITEM.chain, 4) && worn(ITEM.helm, 0), 3, 3);
    };
    const amik = /^sir amik varze$/i;
    const room = (): FortressRoom => fortressRoom({ x: x(), z: z(), level: q.lvl() });
    // Takes the ladders and doors to a room from wherever the account stands.
    const go = async (to: FortressRoom): Promise<void> => {
        for (const s of fortressWay(room(), to)) {
            if (room() === 'west') for (const d of FORTRESS_WEST_DOORS) await q.openDoor(`L1 door ${d.x}`, d.x, d.z);
            if (s.name === 'secret wall in') await q.dash('secret wall tile', 3016, 3516, 0);
            if (s.name === 'secret wall') await q.walk('to secret wall', [{ x: 3029, z: 3517, tol: 0 }, { x: 3030, z: 3516, tol: 0 }, { x: 3030, z: 3510, tol: 0 }]);
            if (s.name === 'hall ladder up') await q.dash('hall ladder', 3022, 3517, 0);
            if (s.name === 'hall ladder down') await q.walk('to hall ladder top', [{ x: 3022, z: 3517, tol: 0 }]);
            if (/ (?:up|down)$/.test(s.name)) await climb(s.name, s.loc, () => room() === s.to);
            else if (s.name.startsWith('door2')) {
                await q.step(s.name, () => q.opLoc(s.loc), () => q.dialogOpen() || room() === s.to, 12, 4);
                if (s.to === 'hall') await q.converse([/going in anyway/i], () => room() === 'hall' && !q.dialogOpen(), 20, true, ['R', 2462, 'R']);
                else if (q.dialogOpen()) await q.converse([], () => room() === s.to && !q.dialogOpen(), 20);
                if (room() !== s.to) await q.fail(`${s.name}: still at ${where()}`);
            } else if (s.name === 'door1 out') {
                await q.step(s.name, () => q.opLoc(s.loc), () => room() === 'out' || !q.shutAt(s.loc.x, s.loc.z), 12, 4);
                if (room() !== 'out') await q.dash('out of the gate', FORTRESS_FRONT.x, FORTRESS_FRONT.z, 1);
            } else await q.step(s.name, () => q.opLoc(s.loc), () => room() === s.to, 12, 4);
        }
    };

    if (from < 1) {
        // 1. Sir Amik: "I seek a quest!", "I laugh in the face of danger!" sets 1 (sir_amik_varze.rs2:8-57).
        await q.talk('amik 1', amik, [/i seek a quest/i, /laugh in the face of danger/i], () => q.sawText(/give it a try/i), AMIK);
        q.milestone(1);
    }

    if (room() === 'out') {

        // 2. Falador teleport (2965,3378), batch-wear the uniform, walk north to the fortress door.
        // When lacking Bronze med helm (1139), buy it from Peksa (3076,3429, 24 gp) on the way north instead of
        // detouring Falador -> Barbarian Village -> Wayne during sweep staging (sweep-needs.ts QUEST_OPTIONAL).
        // When lacking teleport runes, walk directly instead of detouring via 2965,3378.
        const needHelm = () => blackknightNeedsHelm(q.has, id => worn(id, 0));
        if (needHelm()) {
            if (from < 1) await q.teleport('falador teleport 1', 'magic:falador_teleport', 2965, 3378, { walkTo: PEKSA_OUT });
            if (!q.near(PEKSA_OUT.x, PEKSA_OUT.z, 2)) await q.walk('to peksa', [{ x: PEKSA_OUT.x, z: PEKSA_OUT.z, tol: 2 }]);
            for (let i = 0; i < 3 && needHelm(); i++) {
                await q.guard('peksa shop');
                if (q.shutAt(PEKSA_DOOR.x, PEKSA_DOOR.z)) await q.openDoor('peksa door', PEKSA_DOOR.x, PEKSA_DOOR.z);
                const shop = await q.s.bot.openShop(/^peksa$/i);
                if (!shop.success) { await q.waitTicks(2); continue; }
                await q.waitUntil(() => (q.st()?.shop?.shopItems?.length ?? 0) > 0, 6);
                const match = ((q.st()?.shop?.shopItems ?? []) as any[]).find((si: any) => si.id === ITEM.helm && si.count > 0);
                if (match) {
                    await q.s.bot.buyFromShop(match, 1);
                    await q.waitUntil(() => q.has(ITEM.helm), 6);
                }
                await q.s.bot.closeShop();
            }
            if (needHelm()) await q.fail('no bronze med helm from peksa');
            if (q.shutAt(PEKSA_DOOR.x, PEKSA_DOOR.z)) await q.openDoor('peksa door out', PEKSA_DOOR.x, PEKSA_DOOR.z);
            await wearUniform();
            if (!q.near(3016, 3512, 2)) await q.walk('to fortress', [{ x: 3016, z: 3512, tol: 1 }]);
        } else {
            await wearUniform();
            if (q.cheb(3016, 3512) > 60) await q.teleport('falador teleport 1', 'magic:falador_teleport', 2965, 3378, { walkTo: { x: 3016, z: 3512 } });
            if (!q.near(3016, 3512, 2)) await q.walk('to fortress', [{ x: 3016, z: 3512, tol: 1 }]);
        }
        q.milestone('fortress');
    }

    let fortressProtect = protectSessionPrayer(q.s.sdk, PROTECT.melee);
    try {
        if (from < 2) {
            // 3. The guards' door opens with the uniform on (quest_blackknight.rs2:14-22). The way to the grill corridor goes
            // over levels 0-2.
            await go('grill');
            console.log(`NOTE grill corridor ${where()} ${q.T()}`); dump();

            // 5. Listen at the grill: 9-page cutscene bursted in 2 ticks (quest_blackknight.rs2:132-144).
            fortressProtect.release();
            await q.step('grill', () => q.opLoc(L.grill), () => q.dialogOpen(), 20, 4);
            await q.converse([], () => q.sawText(/yes mithreth/i) && !q.dialogOpen(), 30, true, GRILL_PLAN);
            q.milestone(2);
        }

        // 6. Back to the entrance room, the banquet hall door (3-page planned conversation), the ladder in the north-east
        // of the hall and the secret wall of the corridor.
        if (from < 2) fortressProtect = protectSessionPrayer(q.s.sdk, PROTECT.melee);
        await go('hole');
        // 7. The cabbage in the hole sets %spy = 3 before chatplayer (:113-114).
        console.log(`NOTE hole room ${where()} ${q.T()}`);
        fortressProtect.release();
        await q.step('cabbage', () => q.useOnLoc(ITEM.cabbage, L.hole), () => !q.has(ITEM.cabbage), 6, 4);
        await q.waitUntil(() => q.sawText(/successfully sabotaged/i) || q.dialogOpen(), 20);
        q.milestone(3);

        // 8. Falador teleport (or walk out if short of runes), castle stairs to level 2, Sir Amik completion.
        if (!q.canCast('magic:falador_teleport')) {
            fortressProtect = protectSessionPrayer(q.s.sdk, PROTECT.melee);
            await go('out');
            console.log(`NOTE outside ${where()} ${q.T()}`);
        }
    } finally {
        fortressProtect.release();
    }
    await q.teleport('falador teleport 2', 'magic:falador_teleport', 2965, 3378, { walkTo: { x: 2955, z: 3337 } });
    if (!q.near(2955, 3337, 2)) await q.walk('to castle stairs', [{ x: 2955, z: 3337, tol: 1 }]);
    await climb('castle stairs 0', L.stairs0, lvlIs(1));
    await q.walk('castle level 1', [{ x: 2959, z: 3338, tol: 1 }]);
    await climb('castle stairs 1', L.stairs1, lvlIs(2));
    await q.talk('amik 2', amik, [], () => questDone, AMIK, 60, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(4);
    off();
    await q.end(questDone, 'qp=3');
} catch (e) { await q.fail(String(e)); }
