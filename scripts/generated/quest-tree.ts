// Tree Gnome Village from preset quest_tree (beside King Bolren), at the planner's combat state for the tree row:
// Attack, Strength, Defence 1, 10 HP, Magic 43, Prayer 43. Reward: 286,250 Attack at 25x (quest_tree.rs2:98), 2 QP.
// Varp %treequest (111): 1 Bolren, 2 Montai, 3 six logs, 4 Montai "I'll try my best", 5 ballista (fixed answer 0004,
// 0003, 0005, quest_tree.rs2:10-24, so the trackers are skipped), 6 the orb from the chest, 7 Bolren, 8 the warlord's
// death (khazard_warlord.rs2), then Bolren queues the completion (king_bolren.rs2:83-100).
// Combat: every enemy is melee (quest_tree/configs/gnome_battlefield.npc), so Protect from Melee (prayer index 14)
// sets their damage to 0 (npc_combat_melee.rs2:44-45). Fire Bolt (Magic 35, max 12; Fire Blast at 59 with death runes,
// quest-lib fireBlow) kills the warlord (170 HP, no magic level); a pack with no cast runes (a melee account, fireMelee)
// hits him in melee. The prayer is on only near enemies: 43 points last 215 ticks (prayer.rs2:164-174).
// Non-melee hazard: Montai's catapult hits 0-3 near 2524,3238 (commander_montai.rs2:74-90).
// TREE_FROM=<stage> starts later (debug presets with varp 111 set). On a started journal the quest sweep reads the stage
// from the journal, and the script goes on where the account stands (packages/workers/src/quest/resume.ts treePlace).
import { openQuest } from './quest-lib';
import { canUseMeleeProtectFlick, holdSessionPrayer, meleeFlickDue, meleeProtectPrayerOps } from '../../packages/core/src/prayer-guard';
import { demonOffencePrayers, TREE_WALL_EXIT_Z, treeWallCutsceneDelay } from '../../packages/workers/src/quest/mm-helpers';
import { treePlace } from '../../packages/workers/src/quest/resume';
import type { Session } from '../../packages/core/src/inprocess';

const BOLREN = { x: 2542, z: 3169 };
// From the loose railing (2515,3161) to the king by the west side of the village (SDK path, maps/m39_49.jm2).
const TO_BOLREN = [{ x: 2529, z: 3165, tol: 3 }, { x: 2542, z: 3171, tol: 3 }];
const ELKOY_OUT = { x: 2504, z: 3191 };                    // elkoy, outside the maze (elkoy_entrance_coord 2504,3192)
const MONTAI = { x: 2523, z: 3211 };
const WALL = { x: 2509, z: 3253 };                         // khazzacklowwall, climbed from the south side
const DOOR = { x: 2502, z: 3250 };                         // khazard_stronghold_door, opens from the north side
const WARLORD = { x: 2457, z: 3302 };
const FIELD_EDGE = { x: 2504, z: 3226, tol: 3 };           // the south edge of the battlefield
const BATTLEFIELD = [{ x: 2492, z: 3254, tol: 3 }, { x: 2483, z: 3263, tol: 3 }];
const RAILING = { x: 2515, z: 3161 };                      // the loose railing (loc 2186) between the village and the pocket
const BALLISTA = { x: 2508, z: 3210 };                     // catabow 3x3 (maps/m39_50.jm2 0 12 10)
const LADDER = { x: 2503, z: 3252 };                       // ladder up inside the stronghold (m39_50.jm2 0 7 52)
const CHEST = { x: 2506, z: 3259 };                        // chestclosed_khazard on level 1 (m39_50.jm2 1 10 59)
const ITEM = { logs: 1511, orb: 587, orbs: 588, amulet: 589, prayerPot: [2434, 139, 141, 143], food: 379 };
const PFM = 14;                                            // protect_from_melee (sdk PRAYER_INDICES)

