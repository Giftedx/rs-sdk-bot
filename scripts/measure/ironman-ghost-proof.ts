// Checks the worker log and logout saves for a full solo Restless Ghost run from 10 Hitpoints.
import assert from 'node:assert/strict';
import type { PracticeSave } from '../../packages/core/src/player-save';

const PACK = 93, WORN = 94, BANK = 95;
const AMULET = 552, SKULL = 553, LAW = 563, COINS = 995;
const SHRIMP = 315, BREAD = 2309, ONION = 1957;
const QUEST = 107, QP = 101, HP = 3, PRAYER = 5, MAGIC = 6;
const COOK = 29, SHEEP = 179, COOKING = 7, CRAFTING = 12, WOOL_BALL = 1759;

type SaveItems = PracticeSave['inventories'][number];
const pack = (save: PracticeSave) => save.inventories[PACK] ?? [];
const worn = (save: PracticeSave) => save.inventories[WORN] ?? [];
const count = (items: SaveItems, id: number) =>
    items.reduce((sum, item) => sum + (item.id === id ? item.count : 0), 0);
const owned = (save: PracticeSave, id: number) =>
    Object.values(save.inventories).reduce((sum, items) => sum + count(items, id), 0);
const nonFoodPack = (save: PracticeSave) => pack(save).filter(item => item.id !== SHRIMP && item.id !== BREAD && item.id !== COINS);
// The travel fare float (QUEST_FARE_FLOAT) can withdraw banked coins into the pack, so coins are checked as one total
// and the other bank rows by item and count.
const bankRows = (save: PracticeSave) => (save.inventories[BANK] ?? [])
    .filter(item => item.id !== COINS)
    .map(item => ({ id: item.id, count: item.count }))
    .sort((a, b) => a.id - b.id);

