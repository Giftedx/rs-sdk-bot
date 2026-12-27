// The Knight's Sword from preset quest_squire (beside the squire in Falador castle courtyard; every skill 99; a
// redberry pie, 2 iron bars, a rune pickaxe and runes for a Varrock and three Falador teleports from a helper).
// Reward: 1 QP, 12,725 Smithing XP before 25x (quests/quest_squire/scripts/quest_squire.rs2:220-224).
// Varp %squire: 0 -> 1 the squire, 2 Reldo, 3 the pie to Thurgo, 4 "special sword", 5 the squire (portrait), 6 the
// portrait to Thurgo; the blurite and 2 bars give the sword, the sword to the squire queues the completion.
// The portrait, blurite ore and sword are tradeable=no (quest_squire.obj), so the main account mines the blurite
// (Asgarnian Ice Dungeon, bluriterock 2110 at 3049,9566, maps/m47_149.jm2) and searches Sir Vyvin's cupboard
// (2_46_52_40_8, general_use/scripts/cupboards.rs2:22-30). The blurite is mined on the first Thurgo visit, so the
// second visit hands in the portrait and gets the sword.
// SQUIRE_FROM=<%squire> starts at that stage. On a started journal the quest sweep reads the stage from the journal
// (packages/workers/src/quest/resume.ts squireJournalStage). With the kit in the pack the script goes on where the account
// stands (squireInPlace): on the road, under the cliff or on a floor of the castle. Else it starts from the start tile.
// QUEST_PASSING_STOPS=1 takes three raw meats of Druidic Ritual on the way (passing-stops.ts wydinStop and ratStop).
import { getWorld } from '../../packages/core/src/bot';
import { gatherItems, type Gather } from '../../packages/core/src/gather';
import { chebyshev, chooseStandAway } from '../../packages/core/src/stand-away';
import { passingStopsOn, ratStop, wydinStop } from '../../packages/workers/src/quest/passing-stops';
import { openQuest } from './quest-lib';

const SQUIRE = { x: 2977, z: 3342 };
const RELDO = { x: 3209, z: 3495 };
const THURGO = { x: 3001, z: 3144 };
const CELLAR_DOWN = { x: 3008, z: 3150 };                  // ladder_cellar_inside_down 1759
const BLURITE = [{ x: 3049, z: 9566 }, { x: 3059, z: 9564 }, { x: 3067, z: 9581 }, { x: 3067, z: 9582 }];
const TOWER_LADDER = { x: 2994, z: 3341 };                 // ladder 1747 (level 0 -> 1)
const VYVIN_STAIRS = { x: 2984, z: 3337 };                 // stairs 1722 on level 1
const CUPBOARD = { x: 2984, z: 3336 };                     // vyvincupboardshut 2271 / vyvincupboardopen on level 2
// The cupboard is 2x1 at angle 1 with forceapproach=east, so only its south side reaches it (cupboards.loc,
// engine routefinder/Rotation.ts). The room behind the shut door is 12 tiles (sdk/collision-data.json); Vyvin spawns
// on 2983,3335 (maps/m46_52.jm2), 1 tile from the west stand tile and 2 from the east one.
const CUPBOARD_STANDS = [{ x: 2984, z: 3335 }, { x: 2985, z: 3335 }];
const VYVIN_ROOM = [
    [2981, 3334], [2981, 3335], [2981, 3336], [2982, 3334], [2982, 3335], [2982, 3336],
    [2983, 3334], [2983, 3335], [2983, 3336], [2984, 3334], [2984, 3335], [2985, 3335],
].map(([x, z]) => ({ x: x!, z: z! }));
const ITEM = {
    pie: 2325, bar: 2351, portrait: 666, sword: 667, blurite: 668,
    rawPie: 2321, shell: 2315, dough: 1953, redberries: 1951, flour: 1933, water: 1929, bucket: 1925, dish: 2313, burnt: 2329,
};
// Wydin's food store (npc 557 spawns at 3014,3204, maps/m47_50.jm2): the only redberry seller, 1 in stock and 1 more
// each 100 ticks (port_sarim.inv stock5=redberries,1,100). The walk to Thurgo passes 3007,3220.
const WYDIN = { x: 3014, z: 3205 };
// The Port Sarim range (3019,3237) stands in a house shut by a door (loc 1530 at 3014,3237, maps/m47_50.jm2). The SDK
// walk plans through it, but the client route of an item use does not: chain 50273785982 met "Cannot reach Range" on all
// six seeds and cooked at Rimmington (2970,3209) instead.
const RANGE_DOOR = { x: 3014, z: 3237 };
const WYDIN_RESTOCK_TICKS = 110;
const THURGO_RATS_Z = 3180;
const FALADOR = { x: 2965, z: 3378 };                      // the landing of the teleport
const TO_THURGO = [{ x: 3007, z: 3320, tol: 3 }, { x: 3007, z: 3220, tol: 3 }, { x: 3002, z: 3160, tol: 3 }, { x: THURGO.x + 1, z: THURGO.z + 1, tol: 2 }];

