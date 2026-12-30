// The Dig Site from preset quest_dig (in the Exam Centre beside the examiner; Haggis at the dig row, tick 28,294:
// Attack 99, Strength 97, Defence 89, Hitpoints 97, Thieving 99, Agility 76, Herblore 99, Fishing 99, Mining 1).
// Helper items (tradeable): cup of tea, opal, 2 ropes, vial, charcoal, pestle and mortar, tinderbox, Varrock Teleport
// runes. Reward: 2 QP, 15,300 Mining and 2,000 Herblore XP (382,500 and 50,000 at x25), 2 gold bars (quest_itexam.rs2:39-46).
// Varp %itexamlevel (131, bits 0-3, not transmitted): 1 letter, 2-4 exams 1-3, 5 expert, 6 permit, 7 compound on the
// bricks, 8 blast, 9 complete. Errands in %itexam_errands (132), 2 bits a student; flags in %itexam_bits (133).
// Server truth: quests/quest_itexam/scripts/ (examiner.rs2, student1-3.rs2, area_digsite.rs2, digsite_workman.rs2,
// arcaeological_expert.rs2, itexam_chemistry.rs2, panning_guide.rs2, private_dig_worker.rs2, area_exam_centre.rs2),
// areas/area_varrock/scripts/curator.rs2. Map: maps/m52_52.jm2, m52_53.jm2 (surface), m52_153.jm2 (caves before the
// blast), m52_152.jm2 (after).
// DIG_FROM=errands|e2|e3|talisman|cave|ignite|tablet starts at that stage (debug presets quest_dig_<stage>).
import { npcMayShow, openQuest, ownItems, spareSlots, type Loc } from './quest-lib';
import { redberryStop } from '../../packages/workers/src/quest/passing-stops';

const ITEM = {
    tea: 1978, opal: 1609, uncutOpal: 1625, chisel: 1755, rope: 954, vial: 229, charcoal: 973, pestle: 233, tinderbox: 590,
    letter: 682, stamped: 683, jar: 669, brush: 670, s1: 671, s2: 672, s3: 673, trowel: 676, tray: 677, trayMud: 679,
    talisman: 681, cert1: 691, cert2: 692, cert3: 693, invite: 696, tablet: 699, powder: 700, nitrate: 701, liquid: 702,
    nitro: 703, ground: 704, mix1: 705, mix2: 706, compound: 707, root: 708, key: 709,
    law: 563, air: 556, fire: 554, lobster: 379, gloves: 1059, boots: 1061,
};
// Equipment slots of the dig kit (wearpos hands 9, feet 10).
const HANDS = 9, FEET = 10;
const NPC = { examiner: 618, s1: 615, s3: 616, s2: 617, workman: 613, workman2: 614, expert: 619, guide: 620, curator: 646 };
const EXAMINER = { x: 3361, z: 3341 };
const EXPERT = { x: 3355, z: 3333 };
const CURATOR = { x: 3255, z: 3445 };
const GUIDE = { x: 3376, z: 3377 };
// Student spawns (maps/m52_53.jm2 NPC section); the students wander.
const SPAWNS: Record<number, Array<{ x: number; z: number }>> = {
    [NPC.s1]: [{ x: 3359, z: 3401 }, { x: 3363, z: 3397 }, { x: 3356, z: 3406 }, { x: 3373, z: 3412 }],
    [NPC.s3]: [{ x: 3360, z: 3409 }, { x: 3349, z: 3410 }, { x: 3370, z: 3416 }, { x: 3373, z: 3432 }],
    [NPC.s2]: [{ x: 3364, z: 3410 }, { x: 3358, z: 3420 }, { x: 3348, z: 3424 }, { x: 3367, z: 3432 }],
    [NPC.workman]: [{ x: 3356, z: 3385 }, { x: 3370, z: 3387 }, { x: 3359, z: 3396 }],
};
const L = {
    cupboard: { id: 0, x: 3354, z: 3332 },         // exam centre cupboard, the specimen jar (cupboards.rs2:36)
    bush: { id: 2358, x: 3357, z: 3372 },          // digsitebushsample, rock sample 3 (area_digsite.rs2:79-91)
    barrel: { id: 2359, x: 3364, z: 3378 },        // digbarrelclosed (:801-828)
    chest: { id: 2361, x: 3374, z: 3378 },         // digchestclosed; digchestopen 2360 (:776-795)
    winch1: { id: 2350, x: 3352, z: 3417 },        // -> 3370,9828 (altar cave) or 3370,9764 after the blast (:583-631)
    winch2: { id: 2351, x: 3370, z: 3428 },        // -> 3353,9818 (private dig) (:637-684)
    ladderPriv: { id: 2352, x: 3353, z: 9817 },    // winchladder1 -> 3370,3427 (:693-696)
    ladderAltar: { id: 2353, x: 3370, z: 9827 },   // winchladder2 -> 3354,3417 (:702-705)
    ladderAltarB: { id: 2353, x: 3370, z: 9763 },  // the same ladder in the cave after the blast (maps/m52_152.jm2)
    bricks: { id: 2362, x: 3379, z: 9825 },        // digblastbrick (:707-767)
};
const PAN = [{ x: 3376, z: 3372 }, { x: 3378, z: 3374 }, { x: 3378, z: 3375 }, { x: 3379, z: 3377 }, { x: 3381, z: 3378 }];
// Level 3 site west: zone 0_52_53_22_12 .. 0_52_53_29_20 (area_digsite.rs2:172).
const L3 = { x0: 3350, x1: 3357, z0: 3404, z1: 3412 };
// Level 1 sites: zones 0_52_53_32_10 .. 0_52_53_35_22 and 0_52_53_39_11 .. 0_52_53_44_22 (area_digsite.rs2:156). A dig
// there needs exam 1 passed, the trowel, and leather gloves and boots worn; 1 dig in 12 finds a cut opal (:239-307).
const L1 = [{ x0: 3360, x1: 3363, z0: 3402, z1: 3414 }, { x0: 3367, x1: 3372, z0: 3403, z1: 3414 }];
// Items kept; everything else found by panning, pickpocketing or digging is dropped when space runs low.
const KEEP = new Set<number>([ITEM.tea, ITEM.opal, ITEM.uncutOpal, ITEM.chisel, ITEM.rope, ITEM.vial, ITEM.charcoal, ITEM.pestle, ITEM.tinderbox, ITEM.letter,
    ITEM.stamped, ITEM.jar, ITEM.brush, ITEM.s1, ITEM.s2, ITEM.s3, ITEM.trowel, ITEM.tray, ITEM.trayMud, ITEM.talisman,
    ITEM.invite, ITEM.tablet, ITEM.powder, ITEM.nitrate, ITEM.liquid, ITEM.nitro, ITEM.ground, ITEM.mix1, ITEM.mix2,
    ITEM.compound, ITEM.root, ITEM.key, ITEM.law, ITEM.air, ITEM.fire, ITEM.lobster, ITEM.gloves, ITEM.boots, 995]);
