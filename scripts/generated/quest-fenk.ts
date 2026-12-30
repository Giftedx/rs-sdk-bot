// Creature of Fenkenstrain. quest_fenk.varp transmits both progress and flags.
// Spot IDs and coordinates come from fenk_castle.rs2, fenk_graves.rs2 and maps m54..56_54..55/155.
import { componentId } from '../../packages/core/src/logout';
import { getWorld } from '../../packages/core/src/bot';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { PROTECT } from '../../packages/core/src/prayer-guard';
import { questFlags } from '../../packages/core/src/quest-status';
import { acquireExperiment, castleStairs, conductorRunes, createExperimentTracker, crossCastleFront, crossLibraries, crossNorthSouthDoors, FENK_LUMBRIDGE, FENK_VARROCK, GARDEN_ENTRY_DOORS, mausoleumKeyAfter, throughCastle, type CastleIO, type FrontDoorsIO } from '../../packages/workers/src/quest/fenk';
import { makeFromMenu } from '../../packages/workers/src/quest/prep-utils';
import { fenkPackHolds, fenkRuneHolds } from '../../packages/workers/src/quest/sweep';
import { openQuest, type Loc } from './quest-lib';

const q = await openQuest({ cap: 4500, food: [379, 385], burst: true });
const vars = () => (q.s.client as { var?: ArrayLike<number> }).var;
const stage = () => vars()?.[399];
const flag = (bit: number) => !!((vars()?.[400] ?? 0) & (1 << bit));
const magic = () => q.s.sdk.getSkill('Magic')?.level ?? 1;
const holds = fenkPackHolds(q.s, fenkRuneHolds(q.s.sdk.getSkill('Magic')?.baseLevel ?? 1));
const available = (id: number) => q.cnt(id) - (holds.get(id) ?? 0);
const canTeleport = (spell: string) => q.canCast(spell) && conductorRunes(magic(), available, () => true, [spell]).size > 0;
const x = () => q.pos()?.worldX ?? 0;
const z = () => q.pos()?.worldZ ?? 0;
const doc = /^Dr Fenkenstrain$/i;
const lab = { x: 3551, z: 3550 };
const loc = (id: number, x: number, z: number) => ({ id, x, z });
const use = (label: string, a: number, b: number, product: number) =>
    q.step(label, () => q.useOnItem(a, b), () => q.has(product), 5);
const operate = (label: string, l: Loc, done: () => boolean, op = 1, ticks = 18) =>
    q.step(label, () => q.opLoc(l, op), done, ticks);
