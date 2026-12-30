// Prince Ali Rescue from preset quest_prince (in the Al Kharid palace beside Hassan; Haggis at the qp-filler row: every
// skill 99, the combat rune set; wool, dye, skirt, rope, clay, bronze bar, beers, the paste set and 4 Lumbridge
// teleports' runes from a helper). Reward: 3 QP, 700 coins, free passage through the toll gate (quest_prince.rs2:54-58).
// Varp %princequest (273): 0 -> 10 Hassan, 20 Osman, 30 Leela (key and disguise), 40 Joe drunk, 50 Keli tied,
// 100 the prince out, 110 Hassan (queued completion). Varp %prince_keystatus: 1 key made (Osman), 2 claimed (Leela).
// Server truth: areas/area_alkharid/scripts/hassan.rs2, osman.rs2, border_gate.rs2; areas/area_draynor/scripts/
// ned.rs2, aggie.rs2, lady_keli.rs2, leela.rs2, joe_guard.rs2, prince_ali.rs2; quests/quest_prince/scripts/quest_prince.rs2.
// A started journal runs this script again (packages/workers/src/quest/resume.ts princeJournalStage) with
// PRINCE_FROM=<stage>: it skips each talk done, and at 20 each disguise part it holds; Leela first, who gives the key
// when Osman made it. Benches: extra:sweep-prince-resume-*.
import { openQuest, type PlanToken } from './quest-lib';
import { coinsMissing } from '../../packages/workers/src/quest/prep-utils';
import { PRINCE_BEER_MIN, princeBeerTarget, princeGoesOnOutside } from '../../packages/workers/src/quest/sweep-needs';

const HASSAN = { x: 3302, z: 3163 };
const OSMAN = { x: 3286, z: 3180 };
const KELI = { x: 3128, z: 3244 };
const JOE = { x: 3123, z: 3245 };
const NED = { x: 3100, z: 3258 };
const AGGIE = { x: 3086, z: 3259 };
const LEELA = { x: 3113, z: 3263 };
const RUSTY_ANCHOR_BARTENDER = { x: 3045, z: 3257 };        // area_port_sarim/scripts/bartender.rs2:1-41 (2 gp/beer)
const RUSTY_ANCHOR_STAND = { x: 3048, z: 3257 };            // open pub floor east of bar counter (maps/m47_50.jm2)
const RUSTY_ANCHOR_DOOR = { x: 3053, z: 3259 };             // east pub door loc_1531 (maps/m47_50.jm2:7806)
// bartender.rs2:7-41: p_choice2("Could I buy a beer please?", 1) -> chatplayer -> chatnpc -> chatplayer -> inv_add + mesbox.
const RUSTY_ANCHOR_BEER_PLAN: readonly PlanToken[] = [2461, 'R', 'R', 'R', 'R'];
const GATE = { x: 3268, z: 3227 };                          // Al Kharid toll gate (border_gate.rs2, 10 coins)
const ALIDOOR = { id: 2881, x: 3123, z: 3243 };            // the cell door, north wall of 3123,3243 (maps/m48_50.jm2)
const ITEM = { wool: 1759, dye: 1765, skirt: 1013, rope: 954, clay: 1761, bar: 2349, beer: 1917, wig: 2421, blond: 2419, paste: 2424, print: 2423, key: 2418, coins: 995, barcrawlCard: 455 };