// A workman's pocket gives brushes, gloves and ropes again and again (digsite_workman.rs2:83-111); the quest needs one
// brush, one pair of gloves and two ropes (the two winches, area_digsite.rs2:604 and :659). Route chain 50252742357
// seed 7 kept 9 brushes, 4 gloves and 4 ropes, the pack filled, and the rock sample of the next 8 picks had no slot.
// A level 3 dig finds old boots 1 in 20 (area_digsite.rs2 level_3_dig_loot_table, leather_boots at 15): route chain
// 50379890971 seed 7 kept 15 pairs, the pack filled after 120 digs with no talisman, and the server refused each dig
// after that ("You don't have enough space"), so the sweep stopped on no progress.
const KEEP_MAX: Record<number, number> = { [ITEM.brush]: 1, [ITEM.gloves]: 1, [ITEM.boots]: 1, [ITEM.rope]: 2 };
// The digs for the talisman come after the third exam, which takes the opal. A run that goes on at stage 4 can hold many
// uncut opals: they fill the pack, and the server refuses each dig ("You don't have enough space").
const TALISMAN_KEEP_MAX: Record<number, number> = { ...KEEP_MAX, [ITEM.uncutOpal]: 0, [ITEM.charcoal]: 1 };
// What the digs, the pans, the workmen, the bush and the skeletons give (area_digsite.rs2 inv_add lines) and KEEP does not hold.
const FINDS = new Set<number>([1925, 952, 687, 694, 674, 688, 710, 436, 695, 1984, 690, 686, 526, 697, 698, 1923, 689, 1627, 1935, 1931, 434, 684,
    1151, 1237, 863, 1733, 2313, 1203, 407, 680]);

