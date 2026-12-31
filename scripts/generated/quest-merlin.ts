// Merlin's Crystal from preset quest_merlin (beside King Arthur in Camelot), at the planner's state for the merlin
// row: every skill 99 (after the last 99; haggis-cli --order row 48), Dragon Slayer done. Reward: Excalibur, 6 QP
// (quest_arthur.rs2 arthur_quest_complete). No XP.
// Varp %arthur (14): 1 King Arthur (king_arthur.rs2), 2 Gawain "how Merlin got trapped" (sir_gawain.rs2), 3 Lancelot
// "into Morgan Le Faye's stronghold" (sir_lancelot.rs2), 4 Morgan Le Faye after Sir Mordred falls (sir_mordred.rs2
// lefaye_spare_son), 5 Thrantax bound (quest_arthur.rs2 opheld5 bat_bones), 6 Excalibur on the crystal, then Arthur
// queues the completion. %excalibur_components_progress (bits, quest_arthur.constant): 0 chaos altar words,
// 1 black candle asked, 2 Excalibur started (lady_of_the_lake.rs2), 3-4 the beggar (beggar.rs2).
// Route: Camelot knights; the Catherby crate (merlincrate_empty 63 at 2801,3442) carries the player into Keep Le Faye
// (2778,3401); Sir Mordred on level 2; the keep crate (merlincrate_empty2 64 at 2779,3401,1) goes back to Catherby;
// the candle maker; Falador teleport, the Lady of the Lake (Taverley); the jeweller's door in Port Sarim (59 at
// 3016,3246) and the beggar; Varrock teleport, the chaos altar south-east of Varrock (thrantaxaltar 61, the only
// altar with the words);
// Camelot teleport, bat bones dropped on the magic symbol (2780,3515) with the lit black candle; Excalibur on the
// crystal (62 at 2767,3493, level 2); King Arthur.
// Helper items (tradeable): bucket of wax (30), bat bones (530), bread (2309), tinderbox (590), runes.
// MC_FROM=<milestone> starts after that milestone (debug presets quest_merlin_s<milestone>); MC_STOP=<milestone> ends
// early. On a started journal the quest sweep reads %arthur from the journal (packages/workers/src/quest/resume.ts
// merlinJournalStage) and starts the script from the start tile at MC_FROM 1-4 for %arthur 1-4, 8 for 5 (Thrantax
// bound) and 9 for 6 (Merlin free: King Arthur only). %arthur 4 covers milestones 4-7, so at MC_FROM 4 a held candle
// skips the candle maker, a held Excalibur skips the Lady, and the journal's chaos altar line skips the altar.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { PRAYER_ALTARS } from '../../packages/core/src/altar-catalog';
import { questFlags } from '../../packages/core/src/quest-status';

