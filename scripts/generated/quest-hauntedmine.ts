// Haunted Mine from preset quest_hauntedmine (beside the Zealot outside the Mort Ridge mines; every skill 99; Priest in
// Peril done; a chisel and sharks). Reward: 2 QP, 22,000 Strength XP (quests/quest_hauntedmine/scripts/
// hauntedmine_crystals.rs2:52-56).
// A started journal runs this script again (packages/workers/src/quest/resume.ts hauntedmineJournalStage) with
// HM_STAGE=<stage>: it skips each step whose stage is reached. Benches: extra:sweep-hauntedmine-resume-*.
// Varp %hauntedmine (hauntedmine.constant:1-11): 1 the Zealot's history, 3 an entrance crawled, 4 the valve found, 5 the
// lift, 7 the dark stairs with a fungus, 8 the boss key, 9 the boss killed, 10 the reward door, then the crystal.
// The SDK state has no varps (the quest varps are not transmitted), so each MILESTONE prints on the observed effect.
// Map (quest locs in maps/m53_50, m53_150, m43_71, m42_70, m43_70, m42_69, m43_69; walk areas from the SDK collision):
// - The surface: the Zealot's side reaches the secondary entrance only over the cart (hauntedmine_locs.rs2:1-4); the
//   back entrances are on a ledge reached from inside (back_entrance1_inside, hauntedmine_locs.rs2:19-21).
// - Area 1 (53_150 west) -> ladder 3413,9633 -> 43_71 -> ladder 2797,4599 -> 42_70 north -> ladders to the lift area
//   (43_70 east, 2796,4529) and to the cart end (43_70, 2774,4540).
// - Area 2 (53_150, back entrance 2) -> ladder 3422,9625 -> 43_71 -> 2798,4567 -> 42_70 south -> 2725,4486 -> the
//   fungus area (43_70 west): the glowing mushrooms, the cart start, the points controls and the 8 levers.
// A fungus crumbles when its carrier crawls out to the surface (hauntedmine_fungus.rs2:38-52), and the fungus area
// joins the lift side only through the surface, so the fungus goes by cart (the points puzzle) to the cart end.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { mealIds } from '../../packages/core/src/meals';
import { componentId } from '../../packages/core/src/logout';
import { approachMineLift, beyondTreusDoor, cutMineCrystal, followMineTarget, mineEndRoom, mineLandingTicks, onTreusFloor, runMineLane, takeTreusRewardKey, treusDefeated, treusNorthLeg, treusOwnGhost, treusReserve, treusSteadyPrayer, treusTrackCross, treusTrackFree, treusWaypoints } from '../../packages/workers/src/quest/treus';
import { hauntedMineBossDoorPath } from '../../packages/workers/src/quest/sweep-travel';
import { HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS } from '../../packages/workers/src/quest/prep-utils';

type L = { id: number; x: number; z: number };
const ZEALOT = { x: 3444, z: 3258 };
const LOC: Record<string, L> = {
    cartJump: { id: 4918, x: 3445, z: 3236 },     // hauntedmine_obstacle_cart: 2 tiles west
    secondary: { id: 4913, x: 3440, z: 3232 },    // -> 3436,9637 (area 1), varp 3
    back1In: { id: 4921, x: 3404, z: 9631 },      // -> 3429,3233 (the ledge)
    back2: { id: 4915, x: 3429, z: 3225 },        // -> 3409,9623 (area 2)
    back2In: { id: 4922, x: 3408, z: 9623 },      // -> 3428,3225
    back1: { id: 4914, x: 3430, z: 3233 },        // -> 3405,9631 (area 1)
    top1: { id: 4965, x: 3413, z: 9633 },         // area 1 -> 43_71 north (2773,4577)
    top2: { id: 4965, x: 3422, z: 9625 },         // area 2 -> 43_71 south (2782,4569)
    lad2: { id: 4966, x: 2782, z: 4569 },         // 43_71 south -> area 2
    swN: { id: 4969, x: 2797, z: 4599 },          // 43_71 north -> 42_70 north (2733,4535)
    swS: { id: 4969, x: 2798, z: 4567 },          // 43_71 south -> 42_70 south (2734,4503)
    neS: { id: 4970, x: 2734, z: 4503 },          // 42_70 south -> 43_71 south
    eA: { id: 4967, x: 2725, z: 4486 },           // 42_70 south -> the fungus area (2789,4486)
    wA: { id: 4968, x: 2789, z: 4486 },           // the fungus area -> 42_70 south
    eC: { id: 4967, x: 2710, z: 4540 },           // 42_70 north -> the cart end (2774,4540)
    wC: { id: 4968, x: 2774, z: 4540 },           // the cart end -> 42_70 north
    eB: { id: 4967, x: 2732, z: 4529 },           // 42_70 north -> the lift area (2796,4529)
    cartStart: { id: 4974, x: 2778, z: 4506 },
    cartEnd: { id: 4974, x: 2774, z: 4537 },      // ^hauntedmine_endcart_coord 0_43_70_22_57
    info: { id: 4949, x: 2769, z: 4522 },         // hauntedmine_points_info: the controls interface
    valve: { id: 4924, x: 2808, z: 4496 },
    lift: { id: 4937, x: 2807, z: 4494 },         // lift_side_l -> 42_69 2725,4452
    darkE: { id: 4971, x: 2746, z: 4436 },        // with a fungus -> 43_69 2811,4454
    darkW: { id: 4971, x: 2692, z: 4436 },        // -> 43_69 2758,4454
    bossDoor: { id: 4962, x: 2799, z: 4453 },
    lightE: { id: 4973, x: 2812, z: 4452 },       // 43_69 -> 42_69 2750,4437
    rewardL: { id: 4963, x: 2773, z: 4450 },
    rewardR: { id: 4964, x: 2772, z: 4450 },
};
// hauntedmine_point_lever<n> (4949 + n) toggles bit n of %hauntedmine_bits (hauntedmine_points.rs2:130-148).
const LEVER: Record<number, { x: number; z: number }> = {
    1: { x: 2785, z: 4517 }, 2: { x: 2784, z: 4517 }, 3: { x: 2786, z: 4517 }, 4: { x: 2786, z: 4515 },
    5: { x: 2785, z: 4515 }, 6: { x: 2768, z: 4533 }, 7: { x: 2769, z: 4533 }, 8: { x: 2770, z: 4533 },
};
// The cart reaches the end when b=1, d=0, a=1, c=0, j=0 (hauntedmine_points.rs2:18-30); a=bit 2, b=1, c=3, d=4, j=7
// (hauntedmine.constant:14-21). The controls show bit n as model 4914-2n (or 4915-2n mirrored) on its com
// (hauntedmine_points.rs2:6-13).
const WANT: Record<number, number> = { 1: 1, 2: 1, 3: 0, 4: 0, 7: 0 };
const COM: Record<number, [string, boolean]> = {
    1: ['com_209', false], 2: ['com_210', false], 3: ['com_211', true], 4: ['com_212', false],
    5: ['com_213', false], 6: ['com_214', true], 7: ['com_215', true], 8: ['com_216', false],
};
const ITEM = { liftKey: 4078, rewardKey: 4077, fungus: 4075, chisel: 1755, shard: 4082 };

