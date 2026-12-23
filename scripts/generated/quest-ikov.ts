// Temple of Ikov from preset quest_ikov (beside Lucien in the Flying Horse Inn, Ardougne; every skill 99; a worn magic
// shortbow, no armour; a lit candle, 20 limpwurt roots, Varrock Teleport runes and 2 sharks from a helper). The bot
// takes the Armadyl side (kill Lucien), which needs no fight with the 5 guardians. Reward: 1 QP, Ranged 10,500 and
// Fletching 8,000 XP before 25x (quests/quest_ikov/scripts/quest_ikov.rs2:60-66).
// %ikov (varp 26, quest_ikov.constant): Lucien 10 (lucien.rs2:61-72); the trap found 20 and the lever pulled 30
// (ikov_dungeon.rs2:133-165); the Fire Warrior dead 40 (fire_warrior_of_leskarus.rs2:22-32); Winelda 50 and her roots
// 60 (winelda.rs2); the guardian's bath 70 (guardian_of_armadyl.rs2:105-119); Lucien dead completes it at 80
// (lucien.rs2:108-122, general/configs/quest.constant:35). %ikov_dungeon (27, perm): bit 0 the mended lever
// (ikov_dungeon.rs2:96-110).
// IK_FROM=<stage name> starts at that stage (debug presets in packages/practice/src/presets-long.ts). On a started
// journal the quest sweep reads %ikov from the journal (ikov_journal.rs2) and hands over at the start tile with the
// index of a name in STAGES: 10 low, 20 and 30 (one journal text) arrows, 40 winelda, 50 and 60 teleport, 70 lucien.
// A run that starts above ground below 70 wears the pendant of Lucien (Lucien gives another to a player with none,
// lucien.rs2:89-95), climbs down the Hemenster cellar ladder and walks to its stage's first tile. Boots of lightness
// or a lever piece in the pack skip the trip that gets them.
import { openQuest } from './quest-lib';
import { CONTESTED_WORD, waitOfflineText } from '../../packages/core/src/wait-offline';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { countWhere } from '../../packages/core/src/inventory-count';

const ITEM = { candle: 33, knife: 946, root: 225, bow: 861, bows: [861, 859, 857, 855] as readonly number[], pendantL: 86, pendantA: 87, boots: 88, bootsWorn: 89, lever: 83, arrow: 78 };
const LUCIEN1 = { x: 2573, z: 3321 };
const CELLAR = { id: 1754, x: 2677, z: 3405 };           // ladder_cellar, Hemenster -> 2677,9805
const DARK_DOWN = { id: 98, x: 2651, z: 9808 };           // with a lit light -> 2641,9764
const DARK_UP = { id: 96, x: 2638, z: 9763 };             // -> 2654,9809
const BOOTS = { x: 2654, z: 9767 };
const WEB = { id: 733, x: 2654, z: 9766 };
const FEAR = { id: 94, x: 2662, z: 9815 };                // ikov_dooroffearl (2661 r, 2662 l)
const LEVER_PIECE = { x: 2637, z: 9819 };
const BRACKET = { id: 86, x: 2671, z: 9804 };
const GATE_S = { id: 89, x: 2662, z: 9803 };              // ikov_mendedleverdoorl
// Uniform 6-chest cycle starting at [2719,9838] (closest to south gate) so no chest gets half frequency.
const CHESTS: Array<[number, number]> = [[2719, 9838], [2710, 9850], [2729, 9850], [2747, 9848], [2738, 9835], [2745, 9821]];
const ICE_ARROW_TARGET = 16;
const TRAP_LEVER = { id: 91, x: 2665, z: 9855 };
const TRAP_DOOR = { id: 92, x: 2648, z: 9857 };
const FW_DOOR = { id: 93, x: 2646, z: 9870 };
const WINELDA = { x: 2656, z: 9875 };
const SECRET = { id: 1586, x: 2643, z: 9892 };
const LUCIEN2 = { x: 3176, z: 3476 };
const LUCIEN_DOOR = { id: 102, x: 3176, z: 3481 };       // ikov_luciendoor, the north wall of Lucien's house
const PROTECT_MAGIC = 12;
const LIGHTS = [32, 33, 594];                             // lit_black_candle, lit_candle, torch_lit: light_source_lit
const STAGES = ['start', 'low', 'arrows', 'warrior', 'winelda', 'teleport', 'lucien'] as const;