export async function runQuestTree(opts: { session?: Session; cap?: number; stop?: () => boolean; burst?: boolean; food?: number[]; eatAt?: number; keepAlive?: boolean } = {}): Promise<{ ok: boolean; detail: string }> {
const g = globalThis as { QUEST_SCRIPT_ID?: string };
const prevScriptId = g.QUEST_SCRIPT_ID;
g.QUEST_SCRIPT_ID = 'quest-tree';
const q = await openQuest({ session: opts.session, stop: opts.stop, cap: opts.cap ?? 3000, eatAt: opts.eatAt ?? 6, food: opts.food ?? [ITEM.food], burst: opts.burst ?? true, ...(opts.keepAlive === undefined ? {} : { keepAlive: opts.keepAlive }) });
let offDone: (() => void) | undefined;
try {
    const FROM = q.stageFrom('TREE_FROM');
    let questDone = false;
    const questMsg0 = q.msgCount(/quest complete|completed the\s+tree gnome village/i);
    offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+tree gnome village/i) > questMsg0) questDone = true; });
    const prayers = (): any => q.st()?.prayers;
    const pfmOn = (): boolean => !!prayers()?.activePrayers?.[PFM];
    const points = (): number => prayers()?.prayerPoints ?? 0;
    let potions = 0;
    const setPfm = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn()) return;
        if (pfmOn() === on) return;
        if (on && points() <= 0) await keepPrayer();
        await q.step(`protect from melee ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };
    // A prayer potion when the points run low, then the prayer back on (it switches off at 0).
    const keepPrayer = async (): Promise<void> => {
        if (points() > 8) return;
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (!pot) return;
        const p0 = points();
        potions++;
        await q.step('prayer potion', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }), () => points() > p0, 3, 2);
    };
    const named = (re: RegExp, near?: { x: number; z: number }, r = 6) => q.findLoc(l => re.test(l.name) && (!near || Math.max(Math.abs(l.x - near.x), Math.abs(l.z - near.z)) <= r));
    const stage = (): number => FROM;  // the varp is not in the SDK state; stages are tracked by dialog text and items
    const place = () => { const p = q.pos(); return p ? treePlace({ x: p.worldX, z: p.worldZ, level: p.level }) : undefined; };
    const inside = (): boolean => { const p = place(); return p === 'wall room' || p === 'ladder room' || p === 'loft'; };
    // Loc 2186 (2515,3161): the fence between the pocket and the village (gnomevillage_fence.rs2).
    const squeeze = async (label: string, through: () => boolean): Promise<void> => {
        const rail = () => q.findLoc(l => l.id === 2186 || /loose railing/i.test(l.name));
        await q.step(label, () => { const r = rail(); return r ? q.opLoc(r, q.opIndex(r, /squeeze/i)) : q.waitTicks(1); }, through, 8, 4);
    };
    // A run that stopped in the village with its next step outside: the Elkoy in the pocket takes the player out of the maze
    // (elkoy.rs2 elkoy_village_preorb and elkoy_stolen_orbs_inside).
    const elkoyOut = async (): Promise<void> => {
        if (place() === 'village') {
            await q.walk('to railing', [{ x: RAILING.x, z: RAILING.z + 1, tol: 1 }]);
            await squeeze('squeeze out', () => place() === 'pocket');
        }
        if (place() !== 'pocket') return;
        await q.talk('elkoy out', /^elkoy$/i, [/^yes please/i, /can you show me out of the village/i], () => q.cheb(ELKOY_OUT.x, ELKOY_OUT.z) <= 6, { x: 2515, z: 3159 }, 40, true);
    };
    const nextIsBolren = (stage() === 6 && q.has(ITEM.orb)) || (stage() === 8 && q.has(ITEM.orbs));
    if (stage() >= 1 && !nextIsBolren) await elkoyOut();

    // 1. Bolren: "Can I help at all?", "I would be glad to help." (1); Elkoy then takes the player out of the maze.
    if (stage() < 1) {
        await q.talk('bolren 1', /^king bolren$/i, [/can i help at all/i, /i would be glad to help/i], () => q.sawText(/my assistant shall guide you out|out of the maze now/i) && q.cheb(ELKOY_OUT.x, ELKOY_OUT.z) <= 6, BOLREN, 80);
        q.milestone(1);
    }

    // 2-4. Montai: the wood (2), the six logs (3), the trackers (4).
    if (stage() < 4) {
        await q.walk('to montai', [{ x: MONTAI.x, z: MONTAI.z - 2, tol: 2 }]);
        if (stage() < 2) {
            await q.talk('montai 1', /^commander montai$/i, [/i'll gather some wood/i], () => q.sawText(/as quick as you can/i), MONTAI);
            q.milestone(2);
        }
        if (stage() < 3) {
            await q.talk('montai logs', /^commander montai$/i, [], () => !q.has(ITEM.logs), MONTAI);
            q.milestone(3);
        }
        await q.talk('montai 2', /^commander montai$/i, [/i'll try my best/i], () => q.sawText(/braver than most|blood spilled/i), MONTAI, 80);
        q.milestone(4);
    }

    // 5. The ballista, fixed coordinates: height 0004 (2497), x 0003 (2496), y 0005 (2498) (quest_tree.rs2:9-25).
    if (stage() < 5) {
        await q.walk('to ballista', [{ x: BALLISTA.x + 3, z: BALLISTA.z + 1, tol: 1 }]);
        const bal = () => named(/ballista/i, BALLISTA, 4);
        if (!bal()) console.log(`WARN no ballista: ${q.locs().slice(0, 15).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`);
        let fired = false;
        for (let i = 0; i < 3 && !fired; i++) {
            await q.guard('ballista');
            const b = bal();
            if (!b) { await q.waitTicks(1); continue; }
            await q.opLoc(b, q.opIndex(b, /fire/i));
            await q.waitUntil(() => q.dialogOpen(), 10);
            if (i === 0 && q.dialogOpen()) {
                // Five tokens drain in one tick, then p_delay(1) runs before the impact mesbox.
                await q.converse([], () => q.sawText(/reduced to rubble|you've missed the target/i), 0, true, ['R', 2497, 2496, 2498, 'R']);
                await q.waitUntil(() => q.sawText(/reduced to rubble|you've missed the target/i) && q.dialogOpen(), 8);
                if (q.sawText(/reduced to rubble/i)) fired = true;
                continue;
            }
            const answers = [/^0004$/, /^0003$/, /^0005$/];
            let k = 0;
            for (let t = 0; t < 60 && !fired; t++) {
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) {
                    const opt = (d.options ?? []).find((o: any) => k < 3 && answers[k]!.test(o.text.trim()));
                    if (opt) { k++; void q.s.sdk.sendClickDialog(opt.index); }
                    else void q.s.sdk.sendClickDialog(0);
                }
                await q.waitTicks(1);
                if (q.sawText(/reduced to rubble/i)) fired = true;
                if (q.sawText(/you've missed the target/i)) break;
            }
        }
        if (!fired) await q.fail('ballista');
        // Click the impact mesbox so quest_tree.rs2:24 sets %treequest = ^tree_ballista_fired.
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8, true, ['R']);
        q.milestone(5);
    }

    // 6. Over the crumbled wall, the chest, out by the stronghold door (it opens from the north side). At 6 the chest gives
    // a lost orb again, and a run that stopped inside still has the way out to go.
    if (stage() < 6 || (stage() === 6 && (inside() || !q.has(ITEM.orb)))) {
        // The troopers (2502-2516,3233-3246) stand on the way: the prayer goes on before the walk through them.
        await setPfm(true);
        let strongholdPfm = q.protectPrayer(PFM);
        try {
        if (!inside()) {
            await q.walk('to wall', [{ x: WALL.x, z: WALL.z - 1, tol: 1 }]);
            strongholdPfm.release();
            const wall = () => q.findLoc(l => l.x === WALL.x && l.z === WALL.z && (l.optionsWithIndex ?? []).length > 0);
            // The wall op opens a mesbox, ~agility_exactmove to z=3254, p_teleport to z=3255, and runs a 7t cutscene if
            // Khazard Commander is within 4 tiles (quest_tree.rs2:50-65).
            let climbedWall = false;
            for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) < TREE_WALL_EXIT_Z; i++) {
                await q.guard('climb wall');
                if (i > 0) q.stats.retries++;
                const w = wall();
                if (!w) { await q.waitTicks(1); continue; }
                climbedWall = true;
                await q.opLoc(w, q.opIndex(w, /climb|cross/i));
                await q.waitUntil(() => q.dialogOpen() || (q.pos()?.worldZ ?? 0) >= TREE_WALL_EXIT_Z, 8);
                if (q.dialogOpen()) await q.converse([], () => (q.pos()?.worldZ ?? 0) >= TREE_WALL_EXIT_Z || !q.dialogOpen(), 8, true, ['R']);
                await q.waitUntil(() => (q.pos()?.worldZ ?? 0) >= TREE_WALL_EXIT_Z, 12);
            }
            if ((q.pos()?.worldZ ?? 0) < TREE_WALL_EXIT_Z) await q.fail('climb wall');
            if (climbedWall) {
                const delay = treeWallCutsceneDelay(
                    (q.st()?.nearbyNpcs ?? []).some((n: any) => /khazard commander/i.test(n.name ?? '') && (n.distance ?? 99) <= 4),
                );
                if (delay > 0) await q.waitTicks(delay);
            }
            q.milestone('wall');
        }
        // The wall room (x 2507-2512) opens west by a diagonal door (loc 1530 at 2505,3256, m39_50.jm2) to the ladder room.
        if (place() === 'wall room' && q.shutAt(2505, 3256)) {
            await q.walk('to inner door', [{ x: 2507, z: 3256, tol: 1 }]);
            await q.openDoor('inner door', 2505, 3256);
        }
        if (!q.has(ITEM.orb)) {
            if (place() !== 'loft') await q.climb('ladder up', () => q.findLoc(l => /ladder/i.test(l.name) && Math.max(Math.abs(l.x - LADDER.x), Math.abs(l.z - LADDER.z)) <= 2), /climb-up/i, () => q.lvl() === 1);
            strongholdPfm.release();
            strongholdPfm = q.protectPrayer(PFM);
            const chest = () => named(/chest/i, CHEST, 2);
            if (!chest()) console.log(`WARN no chest: ${q.locs().slice(0, 15).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`);
            // Open swaps chestclosed_khazard to chestopen_khazard; Search adds the orb before its mesbox (quest_tree.rs2:70-86).
            const isOpenChest = (): boolean => (chest()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
            if (!isOpenChest() && !q.has(ITEM.orb)) {
                await q.step('open chest', () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /open/i)) : q.waitTicks(1); }, () => isOpenChest() || q.has(ITEM.orb), 8, 3);
            }
            await q.step('search chest', () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /search/i)) : q.waitTicks(1); }, () => q.has(ITEM.orb), 8, 4);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 4, true, ['R']);
            q.milestone(6);
        }
        if (q.lvl() === 1) await q.climb('ladder down', () => q.findLoc(l => /ladder/i.test(l.name) && Math.max(Math.abs(l.x - LADDER.x), Math.abs(l.z - LADDER.z)) <= 3), /climb-down/i, () => q.lvl() === 0);
        const door = () => q.findLoc(l => l.x === DOOR.x && l.z === DOOR.z && (l.optionsWithIndex ?? []).some((o: any) => /open/i.test(o.text)));
        await q.walk('to door', [{ x: DOOR.x, z: DOOR.z + 1, tol: 1 }]);
        await q.step('door out', () => { const d = door(); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => (q.pos()?.worldZ ?? 9999) <= DOOR.z && q.lvl() === 0, 10, 4);
        } finally {
            strongholdPfm.release();
        }
    }

    // 7. Back to Bolren through the maze with Elkoy; he keeps the orb and Elkoy takes the player out again.
    const elkoyIn = async (label: string): Promise<void> => {
        if (place() === 'village') return;
        if (place() !== 'pocket') {
            await q.walk(`to elkoy ${label}`, [{ x: ELKOY_OUT.x, z: ELKOY_OUT.z + 1, tol: 3 }]);
            if (!q.prayerGuardOn() && pfmOn()) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
            await q.talk(`elkoy ${label}`, /^elkoy$/i, [/^yes please/i], () => q.cheb(2515, 3159) <= 4, ELKOY_OUT, 40, true);
        }
        // Elkoy drops the player at 2515,3159 south of the village fence; the squeeze closes his post-teleport page and
        // steps north into the village in one click.
        await squeeze('squeeze railing', () => (q.pos()?.worldZ ?? 0) >= 3161);
    };
    // A run that starts east of the first bend goes to the king at once.
    const toBolren = () => TO_BOLREN.slice((q.pos()?.worldX ?? 0) > TO_BOLREN[0]!.x ? 1 : 0);
    if (stage() < 7) {
        await elkoyIn('in 1');
        await q.walk('to bolren 2', toBolren());
        await q.talk('bolren 2', /^king bolren$/i, [/i will find the warlord/i], () => !q.has(ITEM.orb) && q.cheb(ELKOY_OUT.x, ELKOY_OUT.z) <= 6, BOLREN, 120);
        q.milestone(7);
    }

    // 8. The Khazard warlord: Protect from Melee, then the strongest fire spell every 5 ticks until he falls and the orbs are in the pack.
    // He gives lost orbs again at 8 (khazard_warlord.rs2 defeat_warlord).
    const noOrbs = stage() < 8 || !q.has(ITEM.orbs);
    // A run that starts on the battlefield takes only the corners that it still has in front of it.
    const backToEdge = async (): Promise<void> => {
        const at = q.pos()?.worldZ ?? Infinity;
        await q.walk('back to battlefield edge', [...BATTLEFIELD.filter(c => c.z < at).reverse(), FIELD_EDGE]);
        if (!q.prayerGuardOn() && pfmOn()) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
    };
    if (!noOrbs && place() === 'battlefield') {
        await setPfm(true);
        const battlePfm = q.protectPrayer(PFM);
        try { await backToEdge(); } finally { battlePfm.release(); }
    }
    if (noOrbs) {
        // Prayer on from the south edge of the battlefield: a trooper hit the bot (HP 10 -> 8) at 2468,3270 in a test run.
        const northOf = place() === 'battlefield' ? q.pos()!.worldZ : -1;
        if (northOf < 0) await q.walk('to battlefield', [FIELD_EDGE]);
        await setPfm(true);
        const battlePfm = q.protectPrayer(PFM);
        try {
        // The walk planner closes the battlefield for this account (deadly hunters, packages/core/src/danger.ts) and went
        // round by the north of West Ardougne to 2458,3325. Under the prayer the way is open: client-routed hops, as the
        // raw pathfinder runs it (corners 2492,3254 and 2483,3263).
        await q.walk('to warlord', [...BATTLEFIELD.filter(c => c.z > northOf), { x: WARLORD.x + 1, z: WARLORD.z - 6, tol: 3 }]);
        const wl = () => q.npc(/^khazard warlord$/i);
        if (!wl()) await q.waitUntil(() => !!wl(), 20);
        if (!wl()) await q.fail('no warlord');
        const lastMsg = (re: RegExp): number => Math.max(-1, ...(q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && re.test(m.text)).map((m: any) => m.observationId ?? m.tick));
        const runes0 = lastMsg(/do not have enough/i);
        // A cast every 5 ticks (spell attack delay), or melee with no cast runes (quest-lib fireBlow). A level-up page
        // blocks the blow: it is clicked first, and the blow goes the tick after it closes, not at the next fixed 5-tick
        // slot (one test run lost about 300 ticks to that). Melee needs more ticks than a cast, so the loop allows 1,200.
        const meleeOffence = demonOffencePrayers(q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1);
        const meleeXp = (): number => (q.st()?.skills ?? [])
            .filter((k: any) => k.name === 'Attack' || k.name === 'Strength' || k.name === 'Defence')
            .reduce((sum: number, k: any) => sum + (k.experience ?? 0), 0);
        let meleeHold: { release(): void } | undefined;
        let lastFlick = q.T();
        let lastHitTick: number | undefined;
        let prevXp = meleeXp();
        let casts = 0, blows = 0;
        try {
            for (let t = 0; t < 1200 && !q.has(ITEM.orbs); t++) {
                await q.guard('warlord');
                if (q.dialogOpen()) { const d: any = q.s.sdk.getDialog(); if (!d.isWaiting) void q.s.sdk.sendClickDialog(0); }
                await keepPrayer();
                const curXp = meleeXp();
                if (curXp > prevXp) { prevXp = curXp; lastHitTick = q.T(); }
                const n = wl();
                if (meleeHold) {
                    const active = prayers()?.activePrayers;
                    const activeOffence = meleeOffence.filter(p => !!active?.[p]);
                    const ops = meleeProtectPrayerOps({
                        protectOn: !!active?.[PFM],
                        activeOffence,
                        offence: meleeOffence,
                        points: points(),
                        needFlick: !q.dialogOpen() && meleeFlickDue(q.T() - lastFlick, lastHitTick, q.T()),
                    });
                    if (ops.toggles.length > 0 && (!q.dialogOpen() || !active?.[PFM])) {
                        for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                        if (ops.flicked) lastFlick = q.T();
                        if (n && !q.dialogOpen()) {
                            const op = (n as any).optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                            void q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
                            blows++;
                        }
                    } else if (n && !q.dialogOpen()) {
                        const b = await q.fireBlow(n);
                        if (b === 'cast') casts++;
                        else if (b === 'melee') blows++;
                    }
                } else {
                    if (!pfmOn() && points() > 0) await setPfm(true);
                    if (n && !q.dialogOpen()) {
                        const b = await q.fireBlow(n);
                        if (b === 'cast') casts++;
                        else if (b === 'melee') {
                            blows++;
                            if (casts === 0 && canUseMeleeProtectFlick(q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0, meleeOffence, points())) {
                                meleeHold = holdSessionPrayer(q.s.sdk);
                                lastFlick = q.T() - 3;
                            }
                        }
                    }
                }
                if (lastMsg(/do not have enough/i) > runes0) await q.fail('out of runes');
                await q.waitTicks(1);
            }
        } finally {
            if (meleeHold) {
                if (!q.dialogOpen()) {
                    const active = prayers()?.activePrayers;
                    for (const idx of meleeOffence) {
                        if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                    }
                }
                meleeHold.release();
            }
        }
        if (!q.has(ITEM.orbs)) await q.fail('warlord: no orbs');
        console.log(`NOTE warlord down at ${q.T()} casts=${casts} melee=${blows} prayer=${points()} potions=${potions}`);
        q.milestone(8);
        await backToEdge();
        } finally {
            battlePfm.release();
        }
    }

    // 9. Elkoy again, then Bolren takes the orbs and queues the completion before the chanting ceremony (king_bolren.rs2:98-101).
    await elkoyIn('in 2');
    await q.walk('to bolren 3', toBolren());
    await q.talk('bolren 3', /^king bolren$/i, [], () => !q.has(ITEM.orbs), BOLREN, 120, true);
    if (!questDone && q.dialogOpen()) await (q.s.sdk as any).sendCloseModal?.();
    await q.waitUntil(() => questDone && q.has(ITEM.amulet), 20);
    if (!questDone) await q.converse([], () => questDone, 40);
    q.milestone('complete');
    const detail = `qp=2 amulet=${q.has(ITEM.amulet)} questMsg=${questDone} potions=${potions} prayerLeft=${points()}`;
    const ok = questDone && q.has(ITEM.amulet);
    if (opts.session) { await q.dispose(); if (!ok) throw Error(detail); return { ok: true, detail }; }
    await q.end(ok, detail);
    return { ok, detail };

} catch (e) { if (opts.session) { await q.dispose(); throw e; } await q.fail(String(e)); return { ok: false, detail: String(e) }; }
finally { offDone?.(); if (prevScriptId === undefined) delete g.QUEST_SCRIPT_ID; else g.QUEST_SCRIPT_ID = prevScriptId; }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) await runQuestTree();
