// Big Chompy Bird Hunting from preset quest_chompybird (beside Rantz in the Feldip Hills; every skill 99; a knife, a
// chisel, an achey log, wolf bones, feathers, 6 ogre arrows, the 6 possible seasonings and 50 worn ogre arrows from a
// helper). Reward: 2 QP, the ogre bow, Fletching 262, Cooking 1,470, Ranged 735 XP before 25x
// (quest_chompybird.rs2:42-51).
// %chompybird stages (quest_chompybird.constant:1-13): Rantz starts it (5, rantz.rs2:29-49); 6 ogre arrows that the
// bot made itself (the made_arrows bit, ogre_arrows.rs2:139-142) go to Rantz (10, rantz.rs2:263-283) and his first
// question sets 15 (:288-294); the rock off the chest in his cave (20) and the bellows (ogre_chest.rs2); the bellows
// fill at the swamp bubbles and inflate 3 swamp toads (swamp_toad.rs2:24-74); Rantz sees a bloated toad (25,
// rantz.rs2:62-74); a toad placed in the clearing (30, bloated_toad.rs2:34-88) calls a chompy at random
// (:89-118, 1 in 5 per 25 ticks for 4 rolls); Rantz shoots it and misses (40, chompy_bird.rs2:221-253) and lends the
// bow (45, rantz.rs2:85-109); the bot's kill (50, chompy_bird.rs2:191-219), the pluck, Rantz sees the raw chompy (55)
// and names his seasoning; Bugs and Fycie name theirs (bugs.rs2, fycie.rs2: the content rolls them, though random(1)
// is always 0 on this engine, NumberOps.ts:32-35; the bot reads them from the dialog); the spit roast with all three
// seasonings (60) hands the chompy to Rantz when he is within 10 tiles (raw_chompy.rs2:36-58) and the queue completes
// the quest.
// The sweep's resume (packages/workers/src/quest/resume.ts chompybirdJournalStage) or CHOMPYBIRD_FROM=<varp stage>
// skips the done steps: the arrows before 10, Rantz's toad talk before 15, the toad shown at 25, Rantz's miss at 40,
// the hunt when a raw chompy is held, the seasonings and the roast at 60. Benches: extra:sweep-chompybird-resume-*.
import { openQuest } from './quest-lib';
import { OWN_NPCS } from '../../packages/workers/src/quest/helpers';
import { holdSessionPrayer } from '../../packages/core/src/prayer-guard';
import { demonOffencePrayers } from '../../packages/workers/src/quest/mm-helpers';
import { declarePlannedWait } from '../../packages/core/src/status';
import { CHOMPY_ROAST_POST_COOK_DELAY_TICKS, CHOMPY_TOAD_PUSH_DELAY_TICKS, chompyBaitWait, chompyNeedArrows, chompyWolfPrayerOps, chompyWolfWeaponId, pickChompyWolf } from '../../packages/workers/src/quest/prep-utils';

const ITEM = {
    knife: 946, chisel: 1755, log: 2862, bones: 2859, feather: 314, shaft: 2864, headless: 2865, tips: 2861, arrow: 2866,
    bow: 2883, bellows: 2871, bellows3: 2872, bellows2: 2873, bellows1: 2874, toad: 2875, raw: 2876, cooked: 2882,
    potato: 1942, onion: 1957, equa: 2128, cabbage: 1965, tomato: 1982, doogle: 1573,
};
const RANTZ = { x: 2630, z: 2981 };
const ACHEY = { x: 2626, z: 2974 };
const WOLVES = { x: 2608, z: 2962 };
const SPIT = { id: 3375, x: 2630, z: 2990 };
const CAVE_IN = { id: 3379, x: 2629, z: 2998 };
const CAVE_ARRIVE = { x: 2647, z: 9379 };
const CAVE_OUT = { id: 3380, x: 2646, z: 9377 };
const CHEST = { id: 3377, x: 2637, z: 9398 };
const CHEST_OPEN = 3378;
const BUGS = { x: 2640, z: 9391 };
const FYCIE = { x: 2650, z: 9393 };
const BUBBLES = { x: 2600, z: 2966 };
// m40_46, 38/19. The south side of this bubble is dry land.
const SOUTH_BUBBLE = { id: 684, x: 2598, z: 2963 };
// The clearing (bloated_toad.rs2:49, zone 0_41_46_7_18 .. 0_41_46_15_27 = 2631-2639, 2962-2971); within 20 tiles of
// Rantz, so he shoots (chompy_bird.rs2:221-224).
const CLEARING = { x: 2634, z: 2968 };
const CLEARING_SPOTS = [{ x: 2634, z: 2968 }, { x: 2636, z: 2968 }, { x: 2634, z: 2966 }];
const SEASON: Record<string, number> = { potato: ITEM.potato, onion: ITEM.onion, 'equa leaves': ITEM.equa, cabbage: ITEM.cabbage, tomato: ITEM.tomato, 'doogle leaves': ITEM.doogle };