const q = await openQuest({ cap: 2000, lumbridgeOk: true, burst: true });
const FROM = q.stageFrom('PRINCE_FROM');
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = (): number => q.pos()?.worldX ?? 0;
    const z = (): number => q.pos()?.worldZ ?? 0;
    const near = (tx: number, tz: number, tol: number): boolean => typeof q.near === 'function' ? q.near(tx, tz, tol) : Math.max(Math.abs(x() - tx), Math.abs(z() - tz)) <= tol;
    const lumbridge = (label: string, walkTo?: { x: number; z: number }) => q.teleport(label, 'magic:lumbridge_teleport', 3221, 3218, walkTo ? { walkTo } : undefined);
    // The toll gate from the Lumbridge side: the guard's talk; "Yes, ok." pays 10 coins, free once the prince is out.
    const tollGate = async (free = false): Promise<void> => {
        if (x() >= GATE.x) return;
        const plan: readonly PlanToken[] = free ? ['R', 'R'] : ['R', 'R', 2473, 'R'];
        if (!near(GATE.x - 1, GATE.z, 1)) await q.walk('to toll gate', [{ x: GATE.x - 1, z: GATE.z, tol: 1 }]);
        for (let i = 0; i < 4 && x() < GATE.x; i++) {
            await q.guard('toll gate');
            const g = q.findLoc(l => /gate/i.test(l.name) && l.x === GATE.x && Math.abs(l.z - GATE.z) <= 1);
            if (!g) { console.log('WARN no toll gate loc'); await q.waitTicks(1); continue; }
            await q.opLoc(g, q.opIndex(g, /open|pay/i));
            await q.waitUntil(() => q.dialogOpen() || x() >= GATE.x, 10);
            if (x() >= GATE.x) break;
            await q.converse([/^yes, ok/i], () => x() >= GATE.x && !q.dialogOpen(), 30, true, i === 0 ? plan : undefined);
        }
        if (x() < GATE.x) await q.fail('toll gate');
    };
    // Jail guards (vislevel 26) are huntmode=aggressive_melee (area_draynor configs); a guard's hit closes the talk.
    // The bot kills any guard in combat within 3 tiles first; low-Attack bow accounts wield their bow and QUEST_ARROWS.
    // A guard has 32 hitpoints (draynor.npc jailguard): about ten Fire Strikes, so the fight runs until it dies.
    const clearGuards = async (): Promise<void> => {
        for (let t = 0; t < 150; t++) {
            const g: any = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^jail guard$/i.test(n.name) && n.inCombat && n.distance <= 3 && n.reachable !== false);
            if (!g) return;
            await q.attackNpc(g, { keepTarget: true });
            await q.waitTicks(1);
        }
    };
    // A talk that waits for the dialog to open (up to 15 ticks) beside the NPC before counting shut ticks.
    const talkWait = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, maxTicks = 80, useItem?: number, beforeAttempt?: () => void): Promise<void> => {
        for (let i = 0; i < 4 && !ok(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            if (i > 0 && useItem === ITEM.beer) {
                // Joe keeps the first beer if a hit closes the dialogue, even at max combat.
                if (q.cnt(ITEM.beer) < PRINCE_BEER_MIN) {
                    if (inJail(x(), z())) await jailDoor();
                    await ensureBeers(true);
                    await q.walk('return to Joe', [{ x: 3128, z: 3247, tol: 1 }]);
                    await jailDoor();
                }
                await shutJail([re]);
            }
            await clearGuards();
            let n = q.npc(re);
            if (!n) { await q.walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]); n = q.npc(re); }
            if (!n) continue;
            if (n.reachable === false && !jailDoorOpen() && (inJail(x(), z()) || inJail(home.x, home.z))) {
                await jailDoor();
                await clearGuards();
                n = q.npc(re);
                if (!n) continue;
            }
            beforeAttempt?.();
            const usingItem = useItem !== undefined && q.has(useItem);
            const tr: any = usingItem ? await q.useOnNpc(useItem!, n) : await q.talkTo(n);
            if (tr && tr.success === false) console.log(`WARN talk ${label}: ${tr.reason ?? ''} ${tr.message ?? ''}`);
            // Wait for the NPC's own dialog: open, and the bot beside the NPC.
            const close = () => { const m: any = q.npc(re); return !!m && q.cheb(m.x, m.z) <= 1; };
            await q.waitUntil(() => (q.dialogOpen() && close()) || ok(), 15);
            if (ok()) return;
            if (q.dialogOpen() && !close()) { const d: any = q.s.sdk.getDialog(); console.log(`WARN ${label} far dialog: ${(d?.text ?? '').slice(0, 60)} opts=${(d?.options ?? []).map((o: any) => o.text).join('|').slice(0, 80)}`); }
            if (!q.dialogOpen()) { const m: any = q.npc(re); console.log(`WARN ${label} no dialog: npc ${m?.x},${m?.z} me ${x()},${z()} t=${q.T()} op=${JSON.stringify(q.st()?.opFeedback ?? {})}`); continue; }
            const planned = i === 0 || usingItem ? q.planFor(label) : undefined;
            let shut = 0;
            await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 3; }, maxTicks, true, planned);
            if (!ok()) console.log(`WARN ${label} talk ended t=${q.T()} last pages: ${q.st()?.recentDialogs?.slice(-2).map((d: any) => (d.text ?? []).join(' ').slice(0, 60)).join(' | ')}`);
        }
        if (!ok()) await q.fail(`talk ${label}`);
    };
    // The jail's front door (loc_1536 at 3128,3246, north wall): opened by tile before a talk inside.
    const jailDoor = () => q.openDoor('jail door', 3128, 3246);
    // The jail guards 447 to 449 are huntmode=aggressive_melee (draynor.npc), so they attack every player regardless of combat
    // level and every melee hit closes an open dialog (npc_combat_melee.rs2:36 if_close). Shut the jail door and clear
    // inside guards at any combat level, using Protect from Melee whenever Prayer >= 43.
    const PROTECT_MELEE = 14;
    const protectMelee = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn()) return;
        const p = q.st()?.prayers;
        if (on && ((q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43 || (p?.prayerPoints ?? 0) <= 0)) return;
        if (!!p?.activePrayers?.[PROTECT_MELEE] !== on) await q.s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_MELEE, reason: 'SDK' });
    };
    // Every NPC melee hit closes the player's dialog before Protect from Melee blocks its damage (npc_combat_melee.rs2:36
    // if_close), so a hunted account talks only with no guard beside it. The guards spawn outside the jail (3121,3249 and
    // 3127,3248, knowledge/npcs.json) and Keli and Joe inside, so the account waits for Keli inside, leads a guard that
    // wandered in out, steps in and shuts the door (the live strict run's way, .practice/ironman-live-run/sweep2-live.ts).
    // The door loc_1536 is on the north edge of 3128,3246, so the jail runs to z 3246. Fighting the guards at combat 13
    // with 20 Fire Strikes and Protect from Melee ended at the hitpoint floor (hosted run 47442041466, seed 9).
    const inJail = (px: number, pz: number) => px >= 3122 && px <= 3130 && pz >= 3240 && pz <= 3246;
    const guardInside = () => (q.st()?.nearbyNpcs ?? []).some((n: any) => /^jail guard$/i.test(n.name ?? '') && inJail(n.x, n.z));
    // Keli and Joe wander too, out of an open door (Joe stood outside a shut jail at hosted run 47445328295, seed 8): the
    // door shuts only with every NPC the visit needs inside, and opens again for one left outside.
    const allInside = (need: readonly RegExp[]) => need.every(re => { const n: any = q.npc(re); return !n || inJail(n.x, n.z); });
    const jailDoorOpen = () => q.findLoc((l: any) => Math.abs(l.x - 3128) <= 1 && Math.abs(l.z - 3246) <= 1 && (l.optionsWithIndex ?? []).some((o: any) => /^close$/i.test(o.text)));
    const hunted = () => true;
    // A guard that does not follow the account out (two leads) is shut in with it and fought under Protect from Melee:
    // blocked hits do no damage, and the sweep brings 15 Fire Strikes (QUEST_CASTS). A guard stayed inside through ten
    // leads and Protect from Melee ran dry at hosted run 47444408352, seed 7.
    const shutJail = async (need: readonly RegExp[]): Promise<void> => {
        if (!hunted()) return;
        const canClearFast = (q.s.sdk.getSkill('Attack')?.baseLevel ?? 1) >= 40;
        let leads = canClearFast ? 2 : 0, waitNeed = 0;
        const goOnOutside = () => princeGoesOnOutside(need.flatMap(re => {
            const n: any = q.npc(re);
            return n ? [{ inside: inJail(n.x, n.z), reachable: n.reachable !== false }] : [];
        }), canClearFast, waitNeed);
        for (let i = 0; i < 12; i++) {
            if (goOnOutside()) {
                // A guard's hit closes the talk. Each try of the talk and of the rope kills the guard first (clearGuards).
                const guards = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^jail guard$/i.test(n.name ?? '') && n.distance <= 3).length;
                console.log(`PRINCE_OUTSIDE ${JSON.stringify({ need: need.map(re => { const n: any = q.npc(re); return n && [n.x, n.z]; }), guards, waited: waitNeed, t: q.T() })}`);
                return;
            }
            const inside = inJail(x(), z());
            if (inside && !jailDoorOpen() && !guardInside() && allInside(need)) return;
            if (inside && !jailDoorOpen() && !allInside(need)) {
                if (waitNeed++ >= 2) return;
                await jailDoor();
                await q.waitUntil(() => allInside(need) || (canClearFast && goOnOutside()), 10);
                continue;
            }
            if (inside && !jailDoorOpen()) {
                await protectMelee(true);
                for (let t = 0; t < 150 && guardInside(); t++) {
                    const g: any = (q.st()?.nearbyNpcs ?? []).find((n: any) => /^jail guard$/i.test(n.name ?? '') && inJail(n.x, n.z));
                    if (g) await q.attackNpc(g, { keepTarget: true });
                    await q.waitTicks(1);
                }
                continue;
            }
            if (inside && guardInside() && leads++ < 2) {
                await q.walk('jail door step', [{ x: 3128, z: 3246, tol: 0 }]);
                await jailDoor();
                await q.walk('lure guard out', [{ x: 3128, z: 3252, tol: 1 }]);
                await q.waitUntil(() => !guardInside(), 10);
                continue;
            }
            if (!guardInside() && !allInside(need)) {
                if (waitNeed++ >= 2) break;
                await q.waitUntil(() => allInside(need), 10);
                if (!allInside(need)) continue;
            }
            if (!inside) {
                await jailDoor();
                await q.walk('into jail', [{ x: 3128, z: 3245, tol: 0 }]);
                continue;
            }
            const d = jailDoorOpen();
            if (d) { await q.opLoc(d, q.opIndex(d, /^close$/i)); await q.waitTicks(2); }
        }
        console.log(`WARN jail not shut: inside=${inJail(x(), z())} open=${!!jailDoorOpen()} guard=${guardInside()} needInside=${allInside(need)}`);
    };
    // Protect from Melee drains a point each 5 ticks; a hunted account fills its Prayer at the Lumbridge church altar
    // (3243,3208) after the Lumbridge teleport before each jail visit (27 points ran dry at hosted run 47444408352, seed 7).
    const fillPrayer = async (): Promise<void> => {
        const pts = () => q.st()?.prayers?.prayerPoints ?? 0, max = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if (!hunted() || max < 43 || (q.prayerGuardOn() ? pts() >= 5 : pts() >= max)) return;
        await q.walk('to lumbridge altar', [{ x: 3243, z: 3208, tol: 2 }]);
        const altar = q.findLoc((l: any) => /altar/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some((o: any) => /^pray/i.test(o.text)));
        if (!altar) { console.log('WARN no altar in view at Lumbridge'); return; }
        await q.opLoc(altar, q.opIndex(altar, /^pray/i));
        await q.waitUntil(() => pts() >= max, 20);
    };
    // Buy Joe's beers (2 gp each) from the Rusty Anchor Inn bartender (3045,3257), 34 tiles west of Aggie (3086,3259),
    // instead of walking to Barbarian Village Longhall during sweep staging (sweep-needs.ts QUEST_OPTIONAL).
    const ensureBeers = async (returnToJail = false): Promise<void> => {
        const target = returnToJail ? PRINCE_BEER_MIN : princeBeerTarget(
            q.s.sdk.getSkill('Attack')?.baseLevel ?? 1,
            q.st()?.player?.combatLevel ?? 3,
        );
        if (q.cnt(ITEM.beer) >= target) return;
        const missing = target - q.cnt(ITEM.beer);
        if (q.cnt(ITEM.coins) < missing * 2) {
            if (q.cnt(ITEM.beer) >= PRINCE_BEER_MIN) return;
            await q.fail(coinsMissing('The beer of the Rusty Anchor', q.cnt(ITEM.coins), missing * 2));
        }
        await q.walk('to rusty anchor', [{ x: RUSTY_ANCHOR_STAND.x, z: RUSTY_ANCHOR_STAND.z, tol: 2 }]);
        for (let b = 0; b < 6 && q.cnt(ITEM.beer) < target && q.cnt(ITEM.coins) >= 2; b++) {
            const before = q.cnt(ITEM.beer);
            await q.talk(
                'rusty anchor beer',
                /^bartender$/i,
                [/could i buy a beer please/i],
                () => q.cnt(ITEM.beer) > before,
                RUSTY_ANCHOR_BARTENDER,
                40,
                false,
                q.has(ITEM.barcrawlCard) ? undefined : RUSTY_ANCHOR_BEER_PLAN,
            );
        }
        if (q.cnt(ITEM.beer) < PRINCE_BEER_MIN) await q.fail(`rusty anchor beers ${q.cnt(ITEM.beer)}/${target}`);
        if ((returnToJail || !q.canCast('magic:lumbridge_teleport')) && q.shutAt?.(RUSTY_ANCHOR_DOOR.x, RUSTY_ANCHOR_DOOR.z)) {
            await q.openDoor('rusty anchor door out', RUSTY_ANCHOR_DOOR.x, RUSTY_ANCHOR_DOOR.z);
        }
    };

    // 1. Hassan: "Can I help you? You must need some help here in the desert." sets 10 (hassan.rs2:1-10).
    if (FROM < 10) {
        await q.talk('hassan 1', /^hassan$/i, [/can i help you/i], () => q.sawText(/see the spymaster, osman/i), HASSAN);
        q.milestone(10);
    }

    // 2. Osman: the first thing, then "Okay, I better go find some things." sets 20 (osman.rs2:56-105).
    if (FROM < 20) {
        await q.walk('to osman', [{ x: OSMAN.x + 1, z: OSMAN.z - 1, tol: 2 }]);
        await q.talk('osman 1', /^osman$/i, [/first thing i must do/i, /better go find some things/i], () => q.sawText(/don't forget to find leela/i), OSMAN, 80);
        q.milestone(20);
    }

    // From 30 a death can have taken the key, the wig or the paste. The prince takes all three (100). Bench extra:sweep-prince-resume-40-lost.
    const lostKit = FROM >= 30 && FROM < 100 && [ITEM.key, ITEM.blond, ITEM.paste].some(id => !q.has(id));
    if (lostKit) console.log(`PRINCE_KIT_AGAIN ${JSON.stringify([ITEM.key, ITEM.blond, ITEM.paste].filter(id => !q.has(id)))}`);
    if (FROM < 30 || lostKit) {
        // A resume at 20 with no key and no print asks Leela first: she gives the key once Osman made it, or for 15 coins
        // when it was lost (leela.rs2:10-29); else her talk ends on a choice, and the last one closes it.
        let probed = false;
        if (FROM >= 20 && !q.has(ITEM.key) && !q.has(ITEM.print)) {
            probed = true;
            await lumbridge('lumbridge teleport leela', { x: LEELA.x + 1, z: LEELA.z - 1 });
            if (!near(LEELA.x + 1, LEELA.z - 1, 2)) await q.walk('to leela', [{ x: LEELA.x + 1, z: LEELA.z - 1, tol: 2 }]);
            await talkWait('leela probe', /^leela$/i, [/rest of the escape equipment/i], () => !q.dialogOpen() && (q.has(ITEM.key) || q.sawText(/know all that we need to make the break/i)), LEELA, 40);
            console.log(`PRINCE_LEELA_PROBE ${JSON.stringify({ key: q.has(ITEM.key) })}`);
        }
        const needKey = !q.has(ITEM.key);

        // 3. Draynor: Keli shows the key and the soft clay takes its print (lady_keli.rs2:209-311).
        if (needKey && !q.has(ITEM.print)) {
            if (!probed) await lumbridge('lumbridge teleport 1', { x: 3128, z: 3247 });
            await fillPrayer();
            await q.walk('to jail', [{ x: 3128, z: 3247, tol: 1 }]);
            await protectMelee(true);
            await jailDoor();
            await shutJail([/^lady keli$/i]);
            await talkWait('keli', /^lady keli$/i, [/you are famous in runescape/i, /latest plan/i, /will not try to get him out/i, /could i see the key/i, /touch the key/i], () => q.has(ITEM.print), KELI, 80);
            if (hunted()) await jailDoor();
            await protectMelee(false);
            q.milestone('print');
        }
        // 4. Ned makes the wig from 3 balls of wool (ned.rs2:104-121); the yellow dye on it (quest_prince.rs2:1-12).
        // A resume away from Draynor (the start tile is Hassan's palace) teleports there first.
        const toDraynor = async () => { if (x() >= GATE.x) await lumbridge('lumbridge teleport draynor', { x: NED.x + 1, z: NED.z - 1 }); };
        if (!q.has(ITEM.blond)) {
            await toDraynor();
            if (!q.has(ITEM.wig)) {
                await q.walk('to ned', [{ x: NED.x + 1, z: NED.z - 1, tol: 1 }]);
                await q.openDoor('ned door', 3101, 3258);
                await q.talk('ned', /^ned$/i, [/other things from wool/i, /some sort of wig/i, /please, make me a wig/i], () => q.has(ITEM.wig), NED, 60);
            }
            await q.useOnItem(ITEM.dye, ITEM.wig);
            // 5. Aggie mixes the skin paste (aggie.rs2:25-33, 140-154).
            if (!q.has(ITEM.paste)) await q.walk('to aggie', [{ x: AGGIE.x + 1, z: AGGIE.z - 1, tol: 1 }]);
            if (!q.has(ITEM.blond)) await q.step('dye wig', () => q.useOnItem(ITEM.dye, ITEM.wig), () => q.has(ITEM.blond), 3, 4);
            q.milestone('wig');
        }
        if (!q.has(ITEM.paste)) {
            await toDraynor();
            await q.walk('to aggie', [{ x: AGGIE.x + 1, z: AGGIE.z - 1, tol: 1 }]);
            await q.openDoor('aggie door', 3088, 3258);
            await q.talk('aggie', /^aggie$/i, [/make skin paste/i, /mix me some skin paste/i], () => q.has(ITEM.paste), AGGIE, 60);
            q.milestone('paste');
        }
        if (x() < GATE.x && FROM < 40) await ensureBeers();

        // 6. Al Kharid: Osman takes the print and the bar; the key is made (osman.rs2:107-126).
        if (needKey) {
            if (x() < GATE.x) await lumbridge('lumbridge teleport 2', { x: GATE.x - 1, z: GATE.z });
            await tollGate(false);
            await q.walk('to osman 2', [{ x: OSMAN.x + 1, z: OSMAN.z - 1, tol: 2 }]);
            await q.talk('osman 2', /^osman$/i, [/try to find the other items/i], () => !q.has(ITEM.print), OSMAN, 60);
            q.milestone('keymade');
        }

        // 7. Draynor: Leela gives the key and, with the disguise in the pack, sets 30 (leela.rs2:10-37).
        if (x() >= GATE.x) await lumbridge('lumbridge teleport 3', { x: LEELA.x + 1, z: LEELA.z - 1 });
        await fillPrayer();
        if (FROM < 30) {
            if (!near(LEELA.x + 1, LEELA.z - 1, 2)) await q.walk('to leela', [{ x: LEELA.x + 1, z: LEELA.z - 1, tol: 2 }]);
            await talkWait('leela', /^leela$/i, [], () => q.has(ITEM.key) && q.sawText(/deal with the guard on the door/i) && !q.dialogOpen(), LEELA, 40);
        }
        q.milestone(30);
    }
    // 8. Joe takes 3 beers via [opnpcu,joe] (40, joe_guard.rs2:9-43, skipping post-varp pages); the rope on Keli (50,
    // quest_prince.rs2:14-32); the key on the cell door from the north (:34-44); the prince takes the disguise and key.
    if (FROM < 100) {
        // A resume from 30 starts at Hassan's palace.
        if (x() >= GATE.x) { await lumbridge('lumbridge teleport jail', { x: 3128, z: 3247 }); await fillPrayer(); }
        if (FROM < 40) await ensureBeers();
        await q.walk('to jail 2', [{ x: 3128, z: 3247, tol: 1 }]);
        await protectMelee(true);
        await jailDoor();
        if (FROM < 40) {
            await shutJail([/^lady keli$/i, /^joe$/i]);
            // Only the second handoff advances the quest. Three interrupted first handoffs also
            // consume three beers, so measure each conversation separately.
            let beers0 = q.cnt(ITEM.beer);
            await talkWait('joe', /^joe$/i, [/i have some beer here/i], () => q.cnt(ITEM.beer) <= beers0 - 3,
                JOE, 60, ITEM.beer, () => { beers0 = q.cnt(ITEM.beer); });
            q.milestone(40);
        }
        // Joe may have taken the beers outside the door; the rope goes on Keli in a shut jail (hosted run 47446200521, seed
        // 8: six ropes refused at the open door under guard hits).
        // Keli is back 100 ticks after the rope (draynor.npc respawnrate), and the cell door stays shut while she is within
        // 10 tiles (quest_prince.rs2 [oplocu,alidoor]). So a resume from 50 ties her again.
        if (FROM < 50 || q.npc(/^lady keli$/i)) {
            await shutJail([/^lady keli$/i]);
            const ropes = q.cnt(ITEM.rope);
            const tied = () => q.cnt(ITEM.rope) < ropes;
            for (let i = 0; i < 6 && !tied(); i++) {
                await clearGuards();
                const k = q.npc(/^lady keli$/i);
                if (!k) { console.log('WARN no keli in view'); await q.walk('keli approach', [{ x: KELI.x, z: KELI.z, tol: 2 }]); continue; }
                if (i > 0) q.stats.retries++;
                // Outside a shut jail Keli has no route, and the client sends no use at all: six ropes went unsent from
                // 3128,3247 (route run 47676156856 seed 9, "cant_reach: Using item on NPC ... no route"). The door opens first.
                if (k.reachable === false) await jailDoor();
                const r0 = q.st()?.opFeedback?.opRejectedCount ?? 0;
                const t0 = q.T();
                await q.useOnNpc(ITEM.rope, q.npc(/^lady keli$/i) ?? k);
                // The mesbox comes before the rope leaves the pack (quest_prince.rs2:27-32), so its page is clicked.
                // Require q.T() > t0 before reading dialogOpen() so Joe's leftover post-varp dialog does not trigger
                // a same-tick ['R'] ResumePauseButton burst into the OpNpcU-closed modal (50785575085 s8/s9).
                await q.waitUntil(() => (q.T() > t0 && q.dialogOpen()) || tied(), 12);
                await q.converse([], tied, 6, true, ['R']);
                if (tied()) break;
                if (q.has(ITEM.rope)) console.log(`WARN rope ${i}: keli ${k.x},${k.z} d=${k.distance} me ${x()},${z()} rejected+${(q.st()?.opFeedback?.opRejectedCount ?? 0) - r0} msgs=${(q.st()?.gameMessages ?? []).slice(-2).map((m: any) => m.text).join(' / ')}`);
            }
            if (!tied()) await q.fail('rope keli');
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10);
            q.milestone(50);
        }
        // Keli can leave the jail and take the rope outside (3131,3242). From there no route leads to the cell door while the
        // jail door is shut, and the client sends no use at all (hosted run 51769042475, seed 8).
        if (!inJail(x(), z())) {
            await jailDoor();
            await q.walk('into jail to the cell', [{ x: 3128, z: 3245, tol: 0 }]);
        }
        // The cell is x <= 3125, z <= 3243; the bot ends on 3123,3243 (3126,3243 is the corridor east of it).
        await q.step('cell door', () => q.useOnLoc(ITEM.key, ALIDOOR), () => x() <= 3125 && z() <= 3243, 12, 4);
        await q.talk('prince', /^prince ali$/i, [], () => !q.has(ITEM.skirt) && !q.dialogOpen(), { x: 3123, z: 3242 }, 60);
        await protectMelee(false);
        q.milestone(100);

        // Teleport directly from inside the cell when Lumbridge Teleport is castable (spells/teleport.rs2:54-120); accounts
        // that walk to Lumbridge exit the cell and jail first because the world router cannot path out through the cell door.
        if (!q.canCast('magic:lumbridge_teleport')) {
            await q.openDoor('cell door out', ALIDOOR.x, ALIDOOR.z);
            await q.walk('out of cell', [{ x: 3128, z: 3245, tol: 1 }]);
            await jailDoor();
            await q.walk('out of jail', [{ x: 3128, z: 3248, tol: 1 }]);
        }
    }

    // 9. Al Kharid: Hassan queues the completion (hassan.rs2:24-26). The toll gate is free after saving the prince.
    if (x() < GATE.x) await lumbridge('lumbridge teleport 4', { x: GATE.x - 1, z: GATE.z });
    await tollGate(true);
    await q.walk('to hassan', [{ x: HASSAN.x - 1, z: HASSAN.z, tol: 1 }]);
    await q.talk('hassan 2', /^hassan$/i, [], () => questDone, HASSAN, 40, true);
    if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(110);
    off();
    await q.end(questDone, 'qp=3');
} catch (e) { await q.fail(String(e)); }
