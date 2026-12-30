// Elemental Workshop from preset quest_elemental (in the Seers' Village house beside the bookcase; every skill 99;
// knife, needle, leather, thread, hammer, rune pickaxe and 4 coal from a helper). Reward: 1 QP, 5,000 Crafting and
// 5,000 Smithing XP before 25x, the elemental shield (quest_elemental_workshop.rs2:272-278).
// Varp %elemental_workshop_bits (299) holds bits, no NPC talks: book read (1, elemental_workshop_shield_book.rs2:1-10),
// key cut from the spine (2, :12-24), the 2 valves and the water lever (3-5, quest_elemental_workshop.rs2:79-130), the
// bellows (6, :164-183), the lava in the furnace (7, :208-221), the air lever (9, :132-148), the shield at the workbench
// queues completion (:246-268).
// The sweep's resume (packages/workers/src/quest/resume.ts elementalJournalStage) or ELEMENTAL_FROM=<stage> skips the
// parts the journal shows done: the water, the bellows, the furnace and the bar. Benches: extra:sweep-elemental-resume-*.
import { ELEMENTAL_BELLOWS, ELEMENTAL_FURNACE, ELEMENTAL_INSIDE, ELEMENTAL_WATER, elementalInPlace } from '../../packages/workers/src/quest/resume';
import { mealIdsBySlot } from '../../packages/core/src/meals';
import { openQuest } from './quest-lib';

const BOOKCASE = { id: 3389, x: 2716, z: 3481 };
const ODDWALL = { id: 3391, x: 2709, z: 3495 };            // the left half; the battered key opens the double door
const STAIRS_DOWN = { id: 3415, x: 2710, z: 3497 };        // -> 0_42_154_28_32 = 2716,9888
const STAIRS_UP = { id: 3416, x: 2714, z: 9887 };          // -> 0_42_54_21_41 = 2709,3497
const BOX_BOWL = { id: 3394, x: 2717, z: 9894 };
const BOX_NEEDLE = { id: 3395, x: 2700, z: 9887 };
const BOX_LEATHER = { id: 3397, x: 2724, z: 9894 };
const VALVE_R = { id: 3404, x: 2726, z: 9908 };            // valve 1 sets the right bit only while the left is off
const VALVE_L = { id: 3405, x: 2713, z: 9908 };
const WATER_LEVER = { id: 3406, x: 2722, z: 9906 };
const BELLOWS = { id: 3410, x: 2734, z: 9882 };
const AIR_LEVER = { id: 3409, x: 2734, z: 9887 };
const TROUGH = { id: 3414, x: 2714, z: 9871 };
const FURNACE = { id: 3413, x: 2724, z: 9874 };
const ROCK = { id: 3403, x: 2708, z: 9905 };
const BENCH = { id: 3402, x: 2717, z: 9887 };
const ITEM = { book: 2886, key: 2887, bowl: 2888, lava: 2889, shield: 2890, ore: 2892, bar: 2893, knife: 946, needle: 1733, thread: 1734, leather: 1741, coal: 453 };

// Mining elemental_workshop_rock (quest_elemental_workshop.rs2:202-206) runs p_arrivedelay, then npc_add + p_delay(1),
// leaving player.delayed = true on the spawn tick and the following tick (first accepted OpNpc tick is spawnedAt + 2).
export const ELEMENTAL_ROCK_SPAWN_DELAY_TICKS = 2;
// Re-click cooldown when no elemental has spawned yet; exceeds p_arrivedelay + p_delay(1) so we never re-click while delayed.
export const ELEMENTAL_ROCK_RETRY_TICKS = 6;

export type ElementalOreDecision =
    | { kind: 'pickup' }
    | { kind: 'attack'; npcIndex: number }
    | { kind: 'mine' }
    | { kind: 'wait' };

