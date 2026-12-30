// The Golem from any state of the quest: 1 QP, 25,000 Crafting XP and 25,000 Thieving XP at the server rate.
// Crafting 20 and Thieving 25; no quest and no fight. %golem_quest (varp 437, transmitted) picks the next step.
// packages/workers/src/quest/golem.ts names the steps, the goods and the crossings of the Shantay Pass that are left.
// The first way into the desert passes a clay mine and the phoenix, so four jugs of water from Shantay make the soft clay
// there, and the pen is ready when the golem asks for it. The temple gives the mushroom, the strange implement and the flag
// that lets the museum talk about the statuette.
import { openQuest } from './quest-lib';
import { GOLEM_COMPLETE, GOLEM_ITEM as I, GOLEM_LEVELS, GOLEM_VARP, golemNeeds, golemPickaxe, golemState, golemStep, turnsLeft, type GolemStep } from '../../packages/workers/src/quest/golem';
import { errandKit, TELEPORT_RUNES, type Spot } from '../route/errand-kit';
import { inKharidDesert } from '../../packages/workers/src/quest/sweep-plan';
import { buyFromNpcShop, pickupGroundItem } from '../../packages/workers/src/quest/prep-utils';
import { FEUD_ITEM, LEATHER_GLOVES } from '../../packages/workers/src/quest/feud';
import { MINING_PICKAXES_DESC } from '../../packages/workers/src/gather/tools';

const LUMBRIDGE = { x: 3222, z: 3218 }, VARROCK = { x: 3213, z: 3424 };
const ALI: Spot = { x: 3304, z: 3209 };
const SHANTAY: Spot = { x: 3304, z: 3123 };
const SHANTAY_CHEST = { x: 3309, z: 3120, level: 0 };
const JATIX: Spot = { x: 2898, z: 3428 };
const CLAY_MINE: Spot = { x: 3418, z: 3164, tol: 4 };
const PHOENIX: Spot = { x: 3414, z: 3156 };
const GOLEM: Spot = { x: 3488, z: 3090 };
const LETTER: Spot = { x: 3479, z: 3092, tol: 1 };
const TEMPLE: Spot = { x: 2722, z: 4886 };
const IMPLEMENT: Spot = { x: 2713, z: 4912, tol: 2 };
const MUSHROOMS = [{ id: 6311, x: 2709, z: 4888 }, { id: 6311, x: 3495, z: 3088 }];
const STATUETTES = [{ id: 6303, x: 2718, z: 4899 }, { id: 6304, x: 2718, z: 4896 }, { id: 6305, x: 2725, z: 4899 }, { id: 6306, x: 2725, z: 4896 }] as const;
const ALCOVES: Spot = { x: 2722, z: 4897 };
const PORTAL = { id: 6310, x: 2720, z: 4912 };
const THRONE_PORTAL = { id: 6282, x: 2719, z: 4883 };
const ELISSA: Spot = { x: 3376, z: 3429 };
const BOOKCASE = { id: 6292, x: 3366, z: 3332 };
const CURATOR: Spot = { x: 3255, z: 3447 };
const CASE = { id: 6293, x: 3261, z: 3450, level: 1 };
const CLAY_ROCKS = new Set([2108, 2109]);
const NPC = { golem: /clay golem/i, elissa: /^Elissa$/i, curator: /^Curator/i, phoenix: /phoenix/i, ali: /^Ali Morrisane$/i, shantay: /^Shantay$/i, jatix: /^Jatix$/i };
// The desert trip buys the kit of The Feud before the second way to Uzer.
const FEUD_KIT = [FEUD_ITEM.beard, FEUD_ITEM.headpiece, FEUD_ITEM.bucket, LEATHER_GLOVES];
const QUEST_IDS = Object.values(I).filter(id => id >= I.letter);