const ARTHUR = { x: 2764, z: 3515 };
const GAWAIN = { x: 2763, z: 3506 };
const LANCELOT = { x: 2759, z: 3515 };                    // level 1 (maps/m43_54.jm2 1 7 59)
const CATHERBY_CRATE = { x: 2801, z: 3442 };
const CATHERBY_CRATE_MID = { x: 2776, z: 3471 };
const KEEP_CRATE = { x: 2779, z: 3401 };                  // level 1
const MORDRED = { x: 2769, z: 3403 };                     // level 2
const CANDLE_MAKER = { x: 2800, z: 3439 };
const LADY = { x: 2924, z: 3405 };
const JEWELLER_DOOR = { x: 3016, z: 3246 };
const ALTAR = PRAYER_ALTARS.find(a => a.id === 61)!;
const SYMBOL = { x: 2780, z: 3515 };
const KHAZARD_SYMBOL_MID = { x: 2681, z: 3418 };
/** Within this many tiles of the symbol the bot walks there instead of the spirit-tree legs. */
const SYMBOL_WALK_RADIUS = 60;
const CRYSTAL = { x: 2767, z: 3493 };                     // level 2
const ITEM = { wax: 30, unlit: 38, lit: 32, excalibur: 35, bones: 530, bread: 2309, tinderbox: 590, food: 379 };
// RS2-verified inline dialog burst plans (quest_arthur.rs2, sir_mordred.rs2, beggar.rs2).
const MERLIN_CATHERBY_CRATE_PLAN = [
    'R', 2461, 'R',
    'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R',
    2461, 'R',
] as const;
const MERLIN_KEEP_CRATE_PLAN = [
    'R', 2461, 'R',
    'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R',
    2461, 'R',
] as const;
const MERLIN_MORGAN_PLAN = ['R', 2471, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2472, 'R', 'R'] as const;
const MERLIN_BEGGAR_PLAN = ['R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const MERLIN_THRANTAX_PRE_PLAN = ['R', 'R'] as const;
const MERLIN_THRANTAX_POST_PLAN = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'] as const;
const NPC = { mordred: 247 };
const PFM = 14;

const q = await openQuest({ cap: 5000, eatAt: 60, food: [ITEM.food], reservedFood: { [ITEM.bread]: 1 }, lumbridgeOk: false, burst: true });
try {
    const FROM = q.stageFrom('MC_FROM');
    console.log(`MC_FROM ${FROM}`);
    // A resumed account can wear Excalibur. The Lady offers no second one while one is worn (lady_of_the_lake.rs2:4),
    // and the crystal takes it from the pack, so it comes off first.
    const wornSword = q.s.sdk.getEquipment().find((e) => e.id === ITEM.excalibur);
    if (wornSword) {
        await q.s.bot.unequipItem(wornSword);
        if (!await q.waitUntil(() => q.has(ITEM.excalibur), 8)) await q.fail('excalibur did not come off');
    }
    const STOP = Number(process.env.MC_STOP || 99);
    let questDone = false;
    const offDone = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the\s+merlin/i) > 0) questDone = true; });
    const ms = async (k: number): Promise<void> => { q.milestone(k); if (k >= STOP) await q.end(true, `stopped at ${k}`); };
    const tele = (label: string, comp: string, x: number, z: number) => q.teleport(label, comp, x, z);
    const pfmOn = (): boolean => !!q.st()?.prayers?.activePrayers?.[PFM];
    const setPfm = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn() || pfmOn() === on) return;
        await q.step(`protect from melee ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };
    const levelIs = (lv: number) => () => q.lvl() === lv;
    const stairs = (re: RegExp, at: { x: number; z: number }, r = 8) => () => q.findLoc(l => /stair|ladder/i.test(l.name) && Math.max(Math.abs(l.x - at.x), Math.abs(l.z - at.z)) <= r && (l.optionsWithIndex ?? []).some((o: any) => re.test(o.text)));
    const listLocs = (r = 6) => q.locs().filter((l: any) => l.distance <= r).map((l: any) => `${l.name}#${l.id}@${l.x},${l.z}:${(l.optionsWithIndex ?? []).map((o: any) => o.text).join('/')}`).join(' ');
    const dlgText = (): string => {
        const d: any = q.s.sdk.getDialog();
        return d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : '';
    };
    // A crate ride: op 2 ("Search") on the crate, "Yes." to hide, the mesbox pages, "Yes." to get out.
    const crate = async (label: string, locId: number, at: { x: number; z: number }, arrived: () => boolean, plan?: readonly ('R' | number)[]): Promise<void> => {
        for (let i = 0; i < 3 && !arrived(); i++) {
            await q.guard(label);
            const c = q.findLoc(l => l.id === locId && l.x === at.x && l.z === at.z) ?? { id: locId, x: at.x, z: at.z };
            await q.opLoc(c, 2);
            await q.waitUntil(() => q.dialogOpen(), 15);
            const burstPlan = i === 0 && plan && /crate is empty/i.test(dlgText()) ? plan : undefined;
            await q.converse([/^yes\.?$/i], () => arrived() && !q.dialogOpen(), 80, true, burstPlan);
        }
        if (!arrived()) await q.fail(`${label}: ${listLocs()}`);
    };
    // Keep Le Faye with its upper floors and the jetty: the walls (loc 1911) and doors of maps/m43_53.jm2 bound
    // x 2763-2776, z 3395-3409; the jetty is the bridge at 2777-2780,3399-3402.
    const inKeep = (): boolean => { const p = q.pos(); return !!p && p.worldX >= 2764 && p.worldX <= 2780 && p.worldZ >= 3395 && p.worldZ <= 3409; };
    // At stage 4 the journal names the chaos altar words once known (arthur_journal.rs2:45-49). The altar gives them
    // again at stage 4 (quest_arthur.rs2:142-148), so a journal that does not show them means a visit.
    const altarWordsKnown = async (): Promise<boolean> => {
        try {
            return await readQuestJournalStage(q, 'arthur', /Merlin's Crystal/i, (body: string) => {
                const text = body.replace(/@[a-z0-9]+@/gi, '').replace(/<[^>]*>/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ');
                return /To bind Thrantax to my will/i.test(text) ? /I have the magic words from the Chaos Altar memorised/i.test(text) : undefined;
            });
        } catch (e) {
            // Only the reader's own faults (quest-journal.ts: "arthur journal ...", "arthur stage unobserved ...").
            if (!(e instanceof Error) || !e.message.startsWith('arthur ')) throw e;
            console.log(`WARN merlin journal: ${e.message}`);
            return false;
        }
    };
    const altarWords = FROM === 4 && await altarWordsKnown();
    if (FROM === 4) console.log(`MC_ALTAR_WORDS ${altarWords}`);

    // 1-3. King Arthur, Gawain, Lancelot (upstairs).
    if (FROM < 1) {
        await q.talk('arthur', /^king arthur$/i, [/knight of the round table/i], () => q.sawText(/talk to my knights if you need any help/i), ARTHUR, 40);
        await ms(1);
    }
    if (FROM < 2) {
        await q.talk('gawain', /^sir gawain$/i, [/how merlin got trapped/i, /thank you for the information/i], () => q.sawText(/renegade knights led by sir mordred/i), GAWAIN, 40);
        await ms(2);
    }
    if (FROM < 3) {
        if (q.lvl() === 0) {
            // Wooden stairs 1725 at 2750,3510 (maps/m42_54.jm2 0 62 54).
            await q.walk('to camelot stairs', [{ x: 2752, z: 3510, tol: 1 }]);
            if (!stairs(/climb-up/i, { x: 2750, z: 3510 }, 3)()) console.log(`WARN no camelot stairs: ${listLocs(5)}`);
            await q.climb('camelot stairs up', stairs(/climb-up/i, { x: 2750, z: 3510 }, 3), /climb-up/i, levelIs(1));
        }
        // Lancelot's room: double doors 1516/1519 at 2761-2762,3505 level 1, north side (maps/m43_54.jm2 1 9 49).
        await q.walk('to lancelot door', [{ x: 2761, z: 3504, tol: 0 }]);
        await q.openDoor('lancelot door', 2761, 3505);
        await q.dash('into lancelot room', 2761, 3507, 1, 10);
        await q.talk('lancelot', /^sir lancelot$/i, [/into morgan le faye's stronghold/i], () => q.sawText(/deliveries by boat|sticking out into the sea/i), LANCELOT, 60);
        await q.walk('to camelot stairs top', [{ x: 2752, z: 3511, tol: 1 }]);
        await q.climb('camelot stairs down', stairs(/climb-down/i, { x: 2750, z: 3511 }, 3), /climb-down/i, levelIs(0));
        await ms(3);
    }

    // 4. The Catherby crate into Keep Le Faye; Sir Mordred (38 HP, max hit 4) on level 2; Morgan Le Faye.
    // Walk the short Camelot -> Catherby road via a midpoint so q.walk stays on the corridor instead of burning a
    // reserved quest law rune on a 31-tile Camelot teleport (which starves block 8's return from Varrock Chaos Altar).
    if (FROM < 4) {
        await q.walk('to catherby crate', [{ x: CATHERBY_CRATE_MID.x, z: CATHERBY_CRATE_MID.z, tol: 4 }, { x: CATHERBY_CRATE.x, z: CATHERBY_CRATE.z - 1, tol: 1 }]);
        await crate('catherby crate', 63, CATHERBY_CRATE, () => q.near(2778, 3401, 3) && q.lvl() === 0, MERLIN_CATHERBY_CRATE_PLAN);
        await setPfm(true);
        // Double doors 1516/1519 at 2776,3400-3401, west side (maps/m43_53.jm2 0 24 8-9), between the jetty and the keep.
        await q.dash('to keep door', 2776, 3401, 0, 10);
        await q.openDoor('keep door', 2776, 3401);
        if (!stairs(/climb-up/i, { x: 2778, z: 3401 }, 15)()) console.log(`WARN no keep stairs: ${listLocs(15)}`);
        await q.climb('keep stairs 1', stairs(/climb-up/i, { x: 2778, z: 3401 }, 15), /climb-up/i, levelIs(1));
        await q.climb('keep stairs 2', stairs(/climb-up/i, { x: 2775, z: 3403 }, 15), /climb-up/i, levelIs(2));
        const mordred = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.id === NPC.mordred);
        if (!mordred()) await q.waitUntil(() => !!mordred(), 10);
        // A level-up box holds the account for a tick, and Morgan does not come when Mordred falls in that tick
        // (sir_mordred.rs2 p_finduid): he heals or comes back, and the fight starts again.
        for (let fight = 0; fight < 5 && !q.sawText(/morgan le faye vanishes/i); fight++) {
            for (let t = 0; t < 200 && !q.dialogOpen(); t++) {
                await q.guard('mordred');
                const n = mordred();
                if (n && t % 4 === 0 && !q.engaged(n)) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
                await q.waitTicks(1);
            }
            await q.converse(
                [/tell me how to untrap merlin/i, /ok i will go do all that/i],
                () => q.sawText(/morgan le faye vanishes/i) && !q.dialogOpen(),
                60,
                true,
                /spare my son/i.test(dlgText()) ? MERLIN_MORGAN_PLAN : undefined,
            );
        }
        if (!q.sawText(/morgan le faye vanishes/i)) await q.fail('morgan le faye');
        await ms(4);
    }

    // 5. The keep crate back to Catherby; the candle maker: "black candles" sets bit 1, then the wax for the candle.
    // A resume at FROM 4 starts at the start tile and walks to the candle maker. With bit 1 still set (a run that ended
    // after "black candles"), the first talk trades the wax at once (candle_maker.rs2:2-13). A held candle skips both.
    if (FROM < 5) {
        if (FROM < 4 || inKeep()) {
            // The keep crate is on map level 1 of the jetty, which is walked as level 0 (the bot lands at 2778,3401,0
            // beside it), so the bot goes down to the jetty and clicks the crate by id and tile.
            if (q.lvl() === 2) await q.climb('keep stairs down', stairs(/climb-down/i, MORDRED, 15), /climb-down/i, levelIs(1));
            if (q.lvl() === 1) await q.climb('keep stairs down 2', stairs(/climb-down/i, { x: 2769, z: 3404 }, 15), /climb-down/i, levelIs(0));
            await q.dash('to keep crate', KEEP_CRATE.x - 1, KEEP_CRATE.z, 0, 25);
            await crate('keep crate', 64, KEEP_CRATE, () => q.near(2802, 3441, 3) && q.lvl() === 0, MERLIN_KEEP_CRATE_PLAN);
        }
        await setPfm(false);
        if (!q.has(ITEM.lit)) {
            if (!q.has(ITEM.unlit)) {
                await q.talk('candle maker 1', /^candle maker$/i, [/any black candles/i], () => q.sawText(/supply you with a black candle/i) || q.has(ITEM.unlit), CANDLE_MAKER, 40);
                if (!q.has(ITEM.unlit)) await q.talk('candle maker 2', /^candle maker$/i, [], () => q.has(ITEM.unlit), CANDLE_MAKER, 30);
            }
            await q.step('light candle', () => q.useOnItem(ITEM.tinderbox, ITEM.unlit), () => q.has(ITEM.lit), 4, 4);
        }
        await ms(5);
    }

    // 6. Excalibur: the Lady of the Lake sets bit 2; the jeweller's door in Port Sarim spawns the beggar; bread. A held
    // Excalibur skips it. Asking the Lady again clears bits 2-4 (lady_of_the_lake.rs2:42-43), so the door always starts
    // the beggar's talk; she offers the test at %arthur 4 and 5 only when no Excalibur is in the pack, bank or worn
    // (lady_of_the_lake.rs2:4,20; inv_procs.rs2:233-235), so a resume at FROM 8 without it gets it again here.
    if (FROM < 9 && !q.has(ITEM.excalibur)) {
        if (q.canCast('magic:falador_teleport')) await tele('falador teleport', 'magic:falador_teleport', 2965, 3378);
        else await q.travel('to lady travel', { x: LADY.x, z: LADY.z - 1, level: 0, tol: 2 });
        await q.walk('to lady', [{ x: LADY.x, z: LADY.z - 1, tol: 2 }]);
        await q.talk('lady', /^(the )?lady of the lake$/i, [/seek the sword excalibur/i], () => q.sawText(/that seems easy enough/i), LADY, 40);
        if (q.canCast('magic:falador_teleport')) await tele('falador teleport 2', 'magic:falador_teleport', 2965, 3378);
        else await q.travel('to jeweller travel', { x: JEWELLER_DOOR.x, z: JEWELLER_DOOR.z - 1, level: 0, tol: 1 });
        await q.walk('to jeweller', [{ x: JEWELLER_DOOR.x, z: JEWELLER_DOOR.z - 1, tol: 0 }]);
        const door = () => q.findLoc(l => l.id === 59 && l.x === JEWELLER_DOOR.x && l.z === JEWELLER_DOOR.z) ?? { id: 59, x: JEWELLER_DOOR.x, z: JEWELLER_DOOR.z };
        await q.opLoc(door(), 1);
        await q.waitUntil(() => q.dialogOpen(), 10);
        const beggarPlan = q.has(ITEM.bread) && /my family and i are starving/i.test(dlgText()) ? MERLIN_BEGGAR_PLAN : undefined;
        await q.converse([/^yes,? certainly/i], () => q.has(ITEM.excalibur) && !q.dialogOpen(), 60, true, beggarPlan);
        if (!q.has(ITEM.excalibur)) await q.fail(`excalibur: ${listLocs()}`);
        await ms(6);
        // At FROM 8 the crystal is next: back to Camelot as block 8 does.
        if (FROM >= 8) await tele('camelot teleport', 'magic:camelot_teleport', 2757, 3478);
    }

    // 7. The chaos altar: op 2 gives the words (bit 0).
    if (FROM < 7 && !altarWords) {
        if (q.canCast('magic:varrock_teleport')) {
            await tele('varrock teleport', 'magic:varrock_teleport', 3213, 3424);
        } else {
            await q.travel('to chaos altar travel', { ...ALTAR.stand, tol: 2 });
        }
        await q.walk('to chaos altar', [{ x: ALTAR.stand.x, z: ALTAR.stand.z, tol: 1 }]);
        const altar = () => q.findLoc(l => l.id === 61) ?? { id: 61, x: ALTAR.x, z: ALTAR.z };
        await q.step('chaos altar', () => { const a: any = altar(); return q.opLoc(a, a.optionsWithIndex ? q.opIndex(a, /check/i) : 2); }, () => q.dialogOpen() || q.sawText(/snarthon/i), 10, 3);
        const seen = q.sawText(/snarthon/i) || /snarthon/i.test(JSON.stringify(q.s.sdk.getDialog() ?? {}));
        await q.converse([], () => !q.dialogOpen(), 5);
        if (!seen && !q.sawText(/snarthon/i)) await q.fail(`chaos altar: msgs=${(q.st()?.gameMessages ?? []).slice(-3).map((m: any) => m.text).join(' / ')}`);
        await ms(7);
    }

    // 8. Camelot teleport or GE spirit tree via the village to Khazard. Drop the bones on the symbol.
    if (FROM < 8) {
        let fromKhazard = false;
        if (q.canCast('magic:camelot_teleport')) {
            await tele('camelot teleport', 'magic:camelot_teleport', 2757, 3478);
        } else {
            const treeUnlocked = questFlags((q.s as any).client)?.some(f => /^tree gnome village$/i.test(f.name) && f.state === 'complete') === true;
            // The Stronghold tree is behind a fence. The village's Khazard option lands on open ground
            // (spirit_tree.rs2, spirit_tree.constant) with a direct walking corridor to the symbol.
            const atKhazard = () => q.near(2555, 3259, 2);
            const atVillage = () => q.near(2542, 3169, 8);
            if (treeUnlocked && !q.near(SYMBOL.x, SYMBOL.z, SYMBOL_WALK_RADIUS)) {
                if (!atKhazard() && !atVillage()) {
                    await q.travel('to ge spirit tree', { x: 3184, z: 3508, level: 0, tol: 3 });
                    const geTree = () => q.findLoc(l => l.id === 1317 && l.distance <= 12);
                    if (geTree()) {
                        await q.step('ge tree', () => { const tr = geTree(); return tr ? q.opLoc(tr, 1) : q.waitTicks(1); }, () => q.dialogOpen() || atVillage(), 10, 3);
                        await q.converse([/^yes please\.?$/i], () => atVillage() && !q.dialogOpen(), 20);
                    }
                }
                if (atVillage()) {
                    const vilTree = () => q.findLoc(l => /spirit tree/i.test(l.name) && l.distance <= 12);
                    await q.step('village tree', () => { const tr = vilTree(); return tr ? q.opLoc(tr, 1) : q.waitTicks(1); }, () => q.dialogOpen() || atKhazard(), 10, 3);
                    await q.converse([/where can i go/i, /battlefield of khazard/i], () => atKhazard() && !q.dialogOpen(), 20);
                }
            }
            fromKhazard = atKhazard();
            if (!fromKhazard) await q.travel('to symbol travel', { x: SYMBOL.x, z: SYMBOL.z, level: 0, tol: 1 });
        }
        await q.walk('to symbol', fromKhazard
            ? [{ x: KHAZARD_SYMBOL_MID.x, z: KHAZARD_SYMBOL_MID.z, tol: 4 }, { x: SYMBOL.x, z: SYMBOL.z, tol: 0 }]
            : [{ x: SYMBOL.x, z: SYMBOL.z, tol: 0 }]);
        await q.step('drop bat bones', () => q.s.sdk.sendDropItem(q.slot(ITEM.bones)!), () => q.dialogOpen() || !q.has(ITEM.bones), 6, 3);
        if (/mighty spirit appears/i.test(dlgText())) {
            await q.converse([], () => (q.s.sdk.getDialog()?.options?.length ?? 0) >= 3 || q.sawText(/the deed is done/i), 10, true, MERLIN_THRANTAX_PRE_PLAN);
        }
        if ((q.s.sdk.getDialog()?.options?.length ?? 0) >= 3) {
            await q.converse([/^snarthon candtrick termanto$/i], () => (q.s.sdk.getDialog()?.options?.length ?? 0) === 0 || q.sawText(/the deed is done/i), 15);
        }
        const thrantaxPost = !q.sawText(/the deed is done/i) && /snarthon/i.test(dlgText()) ? MERLIN_THRANTAX_POST_PLAN : undefined;
        await q.converse([/^snarthon candtrick termanto$/i], () => q.sawText(/the deed is done/i) && !q.dialogOpen(), 60, true, thrantaxPost);
        if (!q.sawText(/the deed is done/i)) await q.fail('thrantax');
        await ms(8);
    }

    // 9. Excalibur on the crystal (level 2), then King Arthur. At FROM 9 (%arthur 6) the crystal only says Merlin is
    // free (quest_arthur.rs2:244-247), and King Arthur alone queues the completion (king_arthur.rs2:42,48-51).
    if (FROM < 9) {
        // Tower door 1533 at 2766,3495 (seen in the loc list), then the ladders.
        await q.walk('to tower door', [{ x: 2766, z: 3496, tol: 0 }]);
        await q.openDoor('tower door', 2766, 3495);
        if (!stairs(/climb-up/i, CRYSTAL, 10)()) console.log(`WARN no tower stairs: ${listLocs(10)}`);
        await q.climb('tower up 1', stairs(/climb-up/i, CRYSTAL, 10), /climb-up/i, levelIs(1));
        await q.climb('tower up 2', stairs(/climb-up/i, CRYSTAL, 10), /climb-up/i, levelIs(2));
        const crystal = () => q.findLoc(l => l.id === 62) ?? { id: 62, x: CRYSTAL.x, z: CRYSTAL.z };
        await q.step('excalibur on crystal', () => q.useOnLoc(ITEM.excalibur, crystal()), () => q.sawText(/set merlin free/i) || q.msgCount(/shatters under the force/i) > 0, 10, 3);
        await q.converse([], () => q.sawText(/set merlin free/i) && !q.dialogOpen(), 20);
        await q.climb('tower down 1', stairs(/climb-down/i, CRYSTAL, 10), /climb-down/i, levelIs(1));
        await q.climb('tower down 2', stairs(/climb-down/i, CRYSTAL, 10), /climb-down/i, levelIs(0));
    }
    await q.talk('arthur 2', /^king arthur$/i, [], () => questDone, ARTHUR, 40);
    await ms(9);

    offDone();
    await q.end(questDone, `qp=6 excalibur=${q.has(ITEM.excalibur)} questMsg=${questDone}`);
} catch (e) { await q.fail(String(e)); }
