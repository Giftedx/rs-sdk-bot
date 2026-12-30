// Mountain Daughter from any state of the quest. No quest stands before it; Agility 20.
// Reward: 2 QP, 50,000 Prayer XP, 25,000 Attack XP and the Bearhead (mdaughter_asleif.rs2).
// packages/workers/src/quest/mdaughter.ts reads the state from the transmitted varp 423 and names the next errand, so a new
// login goes on where the last one stopped.
// A run in walking order: down the cliff, Hamal, the island in the pool, Hamal and Jokul, Svidi, Brundt in Rellekka, the Ancient
// Rock, White Wolf Mountain and back by two Camelot Teleports, Brundt, Svidi, Hamal, the island, the cave of the Kendal, Hamal,
// Ragnar and the burial on the island.
import { errandKit, type Spot } from '../route/errand-kit';
import { openQuest } from './quest-lib';
import {
    AXES, CAIRN_ROCKS, FOOD, GRAVE, inKendalCave, MDAUGHTER, MDAUGHTER_FINDS, MDAUGHTER_ITEM as I, MDAUGHTER_VARP, mdaughterKit, mdaughterMove, mdaughterState,
    onIsland, onIslet, PEACE, PICKAXES, rockPickaxe, STAVES, THORN_GLOVES, type MdaughterMove,
} from '../../packages/workers/src/quest/mdaughter';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { AHOY, AHOY_FLAG_VARP, AHOY_ITEM as A, AHOY_VARP, ahoyState } from '../../packages/workers/src/quest/ahoy';
import { POT } from '../../packages/workers/src/gather/ectofuntus';
import { questFlags } from '../../packages/core/src/quest-status';

const HAMAL: Spot = { x: 2811, z: 3672 }, JOKUL: Spot = { x: 2811, z: 3680 }, RAGNAR: Spot = { x: 2765, z: 3675 };
const SVIDI: Spot = { x: 2714, z: 3672, tol: 4 }, BRUNDT: Spot = { x: 2658, z: 3667 };
/** Svidi walks up to 30 tiles from his place. */
const SVIDI_SEARCH: Spot[] = [SVIDI, { x: 2700, z: 3672, tol: 4 }, { x: 2714, z: 3655, tol: 4 }, { x: 2728, z: 3672, tol: 4 }, { x: 2714, z: 3690, tol: 4 }];
const BOULDER = { id: 5842, x: 2765, z: 3666 }, CLIFF_TOP: Spot = { x: 2766, z: 3666, tol: 1 };
const ASHES = 592, BOWL = 1923, VIAL = 229, PIE_DISH = 2313;
const ROCKSLIDE = { id: 5847, x: 2760, z: 3658 }, SLIDE_SOUTH: Spot = { x: 2760, z: 3657, tol: 0 }, SLIDE_NORTH: Spot = { x: 2760, z: 3659, tol: 1 };
const TREE = { id: 5848, x: 2772, z: 3679 }, TREE_FOOT: Spot = { x: 2772, z: 3678, tol: 1 }, POLE_ROCKS = { id: 5849, x: 2773, z: 3688 };
const STONE_WEST = { id: 5850, x: 2775, z: 3691 }, STONE_EAST = { id: 5851, x: 2777, z: 3691 }, SHINING_POOL = 5897;
const MUD_LOCS = [5883, 5885, 5886], MUD: Spot = { x: 2808, z: 3664, tol: 1 }, POLE: Spot = { x: 2813, z: 3685, tol: 1 };
const TENT_DOOR = { id: 5891, x: 2799, z: 3665 }, TENT: Spot = { x: 2799, z: 3666, tol: 0 }, ANCIENT_ROCK = { id: 5895, x: 2799, z: 3660 };
const BUSH = { id: 5856, x: 2849, z: 3498 }, BUSH_SIDE: Spot = { x: 2848, z: 3497, tol: 1 };
const DEAD_TREE = 5904, STUMP = 5905, TREE_WEST = { x: 2802, z: 3703 }, TREE_EAST = { x: 2807, z: 3703 };
const CAVE_IN = { id: 5857, x: 2809, z: 3703 }, CAVE_OUT = { id: 5858, x: 2805, z: 10104 }, KENDAL: Spot = { x: 2788, z: 10081, tol: 3 }, CORPSE: Spot = { x: 2784, z: 10079, tol: 1 };
const KENDAL_FIGHTER = 1813, MOUND = { id: 5861, x: 2783, z: 3694 };
const ROCK_SPAWNS: Spot[] = [{ x: 2812, z: 3680 }, { x: 2809, z: 3679 }, { x: 2812, z: 3687 }, { x: 2804, z: 3660 }];
const CAMELOT = { x: 2757, z: 3478, level: 0 }, SEERS_BANK = { x: 2725, z: 3492, level: 0 };