const closePage = async () => {
    if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10);
};
const castleIO: CastleIO = {
    here: () => ({ x: x(), z: z(), level: q.lvl() }),
    shutAt: (dx, dz) => !!shutDoor(dx, dz),
    openDoor: (dx, dz, done) => q.step(`castle door ${dx},${dz}`, () => {
        const d = shutDoor(dx, dz);
        return d ? q.opLoc(d, openOpt(d)!.opIndex) : undefined;
    }, done, 12, 4),
    climb: (l, done) => operate('change floor', l, done),
    walk: (to, done) => q.step(`castle walk ${to.x},${to.z}`, () => q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' }), done, 30, 3),
};
// The stairs and ladders of the tower and the roof have no door that shuts by itself.
const climb = (l: Loc, level: number) => operate('change floor', l, () => q.lvl() === level);
const westUp = () => castleStairs(castleIO, true, false);
const down = (east = false) => castleStairs(castleIO, false, east);

const openOpt = (l: { optionsWithIndex?: readonly { text: string; opIndex: number }[] } | undefined) =>
    (l?.optionsWithIndex ?? []).find(o => /^open$/i.test(o.text));
const shutDoor = (dx: number, dz: number) =>
    q.findLoc(l => l.x === dx && l.z === dz && !!openOpt(l));
const frontIO: FrontDoorsIO = {
    z,
    near: q.near,
    shutAt: (dx, dz) => !!shutDoor(dx, dz),
    openDoor: async (label, dx, dz, interrupted) => {
        if (!shutDoor(dx, dz)) return;
        await q.step(label, () => {
            const d = shutDoor(dx, dz);
            const op = openOpt(d)?.opIndex;
            return d && op !== undefined ? q.opLoc(d, op) : undefined;
        }, () => !shutDoor(dx, dz) || !!interrupted?.(), 12, 4);
    },
    dashUntil: (label, dx, dz, stop) =>
        q.step(label, () => q.s.direct({ type: 'walkTo', x: dx, z: dz, running: true, reason: 'SDK' }), stop, 30, 3),
};

async function front(enter: boolean) {
    await crossCastleFront(frontIO, enter);
}

async function select(label: string, send: () => unknown, choice: RegExp, done: () => boolean) {
    await closePage();
    await q.step(label, send, () => q.dialogOpen() || done(), 18);
    if (!done() && !await q.converse([choice], done, 26)) await q.fail(label);
    await closePage();
}

async function getStar() {
    if (flag(8) || q.has(4183)) return;
    if (!q.has(4187) || !q.has(4188)) {
        const eastOnly = q.has(4187);
        await castleStairs(castleIO, true, eastOnly);
        if (!q.has(4187)) await select('marble amulet', () => q.opLoc(loc(5166, 3542, 3558)), /joy of gravedigging/i, () => q.has(4187));
        if (!q.has(4188)) {
            if (!eastOnly) await crossLibraries(castleIO);
            await select('obsidian amulet', () => q.opLoc(loc(5166, 3555, 3558)), /maggot avoidance/i, () => q.has(4188));
        }
        await down(x() > 3548);
    }
    await use('star amulet', 4188, 4187, 4183);
    await closePage();
}

async function key() {
    if (flag(21) || q.has(4184)) return;
    await q.dash('experiment cavern', 3530, 9967, 3, 55);
    await q.fightReady('experiment');
    const tracker = createExperimentTracker();
    const experiment = () => {
        const state = q.s.sdk.getState();
        return state && tracker.pick(q.s.tick(), state.player, state.nearbyNpcs, state.nearbyPlayers ?? [], state.combatEvents ?? []);
    };
    const findKey = mausoleumKeyAfter(q.s.sdk.getGroundItems());
    const drop = () => findKey(q.s.sdk.getGroundItems(), o => q.near(o.x, o.z, 4) && canSessionLootGroundItem(q.s, o));
    for (let attempt = 0; attempt < 3 && !drop(); attempt++) {
        const target = await acquireExperiment({
            experiment,
            waitFor: (pred, ticks) => q.waitUntil(pred, ticks),
            dash: async (label, dx, dz) => {
                tracker.resetSight();
                await q.dash(label, dx, dz, 3, 45);
                tracker.resetSight();
            },
        });
        if (!target) return q.fail('no uncontested level 51 experiment');
        const cover = q.protectPrayer(PROTECT.melee);
        try {
            const stillFree = () => {
                const state = q.s.sdk.getState();
                return !!state && tracker.isFree(q.s.tick(), state.player, target.index, state.nearbyNpcs, state.nearbyPlayers ?? [], state.combatEvents ?? []);
            };
            await q.step('attack experiment', () => {
                const fresh = experiment();
                if (fresh?.index === target.index) return q.attackNpc(fresh, { keepTarget: true });
            }, () => q.engaged(target) || !!drop() || !stillFree(), 14);
            if (q.engaged(target) && !drop()) {
                await q.waitUntil(() => !!drop() || !q.s.sdk.getState()?.nearbyNpcs.some(n => n.index === target.index), 120);
                if (!drop()) await q.waitUntil(() => !!drop(), 4);
            }
        } finally { cover.release(); }
    }
    if (!drop()) return q.fail('no mausoleum key after experiment');
    await q.step('take mausoleum key', () => {
        const item = drop();
        if (item) return q.s.direct({ type: 'pickupItem', x: item.x, z: item.z, itemId: 4184, reason: 'SDK' });
    }, () => q.has(4184), 6);
}

async function parts() {
    const graves = [
        { id: 4196, bit: 1, x: 3506, z: 3576 },
        { id: 4195, bit: 0, x: 3504, z: 3577 },
        { id: 4194, bit: 2, x: 3502, z: 3576 },
    ].filter(g => !flag(g.bit) && !q.has(g.id));
    if (graves.length) await getStar();
    if (graves.length || (!flag(3) && !q.has(4198))) await front(false);
    // The grave check tests the tile, spade and quest stage. No gardener escort is needed.
    if (!flag(3) && !q.has(4197) && !q.has(4198)) {
        await q.travel('head grave', { x: 3607, z: 3491 });
        await operate('dig head', loc(5169, 3608, 3491), () => q.has(4197), 2);
        await closePage();
    }
    if (graves.length) {
        await q.travel('star memorial', { x: 3577, z: 3527 });
        const memorial = loc(5167, 3578, 3527);
        if (!flag(8)) {
            await q.step('unlock memorial', () => q.useOnLoc(4183, memorial), () => flag(8));
            await closePage();
        }
        await operate('enter caverns', memorial, () => z() > 9900);
        // Without a key fight the walk to the door starts at the landing, 66 tiles away and outside the build area. The cavern of the
        // experiments is far enough west for the next area (bench extra:fenk-unlocked).
        if (flag(21) || q.has(4184)) await q.dash('experiment cavern', 3530, 9967, 3, 55);
        await key();
        await q.dash('mausoleum door', 3511, 9957, 0, 65);
        await operate('through mausoleum door', loc(5170, 3510, 9957), () => x() <= 3510);
        await operate('mausoleum ladder', loc(1757, 3504, 9970), () => z() < 4000);
        for (const g of graves) {
            await operate('dig body part', loc(5168, g.x, g.z), () => q.has(g.id), 2);
            await closePage();
        }
        await operate('return to cavern', loc(5167, 3505, 3571), () => z() > 9900);
        // A fresh key from the open chest is cosmetic. The lock persists in bit 21.
        await q.dash('west side of door', 3510, 9957, 0);
        await operate('exit mausoleum', loc(5170, 3510, 9957), () => x() > 3510);
        // The ladder is outside the build area at the door. Rebuild at the bend on the 68-tile return,
        // then let the climb interaction cover the remaining 26 tiles and the west-only approach.
        await q.dash('east cavern bend', 3551, 9949, 0, 36);
        await operate('surface', loc(1757, 3578, 9927), () => z() < 4000, 1, 26);
    }
    if (!flag(3) && !q.has(4198)) {
        if (!q.has(4199)) {
            await q.travel('Canifis inn', { x: 3493, z: 3474 });
            await select('buy brain', () => q.s.direct({ type: 'pickupItem', x: 3492, z: 3474, itemId: 4199, reason: 'SDK' }), /buy one/i, () => q.has(4199));
        }
        await use('fill head', 4199, 4197, 4198);
        await closePage();
    }
    if (z() < 3544) {
        await q.travel('return to castle', { x: 3548, z: 3534 });
        await front(true);
    }
    await q.talk('all body parts', doc, [/have some body parts/i], () => stage() === 2, lab, 40);
}

async function makeBrush() {
    if (q.has(4193)) return;
    await crossNorthSouthDoors(frontIO, 'gardener', { x: 3550, z: 3561 }, GARDEN_ENTRY_DOORS, true);
    if (!flag(22) && !q.has(4186)) {
        await q.talk('shed key', /gardener ghost/i, [/key to the shed/i], () => q.has(4186), { x: 3551, z: 3561 });
    }
    const shed = loc(5174, 3548, 3565);
    await q.dash('shed east', 3548, 3565, 0);
    await operate('enter shed', shed, () => x() < 3548);
    if (![4190, 4191, 4192].some(q.has)) {
        await operate('open broom cupboard', loc(5156, 3546, 3563), () => !!q.findLoc(l => l.id === 5157));
        await operate('take brush', loc(5157, 3546, 3563), () => q.has(4190), 2);
        await closePage();
    }
    await operate('leave shed', shed, () => x() >= 3548);
    for (let brush = 4190; brush < 4193; brush++) {
        if (!q.has(brush)) continue;
        if (!q.has(4189)) await operate('take cane', loc(5158, 3551, 3564), () => q.has(4189));
        await use('extend brush', 4189, brush, brush + 1);
    }
}

async function conductor() {
    if (!q.has(4201)) {
        if (!q.has(4200)) {
            await makeBrush();
            await westUp();
            await q.step('sweep west chimney', () => q.useOnLoc(4193, loc(5165, 3544, 3555)), () => q.has(4200));
            await closePage();
        }
        const { leaveMorytania, reachStart } = await import('../../packages/workers/src/quest/sweep-travel');
        if (canTeleport(FENK_LUMBRIDGE)) {
            await q.teleport('conductor furnace', FENK_LUMBRIDGE, 3221, 3218);
        } else {
            if (q.lvl() === 1) await down();
            await front(false);
            const left = await leaveMorytania(q.s);
            if (!left.ok) return q.fail(left.detail ?? 'Paterdomus outbound');
        }
        await q.travel('Lumbridge furnace', { x: 3226, z: 3254 });
        const furnace = loc(2781, 3226, 3255);
        const button = q.has(2976) ? 'skill_multi4:make1_d' : 'skill_multi3:make1_c';
        if (!(await makeFromMenu(q.s, componentId(button), async () => q.useOnLoc(2355, furnace), () => q.has(4201)))) return q.fail('no conductor cast');
        if (canTeleport(FENK_VARROCK)) await q.teleport('conductor return', FENK_VARROCK, 3212, 3424);
        await reachStart(q.s, await getWorld(), { x: 3548, z: 3534, level: 0 }, 'fenk', undefined, undefined, undefined, holds);
        await front(true);
    }
    await castleStairs(castleIO, true, false, false);
    const balcony = loc(5186, 3548, 3543);
    await operate('balcony', balcony, () => z() < 3543);
    await climb(loc(1747, 3548, 3539), 2);
    // The Repair option does nothing: the rod goes on the broken conductor (fenk_castle.rs2).
    await q.step('repair conductor', () => q.useOnLoc(4201, loc(5176, 3548, 3536)), () => stage() === 4, 18);
    await closePage();
    await climb(loc(1746, 3548, 3539), 1);
    await operate('leave balcony', balcony, () => z() >= 3543);
    await castleStairs(castleIO, false, false, false);
}

async function tower() {
    if (!q.has(4185) && !flag(20)) await q.talk('lost tower key', doc, [], () => q.has(4185), lab);
    await castleStairs(castleIO, true, false, false);
    const door = loc(5172, 3548, 3551);
    await operate('enter tower', door, () => z() > 3551 && x() >= 3546 && x() <= 3551);
    await climb(loc(1747, 3548, 3554), 2);
    await q.talk('convince creature', /Fenkenstrain.s Monster/i, [], () => stage() === 6, { x: 3547, z: 3555 }, 75, true);
    await climb(loc(1746, 3548, 3554), 1);
    await operate('leave tower', door, () => z() <= 3551);
    await castleStairs(castleIO, false, false, false);
}

try {
    const journal = () => questFlags(q.s.client)?.find(f => f.name === 'Creature of Fenkenstrain')?.state;
    const initial = stage();
    if (initial === undefined || vars()?.[400] === undefined || ![0, 1, 2, 3, 4, 5, 6, 8].includes(initial) ||
        journal() !== (initial === 8 ? 'complete' : initial === 0 ? 'not started' : 'started')) {
        throw Error('Fenkenstrain progress does not match the quest list');
    }
    q.keepForQuest(new Map([...holds].map(([id, held]) => [id, Math.max(held, q.cnt(id))])));
    // At stage 6 the way in is done: the garden passage has its own shut door to the laboratory.
    if (initial !== 8 && !(initial === 6 && z() > 3543)) await front(true);
    if (stage() === 0) {
        await q.talk('interview', doc, [/what job/i, /^yes/i, /braindead/i, /grave-digging/i], () => stage() === 1, lab, 45, true);
        q.milestone(1);
    }
    if (stage() === 1) { await parts(); q.milestone(2); }
    if (stage() === 2) {
        await q.talk('sew body', doc, [], () => stage() === 3, lab, 24, true);
        q.milestone(3);
    }
    if (stage() === 3) { await conductor(); q.milestone(4); }
    if (stage() === 4) {
        await q.talk('tower key', doc, [], () => stage() === 5 && q.has(4185), lab);
        q.milestone(5);
    }
    if (stage() === 5) { await tower(); q.milestone(6); }
    if (stage() === 6) {
        // The doctor walks about: through the open passage he also gets into the hall.
        const doctor = () => { const n = q.npc(doc); return n ? { x: n.x, z: n.z } : lab; };
        await throughCastle(castleIO, doctor, () => stage() === 8 && q.has(4202) && journal() === 'complete', ok => q.step('pickpocket Ring of Charos', () => {
            const n = q.npc(doc);
            if (n) return q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: 3, reason: 'SDK' });
        }, ok));
        q.milestone(8);
    }
    await q.end(stage() === 8 && journal() === 'complete', 'Creature of Fenkenstrain');
} catch (e) { await q.fail(String(e)); }
