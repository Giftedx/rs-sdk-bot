import { expect, test } from 'bun:test';
import { actionClosesChatModal, PROTECT, protectSessionPrayer, startPrayerGuard } from '../src/prayer-guard';
import { componentId } from '../src/logout';

// A prayer button clears the pending interaction (prayer scripts: p_clearpendingaction, skill_prayer/scripts/prayers).
// Practice chain 50295358473 seed 8, Crash Island: the guard turned Protect from Melee on while the bot walked to
// Waydar, the talk was lost, and the bot stood 18 ticks next to him until the script clicked again.
function walkWorld() {
    const active = Array(15).fill(false);
    let tick = 0, x = 3200, interaction: string | null = null, cleared = 0, dialogOpen = false, animId = -1;
    const npcs: any[] = [];
    const inbox: any[] = [];
    const listeners = new Set<() => void>();
    const client = { selfSlot: 7, executeBotAction(a: any) { inbox.push(a); return { success: true }; } };
    const state = () => ({ tick,
        player: { worldX: x, worldZ: 3200, level: 0, animId, isDead: false, combatLevel: 50, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
        prayers: { activePrayers: [...active], prayerPoints: 50, prayerLevel: 50 },
        nearbyNpcs: npcs, nearbyPlayers: [], gameMessages: [], nearbyLocs: [], inventory: [], equipment: [], combatEvents: [], modalOpen: false, skills: [],
        dialog: { isOpen: dialogOpen }, recentDialogs: [], interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    let published = state();
    const s = { sdk: { getState: () => published }, tick: () => tick, client, onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }, direct: async (a: any) => client.executeBotAction(a) };
    const setAnim = (id: number) => { animId = id; };
    const setDialog = (open: boolean) => { dialogOpen = open; published = state(); };
    const advance = (n = 1) => {
        for (let k = 0; k < n; k++) {
            for (const a of inbox.splice(0, 5)) {
                dialogOpen = false;
                if (a.type === 'togglePrayer') {
                    if (interaction) { interaction = null; cleared++; }
                    active[a.prayerIndex] = !active[a.prayerIndex];
                    if (active[a.prayerIndex]) for (const i of [12, 13, 14]) if (i !== a.prayerIndex) active[i] = false;
                } else if (a.type === 'interactNpc' || a.type === 'useItemOnNpc') interaction = `interactNpc:${a.npcIndex}`;
            }
            // The player runs 2 tiles a tick toward the NPC it interacts with, and stops next to it.
            const target = interaction ? npcs.find(n => `interactNpc:${n.index}` === interaction) : undefined;
            if (target) x = Math.min(target.x - 1, x + 2);
            tick++;
            published = state();
            for (const cb of [...listeners]) cb();
        }
    };
    return { npcs, client, s, advance, setAnim, setDialog, active, get interaction() { return interaction; }, get cleared() { return cleared; } };
}

for (const click of [{ type: 'interactNpc', optionIndex: 1 }, { type: 'useItemOnNpc', itemSlot: 4 }]) test(`a protect toggle during a walk sends the ${click.type} again after the toggle`, () => {
    const w = walkWorld();
    const guard = startPrayerGuard(w.s);
    w.npcs.push({ index: 5, id: 4000, name: 'Waydar', x: 3214, z: 3200, distance: 14, targetIndex: -1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] });
    w.advance(2);
    w.client.executeBotAction({ ...click, npcIndex: 5 });
    w.advance(1);
    w.npcs.push({ index: 6, id: 4001, name: 'Scorpion', x: 3203, z: 3200, distance: 3, hp: 10, targetIndex: 32768 + 7, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] });
    w.advance(3);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.cleared).toBeGreaterThan(0);
    expect(w.interaction).toBe('interactNpc:5');
    guard.stop();
});

const waydar = { index: 5, id: 4000, name: 'Waydar', x: 3214, z: 3200, distance: 14, targetIndex: -1, optionsWithIndex: [{ text: 'Talk-to', opIndex: 1 }] };

// quest-grandtree.ts opens a steady scope and clicks the trapdoor in the same tick, with a text box open. The toggle came
// one tick after the click and cancelled it, and the bot stood until the script clicked again.
for (const dialog of [false, true]) test(`a steady scope puts its prayer in front of the next click${dialog ? ', also with a text box open' : ''}`, () => {
    const w = walkWorld();
    const guard = startPrayerGuard(w.s);
    w.npcs.push(waydar);
    w.advance(2);
    w.setDialog(dialog);
    const scope = protectSessionPrayer(w.s.sdk, PROTECT.melee, 'steady');
    w.client.executeBotAction({ type: 'interactNpc', npcIndex: 5, optionIndex: 1 });
    w.advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.cleared).toBe(0);
    expect(w.interaction).toBe('interactNpc:5');
    scope.release();
    guard.stop();
});

for (const op of ['Talk-to', 'Attack']) test(`a steady scope that starts during a walk sends the ${op} click again`, () => {
    const w = walkWorld();
    const guard = startPrayerGuard(w.s);
    w.npcs.push({ ...waydar, hp: 10, optionsWithIndex: [{ text: op, opIndex: 1 }] });
    w.advance(2);
    w.client.executeBotAction({ type: 'interactNpc', npcIndex: 5, optionIndex: 1 });
    w.advance(1);
    const scope = protectSessionPrayer(w.s.sdk, PROTECT.melee, 'steady');
    w.advance(4);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(w.cleared).toBe(1);
    expect(w.interaction).toBe('interactNpc:5');
    scope.release();
    guard.stop();
});

