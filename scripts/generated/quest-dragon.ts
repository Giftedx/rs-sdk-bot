// Dragon Slayer from preset quest_dragon (beside the Guildmaster in the Champions' Guild), at the planner's state for
// the dragon row: every skill 99 (the row runs after the last 99), 32+ QP (varp 101; the guild door and
// dragon_journal.rs2:7). Reward: 466,250 Strength and 466,250 Defence at 25x (quest_dragon.rs2:31-32), 2 QP.
// Varp %dragonquest (176): 1 Guildmaster (guild_master.rs2), 2 Oziach (oziach.rs2; the same talk sets %dragon_shield,
// %dragon_oracle, %dragon_goblin and gives the maze key), 3 ship bought (klarense.rs2, 2,000 coins), 7 ship repaired
// (3 planks, 12 nails, hammer on the hull hole, lady_lumbridge.rs2), 8 map given to Ned (ned.rs2 give_map_to_ned),
// 9 sailed (dragonslayer_ned.rs2); Elvarg's death queues dragon_complete (elvarg.rs2:1-15).
// Map pieces: 1 Melzar's maze chest (melzars_maze.rs2, keys from 6 NPCs), 2 Wormbrain for 10,000 coins
// (wormbrain.rs2), 3 the chest behind the Oracle's magic door (magic_door.rs2: mind bomb, unfired bowl, lobster pot,
// silk). All quest items are untradeable (quest_dragon.obj); the shield is tradeable but only the Duke gives it.
// Combat: Elvarg breath max 70, 10 with the anti-dragon shield worn (elvarg.rs2 elvarg_max_hit); her melee is 0 under
// Protect from Melee. DS_STOP=<milestone> ends early.
// A pack with Camelot Teleport runes (the Draynor bank gives them, sweep-plan.ts dragonExitRunes) casts it from the lair.
// DS_RETURN=varrock requires one additional Varrock teleport's runes and returns there after completion.
// FROM (q.stageFrom): DS_FROM=<milestone> (the debug presets), else the milestone that the quest sweep maps from the
// journal of a started quest (packages/workers/src/quest/resume.ts QUEST_RESUME.dragon), else 0. The sweep hands over at
// the preset tile in the Champions' Guild with the preset pack and the held quest items: 1 Oziach, 2 the Oracle, 3 the
// magic door, 4 the maze, 11 the hull, 12 Wormbrain, 14 the sail, 15 Elvarg. A resumed run (FROM > 0) skips the mine,
// the maze and the Duke when the pack holds their piece or the shield: the journal reads a banked piece as not found
// (dragon_journal.rs2:103-125 count inv only). At FROM 15 off Crandor it sails again first.
import { openQuest } from './quest-lib';
import { mealIds } from '../../packages/core/src/meals';
import { castable } from '../../packages/workers/src/quest/teleport-runes';
import { componentId } from '../../packages/core/src/logout';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { dragonLost, dragonNeedsKey } from '../../packages/workers/src/quest/resume';
import { ELVARG_GATE } from '../../packages/core/src/hp-floor';
import { depositBatchFast, ensureBankOpen, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { dragonExitRunes, dragonSailingMeals, dragonShipFirst, dragonSpareItems, dragonWalkMeals, sailingShort, DRAGON_GNOME_MEALS, elvargApproach, elvargBlocked, wormbrainKill, KLARENSE_PRICE, WORMBRAIN_PRICE, WORMBRAIN_SHOP_COINS } from '../../packages/workers/src/quest/sweep-plan';
import { crandorPlankStop, dyeMakingStop, dyeRows, DYE_CHAIN_ITEMS, onionStop } from '../../packages/workers/src/quest/passing-stops';
import { MAZE_RESPAWN_TICKS, mazeAhead, mazeRoom, type MazeRoom } from '../../packages/workers/src/quest/melzar-maze';
import { hasPlainFood } from '../../packages/core/src/eat-guard';
import { LAIR_TELEPORT_FLOOR } from '../../packages/core/src/hp-floor';
import { totalAvailableHeal } from '../../packages/core/src/sustain';

const GUILDMASTER = { x: 3191, z: 3362 };                 // guildmaster 198 (maps/m49_52.jm2 0 55 34)
const OZIACH = { x: 3068, z: 3517 };
const ORACLE = { x: 3014, z: 3501 };
const MINE_LADDER = { x: 3019, z: 3450 };                 // ladder down to 3019,9850 (quest-crest.ts BOOT_LADDER)
const MAGIC_DOOR = { x: 3051, z: 9840 };                  // dragon_slayer_magic_door 2586 (maps/m47_153.jm2 0 43 48)
const ORACLE_CHEST = { x: 3057, z: 9841 };                // oraclechestshut 2587 (m47_153.jm2 0 49 49)
const MAZE_DOOR = { x: 2941, z: 3248 };                   // melzardoor 2595 (m45_50.jm2 0 61 48)
const WORMBRAIN = { x: 3015, z: 3195 };
const KLARENSE = { x: 3044, z: 3203 };
const NED = { x: 3098, z: 3257 };
const DUKE = { x: 3210, z: 3220 };                        // level 1, Lumbridge castle
const CRANDOR_HOLE = { x: 2833, z: 3255 };                // crandor_rock_opening 2609 (m44_50.jm2 0 17 55), to 2833,9658
const ITEM = {
    melzarKey: 1542, red: 1543, orange: 1544, yellow: 1545, blue: 1546, magenta: 1547, green: 1548,
    part1: 1535, part2: 1536, part3: 1537, map: 1538, shield: 1540, plank: 960, nails: 1539, hammer: 2347,
    bomb: 1907, bowl: 1791, pot: 301, silk: 950, coins: 995, food: 379, bread: 2309, law: 563,
};
const NPC = { rat: 748, ghost: 749, skeleton: 750, zombie: 751, demon: 752, melzar: 753, elvarg: 742, wormbrain: 745 };
// RS2-verified inline dialog burst plans (oziach.rs2:10-143, dragonslayer_ned.rs2:29-31).
const DRAGON_OZIACH_PLAN = [
    'R', 2471, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R',
    2461, 'R', 'R', 2471, 'R', 'R', 'R', 'R',
    2462, 'R', 'R', 2461, 'R', 'R', 'R', 'R',
    2482, 'R', 'R', 'R', 'R', 2483, 'R', 'R', 2484, 'R', 'R', 2485, 'R', 'R',
] as const;
// The effective Hitpoints (current plus the pack's food) that the ship to Crandor needs.
const SAIL_FLOOR = 260;
const DRAGON_CRASH_PLAN = ['R', 'R', 'R'] as const;
const PFM = 14;                                            // protect_from_melee (sdk PRAYER_INDICES)

const food = [...new Set([...DRAGON_GNOME_MEALS, ...mealIds()])];
// With the shield on, Elvarg hits at most 10 with fire (elvarg.rs2 elvarg_max_hit: 70 - 60) and 8 with a claw (Strength 70, no
// bonus: npc_combat_melee.rs2), one attack in 4 ticks. The hit that crosses a line of 35 leaves 26 or more, a second one that lands
// before the meal 16 or more, and one meal fits between two attacks. A meal holds the next swing back for 3 ticks, so a higher line
// and small meals only lengthen the fight. The largest meals go first here. Everywhere else the first slot saves the fish for her.
// When only cake bites are left, one bite does not make up for one hit: the line of 45 keeps two hits above the retreat line.
const ELVARG_EAT_AT = LAIR_TELEPORT_FLOOR;
let atElvarg = false;
const q = await openQuest({ cap: 6000, eatAt: () => atElvarg && hasPlainFood(q.inv()) ? ELVARG_EAT_AT : 45, largestMeal: () => atElvarg, food, lumbridgeOk: true, burst: true });
try {
    const FROM = q.stageFrom('DS_FROM');
    console.log(`DS_FROM ${FROM}`);
    const STOP = Number(process.env.DS_STOP || 99);
    const RETURN = process.env.DS_RETURN ?? '';
    if (RETURN && RETURN !== 'varrock') throw Error('DS_RETURN must be varrock or empty');
    let questDone = false;
    const offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+dragon slayer/i) > 0) questDone = true; });
    const ms = async (k: number): Promise<void> => { q.milestone(k); if (k >= STOP) await q.end(true, `stopped at ${k}`); };
    const tele = (label: string, comp: string, x: number, z: number) => q.teleport(label, comp, x, z);
    const named = (re: RegExp, near?: { x: number; z: number }, r = 6) => q.findLoc(l => re.test(l.name) && (!near || Math.max(Math.abs(l.x - near.x), Math.abs(l.z - near.z)) <= r));
    const prayers = (): any => q.st()?.prayers;
    const prayerPoints = (): number => prayers()?.prayerPoints ?? 0;
    const pfmOn = (): boolean => !!prayers()?.activePrayers?.[PFM];
    const guardOn = () => typeof q.prayerGuardOn === 'function' ? q.prayerGuardOn() : process.env.PRAYER_GUARD !== '0';
    const setPfm = async (on: boolean): Promise<void> => {
        if (guardOn() || pfmOn() === on) return;
        if (on && ((q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 43 || prayerPoints() <= 0)) return;
        await q.step(`protect from melee ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on || (on && prayerPoints() <= 0), 3, 3);
    };
    // 17. Out of Elvarg's lair. Crandor has no boat back, so the way out is the secret wall (dragonsecretdoor 2606 on
    // the south edge of 2836,9600, maps/m44_150.jm2:5608), which opens both ways once the quest is complete
    // (crandor.rs2:11-25) and moves the player through it (open_and_close_door2), then the volcano rope
    // (climbing_rope2 at 2856,9569) up to Karamja at 2856,3167 (misc_locs.rs2:9-13). Lesser demons (npc 82, melee only,
    // hunt range 2, wander range 6) stand on both sides of the wall: five north of it (m44_150.jm2 NPC rows) and six
    // south (m44_149.jm2). The fight leaves no food and about 11 prayer points (hosted run 47600972495, seeds 8 and 9),
    // and two demons on a 40-Hitpoint player put the HP floor into its escape. Protect from Melee goes on while a
    // demon is within DEMON_NEAR tiles and off once none is within DEMON_FAR: it drains 12 per 5-tick timer against a
    // resistance of 60 (prayer.rs2:163-174, prayers.enum), 1 point in 5 ticks, and the timer stops while no prayer is
    // on. Under the prayer a demon hits 0 and the HP floor does not count it (hp-floor.ts styleProtected).
    const DEMON = 82, DEMON_NEAR = 7, DEMON_FAR = 10;
    const SECRET_WALL = { id: 2606, x: 2836, z: 9600 }, VOLCANO_ROPE = { x: 2856, z: 9569 };
    const inCrandorDungeon = (): boolean => {
        const p = q.pos();
        return !!p && p.level === 0 && p.worldX >= 2816 && p.worldX < 2880 && p.worldZ >= 9536 && p.worldZ < 9664;
    };
    const leaveLair = async (): Promise<void> => {
        const t0 = q.T(), hp0 = q.hp(), points0 = prayerPoints();
        const demonWithin = (r: number): boolean => (q.st()?.nearbyNpcs ?? []).some((n: any) => n.id === DEMON && n.distance <= r);
        let toggledAt = -Infinity, toggles = 0;
        const offWard = guardOn() ? () => {} : q.s.onTick(() => {
            if (q.T() - toggledAt < 2 || prayerPoints() <= 0) return;
            const on = pfmOn();
            if (on ? demonWithin(DEMON_FAR) : !demonWithin(DEMON_NEAR)) return;
            toggledAt = q.T();
            toggles++;
            void Promise.resolve(q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' })).catch(() => {});
        });
        try {
            await q.walk('lair to secret wall', [{ x: SECRET_WALL.x, z: SECRET_WALL.z, tol: 0 }]);
            const wall = () => q.findLoc(l => l.id === SECRET_WALL.id && l.x === SECRET_WALL.x && l.z === SECRET_WALL.z);
            await q.climb('secret wall', wall, /^open$/i, () => (q.pos()?.worldZ ?? 9999) < SECRET_WALL.z);
            await q.walk('secret wall to volcano rope', [{ x: VOLCANO_ROPE.x - 1, z: VOLCANO_ROPE.z, tol: 1 }]);
            const rope = () => q.findLoc(l => /rope/i.test(l.name) && l.x === VOLCANO_ROPE.x && l.z === VOLCANO_ROPE.z);
            await q.climb('volcano rope', rope, /climb/i, () => (q.pos()?.worldZ ?? 9999) < 6400);
        } finally { offWard(); }
        await setPfm(false);
        const p = q.pos();
        console.log(`DS_EXIT at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${q.T() - t0} hp=${hp0}->${q.hp()} prayer=${points0}->${prayerPoints()} toggles=${toggles}`);
    };
    // A dialog option chooser: each pattern is chosen once, highest priority first among the options shown.
    const picker = (prio: RegExp[]): RegExp => {
        // The same page can show for more than one tick after a click, so a page keeps its first choice.
        const asked = new Set<number>();
        let lastSig = '', lastPick = -1;
        return { test(t: string): boolean {
            const opts: string[] = (q.s.sdk.getDialog()?.options ?? []).map((o: any) => o.text);
            const sig = opts.join('|');
            if (sig !== lastSig && !opts.some(o => /click here to continue/i.test(o))) {
                let best = prio.findIndex((re, i) => !asked.has(i) && opts.some(o => re.test(o)));
                if (best < 0) { asked.clear(); best = prio.findIndex(re => opts.some(o => re.test(o))); }
                if (best >= 0) asked.add(best);
                lastSig = sig;
                lastPick = best;
            }
            return lastPick >= 0 && prio[lastPick]!.test(t);
        } } as unknown as RegExp;
    };
    const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    const npcId = (id: number): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
    // The loot guard refuses a key that dropped before a lost connection: its NPC then gives a new one.
    const ground = (id: number): any => (q.st()?.groundItems ?? []).find((g: any) => g.id === id && canSessionLootGroundItem(q.s, g));
    const pickUp = async (label: string, id: number): Promise<void> => {
        await q.step(label, () => { const g = ground(id); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 10, 3);
    };
    // Melee kill of the NPC with this config id; then its drop `drop` is picked up.
    const kill = async (label: string, id: number, drop?: number, ticks = 200, boss = false, again = 2): Promise<void> => {
        if (drop && q.has(drop)) return;
        const dropped = () => !!drop && !!ground(drop);
        if (!npcId(id) && !dropped()) await q.waitUntil(() => !!npcId(id) || dropped(), MAZE_RESPAWN_TICKS);
        const n0 = npcId(id);
        if (!n0 && !dropped()) await q.fail(`${label}: no npc ${id}`);
        let moves = 0;
        for (let t = 0; t < ticks; t++) {
            await q.guard(label);
            if (drop && ground(drop)) break;
            const n = (q.st()?.nearbyNpcs ?? []).find((x: any) => x.index === n0?.index);
            if (!n || n.id !== id) break;
            const clear = boss && moves < 3 ? elvargBlocked(n, q.pos()) : null;
            if (clear) {
                moves++;
                await q.walk('Elvarg contact past the skull', [{ ...clear, tol: 0 }]);
                console.log('DRAGON_CONTACT again');
                await attack(n);
            }
            const dialog = q.dialogOpen();
            if (dialog && boss) {
                const d: any = q.s.sdk.getDialog();
                if (!d?.isWaiting) void q.s.sdk.sendClickDialog(0);
            }
            if (!dialog && t % 4 === 0 && !q.engaged(n)) await attack(n);
            await q.waitTicks(1);
        }
        if (drop) {
            await q.waitUntil(() => !!ground(drop), 6);
            // A fight that a lost login began can end as nobody's kill for the loot guard: the next kill is ours.
            if (!ground(drop) && again > 0) {
                console.log(`DRAGON_KILL_AGAIN ${JSON.stringify({ label, id, again })}`);
                return kill(label, id, drop, ticks, boss, again - 1);
            }
            await pickUp(`${label} drop`, drop);
        }
    };
    // A shut chest opens on op 1 (loc_change to the open chest), and the open chest's "Search" gives the item.
    const searchChest = async (label: string, at: { x: number; z: number }, item: number): Promise<void> => {
        const chest = () => q.findLoc(l => /chest/i.test(l.name) && l.x === at.x && l.z === at.z);
        const isOpen = () => (chest()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
        for (let i = 0; i < 4 && !q.has(item); i++) {
            await q.guard(label);
            if (!isOpen()) await q.step(`${label} open`, () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /open/i)) : q.waitTicks(1); }, isOpen, 8, 3);
            const c = chest();
            if (c) await q.opLoc(c, q.opIndex(c, /search/i));
            // The mesbox "You find a map piece" comes before inv_add, so the page is clicked through first.
            await q.waitUntil(() => q.has(item) || q.dialogOpen(), 8);
            await q.converse([], () => q.has(item) && !q.dialogOpen(), 6);
            if (!q.has(item)) console.log(`WARN ${label}: ${JSON.stringify(chest()?.optionsWithIndex)} id=${chest()?.id} msgs=${(q.st()?.gameMessages ?? []).slice(-3).map((m: any) => m.text).join(' / ')}`);
        }
        if (!q.has(item)) await q.fail(label);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 5);
    };
    const levelIs = (lv: number) => () => q.lvl() === lv;
    const ladder = (re: RegExp, at: { x: number; z: number }, r = 3) => () => q.findLoc(l => /ladder/i.test(l.name) && Math.max(Math.abs(l.x - at.x), Math.abs(l.z - at.z)) <= r && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    // A resumed run holds an item in the pack or worn. The chests give a piece again only when none is in the pack, the
    // bank or worn (magic_door.rs2:50, melzars_maze.rs2:160), so a held piece must skip its part.
    const resumed = FROM > 0;
    const holds = (...ids: number[]): boolean => resumed && ids.some(id => q.has(id) || (q.st()?.equipment ?? []).some((e: any) => e.id === id));

    // A death leaves the pieces, the map, the shield and Melzar's key on its tile, and past %dragonquest 2 the journal
    // shows only the ship. Until Ned has the map each source gives its item again: Oziach the key (oziach.rs2:122), the
    // two chests their piece (magic_door.rs2:50, melzars_maze.rs2:160) and the Duke the shield (duke_horacio.rs2:4).
    const lost = dragonLost(FROM, id => holds(id));
    const maze = lost.includes(ITEM.part1), needsKey = dragonNeedsKey(FROM, id => holds(id)) && !mazeRoom(q.pos() && { x: q.pos()!.worldX, z: q.pos()!.worldZ, level: q.pos()!.level });
    if (lost.length || needsKey) console.log(`DRAGON_LOST ${JSON.stringify({ from: FROM, lost, key: !needsKey })}`);

    // 1. Guildmaster: "Do you know where I could get a Rune Plate mail body?" sets 1.
    if (FROM < 1) {
        await q.talk('guildmaster', /^guild ?master$/i, [/rune plate mail body/i], () => q.sawText(/oziach lives in a hut/i), GUILDMASTER, 40);
        await ms(1);
    }

    // 2. Oziach: the rune plate talk sets 2; the shield, map pieces 1-3 (the maze key) set the side varps.
    if (FROM < 2 || needsKey) {
        // The hut door (loc 1530 at 3070,3515, maps/m47_54.jm2 0 62 59) is on the south wall.
        // Oziach wanders out through the open door. The open door leaf then walls him into the pocket south of the hut
        // ("I can't reach that!" from 1 tile away in 2 of 5 proof runs), so the door is shut when he is outside and
        // open when he is inside.
        await q.walk('to oziach', [{ x: 3070, z: 3514, tol: 0 }]);
        // Oziach sets %dragon_oracle back when he tells of the second piece (oziach.rs2 oziach_second_piece), and the magic
        // door then asks for its four items again. An account that lost the key asks him only for the first piece.
        const pick = picker(FROM >= 2 ? [/where can i find this dragon/i, /first piece/i, /try and get everything together/i] : [/sell me some rune plate/i, /guildmaster of the champions/i, /how am i meant to prove/i, /dragon, that sounds like fun/i,
            /antidragon shield/i, /where can i find this dragon/i, /first piece/i, /second piece/i, /third piece/i, /try and get everything together/i]);
        const oz = () => q.npc(/^oziach$/i);
        const openLeaf = () => q.findLoc(l => /door/i.test(l.name) && Math.max(Math.abs(l.x - 3070), Math.abs(l.z - 3515)) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
        const done2 = () => q.has(ITEM.melzarKey) && q.sawText(/fare ye well/i);
        const dlgText = (): string => {
            const d: any = q.s.sdk.getDialog();
            return d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : '';
        };
        let oziachPlanSent = false;
        for (let i = 0; i < 6 && !done2(); i++) {
            await q.guard('oziach');
            const n = oz();
            const ozZ = (n?.tileZ ?? n?.z) ?? 3517;
            const pZ = q.pos()?.worldZ ?? 3514;
            const sameSide = (pZ >= 3515) === (ozZ >= 3515);
            if (!sameSide) await q.openDoor('oziach door', 3070, 3515);
            else if (openLeaf()) await q.step('close oziach door', () => { const d = openLeaf(); return d ? q.opLoc(d, q.opIndex(d, /^close$/i)) : undefined; }, () => !openLeaf(), 6, 2);
            const m = oz();
            if (m) await q.talkTo(m);
            await q.waitUntil(() => q.dialogOpen(), 8);
            if (q.dialogOpen()) {
                const usePlan = !oziachPlanSent && !q.has(ITEM.melzarKey) && /fair day my friend/i.test(dlgText());
                if (usePlan) oziachPlanSent = true;
                let shut = 0;
                await q.converse(
                    [pick],
                    () => { shut = q.dialogOpen() ? 0 : shut + 1; return (done2() && !q.dialogOpen()) || shut >= 3; },
                    120,
                    true,
                    usePlan ? DRAGON_OZIACH_PLAN : undefined,
                );
            }
            else console.log(`WARN oziach no dialog: npc ${m?.tileX ?? m?.x},${m?.tileZ ?? m?.z} sameSide=${sameSide} leaf=${!!openLeaf()}`);
        }
        if (!done2()) await q.fail('oziach');
        await ms(2);
    }

    // 3. The Oracle on Ice Mountain: "I seek a piece of the map" sets %dragon_oracle 2. It sets 2 again after the door
    // (oracle.rs2:17), and the door then takes the four items again (magic_door.rs2:9), so a held piece 3 skips the talk.
    if (FROM < 3 && !holds(ITEM.part3, ITEM.map)) {
        await q.walk('to oracle', [{ x: ORACLE.x, z: ORACLE.z - 1, tol: 2 }]);
        await q.talk('oracle', /^oracle$/i, [/seek a piece of the map/i], () => q.sawText(/bowl that's not seen heat/i), ORACLE, 40);
        await ms(3);
    }

    // 4. Dwarven mine: the magic door takes the four items (from the west side), the chest gives map piece 3.
    // From the west the door is not "entering" (loc 2586 at 3051,9840 is a west wall, maps/m47_153.jm2 0 43 48 "2586 0";
    // door_procs.rs2:83-86), so below %dragon_oracle 3 it says "The door is locked." unless the pack holds all four
    // (magic_door.rs2:9-23).
    if ((FROM < 4 || lost.includes(ITEM.part3)) && !holds(ITEM.part3, ITEM.map)) {
        if ((q.pos()?.worldZ ?? 0) < 9000) {
            await q.walk('to mine ladder', [{ x: MINE_LADDER.x, z: MINE_LADDER.z + 1, tol: 1 }]);
            const down = () => q.findLoc(l => /ladder|trapdoor/i.test(l.name) && Math.max(Math.abs(l.x - MINE_LADDER.x), Math.abs(l.z - MINE_LADDER.z)) <= 2);
            await q.climb('mine ladder down', down, /climb-down|open/i, () => (q.pos()?.worldZ ?? 0) > 9000, 5);
        }
        if ((q.pos()?.worldX ?? 0) < MAGIC_DOOR.x) {
            await q.walk('to magic door', [{ x: MAGIC_DOOR.x - 1, z: MAGIC_DOOR.z, tol: 0 }]);
            const door = () => q.findLoc(l => l.id === 2586 || (/door/i.test(l.name) && l.x === MAGIC_DOOR.x && l.z === MAGIC_DOOR.z));
            await q.step('magic door', () => { const d = door(); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, () => !q.has(ITEM.silk) && (q.pos()?.worldX ?? 0) >= MAGIC_DOOR.x, 10, 4);
        }
        await searchChest('oracle chest', ORACLE_CHEST, ITEM.part3);
        // The walker counts the magic door shut, so it finds no route out of the chest room (hosted run 47515269055:
        // "no route to 2965,3378,0" from 3056,9841 for the walk a strict account takes with no law rune). Once through,
        // the door opens from either side (magic_door.rs2 else branch), so the step goes back out west.
        const canCastFalador = castable('magic:falador_teleport', q.cnt, q.s.sdk.getEquipment().map((i: any) => i.id), q.s.sdk.getSkill('Magic')?.level ?? 1);
        if (!canCastFalador && (q.pos()?.worldX ?? 0) >= MAGIC_DOOR.x && (q.pos()?.worldZ ?? 0) > 9000) {
            const door = () => q.findLoc(l => l.id === 2586 || (/door/i.test(l.name) && l.x === MAGIC_DOOR.x && l.z === MAGIC_DOOR.z));
            await q.step('magic door out', () => { const d = door(); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, () => (q.pos()?.worldX ?? 0) < MAGIC_DOOR.x, 10, 4);
        }
        await ms(4);
    }

    // 5-9. Melzar's maze (melzars_maze.rs2; rooms from vendor/quest-helper DragonSlayer.java zones). Each key NPC
    // drops its key; a key on its door disintegrates and open_and_close_door moves the player through.
    // Ground floor: rat (red key, door 2926,3253), ladder 2928,3256 up. Level 1: ghost (orange, door 2931,3253),
    // ladder 2934,3254 up. Level 2: skeleton (yellow, door 2924,3249), ladders down 2940,3240 and 2937,3240, then
    // funladdertop 2932,3240 to the basement. Basement: zombie (blue, door 2931,9643), Melzar (magenta, door
    // 2929,9652), lesser demon (green, door 2936,9655), chest 2935,9657. A resumed run inside the maze goes on in its
    // room (packages/workers/src/quest/melzar-maze.ts). One outside starts at its door again: Melzar's key stays in the pack (melzars_maze.rs2:13-17) and each NPC drops its key again (:69-138).
    // A held piece 1 skips the maze.
    const doorAt = (x: number, z: number) => () => q.findLoc(l => l.x === x && l.z === z && /door/i.test(l.name));
    const keyDoor = async (label: string, key: number, x: number, z: number, from: { x: number; z: number }, through: () => boolean): Promise<void> => {
        await q.dash(`${label} approach`, from.x, from.z, 0, 25);
        if (!q.has(key) || !doorAt(x, z)()) console.log(`WARN ${label}: key=${q.has(key)} door=${JSON.stringify(doorAt(x, z)())} near=${q.locs().filter((l: any) => l.distance <= 3).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`);
        await q.step(label, () => { const d = doorAt(x, z)(); return d ? q.useOnLoc(key, d) : q.waitTicks(1); }, through, 8, 4);
    };
    const room = () => { const p = q.pos(); return mazeRoom(p && { x: p.worldX, z: p.worldZ, level: p.level }); };
    const ahead = (r: MazeRoom): boolean => mazeAhead(r, room());
    if ((FROM < 5 || maze) && !room() && !holds(ITEM.part1, ITEM.map)) {
        if (q.canCast('magic:falador_teleport')) await tele('falador teleport', 'magic:falador_teleport', 2965, 3378);
        const mine = q.pos();
        if (mine && mine.level === 0 && mine.worldZ >= 9780 && mine.worldZ <= 9900 && mine.worldX >= 2980 && mine.worldX <= 3060) {
            const up = { x: MINE_LADDER.x, z: MINE_LADDER.z + 6400 };
            await q.walk('back to mine ladder', [{ ...up, tol: 1 }]);
            await q.climb('mine ladder up', ladder(/climb-up/i, up), /climb-up/i, () => (q.pos()?.worldZ ?? 99999) < 9000);
        }
        await onionStop(q);
        await q.walk('to maze', [{ x: MAZE_DOOR.x + 1, z: MAZE_DOOR.z, tol: 0 }]);
        await keyDoor('maze door', ITEM.melzarKey, MAZE_DOOR.x, MAZE_DOOR.z, { x: MAZE_DOOR.x + 1, z: MAZE_DOOR.z }, () => (q.pos()?.worldX ?? 99999) <= MAZE_DOOR.x - 1);
        await ms(5);
    }
    if ((FROM < 6 || maze) && !holds(ITEM.part1, ITEM.map)) {
        if (ahead('rat')) await kill('rat', NPC.rat, ITEM.red);
        if (ahead('rat')) await keyDoor('red door', ITEM.red, 2926, 3253, { x: 2927, z: 3253 }, () => (q.pos()?.worldX ?? 99999) <= 2925);
        if (ahead('red')) await q.dash('to rat ladder', 2928, 3255, 1, 25);
        if (ahead('red')) await q.climb('rat ladder up', ladder(/climb-up/i, { x: 2928, z: 3256 }), /climb-up/i, levelIs(1));
        await ms(6);
    }
    if ((FROM < 7 || maze) && !holds(ITEM.part1, ITEM.map)) {
        if (ahead('ghost')) await kill('ghost', NPC.ghost, ITEM.orange);
        if (ahead('ghost')) await keyDoor('orange door', ITEM.orange, 2931, 3253, { x: 2930, z: 3253 }, () => (q.pos()?.worldX ?? 0) >= 2931);
        if (ahead('orange')) await q.climb('ghost ladder up', ladder(/climb-up/i, { x: 2934, z: 3254 }), /climb-up/i, levelIs(2));
        await ms(7);
    }
    if ((FROM < 8 || maze) && !holds(ITEM.part1, ITEM.map)) {
        if (ahead('skeleton')) await kill('skeleton', NPC.skeleton, ITEM.yellow);
        if (ahead('skeleton')) await keyDoor('yellow door', ITEM.yellow, 2924, 3249, { x: 2924, z: 3250 }, () => (q.pos()?.worldZ ?? 99999) <= 3249);
        if (ahead('yellow')) await q.dash('to ladder room', 2939, 3240, 1, 40);
        if (ahead('yellow')) await q.climb('ladder down 2', ladder(/climb-down/i, { x: 2940, z: 3240 }), /climb-down/i, levelIs(1));
        if (ahead('down')) await q.climb('ladder down 1', ladder(/climb-down/i, { x: 2937, z: 3240 }), /climb-down/i, levelIs(0));
        if (ahead('cellar ladder')) await q.climb('basement ladder', ladder(/climb-down/i, { x: 2932, z: 3240 }, 5), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        await ms(8);
    }
    if ((FROM < 9 || maze) && !holds(ITEM.part1, ITEM.map)) {
        await setPfm(true);
        if (ahead('zombie')) await kill('zombie', NPC.zombie, ITEM.blue);
        if (ahead('zombie')) await keyDoor('blue door', ITEM.blue, 2931, 9643, { x: 2931, z: 9643 }, () => (q.pos()?.worldX ?? 99999) <= 2930);
        const melzarPfm = q.protectPrayer(PFM);
        try {
            if (ahead('melzar')) await kill('melzar', NPC.melzar, ITEM.magenta, 200, true);
        } finally {
            melzarPfm.release();
        }
        if (ahead('melzar')) await keyDoor('magenta door', ITEM.magenta, 2929, 9652, { x: 2929, z: 9651 }, () => (q.pos()?.worldZ ?? 0) >= 9652);
        const demonPfm = q.protectPrayer(PFM);
        try {
            if (ahead('demon')) await kill('demon', NPC.demon, ITEM.green, 200, true);
        } finally {
            demonPfm.release();
        }
        if (ahead('demon')) await keyDoor('green door', ITEM.green, 2936, 9655, { x: 2936, z: 9655 }, () => (q.pos()?.worldZ ?? 0) >= 9656);
        await searchChest('maze chest', { x: 2935, z: 9657 }, ITEM.part1);
        await setPfm(false);
    }
    if ((FROM < 9 || maze) && room()) {
        // The next stop is Port Sarim (dragonShipFirst) or, with no law rune, a walk to Lumbridge. The walker finds no
        // route out of the chest room (hosted run 47517004111: "no route to 3221,3218,0" from 2935,9656): every key door
        // shut behind the player and took its key. The way out: the cellar ladder (loc 1755 at 2939,9657) up to a closed room, its exit door (funexit 2602 at
        // 2938,3252, a west wall; melzars_maze.rs2 [oploc1,funexit]) into the ground floor, and Melzar's key, which the
        // maze door keeps (melzars_maze.rs2:13-17), on the maze door from inside.
        const canCastLumbridge = castable('magic:lumbridge_teleport', q.cnt, q.s.sdk.getEquipment().map((i: any) => i.id), q.s.sdk.getSkill('Magic')?.level ?? 1);
        if ((!canCastLumbridge || holds(ITEM.shield) || (STOP >= 15 && q.has(ITEM.melzarKey)))) {
            const inCellar = () => (q.pos()?.worldZ ?? 0) > 9000;
            if (inCellar()) await q.dash('to cellar ladder', 2939, 9656, 0, 15);
            if (inCellar()) await q.climb('cellar ladder up', ladder(/climb-up/i, { x: 2939, z: 9657 }), /climb-up/i, () => (q.pos()?.worldZ ?? 99999) < 9000);
            if (room() === 'exit') await q.dash('to maze exit', 2938, 3252, 0, 15);
            const exit = () => q.findLoc(l => l.id === 2602 && l.x === 2938 && l.z === 3252);
            if (room() === 'exit') await q.step('maze exit', () => { const d = exit(); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, () => (q.pos()?.worldX ?? 99999) <= 2937, 8, 4);
            await keyDoor('maze door out', ITEM.melzarKey, MAZE_DOOR.x, MAZE_DOOR.z, { x: MAZE_DOOR.x - 1, z: MAZE_DOOR.z }, () => (q.pos()?.worldX ?? 0) >= MAZE_DOOR.x);
        }
        await ms(9);
    }

    // 10. The Duke on level 1 of Lumbridge castle gives the shield (%dragon_shield 1, duke_horacio.rs2:4-5, 59-64). He
    // offers it only while none is in the pack or worn (:4), so a held shield skips the Duke.
    const wear = async (label: string, id: number, slot: number): Promise<void> => {
        const worn = () => (q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id === id);
        await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), worn, 3, 3);
    };
    const stairs = (re: RegExp) => () => q.findLoc(l => /stair/i.test(l.name) && Math.max(Math.abs(l.x - 3205), Math.abs(l.z - 3209)) <= 3 && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const doDuke = async (): Promise<void> => {
        if ((FROM >= 10 && !resail && !lost.includes(ITEM.shield)) || holds(ITEM.shield)) return;
        if (q.canCast('magic:lumbridge_teleport')) await tele('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
        await q.walk('to castle stairs', [{ x: 3206, z: 3210, tol: 1 }]);
        await q.climb('castle stairs up', stairs(/climb-up/i), /climb-up/i, levelIs(1));
        // The Duke's door: loc 1536 at 3207,3222 level 1, east wall (maps/m50_50.jm2 1 7 22).
        await q.dash('to duke door', 3207, 3222, 0, 15);
        await q.openDoor('duke door', 3207, 3222);
        await q.dash('to duke', 3209, 3221, 1, 15);
        await q.talk('duke', /^duke horacio$/i, [/seek a shield/i], () => q.has(ITEM.shield), DUKE, 40);
        await wear('wear shield', ITEM.shield, 5);
        await q.climb('castle stairs down', stairs(/climb-down/i), /climb-down/i, levelIs(0));
        if (FROM < 10) await ms(10);
    };

    // 11-12. Klarense sells the Lady Lumbridge (2,000 coins, stage 3); 3 planks with 4 nails each on the hull hole
    // (stage 7, lady_lumbridge.rs2 add_plank_to_ship_hole), which lifts the player one level.
    const gangplank = () => q.findLoc(l => /gangplank/i.test(l.name) && (l.optionsWithIndex ?? []).length > 0 && l.distance <= 8);
    const board = async (label: string): Promise<void> => {
        await q.walk(`${label} walk`, [{ x: 3047, z: 3204, tol: 0 }]);
        // The deck is level 1: from the dock the way up is the ship's ladder (loc 272 at 3049,3208); the quest's
        // gangplank (2593) is on level 1 (maps/m47_50.jm2 1 39 5) and is not shown from the dock.
        // The SDK loc list does not show it, so the click names the loc by id and tile.
        await q.step(label, () => q.opLoc({ id: 2593, x: 3047, z: 3205 }, 1), () => q.lvl() >= 1, 6, 4);
    };
    const CRANDOR = { x: 2851, z: 3235 };                     // ^crandor_tele_coord 0_44_50_35_35 (quest_dragon.constant)
    const LAIR = { x: 2855, z: 9637 };                        // Elvarg's zone 0_44_150_31_28..47_46 (quest_dragon.rs2:27)
    const resail = FROM === 15 && !q.near(CRANDOR.x, CRANDOR.z, 40) && !q.near(LAIR.x, LAIR.z, 40);
    const doKlarenseAndShip = async (): Promise<void> => {
        if (FROM < 11) {
            await q.walk('to klarense', [{ x: KLARENSE.x, z: KLARENSE.z, tol: 2 }]);
            const c0 = q.cnt(ITEM.coins);
            await q.talk('klarense', /^klarense$/i, [/could buy it/i, /yep, sounds good/i], () => q.cnt(ITEM.coins) <= c0 - 2000, KLARENSE, 40);
            await ms(11);
        }
        // At FROM 15 off Crandor (the sweep start tile at journal stage 90) the crash has reset %dragonquestvar and
        // %dragon_ned_hired (dragonslayer_ned.rs2:22-24). Ned sails again when asked (ned.rs2:5-10, 196-213), and the hull
        // ladder goes to the holed hull until 3 planks are in again, then to Ned's deck (lady_lumbridge.rs2:33-41, 57-91).
        if (resail) {
            await q.walk('to ned again', [{ x: 3102, z: 3258, tol: 0 }]);
            await q.openDoor('ned door again', 3101, 3258);
            await q.dash('into ned house again', 3100, 3258, 1, 10);
            await q.talk('ned again', /^ned$/i, [/take me to crandor again/i], () => q.sawText(/steer a little better this time/i), NED, 40);
        }
        if (FROM < 12 || resail) {
            await board('board ship');
            await q.climb('ship ladder down', () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
            const hole = () => q.findLoc(l => /hole/i.test(l.name) && l.distance <= 6);
            // A resume at stage 3 can find planks already in (%dragonquestvar 1-2): the third one lifts the player to level 2.
            for (let i = 0; i < 6 && q.has(ITEM.plank) && q.lvl() !== 2; i++) {
                const n0 = q.cnt(ITEM.plank);
                await q.step(`plank ${i}`, () => { const h = hole(); return h ? q.useOnLoc(ITEM.plank, h) : q.waitTicks(1); }, () => q.cnt(ITEM.plank) < n0, 6, 3);
                await q.converse([], () => !q.dialogOpen(), 4);
            }
            await q.waitUntil(() => q.lvl() === 2, 4);
            await q.climb('hull ladder up', () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text))), /climb-up/i, () => (q.pos()?.worldZ ?? 0) < 9000);
            await q.climb('disembark', gangplank, /cross|walk|disembark/i, () => q.lvl() === 0, 4);
            await ms(12);
        }
    };

    let shipDue = FROM < 11;
    /** His respawn takes 100 ticks. A whole kill with two of them costs less than the knights for his price, about 420 ticks. */
    const WORMBRAIN_BACK_TICKS = 110, WORMBRAIN_KILL_TICKS = 250;
    // The railings of the cell (loc 997, blockrange=no) stop no spell. From the corridor the account kills Wormbrain with Wind
    // Bolts, one cast in five ticks, and takes the piece off the floor of the cell. A failed kill or Grab leaves the sale.
    // The piece of a kill that another player began is his alone. Wormbrain is back within 100 ticks, and the sale waits for him too.
    const killWormbrain = async (): Promise<void> => {
        const t0 = q.T(), chaos0 = q.cnt(562);
        const magic = (): number => q.s.sdk.getSkill('Magic')?.baseLevel ?? 1;
        const piece = (): any => (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.part2 && canSessionLootGroundItem(q.s, g, { allowUnreachable: true }));
        const room = (): boolean => (q.st()?.inventory ?? []).length < 28;
        const report = (why: string): void => console.log(`DRAGON_WORMBRAIN ${JSON.stringify({ why, piece: q.has(ITEM.part2), casts: chaos0 - q.cnt(562), ticks: q.T() - t0, coins: q.cnt(ITEM.coins) })}`);
        if (!wormbrainKill(magic(), q.cnt)) return;
        // Draynor packs the meals of the fight behind the jail, so one of these gives its slot to the piece.
        const meal = room() ? undefined : (q.st()?.inventory ?? []).find((i: any) => food.includes(i.id));
        if (meal) {
            await q.s.direct({ type: 'dropItem', slot: meal.slot, reason: 'room for the piece of the map' });
            await q.waitUntil(room, 3);
        }
        if (!room()) return report('no free slot');
        for (let cast = 0; cast < 2 * chaos0 && !piece() && q.has(562) && q.cnt(556) >= 3 && q.T() - t0 < WORMBRAIN_KILL_TICKS; cast++) {
            await q.guard('wormbrain kill');
            if (!npcId(NPC.wormbrain) && !await q.waitUntil(() => !!npcId(NPC.wormbrain) || !!piece(), WORMBRAIN_BACK_TICKS)) return report('not in his cell');
            const n = npcId(NPC.wormbrain);
            if (!n || piece()) break;
            const left = q.cnt(562);
            await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId('magic:wind_bolt'), reason: 'SDK' });
            if (!await q.waitUntil(() => q.cnt(562) < left || !!piece(), 5)) continue;
            await q.waitUntil(() => !!piece(), 5);
        }
        for (let grab = 0; grab < 3 && !q.has(ITEM.part2) && q.has(ITEM.law) && q.has(556); grab++) {
            const g = piece();
            if (!g) break;
            await q.guard('wormbrain grab');
            await q.s.direct({ type: 'spellOnGroundItem', x: g.x, z: g.z, itemId: g.id, spellComponent: componentId('magic:telekinetic_grab'), reason: 'SDK' });
            await q.waitUntil(() => q.has(ITEM.part2), 8);
        }
        report(q.has(ITEM.part2) ? 'taken' : 'no piece');
    };

    // 13. Wormbrain in the Port Sarim jail sells piece 2 for 10,000 coins; the three pieces join into the map.
    const doWormbrain = async (): Promise<void> => {
        if (FROM >= 13) return;
        // Wormbrain sells only while piece 2 is not in the pack (wormbrain.rs2:23); a held piece or map skips him.
        if (!holds(ITEM.part2, ITEM.map)) {
            // Jail door: loc 1530 at 3011,3197, south wall (maps/m47_49.jm2 0 3 61); the cells are east of the corridor.
            await q.walk('to jail', [{ x: 3011, z: 3197, tol: 0 }]);
            await q.openDoor('jail door', 3011, 3197);
            await q.dash('jail corridor', 3011, 3187, 1, 20);
            await killWormbrain();
            const due = WORMBRAIN_PRICE + (shipDue ? KLARENSE_PRICE : 0);
            if (!q.has(ITEM.part2) && q.cnt(ITEM.coins) < due) await q.fail(`wormbrain: missing 995:${due + WORMBRAIN_SHOP_COINS} for piece 2 (pack ${q.cnt(ITEM.coins)})`);
            if (!q.has(ITEM.part2)) await q.talk('wormbrain', /^wormbrain$/i, [/piece of map that i need/i, /could pay you/i, /10,000 it is/i], () => q.has(ITEM.part2), WORMBRAIN, 50);
        }
        await q.step('join map', () => q.useOnItem(ITEM.part1, ITEM.part2), () => q.has(ITEM.map), 4, 4);
        await q.converse([], () => !q.dialogOpen(), 4);
        await ms(13);
    };

    const teleports = q.canCast('magic:lumbridge_teleport'), here = q.pos();
    if (FROM < 10 && (FROM === 0 || teleports) && dragonShipFirst(here ? { x: here.worldX, z: here.worldZ } : null, STOP >= 15, teleports)) {
        await doWormbrain();
        await doKlarenseAndShip();
        await doDuke();
    } else {
        await doDuke();
        await doKlarenseAndShip();
        shipDue = false;
        await doWormbrain();
    }

    // 14. Ned in Draynor: the Crandor talk hires him; the map on him sets stage 8 (ned.rs2 give_map_to_ned).
    if (FROM < 14) {
        // Ned's door: loc 1530 at 3101,3258, east wall (maps/m48_50.jm2 0 29 58).
        await q.walk('to ned', [{ x: 3102, z: 3258, tol: 0 }]);
        await q.openDoor('ned door', 3101, 3258);
        await q.dash('into ned house', 3100, 3258, 1, 10);
        // A resume at stage 7 can find Ned hired already: he then asks for the map and takes it (ned.rs2:11-14, 170-189).
        await q.talk('ned hire', /^ned$/i, [/could you take me to the island of crandor/i, /take me to crandor island now/i], () => q.sawText(/just show me the map/i) || !q.has(ITEM.map), NED, 40);
        await q.step('map to ned', async () => { const n = q.npc(/^ned$/i); if (n) await q.useOnNpc(ITEM.map, n); }, () => !q.has(ITEM.map), 15, 3);
        await q.converse([], () => !q.dialogOpen(), 10);
        await ms(14);
    }

    // 15. The ship: with the map given and Ned hired the hull ladder goes to level 3, where Ned sails to Crandor.
    if (FROM < 15 || resail) {
        let walkFeed: { goal: number } | null = null;
        if (dyeRows(q) || (process.env.IRONMAN_LIVE_STAGE === '1' && q.hp() + totalAvailableHeal(q.inv(), food) < 320)) {
            const bank = { x: 3092, z: 3245, level: 0 };
            const openDraynor = async (): Promise<void> => {
                await q.walk('Draynor before sailing', [{ x: bank.x, z: bank.z, tol: 1 }]);
                if (!(await ensureBankOpen(q.s, { targetBank: bank, boundsRadius: 4 })).ok) await q.fail('Draynor cake bank unavailable');
            };
            await openDraynor();
            // Ned has the map. Bank the tools and repack full cakes behind the instant food.
            const deposit = async (ids: readonly number[]): Promise<void> => {
                const requests = [...new Set<number>(q.inv().map(i => i.id))].filter(id => ids.includes(id)).map(id => ({ id }));
                if (requests.length && !(await depositBatchFast(q.s, requests, undefined, { requireObservation: true })).ok) await q.fail('Draynor deposit unobserved');
            };
            const magic = q.s.sdk.getSkill('Magic')?.level ?? 1;
            await deposit([2347, 1265, 946, 1511, 1925, 1542, 1891, ...dragonSpareItems({ magic, pack: q.inv(), dyes: !!dyeRows(q) })]);
            const dyes = dyeRows(q);
            if (dyes) {
                const got = dyes.length === 0 || (await withdrawBatchFast(q.s, dyes, undefined, { requireObservation: true })).ok;
                await q.s.bot.closeBank();
                if (got) await dyeMakingStop(q);
                await openDraynor();
            }
            await deposit(DYE_CHAIN_ITEMS);
            const stock = q.s.sdk.getState()?.bank?.items ?? [];
            const runes = dragonExitRunes({ magic, bank: stock, pack: q.inv(), hp: q.hp(), floor: SAIL_FLOOR, healOf: items => totalAvailableHeal(items, food) });
            const occupied = q.inv().length + runes.filter(r => !q.has(r.id)).length, top = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 1;
            const last = dragonSailingMeals(stock, occupied).at(-1), heal = last ? totalAvailableHeal([{ id: last.id, count: 1 }], food) : 0;
            const walkMeals = dragonWalkMeals(top - q.hp(), heal);
            const meals = dragonSailingMeals(stock, occupied, walkMeals);
            if (walkMeals) walkFeed = { goal: q.hp() + walkMeals * heal };
            const want = [...runes, ...meals], before = q.inv().map((i: any) => ({ id: i.id, count: i.count }));
            const got = await withdrawBatchFast(q.s, want, undefined, { requireObservation: true });
            if (!got.ok) {
                // A late answer or a closed bank: look again and take what is missing. The healing check below decides if the ship sails.
                await openDraynor();
                const missing = sailingShort(want, before, q.inv(), q.s.sdk.getState()?.bank?.items ?? []);
                const again = !missing.length || (await withdrawBatchFast(q.s, missing, undefined, { requireObservation: true })).ok;
                console.log('DRAGON_SAIL_AGAIN ' + JSON.stringify({ want, first: got, missing, ok: again }));
            }
            await q.s.bot.closeBank();
            const effective = q.hp() + totalAvailableHeal(q.inv(), food);
            console.log('DRAGON_SAIL ' + JSON.stringify({ meals, runes, effective, walkMeals }));
            if (effective < SAIL_FLOOR) await q.fail('short on healing before sailing');
        }
        const fed = walkFeed ? q.feedTo(walkFeed.goal, 'walk to the ship') : null;
        await board('board ship 2');
        await fed;
        await q.climb('ship ladder down 2', () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 6 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        await q.talk('ned sail', /^ned$/i, [/yep lets go/i], () => q.near(2851, 3235, 8), { x: 3047, z: 9640 }, 60);
        // p_delay(11), then the crash mesbox and two chat pages (dragonslayer_ned.rs2:20-30).
        await q.waitUntil(() => q.dialogOpen() || q.sawText(/gee\.* you think/i), 15);
        const crashDlg = q.s.sdk.getDialog() as any;
        const crashText = crashDlg?.isOpen ? [crashDlg.text ?? '', ...(crashDlg.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : '';
        await q.converse([], () => q.sawText(/gee\.* you think/i) && !q.dialogOpen(), 30, true, /loud crack/i.test(crashText) ? DRAGON_CRASH_PLAN : undefined);
        await ms(15);
        await crandorPlankStop(q);
    }

    // 16. Crandor: down the hole, through the gate, Elvarg. Her melee is 0 under the prayer; the shield caps the
    // breath at 10. The quest completes on her death (last hit by the player, elvarg.rs2:1-15).
    const inElvargLair = (): boolean => {
        const p = q.pos();
        return !!p && p.level === 0 && p.worldX >= ELVARG_GATE.x && p.worldX <= 2863 && p.worldZ >= 9628 && p.worldZ <= 9646;
    };
    // The sail wrecks the ship and takes the 12 nails, so an escape from Crandor plays the way there again. A planned stop
    // waits until the account is out of the lair (packages/core/src/stop-hold.ts).
    let stop: Awaited<ReturnType<typeof q.holdStop>> | undefined;
    if (FROM < 16) {
        stop = await q.holdStop({ closed: true });
        if (!(q.st()?.equipment ?? []).some((e: any) => e.id === ITEM.shield) && q.has(ITEM.shield)) await wear('wear shield 2', ITEM.shield, 5);
        await setPfm(true);
        const alreadyInLair = inElvargLair();
        if (!inCrandorDungeon()) {
            await q.walk('to crandor hole', [{ x: CRANDOR_HOLE.x + 1, z: CRANDOR_HOLE.z, tol: 1 }]);
            await q.climb('crandor hole', () => q.findLoc(l => l.id === 2609 || (/opening|hole|rock/i.test(l.name) && l.x === CRANDOR_HOLE.x && l.z === CRANDOR_HOLE.z)), /enter|climb|go/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        }
        if (!inElvargLair()) {
            await q.walk('to elvarg gate', [{ x: ELVARG_GATE.x - 1, z: ELVARG_GATE.z, tol: 0 }]);
        }
        const gate = () => q.findLoc(l => /gate/i.test(l.name) && l.x === ELVARG_GATE.x && Math.abs(l.z - ELVARG_GATE.z) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /open/i.test(o.text)));
        const stepOutElvargGate = async (): Promise<void> => {
            if (!inElvargLair()) return;
            await q.step('elvarg gate out', () => {
                const g = gate();
                return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1);
            }, () => (q.pos()?.worldX ?? 9999) < ELVARG_GATE.x, 8, 4).catch(() => undefined);
        };
        const effective = q.hp() + totalAvailableHeal(q.inv(), food);
        if (!q.s.sdk.getEquipment().some(i => i.slot === 5 && i.id === ITEM.shield)) {
            if (alreadyInLair) await stepOutElvargGate();
            await q.fail('Elvarg shield not worn');
        }
        const minEntryEffective = alreadyInLair ? 120 : 210;
        if (process.env.IRONMAN_LIVE_STAGE === '1' && (effective < minEntryEffective || prayerPoints() <= 0)) {
            if (alreadyInLair) await stepOutElvargGate();
            await q.fail(`Elvarg entry short: effective hp=${effective} prayer=${prayerPoints()}`);
        }
        if (alreadyInLair && q.hp() < 55) await q.guard('elvarg resume heal');
        const cover = q.protectPrayer(PFM);
        try {
            if (!inElvargLair()) {
                await q.step('elvarg gate', () => { const g = gate(); return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1); }, () => (q.pos()?.worldX ?? 0) >= ELVARG_GATE.x, 8, 4);
            }
            for (let attempt = 0; attempt < 3 && !questDone; attempt++) {
                if (attempt > 0) {
                    const retryEffective = q.hp() + totalAvailableHeal(q.inv(), food);
                    if (process.env.IRONMAN_LIVE_STAGE === '1' && (retryEffective < 180 || prayerPoints() <= 0)) {
                        await stepOutElvargGate();
                        break;
                    }
                    await q.waitUntil(() => questDone || !!npcId(NPC.elvarg), 35);
                    if (questDone || !npcId(NPC.elvarg)) break;
                } else if (!npcId(NPC.elvarg)) {
                    await q.waitUntil(() => questDone || !!npcId(NPC.elvarg), 35);
                    if (questDone) break;
                }
                const contact = elvargApproach(npcId(NPC.elvarg), q.pos());
                if (contact) {
                    await q.walk('Elvarg south contact', [{ ...contact, tol: 0 }]);
                    console.log('DRAGON_CONTACT south');
                }
                atElvarg = true;
                try { await kill('elvarg', NPC.elvarg, undefined, 400, true); } finally { atElvarg = false; }
                // dragon_complete is a normal queue (elvarg.rs2:13-15): it waits while a level-up dialog is open, so close
                // dialogs until the quest completes (a partner below 99 Hitpoints levels up on the kill). Break early once
                // Elvarg respawns after 10 ticks so a stolen last hit retries immediately instead of stalling 20 more ticks.
                for (let t = 0; t < 30 && !questDone; t++) {
                    if (q.dialogOpen()) await q.s.sdk.sendClickDialog(0);
                    if (t >= 10 && npcId(NPC.elvarg)) break;
                    await q.waitTicks(1);
                }
            }
        } finally { cover.release(); }
        await setPfm(false);
        await ms(16);
    }

    if (questDone && RETURN === 'varrock') {
        if (!q.canCast('magic:varrock_teleport')) throw Error('DS_RETURN varrock needs its teleport runes and Magic level');
        await tele('dragon return varrock', 'magic:varrock_teleport', 3212, 3424);
    } else if (questDone && inCrandorDungeon()) {
        if (q.canCast('magic:camelot_teleport')) await tele('dragon exit camelot', 'magic:camelot_teleport', 2757, 3478);
        else await leaveLair();
    }
    stop?.release();
    offDone();
    await q.end(questDone, `qp=2 questMsg=${questDone}`);
} catch (e) { await q.fail(String(e)); }