export function decideElementalOreStep(input: {
    tick: number;
    hasGroundOre: boolean;
    pickedTick: number;
    mineIndex?: number;
    minePresent: boolean;
    mineEngaged: boolean;
    spawnedAt: number;
    freshIndex?: number;
    lastMinedAt: number;
}): ElementalOreDecision {
    if (input.hasGroundOre) {
        return input.tick - input.pickedTick >= 3 ? { kind: 'pickup' } : { kind: 'wait' };
    }
    if (input.mineIndex !== undefined && input.minePresent) {
        if (!input.mineEngaged && input.tick - input.spawnedAt >= ELEMENTAL_ROCK_SPAWN_DELAY_TICKS) {
            return { kind: 'attack', npcIndex: input.mineIndex };
        }
        return { kind: 'wait' };
    }
    if (input.freshIndex !== undefined) {
        // First tick the newly spawned rock elemental is observed: wait out p_delay(1) before sending OpNpc.
        return { kind: 'wait' };
    }
    return input.tick - input.lastMinedAt >= ELEMENTAL_ROCK_RETRY_TICKS ? { kind: 'mine' } : { kind: 'wait' };
}

async function main(): Promise<void> {
const q = await openQuest({ cap: 2000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const z = () => q.pos()?.worldZ ?? 0;
    const msg = (re: RegExp) => q.msgCount(re) > 0;
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? l;
    const near = async (label: string, l: { x: number; z: number }) => { if (!q.locAt(l.x, l.z) || q.cheb(l.x, l.z) > 16) await q.walk(label, [{ x: l.x, z: l.z, tol: 2 }]); };

    const FROM = q.stageFrom('ELEMENTAL_FROM');
    const done = (flag: number) => FROM >= ELEMENTAL_INSIDE && ((FROM - ELEMENTAL_INSIDE) & flag) !== 0;
    const inside = FROM >= ELEMENTAL_INSIDE;
    // A resumed run can stand past the odd wall already.
    const at = q.pos();
    const pastWall = !!at && elementalInPlace(ELEMENTAL_INSIDE, { x: at.worldX, z: at.worldZ }) !== undefined;

    // 1. The bookcase gives the book; read it (bit 1), close it; the knife on the book gives the key (bit 2). A resume
    // takes a new book or key only when it holds none (both check the inventory only).
    if (!pastWall && !q.has(ITEM.book)) await q.step('bookcase', () => q.opLoc(loc(BOOKCASE), 1), () => q.has(ITEM.book), 10, 4);
    if (FROM < 1) {
        await q.step('read book', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.book)!, optionIndex: 1, reason: 'SDK' }), () => msg(/flip the book open/i), 4, 3);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    if (!pastWall && !q.has(ITEM.key)) await q.step('cut book', () => q.useOnItem(ITEM.knife, ITEM.book), () => q.has(ITEM.key), 4, 3);
    q.milestone(2);

    // 2. Out of the house (door 2713,3483), the key on the odd wall north, the stairs down.
    if (!pastWall) {
        await q.openDoor('house door', 2713, 3483);
        await q.walk('to odd wall', [{ x: 2713, z: 3482, tol: 0 }, { x: 2709, z: 3494, tol: 0 }]);
        // The key p_teleports the bot through the double door (open_and_close_double_doors.rs2:63-116) and can leave it on
        // the door tile 2709,3495, so the step repeats until the bot is north of the wall.
        await q.step('key on wall', () => q.useOnLoc(ITEM.key, loc(ODDWALL)), () => z() >= 3496, 8, 5);
    }
    await q.step('stairs down', () => q.opLoc(loc(STAIRS_DOWN), 1), () => z() > 9000, 10, 4);
    q.milestone(13);

    const freeSlot = async () => {
        if (q.inv().length < 28) return;
        // The meal that heals least.
        const slot = [...mealIdsBySlot()].reverse().map(id => q.inv().find((i: any) => i.id === id)).find(Boolean);
        if (slot) {
            const c0 = q.inv().length;
            const dropOp = (slot.optionsWithIndex ?? []).find((o: any) => /^drop$/i.test(o.text))?.opIndex ?? 5;
            await q.s.direct({ type: 'useInventoryItem', slot: slot.slot, optionIndex: dropOp, reason: 'SDK' });
            await q.waitUntil(() => q.inv().length < c0, 4);
        }
    };
    const searchOrLoot = async (label: string, box: { id: number; x: number; z: number }, itemId: number) => {
        if (q.has(itemId)) return;
        const g0 = (q.st()?.groundItems ?? []).find((g: any) => g.id === itemId && g.distance <= 3);
        if (g0) {
            await freeSlot();
            await q.step(`${label} pickup`, () => q.s.direct({ type: 'pickupItem', x: g0.x, z: g0.z, itemId, reason: 'SDK' }), () => q.has(itemId), 8, 3);
            return;
        }
        await freeSlot();
        await near(`to ${label}`, box);
        await q.step(label, () => {
            const g = (q.st()?.groundItems ?? []).find((it: any) => it.id === itemId && it.distance <= 3);
            return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId, reason: 'SDK' }) : q.opLoc(loc(box), 1);
        }, () => q.has(itemId), 8, 4);
    };

    // 3. The stone bowl from the box; the right valve, then the left, then the water lever (bit 5).
    const needBar = !q.has(ITEM.bar);
    if (needBar && !done(ELEMENTAL_FURNACE) && !q.has(ITEM.lava)) await searchOrLoot('bowl box', BOX_BOWL, ITEM.bowl);
    if (needBar && !done(ELEMENTAL_BELLOWS)) {
        await searchOrLoot('leather box', BOX_LEATHER, ITEM.leather);
        await searchOrLoot('needle box', BOX_NEEDLE, ITEM.needle);
    }
    if (needBar && !done(ELEMENTAL_WATER)) {
        // The valve bits of an earlier try are not in the journal. The lever either starts the wheel (both set) or
        // resets both gates (quest_elemental_workshop.rs2 elemental_workshop_water_lever), so a resume pulls it first.
        // A lever pull with the water flowing stops it, so a journal with the water line skips this part.
        let flowing = false;
        if (inside) {
            await near('to water lever', WATER_LEVER);
            await q.step('reset gates', () => q.opLoc(loc(WATER_LEVER), 1), () => msg(/water wheel starting up|flow gates resetting/i), 8, 3);
            flowing = msg(/water wheel starting up/i);
        }
        if (!flowing) {
            const turned = q.msgCount(/you turn the handle/i);
            await near('to right valve', VALVE_R);
            await q.step('right valve', () => q.opLoc(loc(VALVE_R), 1), () => q.msgCount(/you turn the handle/i) >= turned + 1, 8, 4);
            await near('to left valve', VALVE_L);
            await q.step('left valve', () => q.opLoc(loc(VALVE_L), 1), () => q.msgCount(/you turn the handle/i) >= turned + 2, 8, 4);
            await near('to water lever', WATER_LEVER);
            await q.step('water lever', () => q.opLoc(loc(WATER_LEVER), 1), () => msg(/water wheel starting up/i), 8, 3);
        }
        q.milestone(5);
    }

    // 4. The bellows (needle, leather, thread; bit 6) and the air lever (bit 9). The air bit is not in the journal: a pull
    // that stops the bellows ("The bellows stop pumping air.") is pulled again by the step.
    if (needBar) {
        if (!done(ELEMENTAL_BELLOWS)) {
            await near('to bellows', BELLOWS);
            await q.step('fix bellows', () => q.opLoc(loc(BELLOWS), 1), () => !q.has(ITEM.leather), 8, 4);
        }
        await near('to air lever', AIR_LEVER);
        await q.step('air lever', () => q.opLoc(loc(AIR_LEVER), 1), () => msg(/bellows pump air/i), 8, 3);
        q.milestone(9);
    }

    // 5. Lava from the trough into the furnace lights it (bit 7; p_delay 4).
    if (needBar && !done(ELEMENTAL_FURNACE)) {
        if (!q.has(ITEM.lava)) {
            await near('to trough', TROUGH);
            await q.step('fill bowl', () => q.useOnLoc(ITEM.bowl, loc(TROUGH)), () => q.has(ITEM.lava), 8, 4);
        }
        await near('to furnace', FURNACE);
        await q.step('lava in furnace', () => q.useOnLoc(ITEM.lava, loc(FURNACE)), () => msg(/bursts in to life/i), 10, 4);
        q.milestone(7);
    }

    // 6. Mining an elemental rock wakes an earth elemental (:185-206); its death drops the ore (elemental_earth.rs2:1-7).
    if (!q.has(ITEM.ore) && !q.has(ITEM.bar)) await near('to rock', ROCK);
    // Earth elementals also roam the mine and drop no ore (elemental_earth.rs2:9-27, trial 2 got 28,100 Attack XP and no ore), so the
    // bot attacks only the elemental that appears after its own Mine click.
    const elems = (): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^earth elemental$/i.test(n.name));
    const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    const ground = (): any => (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.ore);
    let seen = new Set<number>(elems().map(n => n.index));
    let mine: number | undefined;
    let spawnedAt = -Infinity;
    let lastMinedAt = -ELEMENTAL_ROCK_RETRY_TICKS;
    const pfm = !q.has(ITEM.ore) && !q.has(ITEM.bar) && q.prayerGuardOn() ? q.protectPrayer(14) : null;
    try {
        let pickedTick = -10;
        for (let t = 0; t < 240 && !q.has(ITEM.ore) && !q.has(ITEM.bar); t++) {
            await q.guard('ore');
            const g = ground();
            const curElems = elems();
            const e = mine !== undefined ? curElems.find(n => n.index === mine) : undefined;
            const fresh = !e ? curElems.find(n => !seen.has(n.index) && n.distance <= 2) : undefined;
            if (fresh) {
                mine = fresh.index;
                spawnedAt = t;
                console.log(`MILESTONE spawn ${q.T()}`);
            }
            const step = decideElementalOreStep({
                tick: t,
                hasGroundOre: !!g,
                pickedTick,
                mineIndex: mine,
                minePresent: !!e,
                mineEngaged: !!e && q.engaged(e),
                spawnedAt,
                freshIndex: fresh?.index,
                lastMinedAt,
            });
            if (step.kind === 'pickup' && g) {
                pickedTick = t;
                await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
            } else if (step.kind === 'attack') {
                const target = curElems.find(n => n.index === step.npcIndex);
                if (target) await attack(target);
            } else if (step.kind === 'mine') {
                seen = new Set(curElems.map(n => n.index));
                mine = undefined;
                spawnedAt = -Infinity;
                lastMinedAt = t;
                await q.opLoc(q.findLoc(l => l.id === ROCK.id) ?? ROCK, 1);
            }
            await q.waitTicks(1);
        }
    } finally {
        pfm?.release();
    }
    if (!q.has(ITEM.ore) && !q.has(ITEM.bar)) await q.fail('no elemental ore');
    q.milestone('ore');

    // 7. The ore and 4 coal in the hot furnace give the bar; the bar on the workbench with the book and a hammer.
    if (!q.has(ITEM.bar)) {
        await near('to furnace 2', FURNACE);
        await q.step('smelt', () => q.useOnLoc(ITEM.ore, loc(FURNACE)), () => q.has(ITEM.bar), 10, 4);
    }
    await near('to bench', BENCH);
    await q.step('shield', () => q.useOnLoc(ITEM.bar, loc(BENCH)), () => q.has(ITEM.shield), 10, 4);
    await q.waitUntil(() => questDone, 10);
    q.milestone(100);
    await near('to stairs up', STAIRS_UP);
    await q.step('stairs up', () => q.opLoc(loc(STAIRS_UP), 1), () => z() < 9000, 10, 4);
    await q.walk('to odd wall exit', [{ x: 2709, z: 3496, tol: 0 }]);
    await q.step('push odd wall', () => q.opLoc(loc(ODDWALL), 1), () => z() <= 3495, 8, 5);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) await main();
