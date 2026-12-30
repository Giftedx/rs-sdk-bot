// Family Crest from preset quest_crest (beside Dimintheis in south-east Varrock). Ends with the goldsmith
// gauntlets from Avan, which the superheat route needs (smelting.rs2:216).
// Reward: steel gauntlets, 1 QP (quest_crest.rs2 crest_complete). No XP.
// Varp %crestquest (148): 1 Dimintheis, 2 Caleb, 3 Caleb's piece, 4 Caleb "where", 5 gem trader, 6 Avan, 7 Boot,
// 8 Avan's piece, 9 Johnathon, 10 antipoison, then Chronozon (4 blasts) and Dimintheis complete it.
// Server truth: quests/quest_crest/scripts/*.rs2, areas/area_alkharid/scripts/gem_trader.rs2 and border_gate.rs2,
// skill_crafting/scripts/jewellery/jewellery.rs2 (a perfect gold bar makes the 'perfect' ruby ring and necklace),
// skill_combat/scripts/player/player_magic.rs2:223 (a blast that hits Chronozon sets its bit).
// Helper items (preset): 5 cooked fish (Caleb), 2 perfect gold bars (tradeable; a helper mines them in the Witchaven
// dungeon), 2 rubies, ring and necklace moulds, an antipoison, runes for 4 blasts, spare fire blasts and 6 teleports.
// CREST_FROM=<%crestquest> starts at that stage. On a started journal the quest sweep reads the stage from the journal
// (packages/workers/src/quest/resume.ts crestJournalStage) and the script starts there from the start tile beside
// Dimintheis, behind Varrock's east gate: each later block starts with a teleport, and at 5-7 the bot goes into Al
// Kharid by the Lumbridge teleport and the toll gate, as at 4. At stage 2 Dimintheis offers the quest again and "Ok,
// I will help you." sets 1 (crest_dimintheis.rs2:20,29-31,58-59), so a restart at 0 repeats Dimintheis and Caleb.
import { openQuest } from './quest-lib';
import { componentId } from '../../packages/core/src/logout';
import { findAttackerNpc } from '../../packages/core/src/prayer-guard';

const DIMINTHEIS = { x: 3279, z: 3404 };
const CALEB = { x: 2819, z: 3451 };
const GEM_TRADER = { x: 3288, z: 3212 };
const AVAN = { x: 3295, z: 3285 };
const BOOT = { x: 2985, z: 9812 };                        // maps/m46_153.jm2 npc 665
const BOOT_LADDER = { x: 3019, z: 3450 };                 // ladder down to 3019,9850 (maps/m47_153.jm2:5151)
const JOHNATHON = { x: 3279, z: 3503 };                   // level 1, Jolly Boar Inn
const TRAPDOOR = { x: 3097, z: 3468 };                    // Edgeville dungeon, to 3096,9867
const CHRONOZON = { x: 3087, z: 9937 };
const GATE = { x: 3268, z: 3227 };                        // Al Kharid toll gate (border_gate.rs2, 10 coins)
const DOMMIK = { x: 3322, z: 3193 };                      // Dommik's Crafting Store, ring and necklace moulds
const ITEM = {
    fish: [373, 365, 361, 329, 315], bar: 2365, ruby: 1603, ringMould: 1592, neckMould: 1597, ring: 773, neck: 774,
    anti: [2446, 175, 177, 179], avanPiece: 779, calebPiece: 780, johnPiece: 781, crest: 782, steel: 778, gold: 776,
};
const COM = { rings: 4233, necklaces: 4239 };            // crafting_jewelry:rings_inv / necklaces_inv, slot 3 = ruby
// Each blast with its elemental runes (magic_combat_spells.dbrow) and one death rune. A worn or packed elemental staff
// stands in for its runes: the sweep packs an owned staff in their place (packages/workers/src/quest/cast-staff.ts).
const BLASTS = [
    { comp: 'magic:wind_blast', runes: [[556, 3]] },
    { comp: 'magic:water_blast', runes: [[555, 3], [556, 3]] },
    { comp: 'magic:earth_blast', runes: [[557, 4], [556, 3]] },
    { comp: 'magic:fire_blast', runes: [[554, 5], [556, 4]] },
] as const;
const FIRE_BLAST = BLASTS[3];