const q = await openQuest({ cap: 6000, burst: true });
try {
    let questDone = false;
    // The account's own items stay. Live HaggisAgain came from the Shilo fishing with its knife, log, fly fishing rod and
    // feathers in the pack and lost them here, so mine-zoo-iron failed with no knife.
    const own = ownItems(q.inv(), FINDS);
    // Every game message once, with the script tick it was seen (gameMessages is a short rolling list).
    const seen = new Set<string>();
    const mlog: Array<{ t: number; text: string }> = [];
    const off = q.s.onTick(() => {
        for (const m of (q.st()?.gameMessages ?? []) as any[]) {
            if (m.type !== 0) continue;
            const k = `${m.tick}|${m.observationId ?? ''}|${m.text}`;
            if (seen.has(k)) continue;
            seen.add(k);
            mlog.push({ t: q.T(), text: m.text });
            if (/quest complete/i.test(m.text)) questDone = true;
        }
        // A level-up page blocks the next pan, pickpocket or dig until it is clicked (trial t3 lost 8 ticks a page;
        // Mining goes from 1 to about 30 here). It is clicked the tick it shows.
        const d: any = q.s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting && /just advanced/i.test([d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' '))) void q.s.sdk.sendClickDialog(0);
    });
    // Seen after tick t0 (a message seen in the tick an action was sent belongs to the action before it).
    const msgSince = (re: RegExp, t0: number): boolean => mlog.some(e => e.t > t0 && re.test(e.text));
    const tally = (re: RegExp): string => { const c: Record<string, number> = {}; for (const e of mlog) if (re.test(e.text)) c[e.text] = (c[e.text] ?? 0) + 1; return Object.entries(c).map(([k, v]) => `${k.replace(/^You (find|steal) /, '')}=${v}`).join('; '); };
    const x = (): number => q.pos()?.worldX ?? 0;
    const z = (): number => q.pos()?.worldZ ?? 0;
    const npcs = (id: number): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance);
    const ground = (id: number): any[] => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => a.distance - b.distance);
    const free = (): number => 28 - q.inv().length;
    const closeDialog = () => q.converse([], () => !q.dialogOpen(), 10);
    const dropJunk = async (keepFree = 4, most = KEEP_MAX): Promise<void> => {
        if (free() >= keepFree) return;
        for (const slot of spareSlots(q.inv(), new Set([...KEEP, ...own]), most)) void q.s.direct({ type: 'dropItem', slot, reason: 'SDK' });
        await q.waitTicks(1);
    };
    const nearestSpawn = (id: number) => [...(SPAWNS[id] ?? [])].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0]!;
    // Finds an NPC by type id: the nearest in view, else walks to its spawns in turn.
    const findNpc = async (label: string, id: number, home?: { x: number; z: number }): Promise<any> => {
        const spots = home ? [home] : [...(SPAWNS[id] ?? [])].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z));
        if (!npcs(id)[0] && npcMayShow(spots.map(sp => q.cheb(sp.x, sp.z)))) await q.waitUntil(() => !!npcs(id)[0], 3);
        if (npcs(id)[0]) return npcs(id)[0];
        for (const sp of spots) {
            await q.walk(`${label} approach`, [{ x: sp.x, z: sp.z, tol: 4 }]);
            if (npcs(id)[0]) return npcs(id)[0];
        }
        if (!npcs(id)[0]) console.log(`WARN ${label}: npcs in view ${(q.st()?.nearbyNpcs ?? []).map((n: any) => `${n.id}:${n.name}@${n.x},${n.z}`).join(' ')}`);
        return npcs(id)[0] ?? q.fail(`${label}: no npc ${id}`);
    };
    // Talk to an NPC by type id (the three students are all "Student"); waits for the dialog, then pages. It returns
    // as soon as ok() holds, with the dialog maybe still open: the next walk or click closes it, and every state change
    // that ok() tests comes before the last pages. A check that needs the last page clicked tests !dialogOpen() itself.
    const talkId = async (label: string, id: number, pats: RegExp[], ok: () => boolean, home?: { x: number; z: number }, maxTicks = 60): Promise<void> => {
        for (let i = 0; i < 4 && !ok(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            const n = await findNpc(label, id, home);
            await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
            await q.waitNpcContact(20);
            if (!q.dialogOpen()) { console.log(`WARN ${label} no dialog: npc ${n.x},${n.z} me ${x()},${z()} t=${q.T()}`); continue; }
            let shut = 0;
            await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 2; }, maxTicks);
        }
        if (!ok()) await q.fail(`talk ${label}`);
    };
    // Use an item on an NPC by type id until ok(); the dialog pages are clicked through.
    const useOnId = async (label: string, item: number, id: number, ok: () => boolean, home?: { x: number; z: number }, maxTicks = 40): Promise<void> => {
        for (let i = 0; i < 4 && !ok(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            const n = await findNpc(label, id, home);
            if (!q.has(item)) await q.fail(`${label}: no item ${item}`);
            await q.useOnNpc(item, n);
            await q.waitNpcContact(20, ok);
            if (!ok() && !q.dialogOpen()) continue;
            let shut = 0;
            await q.converse([], () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 2; }, maxTicks);
        }
        if (!ok()) await q.fail(`use ${label}`);
    };
    const useLoc = async (label: string, item: number, l: Loc, ok: () => boolean, ticks = 25): Promise<void> => {
        await q.step(label, () => q.useOnLoc(item, l), ok, ticks, 4);
        await closeDialog();
    };
    const pickup = async (label: string, id: number): Promise<void> => {
        await q.step(label, () => { const g = ground(id)[0]; return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : q.waitTicks(1); }, () => q.has(id), 25, 4);
    };
    const toExaminer = () => q.walk('to examiner', [{ x: EXAMINER.x, z: EXAMINER.z, tol: 3 }]);

    // DIG_FROM names a debug stage; the quest sweep's start for a started journal (packages/workers/src/quest/resume.ts
    // DIG_STAGES) is the block of that %itexamlevel, beside the examiner. A block skips a step whose item is in the pack.
    const ORDER = ['', 'errands', 'e2', 'e3', 'talisman', 'cave', 'ignite', 'tablet'];
    const FROM = q.stageName('DIG_FROM', ORDER);
    const resumed = (q.s as { questFrom?: number }).questFrom !== undefined && process.env.DIG_FROM === undefined;
    const at = (stage: string): boolean => ORDER.indexOf(FROM) <= ORDER.indexOf(stage);

    // The specimen jar from the cupboard beside the expert (no stage check, area_exam_centre.rs2:22-28).
    const specimenJar = async (): Promise<void> => {
        await q.walk('to cupboard', [{ x: 3355, z: 3333, tol: 1 }]);
        for (let i = 0; i < 6 && !q.has(ITEM.jar); i++) {
            const c = q.findLoc(l => l.x === L.cupboard.x && l.z === L.cupboard.z && /cupboard/i.test(l.name));
            if (!c) { console.log(`WARN no cupboard; locs ${q.locs().filter((l: any) => l.distance < 4).map((l: any) => `${l.name}@${l.x},${l.z}`).join(' ')}`); break; }
            await q.opLoc(c, q.opIndex(c, /search|open/i));
            await q.waitUntil(() => q.has(ITEM.jar) || q.dialogOpen(), 6);
            await closeDialog();
        }
        if (!q.has(ITEM.jar)) await q.fail('specimen jar');
        q.milestone('jar');
    };

    // 1. Letter, stamp, forced first exam (progress 1, 2). A resumed stage 1 holds the letter or the stamped letter.
    if (at('')) {
        await specimenJar();
        if (!q.has(ITEM.stamped)) {
            // A resumed stage 1 can have lost the letter to a death. She gives another one (examiner.rs2:83-95).
            await talkId('examiner 1', NPC.examiner, [/can i take an exam/i, /i have lost the letter you gave me/i], () => q.has(ITEM.letter), EXAMINER, 60);
            q.milestone(1);
            await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424);
            await q.walk('to curator', [{ x: CURATOR.x, z: CURATOR.z - 2, tol: 2 }]);
            await talkId('curator', NPC.curator, [], () => q.has(ITEM.stamped), CURATOR, 40);
            q.milestone('stamped');
            // Out by the museum's west door and the Varrock street to the east gate: lockeddoor1 (1591 at 3268,3435,
            // maps/m51_53.jm2) is on the SDK's shortest path and stays shut ("The door is locked tight"; trial t1 lost 241
            // ticks there).
            await q.walk('museum to exam centre', [{ x: 3244, z: 3439, tol: 2 }, { x: 3241, z: 3431, tol: 2 }, { x: 3272, z: 3430, tol: 2 },
                { x: 3289, z: 3400, tol: 3 }, { x: 3308, z: 3346, tol: 3 }, { x: EXAMINER.x, z: EXAMINER.z, tol: 3 }]);
        }
        // The stamped letter starts exam 1 at once; with no errands done it cannot pass (examiner.rs2:68-77, 256-270).
        // The stage is set before the questions, so the bot walks away from them.
        await talkId('examiner 2', NPC.examiner, [/vegetarianism/i, /small pink fish/i, /rubber chickens/i], () => !q.has(ITEM.stamped), EXAMINER, 80);
        q.milestone(2);
    }

    // A death takes the trowel, and only the examiner has another: an option of her talk at stages 3 and 4, and without a
    // question from stage 5 on (examiner.rs2 itexam_examiner_lost_trowel).
    const needTrowel = async (): Promise<void> => {
        if (q.has(ITEM.trowel)) return;
        await toExaminer();
        await talkId('new trowel', NPC.examiner, [/i have lost my trowel/i], () => q.has(ITEM.trowel), EXAMINER, 40);
        q.milestone('trowel');
    };
    // A resumed run before the cave needs the jar for the specimen tray and the talisman dig, and the trowel for the barrel
    // and the digs. It starts beside both. Exam 1 gives the first trowel.
    if (resumed && !at('') && at('talisman') && !q.has(ITEM.jar)) await specimenJar();
    if (resumed && !at('errands') && at('talisman')) await needTrowel();

    const worn = (id: number, slot: number): boolean => (q.st()?.equipment ?? []).some((e: any) => e.slot === slot && e.id === id);
    // The level-1 dig kit, in the pack or worn (the quest sweep packs an owned pair: sweep-plan.ts digOpalKitNeeds).
    const digKit = (): boolean => (q.has(ITEM.gloves) || worn(ITEM.gloves, HANDS)) && (q.has(ITEM.boots) || worn(ITEM.boots, FEET));
    // A failed cut consumes the gem (uncut_gem.rs2).
    const cutOpal = async (): Promise<void> => {
        if (!q.has(ITEM.chisel)) await q.fail('no chisel for uncut opal');
        const before = q.cnt(ITEM.uncutOpal);
        await closeDialog();
        await q.step('cut opal', () => q.useOnItem(ITEM.chisel, ITEM.uncutOpal),
            () => q.has(ITEM.opal) || q.cnt(ITEM.uncutOpal) < before, 6, 4);
        await closeDialog();
        if (!q.has(ITEM.opal)) console.log('PANS opal crushed');
    };
    const panForOpal = async (needSample: boolean) => {
        // Pan and search until rock sample 2: 3 in 40 a search (area_digsite.rs2:40-69).
        // The next action is sent as soon as the tray changes; the objbox is clicked only when that action is dropped.
        let pans = 0, dropped = 0;
        // With the dig kit the opal comes from level-1 digs after exam 1 (digForOpal): panning stops at the sample.
        const opalByDig = needSample && digKit();
        // The panning point's only op is op1 "Look" (all.loc), which runs [oploc1,panning_point].
        const pan = () => q.findLoc(l => PAN.some(t => t.x === l.x && t.z === l.z) && /panning point/i.test(l.name)) ?? q.findLoc(l => /panning point/i.test(l.name));
        for (let i = 0; i < 400; i++) {
            await q.guard('panning');
            const haveSample = !needSample || q.has(ITEM.s2);
            if (haveSample && q.has(ITEM.opal)) break;
            if (haveSample && q.has(ITEM.uncutOpal) && (q.has(ITEM.chisel) || !opalByDig)) {
                // Cut beside the panning point and search for a replacement only when no cut or uncut opal remains.
                await cutOpal();
                continue;
            }
            if (haveSample && opalByDig) break;
            if (!q.has(ITEM.tray) && !q.has(ITEM.trayMud)) {
                await q.walk('to tray', [{ x: 3369, z: 3378, tol: 1 }]);
                await pickup('tray', ITEM.tray);
            }
            await dropJunk(3);
            if (q.has(ITEM.trayMud)) {
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.trayMud)!, optionIndex: 2, reason: 'SDK' });
                await q.waitUntil(() => q.has(ITEM.tray), 4);
                if (!q.has(ITEM.tray)) { dropped++; await closeDialog(); }
                continue;
            }
            const p = pan();
            if (!p) { console.log(`WARN no panning point near ${x()},${z()}`); await q.walk('to pan', [{ x: 3377, z: 3374, tol: 1 }]); continue; }
            pans++;
            await q.opLoc(p, 1);
            await q.waitUntil(() => q.has(ITEM.trayMud), 10);
            if (!q.has(ITEM.trayMud)) { dropped++; await closeDialog(); }
        }
        if (needSample && !q.has(ITEM.s2)) await q.fail('rock sample 2');
        if (!q.has(ITEM.opal) && !opalByDig) await q.fail('opal');
        console.log(`PANS ${pans} dropped=${dropped} opalByDig=${opalByDig} FINDS ${tally(/within the mud|rock sample|plain mud/i)}`);
    };
    // A trowel on level-1 soil with the kit worn until the opal (1 dig in 12, p_delay(6) a dig).
    const digForOpal = async (): Promise<void> => {
        if (q.has(ITEM.uncutOpal) && q.has(ITEM.chisel)) await cutOpal();
        if (q.has(ITEM.opal)) return;
        for (const [label, id, slot] of [['wear gloves', ITEM.gloves, HANDS], ['wear boots', ITEM.boots, FEET]] as const) {
            if (!worn(id, slot)) await q.step(label, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => worn(id, slot), 3, 3);
        }
        const inL1 = (l: { x: number; z: number }) => L1.some(a => l.x >= a.x0 && l.x <= a.x1 && l.z >= a.z0 && l.z <= a.z1);
        let digs = 0;
        for (let i = 0; i < 150 && !q.has(ITEM.opal); i++) {
            await q.guard('opal dig');
            await dropJunk(3);
            const soil = q.findLoc(l => /soil/i.test(l.name) && inL1(l));
            if (!soil) { console.log(`WARN no level-1 soil near ${x()},${z()}`); await q.walk('to level 1 site', [{ x: 3362, z: 3405, tol: 1 }]); continue; }
            if (Math.max(Math.abs(x() - soil.x), Math.abs(z() - soil.z)) > 1) await q.walk('to soil tile', [{ x: soil.x, z: soil.z, tol: 1 }]);
            digs++;
            const t0 = q.T();
            await q.useOnLoc(ITEM.trowel, soil);
            // The workman's refusal is a chat page, without him a game message (area_digsite.rs2:258-276).
            const refused = () => msgSince(/need to be wearing leather/i, t0) || q.sawText(/where are your leather gloves|no leather boots: no digging/i);
            await q.waitUntil(() => msgSince(/you dig through the earth/i, t0) || refused(), 5);
            if (refused()) {
                await closeDialog();
                await q.fail('level-1 dig refused: the kit is not worn');
            }
            await q.waitUntil(() => msgSince(/^you find/i, t0) || q.has(ITEM.opal), 10);
        }
        if (!q.has(ITEM.opal)) await q.fail('opal');
        console.log(`OPAL_DIGS ${digs} FINDS ${tally(/^you find/i)}`);
    };

    // Pickpockets a workman until the pack holds `want`: rock sample 1, at stage 2 only, and a specimen brush, 3 picks in 11
    // at each stage (digsite_workman.rs2:48-116).
    const pickWorkman = async (want: readonly number[]): Promise<void> => {
        const done = () => want.every(id => q.has(id));
        let picks = 0;
        for (let i = 0; i < 60 && !done(); i++) {
            await q.guard('pickpocket');
            await dropJunk(3);
            const n = await findNpc('workman', NPC.workman);
            picks++;
            const t0 = q.T(), had = q.has(ITEM.s1);
            await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3, reason: 'SDK' });
            // The rock sample comes with an objbox and no game message; the other results are messages.
            await q.waitUntil(() => msgSince(/^you (steal|find a specimen|fail)/i, t0) || (!had && q.has(ITEM.s1)), 10);
            if (q.dialogOpen()) await closeDialog();
            // A failed pick stuns for 8 ticks (:67-81).
            if (msgSince(/fail to pick/i, t0)) await q.waitTicks(7);
        }
        if (!done()) await q.fail(`pickpocket: no ${want.filter(id => !q.has(id)).join(',')} after ${picks} picks`);
        console.log(`PICKS ${picks} FINDS ${tally(/^you (steal|find a specimen|fail)/i)}`);
    };

    // 2. Exam 1 errands: rock sample 3 (bush), 2 (panning), 1 (pickpocket); the brush too.
    if (at('errands')) {
        if (!q.has(ITEM.s3)) {
            await q.walk('to bush', [{ x: L.bush.x, z: L.bush.z + 1, tol: 1 }]);
            await q.step('bush', () => q.opLoc(L.bush, 1), () => q.has(ITEM.s3) || q.dialogOpen(), 12, 4);
            await q.converse([], () => q.has(ITEM.s3), 8);
        }
        q.milestone('s3');
        // The panning guide takes the tea (panning_guide.rs2:166-181); the tray lies at 3369,3378 (maps/m52_52.jm2 OBJ).
        await q.walk('to guide', [{ x: GUIDE.x - 2, z: GUIDE.z, tol: 2 }]);
        // A guide who has had his tea already teaches panning instead (panning_guide.rs2:4-12): a resumed stage 2 keeps
        // the staged tea then. That talk ends on a choice page (:48), where a click on "continue" is refused.
        if (q.has(ITEM.tea)) await talkId('panning guide', NPC.guide, [/how do i become invited/i, /^thank you/i], () => !q.has(ITEM.tea) || (q.sawText(/here to teach you how to pan for gold/i) && !q.dialogOpen()), GUIDE, 40);
        if (!q.has(ITEM.tray) && !q.has(ITEM.trayMud)) await pickup('tray', ITEM.tray);
        q.milestone('tea');
        await panForOpal(true);
        q.milestone('s2');
        await pickWorkman([ITEM.s1, ITEM.brush]);
        q.milestone('s1');
        // Each sample used on its student finishes the errand with no stage check (student1-3.rs2 opnpcu).
        await useOnId('student 1 sample', ITEM.s1, NPC.s1, () => !q.has(ITEM.s1));
        await useOnId('student 3 sample', ITEM.s2, NPC.s3, () => !q.has(ITEM.s2));
        await useOnId('student 2 sample', ITEM.s3, NPC.s2, () => !q.has(ITEM.s3));
        q.milestone('errands');
        await toExaminer();
        await talkId('exam 1', NPC.examiner, [/yes, i certainly am/i, /study of the earth, its contents/i, /all that have passed the appropriate/i, /gloves and boots to be worn/i],
            () => q.has(ITEM.trowel) && q.has(ITEM.cert1), EXAMINER, 80);
        q.milestone(3);
    }

    // 3. Exam 2: one talk with each student (the tips set the errands, student1-3.rs2); the barrel's liquid on the way.
    const fillVial = async (): Promise<void> => {
        if ([ITEM.liquid, ITEM.nitro, ITEM.mix1, ITEM.mix2, ITEM.compound].some((id) => q.has(id))) return;
        await needTrowel();
        await q.walk('to barrel', [{ x: L.barrel.x, z: L.barrel.z - 1, tol: 1 }]);
        await useLoc('barrel open', ITEM.trowel, L.barrel, () => q.sawText(/it's opened it/i), 20);
        await useLoc('barrel vial', ITEM.vial, L.barrel, () => q.has(ITEM.liquid), 20);
        q.milestone('liquid');
    };
    if (at('e2')) {
        await fillVial();
        await talkId('student 1 tip 2', NPC.s1, [], () => q.sawText(/correct rockpick usage/i));
        await talkId('student 3 tip 2', NPC.s3, [], () => q.sawText(/correct sample transportation/i));
        await talkId('student 2 tip 2', NPC.s2, [], () => q.sawText(/finds handling/i));
        await toExaminer();
        await talkId('exam 2', NPC.examiner, [/ready for the next exam/i, /rough form; kept only in sealed/i, /carefully handled, and gloves worn/i, /strike cleanly on its cleaving point/i],
            () => q.has(ITEM.cert2), EXAMINER, 80);
        q.milestone(4);
        // The expert names the liquid: nitroglycerin (arcaeological_expert.rs2:176-182).
        if (q.has(ITEM.liquid)) await useOnId('expert liquid', ITEM.liquid, NPC.expert, () => q.has(ITEM.nitro), EXPERT);
        if (q.has(ITEM.charcoal) && q.has(ITEM.pestle)) await q.step('grind charcoal', () => q.useOnItem(ITEM.pestle, ITEM.charcoal), () => q.has(ITEM.ground), 4, 4);
    }

    // 4. Exam 3: student 2 wants an opal (student2.rs2:253-283).
    if (at('e3')) {
        // The tip comes with the opal (student3.rs2:96-102); a resumed stage 4 where she has it already gives the tip on
        // the first talk.
        const opalTip = () => q.sawText(/samples cleaned and carried only in specimen jars/i);
        await talkId('student 2 opal ask', NPC.s2, [], () => (q.sawText(/turn up for you/i) || q.sawText(/did you bring me the opal/i) || opalTip()) && !q.dialogOpen());
        // Student 2 stands beside the level-1 site, where the kit digs the opal; without the kit the tray pans for it.
        if (!opalTip() && !q.has(ITEM.opal)) await (digKit() && q.has(ITEM.trowel) ? digForOpal() : panForOpal(false));
        await talkId('student 2 opal', NPC.s2, [], () => !q.has(ITEM.opal) && opalTip());
        await talkId('student 1 tip 3', NPC.s1, [], () => q.sawText(/specimen brush use:/i));
        await talkId('student 3 tip 3', NPC.s3, [], () => q.sawText(/technique for handling bones is/i));
        await toExaminer();
        await talkId('exam 3', NPC.examiner, [/ready for the last exam/i, /cleaned, and carried only in specimen jars/i, /carefully and slowly using short strokes/i, /handle bones very carefully/i],
            () => q.has(ITEM.cert3), EXAMINER, 80);
        q.milestone(5);
    }

    const ensureCharcoal = async () => {
        if (q.has(ITEM.charcoal) || q.has(ITEM.ground)) return;
        // The tray gives nothing to an account without the jar, which a death can take (area_digsite.rs2 [oploc2,specimen_tray]).
        if (!q.has(ITEM.jar)) await specimenJar();
        await q.walk('to specimen tray', [{ x: 3367, z: 3386, tol: 1 }]);
        for (let i = 0; i < 120 && !q.has(ITEM.charcoal); i++) {
            await q.guard('charcoal');
            await dropJunk(2);
            const tr = q.findLoc(l => l.id === 2375 && l.distance <= 8) ?? { id: 2375, x: 3367, z: 3387 };
            const t0 = q.T();
            await q.opLoc(tr, q.opIndex(tr, /search/i) || 2);
            await q.waitUntil(() => msgSince(/you sift through/i, t0) || q.has(ITEM.charcoal), 4);
            await q.waitUntil(() => msgSince(/you find/i, t0) || q.has(ITEM.charcoal), 8);
        }
        if (!q.has(ITEM.charcoal)) await q.fail('charcoal');
    };

    // 5. The talisman: a trowel on level 3 soil, with the jar and the brush; 1 in 20 a dig (area_digsite.rs2:400-454).
    if (at('talisman')) {
        // The digs give no second talisman to an account whose expert has seen one: he writes his letter again, an option that
        // his talk offers only then (arcaeological_expert.rs2). His other page ends the talk.
        if (resumed && FROM === 'talisman' && !q.has(ITEM.invite) && !q.has(ITEM.talisman)) {
            const notOffered = (): boolean => { const o: any[] = q.s.sdk.getDialog()?.options ?? []; return o.length > 2 && !o.some(p => /lost the letter/i.test(p.text)); };
            await talkId('expert letter', NPC.expert, [/i lost the letter you gave me/i], () => q.has(ITEM.invite) || notOffered(), EXPERT, 40);
        }
        await ensureCharcoal();
        // A resumed stage 5 can hold the expert's letter already.
        if (!q.has(ITEM.invite)) {
            if (!q.has(ITEM.brush)) await pickWorkman([ITEM.brush]);
            await q.walk('to level 3 site', [{ x: 3354, z: 3403, tol: 1 }]);
            let digs = 0;
            for (let i = 0; i < 300 && !q.has(ITEM.talisman); i++) {
                await q.guard('dig');
                await dropJunk(3, TALISMAN_KEEP_MAX);
                if (free() === 0) await q.fail(`talisman dig: the pack is full (${q.inv().map(i => i.id).join(',')})`);
                const soil = q.findLoc(l => /soil/i.test(l.name) && l.x >= L3.x0 && l.x <= L3.x1 && l.z >= L3.z0 && l.z <= L3.z1);
                if (!soil) { console.log(`WARN no soil near ${x()},${z()}`); await q.walk('to soil', [{ x: 3353, z: 3406, tol: 1 }]); continue; }
                digs++;
                if (digs % 20 === 0) console.log(`DIGS ${digs} t=${q.T()} inv=${q.inv().map(i => i.id).join(',')} FINDS ${tally(/^you find|strange talisman/i)}`);
                // The next dig is sent the tick the find shows; a level-up page there is clicked by the tick hook. Stand next to the
                // selected soil tile first so useOnLoc does not lose 3+ ticks walking up and trigger a redundant retry.
                if (Math.max(Math.abs(x() - soil.x), Math.abs(z() - soil.z)) > 1) {
                    await q.walk('to soil tile', [{ x: soil.x, z: soil.z, tol: 1 }]);
                }
                const t0 = q.T();
                await q.useOnLoc(ITEM.trowel, soil);
                await q.waitUntil(() => msgSince(/you dig through the earth/i, t0), 5);
                if (!msgSince(/you dig through the earth/i, t0)) {
                    q.stats.retries++;
                    const d: any = q.s.sdk.getDialog();
                    if (d?.isOpen && !d.isWaiting) await q.s.sdk.sendClickDialog(0);
                    await q.useOnLoc(ITEM.trowel, soil);
                    await q.waitUntil(() => msgSince(/you dig through the earth/i, t0), 8);
                }
                await q.waitUntil(() => msgSince(/^you find|clean your find/i, t0) || q.has(ITEM.talisman), 10);
                if (q.has(ITEM.talisman)) await closeDialog();
            }
            if (!q.has(ITEM.talisman)) await q.fail('talisman');
            console.log(`DIGS ${digs} FINDS ${tally(/^you find|strange talisman/i)}`);
            q.milestone('talisman');
            await useOnId('expert talisman', ITEM.talisman, NPC.expert, () => q.has(ITEM.invite), EXPERT, 60);
        }
        // Any surface workman takes the letter and gives the permit (digsite_workman.rs2:118-126).
        await useOnId('workman permit', ITEM.invite, NPC.workman, () => !q.has(ITEM.invite));
        q.milestone(6);
    }

    // The two caves below the dig lie side by side: the private dig in the west (winch 2), the altar cave in the east
    // (winch 1). `inCave` says which one the bot stands in.
    const inCave = (): 'private' | 'altar' | undefined => (z() < 9000 ? undefined : x() < 3360 ? 'private' : 'altar');
    const leaveCave = async (): Promise<void> => {
        const cave = inCave();
        if (!cave) return;
        const ladder = cave === 'private' ? L.ladderPriv : L.ladderAltar;
        // The blast moves the bot to the same cave one map square south.
        const l = { ...ladder, z: z() < 9792 ? ladder.z - 64 : ladder.z };
        await q.walk(`to ${cave} ladder`, [{ x: l.x, z: l.z + 1, tol: 1 }]);
        await q.climb(`${cave} ladder up`, () => q.locAt(l.x, l.z) ?? l, /climb/i, () => !inCave());
    };
    // The client does not get %itexam_bits, so a resumed run cannot read whether a winch holds its rope. A rope used on a
    // tied winch 2 goes down into the altar cave (area_digsite.rs2:656-670). To operate an untied winch only gives the
    // line that the bucket does not reach the bottom.
    const winchDown = async (n: 1 | 2): Promise<void> => {
        const winch = n === 1 ? L.winch1 : L.winch2;
        if (resumed && !at('talisman')) {
            const t0 = q.T();
            await q.step(`winch ${n} rope`, () => q.opLoc(winch, 1), () => !!inCave() || msgSince(/does not reach the bottom/i, t0), 15, 4);
            console.log(`DIG_WINCH ${JSON.stringify({ winch: n, tied: !!inCave() })}`);
            if (inCave()) return;
            await closeDialog();
        }
        const ropes = q.cnt(ITEM.rope);
        await useLoc(`rope winch ${n}`, ITEM.rope, winch, () => q.cnt(ITEM.rope) < ropes, 20);
        await q.step(`winch ${n} down`, () => q.opLoc(winch, 1), () => !!inCave(), 15, 4);
    };

    // 6. The private dig: the chest key and an arcenia root; the chest's powder; the expert; the compound. A resumed run
    // leaves out each part whose result is in the pack.
    if (at('cave') && !q.has(ITEM.compound)) {
        const powderDone = () => [ITEM.powder, ITEM.nitrate, ITEM.mix1, ITEM.mix2].some((id) => q.has(id));
        const wantKey = !powderDone() && !q.has(ITEM.key);
        if (inCave() !== 'private' && (wantKey || !q.has(ITEM.root))) {
            await leaveCave();
            await q.walk('to winch 2', [{ x: L.winch2.x, z: L.winch2.z - 1, tol: 1 }]);
            await winchDown(2);
        }
        q.milestone('private');
        if (wantKey) await talkId('workman 2 key', NPC.workman2, [/invited to research here/i, /find a chest key/i, /don't suppose i could use it/i, /^please\?$/i, /aww\.\.\. go on/i, /^pretty please!$/i, /sugar on top/i],
            () => q.has(ITEM.key), { x: 3352, z: 9820 }, 80);
        if (!q.has(ITEM.root)) {
            const r = ground(ITEM.root)[0];
            console.log(`ROOTS ${ground(ITEM.root).map((g: any) => `${g.x},${g.z} r=${g.reachable}`).join(' ')} TABLETS ${ground(ITEM.tablet).map((g: any) => `${g.x},${g.z} r=${g.reachable}`).join(' ')}`);
            if (r) await pickup('root', ITEM.root);
        }
        if (resumed) await leaveCave();
        else await q.climb('private ladder up', () => q.locAt(L.ladderPriv.x, L.ladderPriv.z), /climb/i, () => z() < 9000);
        q.milestone('key');
        if (!powderDone()) {
            await q.walk('to chest', [{ x: L.chest.x - 1, z: L.chest.z, tol: 1 }]);
            // area_digsite.rs2:784-787: inv_del(digchestkey) runs before p_delay(0); loc_change(digchestopen 2360).
            await useLoc('chest key', ITEM.key, L.chest, () => !q.has(ITEM.key) && q.locAt(L.chest.x, L.chest.z)?.id === 2360, 20);
            await q.step('chest search', () => { const c = q.locAt(L.chest.x, L.chest.z) ?? { id: 2360, x: L.chest.x, z: L.chest.z }; return q.opLoc(c, q.opIndex(c, /search/i)); }, () => q.has(ITEM.powder), 15, 4);
            await closeDialog();
        }
        q.milestone('powder');
        if (resumed) await fillVial();
        if (!q.has(ITEM.nitro) && q.has(ITEM.liquid)) await useOnId('expert liquid', ITEM.liquid, NPC.expert, () => q.has(ITEM.nitro), EXPERT);
        if (q.has(ITEM.powder)) await useOnId('expert powder', ITEM.powder, NPC.expert, () => q.has(ITEM.nitrate), EXPERT);
        // The compound (itexam_chemistry.rs2): nitroglycerin into the nitrate, ground charcoal, the root.
        if (!q.has(ITEM.ground) && !q.has(ITEM.mix2)) {
            await ensureCharcoal();
            await q.step('grind charcoal', () => q.useOnItem(ITEM.pestle, ITEM.charcoal), () => q.has(ITEM.ground), 4, 4);
        }
        if (!q.has(ITEM.mix1) && !q.has(ITEM.mix2)) await q.step('mix 1', () => q.useOnItem(ITEM.nitro, ITEM.nitrate), () => q.has(ITEM.mix1), 4, 4);
        if (!q.has(ITEM.mix2)) await q.step('mix 2', () => q.useOnItem(ITEM.ground, ITEM.mix1), () => q.has(ITEM.mix2), 4, 4);
        if (!q.has(ITEM.root)) await q.fail('no arcenia root');
        await q.step('mix 3', () => q.useOnItem(ITEM.root, ITEM.mix2), () => q.has(ITEM.compound), 4, 4);
        await closeDialog();
        q.milestone('compound');
    }
    const toAltarCave = async (): Promise<void> => {
        if (inCave() !== 'altar') {
            await leaveCave();
            await q.walk('to winch 1', [{ x: L.winch1.x + 1, z: L.winch1.z, tol: 1 }]);
            await winchDown(1);
        }
        q.milestone('altar');
    };
    // 7. The altar cave: the compound on the bricks, the tinderbox from 3379,9826 (area_digsite.rs2:714-767).
    if (at('ignite')) {
        await toAltarCave();
        console.log(`TABLETS ${ground(ITEM.tablet).map((g: any) => `${g.x},${g.z} r=${g.reachable}`).join(' ')}`);
        await q.walk('to bricks', [{ x: L.bricks.x, z: L.bricks.z + 1, tol: 0 }]);
        if (at('cave')) await useLoc('compound', ITEM.compound, L.bricks, () => !q.has(ITEM.compound), 20);
        q.milestone(7);
        if (!(x() === L.bricks.x && z() === L.bricks.z + 1)) await q.dash('blast tile', L.bricks.x, L.bricks.z + 1, 0, 15);
        await q.step('tinderbox', () => q.useOnLoc(ITEM.tinderbox, L.bricks), () => z() < 9792 && z() > 9000, 30, 3);
        await closeDialog();
        q.milestone(8);
    }
    if (at('tablet')) {
        // The stone tablet lies at 3374,9747 (maps/m52_152.jm2 OBJ), past the blown bricks (3379,9761).
        if (!q.has(ITEM.tablet)) {
            if (inCave() !== 'altar') await toAltarCave();
            await q.walk('to tablet', [{ x: 3379, z: 9758, tol: 1 }, { x: 3374, z: 9748, tol: 1 }]);
            await pickup('tablet', ITEM.tablet);
        }
        q.milestone('tablet');
        if (inCave()) {
            await q.walk('to ladder', [{ x: 3379, z: 9758, tol: 1 }, { x: L.ladderAltarB.x, z: L.ladderAltarB.z + 1, tol: 1 }]);
            await q.climb('altar ladder up', () => q.locAt(L.ladderAltarB.x, L.ladderAltarB.z) ?? L.ladderAltarB, /climb/i, () => z() < 9000);
        }
        await useOnId('expert tablet', ITEM.tablet, NPC.expert, () => questDone || !q.has(ITEM.tablet), EXPERT, 60);
        await q.waitUntil(() => questDone, 10);
        await closeDialog();
        q.milestone(9);
    }
    const prayBase = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    const prayPts = () => q.st()?.prayers?.prayerPoints ?? q.s.sdk.getSkill('Prayer')?.level ?? prayBase;
    if (questDone && prayBase > 1 && prayPts() <= Math.min(30, Math.floor(prayBase / 2))) {
        await q.walk('duel arena altar', [{ x: 3376, z: 3284, tol: 2 }]);
        for (let i = 0; i < 3 && prayPts() < prayBase; i++) {
            const altar = q.findLoc((l: any) => /altar/i.test(l.name) && Math.abs(l.x - 3376) <= 3 && Math.abs(l.z - 3285) <= 3);
            if (!altar) { await q.waitTicks(1); continue; }
            await q.opLoc(altar, q.opIndex(altar, /pray/i));
            await q.waitUntil(() => prayPts() >= prayBase, 10);
        }
    }
    off();
    if (questDone) await redberryStop(q);
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
