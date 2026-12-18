import { expect, test } from 'bun:test';
import { PROTECT, startPrayerGuard } from '../src/prayer-guard';

// A prayer button clears the pending interaction (prayer scripts: p_clearpendingaction, skill_prayer/scripts/prayers).
// Practice chain 50295358473 seed 8, Crash Island: the guard turned Protect from Melee on while the bot walked to
// Waydar, the talk was lost, and the bot stood 18 ticks next to him until the script clicked again.
function walkWorld() {
    const active = Array(15).fill(false);
    let tick = 0, x = 3200, interaction: string | null = null, cleared = 0;
    const npcs: any[] = [];
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    const client = { selfSlot: 7, executeBotAction(a: any) { inbox.push(a); return { success: true }; } };
    const state = () => ({ tick,
        player: { worldX: x, worldZ: 3200, level: 0, animId: -1, isDead: false, combatLevel: 50, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
        prayers: { activePrayers: [...active], prayerPoints: 50, prayerLevel: 50 },
        nearbyNpcs: npcs, nearbyPlayers: [], gameMessages: [], nearbyLocs: [], inventory: [], equipment: [], combatEvents: [], modalOpen: false, skills: [],
        dialog: { isOpen: false }, recentDialogs: [], interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    let published = state();
    const s = { sdk: { getState: () => published }, tick: () => tick, client, onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }, direct: async (a: any) => client.executeBotAction(a) };
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            for (const a of inbox.splice(0, 5)) {
                if (a.type === 'togglePrayer') {
                    if (interaction) { interaction = null; cleared++; }
                    active[a.prayerIndex] = !active[a.prayerIndex];
                    if (active[a.prayerIndex]) for (const i of [12, 13, 14]) if (i !== a.prayerIndex) active[i] = false;
                } else if (a.type === 'interactNpc') interaction = `interactNpc:${a.npcIndex}`;
            }
            // The player runs 2 tiles a tick toward the NPC it interacts with, and stops next to it.
            const target = interaction ? npcs.find(n => `interactNpc:${n.index}` === interaction) : undefined;
            if (target) x = Math.min(target.x - 1, x + 2);
            tick++;
            published = state();
            for (const cb of [...listeners]) cb();
        }
    };
    return { npcs, client, s, advance, active, get interaction() { return interaction; }, get cleared() { return cleared; } };
}

test('a protect toggle during a walk to talk sends the talk again after the toggle', () => {
    const w = walkWorld();
    const guard = startPrayerGuard(w.s);
    w.npcs.push({ index: 5, id: 4000, name: 'Waydar', x: 3214, z: 3200, distance: 14, targetIndex: -1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] });
    w.advance(2);
    w.client.executeBotAction({ type: 'interactNpc', npcIndex: 5, optionIndex: 1 });
    w.advance(1);
    w.npcs.push({ index: 6, id: 4001, name: 'Scorpion', x: 3203, z: 3200, distance: 3, hp: 10, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    w.advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.cleared).toBeGreaterThan(0);
    expect(w.interaction).toBe('interactNpc:5');
    guard.stop();
});