const q = await openQuest({ cap: 4000, eatAt: 65, food: [385, 379], lumbridgeOk: true, burst: true });
try {
    const FROM = q.stageFrom('CREST_FROM');
    console.log(`CREST_FROM ${FROM}`);
    let questDone = false;
    const offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+family crest/i) > 0) questDone = true; });
    const tele = (label: string, comp: string, x: number, z: number) => q.teleport(label, comp, x, z);
    const named = (re: RegExp, near?: { x: number; z: number }, r = 6) => q.findLoc(l => re.test(l.name) && (!near || Math.max(Math.abs(l.x - near.x), Math.abs(l.z - near.z)) <= r));

    // Al Kharid toll gate from the Lumbridge side: the guard's dialog, "Yes, ok." pays 10 coins (border_gate.rs2).
    const tollGate = async (): Promise<void> => {
        if ((q.pos()?.worldX ?? 0) >= GATE.x + 1) return;
        await q.walk('to toll gate', [{ x: GATE.x - 1, z: GATE.z, tol: 1 }]);
        for (let i = 0; i < 4 && (q.pos()?.worldX ?? 0) < GATE.x; i++) {
            await q.guard('toll gate');
            const g = q.findLoc(l => /gate/i.test(l.name) && l.x === GATE.x && Math.abs(l.z - GATE.z) <= 1);
            if (!g) { console.log('WARN no toll gate loc'); await q.waitTicks(1); continue; }
            await q.opLoc(g, q.opIndex(g, /open|pay/i));
            await q.converse([/^yes, ok/i], () => (q.pos()?.worldX ?? 0) >= GATE.x, 30);
        }
        if ((q.pos()?.worldX ?? 0) < GATE.x) await q.fail('toll gate');
    };
    // A start at 5-7 skips the gem trader: the bot stands beside Dimintheis, so it goes into Al Kharid the way of
    // stage 4 before the furnace or Avan. inDesert holds until the Falador teleport to Boot.
    let inDesert = false;
    const intoAlKharid = async (): Promise<void> => {
        if (FROM < 5 || inDesert) return;
        await tele('lumbridge teleport (resume)', 'magic:lumbridge_teleport', 3221, 3218);
        await tollGate();
        inDesert = true;
    };

    // The brothers whose piece a death took. Caleb gives his again from stage 4 on, Avan only at 9 and 10, each when neither
    // the pack nor the bank holds it (crest_caleb.rs2, crest_man.rs2). So the run asks them after Chronozon.
    const calebAgain = async (): Promise<void> => {
        await tele('camelot teleport (piece)', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to caleb again', [{ x: CALEB.x, z: CALEB.z, tol: 3 }]);
        await q.talk('caleb piece', /^caleb$/i, [/i have lost the piece you gave me/i], () => q.has(ITEM.avanPiece), CALEB, 60);
        q.milestone('caleb piece');
    };
    const avanAgain = async (): Promise<void> => {
        await tele('lumbridge teleport (piece)', 'magic:lumbridge_teleport', 3221, 3218);
        await tollGate();
        await q.walk('to avan again', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan piece', /^man$/i, [/i have lost the fragment you gave me/i], () => q.has(ITEM.calebPiece), AVAN, 60);
        q.milestone('avan piece');
    };
    const lostPieces = (): Array<() => Promise<void>> => q.has(ITEM.crest) ? []
        : [...(q.has(ITEM.avanPiece) ? [] : [calebAgain]), ...(q.has(ITEM.calebPiece) ? [] : [avanAgain])];

    // 1. Dimintheis: "dump", "So where is this crest?", "Ok, I will help you." sets 1.
    if (FROM < 1) {
        await q.talk('dimintheis 1', /^dimintheis$/i, [/dump like this/i, /so where is this crest/i, /ok, i will help you/i], () => q.sawText(/i thank you greatly|still loves him/i), DIMINTHEIS);
        q.milestone(1);
    }

    // 2-4. Caleb in Catherby: the bit (2), the fish for his piece (3), "what happened to the rest" (4).
    if (FROM < 4) {
        await tele('camelot teleport', 'magic:camelot_teleport', 2757, 3478);
        await q.walk('to caleb', [{ x: CALEB.x, z: CALEB.z, tol: 3 }]);
        if (FROM < 2) {
            await q.talk('caleb 1', /^caleb$/i, [/are you caleb/i, /so can i have your bit/i, /ok, i will get those/i], () => q.sawText(/it would help me a lot/i), CALEB);
            q.milestone(2);
        }
        // At 3 he has given his piece. A death can have taken it, and he gives it again only from 4 on (lostPieces).
        await q.talk('caleb 2', /^caleb$/i, [/what happened to the rest/i], () => (FROM === 3 || q.has(ITEM.avanPiece)) && q.sawText(/ask around there for him|not prepared to hand over/i), CALEB, 60);
        q.milestone(4);
    }

    // 5. The gem trader in Al Kharid, then the two 'perfect' pieces at the Al Kharid furnace.
    if (FROM < 5) {
        await tele('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
        await tollGate();
        await q.walk('to gem trader', [{ x: GEM_TRADER.x - 1, z: GEM_TRADER.z, tol: 2 }]);
        await q.talk('gem trader', /^gem trader$/i, [/search of a man named avan/i], () => q.sawText(/scorpions will deal with him/i), GEM_TRADER);
        q.milestone(5);
    }
    if (FROM < 8 && (!q.has(ITEM.ring) || !q.has(ITEM.neck))) {
        await intoAlKharid();
        // The sweep stages no moulds (sweep-needs.ts QUEST_OPTIONAL): Dommik sells them here in Al Kharid.
        const moulds = [[ITEM.ringMould, /^ring mould$/i], [ITEM.neckMould, /^necklace mould$/i]] as const;
        if (moulds.some(([id]) => !q.has(id))) {
            await q.walk('to dommik', [{ x: DOMMIK.x, z: DOMMIK.z, tol: 2 }]);
            for (let i = 0; i < 3 && moulds.some(([id]) => !q.has(id)); i++) {
                const shop = await q.s.bot.openShop(/^dommik$/i);
                if (!shop.success) { await q.waitTicks(2); continue; }
                for (const [id, name] of moulds) if (!q.has(id)) { await q.s.bot.buyFromShop(name, 1); await q.waitUntil(() => q.has(id), 6); }
                await q.s.bot.closeShop();
            }
            if (moulds.some(([id]) => !q.has(id))) await q.fail('no ring or necklace mould from dommik');
        }
        await q.walk('to furnace', [{ x: 3275, z: 3186, tol: 3 }]);
        const furnace = () => named(/^furnace$/i);
        if (!furnace()) console.log(`WARN no furnace: ${q.locs().slice(0, 12).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`);
        const craftOne = async (label: string, com: number, product: number): Promise<void> => {
            await q.step(label, async () => {
                const f = furnace();
                if (!f) return q.waitTicks(1);
                const t0 = q.T();
                await q.useOnLoc(ITEM.bar, f);
                await q.waitUntil(() => q.T() > t0 && !!(q.st() as any)?.interface?.isOpen && !q.st()?.player?.delayed, 15);
                return q.s.direct({ type: 'clickComponentWithOption', componentId: com, optionIndex: 1, slot: 3, reason: 'SDK' });
            }, () => q.has(product), 12, 4);
        };
        await craftOne('ruby ring', COM.rings, ITEM.ring);
        await craftOne('ruby necklace', COM.necklaces, ITEM.neck);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        q.milestone('jewellery');
    }

    // 6. Avan in the scorpion pit north of Al Kharid (npc name "Man", debugname avan).
    const avan = /^man$/i;
    if (FROM < 6) {
        await intoAlKharid();
        await q.walk('to avan', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan 1', avan, [/looking for a man named avan/i], () => q.sawText(/see what i can do|which i cannot find/i) && !q.dialogOpen(), AVAN, 60);
        q.milestone(6);
    }

    // 7. Boot under the mountains: Falador teleport, the ladder north of Falador, the tunnel west.
    if (FROM < 7) {
        await tele('falador teleport', 'magic:falador_teleport', 2965, 3378);
        inDesert = false;
        await q.walk('to boot ladder', [{ x: BOOT_LADDER.x, z: BOOT_LADDER.z + 1, tol: 1 }]);
        await q.climb('boot ladder down', () => named(/ladder|trapdoor/i, BOOT_LADDER, 2), /climb-down/i, () => (q.pos()?.worldZ ?? 0) > 9000);
        await q.walk('to boot', [{ x: BOOT.x + 1, z: BOOT.z, tol: 2 }]);
        await q.talk('boot', /^boot$/i, [/very high quality gold/i], () => q.sawText(/east of the large city ardougne|exactly easy to get to/i), BOOT);
        q.milestone(7);
    }

    // 8. Avan takes the ring and necklace and gives his piece. A start at 7 that made the jewellery is in Al Kharid.
    if (FROM < 8) {
        if (!inDesert) {
            await tele('lumbridge teleport 2', 'magic:lumbridge_teleport', 3221, 3218);
            await tollGate();
        }
        await q.walk('to avan 2', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
        await q.talk('avan 2', avan, [], () => q.has(ITEM.calebPiece), AVAN, 60);
        q.milestone(8);
    }

    // 9-10. Johnathon upstairs in the Jolly Boar Inn: talk (9), an antipoison on him (10).
    if (FROM < 10) {
        await tele('varrock teleport', 'magic:varrock_teleport', 3213, 3424);
        await q.walk('to jolly boar', [{ x: JOHNATHON.x, z: JOHNATHON.z - 6, tol: 4 }]);
        const up = () => q.findLoc(l => /stair/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-up/i.test(o.text)));
        if (!up()) console.log(`WARN no inn stairs: ${q.locs().slice(0, 15).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`);
        await q.climb('inn stairs up', up, /climb-up/i, () => q.lvl() === 1);
        if (FROM < 9) {
            await q.talk('johnathon 1', /^johnathon$/i, [], () => q.sawText(/sweat is pouring/i), JOHNATHON);
            q.milestone(9);
        }
        const anti = () => ITEM.anti.find(id => q.has(id));
        await q.step('antipoison', async () => { const n = q.npc(/^johnathon$/i); const a = anti(); if (n && a) await q.useOnNpc(a, n); }, () => q.sawText(/chronozon/i) || q.dialogOpen(), 15, 4);
        await q.converse([/i will be on my way now/i, /wish me luck/i, /where can i find chronozon/i], () => !q.dialogOpen() && q.sawText(/chronozon/i), 60);
        q.milestone(10);
        const down = () => q.findLoc(l => /stair/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
        await q.climb('inn stairs down', down, /climb-down/i, () => q.lvl() === 0);
    }

    // 11. Chronozon in the Edgeville dungeon: one hit of each blast sets its 4 bits; then any kill drops Johnathon's
    // piece. The trapdoor route comes from the south and stays clear of the 3 black demons north of him.
    // A start at 10 skips the dungeon when the pack holds his piece or the joined crest (QuestResume.held: a run that
    // ended after the kill), and else casts the Varrock teleport first: the start tile is behind Varrock's east gate.
    if (!q.has(ITEM.johnPiece) && !q.has(ITEM.crest)) {
        if (FROM >= 10) await tele('varrock teleport (resume)', 'magic:varrock_teleport', 3213, 3424);
        // Reserve 1 law rune for varrock teleport 2 out of Chronozon's dungeon (otherwise goTo burns the 6th law on a short Jolly Boar -> Varrock hop),
        // and 1 for each teleport to a brother.
        await q.travel('to trapdoor', { x: TRAPDOOR.x, z: TRAPDOOR.z + 1, tol: 1 }, { reserve: new Map([[563, 1 + lostPieces().length]]) });
        const trap = () => named(/trapdoor/i, TRAPDOOR, 2);
        for (let i = 0; i < 4 && (q.pos()?.worldZ ?? 0) < 9000; i++) {
            await q.guard('trapdoor');
            const t = trap();
            if (!t) { console.log('WARN no trapdoor'); await q.waitTicks(1); continue; }
            const op = (t.optionsWithIndex ?? []).find((o: any) => /climb-down|open/i.test(o.text));
            await q.opLoc(t, op?.opIndex ?? 1);
            await q.waitUntil(() => (q.pos()?.worldZ ?? 0) > 9000, 8);
        }
        if ((q.pos()?.worldZ ?? 0) < 9000) await q.fail('trapdoor');
        q.milestone('dungeon');
        // Chronozon's lair has no gate at 3089,9945 (maps/m48_155.jm2).
        // Double gate (1557/1558 at 3105-3106,9944) blocks z=9944 <-> z=9945: standing on z=9944 is still south of it.
        // Open either shut half, wait until open (0 wasted ticks), then step north to z>=9945 (re-opening if it re-shuts).
        await q.walk('to wild gate', [{ x: 3105, z: 9943, tol: 1 }]);
        const shutWildGate = () => q.findLoc((l: any) => (l.x === 3105 || l.x === 3106) && l.z === 9944 && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
        await q.step('past wild gate', async () => {
            const shut = shutWildGate();
            if (shut) {
                await q.opLoc(shut, q.opIndex(shut, /^open$/i));
                await q.waitUntil(() => !shutWildGate(), 6);
            }
            await q.s.direct({ type: 'walkTo', x: 3105, z: 9946, reason: 'SDK' });
        }, () => (q.pos()?.worldZ ?? 0) >= 9945, 8, 5);
        // Short client-routed legs north and west round the rock: the long walk paced at z 9946-9950 under attack.
        await q.dash('north of gate', 3104, 9952, 2, 12);
        await q.dash('west passage', 3092, 9950, 2, 20);
        await q.dash('to the lair of chronozon', 3089, 9946, 0, 12);
        await q.dash('into the lair', 3089, 9943, 1, 6);
        const approach = () => q.walk('to chronozon', [{ x: CHRONOZON.x, z: CHRONOZON.z - 4, tol: 3 }]);
        await approach();
        const chz = () => q.npc(/^chronozon$/i);
        if (!chz()) await q.waitUntil(() => !!chz(), 30);
        // Game messages are a capped list, so a message counts as new by its observation id, not by a count.
        const lastMsg = (re: RegExp): number => Math.max(-1, ...(q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && re.test(m.text)).map((m: any) => m.observationId ?? m.tick));
        const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        // The server keeps his lost hitpoints and the blasts of a try that ended in a death (%crest_spells_levers_gauntlets), so
        // a blast of the next try can kill him. The loot guard takes his piece for 90 ticks after the kill (own-kill.ts).
        const pieceOnGround = () => (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.johnPiece);
        // Single-way combat: a poison spider (3088-3090,9943-9945) that attacks first blocks every cast on Chronozon
        // ("I'm already under attack!"). Kill the attacker with the scimitar, then go on.
        let blocked = lastMsg(/already under attack/i);
        const clearAttackers = async (): Promise<void> => {
            const b = lastMsg(/already under attack/i);
            if (b <= blocked) return;
            blocked = b;
            // player_combat.rs2 locks a recent attacker for eight ticks. A nearby
            // idle spider cannot clear that lock. Recheck the target on every tick.
            const slot = (q.s as any).client?.selfSlot;
            const foe = () => findAttackerNpc(q.st() ?? {}, Number.isSafeInteger(slot) ? 32768 + slot : undefined, chz()?.index);
            let xp = q.xp('Hitpoints'), progress = q.T();
            // The staff of the last teleport or fire blast is still in the hand: fight with the weapon that it replaced.
            if (foe()) await q.wieldWeaponBack();
            for (let t = 0; t < 120; t++) {
                const n = foe();
                if (!n || n.distance > 6 || q.T() - progress >= 16 || pieceOnGround()) break;
                await q.guard(`fight ${n.name}`);
                if (q.xp('Hitpoints') !== xp) { xp = q.xp('Hitpoints'); progress = q.T(); }
                if (t % 4 === 0 && !q.engaged(n)) await attack(n);
                await q.waitTicks(1);
            }
            if ((q.pos()?.worldZ ?? 0) >= 9940) await approach();
            blocked = lastMsg(/already under attack/i);
        };
        // A blast that splashes sets no bit (pvm_spell_success only). In the rune set (magic bonus about -50) 3 of 6
        // proof runs splashed until the runes ran out; Chronozon has no magic level, so with the helm, body, shield and
        // legs off the hit chance is about 90%. Each blast is cast until "Chronozon weakens".
        // The second antipoison first: the poison spiders poison, and in one run (p7) the poison killed the bot after
        // the teleport out.
        const anti2 = ITEM.anti.find(id => q.has(id));
        if (anti2) await q.step('drink antipoison', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(anti2)!, optionIndex: 1, reason: 'SDK' }), () => !q.has(anti2), 3, 2);
        const ARMOUR = [0, 4, 5, 7];                     // helm, body, shield, legs (equipment slots)
        for (const slot of ARMOUR) {
            if (!(q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id > 0)) continue;
            if (q.inv().length >= 28) break;
            await q.step(`remove ${slot}`, () => q.s.direct({ type: 'useEquipmentItem', slot, optionIndex: 1, reason: 'SDK' }), () => !(q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id > 0), 3, 3);
        }
        // A cast takes its death rune at once and holds the next one for 5 ticks (player_magic.rs2 action_delay). A spell
        // sent inside that hold does not land, so each cast goes out on the first tick after it, a splash's retry too.
        let ready = 0;
        const cast = async (n: any, blast: (typeof BLASTS)[number]): Promise<boolean> => {
            const deaths = q.cnt(560), sent = q.T();
            await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(blast.comp), reason: 'SDK' });
            await q.waitUntil(() => q.cnt(560) < deaths || lastMsg(/already under attack|do not have enough/i) > blocked, 1);
            if (q.cnt(560) >= deaths) return false;
            ready = sent + 5;
            return true;
        };
        for (let b = 0; b < BLASTS.length && !pieceOnGround(); b++) {
            let ok = false;
            const w0 = lastMsg(/chronozon weakens/i);
            for (let t = 0; t < 80 && !ok && !pieceOnGround(); t++) {
                await q.guard(`blast ${b}`);
                const n = chz();
                if (!n) { await q.waitTicks(1); continue; }
                await q.wieldCastStaff(BLASTS[b]!.runes);
                await q.waitUntil(() => q.T() >= ready || lastMsg(/chronozon weakens/i) > w0, 5);
                const landed = lastMsg(/chronozon weakens/i) <= w0 && await cast(n, BLASTS[b]!);
                if (lastMsg(/do not have enough/i) > blocked) await q.fail(`blast ${b}: out of runes`);
                ok = lastMsg(/chronozon weakens/i) > w0;
                if (landed && !ok) console.log(`WARN blast ${b} no weaken at ${q.T()}`);
                if (!ok) await clearAttackers();
            }
            if (!ok && !pieceOnGround()) await q.fail(`blast ${b}`);
        }
        q.milestone('blasts');
        // Kill: fire blasts while the runes last (Fire Blast is the strongest hit here), then the scimitar.
        // "Chronozon regenerates" means a bit is missing.
        const regen0 = lastMsg(/chronozon regenerates/i);
        for (let t = 0; t < 300 && !pieceOnGround() && !q.has(ITEM.johnPiece); t++) {
            await q.guard('kill chronozon');
            const n = chz();
            const fireLeft = q.cnt(560) >= 1 && q.castsWith(FIRE_BLAST.runes);
            if (n && fireLeft && await q.wieldCastStaff(FIRE_BLAST.runes)) {
                if (q.T() < ready || !await cast(n, FIRE_BLAST)) await q.waitTicks(1);
            } else {
                if (n && t % 5 === 0) { await q.wieldWeaponBack(); await attack(n); }
                await q.waitTicks(1);
            }
            await clearAttackers();
            if (lastMsg(/chronozon regenerates/i) > regen0) await q.fail('chronozon regenerates');
        }
        await q.step('take piece', () => { const g = pieceOnGround(); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(ITEM.johnPiece), 12, 5);
        q.milestone('piece');
    }

    // 12. Join the three pieces; Dimintheis takes the crest (queued completion, steel gauntlets).
    for (const lost of lostPieces()) await lost();
    if (!q.has(ITEM.crest)) await q.step('join crest', () => q.useOnItem(ITEM.avanPiece, ITEM.calebPiece), () => q.has(ITEM.crest), 4, 4);
    await tele('varrock teleport 2', 'magic:varrock_teleport', 3213, 3424);
    // His house is reached only through Varrock's east gate (guidorgatelclosed 2050 at 3264,3405, a teleport gate the walker
    // does not open; area_varrock/scripts/east_gate.rs2). One op from the west tile lands at x 3264 (rs-stun-toolkit
    // `q-family-crest.ts`, MIT, research/stun-toolkit-LICENSE.txt).
    const VGATE = { id: 2050, x: 3264, z: 3405 };
    const gx = () => q.pos()?.worldX ?? 0;
    const crossGate = async (label: string, through: () => boolean) => {
        for (let i = 0; i < 5 && !through(); i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await q.converse([/.*/], () => !q.dialogOpen(), 10); continue; }
            await q.opLoc(q.locAt(VGATE.x, VGATE.z) ?? VGATE, 1);
            await q.waitUntil(() => through() || q.dialogOpen(), 8);
        }
        await q.converse([/.*/], () => !q.dialogOpen(), 10);
        if (!through()) await q.fail(label);
    };
    await q.walk('to varrock gate', [{ x: VGATE.x - 1, z: VGATE.z, tol: 0 }]);
    await crossGate('varrock gate in', () => gx() >= VGATE.x);
    await q.walk('back to dimintheis', [{ x: 3279, z: 3403, tol: 2 }]);
    await q.talk('dimintheis 2', /^dimintheis$/i, [], () => !q.has(ITEM.crest), DIMINTHEIS, 60);
    await q.waitUntil(() => q.has(ITEM.steel), 5);
    q.milestone('complete');

    // 13. Avan pounds the steel gauntlets into goldsmith gauntlets.
    await q.walk('to gate inside', [{ x: VGATE.x, z: VGATE.z, tol: 0 }]);
    await crossGate('varrock gate out', () => gx() < VGATE.x);
    await q.walk('to avan 3', [{ x: AVAN.x, z: AVAN.z - 2, tol: 2 }]);
    await q.talk('avan 3', avan, [/improve them for me/i], () => q.has(ITEM.gold), AVAN, 60);
    q.milestone('gauntlets');
    offDone();
    await q.end(q.has(ITEM.gold) && questDone, `qp=1 gauntlets=${q.has(ITEM.gold)} questMsg=${questDone}`);

} catch (e) { await q.fail(String(e)); }