const q = await openQuest({ cap: 7000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const closeDlg = async () => { if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 12); };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const inCave = () => (q.pos()?.worldZ ?? 0) > 9000;
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
    const npcs = (re: RegExp): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name));
    const optOf = (n: any, re: RegExp): number | undefined => n?.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex;
    const liveChompy = q.ownNpc({ ...OWN_NPCS.chompy, is: n => OWN_NPCS.chompy.is(n) && optOf(n, /attack/i) !== undefined }).find;
    const deadChompy = () => npcs(/^chompy bird$/i).find(n => optOf(n, /pluck/i) !== undefined);
    const placedToad = () => npcs(/^bloated toad$/i)[0];
    const bellows = () => [ITEM.bellows3, ITEM.bellows2, ITEM.bellows1].find(id => q.has(id));
    const combine = async (label: string, a: number, b: number, ok: () => boolean) => {
        for (let i = 0; i < 4 && !ok(); i++) {
            await closeDlg();
            if (!q.has(a) || !q.has(b)) await q.fail(`${label}: missing ${a} or ${b}`);
            await (i % 2 === 0 ? q.useOnItem(a, b) : q.useOnItem(b, a));
            await q.waitUntil(ok, 4);
        }
        if (!ok()) await q.fail(`step ${label}`);
        await closeDlg();
    };
    const toCave = async () => {
        if (inCave()) return;
        if (!q.locAt(CAVE_IN.x, CAVE_IN.z)) await q.walk('to cave', [{ x: CAVE_IN.x, z: CAVE_IN.z - 1, tol: 1 }]);
        await q.climb('cave in', () => q.locAt(CAVE_IN.x, CAVE_IN.z) ?? CAVE_IN, /enter/i, () => inCave());
    };
    const outCave = async () => {
        if (!inCave()) return;
        if (!q.locAt(CAVE_OUT.x, CAVE_OUT.z)) await q.walk('to cave exit', [{ x: CAVE_ARRIVE.x, z: CAVE_ARRIVE.z, tol: 1 }]);
        await q.climb('cave out', () => q.locAt(CAVE_OUT.x, CAVE_OUT.z) ?? q.findLoc(l => /cave exit/i.test(l.name)) ?? CAVE_OUT, /walk through/i, () => !inCave());
    };
    // From 45, with no ogre bow held, banked or worn, Rantz first offers one for 500-550 coins; after either answer
    // his talk goes on (rantz.rs2:2-22). The bot buys one only for the hunt.
    const rantz = async (label: string, pats: RegExp[], ok: () => boolean, stopOpen = false) => {
        await outCave();
        const sale = label === 'rantz bow' && q.cnt(995) >= 550 ? /^yes, i'll buy the bow/i : /^no thanks\.\.\./i;
        await q.talk(label, /^rantz$/i, [...pats, sale], ok, RANTZ, 80, stopOpen);
    };

    const STAGE = q.stageFrom('CHOMPYBIRD_FROM');
    // A death at 60 took the cooked chompy: another one is hunted and roasted. The ogres told their seasonings already. Bench extra:sweep-chompybird-resume-60-lost.
    const lostChompy = STAGE >= 60 && !q.has(ITEM.cooked);
    const FROM = lostChompy ? 55 : STAGE;
    if (lostChompy) console.log('CHOMPY_AGAIN');

    // 1. Rantz: "Ok, I'll make you some 'stabbers'." (5).
    if (FROM < 5) {
        await rantz('rantz start', [/ok, i'll make you some 'stabbers'/i], () => q.sawText(/sticksies from achey tree/i));
        q.milestone(5);
    }

    // 2. Ogre arrows made by the bot set the made_arrows bit; Rantz takes 6 (10). His first question sets 15.
    const arrowEquip = (): number => (q.st()?.equipment ?? []).find((e: any) => e?.id === ITEM.arrow)?.count ?? 0;
    const chopAcheyLog = async (): Promise<void> => {
        const missed = new Set<string>();
        for (let t = 0; t < 4 && !q.has(ITEM.log) && !q.stats.died; t++) {
            await q.guard('achey');
            if (q.inv().length >= 28) await q.fail('achey log needs a free slot');
            await closeDlg();
            const tree = q.locs().filter((l: any) => !missed.has(`${l.x},${l.z}`) && l.reachable !== false &&
                /achey tree/i.test(l.name) && (l.optionsWithIndex ?? []).some((o: any) => /chop/i.test(o.text)))
                .sort((a: any, b: any) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
            if (!tree) { await q.walk('to achey', [{ x: ACHEY.x, z: ACHEY.z, tol: 2 }]); await q.waitTicks(2); continue; }
            await q.opLoc(tree, q.opIndex(tree, /chop/i));
            await q.waitUntil(() => q.has(ITEM.log) || !q.locAt(tree.x, tree.z), 16);
            if (!q.has(ITEM.log)) missed.add(`${tree.x},${tree.z}`);
        }
        if (!q.has(ITEM.log)) await q.fail('achey logs');
    };
    const needArrows = chompyNeedArrows(arrowEquip(), q.cnt(ITEM.feather), q.cnt(ITEM.headless), q.cnt(ITEM.arrow));
    const makeOgreArrows = async (need: number) => {
        let madeOne = false;
        const prepShafts = async (targetShafts: number) => {
            while (q.cnt(ITEM.shaft) + q.cnt(ITEM.headless) < targetShafts && !q.stats.died) {
                if (!q.has(ITEM.log)) await chopAcheyLog();
                const s0 = q.cnt(ITEM.shaft);
                await combine('shafts', ITEM.knife, ITEM.log, () => q.cnt(ITEM.shaft) > s0);
            }
            while (q.has(ITEM.shaft) && q.cnt(ITEM.feather) >= 4 && q.cnt(ITEM.headless) < targetShafts) {
                const h0 = q.cnt(ITEM.headless);
                await combine('flights', ITEM.feather, ITEM.shaft, () => q.cnt(ITEM.headless) > h0);
            }
        };
        const prepTips = async (targetTips: number) => {
            if (q.has(ITEM.bones)) {
                const t0 = q.cnt(ITEM.tips);
                await combine('tips', ITEM.chisel, ITEM.bones, () => q.cnt(ITEM.tips) > t0);
            }
            if (q.cnt(ITEM.tips) >= targetTips) return;
            // Wield a melee weapon in pack (bronze axe) on Strength style before wolf combat if unarmed.
            if (worn(ITEM.bow)) {
                const bowEq = (q.st()?.equipment ?? []).find((e: any) => e?.id === ITEM.bow);
                if (bowEq?.slot !== undefined) {
                    await q.s.sdk.sendUseEquipmentItem(bowEq.slot, 1);
                    await q.waitUntil(() => !worn(ITEM.bow), 6);
                }
            }
            const rhand = () => (q.st()?.equipment ?? []).find((e: any) => e?.slot === 3);
            const atkLevel = q.st()?.skills?.find((k: any) => k.name === 'Attack')?.baseLevel ?? 1;
            const wolfWep = chompyWolfWeaponId(id => q.has(id), atkLevel);
            if ((!rhand() || (rhand()?.id === 1351 && wolfWep !== 1351)) && wolfWep !== undefined) {
                const wepSlot = q.slot(wolfWep);
                if (wepSlot !== undefined) {
                    await q.s.direct({ type: 'useInventoryItem', slot: wepSlot, optionIndex: 2, reason: 'SDK' });
                    await q.waitUntil(() => rhand()?.id === wolfWep, 4);
                }
            }
            await q.strengthStyle('wolves');
            const PFM = 14;
            const prayLevel = q.st()?.skills?.find((k: any) => k.name === 'Prayer')?.baseLevel ?? 1;
            const wolfOffence = prayLevel >= 43 ? demonOffencePrayers(prayLevel) : [];
            const prayPts = () => q.st()?.prayers?.prayerPoints ?? 0;
            const meleeXp = () => (q.st()?.skills ?? [])
                .filter((k: any) => k.name === 'Attack' || k.name === 'Strength' || k.name === 'Defence')
                .reduce((sum: number, k: any) => sum + (k.experience ?? 0), 0);
            let wolfHold: { release(): void } | undefined;
            let lastFlick = q.T() - 3;
            let lastHitTick: number | undefined;
            let prevXp = meleeXp();
            let lockedWolfIndex: number | undefined;
            let avoidWolfIndex: number | undefined;
            let busyCount = q.msgCount(/already under attack|someone else is fighting/i);
            const selfSlot = (): number | undefined => {
                const clientSlot = (q.s as { client?: { selfSlot?: unknown } }).client?.selfSlot;
                if (typeof clientSlot === 'number' && Number.isInteger(clientSlot) && clientSlot >= 0) return clientSlot;
                const pIdx = (q.st()?.player as { index?: unknown } | undefined)?.index;
                return typeof pIdx === 'number' && Number.isInteger(pIdx) && pIdx >= 0 ? pIdx : undefined;
            };
            const wolfPfm = prayLevel >= 43 ? q.protectPrayer(PFM) : undefined;
            const releaseWolfPrayer = () => {
                if (!wolfHold) return;
                const active = q.st()?.prayers?.activePrayers;
                for (const idx of wolfOffence) {
                    if (active?.[idx]) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                }
                // Keep Protect from Melee on when prayer-guard is active so the guard adopts it into owned
                // across the handoff and drops it once no wolf threatens.
                if (!q.prayerGuardOn() && active?.[PFM]) {
                    void q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                }
                wolfHold.release();
                wolfHold = undefined;
            };
            try {
                for (let t = 0; t < 900 && q.cnt(ITEM.tips) < targetTips && !q.stats.died; t++) {
                    await q.guard('wolves');
                    await closeDlg();
                    const drop = ground(ITEM.bones);
                    if (drop) {
                        lockedWolfIndex = undefined;
                        avoidWolfIndex = undefined;
                        // Another wolf can attack during pickup. Keep melee protection through the
                        // chisel action. The finally block releases it before making the arrows.
                        await q.s.direct({ type: 'pickupItem', x: drop.x, z: drop.z, itemId: drop.id, reason: 'SDK' });
                        await q.waitUntil(() => q.has(ITEM.bones), 6);
                        if (q.has(ITEM.bones)) {
                            const t0 = q.cnt(ITEM.tips);
                            await combine('tips', ITEM.chisel, ITEM.bones, () => q.cnt(ITEM.tips) > t0);
                        }
                        continue;
                    }
                    const curBusy = q.msgCount(/already under attack|someone else is fighting/i);
                    if (curBusy > busyCount) {
                        busyCount = curBusy;
                        avoidWolfIndex = lockedWolfIndex;
                        lockedWolfIndex = undefined;
                    }
                    const wolf = pickChompyWolf(
                        npcs(/^wolf$/i).filter(n => optOf(n, /attack/i) !== undefined),
                        {
                            selfIndex: selfSlot(),
                            lockedIndex: lockedWolfIndex,
                            avoidIndex: avoidWolfIndex,
                            engaged: (n) => q.engaged(n),
                            dist: (n) => q.cheb(n.x, n.z),
                        },
                    );
                    if (!wolf) {
                        lockedWolfIndex = undefined;
                        avoidWolfIndex = undefined;
                        releaseWolfPrayer();
                        await q.walk('to wolves', [{ x: WOLVES.x + (t % 2 === 0 ? 0 : 8), z: WOLVES.z, tol: 3 }]);
                        await q.waitTicks(2);
                        continue;
                    }
                    const switched = wolf.index !== lockedWolfIndex;
                    lockedWolfIndex = wolf.index;
                    const curXp = meleeXp();
                    if (curXp > prevXp) {
                        prevXp = curXp;
                        lastHitTick = q.T();
                        avoidWolfIndex = undefined;
                    }
                    let toggled = false;
                    if (wolfOffence.length > 0 && (wolfHold || prayPts() > 4)) {
                        if (!wolfHold) {
                            wolfHold = holdSessionPrayer(q.s.sdk);
                            lastFlick = q.T() - 3;
                        }
                        const active = q.st()?.prayers?.activePrayers;
                        const activeOffence = wolfOffence.filter(p => !!active?.[p]);
                        const sinceFlick = q.T() - lastFlick;
                        const onSwing = lastHitTick !== undefined && (q.T() - lastHitTick) % 4 === 0;
                        const ops = chompyWolfPrayerOps({
                            protectOn: !!active?.[PFM],
                            activeOffence,
                            offence: wolfOffence,
                            points: prayPts(),
                            needFlick: !q.dialogOpen() && (sinceFlick >= 4 || (sinceFlick >= 3 && !onSwing)),
                        });
                        if (ops.toggles.length > 0 && (!q.dialogOpen() || !active?.[PFM])) {
                            for (const idx of ops.toggles) void q.s.direct({ type: 'togglePrayer', prayerIndex: idx, reason: 'SDK' });
                            if (ops.flicked) lastFlick = q.T();
                            toggled = true;
                        }
                    }
                    if (switched || toggled || (t % 4 === 0 && !q.engaged(wolf))) {
                        void q.s.direct({ type: 'interactNpc', npcIndex: wolf.index, optionIndex: optOf(wolf, /attack/i)!, reason: 'SDK' });
                    }
                    await q.waitTicks(1);
                }
            } finally {
                releaseWolfPrayer();
                wolfPfm?.release();
            }
            if (q.cnt(ITEM.tips) < targetTips && !q.has(ITEM.tips)) await q.fail('wolf bones');
        };
        for (let round = 0; round < 6 && (!madeOne || q.cnt(ITEM.arrow) < need) && !q.stats.died; round++) {
            const rem = Math.max(1, need - q.cnt(ITEM.arrow));
            if (q.cnt(ITEM.headless) < rem && !q.has(ITEM.feather)) {
                if (q.has(ITEM.arrow)) break;
                await q.fail('flights: missing 314');
            }
            await prepShafts(rem);
            if (q.cnt(ITEM.tips) < rem) await prepTips(rem);
            while (q.has(ITEM.shaft) && q.cnt(ITEM.feather) >= 4 && q.cnt(ITEM.headless) < rem) {
                const h0 = q.cnt(ITEM.headless);
                await combine('flights', ITEM.feather, ITEM.shaft, () => q.cnt(ITEM.headless) > h0);
            }
            while (q.has(ITEM.tips) && q.has(ITEM.headless) && (!madeOne || q.cnt(ITEM.arrow) < need)) {
                const aCur = q.cnt(ITEM.arrow);
                await combine('ogre arrows', ITEM.tips, ITEM.headless, () => q.cnt(ITEM.arrow) > aCur);
                madeOne = true;
            }
        }
    };
    if (FROM < 10) {
        const a0 = q.cnt(ITEM.arrow);
        await makeOgreArrows(needArrows);
        console.log(`MILESTONE made ${q.cnt(ITEM.arrow) - a0} arrows ${q.T()}`);
    }
    if (FROM < 15) {
        await rantz('rantz arrows', [/how do we make the chompys come/i], () => q.sawText(/fussie eaters/i), true);
        await q.converse([/^ok, thanks/i], () => !q.dialogOpen(), 30);
        q.milestone(15);
    }

    // 3. The cave: the rock off the chest (20; a Strength roll, retried), the bellows from the open chest. A resume that
    // holds a raw chompy needs no toads, so no bellows.
    const hunt = FROM < 60 && !q.has(ITEM.raw);
    if (FROM < 40 || hunt) {
        if (!q.has(ITEM.bellows) && !bellows()) {
            await toCave();
            await q.walk('to chest', [{ x: CHEST.x, z: CHEST.z - 1, tol: 1 }]);
            for (let i = 0; i < 8 && !q.has(ITEM.bellows); i++) {
                await closeDlg();
                const open = q.findLoc(l => l.id === CHEST_OPEN && l.x === CHEST.x && l.z === CHEST.z);
                await q.opLoc(open ?? q.locAt(CHEST.x, CHEST.z) ?? CHEST, 1);
                await q.waitUntil(() => q.has(ITEM.bellows) || q.dialogOpen() || (!open && !!q.findLoc(l => l.id === CHEST_OPEN)), 8);
            }
            if (!q.has(ITEM.bellows)) await q.fail('step bellows');
            await closeDlg();
        }
        q.milestone('bellows');
    }

    // 4. Swamp gas, then 3 bloated toads (3 is the most the bot can hold, swamp_toad.rs2:36-46).
    const fillToads = async () => {
        await outCave();
        while (q.cnt(ITEM.toad) < 3) {
            await q.guard('toads');
            // Rantz's bow can displace the shield into the last slot. One or
            // two toads still work, and placing them frees the slots again.
            if (q.inv().length >= 28) {
                if (q.has(ITEM.toad)) return;
                await q.fail('no free slot for a bloated toad');
            }
            // A bird can arrive before bait is placed. Keep room to pick up
            // the catch or replace spent arrows even with two toads still held.
            if (worn(ITEM.bow) && q.has(ITEM.toad) && q.inv().length >= 25) return;
            if (!bellows()) {
                await q.walk('south bubble bank', [{x:SOUTH_BUBBLE.x, z:SOUTH_BUBBLE.z-1, tol:0}]);
                await closeDlg();
                await q.step('fill bellows', () => q.useOnLoc(ITEM.bellows, SOUTH_BUBBLE), () => !!bellows(), 4, 3);
            }
            const t0 = q.cnt(ITEM.toad);
            const toad = npcs(/^swamp toad$/i).sort((a, b) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance)[0];
            if (!toad) { await q.walk('toad search', [{ x: BUBBLES.x - 3, z: BUBBLES.z, tol: 2 }]); continue; }
            await q.useOnNpc(bellows()!, toad);
            await q.waitUntil(() => q.cnt(ITEM.toad) > t0, 10);
        }
    };
    if (FROM < 25) {
        await fillToads();
        q.milestone('toads');

        // 5. Rantz sees the toad (25).
        await rantz('rantz toad', [], () => q.sawText(/put da toadies over der/i));
        q.milestone(25);
    }

    // 6. Drop up to 3 bloated toads across distinct clearing tiles so all 3 roll independently (3x spawn rate).
    const bait = async (label: string, done: () => boolean, maxTicks: number) => {
        const t1 = q.T();
        const birdWait = chompyBaitWait(ticks => declarePlannedWait(q.s, 'chompy bait', ticks));
        const inClearing = () => { const px = q.pos()?.worldX ?? 0, pz = q.pos()?.worldZ ?? 0; return px >= 2631 && px <= 2639 && pz >= 2962 && pz <= 2971; };
        const toadOnTile = () => npcs(/^bloated toad$/i).some(n => n.x === q.pos()?.worldX && n.z === q.pos()?.worldZ);
        while (!done()) {
            await q.guard(label);
            if (q.T() - t1 > maxTicks) await q.fail(`${label}: no chompy`);
            if (!liveChompy() && (q.has(ITEM.toad) ? npcs(/^bloated toad$/i).length < 3 : !placedToad())) {
                if (!q.has(ITEM.toad)) { birdWait.end('bait gone'); await fillToads(); q.milestone(`refill ${q.T()}`); }
                if (!inClearing()) {
                    await q.walk('to clearing', [{ x: CLEARING.x, z: CLEARING.z, tol: 2 }]);
                } else if (toadOnTile()) {
                    const spot = CLEARING_SPOTS.find(s => !npcs(/^bloated toad$/i).some(n => n.x === s.x && n.z === s.z)) ?? CLEARING;
                    await q.dash('step clearing spot', spot.x, spot.z, 0, 8);
                }
                if (done()) break;
                await closeDlg();
                const c0 = q.cnt(ITEM.toad);
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.toad)!, optionIndex: 1, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ITEM.toad) < c0, 4);
                if (q.cnt(ITEM.toad) < c0) {
                    console.log(`MILESTONE toad placed ${q.T()}`);
                    birdWait.placed(q.T());
                    await q.waitTicks(CHOMPY_TOAD_PUSH_DELAY_TICKS);
                } else {
                    const spot = CLEARING_SPOTS.find(s => !npcs(/^bloated toad$/i).some(n => n.x === s.x && n.z === s.z)) ?? CLEARING;
                    await q.dash('toad spot', spot.x, spot.z, 1, 8);
                    continue;
                }
                continue;
            }
            birdWait.wait(q.T());
            await q.waitTicks(1);
        }
        birdWait.end('done');
    };
    if (FROM < 40) {
        await bait('rantz shot', () => q.msgCount(/rantz keeps missing/i) > 0, 900);
        q.milestone(40);
    }

    // 7. Rantz lends the bow (45); wield it (two-handed, the shield goes to the pack). 50 ogre arrows are worn.
    const wieldBow = async () => {
        await rantz('rantz bow', [/come on, let me have a go/i, /i'm actually quite strong/i], () => q.has(ITEM.bow) || worn(ITEM.bow));
        q.milestone(45);
        await q.step('wield bow', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.bow)!, optionIndex: 2, reason: 'SDK' }), () => worn(ITEM.bow), 3, 3);
        if (!worn(ITEM.arrow) && q.has(ITEM.arrow)) {
            await q.step('wield arrows', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.arrow)!, optionIndex: 2, reason: 'SDK' }), () => worn(ITEM.arrow), 3, 3);
        }
        await q.waitUntil(() => q.st()?.combatStyle?.known && /ogre/i.test(q.st()?.combatStyle?.weaponName ?? ''), 6);
        const rapid = q.st()?.combatStyle?.styles?.find((st: any) => /rapid/i.test(st.name));
        if (rapid && q.st()?.combatStyle?.currentStyle !== rapid.index) await q.s.sdk.sendSetCombatStyle(rapid.index);
        else await q.styleOnly('chompy', 'Ranged');
    };

    // 8. The bot's own chompy: bait, shoot (op5), pluck (op4), pick up the raw chompy (50).
    const huntRawChompy = async () => {
        const t2 = q.T();
        while (!q.has(ITEM.raw)) {
            await q.guard('chompy kill');
            if (q.T() - t2 > 2000) await q.fail('chompy kill: timeout');
            if (!worn(ITEM.bow) && q.has(ITEM.bow)) {
                await q.step('rewield bow', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.bow)!, optionIndex: 2, reason: 'SDK' }), () => worn(ITEM.bow), 3, 3);
            }
            if (!worn(ITEM.arrow) && q.has(ITEM.arrow)) {
                await q.step('rewield arrows', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.arrow)!, optionIndex: 2, reason: 'SDK' }), () => worn(ITEM.arrow), 3, 3);
            }
            const ga = (!worn(ITEM.arrow) && !q.has(ITEM.arrow)) || (arrowEquip() + q.cnt(ITEM.arrow) < 4 && !liveChompy() && !deadChompy() && !ground(ITEM.raw)) ? ground(ITEM.arrow) : undefined;
            if (ga) {
                const aBefore = q.cnt(ITEM.arrow) + arrowEquip();
                await q.s.direct({ type: 'pickupItem', x: ga.x, z: ga.z, itemId: ga.id, reason: 'SDK' });
                await q.waitUntil(() => q.cnt(ITEM.arrow) + arrowEquip() > aBefore || !ground(ITEM.arrow), 6);
                continue;
            }
            if (!worn(ITEM.arrow) && !q.has(ITEM.arrow)) {
                if (!q.has(ITEM.knife) || !q.has(ITEM.chisel) || (!q.has(ITEM.feather) && !q.has(ITEM.headless))) await q.fail('out of ogre arrows');
                await makeOgreArrows(4);
                continue;
            }
            const dead = deadChompy();
            const g = ground(ITEM.raw);
            if (g) { await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }); await q.waitUntil(() => q.has(ITEM.raw), 6); continue; }
            if (dead) { await q.s.direct({ type: 'interactNpc', npcIndex: dead.index, optionIndex: optOf(dead, /pluck/i)!, reason: 'SDK' }); await q.waitUntil(() => !!ground(ITEM.raw), 8); continue; }
            const c = liveChompy();
            if (c) {
                if (!q.engaged(c)) await q.s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: optOf(c, /attack/i)!, reason: 'SDK' });
                await q.waitTicks(2);
                continue;
            }
            await bait('chompy bait', () => !!liveChompy() || !!deadChompy(), 900);
        }
    };
    if (hunt) {
        await wieldBow();
        await huntRawChompy();
        q.milestone(50);
    }

    // 9. Rantz sees the chompy (55) and names his seasoning; Bugs and Fycie name theirs.
    // Each ogre's pick, read from its line: the two picks of one ogre never match another ogre's (rantz.rs2:149-155,
    // bugs.rs2:57-66, fycie.rs2:50-62).
    const seasoning = (who: string, opts: string[], pat: (k: string) => string): string => {
        const m = opts.find(k => q.sawText(new RegExp(pat(k), 'i')));
        console.log(`MILESTONE ${who} wants ${m ?? '?'} ${q.T()}`);
        if (!m) return q.fail(`${who}: seasoning not read`) as never;
        return m;
    };
    // random(1) is always 0 on this engine, so the three picks are always these (sweep-plan.ts CHOMPY_NEVER_ASKED).
    const want: string[] = lostChompy ? ['onion', 'equa leaves', 'tomato'] : [];
    if (FROM < 60 && !lostChompy) {
        await rantz('rantz chompy', [], () => q.sawText(/go and ask 'em wat dey/i));
        want.push(seasoning('Rantz', ['potato', 'onion'], k => `wants[^a-z]+${k}`));
        q.milestone(55);
        await toCave();
        const bugsPat = (k: string) => `have[^a-z]+${k}[^a-z]+wiv mine`;
        await q.talk('bugs', /^bugs$/i, [], () => q.sawText(new RegExp(bugsPat('(equa leaves|cabbage)'), 'i')), BUGS, 40);
        want.push(seasoning('Bugs', ['equa leaves', 'cabbage'], bugsPat));
        const fyciePat = (k: string) => `wants[^a-z]+${k}[^a-z]+wiv mine`;
        await q.talk('fycie', /^fycie$/i, [], () => q.sawText(new RegExp(fyciePat('(tomato|doogle leaves)'), 'i')), FYCIE, 40);
        want.push(seasoning('Fycie', ['tomato', 'doogle leaves'], fyciePat));
        for (const w of want) if (!q.has(SEASON[w] ?? -1)) await q.fail(`no seasoning ${w}`);
    }

    const restockSeasonings = async () => {
        const missingHudo = want.filter(w => w !== 'doogle leaves' && !q.has(SEASON[w]!));
        if (missingHudo.length) {
            await q.travel('to grand tree ladder', { x: 2465, z: 3495, tol: 2 });
            for (let k = 0; k < 4 && q.lvl() === 0; k++) {
                const l = q.findLoc((o: any) => /ladder/i.test(o.name ?? '') && (o.optionsWithIndex ?? []).some((op: any) => /climb-up|^climb$/i.test(op.text ?? '')));
                if (l) await q.opLoc(l, q.opIndex(l, /climb-up|^climb$/i));
                await q.waitUntil(() => q.lvl() === 1, 10);
            }
            await q.walk('to hudo', [{ x: 2448, z: 3509, tol: 2 }]);
            let sh = await q.s.bot.openShop(/^hudo$/i);
            if (!sh.success) { await q.waitTicks(2); sh = await q.s.bot.openShop(/^hudo$/i); }
            if (sh.success) {
                for (const w of missingHudo) {
                    await q.s.bot.buyFromShop(new RegExp(`^${w}$`, 'i'), 1);
                    await q.waitUntil(() => q.has(SEASON[w]!), 6);
                }
                await q.s.bot.closeShop();
                await q.waitUntil(() => !q.st()?.shop?.isOpen, 6);
            }
            await q.walk('to grand tree down', [{ x: 2465, z: 3495, tol: 2 }]);
            for (let k = 0; k < 4 && q.lvl() === 1; k++) {
                const l = q.findLoc((o: any) => /ladder/i.test(o.name ?? '') && (o.optionsWithIndex ?? []).some((op: any) => /climb-down|^climb$/i.test(op.text ?? '')));
                if (l) await q.opLoc(l, q.opIndex(l, /climb-down|^climb$/i));
                await q.waitUntil(() => q.lvl() === 0, 10);
            }
        }
        if (want.includes('doogle leaves') && !q.has(ITEM.doogle)) {
            await q.travel('to doogle leaves', { x: 3152, z: 3399, tol: 2 });
            for (let t = 0; t < 20 && !q.has(ITEM.doogle); t++) {
                await q.guard('doogle leaves');
                const g = ground(ITEM.doogle);
                if (g) {
                    await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: ITEM.doogle, reason: 'SDK' });
                    await q.waitUntil(() => q.has(ITEM.doogle), 8);
                } else await q.waitTicks(2);
            }
        }
    };

    // 10. The spit roast (60); Rantz within 10 tiles takes the chompy and the queue completes the quest.
    // On a burn at moderate Cooking, restock consumed seasonings, hunt another chompy, and retry.
    await outCave();
    // At 60 the cooked chompy is held: Rantz takes it (hand_chompy_to_rantz).
    if (FROM >= 60) await rantz('rantz cooked', [], () => questDone);
    for (let roast = 0; roast < 4 && !questDone; roast++) {
        if (roast > 0) {
            const ruined = q.inv().find((i: any) => i.id === 2880);
            if (ruined) { await q.s.direct({ type: 'dropItem', slot: ruined.slot, reason: 'SDK' }); await q.waitTicks(1); }
            await restockSeasonings();
            if (!q.near(CLEARING.x, CLEARING.z, 20)) await q.travel('back to chompy clearing', { x: CLEARING.x, z: CLEARING.z, tol: 2 });
            await huntRawChompy();
        }
        await q.walk('to spit', [{ x: SPIT.x, z: SPIT.z - 1, tol: 1 }]);
        const before = Object.fromEntries(Object.entries(SEASON).map(([k, id]) => [k, q.cnt(id)]));
        await q.step('spit roast', () => q.useOnLoc(ITEM.raw, q.locAt(SPIT.x, SPIT.z) ?? SPIT), () => q.has(ITEM.cooked) || q.has(2880), 16, 3);
        const roastHadDialog = q.dialogOpen();
        await q.converse([], () => questDone || !q.dialogOpen(), 40);
        if (!roastHadDialog && (q.has(ITEM.cooked) || q.has(2880))) await q.waitTicks(CHOMPY_ROAST_POST_COOK_DELAY_TICKS);
        const used = Object.entries(SEASON).filter(([k, id]) => q.cnt(id) < before[k]!).map(([k]) => k);
        console.log(`MILESTONE cooked with ${used.join(', ')} (asked ${want.join(', ')}) ${q.T()}`);
        if (used.sort().join() !== [...want].sort().join()) await q.fail(`seasonings used ${used} asked ${want}`);
        if (!questDone && q.has(ITEM.cooked)) await rantz('rantz cooked', [], () => questDone);
        await q.waitUntil(() => questDone, 10);
    }
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