const CHEESE = 1985;
const q = await openQuest({ cap: 3000, reservedFood: passingStopsOn() ? { [ITEM.pie]: 1, [CHEESE]: 1 } : { [ITEM.pie]: 1 }, burst: true });
try {
    const FROM = q.stageFrom('SQUIRE_FROM');
    console.log(`SQUIRE_FROM ${FROM}`);
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const squire = /^squire$/i, thurgo = /^thurgo$/i;
    const underCliff = (): boolean => (q.pos()?.worldZ ?? 0) > 9000;
    // The points to Thurgo that are still south of the account, and the last one.
    const southward = (pts: typeof TO_THURGO): typeof TO_THURGO => pts.filter((p, i) => i === pts.length - 1 || p.z < (q.pos()?.worldZ ?? Infinity));
    // The Falador teleport, when it lands nearer to the next place than the account stands.
    const teleportFalador = async (label: string, to: { x: number; z: number }): Promise<boolean> => {
        if (!q.canCast('magic:falador_teleport') || q.cheb(to.x, to.z) <= chebyshev(FALADOR, to) + 20) return false;
        await q.teleport(label, 'magic:falador_teleport', FALADOR.x, FALADOR.z);
        return true;
    };

    // The ice dungeon under the cliff, from Thurgo's hut: one blurite ore (Mining 10, skill_mining/configs/mine.dbrow:164-173).
    const mineBlurite = async (): Promise<void> => {
        const rock = [{ x: 3030, z: 9560, tol: 3 }, { x: BLURITE[0]!.x + 1, z: BLURITE[0]!.z, tol: 2 }];
        if (underCliff()) rock.shift();
        else {
            await q.walk('to cellar', [{ x: CELLAR_DOWN.x, z: CELLAR_DOWN.z + 1, tol: 1 }]);
            await q.climb('cellar down', () => q.findLoc(l => l.x === CELLAR_DOWN.x && l.z === CELLAR_DOWN.z), /climb-down|climb down/i, underCliff);
        }
        await q.walk('to blurite', rock);
        for (let i = 0; i < 30 && !q.has(ITEM.blurite); i++) {
            await q.guard('blurite');
            const r = q.findLoc(l => l.id === 2110 && l.distance <= 20);
            if (!r) { console.log('WARN no blurite rock'); await q.waitTicks(3); continue; }
            await q.opLoc(r, q.opIndex(r, /mine/i));
            await q.waitUntil(() => q.has(ITEM.blurite), 8);
        }
        if (!q.has(ITEM.blurite)) await q.fail('no blurite');
        q.milestone('blurite');
    };

    const exitCellar = async (): Promise<void> => {
        const ladder = [{ x: 3030, z: 9560, tol: 3 }, { x: CELLAR_DOWN.x + 1, z: CELLAR_DOWN.z + 6400, tol: 1 }];
        if ((q.pos()?.worldX ?? 0) < 3030) ladder.shift();
        await q.walk('to cellar ladder', ladder);
        await q.climb('cellar up', () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 4), /climb-up|climb up/i, () => (q.pos()?.worldZ ?? 9999) < 9000);
    };

    // Wydin's shelf: each missing item that he sells, one unit; an empty redberry shelf waits for its restock with the
    // shop open (World.ts restocks on tick % 100 === 0).
    const buyAtWydin = async (ids: number[]): Promise<void> => {
        const names: Record<number, string> = { [ITEM.redberries]: 'Redberries', [ITEM.flour]: 'Pot of flour' };
        await q.walk('to wydin', [{ x: WYDIN.x, z: WYDIN.z, tol: 2 }]);
        const shop = await q.s.bot.openShop(/^wydin$/i);
        if (!shop.success) await q.fail(`wydin shop: ${shop.message}`);
        const stock = (id: number): number => (q.st()?.shop?.shopItems ?? []).find((i: any) => i.id === id)?.count ?? 0;
        for (const id of ids) {
            if (stock(id) === 0) await q.waitUntil(() => stock(id) > 0, WYDIN_RESTOCK_TICKS);
            const had = q.cnt(id);
            await q.s.bot.buyFromShop(names[id]!, 1);
            await q.waitUntil(() => q.cnt(id) > had, 3);
        }
        await wydinStop(q);
        await q.s.bot.closeShop();
        console.log(`SQUIRE_WYDIN ${JSON.stringify(Object.fromEntries(ids.map(id => [id, q.cnt(id)])))}`);
    };

    // The pie is cooked at the range nearest Wydin (packages/core/src/gather/sources.ts USE_SOURCES 2325; Port Sarim
    // 3019,3237) on the walk to Thurgo. A burn (21% at Cooking 30, cooking_generic_redberry_pie 98,452) empties to a
    // pie dish (pies.rs2 opheld1 burnt_pie); the gather step remakes the shell from a pastry dough and the uncooked pie
    // from redberries, and cooks again. Wydin sells the redberries and the flour; the dough's water comes from the
    // nearest water source in a bucket (making a dough gives the bucket back, dough.rs2).
    const bakePie = async (): Promise<void> => {
        for (let i = 0; i < 6 && !q.has(ITEM.pie); i++) {
            if (!q.has(ITEM.rawPie)) {
                const needDough = !q.has(ITEM.shell) && !q.has(ITEM.dough);
                const buys = [
                    ...(!q.has(ITEM.redberries) ? [ITEM.redberries] : []),
                    ...(needDough && !q.has(ITEM.flour) ? [ITEM.flour] : []),
                ];
                if (buys.length) await buyAtWydin(buys);
                if (needDough) {
                    const dough: Gather[] = [
                        ...(!q.has(ITEM.water) && !q.has(ITEM.bucket) ? [{ id: ITEM.bucket, count: 1, how: 'spawn' as const }] : []),
                        ...(!q.has(ITEM.water) ? [{ id: ITEM.water, count: 1, how: 'use' as const }] : []),
                        { id: ITEM.dough, count: 1, how: 'combine' },
                    ];
                    const why = await gatherItems(q.s, await getWorld(), dough);
                    if (why) await q.fail(`pie remake dough: ${why}`);
                }
            }
            // After a burn the gather step empties the burnt pie and stops when the dough is short (chain 50273785982
            // seed 12: "remaking 2315 needs 1953 and 2313 in the pack"), so the uncooked pie is made here from the dish.
            if (!q.has(ITEM.rawPie)) {
                const burnt = q.inv().find((it: any) => it.id === ITEM.burnt);
                if (burnt) {
                    await q.s.sdk.sendUseItem(burnt.slot, 1);
                    await q.waitUntil(() => q.has(ITEM.dish), 5);
                }
                const pie: Gather[] = [
                    ...(!q.has(ITEM.shell) ? [{ id: ITEM.shell, count: 1, how: 'combine' as const }] : []),
                    { id: ITEM.rawPie, count: 1, how: 'combine' },
                ];
                const made = await gatherItems(q.s, await getWorld(), pie);
                if (made) await q.fail(`pie remake: ${made}`);
            }
            if (!q.near(RANGE_DOOR.x, RANGE_DOOR.z, 2)) await q.walk('to range door', [{ x: RANGE_DOOR.x - 1, z: RANGE_DOOR.z, tol: 1 }]);
            const door = q.findLoc(l => l.x === RANGE_DOOR.x && l.z === RANGE_DOOR.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
            if (door) {
                await q.opLoc(door, q.opIndex(door, /^open$/i));
                await q.waitUntil(() => !q.findLoc(l => l.x === RANGE_DOOR.x && l.z === RANGE_DOOR.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text))), 5);
            }
            const why = await gatherItems(q.s, await getWorld(), [{ id: ITEM.pie, count: 1, how: 'use' }]);
            console.log(`SQUIRE_PIE ${JSON.stringify({ try: i + 1, pie: q.has(ITEM.pie), raw: q.cnt(ITEM.rawPie), why })}`);
        }
        if (!q.has(ITEM.pie)) await q.fail('no redberry pie after 6 cooks');
    };

    // The giant rats stand north of Thurgo's hut: a run that is past them does not walk back.
    const passRats = async (): Promise<void> => { if (!underCliff() && (q.pos()?.worldZ ?? 0) > THURGO_RATS_Z) await ratStop(q); };

    // 1. The squire: "Ok, I'll give it a go." sets 1 (quest_squire.rs2:1-60).
    if (FROM < 1) {
        await q.talk('squire 1', squire, [/how is life as a squire/i, /i can make a new sword/i, /would these dwarves make another/i, /i'll give it a go/i], () => q.sawText(/best place to start should be with reldo/i), SQUIRE, 60);
        q.milestone(1);
    }

    // 2. Varrock teleport, Reldo in the palace library: 2 (reldo.rs2:6-9, quest_squire.rs2:113-123). A sweep that took the
    // squire talk before its Varrock prep stages within 100 tiles of Reldo (resume.ts squireStart); the teleport lands
    // 46 tiles south of the palace road, so it is cast only from farther away.
    if (FROM < 2) {
        if (q.canCast('magic:varrock_teleport') && !q.near(RELDO.x, RELDO.z, 100)) await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424);
        await q.walk('to reldo', [{ x: 3211, z: 3470, tol: 2 }, { x: RELDO.x + 1, z: RELDO.z, tol: 2 }]);
        await q.talk('reldo', /^reldo$/i, [/imcando dwarves/i], () => q.sawText(/really like redberry pie/i), RELDO, 60);
        q.milestone(2);
    }

    // 3. Falador teleport, the walk to Thurgo's hut on the peninsula: the pie (3), then "special sword" (4)
    // (thurgo.rs2:1-6, quest_squire.rs2:125-161). The blurite on this visit; a Falador teleport from the rock: the
    // walk back from the cellar to the castle took about 200 ticks.
    if (FROM < 4) {
        await teleportFalador('falador teleport', THURGO);
        if (FROM < 3 && !q.has(ITEM.pie)) {
            await q.walk('to port sarim', southward(TO_THURGO.slice(0, 2)));
            await bakePie();
            await passRats();
            await q.walk('to thurgo', southward(TO_THURGO.slice(2)));
        } else {
            await passRats();
            await q.walk('to thurgo', southward(TO_THURGO));
        }
        if (FROM < 3) await q.talk('thurgo pie', thurgo, [/would you like (a|some) redberry pie/i], () => !q.has(ITEM.pie) && q.sawText(/that was good pie/i), THURGO, 40);
        await q.talk('thurgo sword', thurgo, [], () => q.sawText(/bring me a picture or something/i), THURGO, 40);
        q.milestone(4);
    }
    if (FROM < 5 && (underCliff() || q.near(THURGO.x, THURGO.z, 25))) {
        if (!q.has(ITEM.blurite)) await mineBlurite();
        if (!await teleportFalador('falador teleport back', SQUIRE) && underCliff()) await exitCellar();
    }

    // 5. Back to the squire: the portrait is in Vyvin's cupboard (5, quest_squire.rs2:75-78).
    if (FROM < 5) {
        await q.walk('to squire', [{ x: SQUIRE.x + 1, z: SQUIRE.z, tol: 2 }]);
        await q.talk('squire 2', squire, [], () => q.sawText(/keeps it in a cupboard in his room/i), SQUIRE, 40);
        q.milestone(5);
    }

    // 6. Vyvin's room: the tower ladder to level 1, the stairs to level 2, the cupboard. Vyvin within 1 tile stops
    // the search (quest_squire.rs2:209-217), so the bot searches only when he stands further off.
    if (FROM < 6 && !q.has(ITEM.portrait)) {
        if (q.lvl() === 0) {
            await q.walk('to tower ladder', [{ x: TOWER_LADDER.x, z: TOWER_LADDER.z - 1, tol: 1 }]);
            await q.climb('tower ladder', () => q.findLoc(l => l.x === TOWER_LADDER.x && l.z === TOWER_LADDER.z), /climb-up|climb up/i, () => q.lvl() === 1);
        }
        if (q.lvl() === 1) {
            await q.walk('to vyvin stairs', [{ x: VYVIN_STAIRS.x + 1, z: VYVIN_STAIRS.z, tol: 1 }]);
            await q.climb('vyvin stairs', () => q.findLoc(l => l.x === VYVIN_STAIRS.x && l.z === VYVIN_STAIRS.z), /climb-up|climb up|^climb$/i, () => q.lvl() === 2);
        }
        // Vyvin's room is south of the stairs behind the door loc_1530 at 2982,3337 (maps/m46_52.jm2); shut, the search gets
        // "I can't reach that!".
        await q.openDoor('vyvin door', 2982, 3337);
        // Sir Vyvin wanders; the search refuses while he stands within 1 tile of the player (quest_squire.rs2:209-217),
        // while opening the shut cupboard never checks him. The search works from either stand tile, so the bot
        // searches from the one 2+ tiles from him, or waits on the room tile farthest from him (stand-away.ts).
        let vyvinAt = '';
        for (let i = 0; i < 200 && !q.has(ITEM.portrait); i++) {
            await q.guard('cupboard');
            if (q.dialogOpen()) { await q.converse([], () => !q.dialogOpen(), 6); continue; }
            const c = q.findLoc(l => l.x === CUPBOARD.x && l.z === CUPBOARD.z && /cupboard/i.test(l.name));
            if (!c) { await q.waitTicks(1); continue; }
            const search = (c.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
            if (search) {
                const v = q.npc(/^sir vyvin$/i), p = q.pos();
                const me = { x: p?.worldX ?? CUPBOARD_STANDS[0]!.x, z: p?.worldZ ?? CUPBOARD_STANDS[0]!.z };
                const pick = chooseStandAway(CUPBOARD_STANDS, v ? { x: v.x, z: v.z } : null, me, VYVIN_ROOM);
                if (v) vyvinAt = `${v.x},${v.z}`;
                // Both stands clear: the search walks to the nearer one by itself.
                const allClear = !v || CUPBOARD_STANDS.every(t => chebyshev(t, v) >= 2);
                if (!allClear && pick && (pick.tile.x !== me.x || pick.tile.z !== me.z)) {
                    await q.s.sdk.sendWalk(pick.tile.x, pick.tile.z);
                    await q.waitUntil(() => q.cheb(pick.tile.x, pick.tile.z) === 0, 4);
                    continue;
                }
                if (pick?.kind === 'wait') { await q.waitTicks(1); continue; }
            }
            await q.opLoc(c, q.opIndex(c, search ? /search/i : /open/i));
            await q.waitUntil(() => q.has(ITEM.portrait) || q.dialogOpen(), 6);
        }
        await q.converse([], () => !q.dialogOpen(), 6);
        if (!q.has(ITEM.portrait)) await q.fail(`no portrait: Sir Vyvin within 1 tile of both cupboard stand tiles (last seen ${vyvinAt || 'never'})`);
        q.milestone('portrait');
    }
    if (q.lvl() === 2) {
        await q.openDoor('vyvin door out', 2982, 3337);
        await q.climb('vyvin stairs down', () => q.findLoc(l => /stair/i.test(l.name) && l.distance <= 6), /climb-down|climb down|^climb$/i, () => q.lvl() === 1);
    }
    if (q.lvl() === 1) {
        await q.walk('to tower ladder 1', [{ x: TOWER_LADDER.x, z: TOWER_LADDER.z - 1, tol: 1 }]);
        await q.climb('tower ladder down', () => q.findLoc(l => l.x === TOWER_LADDER.x && l.z === TOWER_LADDER.z), /climb-down|climb down/i, () => q.lvl() === 0);
    }

    // 7. Thurgo: the portrait (6), then the blurite and 2 iron bars give the sword (quest_squire.rs2:163-207). A run
    // that starts at 5 or 6 without the blurite mines it now, from Thurgo's hut.
    if (!q.has(ITEM.sword)) {
        if (underCliff()) {
            if (!q.has(ITEM.blurite)) await mineBlurite();
            await exitCellar();
        }
        await passRats();
        await q.walk('to thurgo 2', southward(TO_THURGO));
        if (FROM < 6 || q.has(ITEM.portrait)) await q.talk('thurgo portrait', thurgo, [], () => !q.has(ITEM.portrait), THURGO, 60);
        if (!q.has(ITEM.blurite)) {
            await mineBlurite();
            // Out of the dungeon by the cellar ladder: the cellar down lands at 3009,9550, and q.walk plans only on the
            // floor it stands on once a walk of the run has arrived (quest-lib.ts restartStart).
            await exitCellar();
            await q.walk('to thurgo 3', TO_THURGO.slice(-1));
        }
        await q.talk('thurgo make', thurgo, [], () => q.has(ITEM.sword), THURGO, 40);
        q.milestone(6);
    }

    // 8. The sword to the squire queues the completion (quest_squire.rs2:94-104).
    await teleportFalador('falador teleport 2', SQUIRE);
    await q.walk('to squire 3', [{ x: SQUIRE.x + 1, z: SQUIRE.z, tol: 2 }]);
    await q.talk('squire 3', squire, [], () => questDone, SQUIRE, 40, true);
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