const food = [...mealIds()];
// The hardest hit is 15 (hauntedmine_boss_ghost.rs2). Below 60 Hitpoints a line of 55 would eat at each scratch.
const q = await openQuest({ cap: 4500, eatAt: (max: number) => max < 60 ? 26 : 55, food, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/completed a quest|quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const sq = () => `${x() >> 6}_${z() >> 6}`;
    const client: any = (q.s as any).client;
    const shut = () => q.converse([], () => !q.dialogOpen(), 12);
    // The Take operation despawns the key even if inv_add has no free slot.
    // Verify the slot before either reward. At full HP food cannot be eaten.
    const makeRewardSpace = async () => {
        for (let i = 0; i < 3 && q.inv().length >= 28; i++) {
            await q.guard('reward space');
            const meals = q.inv().filter(it => food.includes(it.id));
            const meal = meals[0];
            if (!meal || q.inv().length < 28) break;
            if (q.hp() < (q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? Infinity)) {
                await q.s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'make room for reward' });
            } else if (meals.length > 1) {
                await q.s.direct({ type: 'dropItem', slot: meal.slot, reason: 'make room for reward at full HP' });
            } else break;
            await q.waitUntil(() => q.inv().length < 28, 4);
        }
        if (q.inv().length >= 28) await q.fail('no room for mine reward');
    };
    const at = (l: L) => q.findLoc(k => k.id === l.id && k.x === l.x && k.z === l.z) ?? l;
    const go = async (label: string, l: L, arrived: () => boolean, stand?: { x: number; z: number }) => {
        if (stand) await q.walk(`to ${label}`, [{ x: stand.x, z: stand.z, tol: 1 }]);
        await q.climb(label, () => at(l), /./, arrived, 5);
        await shut();
    };
    // The haunted carts (hauntedmine_cart1-4, hauntedmine.npc:300-355) patrol one-tile lanes, wait 3 ticks at each
    // end, and push a player on the tile ahead of them back one tile (hauntedmine_cart.rs2:1-13). The lane tiles with a
    // side step (SDK collision): cart 1 (x 2727, z 4491-4509) at 2728,4503, 2726,4502, 2726,4496; cart 4 (x 2739, z
    // 4528-4531) at 2740,4531 and 2738,4529. The bot waits beside a lane until the cart has passed, then runs.
    const carts: Record<string, { z: number; dir: number; seen: number; moved: number }> = { c1: { z: 0, dir: 0, seen: -1, moved: -1 }, c4: { z: 0, dir: 0, seen: -1, moved: -1 } };
    const offCart = q.s.onTick(() => {
        for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
            if (!/^mine cart$/i.test(n.name)) continue;
            const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
            const k = nx === 2727 && nz >= 4489 && nz <= 4511 ? 'c1' : nx === 2739 && nz >= 4526 && nz <= 4533 ? 'c4' : '';
            if (!k) continue;
            const c = carts[k]!;
            if (c.seen >= 0 && nz !== c.z) { c.dir = Math.sign(nz - c.z); c.moved = q.T(); }
            c.z = nz; c.seen = q.T();
        }
    });
    const fresh = (k: string) => carts[k]!.seen === q.T();
    const waitCart = async (label: string, ok: () => boolean, ticks = 80) => {
        for (let i = 0; i < ticks; i++) { await q.guard(label); if (ok()) return; await q.waitTicks(1); }
        await q.fail(`cart wait ${label} ${JSON.stringify(carts)}`);
    };
    const run = (x0: number, z0: number) => q.s.direct({ type: 'walkTo', x: x0, z: z0, running: true, reason: 'SDK' });
    const runTo = (label: string, x0: number, z0: number, ticks: number) => runMineLane(q, run, x0, z0, ticks);
    // Cart 1 lane, north to south (to the fungus-area ladder) or south to north.
    const lane1 = async (south: boolean) => {
        for (let a = 0; a < 5; a++) {
            await q.guard('lane 1');
            if (a > 0) q.stats.retries++;
            if (south) {
                await q.walk('lane 1 north end', [{ x: 2728, z: 4510, tol: 0 }]);
                await waitCart('lane 1 south a', () => fresh('c1') && carts.c1!.dir === -1 && carts.c1!.z <= 4500);
                if (!await runTo('lane 1 niche', 2726, 4496, 12)) continue;
                await waitCart('lane 1 south b', () => fresh('c1') && carts.c1!.dir === 1 && carts.c1!.z >= 4497);
                if (await runTo('lane 1 out', 2725, 4487, 10)) return;
            } else {
                await q.walk('lane 1 south end', [{ x: 2726, z: 4488, tol: 0 }]);
                await waitCart('lane 1 north a', () => fresh('c1') && carts.c1!.dir === 1 && carts.c1!.z >= 4497);
                if (!await runTo('lane 1 niche', 2728, 4503, 12)) continue;
                await waitCart('lane 1 north b', () => fresh('c1') && carts.c1!.dir === -1 && carts.c1!.z <= 4501);
                if (await runTo('lane 1 out', 2729, 4510, 10)) return;
            }
            console.log(`WARN lane 1 try ${a} at ${q.pos()?.worldX},${q.pos()?.worldZ} cart ${JSON.stringify(carts.c1)}`);
        }
        await q.fail('lane 1');
    };
    // Cart 4 lane, north to south only: from the side step 2740,4531, go when the cart is one tile from its south stop
    // or has just reached it (the cart is processed before the player, so a later start meets it leaving).
    const lane4 = async () => {
        for (let a = 0; a < 5; a++) {
            await q.guard('lane 4');
            if (a > 0) q.stats.retries++;
            await q.walk('lane 4 north', [{ x: 2740, z: 4532, tol: 0 }]);
            await runTo('lane 4 side', 2740, 4531, 6);
            await waitCart('lane 4', () => fresh('c4') && carts.c4!.dir === -1 && (carts.c4!.z === 4529 || (carts.c4!.z === 4528 && q.T() - carts.c4!.moved <= 1)));
            const t1 = q.T();
            const dbg = q.s.onTick(() => { if (q.T() - t1 <= 8) console.log(`LANE4 ${q.T() - t1} me ${q.pos()?.worldX},${q.pos()?.worldZ} cart ${carts.c4!.z}/${carts.c4!.dir}`); });
            await runTo('lane 4 step', 2738, 4529, 5);
            const ok4 = await runTo('lane 4 out', 2737, 4526, 8);
            dbg();
            if (ok4) return;
            console.log(`WARN lane 4 try ${a} at ${q.pos()?.worldX},${q.pos()?.worldZ} cart ${JSON.stringify(carts.c4)}`);
        }
        await q.fail('lane 4');
    };

    // HM_FROM=lift starts at step 6 (debug preset quest_hauntedmine_lift: 42_70 north, the key and a fungus, varp 3).
    const FROM = process.env.HM_FROM ?? '';
    const STAGE = q.stageFrom('HM_STAGE');
    // A stop in the fight leaves the account on the boss level, and it goes on there (resume.ts hauntedmineInPlace).
    const HERE = { x: x(), z: z(), level: q.pos()?.level };
    const ON_FLOOR = (STAGE === 7 || STAGE === 8) && onTreusFloor(HERE);
    // After the fight a stop goes on from its room (resume.ts hauntedmineInPlace): the key and its two stairs, or the crystals.
    const ROOM = STAGE >= 9 ? mineEndRoom(HERE) : undefined;
    if (ON_FLOOR || ROOM) console.log(`HM_IN_PLACE ${JSON.stringify({ stage: STAGE, x: x(), z: z(), room: ROOM })}`);
    // The staff gives the fire runes of each cast, and the hand-over in place has no kit pass.
    if (ON_FLOOR && !(q.st()?.equipment ?? []).some((e: any) => e.id === 1387)) {
        const staff = q.inv().find((i: any) => i.id === 1387);
        if (staff) await q.s.bot.equipItem(staff);
    }
    if (!ON_FLOOR && !ROOM) {
    if (FROM !== 'lift') {
    if (STAGE < 1) {
        // 1. The Zealot: Saradomin, challenges, "What quest is that then?" (1, zealot.rs2:18-26,86-90,185-200); "Is there
        // any other way into the mines?" sets the heard-about-key bit (zealot.rs2:97-102); then out by "I must be going now".
        await q.talk('zealot', /^zealot$/i, [/path of saradomin/i, /challenges and quests/i, /what quest is that/i, /any other way into the mines/i,
            /where is the second entrance/i, /i must be going now/i], () => q.sawText(/believe not in luck/i), ZEALOT, 160);
        q.milestone(1);
    } else if (STAGE === 1 && !q.has(ITEM.liftKey)) {
        // At 1 the heard-about-key bit is set only if the talk reached "Is there any other way into the mines?"
        // (zealot.rs2:97-102); the stage-1 talk offers it again (:10).
        // The bit is set before the next menu opens (:101); the pickpocket click then closes the chat.
        await q.talk('zealot again', /^zealot$/i, [/any other way into the mines/i], () => q.sawText(/second entrance may exist/i), ZEALOT, 60);
    }
    // Pickpocket (op3) gives the lift key once the bit is set, whatever the bank holds (zealot.rs2:287-304). From 5 the
    // lift needs no power (hauntedmine_lift.rs2:8-16), so the key has no use.
    if (STAGE < 5 && !q.has(ITEM.liftKey)) {
        await q.step('pickpocket', () => { const n = q.npc(/^zealot$/i); return n ? q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /pickpocket/i.test(o.text))?.opIndex ?? 3, reason: 'SDK' }) : q.waitTicks(1); },
            () => q.has(ITEM.liftKey), 15, 4);
        q.milestone('key');
    }

    // 2. Over the cart to the secondary entrance (3); area 1 to the ledge by back entrance 1; back entrance 2 to area 2.
    let cartLanding: number | undefined;
    await go('cart jump', LOC.cartJump!, () => {
        if (x() > 3444 || z() >= 3240) return false;
        cartLanding ??= q.T();
        return true;
    }, { x: 3446, z: 3236 });
    const cartFree = (cartLanding ?? q.T()) + mineLandingTicks(x(), z());
    if (cartFree > q.T()) await q.waitTicks(cartFree - q.T());
    await go('secondary entrance', LOC.secondary!, () => z() > 9000, { x: 3441, z: 3232 });
    if (STAGE < 3) q.milestone(3);
    // Both dark stairs take a fungus in the pack at each stage, also after the boss (hauntedmine_darkstairs.rs2), and each way
    // out of the mine turns it to dust. So each entry without one plays the cart puzzle.
    // Bench: extra:sweep-hauntedmine-resume-8-room, -8-boss, -9-key, -10-door.
    if (q.has(ITEM.fungus)) {
        await go('ladder area 1', LOC.top1!, () => sq() === '43_71', { x: 3414, z: 9633 });
        await go('ladder 43_71 north', LOC.swN!, () => sq() === '42_70', { x: 2797, z: 4598 });
    } else {
        await go('back 1 out', LOC.back1In!, () => z() < 4000, { x: 3405, z: 9631 });
        await go('back 2 in', LOC.back2!, () => z() > 9000, { x: 3428, z: 3225 });
        await go('ladder area 2', LOC.top2!, () => sq() === '43_71', { x: 3421, z: 9625 });
        await go('ladder 43_71 south', LOC.swS!, () => sq() === '42_70', { x: 2798, z: 4568 });
        await lane1(true);
        await go('ladder fungus area', LOC.eA!, () => sq() === '43_70');
        q.milestone('fungus area');

        // 3. A glowing fungus (hauntedmine_fungus.rs2:1-12) into the cart (:54-69).
        const mush = () => q.findLoc(l => (l.id === 4932 || l.id === 4933));
        // The game refuses the fungus with a full pack, and a kit of two rune stacks fills the pack with the lift key.
        await makeRewardSpace();
        await q.step('fungus', () => { const m = mush(); return m ? q.opLoc(m, q.opIndex(m, /pick/i)) : q.waitTicks(1); }, () => q.has(ITEM.fungus), 25, 5);
        await q.walk('to cart start', [{ x: 2779, z: 4505, tol: 1 }]);
        // A fungus placed before the relog stays in the cart (%hauntedmine_bits, hauntedmine_fungus.rs2:54-69).
        const loaded0 = q.msgCount(/already a load of fungus/i);
        await q.step('fungus in cart', () => q.useOnLoc(ITEM.fungus, at(LOC.cartStart!)),
            () => !q.has(ITEM.fungus) || q.msgCount(/already a load of fungus/i) > loaded0, 15, 4);
        q.milestone('cart loaded');

        // 4. The points: the controls show the 8 bits (randomized on first use); the levers set b, a, c, d, j; the
        // controls' button sends the cart (hauntedmine_points.rs2:1-30).
        const IFACE = componentId('hauntedmine_controls');
        const readBits = (): Record<number, number> => {
            const b: Record<number, number> = {};
            for (const [n, [com, mirrored]] of Object.entries(COM)) {
                const m = client.ifMutable(componentId(`hauntedmine_controls:${com}`))?.model1Id;
                b[Number(n)] = ((mirrored ? 4915 : 4914) - m) / 2;
            }
            return b;
        };
        const openControls = async () => {
            await q.walk('to controls', [{ x: LOC.info!.x, z: LOC.info!.z - 1, tol: 1 }]);
            await q.step('controls', () => q.opLoc(at(LOC.info!)), () => q.st()?.modalInterface === IFACE, 15, 4);
            await q.waitTicks(1);
        };
        await openControls();
        const bits = readBits();
        console.log(`BITS ${JSON.stringify(bits)} modal=${q.st()?.modalInterface}`);
        if (Object.values(bits).some(v => v !== 0 && v !== 1)) await q.fail(`bits unread ${JSON.stringify(bits)}`);
        const pulls = Object.keys(WANT).map(Number).filter(n => bits[n] !== WANT[n]);
        // Lever 7 is in the west row, levers 1-4 in the east cluster; the controls are between them.
        pulls.sort((a, b) => (a === 7 ? -1 : 0) - (b === 7 ? -1 : 0));
        // Points already right (1 in 32 of the random states): the open controls send the cart at once.
        if (pulls.length) { await q.s.sdk.sendCloseModal(); await q.waitTicks(2); }
        for (const n of pulls) {
            const p = LEVER[n]!;
            const k0 = q.msgCount(/you pull the lever/i);
            const pulled = () => q.msgCount(/you pull the lever/i) > k0;
            await q.step(`lever ${n}`, async () => {
                await q.opLoc({ id: 4949 + n, x: p.x, z: p.z });
                await followMineTarget(q, pulled);
            }, pulled, 3, 4);
            bits[n] ^= 1;
        }
        console.log(`PULLS ${pulls.join(',')} at ${q.T()}`);
        if (pulls.length) await openControls();
        const now = readBits();
        if (Object.keys(WANT).some(n => now[Number(n)] !== WANT[Number(n)])) await q.fail(`points wrong ${JSON.stringify(now)}`);
        await q.step('send cart', () => q.s.direct({ type: 'clickComponent', componentId: componentId('hauntedmine_controls:com_222'), reason: 'SDK' }),
            () => q.sawText(/anywhere useful now/i) || q.msgCount(/sunk|right back to where/i) > 0, 25, 2);
        if (!q.sawText(/anywhere useful now/i)) await q.fail('cart not at the end');
        await shut();
        await q.s.sdk.sendCloseModal();
        q.milestone('cart sent');

        // 5. Out the way the bot came (area 2, back entrance 2 to the ledge), in by back entrance 1 to area 1, to the cart
        // end for the fungus (hauntedmine_fungus.rs2:71-82).
        await go('ladder out of fungus area', LOC.wA!, () => sq() === '42_70', { x: 2789, z: 4487 });
        await lane1(false);
        await go('ladder 42_70 south', LOC.neS!, () => sq() === '43_71', { x: 2734, z: 4504 });
        await go('ladder to area 2', LOC.lad2!, () => z() > 9000, { x: 2782, z: 4570 });
        await go('back 2 out', LOC.back2In!, () => z() < 4000, { x: 3409, z: 9623 });
        await go('back 1 in', LOC.back1!, () => z() > 9000, { x: 3430, z: 3232 });
        await go('ladder area 1', LOC.top1!, () => sq() === '43_71', { x: 3414, z: 9633 });
        await go('ladder 43_71 north', LOC.swN!, () => sq() === '42_70', { x: 2797, z: 4598 });
        await go('ladder cart end', LOC.eC!, () => sq() === '43_70', { x: 2710, z: 4539 });
        await makeRewardSpace();
        await q.step('cart end', () => q.opLoc(at(LOC.cartEnd!)), () => q.dialogOpen() || q.has(ITEM.fungus), 20, 4);
        await q.converse([/^take it/i], () => q.has(ITEM.fungus) && !q.dialogOpen(), 15);
        if (!q.has(ITEM.fungus)) await q.fail('fungus from cart');
        q.milestone('fungus');
        await go('ladder from cart end', LOC.wC!, () => sq() === '42_70', { x: 2774, z: 4539 });
    }
    }

    // 6. The lift area: the key on the valve (4, then powered, hauntedmine_lift.rs2:63-91); the lift (5) to the flooded
    // level (:8-27). The ghost that shuts the valve starts only north of the lift (:94-111).
    await lane4();
    await go('ladder lift area', LOC.eB!, () => sq() === '43_70', { x: 2732, z: 4530 });
    await q.walk('to valve', [{ x: 2807, z: 4496, tol: 1 }]);
    if (STAGE < 5) {
        await q.step('valve', () => q.useOnLoc(ITEM.liftKey, at(LOC.valve!)), () => q.msgCount(/you open the valve|already open/i) > 0, 20, 4);
        if (STAGE < 4) q.milestone(4);
    }
    const inLift = () => sq() === '42_69';
    await approachMineLift(q, run);
    await q.step('lift', async () => {
        await q.opLoc(at(LOC.lift!));
        await followMineTarget(q, inLift);
    }, inLift, 15, 4);
    await q.waitUntil(() => z() <= 4452, 6);
    const wade = mineLandingTicks(x(), z());
    if (wade) await q.waitTicks(wade);
    if (STAGE < 5) q.milestone(5);
    }

    /** From any tile of the boss side out of its door and down the light stairs to the flooded level. */
    const leaveBossSide = async () => {
        if (x() < 2799) {
            await q.walk('center to boss door', hauntedMineBossDoorPath(x(), z()) ?? [{ x: 2798, z: 4453, tol: 1 }]);
            await go('boss door out', LOC.bossDoor!, () => x() >= 2799, { x: 2798, z: 4453 });
        }
        await go('light stairs', LOC.lightE!, () => sq() === '42_69', { x: 2811, z: 4453 });
    };
    if (STAGE < 9) {

        // 7. The east dark stairs with the fungus (7) to the boss level (hauntedmine_darkstairs.rs2:34-47).
        if (!ON_FLOOR) await go('dark stairs east', LOC.darkE!, () => sq() === '43_69' || sq() === '42_71', { x: 2745, z: 4437 });
        if (sq() !== '43_69') await q.fail('dark stairs went to the dark level');
        if (STAGE < 7) q.milestone(7);

        // 8. The boss door; the key wakes Treus Dayth (8, hauntedmine_boss_ghost.rs2:18-92).
        const reserve = (starting: boolean) => treusReserve(q.hp(), q.inv(), starting);
        if (reserve(true).leave) await q.fail('Haunted Mine short on healing outside boss room');
        if (x() >= 2799) await go('boss door in', LOC.bossDoor!, () => x() < 2799, { x: 2800, z: 4453 });
        // Remove melee armor before Fire Wave: rune helm/body/legs impose -57 Magic attack while boss carts,
        // cranes, and pickaxes ignore player Defence (hauntedmine_boss_ghost.rs2:174-242).
        const NEGATIVE_MAGIC_ARMOR = /(?:helm|chainbody|platebody|platelegs|plateskirt|kiteshield|sq shield|vamb|d'hide|coif)/i;
        const removedArmor: number[] = [];
        const stripMagicPenaltyArmor = async () => {
            const order = [4, 7, 5, 0, 9, 10];
            const worn = (q.st()?.equipment ?? []).filter((e: any) => e?.id > 0 && NEGATIVE_MAGIC_ARMOR.test(e.name ?? ''));
            worn.sort((a: any, b: any) => (order.indexOf(a.slot) >>> 0) - (order.indexOf(b.slot) >>> 0));
            for (const w of worn) {
                if ((q.st()?.inventory?.length ?? 28) >= 28) break;
                if ((await q.s.bot.unequipItem(w)).success) {
                    removedArmor.push(w.id);
                    await q.waitUntil(() => !(q.st()?.equipment ?? []).some((e: any) => e.slot === w.slot && e.id === w.id), 4);
                }
            }
        };
        await stripMagicPenaltyArmor();
        if (removedArmor.length) console.log(`BOSS stripped armor=[${removedArmor.join(',')}] inv=${q.st()?.inventory?.length ?? '?'}`);
        const keyNpc = () => q.npc(/^innocent looking key$/i);
        // Another player in the room has an own ghost there. Live, the bot took it for its own, left its own chat open and
        // stood 600 ticks.
        const own = treusOwnGhost();
        const ghost = (): any => own.find((q.st()?.nearbyNpcs ?? []) as any[]);
        const boss = () => { const g = ghost(); return /^treus dayth$/i.test(g?.name ?? '') ? g : undefined; };
        const offGhost = q.s.onTick(() => own.see((q.st()?.nearbyNpcs ?? []) as any[]));
        const takeKey = (k: any) => { own.wake((q.st()?.nearbyNpcs ?? []) as any[]); return q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: q.opIndex(k, /take/i), reason: 'SDK' }); };
        let journalKill = false;
        const killed = () => journalKill || q.sawText(/killing strike/i);
        if (q.dialogOpen()) await shut();
        await q.step('boss key', () => { const k = keyNpc(); return k ? takeKey(k) : q.waitTicks(1); },
            () => q.dialogOpen() || !!boss(), 20, 4);
        await q.converse([], () => !!boss() && !q.dialogOpen(), 40);
        // hauntedmine_boss_ghost.rs2:54-72 spawns Treus Dayth, then runs p_delay(1)+p_delay(1)+p_delay(2) (7t)
        // before cam_reset clears delayed and fades the ghost. Wait out the cutscene so HOME walk isn't refused.
        if (boss()) {
            await q.waitUntil(() => !boss(), HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS);
        }
        if (STAGE < 8) q.milestone(8);
        // 9. The fight: the ghost moves after hits (ai_queue1, :244-245) to one of 6 spots and fades (no Attack op) on the
        // way. Each 5 ticks it attacks by where the PLAYER stands (:112-147): a cart on a track zone pushes the player
        // along the track (:136-142,157-195; the old deaths were in the track-end pockets), a crane near a crane zone, else
        // a pickaxe (max 15, 10 under Protect from Missiles, :228-241). Fire Wave is an ap trigger (player_magic.rs2:40):
        // the server walks a caster until it has line of sight (GameMap.ts:485-487), and the room's machinery blocks
        // projectiles (the SDK collision has no projectile flags here, so it cannot predict that). So the bot walks to a
        // cast tile per ghost spot, off every cart track, before it casts, and walks out of a pocket at once.
        const spellFor = () => {
            const m = q.s.sdk.getSkill('Magic')?.level ?? 1;
            if (m >= 75 && q.cnt(565) >= 1 && q.cnt(556) >= 5) return componentId('magic:fire_wave');
            if (m >= 59 && q.cnt(560) >= 1 && q.cnt(556) >= 4) return componentId('magic:fire_blast');
            if (m >= 35 && q.cnt(562) >= 1 && q.cnt(556) >= 3) return componentId('magic:fire_bolt');
            if (m >= 13 && q.cnt(558) >= 1 && q.cnt(556) >= 2) return componentId('magic:fire_strike');
            return undefined;
        };
        const PFMISS = 13;
        const inz = (x0: number, z0: number, x1: number, z1: number, px: number, pz: number) => px >= x0 && px <= x1 && pz >= z0 && pz <= z1;
        const TRACKS: Array<[number, number, number, number]> = [[2783, 4446, 2783, 4453], [2785, 4447, 2785, 4452],
            [2791, 4447, 2791, 4452], [2793, 4446, 2793, 4453], [2783, 4456, 2784, 4456], [2791, 4456, 2794, 4456], [2781, 4462, 2795, 4462]];
            const onTrack = (px: number, pz: number) => TRACKS.some(([x0, z0, x1, z1]) => inz(x0, z0, x1, z1, px, pz));
        // The ghost attacks by the tile of the player (hauntedmine_boss_ghost.rs2, hauntedmine_boss_timer). At 2782,4456 it
        // picks the cart of the track 2782-2784,4456, and that cart runs only from 2783 to 2784, so no attack arrives.
        const HOME = { x: 2782, z: 4456 };
        // The north-east pocket between the z 4456 and z 4462 tracks beside the crane at 2793,4458: a cart push along the
        // z 4462 track ends there and a crane hits on (the old deaths, and 1 death in this script's first full proof).
        const ne = (px: number, pz: number) => px >= 2790 && pz >= 4458 && pz <= 4463;
        const via = async (pts: Array<[number, number]>) => {
            for (const [wx, wz] of treusWaypoints(x(), z(), pts)) {
                if (q.near(wx, wz, 0)) continue;
                if (treusNorthLeg(x(), z(), wx, wz)) await q.waitUntil(() => treusTrackFree(ghost()), 6);
                await q.s.direct({ type: 'walkTo', x: wx, z: wz, running: true, reason: 'SDK' });
                await q.waitUntil(() => q.near(wx, wz, 0), 7);
            }
        };
        let flipCross = false;
        const cross = (north: boolean) => treusTrackCross(q.st()?.nearbyNpcs ?? [], north, flipCross);
        // The north spot (2788-2789,4463): cast from 2787,4461 (off the track), reached along the z 4461 row from the
        // west end of the track (the proven route of the earlier fight logic).
        const NORTH = { x: 2787, z: 4461 };
        // Spots (local 43_69 coords +2752,+4416) and the cast tiles that hit from them in the proof runs. Routes: the x 2786
        // column between the x 2785 track and the crane at 2787,4451 to the south, row 4454 then 4455 to the east, the
        // z 4461 row from its west end to the north.
        type Spot = { name: string; x: number; z: number; cast: Array<[number, number]>; route: (mx: number, mz: number) => Array<[number, number]> | undefined };
        const exitNe = (mx: number, mz: number): Array<[number, number]> => (mx < 2790 || mz < 4455 ? [] : [...(mz === 4455 ? [[2791, 4455] as [number, number]] : cross(false)), [HOME.x, HOME.z]]);
        // Exiting row 4462 west of x=2790 steps south off the track at x=2780 so a parked cart at 2781,4462 is bypassed.
        const exitNorthWest = (mx: number, mz: number): Array<[number, number]> => (mz >= 4462 && mx < 2790 ? [[2780, 4461], [2781, 4461], [2781, 4457]] : exitNe(mx, mz));
        const SPOTS: Spot[] = [
            { name: 'E', x: 2794, z: 4452, cast: [[2794, 4454], [2794, 4453]], route: (mx, mz) => [...exitNorthWest(mx, mz), [2790, 4454], [2791, 4455], [2793, 4455]] },
            // NE: cross the z=4456 cart track (treusTrackCross; x=2795,4455-4456 are blocked machinery) and end on 2796,4457 (never 2794,4455 which pulls onto track).
            { name: 'NE', x: 2796, z: 4460, cast: [[2796, 4457]], route: (mx, mz) => [...exitNorthWest(mx, mz), [2790, 4454], ...cross(true), [2796, 4457]] },
            { name: 'N', x: 2788, z: 4463, cast: [[NORTH.x, NORTH.z]], route: (mx, mz) => [...exitNe(mx, mz), ...(mz >= 4459 && mz <= 4461 && mx < 2790 ? [] : mz >= 4462 && mx < 2790 ? [[2780, 4461] as [number, number], [2783, 4461] as [number, number]] : [[2781, 4457] as [number, number], [2781, 4461] as [number, number]])] },
            { name: 'NW', x: 2780, z: 4460, cast: [[2780, 4459], [2779, 4458], [2780, 4460]], route: (mx, mz) => (mz >= 4462 && mx < 2790 ? [[2780, 4461]] : mz >= 4459 && mx < 2790 ? [[2781, 4461], [2780, 4461]] : exitNe(mx, mz)) },
            { name: 'W', x: 2780, z: 4454, cast: [[HOME.x, HOME.z], [2782, 4454], [2786, 4454]], route: exitNorthWest },
            { name: 'S', x: 2787, z: 4444, cast: [[2786, 4446], [2786, 4448]], route: (mx, mz) => [...exitNorthWest(mx, mz), ...(mx === 2786 && mz < 4455 ? [] : [[2786, 4454] as [number, number], [2786, 4450] as [number, number]])] },
        ];
        const hitFrom = new Set<string>();   // tile>spot pairs that hit in this fight
        let shownAt = -1;                    // the tick at which the ghost took its Attack op
        const TREUS_APPEAR_TICKS = 3;
        const bad = new Set<string>();   // tile>spot pairs that did not hit (a dry cast or a failed walk)
        let prayT = -99;
        const offPray = q.prayerGuardOn() ? () => {} : q.s.onTick(() => {
            if (q.T() - prayT < 4 || (q.st()?.prayers?.prayerPoints ?? 0) <= 0 || q.st()?.prayers?.activePrayers?.[PFMISS] || sq() !== '43_69' || x() >= 2799) return;
            prayT = q.T();
            void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMISS, reason: 'SDK' });
        });
        let spotNow = '', castSpot = '', failHere = '', lastCast = -99, mxp = 0, casts = 0, moves = 0, pushes = 0, walked = 0, castAt = '', seenT = q.T();
        await q.s.direct({ type: 'walkTo', x: HOME.x, z: HOME.z, running: true, reason: 'SDK' });
        // The kill page (queue hauntedmine_boss_death, :247-254) sets 9. A key taken at 8 with the ghost
        // gone wakes it again (:18-26,52), so a round ends with the key and the next round fights on.
        // A ghost killed while it is faded (the kill lands after the hit's move turned it into
        // hauntedmine_boss_ghost_faded, which has no ai_queue3, :244-249) stays at 0 hitpoints and takes no more damage, and
        // the key stays blocked while it lives (:23-26). Its timer deletes it when the player leaves the fight zone
        // (:117-123; the door zone x 2799-2807 does not count), so the bot steps out past the door zone and back, and the
        // key wakes a new ghost.
        let zeroT = -1;
        const exitToCenter = async () => {
            for (let k = 0; k < 8 && (ne(x(), z()) || z() >= 4457); k++) {
                if (x() >= 2790 && z() >= 4457) await via([...cross(false), [HOME.x, HOME.z]]);
                else if (x() < 2790 && z() >= 4462) await via([[2780, 4461], [2781, 4461], [2781, 4457], [HOME.x, HOME.z]]);
                else if (x() < 2790 && z() >= 4457) await via([[2781, 4461], [2781, 4457], [HOME.x, HOME.z]]);
                if (z() >= 4457) await q.waitTicks(2);
            }
            if (z() > 4456) await via([[HOME.x, HOME.z]]);
        };
        const leaveBossRoom = async () => {
            if (x() < 2799) {
                await exitToCenter();
                await q.walk('center to boss door', [{ x: 2791, z: 4454, tol: 1 }]);
                await go('boss door out', LOC.bossDoor!, () => x() >= 2799, { x: 2798, z: 4453 });
            }
            await q.walk('past the door zone', [{ x: 2808, z: 4453, tol: 0 }]);
            if (!beyondTreusDoor(x(), z())) await q.fail('Treus exit unobserved');
            await q.waitTicks(1);
        };
        const ghostPfm = q.prayerGuardOn() ? q.protectPrayer(PFMISS) : null;
        let steadyPfm: { release(): void } | null = null;
        const restPfm = () => { steadyPfm?.release(); steadyPfm = null; };
        const offSteady = ghostPfm ? q.s.onTick(() => {
            if (!treusSteadyPrayer({ x: x(), z: z() }, HOME, q.st()?.prayers?.prayerPoints ?? 0)) restPfm();
            else steadyPfm ??= q.protectPrayer(PFMISS, 'steady');
        }) : () => {};
        const rounds = 6;
        try {
            for (let round = 0; round < rounds && !q.has(ITEM.rewardKey); round++) {
                seenT = q.T(); zeroT = -1;
                let stuckGhost = false;
                for (let i = 0; i < 900 && !killed(); i++) {
                    await q.guard('boss');
                    if (reserve(false).leave) {
                        await leaveBossRoom();
                        await q.fail('Treus healing reserve reached, exited boss room');
                    }
                    const me = q.pos()!;
                const mx = me.worldX, mz = me.worldZ;
                // The kill page can close before it is read: no ghost in view for 20 ticks after a hit ends the fight
                // too (the reward key step then proves it).
                // The ghost drops out of the NPC list from some tiles (2781,4459, 2786,4461, 2787,4445 in the proofs) while
                // it lives, so only an empty list from home counts; from elsewhere the bot walks home first.
                const gh: any = ghost();
                if (gh?.hp === 0) { if (zeroT < 0) zeroT = q.T(); else if (q.T() - zeroT >= 4) { stuckGhost = true; break; } } else if (gh?.hp > 0) zeroT = -1;
                if (gh) seenT = q.T();
                else if (q.T() - seenT >= 15 && casts > 0 && q.near(HOME.x, HOME.z, 0)) break;
                else if (q.T() - seenT >= 5 && !q.near(HOME.x, HOME.z, 0) && !onTrack(mx, mz) && !ne(mx, mz)) {
                    await via(mx >= 2790 && mz >= 4455 ? exitNe(mx, mz) : mz >= 4462 && mx < 2790 ? [[2780, 4461], [2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : mz >= 4459 ? [[2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : [[HOME.x, HOME.z]]);
                    continue;
                }
                // An open chat blocks each cast and walk of this loop.
                if (q.dialogOpen() && !killed()) { await shut(); continue; }
                // Wait on the tile that no attack reaches while the ghost is faded.
                if (gh && !boss() && !q.near(HOME.x, HOME.z, 0) && !onTrack(mx, mz) && !ne(mx, mz) && !(castAt && q.T() - lastCast < 4)) {
                    await via(mx >= 2790 && mz >= 4455 ? exitNe(mx, mz) : mz >= 4462 && mx < 2790 ? [[2780, 4461], [2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : mz >= 4459 ? [[2781, 4461], [2781, 4457], [HOME.x, HOME.z]] : [[HOME.x, HOME.z]]);
                    continue;
                }
                // A cast that made the server walk the bot: that tile does not see the ghost for the engine.
                if (castAt && q.T() - lastCast === 2 && `${mx},${mz}` !== castAt.split('>')[0]) console.log(`BOSS ${q.T()} cast walked: ${castAt} now ${mx},${mz}`);
                // Pushed onto a track (or into a pocket): back to home at once unless already melee-fighting without runes.
                const bCur = boss();
                const hasWavePre = spellFor() !== undefined;
                const bgx = bCur ? (bCur.tileX ?? bCur.x) : 0, bgz = bCur ? (bCur.tileZ ?? bCur.z) : 0;
                const meleeDist = bCur ? Math.max(Math.abs(mx - bgx), Math.abs(mz - bgz)) : 99;
                const meleeInNe = !hasWavePre && !!bCur && ne(bgx, bgz) && ne(mx, mz);
                const meleeAdjacent = !hasWavePre && !!bCur && meleeDist <= 1;
                // Casting at an NE ghost from 2796,4457 can make the server step north to 2796,4459 for LOS;
                // allow the 3-tick cast window on the east edge (x >= 2795, z <= 4460) before exiting the pocket.
                const castingInNe = !!castAt && castSpot === 'NE' && q.T() - lastCast < 4 && mx >= 2795 && mz <= 4460;
                if ((onTrack(mx, mz) && !meleeAdjacent) || (ne(mx, mz) && !meleeInNe && !castingInNe) || (mz >= 4462 && mx < 2790 && !meleeAdjacent)) {
                    pushes++;
                    console.log(`BOSS ${q.T()} pushed to ${mx},${mz}`);
                    // Out of the pocket by its east side (2796,4457-4461); off the west half of the z 4462 track to row 4461.
                    if (ne(mx, mz) || (mz === 4462 && mx >= 2790)) await via([[2796, 4457], ...cross(false), [HOME.x, HOME.z]]);
                    else if (mz >= 4462 && mx <= 2781) await via([[2780, 4461], [2783, 4461]]);
                    else if (mz >= 4461) await via([[Math.min(mx, 2786), 4461]]);
                    else await via([[HOME.x, HOME.z]]);
                    continue;
                }
                // A cast with no Magic XP after 4 ticks (a splash still gives XP) never fired: only blacklist tiles not already proven to hit.
                // A cast that walks the bot first fires some ticks later.
                if (castAt && q.T() - lastCast >= (`${mx},${mz}` === castAt.split('>')[0] || q.xp('Magic') > mxp ? 4 : 7)) {
                    const pair = `${castAt.split('>')[0]}>${castSpot}`;
                    if (q.xp('Magic') === mxp && boss()) {
                        if (!hitFrom.has(pair)) bad.add(pair);
                        console.log(`BOSS ${q.T()} dry cast ${castAt} (${castSpot})`);
                    } else if (q.xp('Magic') > mxp) {
                        hitFrom.add(pair);
                        hitFrom.add(`${mx},${mz}>${castSpot}`);
                        console.log(`BOSS ${q.T()} hit ${castAt} (${castSpot})`);
                    }
                    castAt = '';
                }
                const b = boss();
                if (!b) shownAt = -1;
                else if (shownAt < 0) shownAt = q.T();
                const castComp = spellFor();
                const hasWaveRunes = castComp !== undefined;
                if (hasWaveRunes && (q.st()?.inventory?.length ?? 28) < 28 && (q.st()?.equipment ?? []).some((e: any) => e?.id > 0 && NEGATIVE_MAGIC_ARMOR.test(e.name ?? ''))) {
                    await stripMagicPenaltyArmor();
                }
                // Space low-HP finishing casts by 7 ticks when the prior cast spent XP so its fade/death settles first.
                const castCooldown = b && (b.hp ?? 0) > 0 && (b.hp ?? 0) <= 22 && q.xp('Magic') > mxp ? 7 : 5;
                if (b && !q.dialogOpen() && !hasWaveRunes) {
                    const gx = b.tileX ?? b.x, gz = b.tileZ ?? b.z;
                    const sp = SPOTS.reduce((m, o) => Math.max(Math.abs(o.x - gx), Math.abs(o.z - gz)) < Math.max(Math.abs(m.x - gx), Math.abs(m.z - gz)) ? o : m);
                    const dist = Math.max(Math.abs(mx - gx), Math.abs(mz - gz));
                    if (!sp.cast.some(([cx, cz]) => cx === mx && cz === mz) && dist > 2) {
                        const [cx, cz] = sp.cast[0]!;
                        await via([...(sp.route(mx, mz) ?? []), [cx, cz]]);
                    } else if (q.T() - lastCast >= 4 && (q.pos()?.combat?.targetIndex !== b.index || dist > 1)) {
                        lastCast = q.T();
                        await q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: q.opIndex(b, /attack/i), reason: 'SDK' });
                    }
                } else if (b && !q.dialogOpen() && !(castAt && q.T() - lastCast < 7) && q.T() - lastCast >= castCooldown) {
                    const gx = b.tileX ?? b.x, gz = b.tileZ ?? b.z;
                    // The ghost's spot (nearest of the 6, :308-342) gives the cast tiles: the tiles that hit in the
                    // proof runs (BOSS hit lines). The SDK collision has no projectile blockers in this room, so its
                    // line of sight cannot pick them.
                    const sp = SPOTS.reduce((m, o) => Math.max(Math.abs(o.x - gx), Math.abs(o.z - gz)) < Math.max(Math.abs(m.x - gx), Math.abs(m.z - gz)) ? o : m);
                    const here = `${mx},${mz}`;
                    if (!sp.cast.some(([cx, cz]) => cx === mx && cz === mz) && !hitFrom.has(`${here}>${sp.name}`)) {
                        const [cx, cz] = sp.cast.find(([cx, cz]) => !bad.has(`${cx},${cz}>${sp.name}`)) ?? sp.cast[0]!;
                        moves++;
                        const t0 = q.T();
                        await via([...(sp.route(mx, mz) ?? []), [cx, cz]]);
                        walked += q.T() - t0;
                        if (!q.near(cx, cz, 0) && boss()) {
                            if (sp.name === 'NE') flipCross = !flipCross;
                            bad.add(`${cx},${cz}>${sp.name}`);
                            console.log(`BOSS ${q.T()} move to ${cx},${cz} (${sp.name}) failed at ${q.pos()?.worldX},${q.pos()?.worldZ}`);
                            if (sp.cast.every(([x0, z0]) => bad.has(`${x0},${z0}>${sp.name}`))) for (const [x0, z0] of sp.cast) bad.delete(`${x0},${z0}>${sp.name}`);
                        } else console.log(`BOSS ${q.T()} moved ${here} -> ${cx},${cz} for ${sp.name} ghost ${gx},${gz}`);
                        continue;
                    }
                    // hauntedmine_boss_move ends with npc_changetype and npc_delay(2). The server refuses a cast at a delayed npc
                    // (OpNpcTHandler), but the walk that the client sends before it still runs.
                    if (q.T() - shownAt < TREUS_APPEAR_TICKS) { await q.waitTicks(1); continue; }
                    spotNow = sp.name;
                    casts++; lastCast = q.T(); mxp = q.xp('Magic');
                    castAt = `${q.pos()!.worldX},${q.pos()!.worldZ}>${gx},${gz}`; castSpot = spotNow;
                    await q.s.direct({ type: 'spellOnNpc', npcIndex: b.index, spellComponent: castComp!, reason: 'SDK' });
                }
                if (i % 20 === 0) {
                    const g: any = ghost();
                    console.log(`BOSS ${q.T()} me ${mx},${mz} npc ${g?.name}@${g?.tileX ?? g?.x},${g?.tileZ ?? g?.z} hp=${g?.hp}/${g?.maxHp} casts=${casts} moves=${moves} pushes=${pushes} bad=${bad.size} myhp=${q.hp()} pray=${q.st()?.prayers?.prayerPoints}`);
                }
                await q.waitTicks(1);
            }
            if (!killed() && !q.dialogOpen() && !boss() && !stuckGhost && q.near(HOME.x, HOME.z, 0) && q.T() - seenT >= 15) {
                try {
                    journalKill = await readQuestJournalStage(q, 'hauntedmine', /Haunted Mine/i, treusDefeated);
                } catch (error) {
                    if (!(error instanceof Error) || error.message !== 'hauntedmine stage unobserved within deadline') throw error;
                    console.log(`WARN Treus journal unconfirmed: ${String(error)}`);
                }
            }
            if (!killed() && (reserve(true).leave || round + 1 >= rounds)) {
                await leaveBossRoom();
                await q.fail('Treus retry refused outside boss room');
            }
            if (stuckGhost && !killed()) {
                console.log(`BOSS ${q.T()} ghost at 0 hp: out past the door zone and back`);
                await leaveBossRoom();
                if (reserve(true).leave) await q.fail('Treus healing reserve spent on exit');
                await go('boss door in', LOC.bossDoor!, () => x() < 2799, { x: 2800, z: 4453 });
            }
            await q.waitUntil(() => killed(), stuckGhost ? 1 : (boss() ? 40 : 10));
            if (!killed()) console.log(`WARN round ${round}: no kill page at ${q.T()}`);
            await shut();
            await exitToCenter();
            await q.walk('to key', [{ x: 2788, z: 4454, tol: 0 }]);
            if (!killed() && reserve(true).leave) {
                await leaveBossRoom();
                await q.fail('Treus healing reserve spent before key');
            }
            await makeRewardSpace();
            await takeTreusRewardKey({
                hasKey: () => q.has(ITEM.rewardKey),
                defeated: killed,
                boss,
                keyNpc,
                dialogOpen: () => q.dialogOpen(),
                takeKey,
                waitUntil: (ok, ticks) => q.waitUntil(ok, ticks),
                shut,
            });
            }
        } finally {
            offGhost();
            offSteady();
            restPfm();
            ghostPfm?.release();
        }
        if (!q.has(ITEM.rewardKey)) await q.fail('reward key');
        for (const id of removedArmor) {
            const item = q.inv().find((i: any) => i.id === id);
            if (item) await q.s.bot.equipItem(item);
        }
        q.milestone(9);

        // 10. Out of the boss room, down the light stairs, up the west stairs (light now, :36) to the reward door (10,
        // hauntedmine_crystals.rs2:1-29) and a crystal cut with the chisel (complete, :39-56).
        await exitToCenter();
        await q.walk('center to boss door', [{ x: 2791, z: 4454, tol: 1 }]);
        await go('boss door out', LOC.bossDoor!, () => x() >= 2799, { x: 2798, z: 4453 });
        await go('light stairs', LOC.lightE!, () => sq() === '42_69', { x: 2811, z: 4453 });
        offPray();
    } else if (ROOM === 'boss' && q.has(ITEM.rewardKey)) {
        await leaveBossSide();
    } else if (!q.has(ITEM.rewardKey) && ROOM !== 'crystals') {
        // From 9 the boss key gives the reward key again (hauntedmine_boss_ghost.rs2:18-31).
        if (ROOM !== 'boss') await go('dark stairs east', LOC.darkE!, () => sq() === '43_69', { x: 2745, z: 4437 });
        if (x() >= 2799) await go('boss door in', LOC.bossDoor!, () => x() < 2799, { x: 2800, z: 4453 });
        // The path to the door goes round the cart track, and its last tile is the door.
        await q.walk('to key', [...hauntedMineBossDoorPath(x(), z())?.slice(0, -1) ?? [], { x: 2788, z: 4454, tol: 0 }]);
        await makeRewardSpace();
        await q.step('reward key', () => { const k = q.npc(/^innocent looking key$/i); return k ? q.s.direct({ type: 'interactNpc', npcIndex: k.index, optionIndex: q.opIndex(k, /take/i), reason: 'SDK' }) : q.waitTicks(1); },
            () => q.has(ITEM.rewardKey), 20, 4);
        await shut();
        await leaveBossSide();
    }
    if (ROOM !== 'reward-side' && ROOM !== 'crystals') await go('dark stairs west', LOC.darkW!, () => sq() === '43_69', { x: 2693, z: 4438 });
    if (ROOM !== 'crystals') {
        await q.walk('to reward door', [{ x: 2772, z: 4451, tol: 0 }]);
        await q.climb('reward door', () => at(LOC.rewardR!), /open/i, () => z() < 4450, 5);
    }
    if (STAGE < 10) q.milestone(10);
    await makeRewardSpace();
    const crystal = () => q.findLoc(l => l.id === 4928);
    const cutDone = () => questDone || q.has(ITEM.shard);
    await q.step('crystal', () => cutMineCrystal(crystal,
        () => q.walk('to crystals', [{ x: 2789, z: 4430, tol: 2 }]), cutDone,
        c => q.opLoc(c, q.opIndex(c, /cut|chip|mine/i))), cutDone, 40, 4);
    await q.waitUntil(() => questDone, 5);
    await shut();
    q.milestone(11);
    off(); offCart();
    await q.end(questDone, `qp=2 shard=${q.has(ITEM.shard)}`);
} catch (e) { await q.fail(String(e)); }
