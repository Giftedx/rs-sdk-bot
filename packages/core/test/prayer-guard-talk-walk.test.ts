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

test('prayer-guard never resends interactLoc during player.delayed (p_delay on mining rock or crypt stairs)', () => {
    const active = Array(15).fill(false);
    active[PROTECT.melee] = true;
    let tick = 0, delayed = false;
    const sentActions: any[] = [];
    const listeners = new Set<() => void>();
    const locs = [{ id: 2099, x: 2741, z: 9685, level: 0, distance: 1, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }];
    const npcs = [{ index: 6, id: 4001, name: 'Spider', x: 2740, z: 9684, distance: 1, hp: 10, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] }];
    const client = { selfSlot: 7, executeBotAction(a: any) { sentActions.push({ tick, delayed, ...a }); return { success: true }; } };
    const state = () => ({
        tick,
        player: { worldX: 2740, worldZ: 9685, level: 0, animId: -1, isDead: false, delayed, combatLevel: 126, combat: { inCombat: true, targetType: 'none', targetIndex: -1 } },
        prayers: { activePrayers: [...active], prayerPoints: 50, prayerLevel: 50 },
        nearbyNpcs: npcs, nearbyPlayers: [], gameMessages: [], nearbyLocs: locs, inventory: [], equipment: [], combatEvents: [], modalOpen: false, skills: [],
        dialog: { isOpen: false }, recentDialogs: [], interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    let published = state();
    const s = { sdk: { getState: () => published }, tick: () => tick, client, onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }, direct: async (a: any) => client.executeBotAction(a) };
    const step = (isDelayed: boolean) => {
        tick++;
        delayed = isDelayed;
        published = state();
        for (const cb of [...listeners]) cb();
    };
    const guard = startPrayerGuard(s, { every: 1 });
    step(false);
    // Start mining a rock (skillTarget -> pending.kind='attack' interactLoc).
    client.executeBotAction({ type: 'interactLoc', x: 2741, z: 9685, locId: 2099, optionIndex: 1 });
    sentActions.length = 0;
    // Winning mining roll enters p_delay(0): player.delayed becomes true on tick 2.
    // Guard may flick prayers (allowed while delayed), but MUST NOT resend interactLoc while delayed=true.
    step(true);
    expect(sentActions.some(a => a.type === 'togglePrayer')).toBe(true);
    expect(sentActions.filter(a => a.type === 'interactLoc' && a.delayed)).toHaveLength(0);
    // Next tick clears delayed=false (and rock is still up): deferred resend fires cleanly when not delayed.
    step(false);
    expect(sentActions.filter(a => a.type === 'interactLoc' && !a.delayed).length).toBeGreaterThanOrEqual(1);
    guard.stop();
});