type At = { x: number; z: number };
/** The tent of Hamal. Its flap shuts again 500 ticks after somebody opened it. */
const HAMAL_DOOR = { x: 2805, z: 3672 };
const inHamalTent = (p: At): boolean => p.x >= 2805 && p.x <= 2812 && p.z >= 3670 && p.z <= 3676;
/** Between the trees that hide the cave. */
const byCave = (p: At): boolean => p.x >= 2803 && p.x <= 2811 && p.z >= 3701 && p.z <= 3707;
/** Inside the fence of the camp, the lake shore and the trees: only the rockslide and the cliff lead there. */
const inCamp = (p: At): boolean => p.x >= 2756 && p.x <= 2823 && p.z >= 3654 && p.z <= 3707
    && !(p.x <= 2768 && p.z <= 3658) && !(p.x <= 2767 && p.z >= 3664 && p.z <= 3668);
const inRockTent = (p: At): boolean => p.x >= 2796 && p.x <= 2801 && p.z >= 3659 && p.z <= 3665;

const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-mdaughter';
const q = await openQuest({ cap: 6000, eatAt: 45, burst: true });
const p = prepHandle(q);
try {
    const word = (): number => (q.s.client as { var?: number[] } | undefined)?.var?.[MDAUGHTER_VARP] ?? 0;
    const state = () => mdaughterState(word());
    const stage = () => state().stage;
    const { wearing: worn, shut, wear, takeOff, itemOp, talk, pickUp, drop } = errandKit(q, 'MDAUGHTER', (label, to) => go(label, to));
    const held = (id: number): number => q.cnt(id) + (worn(id) ? 1 : 0);
    const here = () => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0, level: q.lvl() ?? 0 });
    const journal = () => questFlags(q.s.client)?.find(f => f.name === 'Mountain Daughter')?.state;
    const first = (ids: readonly number[]) => ids.find(id => held(id) > 0);
    const camelot = async () => {
        await shut();
        await q.teleport('camelot teleport', 'magic:camelot_teleport', CAMELOT.x, CAMELOT.z);
    };
    const canCamelot = () => q.canCast('magic:camelot_teleport');

    // The camp, the pool, the tent and the cave each have a way in and out that the router does not know.
    const onPool = () => onIsland(here()) || onIslet(here());
    const chop = async (label: string, tree: At, from: At, over: () => boolean) => {
        await q.dash(`${label}: beside the tree`, from.x, from.z, 0, 12);
        await q.step(label, () => {
            const loc = q.findLoc((l: any) => l.x === tree.x && l.z === tree.z && (l.id === DEAD_TREE || l.id === STUMP));
            return loc && q.opLoc(loc, 1);
        }, over, 12, 5);
    };
    const outOfCave = async () => {
        if (inKendalCave(here())) {
            await q.dash('to the cave exit', CAVE_OUT.x + 1, CAVE_OUT.z - 1, 2, 40);
            await q.step('leave the cave', () => q.opLoc(CAVE_OUT, 1), () => !inKendalCave(here()), 15);
        }
        if (byCave(here())) {
            if (here().x > TREE_EAST.x) await chop('second tree', TREE_EAST, { x: TREE_EAST.x + 1, z: TREE_EAST.z }, () => here().x < TREE_EAST.x);
            await chop('first tree', TREE_WEST, { x: TREE_WEST.x + 1, z: TREE_WEST.z }, () => here().x < TREE_WEST.x);
        }
    };
    const outOfTent = async () => {
        for (let k = 0; k < 4 && inRockTent(here()); k++) {
            await q.step('leave the tent', () => q.opLoc(TENT_DOOR, 1), () => !inRockTent(here()) || q.dialogOpen(), 10);
            if (q.dialogOpen()) await q.converse([], () => !inRockTent(here()), 15);
            await q.waitUntil(() => !inRockTent(here()), 4);
        }
    };
    /** Off the pool: the plank leads to the foot of the tree, and the slip from the stone to the north shore. */
    const offPool = async (north: boolean) => {
        if (!onPool()) return;
        await shut();
        if (!onIsland(here())) { await crossRest(); }
        if (north) { await q.step('swim to the north shore', () => q.opLoc(STONE_EAST, 1), () => !onPool() && here().z >= 3697, 20); return; }
        for (let k = 0; k < 4 && onPool(); k++) {
            await q.step('plank back', () => q.useOnLoc(I.plank, STONE_EAST), () => q.dialogOpen() || !onPool(), 12);
            await q.converse([/^Yes\.$/], () => !onPool(), 14);
        }
        await q.waitUntil(() => modalShut(), 4);
    };
    const modalShut = () => ((q.s.client as any)?.mainModalId ?? -1) === -1;
    const outOfCamp = async () => {
        if (!inCamp(here())) return;
        await q.travel('to the rockslide', SLIDE_NORTH);
        await q.step('over the rockslide', () => q.opLoc(ROCKSLIDE, 1), () => q.dialogOpen() || here().z <= 3657, 12);
        await q.converse([], () => here().z <= 3657 && here().x < 2770, 20);
    };
    const intoCamp = async () => {
        if (inCamp(here())) return;
        if (stage() === MDAUGHTER.notStarted) {
            await q.travel('to the top of the cliff', CLIFF_TOP);
            await q.step('down the cliff', () => q.useOnLoc(I.rope, BOULDER), () => here().z <= 3663 && inCamp(here()), 20);
            return;
        }
        await q.travel('to the rockslide', SLIDE_SOUTH);
        await q.step('over the rockslide', () => q.opLoc(ROCKSLIDE, 1), () => q.dialogOpen() || inCamp(here()), 12);
        await q.converse([], () => inCamp(here()), 20);
        await q.waitUntil(() => inCamp(here()), 4);
    };
    const go = async (label: string, to: Spot) => {
        await shut();
        const camp = inCamp(to);
        await outOfCave();
        await offPool(false);
        await outOfTent();
        if (inHamalTent(here()) && !inHamalTent(to)) {
            await q.dash('to the flap', HAMAL_DOOR.x, HAMAL_DOOR.z, 0, 12);
            await q.openDoor('tent flap', HAMAL_DOOR.x, HAMAL_DOOR.z);
            await q.dash('out of the tent', HAMAL_DOOR.x - 1, HAMAL_DOOR.z, 0, 8);
        }
        if (inCamp(here()) && !camp) await outOfCamp();
        if (!inCamp(here()) && camp) await intoCamp();
        if (q.lvl() === (to.level ?? 0) && q.near(to.x, to.z, to.tol ?? 2)) return;
        if (inHamalTent(to) && !inHamalTent(here())) {
            await q.travel('to the tent of Hamal', { x: HAMAL_DOOR.x - 1, z: HAMAL_DOOR.z, level: 0, tol: 1 });
            await q.openDoor('tent flap', HAMAL_DOOR.x, HAMAL_DOOR.z);
        }
        if (inHamalTent(to)) { await q.dash(label, to.x, to.z, to.tol ?? 2, 14); return; }
        await q.travel(label, { x: to.x, z: to.z, level: to.level ?? 0, tol: to.tol ?? 2 });
    };
    /** The last part of the way to the island, from the two islets. */
    const crossRest = async () => {
        const south = () => onIslet(here()) && here().z < 3688;
        const staff = () => (q.has(I.pole) ? I.pole : STAVES.find(id => q.has(id)));
        if (south()) await q.step('vault to the next islet', () => q.useOnLoc(staff()!, POLE_ROCKS), () => !south(), 14);
        if (!onIsland(here())) await q.step('plank to the island', () => q.useOnLoc(I.plank, STONE_WEST), () => onIsland(here()), 14);
    };
    const toIsland = async () => {
        if (onIsland(here())) return;
        if (!onPool()) {
            const worn = STAVES.find(id => held(id) > 0 && !q.has(id));
            if (!q.has(I.pole) && !STAVES.some(id => q.has(id))) {
                if (worn !== undefined) await q.fail(`the staff ${worn} is worn, not in the pack`);
                await go('to the pole', POLE);
                await pickUp('take the pole', I.pole, () => q.has(I.pole));
            }
            if (!state().mud && !q.has(I.mud) && !q.has(I.swampPaste)) {
                await go('to the mud', MUD);
                await q.step('dig up mud', () => { const l = q.findLoc((k: any) => MUD_LOCS.includes(k.id)); return l && q.opLoc(l, 1); }, () => q.has(I.mud), 10);
            }
            await go('to the tall tree', TREE_FOOT);
            if (!state().mud) await q.step('mud on the tree', () => q.useOnLoc(q.has(I.mud) ? I.mud : I.swampPaste, TREE), () => state().mud, 8);
            await q.step('climb the tree', () => q.opLoc(TREE, 3), onPool, 24);
            await q.waitTicks(1);
        }
        await crossRest();
    };
    /** What no step of this quest uses. Ghosts Ahoy has no use for its own items once it is complete. */
    const spent = (): number[] => {
        const vars = (q.s.client as { var?: number[] } | undefined)?.var, ahoy = ahoyState(vars?.[AHOY_VARP] ?? 0, vars?.[AHOY_FLAG_VARP] ?? 0);
        return [ASHES, BOWL, A.bucket, A.needle, VIAL, POT, PIE_DISH, ...(ahoy.stage >= AHOY.complete ? [A.map, A.boneKey, A.sheet, A.sheetGreen, A.scrap1, A.scrap2, A.scrap3] : [])];
    };
    /** Rocks that lie within a few steps of the way. `room`: the slots that stay free for the next items of the quest. */
    const passingRocks = async (reach: number, room = 2) => {
        for (let k = 0; k < CAIRN_ROCKS && q.cnt(I.rock) < CAIRN_ROCKS; k++) {
            const g = ((q.st()?.groundItems ?? []) as any[]).filter(i => i.id === I.rock && q.cheb(i.x, i.z) <= reach).sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
            if (!g) return;
            // The goods of the quests before this one can fill the pack.
            if (q.inv().length + room >= 28) await drop(spent());
            if (q.inv().length + room >= 28) return;
            const had = q.cnt(I.rock);
            await pickUp('take a rock', I.rock, () => q.cnt(I.rock) > had);
        }
    };

    // The bank of Seers' Village, one Camelot Teleport away from each place of the quest.
    const missing = () => mdaughterKit(state(), held, inCamp(here()) || onPool());
    const supplies = async () => {
        const need = missing();
        if (!need.length || stage() >= MDAUGHTER.complete) return;
        console.log(`MDAUGHTER_BANK ${JSON.stringify({ stage: stage(), missing: need.map(n => n.key) })}`);
        if (inCamp(here()) || inKendalCave(here()) || onPool()) {
            if (canCamelot()) await camelot();
            else await go('out of the camp', SLIDE_SOUTH);
        }
        const stock = await openBankChecked(p, 'Seers bank', SEERS_BANK);
        const take = need.map(n => ({ key: n.key, id: (n.any ?? [n.id]).find(id => (stock[id] ?? 0) > 0) }));
        const none = take.filter(t => t.id === undefined).map(t => t.key);
        const finds = MDAUGHTER_FINDS.filter(id => (stock[id] ?? 0) > 0 && !q.has(id));
        await depositAllExcept(p, new Set([...q.inv().map((i: any) => i.id as number)].filter(id => [...MDAUGHTER_FINDS, I.rope, I.plank, I.swampPaste, ...STAVES, ...AXES, ...PICKAXES, ...THORN_GLOVES, 563, 556, 995].includes(id) || /shark|lobster|salmon|swordfish|trout|tuna/i.test(q.inv().find((i: any) => i.id === id)?.name ?? ''))));
        await withdrawIdsChecked(p, [...take.filter(t => t.id !== undefined).map(t => ({ id: t.id!, amount: 1 })), ...finds.map(id => ({ id, amount: 1 }))]);
        await closeBankChecked(p);
        if (none.length) await q.fail(`missing ${none.join(', ')}`);
    };

    const hamal = (label: string, pats: RegExp[], ok: () => boolean) => talk(label, /^hamal the chieftain$/i, HAMAL, pats, ok, 120);
    const PEACE_TALK = [/^About the people of Rellekka/, /^Why do you hate them so much/, /^About your food supplies/];
    const act: Record<Exclude<MdaughterMove, 'done'>, () => Promise<void>> = {
        'hamal-start': () => hamal('Hamal: the search', [/^Why is everyone so hostile/, /^So what are you doing up here/, /^I will search for her/], () => stage() >= MDAUGHTER.searching),
        asleif: async () => {
            const was = stage();
            await toIsland();
            const pool = () => q.findLoc((l: any) => l.id === SHINING_POOL && onIsland(l));
            for (let k = 0; k < 4 && stage() === was; k++) {
                await q.step('listen to the pool', () => { const l = pool(); return l && q.opLoc(l, 1); }, () => q.dialogOpen(), 12);
                await q.converse([/^Hello! Who are you!/, /^So what exactly do you want from me/, /^That sounds like something I can do/, /^I'll get right on it/], () => stage() > was, 90);
            }
            if (stage() === was) await q.fail('Asleif does not answer');
            // The cave lies at the north shore, and Hamal and Jokul nearer to the tree.
            await offPool(stage() >= MDAUGHTER.convinceHamal);
        },
        'hamal-peace': async () => {
            const was = state();
            await hamal('Hamal: Rellekka', PEACE_TALK, () => was.peace < PEACE.findSvidi ? state().peace >= PEACE.findSvidi : state().peaceTold && (state().food >= FOOD.found || !q.has(I.seed)));
        },
        'hamal-food': () => hamal('Hamal: the seed', [/^About your food supplies/], () => state().food >= FOOD.found),
        jokul: async () => {
            await talk('Jokul', /^jokul$/i, JOKUL, [], () => state().food >= FOOD.whitePearl);
            await passingRocks(6);
        },
        svidi: async () => {
            const was = state().peace, done = () => state().peace > was;
            const svidi = () => q.npc(/^svidi$/i);
            // He walks on while the player looks for him, so a place that was empty can have him in the next round.
            for (let k = 0; k < 3 * SVIDI_SEARCH.length && !svidi(); k++) await go('to Svidi', SVIDI_SEARCH[k % SVIDI_SEARCH.length]!);
            const seen = svidi() ?? SVIDI;
            await q.talk('Svidi', /^svidi$/i, [/^Can't I persuade you to go in there/], done, { x: seen.x, z: seen.z }, 80, true);
        },
        brundt: async () => {
            const was = state().peace;
            // After the fruit the way starts at Camelot again.
            if (q.cheb(BUSH.x, BUSH.z) < 60 && canCamelot()) await camelot();
            await talk(`Brundt ${was}`, /^brundt the chieftain$/i, BRUNDT, [/^Ask about the mountain camp/, /^Did it contain vast magical powers/], () => state().peace > was || (was === PEACE.guarantee && q.has(I.guarantee)), 100);
        },
        'ancient-rock': async () => {
            if (!inRockTent(here())) {
                await go('to the tent of the rock', TENT);
                await q.step('into the tent', () => q.opLoc(TENT_DOOR, 1), () => inRockTent(here()), 10);
            }
            const pick = rockPickaxe(q.cnt, worn);
            if (!pick) return q.fail('no pickaxe for the Ancient Rock');
            if (pick.takeOff) await takeOff(pick.id);
            for (let k = 0; k < 5 && !q.has(I.halfRock); k++) {
                await q.step('split the rock', () => q.useOnLoc(pick.id, ANCIENT_ROCK), () => q.dialogOpen() || q.has(I.halfRock), 12);
                await q.converse([], () => q.has(I.halfRock), 14);
            }
            if (!q.has(I.halfRock)) await q.fail('no half of the rock');
        },
        fruit: async () => {
            if (q.cheb(BUSH.x, BUSH.z) > 60) { if (canCamelot()) await camelot(); }
            const gloves = first(THORN_GLOVES);
            if (gloves === undefined) await q.fail('no gloves for the thorns');
            await go('to the White Pearl', BUSH_SIDE);
            await wear(gloves!);
            await q.step('pick the fruit', () => q.opLoc(BUSH, 3), () => q.has(I.fruit), 10);
        },
        'eat-fruit': () => itemOp('eat the fruit', I.fruit, 3, () => q.has(I.seed), 6),
        kendal: async () => {
            await toCave();
            await q.dash('to the Kendal', KENDAL.x, KENDAL.z, KENDAL.tol, 40);
            const fighter = () => ((q.st()?.nearbyNpcs ?? []) as any[]).find(n => n.id === KENDAL_FIGHTER || (/^the kendal$/i.test(n.name) && n.optionsWithIndex?.length === 1 && /attack/i.test(n.optionsWithIndex[0].text)));
            const talker = () => ((q.st()?.nearbyNpcs ?? []) as any[]).find(n => /kendal|multi_bear/i.test(n.name) && n.optionsWithIndex?.some((o: any) => /talk/i.test(o.text)));
            const PATS = [/^It's just me, no one special/, /^You mean a sacrifice/, /^You look like a man in a bearsuit/, /^Can I see that corpse/, /^Hand the body over to me/, /^I will kill you myself/];
            let sent = -9;
            for (let k = 0; k < 400 && stage() < MDAUGHTER.kendalDead; k++) {
                await q.guard('Kendal');
                const foe = fighter();
                if (q.dialogOpen()) { await q.converse(PATS, () => !!fighter() || stage() >= MDAUGHTER.kendalDead, 40); continue; }
                if (foe) { if (!q.engaged(foe) && q.s.tick() - sent > 3) { sent = q.s.tick(); await q.attack(foe); } }
                else if (q.s.tick() - sent > 6) {
                    const n = talker();
                    sent = q.s.tick();
                    // With %mdaughter_bear_mayattack an attack on him starts the fight without a talk.
                    if (n) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: state().mayAttack ? 2 : 1, reason: 'SDK' });
                }
                await q.waitTicks(1);
            }
            if (stage() < MDAUGHTER.kendalDead) await q.fail(`the Kendal lives ${JSON.stringify(((q.st()?.nearbyNpcs ?? []) as any[]).slice(0, 6).map(n => [n.id, n.name, n.distance]))}`);
        },
        corpse: async () => {
            if (!inKendalCave(here())) await toCave();
            await q.dash('to the corpse', CORPSE.x, CORPSE.z, CORPSE.tol, 40);
            await pickUp('take the corpse', I.corpse, () => q.has(I.corpse));
        },
        'hamal-corpse': () => hamal('Hamal: the corpse', [/^But he killed your daughter/, /^I will\.$/], () => stage() >= MDAUGHTER.burial),
        ragnar: () => talk('Ragnar', /^ragnar$/i, RAGNAR, [/^Thank you\. I will make sure/], () => q.has(I.necklace)),
        rocks: async () => {
            for (let k = 0; k < 12 && q.cnt(I.rock) < CAIRN_ROCKS; k++) {
                await go('to the rocks', ROCK_SPAWNS[k % ROCK_SPAWNS.length]!);
                await passingRocks(5, 0);
            }
        },
        bury: async () => {
            await toIsland();
            // ^mdaughter_grave_side: the click itself walks at most five steps and then gives up.
            await q.dash('to the grave side', 2783, 3693, 0, 10);
            await itemOp('bury Asleif', I.corpse, 3, () => state().grave !== GRAVE.none, 16);
        },
        cairn: async () => {
            await toIsland();
            await shut();
            await q.step('build the cairn', () => q.useOnLoc(I.rock, MOUND), () => stage() >= MDAUGHTER.complete || state().grave === GRAVE.cairn, 10);
            await q.waitUntil(() => stage() >= MDAUGHTER.complete, 5);
        },
    };
    const toCave = async () => {
        if (inKendalCave(here())) return;
        if (!byCave(here())) {
            if (onPool()) await offPool(true);
            await go('to the trees', { x: TREE_WEST.x - 1, z: TREE_WEST.z, tol: 0 });
            await chop('first tree', TREE_WEST, { x: TREE_WEST.x - 1, z: TREE_WEST.z }, () => here().x > TREE_WEST.x);
        }
        if (here().x < TREE_EAST.x) await chop('second tree', TREE_EAST, { x: TREE_EAST.x - 1, z: TREE_EAST.z }, () => here().x > TREE_EAST.x);
        await q.step('into the cave', () => q.opLoc(CAVE_IN, 1), () => inKendalCave(here()), 12);
    };

    if (journal() === 'complete') await q.end(true, 'Mountain Daughter');
    await supplies();
    let last = '', same = 0;
    for (let k = 0; k < 80 && stage() < MDAUGHTER.complete; k++) {
        await q.guard('errand');
        const move = mdaughterMove(state(), held);
        if (move === 'done') break;
        const key = `${move} ${word()} ${q.inv().map((i: any) => `${i.id}x${i.count}`).join()}`;
        same = key === last ? same + 1 : 0;
        last = key;
        if (same > 2) await q.fail(`${move} changes nothing`);
        console.log(`MDAUGHTER_MOVE ${JSON.stringify({ move, stage: stage(), peace: state().peace, food: state().food, t: q.T(), at: here(), rocks: q.cnt(I.rock) })}`);
        await act[move]();
    }
    await q.waitUntil(() => journal() === 'complete', 6);
    await q.end(stage() === MDAUGHTER.complete && journal() === 'complete', 'Mountain Daughter');
} catch (e) { await q.fail(String(e)); } finally {
    handoff.QUEST_SCRIPT_ID = prevQuestId;
}
