import { describe, expect, test } from 'bun:test';
import { createOwnKillLootGuard } from '../src/loot';

// HaggisIron lost official Iron Man status (server reason ground_pickup) in plan-50-watchtower while it killed chaos
// druids at a contested Taverley dungeon spot. Another player's drop stays private for objRevealTicks (100), then turns
// public on its tile (server ObjReveal). When that happens on the account's own kill tile inside the drop window, the
// pile looks exactly like the account's own drop.
describe('a foreign pile that turns public on the own kill tile inside the drop window', () => {
    const me = { name: 'HaggisIron', worldX: 2935, worldZ: 9846, level: 0, combat: { targetType: 'npc', targetIndex: 7 } };
    const st = (hp: number, ground: any[]) => ({
        player: me,
        nearbyPlayers: [],
        nearbyNpcs: hp >= 0 ? [{ index: 7, id: 181, tileX: 2936, tileZ: 9846, size: 1, hp }] : [],
        groundItems: ground,
    });
    const law = { id: 563, x: 2936, z: 9846, reachable: true, distance: 1 };

    test('is refused when the client saw it turn public', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(st(3, []), 100);
        guard.observe(st(0, []), 101);
        guard.noteRevealed!(law.id, law.x, law.z, 0, 104);
        guard.observe(st(-1, [law]), 104);
        expect(guard.canLoot(st(-1, [law]), law, 104)).toBe(false);
    });

    test('the account\'s own drop on the same tile is still taken when no pile turned public there', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(st(3, []), 100);
        guard.observe(st(0, []), 101);
        guard.observe(st(-1, [law]), 102);
        expect(guard.canLoot(st(-1, [law]), law, 102)).toBe(true);
    });

    test('a reveal on the tile after the own pile came keeps the tile refused while both piles lie there', () => {
        const guard = createOwnKillLootGuard({ ironman: true });
        guard.observe(st(3, []), 100);
        guard.observe(st(0, []), 101);
        guard.observe(st(-1, [law]), 102);
        guard.noteRevealed!(law.id, law.x, law.z, 0, 105);
        guard.observe(st(-1, [law, law]), 105);
        expect(guard.canLoot(st(-1, [law, law]), law, 105)).toBe(false);
    });
});
