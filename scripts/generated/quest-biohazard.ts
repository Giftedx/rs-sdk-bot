// Biohazard from preset quest_biohazard (in Elena's house, East Ardougne; every skill 99; Plague City done, %elenaquest
// 30 for the Ardougne teleport; priest gown and robe, runes for two Ardougne teleports from a helper). Reward: 3 QP,
// 1,250 Thieving XP before 25x (quests/quest_biohazard/scripts/quest_biohazard.rs2:157-162).
// Varp %biohazard (68, quest_biohazard.constant): 1 Elena, 2 Jerico, 3 birdfeed on the watch tower, 4 the pigeons,
// 5 Omart's rope ladder, 6 the rotten apple in the mourners' stew, 7 the distillator, 10 Elena (vials and sample),
// 12 the chemist (touch paper), 14 Guidor, 15 Elena, then King Lathas queues the completion.
// Server truth: areas/area_ardougne_east/scripts/elena.rs2, quests/quest_biohazard/scripts/*.rs2,
// areas/area_ardougne_west/scripts/{omart,kilron,doors,mourner}.rs2, areas/area_ardougne_east/scripts/king_lathas.rs2.
// Untradeable (quest_biohazard.obj): birdfeed, pigeons, key, distillator, the three vials, sample, touch paper,
// doctors' gown, so the bot collects them itself.
import { openQuest, retreatTeleportsFor } from './quest-lib';
import { biohazardMainland, mournerHqRoom } from '../../packages/workers/src/quest/resume';
import { biohazardMissingGowns, inGuidorsRoom } from '../../packages/workers/src/quest/sweep-needs';

const ELENA = { x: 2592, z: 3336 };
const JERICO = { x: 2612, z: 3324 };
const JERICO_CUPBOARD = { id: 2056, x: 2611, z: 3326 };    // jericoscupboardshut -> 2057 (Search)
const PIGEONS = { x: 2618, z: 3324 };                      // obj 424 at 2618,3323-3325 (maps/m40_51.jm2)
const TOWER = { id: 2067, x: 2562, z: 3301 };              // biowatchtower 2559-2563,3301-3306
const TOWER_SPOT = { x: 2562, z: 3303 };                   // inside inzone(0_39_51_63_35, 0_40_51_5_43)
const OMART = { x: 2559, z: 3266 };
const APPLE = { x: 2535, z: 3333 };                        // obj 1984 (maps/m39_52.jm2)
const CAULDRON = { id: 2043, x: 2543, z: 3332 };
const NURSE_CUPBOARD = { id: 2062, x: 2517, z: 3276 };     // bionursescupboardshut -> 2063 (Search)
const HQ_DOOR = { id: 2036, x: 2551, z: 3320 };            // mournerstewdoor, north edge; outside is south
const HQ_STAIRS = { id: 1738, x: 2542, z: 3324 };
const UP_DOOR = { id: 2034, x: 2547, z: 3325 };            // mournerstewdoorup, level 1, west edge
const GATE = { id: 2060, x: 2551, z: 3325 };               // mournerquaters_gater, level 1, east edge
const CRATE = { id: 2064, x: 2554, z: 3327 };              // mournercrateup, level 1
const KILRON = { x: 2556, z: 3266 };                       // npc 349 (maps/m39_51.jm2); his ladder lands at 2559,3267
const STAIRS_TOP = { id: 1740, x: 2543, z: 3325 };         // spiralstairstop, level 1
const CHEMIST = { x: 2934, z: 3210 };
const BOYS = { x: 2933, z: 3218 };                         // Hops 2931,3219; DeVinci 2933,3219; Chancy 2935,3219
const INN = { x: 3271, z: 3390 };
const FANCY_DRESS_DOOR = { x: 3278, z: 3397 };
const FANCY_DRESS = { x: 3281, z: 3398 };
const VGATE = { id: 2050, x: 3264, z: 3405 };                // guidorgatelclosed, west edge                          // Hops 3268,3389; Chancy 3270,3391; DeVinci 3274,3390
const GUIDOR_DOOR = { id: 2032, x: 3282, z: 3382 };        // guidordoor, east edge
const GUIDOR = { x: 3285, z: 3381 };
const LATHAS = { x: 2578, z: 3293 };                       // level 1 of Ardougne castle
const CASTLE_STAIRS = { id: 1722, x: 2571, z: 3295 };      // stairs -> stairstop 1723 (maps/m40_51.jm2)
const ITEM = { gown: 426, robe: 428, doctor: 430, feed: 422, pigeons: 424, apple: 1984, key: 423, distillator: 420,
    ethenea: 415, honey: 416, broline: 417, sample: 418, paper: 419 };

