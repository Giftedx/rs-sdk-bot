// Check the solo Rune Mysteries start against the exact starter and Duke logout saves.
import assert from 'node:assert/strict';
import type { PracticeSave } from '../../packages/core/src/player-save';

const PACK = 93;
const RUNE_MYSTERIES = 63;
const LAST_LOGOUT = 134;
const TALISMAN = 1438;
const QUEST_ITEMS = new Set([TALISMAN, 290, 291]);

export function checkDukeStart(before: PracticeSave, after: PracticeSave, log: string) {
    assert.equal((log.match(/^LOGOUT logged-out\r?$/gm) ?? []).length, 1, 'confirmed logout');
    assert.equal(before.vars[RUNE_MYSTERIES] ?? 0, 0, 'fresh Rune Mysteries');
    assert.equal(after.vars[RUNE_MYSTERIES], 1, 'Duke quest stage');
    const questItems = (save: PracticeSave) => Object.values(save.inventories).flat().filter(item => QUEST_ITEMS.has(item.id));
    assert.deepEqual(questItems(before), [], 'entry quest items');
    const talismans = (after.inventories[PACK] ?? []).filter(item => item.id === TALISMAN);
    assert.equal(talismans.length, 1, 'carried talisman');
    assert.equal(talismans[0]!.count, 1, 'one earned talisman');
    assert.deepEqual(questItems(after), talismans, 'exit quest items');

    const assets = (save: PracticeSave) => ({
        ...save.inventories,
        [PACK]: (save.inventories[PACK] ?? []).filter(item => item.id !== TALISMAN),
    });
    assert.deepEqual(assets(after), assets(before), 'inherited assets');
    assert.deepEqual(after.skills, before.skills, 'inherited skills and Hitpoints');
    const stableVarps = (save: PracticeSave) => Object.entries(save.vars).filter(([id, value]) =>
        value !== 0 && Number(id) !== RUNE_MYSTERIES && Number(id) !== LAST_LOGOUT);
    assert.deepEqual(stableVarps(after), stableVarps(before), 'unrelated varps and quest points');
    const { x, z, level } = after.position;
    assert.ok(level === 0 && Math.max(Math.abs(x - 3205), Math.abs(z - 3209)) <= 5, 'castle stairs exit');
}