const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-golem';
const q = await openQuest({ cap: 6000, eatAt: 45, burst: true });
const k = errandKit(q, 'GOLEM');
const { held, go, talk, shut } = k;
try {
    const state = () => golemState(k.word(GOLEM_VARP));
    const step = (): GolemStep => golemStep(state(), held);
    const inTemple = () => (q.pos()?.worldZ ?? 0) > 4800 && (q.pos()?.worldZ ?? 0) < 4950 && (q.pos()?.worldX ?? 0) < 2800;
    // The clay mine and the phoenix lie north of the box of inKharidDesert.
    const inPhoenixLand = (x: number, z: number) => x >= 3392 && x <= 3520 && z >= 3072 && z < 3200;
    const inDesert = () => { const at = q.pos(); return !!at && (inTemple() || inKharidDesert({ x: at.worldX, z: at.worldZ, level: at.level }) || inPhoenixLand(at.worldX, at.worldZ)); };
    const needs = () => golemNeeds(state(), held, inDesert());
    const mining = () => q.s.sdk.getSkill('Mining')?.level ?? 1;
    const pickaxe = () => golemPickaxe(id => held(id) + Number(k.wearing(id)), mining());
    // The goods for both visits to Uzer, bought and banked on the way south: papyrus from Ali Morrisane, the tools from the
    // chest of Shantay, the passes and the water from his shop.
    const supplies = async () => {
        // A pack that lost its papyrus, its ink tools or its water in the desert leaves for a new kit.
        const lost = needs();
        if (inDesert()) {
            if (!lost.papyrus && !lost.pestle && !lost.vial && lost.clay <= held(I.jugWater)) return;
            await k.teleportNear('out of the desert', 'magic:lumbridge_teleport', LUMBRIDGE, 60);
            if (inDesert()) await go('out of the desert', { ...SHANTAY, tol: 3 });
        }
        const n = needs();
        const jugs = n.clay ? n.clay + 2 : 0;       // the heat takes the water of one jug each time that its timer ends
        const tools = (n.clay > 0 && pickaxe() === undefined) || n.pestle || n.vial;
        if (!n.papyrus && !tools && !n.clay && !n.passes) return;
        if (n.papyrus && (k.banked(I.papyrus) ?? 0) > 0) n.papyrus = false;
        await k.teleportNear('to Lumbridge', 'magic:lumbridge_teleport', LUMBRIDGE);
        if (n.papyrus && held(I.coins) > 30) await papyrus();
        const room = 2 + (needs().papyrus ? 1 : 0) + jugs + n.passes;
        if (tools || needs().papyrus || held(I.coins) < 200 || k.free() < room + 4) {
            // No food: nothing attacks on this way, and six jugs with four clay need the slots.
            await k.bankStop('golem kit', [...QUEST_IDS, ...FEUD_KIT, ...TELEPORT_RUNES, ...Object.values(I), 1848, 1823, 1825, 1827, 1829, ...MINING_PICKAXES_DESC], stock => {
                const pick = n.clay && pickaxe() === undefined ? golemPickaxe(stock, mining()) : undefined;
                return [
                    [I.coins, 1000], [I.papyrus, needs().papyrus ? 1 : 0], [I.pestle, n.pestle ? 1 : 0], [I.vial, n.vial ? 1 : 0], [1823, 2],
                    ...(pick === undefined ? [] : [[pick, 1] as const]), [554, 20], [556, 30], [557, 20], [563, 6],
                ];
            }, SHANTAY_CHEST);
        }
        if (n.clay && pickaxe() === undefined || needs().papyrus) await papyrus();
        const left = needs();
        if (left.pestle || left.vial) {
            await go('Jatix', JATIX);
            await buyFromNpcShop(k.p, NPC.jatix, [{ id: I.vial, pattern: /^vial$/i, wantTotal: 1 }, { id: I.pestle, pattern: /^pestle and mortar$/i, wantTotal: 1 }]);
            if (needs().pestle || needs().vial) await q.fail('no pestle and mortar or no vial for the ink');
        }
        if (needs().passes || held(I.jugWater) < jugs) {
            await go('Shantay', { ...SHANTAY, tol: 3 });
            await shut();
            await buyFromNpcShop(k.p, NPC.shantay, [
                { id: I.pass, pattern: /^shantay pass$/i, wantTotal: held(I.pass) + needs().passes },
                { id: I.jugWater, pattern: /^jug of water$/i, wantTotal: jugs },
            ]);
            if (needs().passes) await q.fail('no Shantay pass');
        }
        q.milestone('supplies');
    };
    const papyrus = async () => {
        await go('Ali Morrisane', { ...ALI, tol: 3 });
        const open = () => !!q.st()?.shop?.isOpen;
        await talk('Ali Morrisane shop', NPC.ali, ALI, [/^So what are you selling then/i, /^Okay\.$/i], open, 40);
        await buyFromNpcShop(k.p, NPC.ali, [
            { id: I.papyrus, pattern: /^papyrus$/i, wantTotal: 1 },
            ...(needs().clay && pickaxe() === undefined ? [{ id: 1265, pattern: /^bronze pickaxe$/i, wantTotal: 1 }] : []),
        ]);
        if (!held(I.papyrus)) await q.fail('no papyrus');
    };
    // The clay mine and the phoenix lie on the way from the pass to Uzer.
    const clayAndFeather = async () => {
        const wet = () => held(I.jugWater);
        if (needs().clay > held(I.clay) && wet()) {
            await go('clay mine', CLAY_MINE);
            const want = Math.min(needs().clay, wet());
            while (held(I.clay) < want) {
                const n = held(I.clay);
                await q.step('mine clay', () => { const rock = q.findLoc((l: any) => CLAY_ROCKS.has(l.id)); return rock ? q.opLoc(rock, 1) : q.waitTicks(1); }, () => held(I.clay) > n, 24, 6);
            }
        }
        while (needs().clay > 0 && held(I.clay) && wet()) {
            const n = held(I.softClay);
            await k.itemOnItem('soften clay', I.clay, I.jugWater, () => held(I.softClay) > n);
        }
        if (needs().feather) {
            await go('phoenix', { ...PHOENIX, tol: 5 });
            await k.npcOp('grab the feather', n => NPC.phoenix.test(n.name ?? ''), /feather/i, () => held(I.feather) > 0, 14, 12);
        }
    };
    const ink = async () => {
        if (!needs().ink || !held(I.pestle) || !held(I.vial)) return;
        const at = inTemple() ? MUSHROOMS[0]! : MUSHROOMS[1]!;
        if (!held(I.mushroom)) await k.useLoc('pick a mushroom', at, 1, () => held(I.mushroom) > 0, 20);
        await k.itemOnItem('crush the mushroom', I.pestle, I.mushroom, () => held(I.ink) > 0);
    };
    const pen = async () => {
        if (held(I.pen) || held(I.program)) return;
        await ink();
        if (held(I.ink) && held(I.feather)) await k.itemOnItem('dip the feather', I.ink, I.feather, () => held(I.pen) > 0);
    };
    const temple = async () => { if (!inTemple()) await go('temple', { ...TEMPLE, tol: 3 }); };
    const south = async () => { await supplies(); await clayAndFeather(); };

    const errands: Record<Exclude<GolemStep, 'done'>, () => Promise<void>> = {
        offer: async () => { await south(); await go('golem', GOLEM); await talk('golem start', NPC.golem, GOLEM, [/^Shall I try to repair you/i], () => state().a > 0); },
        repair: async () => {
            if (needs().clay) await south();
            await go('golem', { ...GOLEM, tol: 6 });
            while (state().a === 1 && held(I.softClay)) {
                const n = state().clay;
                await k.itemOnNpc(`clay ${n + 1}`, I.softClay, NPC.golem, () => state().clay > n || state().a > 1);
            }
        },
        letter: async () => { await south(); await go('letter', LETTER); await shut(); if (!await pickupGroundItem(k.p, 'letter', I.letter, LETTER, 1, 60)) await q.fail('no letter at Uzer'); },
        'read letter': () => k.itemOp('read the letter', I.letter, 1, () => state().b > 0),
        temple: async () => { await south(); await temple(); await q.waitUntil(() => state().temple, 3); },
        implement: async () => {
            await south();
            await temple();
            await pen();
            await go('strange implement', IMPLEMENT);
            if (!await pickupGroundItem(k.p, 'strange implement', I.implement, IMPLEMENT, 1, 60)) await q.fail('no strange implement in the temple');
        },
        elissa: async () => {
            if (inTemple() || inDesert()) { await pen(); await k.teleportNear('to Varrock', 'magic:varrock_teleport', VARROCK); }
            await talk('Elissa', NPC.elissa, ELISSA, [/found a letter in the desert/i], () => state().b >= 2);
        },
        bookcase: async () => { await go('Exam Centre', { x: 3365, z: 3332, tol: 3 }); await k.useLoc('search the bookcase', BOOKCASE, 1, () => held(I.notes) > 0); },
        'read notes': () => k.itemOp('read the notes', I.notes, 1, () => state().b >= 3),
        curator: () => talk('curator', NPC.curator, CURATOR, [/looking for a statuette/i], () => state().a >= 3),
        key: async () => {
            if ((k.banked(I.statuette) ?? 0) > 0 || (k.banked(I.key) ?? 0) > 0) return k.bankStop('golem statuette', [...Object.values(I), ...TELEPORT_RUNES, ...q.food], () => [[I.statuette, 1], [I.key, 1]]);
            await go('curator', { ...CURATOR, tol: 4 });
            await k.npcOp('pick the curator', n => NPC.curator.test(n.name ?? ''), /^pickpocket$/i, () => held(I.key) > 0);
        },
        case: async () => { await go('display case', { x: 3260, z: 3450, level: 1, tol: 2 }); await k.useLoc('open the display case', CASE, 1, () => held(I.statuette) > 0); },
        insert: async () => {
            if (!inDesert()) await k.teleportNear('to Lumbridge', 'magic:lumbridge_teleport', LUMBRIDGE);
            await south();
            await temple();
            await k.itemOnLoc('insert the statuette', I.statuette, STATUETTES[3], () => state().a >= 4, 20);
        },
        turn: async () => {
            await south();
            await temple();
            if (!q.near(ALCOVES.x, ALCOVES.z, 8)) await go('alcoves', ALCOVES);
            for (const i of turnsLeft(state())) {
                const was = state().turned[i];
                await k.useLoc(`turn statuette ${i}`, STATUETTES[i]!, 1, () => state().turned[i] !== was || state().a >= 5);
            }
            await q.waitUntil(() => state().a >= 5, 4);
        },
        door: async () => { await south(); await temple(); await k.useLoc('through the door', PORTAL, 1, () => state().a >= 6, 20); await q.waitUntil(() => q.lvl() === 2, 4); },
        tell: async () => {
            if (q.lvl() === 2) await k.useLoc('back to the temple', THRONE_PORTAL, 1, () => q.lvl() === 0);
            await south();
            await go('golem', { ...GOLEM, tol: 6 });
            await talk('golem news', NPC.golem, GOLEM, [], () => state().a >= 7);
        },
        write: async () => {
            await south();
            if (!held(I.pen)) { if (!inTemple()) await go('mushrooms', { x: 3494, z: 3089, tol: 2 }); await pen(); }
            if (!held(I.pen) || !held(I.papyrus)) await q.fail('no pen or no papyrus for the program');
            await k.itemOnItem('write the program', I.papyrus, I.pen, () => held(I.program) > 0);
        },
        program: async () => {
            await go('golem', { ...GOLEM, tol: 6 });
            await shut();
            const opened = q.msgCount(/skull hinges open/i);
            await k.itemOnNpc('open the skull', I.implement, NPC.golem, () => q.msgCount(/skull hinges open|head is already open/i) > opened);
            await k.itemOnNpc('program the golem', I.program, NPC.golem, () => q.dialogOpen() || state().a >= GOLEM_COMPLETE, 8, 2);
            await q.converse([], () => state().a >= GOLEM_COMPLETE, 20);
        },
    };

    if (k.word(GOLEM_VARP) === 0) await q.waitUntil(() => k.word(GOLEM_VARP) > 0, 1);
    const low = Object.entries(GOLEM_LEVELS).filter(([skill, level]) => (q.s.sdk.getSkill(skill)?.level ?? 0) < level).map(([skill, level]) => `${skill} ${level}`);
    if (step() !== 'done' && low.length) await q.fail(`The Golem needs ${low.join(', ')}`);
    console.log(`GOLEM_START ${JSON.stringify({ step: step(), ...state(), needs: needs() })}`);
    // GOLEM_UNTIL=insert ends with the statuette in the pack, before the second way south (the row step of the desert trip).
    const early = () => process.env.GOLEM_UNTIL === 'insert' && (step() === 'insert' || state().a > 3);
    await k.run(() => `${step()} a${state().a} b${state().b} c${state().clay} ${state().turned.join('')}`, () => step() === 'done' || early(), async () => {
        const next = step() as Exclude<GolemStep, 'done'>;
        await errands[next]();
        q.milestone(next);
    });
    await shut();
    await q.end(state().a >= GOLEM_COMPLETE || early(), `The Golem ${state().a}`);
} finally {
    if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
    await q.dispose();
}