// A teleport destroys the plague sample (skill_magic/scripts/spells/teleport.rs2:94-97), so a retreat with the sample
// walks; before it, the Ardougne teleport (the quest's own exit from the HQ) comes first.
let ardyScrollLocked = false;
const q = await openQuest({ cap: 5000, burst: true, retreatTeleports: (): readonly string[] => retreatTeleportsFor('magic:ardougne_teleport', q.has(ITEM.sample) || ardyScrollLocked) });
try {
    let questDone = false;
    const off = q.s.onTick(() => {
        if (q.msgCount(/quest complete/i) > 0) questDone = true;
        if (q.msgCount(/haven't learnt how to cast/i) > 0) ardyScrollLocked = true;
    });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const atGuidor = () => inGuidorsRoom({ x: x(), z: z() });
    const sawMsg = (re: RegExp) => q.msgCount(re) > 0;
    const canArdougneTele = (): boolean => !ardyScrollLocked && q.canCast('magic:ardougne_teleport');
    const cross = async (label: string, l: { id: number; x: number; z: number }, op: RegExp, through: () => boolean): Promise<void> => {
        await q.step(label, () => { const k = q.locAt(l.x, l.z) ?? l; return q.opLoc(k, q.opIndex(k, op)); }, through, 12, 5);
        await q.converse([], () => !q.dialogOpen(), 6);
    };
    const pickup = async (label: string, id: number): Promise<void> => {
        for (let i = 0; i < 24 && !q.has(id); i++) {
            await q.guard(label);
            // The next pile on each try: in a proof run the nearest pigeon cage got "I can't reach that!" twice.
            const gs = (q.st()?.groundItems ?? []).filter((x: any) => x.id === id).sort((a: any, b: any) => a.distance - b.distance);
            const g = gs[Math.floor(i / 2) % Math.max(1, gs.length)];
            if (g && i % 2 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (!q.has(id)) await q.fail(`pickup ${label}`);
    };
    // Open, then Search; the find comes after an objbox and a chat page (quest_biohazard.rs2:15-31).
    const search = async (label: string, shut: { id: number; x: number; z: number }, got: () => boolean): Promise<void> => {
        for (let i = 0; i < 8 && !got(); i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await q.converse([], () => got() || !q.dialogOpen(), 10); continue; }
            const k = q.locAt(shut.x, shut.z) ?? shut;
            await q.opLoc(k, q.opIndex(k, /^search$|^open$/i));
            await q.waitUntil(() => got() || q.dialogOpen(), 8);
        }
        if (!got()) await q.fail(`search ${label}`);
        await q.converse([], () => !q.dialogOpen(), 6);
    };
    const wear = async (label: string, id: number): Promise<void> => {
        await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => !q.has(id), 3, 3);
    };

    // Elena's door (elenadoor2 2054 at 2592,3339, south edge) walks the bot through and shuts behind it
    // (areas/area_ardougne_east/scripts/doors.rs2:1-5); the walker stalled 150 ticks at it in two trials.
    const ELENA_DOOR = { id: 2054, x: 2592, z: 3339 };
    const outOfElena = async (label: string) => { await q.walk(`${label} to door`, [{ x: ELENA_DOOR.x, z: ELENA_DOOR.z - 1, tol: 0 }]); await cross(label, ELENA_DOOR, /^open$/i, () => z() >= ELENA_DOOR.z); };
    const intoElena = async (label: string) => {
        if (z() < ELENA_DOOR.z && x() >= 2590 && x() <= 2594 && z() >= 3334) return;
        // Walk directly inside Elena's door (2592,3338) so walkPath completes elenadoor2 (open_and_close_door2 p_delay(0))
        // instead of exiting on the door tile (2592,3339) right before cross() clicks it.
        await q.walk(`${label} to door`, [{ x: ELENA_DOOR.x, z: ELENA_DOOR.z - 1, tol: 0 }]);
        if (z() >= ELENA_DOOR.z) await cross(label, ELENA_DOOR, /^open$/i, () => z() < ELENA_DOOR.z);
    };
    // The open stairs room door of the headquarters: loc 1531 at 2547,3325, south edge (doors.rs2 open_door).
    const LEAF = { id: 1531, x: 2547, z: 3325 };
    const leafOpen = () => !!q.locAt(LEAF.x, LEAF.z)?.optionsWithIndex?.some((o: any) => /^close$/i.test(o.text));
    const hqRoom = () => mournerHqRoom({ x: x(), z: z(), level: q.lvl() });
    // An account that holds the distillator is at step 7 already (a run that stopped inside West Ardougne): steps 1
    // to 7 would talk to Elena in East Ardougne, which it cannot reach.
    // BH_FROM=<varp stage>, else the stage that the quest sweep read from a started journal (packages/workers/src/quest/
    // resume.ts biohazardJournalStage), starts at that stage from the start tile in Elena's house. Omart takes the bot
    // over the wall again at stages 4-7 (omart.rs2:6-19). At stage 7 without the distillator the crate gives another
    // (quest_biohazard.rs2:147-156), so step 7 runs again from the nurse's cupboard.
    const stageFrom = q.stageFrom('BH_FROM');
    // At 12 (resume.ts biohazardFrom) an account with the sample on the land from Rimmington to Varrock walks on from
    // where it stands; one that the sweep staged in Elena's house, or that lost the sample, goes on from 10.
    // Benches: extra:sweep-biohazard-resume-12-boys, extra:sweep-biohazard-resume-12-vials and
    // extra:sweep-biohazard-resume-12-elena.
    const onFoot12 = stageFrom === 12 && q.has(ITEM.sample) && biohazardMainland({ x: x(), z: z(), level: q.lvl() });
    const from = stageFrom === 12 && !onFoot12 ? 10 : stageFrom;
    if (!q.has(ITEM.distillator) && from <= 7) {
        if (from <= 0) {
            // 1. Elena: "I'll try to retrieve it for you." sets 1 (elena.rs2:118-134).
            await q.talk('elena 1', /^elena$/i, [/i'll try to retrieve it for you/i], () => q.sawText(/he lives next to the chapel/i), ELENA, 80);
            q.milestone(1);
        }
        if (!hqRoom()) await outOfElena('elena door out');
        if (from <= 1) {
            // 2. Jerico: 2 (jerico.rs2:34-44). His cupboard gives the birdfeed; the pigeons behind his house.
            // His house door (loc_1530 at 2610,3324, east edge, maps/m40_51.jm2): shut, the talk is rejected.
            await q.walk('to jerico', [{ x: JERICO.x, z: JERICO.z, tol: 5 }]);
            await q.openDoor('jerico door', 2610, 3324);
            await q.talk('jerico', /^jerico$/i, [], () => q.sawText(/omart is waiting for you/i), JERICO, 60);
            q.milestone(2);
        }
        if (from <= 2) {
            await search('cupboard', JERICO_CUPBOARD, () => q.has(ITEM.feed));
        }
        if (from <= 3) {
            await q.walk('to pigeons', [{ x: PIGEONS.x - 1, z: PIGEONS.z, tol: 1 }]);
            await pickup('pigeons', ITEM.pigeons);
        }
        if (from <= 3) {
            // 3-4. The birdfeed on the watch tower (3), the pigeons opened in its zone (4) (quest_biohazard.rs2:24-52).
            await q.walk('to tower', [{ x: TOWER_SPOT.x, z: TOWER_SPOT.z, tol: 2 }]);
            await q.step('birdfeed', () => q.useOnLoc(ITEM.feed, q.findLoc(l => l.id === TOWER.id && l.distance <= 8) ?? TOWER), () => !q.has(ITEM.feed), 10, 4);
            await q.step('pigeons', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.pigeons)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(ITEM.pigeons), 8, 4);
            q.milestone(4);
        }
        // 5. Omart: "Ok, lets do it." over the wall (omart.rs2:10-37, quest_biohazard.rs2:54-68).
        const ladders = () => q.msgCount(/climb up the rope ladder/i);
        // His call starts two closed-page waits of six and four ticks (omart.rs2).
        if (!hqRoom()) {
            await q.talk('omart', /^omart$/i, [/ok, lets do it/i], () => ladders() >= 1, OMART, 60, false, undefined, /Omart calls to his associate/i);
            await q.waitUntil(() => x() <= 2556, 10);
            if (x() > 2556) await q.fail('omart ladder');
            q.milestone(5);
        }
        // 6. The rotten apple in the mourners' stew (6) (quest_biohazard.rs2:70-81).
        if (from <= 5) {
            await q.walk('to apple', [{ x: APPLE.x, z: APPLE.z, tol: 1 }]);
            await pickup('apple', ITEM.apple);
            // The cauldron stands in a railed yard; the fence (mournerstewfence 2068 at 2541,3331, east edge) is climbed over
            // (general_use/scripts/fence.rs2:1-27). From outside the rail the apple gets "I can't reach that!".
            const FENCE = { id: 2068, x: 2541, z: 3331 };
            await q.walk('to fence', [{ x: FENCE.x, z: FENCE.z, tol: 0 }]);
            await cross('fence in', FENCE, /climb-over/i, () => x() > FENCE.x);
            await q.step('apple', () => q.useOnLoc(ITEM.apple, q.locAt(CAULDRON.x, CAULDRON.z) ?? CAULDRON), () => !q.has(ITEM.apple), 10, 4);
            await q.waitUntil(() => sawMsg(/quickly dissolves/i), 10);
            await cross('fence out', FENCE, /climb-over/i, () => x() <= FENCE.x);
            q.milestone(6);
        }
        // 7. The nurse's cupboard gives the doctors' gown (quest_biohazard.rs2:83-90); worn, it opens the HQ doors
        // (doors.rs2:1-13,56-66). Upstairs a sick mourner (mournerstew2) dies with the key (mourner.rs2:68-79); the key
        // opens the gate; the crate gives the distillator (7) (quest_biohazard.rs2:92-128).
        // The hut door (loc_1530 at 2519,3275, west edge, maps/m39_51.jm2); from a diagonal tile the cupboard gets
        // "I can't reach that!".
        // A login inside the headquarters (resume.ts biohazardInPlace) goes on from its room.
        if (!hqRoom()) {
            await q.walk('to nurse hut', [{ x: 2520, z: 3275, tol: 0 }]);
            await q.openDoor('nurse door', 2519, 3275);
            for (let i = 0; i < 4 && !q.near(2518, 3275, 0); i++) {
                if (i > 0) await q.openDoor(`nurse door ${i}`, 2519, 3275);
                await q.s.direct({ type: 'walkTo', x: 2518, z: 3275, running: true, reason: 'SDK' });
                await q.waitUntil(() => q.near(2518, 3275, 0), 4);
            }
            if (!q.s.sdk.getEquipment().some((e: any) => e.id === ITEM.doctor)) {
                await search('nurse cupboard', NURSE_CUPBOARD, () => q.has(ITEM.doctor));
                await wear('doctor gown', ITEM.doctor);
            }
            await q.walk('to hq', [{ x: HQ_DOOR.x, z: HQ_DOOR.z, tol: 0 }]);
            await cross('hq door', HQ_DOOR, /^open$/i, () => z() > HQ_DOOR.z);
        } else if (q.has(ITEM.doctor)) await wear('doctor gown', ITEM.doctor);
        // The stairs room door (loc_1530 at 2546,3325, east edge, maps/m39_51.jm2): shut, the stairs click gets
        // "I can't reach that!".
        // Left open by a lost login, the door walls 2547,3325 off from the hall, so it is shut first.
        if (hqRoom() === 'hall') {
            if (leafOpen() && !(x() <= 2548 && z() >= LEAF.z)) {
                await q.walk('to open stairs door', [{ x: LEAF.x, z: LEAF.z - 1, tol: 0 }]);
                await cross('stairs door shut in', LEAF, /^close$/i, () => !leafOpen());
            }
            await q.walk('to stairs door', [{ x: 2547, z: 3325, tol: 0 }]);
            await q.openDoor('stairs door', 2546, 3325);
        }
        if (q.lvl() === 0) await q.climb('hq stairs', () => q.findLoc(l => l.id === HQ_STAIRS.id && l.distance <= 15) ?? HQ_STAIRS, /climb-up|^climb$/i, () => q.lvl() === 1);
        if (hqRoom() === 'landing') {
            await q.walk('to up door', [{ x: UP_DOOR.x - 1, z: UP_DOOR.z, tol: 0 }]);
            await cross('up door', UP_DOOR, /^open$/i, () => x() >= UP_DOOR.x);
        }
        // The fight uses the account's kit (q.attackNpc): the sweep brings the strike spell's staff and runes for a
        // Magic-over-Attack account (QUEST_CASTS biohazard), or the bow and arrows for a Ranged one. A Strength 1 melee
        // account hit for about 1 and took 54 damage over 280 ticks to its death. A cast does not repeat, so the loop
        // calls again every 5 ticks.
        const preferMelee = (q.s.sdk.getSkill('Strength')?.baseLevel ?? 1) >= 40 && !q.s.sdk.getEquipment().some((e: any) => /bow/i.test(e.name ?? ''));
        for (let i = 0; i < 6 && !q.has(ITEM.key) && hqRoom() !== 'crate'; i++) {
            await q.fightReady('sick mourner');
            const m = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^mourner$/i.test(n.name) && n.combatLevel === 13).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (!m) { await q.waitTicks(2); continue; }
            const here = (): any => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.index === m.index);
            for (let k = 0; k < 12 && !q.has(ITEM.key) && here(); k++) {
                if (preferMelee) {
                    const cur = here();
                    if (cur && !q.engaged(cur)) await q.attack(cur);
                    await q.waitUntil(() => q.has(ITEM.key) || !here(), 4);
                } else {
                    await q.attackNpc(here());
                    await q.waitUntil(() => q.has(ITEM.key) || !here(), 5);
                }
            }
            await q.waitUntil(() => q.has(ITEM.key), 4);
        }
        if (hqRoom() !== 'crate') {
            if (!q.has(ITEM.key)) await q.fail('no mourner key');
            q.milestone('key');
            await q.step('gate key', () => q.useOnLoc(ITEM.key, q.locAt(GATE.x, GATE.z) ?? GATE), () => x() > GATE.x, 12, 5);
        }
        await q.step('crate', () => q.opLoc(q.locAt(CRATE.x, CRATE.z) ?? CRATE, 1), () => q.has(ITEM.distillator), 12, 4);
    }
    q.milestone(7);
    // Out of West Ardougne. With its runes: the Ardougne teleport from the HQ (East Ardougne, 2661,3301; skillmagic
    // dbrow tele_coord 0_41_51_37_37). In two trials the walk out stalled in the stairs room (92 and 272 ticks) with
    // five mourners round the door, so the teleport is the first choice.
    // With no runes for it: the city doors stay shut until the quest is complete (doors.rs2:25-27) and no walk crosses
    // the wall, so q.teleport's far walk has no route. The bot leaves the HQ on foot and Kilron's rope ladder puts it
    // at 2559,3267 (kilron.rs2:1-12, "Yes I do.").
    // A failure on this exit leaves the account inside the shut West Ardougne wall with no walker route out, so each
    // label names the stranding: the brain classifies the failure as location_stranded and holds the account for
    // recovery instead of sending it on jobs it cannot reach.
    const STRANDED = ' (location stranded in West Ardougne)';
    const outByKilron = async (): Promise<void> => {
        if (q.lvl() === 1) {
            // From the inside the key gate opens with no key (quest_biohazard.rs2:134-145); the worn doctors' gown
            // passes the up door (doors.rs2:1-6).
            if (x() > GATE.x) {
                await q.walk(`to gate out${STRANDED}`, [{ x: GATE.x + 1, z: GATE.z, tol: 0 }]);
                await cross(`gate out${STRANDED}`, GATE, /^open$/i, () => x() <= GATE.x);
            }
            await q.walk(`to up door out${STRANDED}`, [{ x: UP_DOOR.x, z: UP_DOOR.z, tol: 0 }]);
            await cross(`up door out${STRANDED}`, UP_DOOR, /^open$/i, () => x() < UP_DOOR.x);
            await q.climb(`hq stairs down${STRANDED}`, () => q.findLoc(l => l.id === STAIRS_TOP.id && l.distance <= 15) ?? STAIRS_TOP, /climb-down|^climb$/i, () => q.lvl() === 0);
        }
        // The stairs room door (loc_1530 at 2546,3325, east edge), then the HQ door from the inside, which opens with
        // no condition (doors.rs2:8-10).
        if (x() <= 2546) {
            await q.walk(`to stairs door out${STRANDED}`, [{ x: 2546, z: 3325, tol: 0 }]);
            await q.openDoor(`stairs door out${STRANDED}`, 2546, 3325);
        }
        // The open door (loc 1531 at 2547,3325, south edge, doors.rs2 open_door) and the chair at 2548,3325 wall the
        // doorway tile off from the HQ: every walk on from it is client_rejected. It is shut from the doorway tile.
        if (x() <= 2548 && z() >= 3325 && z() <= 3326) {
            if (x() <= 2546) await q.walk(`to stairs doorway out${STRANDED}`, [{ x: LEAF.x, z: LEAF.z, tol: 0 }]);
            if (leafOpen()) await cross(`stairs door shut${STRANDED}`, LEAF, /^close$/i, () => !leafOpen());
        }
        await q.walk(`to hq door out${STRANDED}`, [{ x: HQ_DOOR.x, z: HQ_DOOR.z + 1, tol: 0 }]);
        await cross(`hq door out${STRANDED}`, HQ_DOOR, /^open$/i, () => z() <= HQ_DOOR.z);
        await q.walk(`to kilron${STRANDED}`, [{ x: KILRON.x, z: KILRON.z + 2, tol: 2 }]);
        await q.talk(`kilron${STRANDED}`, /^kilron$/i, [/yes i do/i], () => x() >= 2559, KILRON, 60);
        await q.waitUntil(() => x() >= 2559, 10);
        if (x() < 2559) await q.fail(`kilron ladder${STRANDED}`);
        await q.converse([], () => !q.dialogOpen(), 6);
        console.log(`QUEST_EXIT ${JSON.stringify({ label: 'kilron ladder', at: { x: x(), z: z(), level: q.lvl() } })}`);
    };
    // West Ardougne is west of the wall at x 2558. An account east of it is out already.
    if (x() <= 2557) {
        if (canArdougneTele()) await q.teleport('ardougne teleport 1', 'magic:ardougne_teleport', 2661, 3301, { noWalkFallback: true });
        if (x() <= 2557) await outByKilron();
    }
    // 8. Elena: the distillator gives three vials and the sample (10) (elena.rs2:61-99).
    if (from <= 7) {
        await intoElena('elena door in');
        // Her script closes the dialog twice with p_delay(2) before it gives the items (elena.rs2:70-99); a new click in
        // that gap cancels it (a trial handed the distillator twice), so the bot clicks once and waits.
        await q.step('elena 2', () => { const e = q.npc(/^elena$/i); return e ? q.talkTo(e) : q.waitTicks(1); }, () => q.dialogOpen(), 15, 4);
        for (let i = 0; i < 80 && !(q.has(ITEM.sample) && !q.dialogOpen()); i++) {
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10);
            else await q.waitTicks(1);
        }
        if (!q.has(ITEM.sample)) await q.fail('elena: no sample');
        q.milestone(10);
    } else if (from === 10) {
        // A resume at stage 10 starts in Elena's house: she replaces a lost vial or the sample (elena.rs2:31-48), and a
        // sample that a teleport destroyed on the way here comes back.
        const kit = [ITEM.sample, ITEM.honey, ITEM.broline, ITEM.ethenea];
        await q.talk('elena replace', /^elena$/i, [/lost some of the stuff/i], () => kit.every((id) => q.has(id)), ELENA, 60);
    }
    // 9. The walk to Rimmington: a teleport destroys the plague sample (skill_magic/scripts/spells/teleport.rs2:94-97),
    // and the chemist and Guidor both need it (chemist.rs2:52-54, guidor.rs2:47-50). The chemist's door (loc_1533 at
    // 2932,3213, north edge, maps/m45_50.jm2); "It's ok, I'm Elena's friend.", "I just need some touch paper for a guy
    // called Guidor." (12, chemist.rs2:50-62,76-91). The errand boys: Hops the broline, Chancy the honey, DeVinci the
    // ethenea (hops.rs2, chancy.rs2:32-43, devinci.rs2:21-33).
    // Ships keep the sample (p_telejump, not a teleport), and the land walk is 697 tiles with no planned path, so the bot
    // sails: Captain Barnaby to Brimhaven, a walk to Musa Point, the customs officer there to Port Sarim (the officer at
    // Brimhaven sails back to Ardougne, customs_officer.rs2:81-85), then 98 tiles. Route from rs-stun-toolkit `q-biohazard.ts`
    // (MIT, research/stun-toolkit-LICENSE.txt).
    const disembark = async (label: string) => {
        for (let i = 0; i < 6 && q.lvl() !== 0; i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await q.converse([], () => !q.dialogOpen(), 4); continue; }
            const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
            if (!plank) { await q.waitTicks(2); continue; }
            await q.opLoc(plank, q.opIndex(plank, /cross/i));
            await q.waitUntil(() => q.lvl() === 0, 10);
        }
        if (q.lvl() !== 0) await q.fail(label);
    };
    if (from <= 10) {
        await outOfElena('elena door out 2');
        await q.walk('to barnaby', [{ x: 2679, z: 3275, tol: 3 }]);
        await q.talk('barnaby', /^captain barnaby$/i, [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), { x: 2679, z: 3275 }, 60, true);
        await q.converse([], () => !q.dialogOpen(), 10);
        await disembark('brimhaven gangplank');
        await q.walk('to musa customs', [{ x: 2953, z: 3148, tol: 3 }]);
        await q.talk('customs', /^customs officer$/i, [/can i journey on this ship/i, /search away, i have nothing to hide/i, /^ok\.?$/i], () => q.lvl() === 1 && q.near(3032, 3217, 8), { x: 2954, z: 3147 }, 80, true);
        await q.converse([], () => !q.dialogOpen(), 10);
        await disembark('sarim gangplank');
        q.milestone('sarim');
        await q.walk('to rimmington', [{ x: 2932, z: 3214, tol: 1 }]);
        // At 12 (a resume from 10) the touch paper is held already.
        if (!q.has(ITEM.paper)) {
            await q.openDoor('chemist door', 2932, 3213);
            await q.talk('chemist', /^chemist$/i, [/i'm elena's friend/i, /touch paper for a guy called guidor/i], () => q.has(ITEM.paper), CHEMIST, 120);
        }
        q.milestone(12);
    }
    if (from <= 12) {
        // A boy who holds his vial already (a resume at 12) keeps it and says so (hops.rs2:6-9, chancy.rs2:7-10,
        // devinci.rs2:8-11); the Varrock gate guard takes the spare. East of the gate a pack vial is a spare.
        const give = async (label: string, re: RegExp, opt: RegExp, item: number, kept: RegExp): Promise<void> => {
            if (x() < VGATE.x) await q.talk(label, re, [opt], () => !q.has(item) || q.sawText(kept), BOYS, 60);
        };
        await give('hops', /^hops$/i, /vial of sulphuric broline/i, ITEM.broline, /i'd better get going/i);
        await give('chancy', /^chancy$/i, /vial of liquid honey/i, ITEM.honey, /i'm not taking two/i);
        await give('devinci', /^devinci$/i, /vial of ethenea/i, ITEM.ethenea, /contemplating the sublime/i);
        q.milestone('errands');
        // 10. The walk to Varrock (the sample again); the three vials back at the Dancing Donkey Inn; the priest gown and
        // robe worn open Guidor's door (quest_biohazard.rs2:1-15); Guidor (14, guidor.rs2:15-72).
        // The inn is outside the east gate (guidorgatelclosed 2050 at 3264,3405, west edge); the walk reaches it only
        // through the gate, and the gate guard searches the bot first (areas/area_varrock/scripts/east_gate.rs2:9-37).
        // In a trial the walker clicked the gate again after the search and went back in, three times, to the tick cap;
        // the bot clicks it once and waits.
        if (x() < VGATE.x) await q.walk('to varrock gate', [{ x: VGATE.x - 1, z: VGATE.z, tol: 0 }]);
        for (let i = 0; i < 3 && x() < VGATE.x; i++) {
            await q.guard('varrock gate');
            if (!q.dialogOpen()) { const g = q.locAt(VGATE.x, VGATE.z) ?? VGATE; await q.opLoc(g, q.opIndex(g, /^open$/i)); }
            for (let k = 0; k < 30 && x() < VGATE.x; k++) { await q.converse([], () => !q.dialogOpen(), 1); await q.waitTicks(1); }
        }
        if (x() < VGATE.x) await q.fail('varrock gate');
        await q.converse([], () => !q.dialogOpen(), 6);
        await q.dash('to inn', INN.x, INN.z, 3, 30);
        await q.talk('hops 2', /^hops$/i, [], () => q.has(ITEM.broline), INN, 60);
        await q.talk('chancy 2', /^chancy$/i, [], () => q.has(ITEM.honey), INN, 60);
        await q.talk('devinci 2', /^devinci$/i, [], () => q.has(ITEM.ethenea), INN, 60);
        q.milestone('vials');
        const worn = (id: number) => q.s.sdk.getEquipment().some((e: any) => e.id === id);
        const needGowns = () => biohazardMissingGowns(q.has, worn);
        if (needGowns().length > 0) {
            // The sweep stages +40 gp instead of a Varrock Thessalia + Spirit Tree pre-quest detour (sweep-needs.ts):
            // Fancy dress shop owner (3281,3398, 10 tiles NE of Dancing Donkey Inn) sells both 426 and 428 for 5 gp each
            // (extra:biohazard-gown-shop).
            if (q.shutAt(FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z)) {
                await q.walk('to fancy dress door', [{ x: FANCY_DRESS_DOOR.x, z: FANCY_DRESS_DOOR.z, tol: 1 }]);
                await q.openDoor('fancy dress door', FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z);
            }
            await q.walk('to fancy dress', [{ x: FANCY_DRESS.x, z: FANCY_DRESS.z, tol: 2 }]);
            for (let i = 0; i < 3 && needGowns().length > 0; i++) {
                await q.guard('fancy dress shop');
                if (q.shutAt(FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z)) await q.openDoor('fancy dress door retry', FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z);
                const shop = await q.s.bot.openShop(/^fancy dress shop owner$/i);
                if (!shop.success) { await q.waitTicks(2); continue; }
                await q.waitUntil(() => (q.st()?.shop?.shopItems?.length ?? 0) > 0, 6);
                for (const id of needGowns()) {
                    // Both 426 and 428 share display name "Priest gown", so match strictly by item id.
                    const match = ((q.st()?.shop?.shopItems ?? []) as any[]).find((si: any) => si.id === id && si.count > 0);
                    if (match) {
                        await q.s.bot.buyFromShop(match, 1);
                        await q.waitUntil(() => q.has(id), 6);
                    }
                }
                await q.s.bot.closeShop();
            }
            if (needGowns().length > 0) await q.fail('no priest gown or robe from fancy dress shop');
            if (q.shutAt(FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z)) await q.openDoor('fancy dress door out', FANCY_DRESS_DOOR.x, FANCY_DRESS_DOOR.z);
        }
        if (!worn(ITEM.gown)) await wear('priest gown', ITEM.gown);
        if (!worn(ITEM.robe)) await wear('priest robe', ITEM.robe);
        if (!atGuidor()) {
            await q.walk('to guidor', [{ x: GUIDOR_DOOR.x, z: GUIDOR_DOOR.z, tol: 0 }]);
            await cross('guidor door', GUIDOR_DOOR, /^open$/i, atGuidor);
        }
        await q.talk('guidor', /^guidor$/i, [/assistance in stopping a plague/i, /sent by your old pupil elena/i, /that's why elena wanted you/i], () => q.sawText(/the only question is/i), GUIDOR, 120);
        q.milestone(14);
    }
    // 11. Ardougne teleport; Elena (15, elena.rs2:18-28); King Lathas: "I don't understand..." queues the completion
    // (king_lathas.rs2:41-68).
    if (from <= 12) {
        if (canArdougneTele()) {
            await q.teleport('ardougne teleport 2', 'magic:ardougne_teleport', 2661, 3301, { noWalkFallback: true });
        }
        if (!q.near(2661, 3301, 20)) {
            if (atGuidor()) {
                await q.walk('to guidor door out', [{ x: GUIDOR_DOOR.x + 1, z: GUIDOR_DOOR.z, tol: 0 }]);
                await cross('guidor door out', GUIDOR_DOOR, /^open$/i, () => !atGuidor());
            }
            // Travel inside Elena's door (2592,3338, tol 0) so walkPath finishes elenadoor2 (open_and_close_door2 p_delay(0))
            // rather than exiting on the door tile (2592,3339) right before intoElena clicks it.
            await q.travel('ardougne travel 2', { x: 2592, z: 3338, level: 0, tol: 0 });
        }
        await intoElena('elena door in 2');
    }
    if (from <= 14) await q.talk('elena 3', /^elena$/i, [], () => q.sawText(/see the king of east ardougne/i), ELENA, 60);
    await outOfElena('elena door out 2');
    q.milestone(15);
    await q.walk('to castle stairs', [{ x: CASTLE_STAIRS.x + 1, z: CASTLE_STAIRS.z, tol: 1 }]);
    await q.climb('castle stairs', () => q.locAt(CASTLE_STAIRS.x, CASTLE_STAIRS.z) ?? CASTLE_STAIRS, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
    // His room door (loc_1536 at 2575,3293, west edge, level 1): shut, the talk is rejected.
    await q.walk('to lathas door', [{ x: 2574, z: 3293, tol: 0 }]);
    await q.openDoor('lathas door', 2575, 3293);
    await q.talk('lathas', /^king lathas$/i, [/^i don't understand/i], () => questDone, LATHAS, 120, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=3');
} catch (e) { await q.fail(String(e)); }