const q = await openQuest({ cap: 7000, eatAt: 40, food: [385, 373, 379, 365, 361, 329, 333], resend: false, burst: true });
try {
    const FROM = q.stageName('IK_FROM', STAGES);
    console.log(`IK_FROM ${FROM}`);
    const from = (s: (typeof STAGES)[number]) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const wornCount = (id: number) => countWhere((q.st()?.equipment ?? []), (e: any) => e?.id === id);
    const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
    const wear = async (id: number, wornId = id) => {
        if (worn(wornId) && !q.has(id)) return;
        const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
        await q.step(`wear ${id}`, () => use(id, op), () => worn(wornId) && !q.has(id), 4, 3);
    };
    const remove = async (id: number) => {
        const e = (q.st()?.equipment ?? []).find((k: any) => k?.id === id);
        if (!e) return;
        await q.step(`remove ${id}`, () => q.s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }), () => !worn(id), 4, 3);
    };
    // By id: a hidden trapdoor (105) shares the trap lever tile 2665,9855 (trial 5 searched the trapdoor).
    const loc = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
    const pickup = async (label: string, id: number, gx: number, gz: number) => {
        const n0 = q.cnt(id);
        for (let i = 0; i < 12 && q.cnt(id) <= n0; i++) {
            await q.guard(label);
            const g = ground(id) ?? { x: gx, z: gz };
            if (i % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await q.waitTicks(2);
        }
        if (q.cnt(id) <= n0) { console.log(`WARN ground ${JSON.stringify((q.st()?.groundItems ?? []).filter((g: any) => q.cheb(g.x, g.z) <= 15).map((g: any) => [g.id, g.x, g.z]))}`); await q.fail(`pickup ${label}`); }
    };
    const prayer = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        const p: any = q.st()?.prayers;
        if (!!p?.activePrayers?.[PROTECT_MAGIC] === on) return;
        const points = p?.prayerPoints ?? 0;
        const prayerLevel = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if (on && (points <= 0 || prayerLevel < 37)) {
            await q.fail(`protect magic requires Prayer 37 and points > 0 (level=${prayerLevel}, points=${points})`);
        }
        await q.step(`protect magic ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MAGIC, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PROTECT_MAGIC] === on, 3, 3);
    };
    // A door op that moves the bot: retried until arrived().
    const door = async (label: string, l: { id: number; x: number; z: number }, arrived: () => boolean) => {
        await q.step(label, () => q.opLoc(loc(l), 1), arrived, 12, 4);
        await closeDlg();
    };
    // Drops what the quest no longer needs (pack room for the ice arrows).
    const drop = async (ids: number[]) => {
        for (let i = 0; i < 6 && ids.some(id => q.has(id)); i++) {
            const it = q.inv().find((e: any) => ids.includes(e.id));
            if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
    };
    // These doors are walls on one edge of the loc tile: an op from the loc tile crosses the wall, an op from the far
    // side moves the bot onto the loc tile (doors/scripts/open_and_close_double_doors.rs2:143-158). Trial 2 waited one
    // tile too far.
    const fearNorth = () => door('fear door north', FEAR, () => z() >= 9815);
    const fearSouth = () => door('fear door south', FEAR, () => z() <= 9814);
    const arrowsHeld = () => q.cnt(ITEM.arrow) + wornCount(ITEM.arrow);
    // Lucien wanders through the inn's rooms; their doors (loc_1533) start shut and the walker plans through them,
    // so the bot opens them by tile first (proof attempt 1: "I can't reach that!" 3/3).
    const lucien = async (label: string, pats: RegExp[]) => {
        for (const [dx, dz] of [[2576, 3320], [2571, 3322], [2569, 3322]] as const) {
            if (!q.shutAt(dx, dz)) continue;
            await q.walk(`to inn door ${dx},${dz}`, [{ x: dx === 2576 ? 2575 : dx === 2571 ? 2572 : 2570, z: dz, tol: 0 }]);
            await q.openDoor(`inn door ${dx},${dz}`, dx, dz);
        }
        await q.talk(label, /^lucien$/i, pats, () => q.has(ITEM.pendantL), LUCIEN1, 60);
    };
    // The Hemenster cellar ladder into the temple, from above ground (a debug preset starts in the temple).
    const toTemple = async () => {
        if (z() > 9000) return;
        await q.walk('to temple', [{ x: CELLAR.x, z: CELLAR.z + 1, tol: 1 }]);
        await q.climb('cellar', () => q.locAt(CELLAR.x, CELLAR.z) ?? CELLAR, /climb-down|^climb/i, () => z() > 9000);
    };

    if (from('start')) {
        // 1. Lucien: "I'm a mighty hero!", "That sounds like a laugh!" sets 10 and gives his pendant (lucien.rs2:14-72).
        await lucien('lucien', [/i'm a mighty hero/i, /that sounds like a laugh/i]);
        q.milestone(10);
        await wear(ITEM.pendantL);
        // 2. The Hemenster cellar ladder into the temple.
        await toTemple();
    } else if (from('teleport') && z() < 9000) {
        // A resume at 10-60 from the start tile beside Lucien. The door of fear opens north only to a player wearing the
        // pendant of Lucien (ikov_dungeon.rs2:15-23); the sweep banks the worn slots, so it comes back in the pack.
        // Lucien gives another to a player with none in the pack, the bank or the worn slots ("I told you not to meet me
        // here again!", lucien.rs2:18-20,89-95, general/scripts/misc/inv_procs.rs2:233-235).
        if (!q.has(ITEM.pendantL) && !worn(ITEM.pendantL)) await lucien('lucien pendant', []);
        if (q.has(ITEM.pendantL)) await wear(ITEM.pendantL);
        await toTemple();
        if (FROM === 'arrows' && arrowsHeld() < ICE_ARROW_TARGET) {
            // 20-30: the chests lie south of the mended-lever gate; the lever bit is perm (quest_ikov.varp), and the
            // script pulls the lever before it searches the trap lever (20).
            await q.walk('to south gate', [{ x: GATE_S.x, z: GATE_S.z, tol: 0 }]);
            await door('south gate', GATE_S, () => z() <= 9802);
        }
        if (!from('arrows')) {
            // 40-60 (and IK_FROM=warrior): through the door of fear to the trap-lever door (open from 30,
            // ikov_dungeon.rs2:170-175).
            await q.walk('to fear door', [{ x: FEAR.x, z: FEAR.z - 1, tol: 0 }]);
            await fearNorth();
            await q.walk('to trap door', [{ x: TRAP_DOOR.x, z: TRAP_DOOR.z - 1, tol: 0 }]);
        }
    }
    if (from('low')) {
        // 3. The dark stairs with the lit candle; the boots of lightness; the stairs up (ikov_dungeon.rs2:3-10,84-85).
        // A resume at 10 with the boots in the pack skips the trip.
        if (!q.has(ITEM.boots) && !worn(ITEM.bootsWorn)) {
            // With no light_source_lit obj in the pack the stairs drop the player at 2641,9741 (ikov_dungeon.rs2:8), a
            // pocket whose one way out is ikov_darkstairs back up (2638,9740, maps/m41_152.jm2); the web is reached only
            // from the lit landing 2641,9764 (:5). Live: 3 accounts landed in the pocket and failed "walk to web".
            if (!LIGHTS.some(id => q.has(id))) await q.fail('dark stairs: no lit light source in the pack');
            // The closet of the boots: x 2653-2654, z 9767-9768. A run that ended in it starts in it again.
            const inCloset = () => x() >= 2652 && x() <= 2655 && z() >= 9767 && z() <= 9769;
            if (!inCloset()) await door('dark stairs down', DARK_DOWN, () => z() >= 9750 && z() < 9790);
            // The boots lie in a closet behind a slashable web (bigweb_slashable 2654,9766); the knife cuts it 1 time in
            // 2 (general_use/scripts/web.rs2:10-30). Trial 1: the pickup without this was "I can't reach that!".
            const webShut = () => q.findLoc((k: any) => k.id === WEB.id && k.x === WEB.x && k.z === WEB.z);
            const cutWeb = async () => {
                for (let i = 0; i < 16 && webShut(); i++) {
                    await q.guard('web');
                    const fail0 = q.msgCount(/fail to cut through/i);
                    await q.useOnLoc(ITEM.knife, loc(WEB));
                    await q.waitUntil(() => !webShut() || q.msgCount(/fail to cut through/i) > fail0, 4);
                }
                if (webShut()) await q.fail('web');
            };
            if (!inCloset()) {
                await q.walk('to web', [{ x: WEB.x, z: WEB.z - 1, tol: 0 }]);
                await cutWeb();
            }
            // Another player can take the boots: they grow back within 100 ticks (obj respawnrate default). The run waits
            // for them logged out, where no board ticks, and goes on in the temple (quest/resume.ts ikovInPlace).
            if (!ground(ITEM.boots) && !await q.waitUntil(() => !!ground(ITEM.boots), 2)) await q.fail(`boots taken by another player, ${CONTESTED_WORD} ${waitOfflineText(100)}`);
            await pickup('boots', ITEM.boots, BOOTS.x, BOOTS.z);
            await cutWeb();
            await drop([ITEM.candle]);
            await wear(ITEM.boots, ITEM.bootsWorn);
            await door('dark stairs up', DARK_UP, () => z() > 9790);
        } else if (q.has(ITEM.boots)) await wear(ITEM.boots, ITEM.bootsWorn);
        // 4. The door of fear (pendant worn); the lava bridge with weight below 0 (boots -10 lb, no armour); the lever
        // piece; the bridge back (ikov_dungeon.rs2:12-23,36-82). A resume at 10 with the lever piece in the pack skips
        // the trip: a second piece stays in the pack after the fit, and the fit step waits for none.
        const ensureLightWeight = async (label: string) => {
            const weight = () => (q.pos() as { runWeight?: number } | undefined)?.runWeight;
            if (typeof weight() !== 'number' || (weight() ?? -1) < 0) return;
            const keepWorn = new Set([ITEM.pendantL, ITEM.bootsWorn, ...ITEM.bows]);
            for (const eq of [...q.s.sdk.getEquipment()]) {
                if (!keepWorn.has(eq.id)) {
                    await q.s.bot.unequipItem(eq);
                    await q.waitTicks(1);
                }
            }
            for (const id of [385, 373, 379, 365, 361, 333, 329, ITEM.knife, ITEM.candle]) {
                while ((weight() ?? -1) >= 0 && q.has(id)) {
                    await drop([id]);
                    await q.waitTicks(1);
                }
            }
            if ((weight() ?? -1) >= 0) {
                await q.fail(`${label}: bridge requires weight < 0 (runWeight=${weight()}kg)`);
            }
        };
        if (!q.has(ITEM.lever)) {
            await q.walk('to fear door', [{ x: FEAR.x, z: FEAR.z - 1, tol: 0 }]);
            await fearNorth();
            await q.walk('to bridge', [{ x: 2651, z: 9828, tol: 0 }]);
            await ensureLightWeight('bridge west');
            await q.step('bridge west', () => q.s.direct({ type: 'walkTo', x: 2649, z: 9828, running: false, reason: 'SDK' }), () => x() <= 2647, 10, 4);
            await q.waitTicks(1);
            await q.walk('to lever piece', [{ x: LEVER_PIECE.x, z: LEVER_PIECE.z + 1, tol: 1 }]);
            await pickup('lever piece', ITEM.lever, LEVER_PIECE.x, LEVER_PIECE.z);
            await q.walk('to bridge back', [{ x: 2647, z: 9828, tol: 0 }]);
            await ensureLightWeight('bridge east');
            await q.step('bridge east', () => q.s.direct({ type: 'walkTo', x: 2649, z: 9828, running: false, reason: 'SDK' }), () => x() >= 2651, 10, 4);
            await q.waitTicks(1);
            await q.walk('to fear door back', [{ x: FEAR.x, z: FEAR.z, tol: 0 }]);
            await fearSouth();
        }
        // 5. The lever piece in the bracket; Pull sets the lever bit; the south gate opens (ikov_dungeon.rs2:25-34,87-110).
        await q.walk('to bracket', [{ x: BRACKET.x, z: BRACKET.z + 1, tol: 1 }]);
        await q.step('fit lever', () => q.useOnLoc(ITEM.lever, loc(BRACKET)), () => !q.has(ITEM.lever), 10, 3);
        await closeDlg();
        await q.step('pull lever', () => { const l = q.findLoc((k: any) => k.id === 87 && k.x === BRACKET.x && k.z === BRACKET.z); return l ? q.opLoc(l, 1) : q.waitTicks(1); }, () => q.sawText(/clunking of some hidden machinery/i), 10, 4);
        await closeDlg();
        q.milestone('lever');
        await q.walk('to south gate', [{ x: GATE_S.x, z: GATE_S.z, tol: 0 }]);
        await door('south gate', GATE_S, () => z() <= 9802);
    }
    if (from('arrows')) {
        // Each find rolls all six locations, including this chest (quest_ikov.rs2:9-17). Search it
        // again before walking away. Leave a margin for unrecoverable drops in the next room.
        let chest = 0;
        for (let i = 0; i < 100 && arrowsHeld() < ICE_ARROW_TARGET; i++) {
            await q.guard('ice arrows');
            const [cx, cz] = CHESTS[chest]!;
            if (!q.near(cx, cz, 12)) await q.walk(`to chest ${cx},${cz}`, [{ x: cx, z: cz, tol: 3 }]);
            const shut = () => q.findLoc((k: any) => k.id === 103 && k.x === cx && k.z === cz);
            const open = () => q.findLoc((k: any) => k.id === 104 && k.x === cx && k.z === cz);
            // q.near(cx, cz, 12) skips q.walk up to 12 tiles away (~8t run + 3t p_delay(1) = 11t > 10t).
            if (!open()) await q.step(`open chest ${cx},${cz}`, () => q.opLoc(shut() ?? { id: 103, x: cx, z: cz }, 1), () => !!open(), 15, 3);
            const a0 = q.cnt(ITEM.arrow), t0 = q.s.tick();
            await q.opLoc(open() ?? { id: 104, x: cx, z: cz }, 1);
            await q.waitUntil(() => q.cnt(ITEM.arrow) > a0 || (q.st()?.gameMessages ?? []).some((m: any) => m.tick > t0 && /find nothing/i.test(m.text)), 10);
            if (q.dialogOpen()) await closeDlg();
            if (q.cnt(ITEM.arrow) > a0) console.log(`MILESTONE arrows ${q.cnt(ITEM.arrow)} at chest ${cx},${cz} ${q.T()}`);
            else chest = (chest + 1) % CHESTS.length;
        }
        if (arrowsHeld() < ICE_ARROW_TARGET) await q.fail(`ice arrows ${arrowsHeld()}`);
        await wear(ITEM.arrow);
        q.milestone('arrows');
        // 7. Back north; the trap lever: Search (Thieving 42) sets 20, Pull sets 30; its door (ikov_dungeon.rs2:133-175).
        // A resume at 20-30 with enough arrows stays north of the gate. At 20 and 30 the search still shows its
        // message and the pull sets 30 with no trap (:134,141-143,158-163).
        if (z() <= 9802) {
            await q.walk('to south gate back', [{ x: GATE_S.x, z: GATE_S.z - 1, tol: 0 }]);
            await door('south gate back', GATE_S, () => z() >= 9803);
        }
        await q.walk('to fear door', [{ x: FEAR.x, z: FEAR.z - 1, tol: 0 }]);
        await fearNorth();
        await q.walk('to trap lever', [{ x: TRAP_LEVER.x, z: TRAP_LEVER.z - 1, tol: 0 }]);
        await q.step('search lever', () => q.opLoc(loc(TRAP_LEVER), 2), () => q.sawText(/you disable the trap/i), 10, 4);
        await closeDlg();
        const t1 = q.s.tick();
        await q.opLoc(loc(TRAP_LEVER), 1);
        await q.waitTicks(4);
        if (z() > 9856 || q.s.tick() < t1) await q.fail('trap lever');
        q.milestone(30);
        await q.walk('to trap door', [{ x: TRAP_DOOR.x, z: TRAP_DOOR.z - 1, tol: 0 }]);
    }
    if (from('warrior')) {
        await door('trap lever door', TRAP_DOOR, () => z() >= 9858);
        // 8. The Fire Warrior (level 84) appears at his door; only ice arrows worn and Ranged hurt him
        // (skill_combat/scripts/npc/npc_combat.rs2:169); his fire blasts (max 8) go under Protect from Magic. 4 in 5
        // arrows fall under him (player_ranged.rs2:123-133), so the bot picks them up when the quiver is low.
        await q.walk('to warrior door', [{ x: FW_DOOR.x, z: FW_DOOR.z - 1, tol: 0 }]);
        const fw = () => q.npc(/fire warrior/i);
        const through = () => z() >= 9871;
        for (let round = 0; round < 6 && !through(); round++) {
            if (round > 1) console.log(`WARN fire warrior's door shut at ${q.T()}: called again`);
            await q.opLoc(loc(FW_DOOR), 1);
            // His kill opens the door. A warrior that another player called can leave mid-fight with no kill for us
            // (npc_find serves him, ikov_dungeon.rs2:186-191): the shut door then calls the next one.
            if (round && await q.waitUntil(through, 6)) break;
            await q.waitUntil(() => through() || !!fw(), 12);
            if (!fw()) continue;
            if (!round) {
                const seenAt = q.T();
                await q.waitUntil(() => z() <= 9868, 12);
                for (const until of [400, 800]) {
                    await q.walk('bench away', [{ x: FW_DOOR.x, z: FW_DOOR.z - 4 - (until === 400 ? 6 : 0), tol: 0 }]);
                    await q.waitTicks(until - (q.T() - seenAt));
                }
                await q.walk('bench back', [{ x: FW_DOOR.x, z: FW_DOOR.z - 9, tol: 0 }]);
                await q.waitTicks(975 - (q.T() - seenAt));
                console.log(`BENCH warrior late start ${q.T()} seen=${!!fw()}`);
            }
            await q.waitUntil(() => z() <= 9868, 12);
            await q.waitTicks(2);
            await prayer(true);
            const fwMagic = q.prayerGuardOn() ? q.protectPrayer(PROTECT_MAGIC) : null;
            try {
                for (let k = 0; k < 80 && fw(); k++) {
                    console.log(`BENCH warrior k=${k} t=${q.T()} idx=${fw()?.index}`);
                    await q.guard('fire warrior');
                    if (wornCount(ITEM.arrow) < 2 || !worn(ITEM.arrow)) {
                        if (!ground(ITEM.arrow) && !worn(ITEM.arrow)) await q.waitUntil(() => !!ground(ITEM.arrow), 3);
                        for (let j = 0; j < 6 && ground(ITEM.arrow); j++) {
                            const g = ground(ITEM.arrow);
                            const before = q.cnt(ITEM.arrow);
                            await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: ITEM.arrow, reason: 'SDK' });
                            await q.waitUntil(() => q.cnt(ITEM.arrow) > before || !ground(ITEM.arrow), 4);
                        }
                        if (q.has(ITEM.arrow)) await wear(ITEM.arrow);
                        if (!worn(ITEM.arrow)) await q.fail('out of ice arrows');
                    }
                    const n = fw();
                    if (!n) break;
                    const engaged = !!(q.pos() as any)?.combat?.inCombat && (q.pos() as any)?.combat?.targetIndex === n.index;
                    if (!engaged) {
                        if (n.distance > 7) await walkPath(await sessionWalker(q.s as any), [{ x: n.x, z: n.z, tol: 6 }], { maxTicks: 15 });
                        await q.attack(fw() ?? n);
                    }
                    await q.waitUntil(() => !fw(), 6);
                }
                if (fw()) await q.fail('fire warrior alive');
            } finally {
                fwMagic?.release();
            }
            await prayer(false);
            await q.waitTicks(2);
        }
        if (!through()) await q.fail('fire warrior door shut');
        q.milestone(40);
    }
    if (from('teleport')) {
        // A resume at 40-60 stands at the trap-lever door; the Fire Warrior's door opens from 40 (ikov_dungeon.rs2:177-180).
        if (!from('warrior')) {
            await door('trap lever door', TRAP_DOOR, () => z() >= 9858);
            await q.walk('to warrior door', [{ x: FW_DOOR.x, z: FW_DOOR.z - 1, tol: 0 }]);
        }
        if (z() < 9871) await door('warrior door', FW_DOOR, () => z() >= 9871);
        else await closeDlg();
        // 9. Winelda: "Yes I do!" (50); the 20 roots (60) and her teleport over the lava (winelda.rs2:1-71). At 50 she
        // takes the roots at the first talk, and from 60 she teleports again for nothing (winelda.rs2:3-12,36-39).
        if (from('winelda')) await q.talk('winelda', /^winelda$/i, [/^yes i do/i], () => q.sawText(/get winelda 20 limpwurt roots/i), WINELDA, 60);
        // Her teleport lands at 2664,9876 east of the lava (x >= 2660 is reached no other way); proof attempt 2 waited
        // for that exact tile, missed it by a step and walked back toward her.
        // winelda.rs2:42-57: @ikov_winelda_teleport runs if_close + p_delay(0/2/3) (8t) before p_teleport(2664, 9876).
        await q.talk(
            'winelda roots',
            /^winelda$/i,
            [],
            () => x() >= 2660,
            WINELDA,
            60,
            false,
            undefined,
            undefined,
            () => q.sawText(/hold on tight|helps those that helps poor winelda/i) && x() < 2660,
        );
        q.milestone(60);
        // 10. A guardian (no Lucien pendant worn): the Mahjarrat, Lucien, "it's time for my yearly bath", "Ok! I'll
        // help!" gives the pendant of Armadyl (70, guardian_of_armadyl.rs2:20-27,61-119). The secret door leads to them.
        await remove(ITEM.pendantL);
        await q.walk('to secret door', [{ x: SECRET.x, z: SECRET.z - 1, tol: 0 }]);
        await door('secret door', SECRET, () => z() >= 9893);
        await q.talk('guardian', /^guardian of armadyl$/i, [/what are your kind/i, /who are the mahjarrat/i, /did you say lucien/i, /yearly bath/i, /ok! i'll help/i], () => q.has(ITEM.pendantA), { x: 2640, z: 9900 }, 80);
        q.milestone(70);
    }
    // 11. Varrock Teleport; Lucien north of Varrock dies to a player wearing the pendant of Armadyl
    // (quest_ikov.rs2:19-35, lucien.rs2:108-122). A resume at 70 starts here from the start tile; a lost pendant
    // comes again only from a guardian in the temple (guardian_of_armadyl.rs2:2-10).
    if (!q.has(ITEM.pendantA) && !worn(ITEM.pendantA)) await q.fail('no pendant of Armadyl');
    await q.teleport('varrock teleport', 'magic:varrock_teleport', 3213, 3424);
    await wear(ITEM.pendantA);
    // The ice arrows are spent on the Fire Warrior; Lucien (level 14) dies to fists (trial 6: "no ammo left").
    for (const id of ITEM.bows) await remove(id);
    await q.strengthStyle('lucien');
    const inHouse = () => x() >= 3172 && x() <= 3181 && z() >= 3474 && z() <= 3480;
    if (!inHouse()) {
        await q.walk('to lucien door', [{ x: LUCIEN_DOOR.x, z: LUCIEN_DOOR.z + 1, tol: 0 }]);
        await q.step('lucien door', () => q.opLoc(q.findLoc((l: any) => l.id === LUCIEN_DOOR.id && l.x === LUCIEN_DOOR.x && l.z === LUCIEN_DOOR.z) ?? LUCIEN_DOOR, 1), () => inHouse(), 8, 4);
    }
    for (let k = 0; k < 30 && !questDone; k++) {
        await q.guard('lucien');
        await closeDlg();
        const n = q.npc(/^lucien$/i);
        if (!n) { await q.walk('lucien approach', [{ x: LUCIEN2.x, z: LUCIEN2.z, tol: 4 }]); continue; }
        if (!inHouse() && n.reachable !== true) {
            await q.walk('to lucien door', [{ x: LUCIEN_DOOR.x, z: LUCIEN_DOOR.z + 1, tol: 0 }]);
            await q.step('lucien door', () => q.opLoc(q.findLoc((l: any) => l.id === LUCIEN_DOOR.id && l.x === LUCIEN_DOOR.x && l.z === LUCIEN_DOOR.z) ?? LUCIEN_DOOR, 1), () => inHouse(), 8, 4);
        }
        const cur = q.npc(/^lucien$/i) ?? n;
        const engaged = !!(q.pos() as any)?.combat?.inCombat && (q.pos() as any)?.combat?.targetIndex === cur.index;
        if (!engaged) {
            if (cur.distance > 2) await walkPath(await sessionWalker(q.s as any), [{ x: cur.x, z: cur.z, tol: 2 }], { maxTicks: 10 });
            await q.attack(q.npc(/^lucien$/i) ?? cur);
        }
        await q.waitUntil(() => questDone || !q.npc(/^lucien$/i), 8);
    }
    await q.converse([], () => questDone, 20);
    await q.waitUntil(() => questDone, 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
