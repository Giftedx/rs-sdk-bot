// Plague City from preset quest_elena (in Edmond's house, East Ardougne; every skill 99; dwellberries, 4 buckets of
// water, spade, rope, chocolate dust, bucket of milk and snape grass from a helper). Reward: 1 QP, 2,425 Mining XP
// before 25x, the Ardougne teleport scroll (quests/quest_elena/scripts/quest_elena.rs2:5-15).
// Varp %elenaquest (quest_elena.constant): 1 Edmond, 2 gas mask, 3 Edmond, 4-7 four buckets on the mud patch, 8 the
// spade (into the sewer), 9 rope on the grill, 10 Edmond pulls it, 20 Jethick (picture -> book), 21 the book to Ted at
// the door, 22 Ted, 23 Milli, 24 the plague house mourner, 25 the clerk, 26 Bravek (recipe), 27 the hangover cure,
// then the warrant, the barrel key, Elena (28), Edmond queues the completion.
// Untradeable (quest_elena configs): gas mask, picture, book, key, note, warrant, hangover cure, and chocolaty milk
// (knowledge/items.json), so the bot mixes the cure itself (skill_cooking/.../cakes/cakes.rs2:20-24,50-54,138-145).
// EL_FROM=<varp stage>, else the stage that the quest sweep read from a started journal (packages/workers/src/quest/
// resume.ts elenaJournalStage), starts at that stage from the start tile in Edmond's house. A stage in West Ardougne
// goes back in through the garden: from stage 7 the dig drops the bot into the sewer (mud_patch.rs2:13-26), and from
// stage 10 the pipe lets a worn gas mask through (sewerpipe.rs2:1-12). A run that starts in the sewer, the city, the
// plague house or the cell goes on from there (resume.ts elenaInPlace).
import { elenaPlace } from '../../packages/workers/src/quest/closed-rooms';
import { openQuest } from './quest-lib';

const EDMOND = { x: 2568, z: 3334 };
const ALRENA = { x: 2573, z: 3333 };
const MUD = { id: 2531, x: 2566, z: 3332 };                // plaguemudpatch1/2 at 2566,3331-3333
const PIPE = { id: 2541, x: 2530, z: 9701 };               // plaguesewerpipe (sewer)
const SEWER_EDMOND = { x: 2535, z: 9719 };
const JETHICK = { x: 2540, z: 3305 };
const REHNISON_DOOR = { x: 2531, z: 3328 };                // rehnisondoorshut 2537, north edge
const TED = { x: 2531, z: 3331 };
const STAIRS = { id: 2539, x: 2527, z: 3332 };             // rehnisonstairs -> 1_39_52_31_3
const STAIRS_TOP = { id: 2540, x: 2527, z: 3332 };         // rehnisonstairstop (m39_52 1 31 4) -> 0_39_52_31_3
const MILLI = { x: 2531, z: 3330 };
const PLAGUE_DOOR = { id: 2535, x: 2533, z: 3272 };        // loc_2535, south edge; the mourners stand north
const CLERK = { x: 2528, z: 3317 };
const BRAVEK_DOOR = { x: 2530, z: 3314 };                  // bravekdoorshut 2528
const BRAVEK = { x: 2536, z: 3314 };
const BARREL = { id: 2530, x: 2534, z: 3268 };             // plaguekeybarrel
const DOWN = { id: 2522, x: 2536, z: 3268 };               // plaguehousestairsdown -> 0_39_151_41_6
const UP = { x: 2537, z: 9670 };
const GATE = { id: 2526, x: 2539, z: 9672 };               // elenagateshut, east edge
const ELENA = { x: 2541, z: 9672 };
const MANHOLE = { x: 2529, z: 3303 };                      // plaguemanholeclosed/open 2543/2544
const MUD_PILE = { id: 2533, x: 2561, z: 9738 };           // back to the garden 0_40_52_6_3
const ITEM = { berries: 2126, water: 1929, spade: 952, rope: 954, dust: 1975, milk: 1927, snape: 231, choc: 1977, cure: 1504,
    mask: 1506, picture: 1510, book: 1509, note: 1508, warrant: 1503, key: 1507 };
