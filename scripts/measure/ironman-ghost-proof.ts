import assert from 'node:assert/strict';
import type { PracticeSave } from '../../packages/core/src/player-save';
import { bankCount, carried, sameAssets, total } from '../../packages/practice/src/quest-sweep-proof/assets';

const WORN = 94, BANK = 95;
const AMULET = 552, SKULL = 553, LAW = 563;
const SHRIMP = 315, BREAD = 2309;
const QUEST = 107, QP = 101, HP = 3, PRAYER = 5, MAGIC = 6;

const worn = (save: PracticeSave) => save.inventories[WORN] ?? [];
const owned = (save: PracticeSave, id: number) =>
    total(save, id) + worn(save).filter(item => item.id === id).reduce((sum, item) => sum + item.count, 0);

// A route segment accepts only observed acquisition, survival and the settled quest reward.
export function checkFreshGhost(before: PracticeSave, after: PracticeSave, log: string) {
    assert.equal(before.vars[QUEST] ?? 0, 0, 'entry Ghost quest already started');
    assert.equal(owned(before, AMULET) + owned(before, SKULL), 0, 'entry quest items');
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
    assert.equal(carried(after, AMULET) + bankCount(after, AMULET), 0, 'only one amulet');
    assert.deepEqual(after.inventories[BANK] ?? [], before.inventories[BANK] ?? [], 'bank assets');
    const shrimp = carried(before, SHRIMP) - carried(after, SHRIMP);
    const bread = carried(before, BREAD) - carried(after, BREAD);
    assert.ok(shrimp >= 0 && bread >= 0, 'starter food was consumed only');
    const eats = /\beats=(\d+)\b/.exec(result)?.[1];
    assert.equal(Number(eats), shrimp + bread, 'starter food consumed');
    const withoutAmulet = { ...after, inventories: { ...after.inventories, [WORN]: worn(after).filter(item => item.id !== AMULET) } };
    assert.ok(sameAssets(before, withoutAmulet, { [SHRIMP]: -shrimp, [BREAD]: -bread }), 'inherited assets');
}