// A route segment accepts only observed acquisition, survival and the settled quest reward. entryStage 1 is a quest
// that an earlier segment started with Father Aereck (checkAereckStart); entryStage 2 also has Urhney's amulet worn
// (cook-job routeUrhney). onion: the run picks one onion in Fred's field first (quest-priest --onion-first).
export function checkFreshGhost(before: PracticeSave, after: PracticeSave, log: string, entryStage: 0 | 1 | 2 = 0, onion = false) {
    if (onion) {
        assert.equal(owned(before, ONION), 0, 'entry onion');
        assert.equal(count(pack(after), ONION), 1, 'one onion picked');
        assert.match(log, /^GHOST_ONION \d+/m, 'onion pick witness');
    }
    const noOnion = (items: SaveItems) => (onion ? items.filter(item => item.id !== ONION) : items);
    assert.equal(before.vars[QUEST] ?? 0, entryStage, 'entry Ghost quest stage');
    assert.equal(owned(before, SKULL), 0, 'entry quest items');
    if (entryStage === 2) assert.deepEqual(worn(before).filter(item => item.id === AMULET), [{ id: AMULET, count: 1, slot: 2 }], 'entry worn amulet');
    assert.equal(owned(before, AMULET), entryStage === 2 ? 1 : 0, 'entry quest items');
    assert.equal(before.skills[HP]!.level, 10, 'entry Hitpoints');
    assert.equal(before.skills[MAGIC]!.level, 1, 'entry Magic');
    assert.equal(owned(before, LAW), 0, 'entry law runes');

    const result = /^RESULT ok qp=1\b[^\r\n]*/m.exec(log)?.[0] ?? '';
    assert.match(result, /\bmilestones=1,2,3,4,5(?:\s|$)/, 'fresh quest sequence');
    assert.match(result, /\bdied=false\b/, 'quest survival');
    const hpMin = /\bhpMin=(\d+)\b/.exec(result)?.[1];
    assert.ok(hpMin && Number(hpMin) > 0 && after.skills[HP]!.level > 0, 'surviving Hitpoints');
    const jumps = /\bjumps=(\S*)/.exec(result)?.[1] ?? '';
    assert.match(jumps, /(?:^|;)\d+:\d+,9\d{3}->310[0-8],316[0-6],0(?:;|$)/, 'tower ladder');
    assert.match(log, /^QUEST_TELEPORT_WALK \{"label":"lumbridge teleport",/m, 'walking return');
    assert.equal((log.match(/^LOGOUT logged-out\r?$/gm) ?? []).length, 1, 'confirmed logout');

    assert.equal(after.vars[QUEST], 5, 'Ghost completion varp');
    assert.equal((after.vars[QP] ?? 0) - (before.vars[QP] ?? 0), 1, 'quest point reward');
    assert.equal(after.skills[PRAYER]!.rawExperience - before.skills[PRAYER]!.rawExperience, 281250, 'Prayer XP');
    assert.ok(before.skills.every(skill => skill.index === PRAYER ||
        skill.rawExperience === after.skills[skill.index]!.rawExperience), 'unrelated XP');
    const { x, z, level } = after.position;
    assert.ok(level === 0 && Math.max(Math.abs(x - 3249), Math.abs(z - 3192)) <= 6, 'coffin exit tile');

    assert.equal(owned(after, SKULL), 0, 'skull spent at coffin');
    assert.deepEqual(worn(after).filter(item => item.id === AMULET), [{ id: AMULET, count: 1, slot: 2 }], 'worn amulet');
    assert.equal(owned(after, AMULET), 1, 'only one amulet');
    assert.deepEqual(bankRows(after), bankRows(before), 'bank assets');
    assert.equal(owned(after, COINS), owned(before, COINS), 'coins kept');
    const shrimp = count(pack(before), SHRIMP) - count(pack(after), SHRIMP);
    const bread = count(pack(before), BREAD) - count(pack(after), BREAD);
    assert.ok(shrimp >= 0 && bread >= 0, 'starter food was consumed only');
    const eats = /\beats=(\d+)\b/.exec(result)?.[1];
    assert.equal(Number(eats), shrimp + bread, 'starter food consumed');
    assert.deepEqual(noOnion(nonFoodPack(after)), nonFoodPack(before), 'inherited pack');
    assert.deepEqual(worn(after).filter(item => item.id !== AMULET), worn(before).filter(item => item.id !== AMULET), 'inherited equipment');
}

export function checkOpeningGhost(before: PracticeSave, after: PracticeSave, log: string, entryStage: 0 | 1 | 2 = 0, onion = false) {
    assert.deepEqual([before.vars[COOK], before.vars[SHEEP], before.vars[QP]], [2, 22, 2], 'Cook and Sheep entry flags and quest points');
    assert.equal(before.skills[COOKING]!.rawExperience, 75000, 'inherited Cooking XP');
    assert.equal(before.skills[CRAFTING]!.rawExperience, 52500, 'inherited Crafting XP');
    assert.equal(count(pack(before), WOOL_BALL), 4, 'four retained wool balls at Ghost entry');
    checkFreshGhost(before, after, log, entryStage, onion);
    assert.deepEqual([after.vars[COOK], after.vars[SHEEP]], [2, 22], 'Cook and Sheep exit flags');
}

// The Aereck talk alone: stage 0 -> 1, no quest item, and nothing else in the save changes (playtime 134 aside).
export function checkAereckStart(before: PracticeSave, after: PracticeSave, log: string) {
    assert.match(log, /^RESULT ok ironman-aereck\b/m, 'Aereck result');
    assert.equal((log.match(/^LOGOUT logged-out\r?$/gm) ?? []).length, 1, 'confirmed logout');
    assert.equal(before.vars[QUEST] ?? 0, 0, 'entry Ghost quest stage');
    assert.equal(after.vars[QUEST], 1, 'Aereck quest stage');
    assert.equal(owned(after, AMULET) + owned(after, SKULL), 0, 'no quest items');
    assert.deepEqual(after.inventories, before.inventories, 'inherited items');
    assert.deepEqual(after.skills, before.skills, 'inherited skills');
    const ids = new Set([...Object.keys(before.vars), ...Object.keys(after.vars)].map(Number));
    // 134 last_logout and 300 sa_energy (special attack energy, which refills over time) change with time online.
    const changed = [...ids].filter(id => id !== QUEST && id !== 134 && id !== 300 && (before.vars[id] ?? 0) !== (after.vars[id] ?? 0))
        .map(id => `${id}:${before.vars[id] ?? 0}->${after.vars[id] ?? 0}`);
    assert.deepEqual(changed, [], 'unrelated varps');
}