// Alrena's cupboard at 2574,3334 (maps/m40_52.jm2, forceapproach east), shut and open.
const CUPBOARD = { shut: 2524, open: 2525, x: 2574, z: 3334 };
const EDMOND1_PLAN = ['R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 2472, 'R', 'R', 'R', 'R', 'R'] as const;
const ALRENA_PLAN = ['R', 'R', 'R', 'R'] as const;
const EDMOND2_PLAN = ['R', 'R', 'R'] as const;
const EDMOND_PULL_PLAN = ['R', 'R', 'R', 'R'] as const;
const JETHICK_PLAN = ['R', 2461, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const REHNISON_DOOR_PLAN = ['R', 'R', 'R'] as const;
const TED_PLAN = ['R', 'R', 'R'] as const;
const MILLI_PLAN = ['R', 'R', 'R', 'R'] as const;
const PLAGUE_DOOR1_PLAN = ['R', 'R', 2472, 'R', 'R', 'R', 'R', 'R'] as const;
const CLERK_PLAN = ['R', 2471, 'R', 'R', 2473, 'R', 'R'] as const;
const BRAVEK1_PLAN = ['R', 2461, 'R', 'R', 2473, 'R', 'R'] as const;
const BRAVEK2_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 2473, 'R', 'R', 'R', 'R'] as const;
const PLAGUE_DOOR2_PLAN = ['R', 'R', 'R'] as const;
const ELENA_PLAN = ['R', 'R', 'R', 'R'] as const;
const EDMOND3_PLAN = ['R', 'R'] as const;

const q = await openQuest({ cap: 3000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const edmond = /^edmond$/i;
    const inSewer = () => (q.pos()?.worldZ ?? 0) > 9000;
    const from = q.stageFrom('EL_FROM');
    const place = () => { const p = q.pos(); return p ? elenaPlace({ x: p.worldX, z: p.worldZ, level: p.level }) : undefined; };
    const maskHeld = () => q.has(ITEM.mask) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ITEM.mask);
    // A death leaves the mask on its tile, and the pipe opens only for a worn one. A run without it starts in the house.
    const noMask = from >= 2 && from <= 27 && !maskHeld();
    if (noMask && from >= 8 && place() === 'sewer') await q.step('mud pile for the mask', () => q.opLoc(q.locAt(MUD_PILE.x, MUD_PILE.z) ?? MUD_PILE, 1), () => !inSewer(), 10, 4);
    const start = from >= 8 ? place() : undefined;
    const maskRun = noMask && !start;

    // 1. Edmond: "What's happened to her?", "Can I help find her?" sets 1 (edmond.rs2:2-8,52-66).
    // Edmond wanders between the garden and the house (door loc_1530 at 2570,3333): with the door shut the talk is
    // rejected (opRejectedCount), so the door is opened before each Edmond talk.
    if (from <= 0) {
        await q.openDoor('house door 0', 2570, 3333);
        await q.talk('edmond 1', edmond, [/what's happened to her/i, /can i help find her/i], () => q.sawText(/mcgrubor's wood to the north/i), EDMOND, 60, true, EDMOND1_PLAN);
        q.milestone(1);
    }
    // The picture on the table (obj 1510) in the house east of the garden, behind the door loc_1530 at 2570,3333
    // and the inner door loc_1530 at 2574,3333 (maps/m40_52.jm2): with a door shut the pickup gets "I can't reach that!".
    // Jethick needs the picture at stage 10 (jethick.rs2:13-29): a resume up to stage 10 without it gets it again.
    // Jethick sets stage 20 some pages before he gives the book (jethick.rs2:18-28). A resume at 20 without the book shows him
    // the picture again: the Rehnison door opens at stage 20 only for the book (doors.rs2:102-117).
    const noBook = from === 20 && !q.has(ITEM.book);
    const pictureRun = from <= 1 || ((from <= 10 || noBook) && !q.has(ITEM.picture));
    if (pictureRun || maskRun) {
        await q.openDoor('house door', 2570, 3333);
        await q.walk('to inner door', [{ x: 2573, z: 3333, tol: 0 }]);
        await q.openDoor('inner door', 2574, 3333);
    }
    if (pictureRun) {
        await q.step('picture', () => {
            const g = (q.st()?.groundItems ?? []).find((x: any) => x.id === ITEM.picture);
            return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1);
        }, () => q.has(ITEM.picture), 10, 4);
    }
    // 2. Alrena makes the gas mask from the dwellberries: 2 (alrena.rs2:9-29; p_delay(2)+p_delay(2) after crushing).
    if (from <= 1) {
        await q.talk('alrena', /^alrena$/i, [], () => q.has(ITEM.mask), ALRENA, 60, true, ALRENA_PLAN, /crushes the berries/i);
        q.milestone(2);
    }
    // The cupboard gives another mask from stage 2 on, to an account that owns none (cupboard.rs2 elena_search_cupboard).
    if (maskRun) {
        const cupboard = (id: number) => q.findLoc(l => l.id === id && l.x === CUPBOARD.x && l.z === CUPBOARD.z);
        await q.step('gas mask from the cupboard', () => {
            const open = cupboard(CUPBOARD.open);
            return q.opLoc(open ?? { id: CUPBOARD.shut, x: CUPBOARD.x, z: CUPBOARD.z }, 1);
        }, maskHeld, 6, 6);
        await q.converse([], () => !q.dialogOpen(), 6);
    }
    // 3. Edmond: 3 (edmond.rs2:18-22).
    if (pictureRun || maskRun) {
        await q.openDoor('inner door out', 2574, 3333);
        await q.openDoor('house door out', 2570, 3333);
    }
    if (from <= 2) await q.talk('edmond 2', edmond, [], () => q.sawText(/pour on some buckets of water/i), EDMOND, 40, true, EDMOND2_PLAN);
    // 4. Four buckets on the mud patch (4-7), the spade: into the sewer (8) (mud_patch.rs2:1-46). A resume from stages
    // 4-6 has all four buckets: the pour that makes the soil soft enough ends the loop, and a later pour does nothing
    // (mud_patch.rs2:35-46).
    const soft = () => q.sawText(/soft enough to dig into|soil is soft enough already/i);
    for (let i = 0; i < 16 && from <= 6 && q.has(ITEM.water) && !soft(); i++) {
        await q.guard('buckets');
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        const n = q.cnt(ITEM.water);
        await q.useOnLoc(ITEM.water, q.findLoc(l => (l.id === 2531 || l.id === 2532) && l.distance <= 10) ?? MUD);
        // Edmond can end the talk inside the house while its door is shut: the click has no route to the garden then. The
        // walk opens the door.
        if (!(await q.waitUntil(() => q.cnt(ITEM.water) < n, 4)) && !soft()) await q.walk('to garden', [{ x: MUD.x + 1, z: MUD.z, tol: 1 }]);
    }
    if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    q.milestone(7);
    if (from <= 27 && (!start || start === 'sewer')) {
        if (!start) await q.step('dig', () => q.useOnLoc(ITEM.spade, q.findLoc(l => (l.id === 2531 || l.id === 2532) && l.distance <= 10) ?? MUD), inSewer, 10, 4);
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        q.milestone(8);
        // 5. The rope on the grill (9), Edmond pulls (10) (sewerpipe.rs2:24-34, edmond.rs2:26-32).
        await q.walk('to pipe', [{ x: PIPE.x, z: PIPE.z + 2, tol: 1 }]);
        if (from <= 8) {
            await q.step('rope', () => q.useOnLoc(ITEM.rope, q.locAt(PIPE.x, PIPE.z) ?? PIPE), () => !q.has(ITEM.rope), 10, 4);
            if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        if (from <= 9) await q.talk('edmond pull', edmond, [], () => q.sawText(/always wear the gasmask/i) && !q.dialogOpen(), SEWER_EDMOND, 40, true, EDMOND_PULL_PLAN);
        q.milestone(10);
        // 6. The gas mask worn, through the pipe to West Ardougne (sewerpipe.rs2:1-12,36-48).
        const e = await q.s.bot.equipItem(/^gas mask$/i);
        if (!e.success) console.log(`WARN mask ${e.message}`);
        await q.step('pipe', () => q.opLoc(q.locAt(PIPE.x, PIPE.z) ?? PIPE, 1), () => !inSewer(), 15, 4);
        q.milestone('west');
    }
    if (from <= 27) {
        // 7. Jethick: the picture gives the book (20) (jethick.rs2:1-25).
        if (from <= 10 || noBook) {
            await q.talk('jethick', /^jethick$/i, [/looking for a woman from east ardougne/i], () => q.has(ITEM.book), JETHICK, 60, true, JETHICK_PLAN);
            q.milestone(20);
        }
        // 8. The Rehnison door with Ted inside takes the book (21, doors.rs2:97-117); Ted (22); Milli upstairs (23)
        // (rehnisons.rs2).
        if (from <= 22) {
            if (place() !== 'rehnison') await q.walk('to rehnisons', [{ x: REHNISON_DOOR.x, z: REHNISON_DOOR.z, tol: 0 }]);
            // The door does nothing unless Ted is within 7 tiles of the player (doors.rs2:101-103), and the book goes only after
            // the dialogue pages (:104-114): a second click would close them, so each try answers the pages first.
            for (let i = 0; i < 15 && q.has(ITEM.book); i++) {
                await q.guard('rehnison door');
                if (i > 0) q.stats.retries++;
                await q.opLoc(q.findLoc(l => l.x === REHNISON_DOOR.x && l.z === REHNISON_DOOR.z && /door/i.test(l.name)) ?? { id: 2537, ...REHNISON_DOOR }, 1);
                await q.waitUntil(() => q.dialogOpen() || !q.has(ITEM.book), 6);
                await q.converse([], () => !q.has(ITEM.book) || !q.dialogOpen(), 30, true, REHNISON_DOOR_PLAN);
                if (q.has(ITEM.book)) await q.waitTicks(2);
            }
            if (q.has(ITEM.book)) await q.fail('rehnison door');
            // From stage 21 the door opens for anyone (doors.rs2:97-100): a resume from stage 21 or 22 walks in. At stage
            // 20 the book is held and the loop above went in.
            if (from >= 20) {
                const door = () => q.findLoc(l => l.x === REHNISON_DOOR.x && l.z === REHNISON_DOOR.z && /door/i.test(l.name)) ?? { id: 2537, ...REHNISON_DOOR };
                await q.step('rehnison door in', () => q.opLoc(door(), 1), () => (q.pos()?.worldZ ?? 0) > REHNISON_DOOR.z, 8, 5);
            }
            if (from <= 21) await q.climb('stairs down to ted', () => q.locAt(STAIRS_TOP.x, STAIRS_TOP.z), /walk-down|climb|down/i, () => q.lvl() === 0);
            if (from <= 21) await q.talk('ted', /^(ted|martha) rehnison$/i, [], () => q.sawText(/milli is upstairs/i), TED, 60, true, TED_PLAN);
            await q.climb('stairs up', () => q.locAt(STAIRS.x, STAIRS.z), /walk-up|climb|up/i, () => q.lvl() === 1);
            await q.talk('milli', /^milli rehnison$/i, [], () => q.sawText(/which building|mossy windowless/i), MILLI, 60, true, MILLI_PLAN);
            q.milestone(23);
        }
        if (place() === 'rehnison') {
            // Milli can wander to the east end of the upper room (up to ~6 tiles from STAIRS_TOP); match the top staircase
            // directly within room range rather than stopping at distance <= 5.
            await q.climb('stairs down', () => q.locAt(STAIRS_TOP.x, STAIRS_TOP.z) ?? q.findLoc(l => l.id === STAIRS_TOP.id || (/stair/i.test(l.name) && l.distance <= 12)), /walk-down|climb|down/i, () => q.lvl() === 0);
            // The door shuts behind the bot; from the book stage on it opens for anyone (doors.rs2:97-100).
            await q.walk('to rehnison door', [{ x: REHNISON_DOOR.x, z: REHNISON_DOOR.z + 1, tol: 0 }]);
            await q.step('rehnison door out', () => q.opLoc(q.findLoc(l => l.x === REHNISON_DOOR.x && l.z === REHNISON_DOOR.z && /door/i.test(l.name)) ?? { id: 2537, ...REHNISON_DOOR }, 1),
                () => (q.pos()?.worldZ ?? 9999) <= REHNISON_DOOR.z, 8, 5);
        }
        // 9. The plague house door with a mourner near: "I fear not a mere plague." (24, doors.rs2:11-19,51-67).
        if (from <= 23) {
            await q.walk('to plague house', [{ x: PLAGUE_DOOR.x, z: PLAGUE_DOOR.z + 1, tol: 1 }]);
            await q.step('plague door 1', () => q.opLoc(q.locAt(PLAGUE_DOOR.x, PLAGUE_DOOR.z) ?? PLAGUE_DOOR, 1), () => q.dialogOpen(), 10, 4);
            await q.converse([/i fear not a mere plague/i], () => q.sawText(/get your hopes up/i), 40, true, PLAGUE_DOOR1_PLAN);
            q.milestone(24);
        }
        // Mix the hangover cure beforehand (make_hangover_cure has no quest-varp check) so Bravek 1 -> 2 runs straight.
        if (q.has(ITEM.dust) && q.has(ITEM.milk) && !q.has(ITEM.choc) && !q.has(ITEM.cure)) {
            await q.step('choc milk', () => q.useOnItem(ITEM.dust, ITEM.milk), () => q.has(ITEM.choc), 6, 3);
        }
        if (q.has(ITEM.snape) && q.has(ITEM.choc) && !q.has(ITEM.cure)) {
            await q.step('cure', () => q.useOnItem(ITEM.snape, ITEM.choc), () => q.has(ITEM.cure), 6, 3);
        }
        // 10. The clerk: "I need permission to enter a plague house.", "This is urgent though!" (25, clerk.rs2:1-60);
        // Bravek: "This is really important though!", "Do you know what is in the cure?" (26, bravek.rs2).
        // Bravek must be within 7 tiles of the player when the clerk's "really needs to" page is continued (clerk.rs2:48-55).
        // The journal shows stages 24 and 25 with one line; at 25 the clerk says only "Bravek will see you now"
        // (clerk.rs2:6,57-59), and that ends the clerk part too.
        const clerkDone = () => q.sawText(/if they keep it short|will see you now/i);
        const bravekNear = () => { const b = q.npc(/^bravek$/i); return !!b && q.cheb(b.x, b.z) <= 6; };
        const callPage = () => { const d: any = q.s.sdk.getDialog(); return !!d?.isOpen && /really needs to/i.test([d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ')); };
        for (let tryN = 0; tryN < 4 && from <= 25 && !clerkDone(); tryN++) {
            await q.walk('clerk stand', [{ x: 2529, z: 3317, tol: 0 }]);
            await q.talk('clerk', /^clerk$/i, [/need permission to enter a plague house/i, /this is urgent though/i], () => callPage() || clerkDone(), CLERK, 60, true, CLERK_PLAN);
            if (clerkDone()) break;
            await q.waitUntil(bravekNear, 150);
            await q.converse([], () => q.sawText(/if they keep it short/i), 20, true, ['R']);
        }
        if (from <= 25 && !clerkDone()) await q.fail('clerk');
        q.milestone(25);
        // Bravek's door is out of sight from the pipe exit: a resume from stage 26 walks to the clerk first.
        if (from === 26) await q.walk('clerk stand', [{ x: 2529, z: 3317, tol: 0 }]);
        if (from <= 26) await q.openDoor('bravek door', BRAVEK_DOOR.x, BRAVEK_DOOR.z);
        if (from <= 25) {
            await q.talk('bravek 1', /^bravek$/i, [/this is really important though/i, /do you know what is in the cure/i], () => q.has(ITEM.note), BRAVEK, 60, true, BRAVEK1_PLAN);
            q.milestone(26);
        }
        // 11. Give the pre-mixed hangover cure to Bravek (27) for the warrant (bravek.rs2).
        if (from <= 26) {
            if (!q.has(ITEM.cure)) {
                if (!q.has(ITEM.choc)) await q.step('choc milk', () => q.useOnItem(ITEM.dust, ITEM.milk), () => q.has(ITEM.choc), 6, 3);
                await q.step('cure', () => q.useOnItem(ITEM.snape, ITEM.choc), () => q.has(ITEM.cure), 6, 3);
            }
            await q.talk('bravek 2', /^bravek$/i, [/they won't listen to me/i], () => q.has(ITEM.warrant), BRAVEK, 80, true, BRAVEK2_PLAN);
            q.milestone(27);
        }
        // 12. The warrant opens the plague house door; the barrel gives the key; the stairs down; the key opens Elena's
        // door; Elena (28) (plaguehouse.rs2, elena.rs2).
        if (from <= 26 || start === 'city') await q.openDoor('bravek door out', BRAVEK_DOOR.x, BRAVEK_DOOR.z);
        const inHouse = () => place() === 'plague house' || inSewer();
        if (!inHouse()) await q.walk('to plague house 2', [{ x: PLAGUE_DOOR.x, z: PLAGUE_DOOR.z + 1, tol: 1 }]);
        // With the warrant the mourner talks for 3 pages, then the door lets the bot in (doors.rs2:23-50).
        for (let i = 0; i < 3 && !inHouse(); i++) {
            await q.guard('plague door 2');
            await q.opLoc(q.locAt(PLAGUE_DOOR.x, PLAGUE_DOOR.z) ?? PLAGUE_DOOR, 1);
            await q.waitUntil(() => q.dialogOpen() || inHouse(), 8);
            await q.converse([], inHouse, 30, true, PLAGUE_DOOR2_PLAN);
        }
        if (!inHouse()) await q.fail('plague door 2');
        if (!inSewer()) await q.step('barrel', () => q.opLoc(q.locAt(BARREL.x, BARREL.z) ?? BARREL, 1), () => q.has(ITEM.key), 10, 4);
        await q.step('cellar', () => q.opLoc(q.locAt(DOWN.x, DOWN.z) ?? DOWN, 1), inSewer, 10, 4);
        await q.step('elena gate', () => q.opLoc(q.locAt(GATE.x, GATE.z) ?? GATE, 1), () => (q.pos()?.worldX ?? 0) > GATE.x, 10, 4);
        // Elena's last page comes after the progress set (elena.rs2:8-9). Any text matched sooner: the seen pages keep
        // Bravek's, so the step returned without a talk and Edmond never queued the completion (route run 47667446078).
        await q.talk('elena', /^elena$/i, [], () => q.sawText(/go and see my father/i), ELENA, 60, true, ELENA_PLAN);
        q.milestone(28);
    }
    if (from <= 27 || start) {
        // 13. Back: the gate, the stairs up, the manhole into the sewer, the mud pile to the garden, Edmond queues the
        // completion (edmond.rs2:37-40, manhole.rs2:1-22, mud_pile.rs2:1-5).
        if (place() === 'cell') {
            await q.step('elena gate out', () => q.opLoc(q.locAt(GATE.x, GATE.z) ?? GATE, 1), () => (q.pos()?.worldX ?? 9999) <= GATE.x, 10, 4);
            await q.climb('stairs up 2', () => q.findLoc(l => /stair/i.test(l.name) && l.distance <= 8), /walk-up|climb|up/i, () => !inSewer());
        }
        if (place() === 'plague house') await q.step('plague door out', () => q.opLoc(q.locAt(PLAGUE_DOOR.x, PLAGUE_DOOR.z) ?? PLAGUE_DOOR, 1), () => place() === 'city', 10, 4);
        if (!inSewer()) await q.walk('to manhole', [{ x: MANHOLE.x, z: MANHOLE.z + 1, tol: 1 }]);
        for (let i = 0; i < 6 && !inSewer(); i++) {
            await q.guard('manhole');
            const m = q.findLoc(l => (l.id === 2543 || l.id === 2544) && l.distance <= 6);
            if (m) await q.opLoc(m, 1);
            await q.waitUntil(inSewer, 6);
        }
        if (!inSewer()) await q.fail('manhole');
        await q.step('mud pile', () => q.opLoc(q.locAt(MUD_PILE.x, MUD_PILE.z) ?? MUD_PILE, 1), () => !inSewer(), 10, 4);
    }
    // A door opens only while Edmond is out of reach: a shut that came back after Edmond was in reach failed the step
    // with the talk still open to the bot (hosted run 47668336829 seed 9, "step inner door 3").
    const edmondOut = () => !q.npc(edmond) || q.npc(edmond).reachable === false;
    if (edmondOut()) await q.openDoor('house door 3', 2570, 3333);
    if (edmondOut()) await q.openDoor('inner door 3', 2574, 3333);
    await q.talk('edmond 3', edmond, [], () => questDone, EDMOND, 60, true, EDMOND3_PLAN);
    if (q.has(1505)) {
        await q.step('read ardougne scroll', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(1505)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(1505), 4, 3);
        if (q.dialogOpen()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