test('a steady scope sends no second click on a door that opens', () => {
    const w = walkWorld();
    const guard = startPrayerGuard(w.s);
    w.advance(2);
    let clicks = 0;
    const send = w.client.executeBotAction;
    w.client.executeBotAction = function (a: any) { if (a.type === 'interactLoc') clicks++; return send.call(this, a); };
    w.client.executeBotAction({ type: 'interactLoc', x: 3203, z: 3200, locId: 1530, optionIndex: 1 });
    w.setAnim(827);
    w.advance(1);
    const scope = protectSessionPrayer(w.s.sdk, PROTECT.melee, 'steady');
    w.advance(1);
    w.setAnim(-1);
    w.advance(6);
    expect(w.active[PROTECT.melee]).toBe(true);
    expect(clicks).toBe(1);
    scope.release();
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
    // The server refuses a prayer button and interactLoc while delayed=true, so the guard sends neither.
    step(true);
    expect(sentActions.some(a => a.type === 'togglePrayer')).toBe(false);
    expect(sentActions.filter(a => a.type === 'interactLoc' && a.delayed)).toHaveLength(0);
    // Next tick clears delayed=false (and rock is still up): deferred resend fires cleanly when not delayed.
    step(false);
    expect(sentActions.filter(a => a.type === 'interactLoc' && !a.delayed).length).toBeGreaterThanOrEqual(1);
    guard.stop();
});

test('actionClosesChatModal covers OpNpcU/OpLocU/OpObj, setCombatStyle, and run toggles', () => {
    expect(actionClosesChatModal({ type: 'useItemOnNpc', itemSlot: 0, npcIndex: 5 } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'useItemOnLoc', itemSlot: 0, x: 3200, z: 3200, locId: 1 } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'pickupItem', itemId: 995, x: 3200, z: 3200 } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'setCombatStyle', style: 1 } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: componentId('controls:com_4') } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'clickComponent', componentId: componentId('controls:com_5') } as any)).toBe(true);
    expect(actionClosesChatModal({ type: 'useInventoryItem', slot: 0, optionIndex: 1 } as any)).toBe(false);
});

test('prayer-guard suppresses 1-based single-page continue clickDialogOption after same-tick modal-closing actions while keeping multi-choice clicks', () => {
    const sent: any[] = [];
    let tick = 10;
    let dialog: any = { isOpen: true, options: [{ index: 1, text: 'Click here to continue' }] };
    const listeners = new Set<() => void>();
    const client = { selfSlot: 7, resumedPauseButton: false, executeBotAction(a: any) { sent.push(a); return { success: true }; } };
    const state = () => ({
        tick,
        player: { worldX: 3123, worldZ: 3245, level: 0, animId: -1, isDead: false, delayed: false, combatLevel: 126, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } },
        prayers: { activePrayers: Array(15).fill(false), prayerPoints: 50, prayerLevel: 50 },
        nearbyNpcs: [], nearbyPlayers: [], gameMessages: [], nearbyLocs: [], inventory: [], equipment: [], combatEvents: [], modalOpen: true, skills: [],
        dialog, recentDialogs: [], interface: { isOpen: false }, bank: { isOpen: false }, shop: { isOpen: false },
    });
    const s = { sdk: { getState: () => state() }, tick: () => tick, client, onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); }, direct: async (a: any) => client.executeBotAction(a) };
    const guard = startPrayerGuard(s);
    try {
        // Same-tick useItemOnNpc closes chat modal on server -> subsequent 1-based continue click (optionIndex: 1) must be suppressed.
        client.executeBotAction({ type: 'useItemOnNpc', itemSlot: 0, npcIndex: 5 } as any);
        const r1 = client.executeBotAction({ type: 'clickDialogOption', optionIndex: 1 } as any);
        expect(r1).toMatchObject({ success: true });
        expect(sent.map(a => a.type)).toEqual(['useItemOnNpc']);

        // Same-tick run toggle (controls:com_5) closes chat modal -> 1-based continue click suppressed.
        tick++;
        sent.length = 0;
        client.executeBotAction({ type: 'clickComponent', componentId: componentId('controls:com_5') } as any);
        client.executeBotAction({ type: 'clickDialogOption', optionIndex: 1 } as any);
        expect(sent.map(a => a.type)).toEqual(['clickComponent']);

        // Multi-option choice dialog (options.length > 1) is NOT suppressed as a bare continue click.
        tick++;
        sent.length = 0;
        dialog = { isOpen: true, options: [{ index: 1, text: 'Yes' }, { index: 2, text: 'No' }] };
        client.executeBotAction({ type: 'useItemOnNpc', itemSlot: 0, npcIndex: 5 } as any);
        client.executeBotAction({ type: 'clickDialogOption', optionIndex: 1 } as any);
        expect(sent.map(a => a.type)).toEqual(['useItemOnNpc', 'clickDialogOption']);
    } finally {
        guard.stop();
    }
});
