import { expect, test } from 'bun:test';
import { fightSiteWalkTicks, levelUpHoldsFight, stalledApproach } from '../src/combat/melee-gather';

test('a stalled approach leaves time for another target before the session stand limit', () => {
    let tick = 100;
    const player = { worldX: 3109, worldZ: 3166, level: 0 };
    const stalled = stalledApproach(() => tick, () => player);
    for (; tick < 130; tick++) {
        if (tick % 4 === 0) player.worldZ++;
        expect(stalled()).toBe(false);
    }
    tick = 134;
    expect(stalled()).toBe(true);
    player.level++;
    expect(stalled()).toBe(false);
});
import { recordOpHeldInputDelay } from '../../core/src/sustain';

test('a walk inside the fight site gets 3 ticks a tile and 10 more, at most 70', () => {
    expect(fightSiteWalkTicks({ x: 3107, z: 3160 }, { x: 3108, z: 3160 })).toBe(13);
    expect(fightSiteWalkTicks({ x: 0, z: 0 }, { x: 5, z: -12 })).toBe(46);
    expect(fightSiteWalkTicks({ x: 0, z: 0 }, { x: 200, z: 0 })).toBe(70);
    expect(fightSiteWalkTicks(undefined, { x: 1, z: 1 })).toBe(55);
});

const levelUp = { dialog: { isOpen: true, text: 'Congratulations, you just advanced an Attack level.', options: [] } };

test('an open level-up message holds the fight until an attack closes it', () => {
    let t = 10;
    const s = { tick: () => t, direct: () => undefined };
    expect(levelUpHoldsFight(s, levelUp)).toBe(true);
    // A quest or shop dialog is not the level-up message: the loop does not close it.
    expect(levelUpHoldsFight(s, { dialog: { isOpen: true, text: 'Welcome to my shop.', options: [] } })).toBe(false);
    expect(levelUpHoldsFight(s, { dialog: { isOpen: false, text: levelUp.dialog.text } })).toBe(false);
    // No direct input path, or an input delay (p_delay) that drops the attack.
    expect(levelUpHoldsFight({ tick: () => t }, levelUp)).toBe(false);
    recordOpHeldInputDelay(s, t, 2);
    expect(levelUpHoldsFight(s, levelUp)).toBe(false);
    t += 10;
    expect(levelUpHoldsFight(s, levelUp)).toBe(true);
});

// The generic combat loop fights wizard 7 next to the player. A level-up message opens at tick 6 and stays open until
// an attack input closes it: the loop sends that attack in the callback of tick 6.
test('the generic combat loop closes a level-up message with the attack in the tick it shows', async () => {
    const { genericCombatNpcIds, runGenericCombatSession } = await import('../src/combat/melee-gather');
    const WIZARD = [...genericCombatNpcIds('wizard')][0]!;
    let tick = 0, dialogOpen = false;
    const listeners = new Set<() => void>();
    const attacks: number[] = [];
    const player: any = { worldX: 3110, worldZ: 3162, level: 0, lifeId: 1, respawnCount: 0, isDead: false, combat: { inCombat: false, targetType: 'none', targetIndex: -1 } };
    const wizard: any = { kind: 'npc', index: 7, id: WIZARD, name: 'Wizard', x: 3111, z: 3162, tileX: 3111, tileZ: 3162, size: 1, distance: 1, hp: 20, maxHp: 20, inCombat: false, targetIndex: -1, reachable: true, optionsWithIndex: [{ text: 'Attack', opIndex: 2 }] };
    const inventory = Array.from({ length: 20 }, (_, slot) => ({ id: 385, name: 'Shark', count: 1, slot }));
    const s: any = {
        name: 'level-up', client: { selfSlot: 1, npc: {} }, tick: () => tick, ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({
                tick, player, inventory, equipment: [{ id: 1333, count: 1, slot: 3, name: 'Rune scimitar' }], nearbyNpcs: [wizard],
                nearbyLocs: [], nearbyPlayers: [], groundItems: [], bank: { isOpen: false }, combatEvents: [],
                dialog: dialogOpen ? { isOpen: true, text: 'Congratulations, you just advanced a Strength level.', options: [] } : { isOpen: false },
            }),
            getInventory: () => inventory,
            getSkill: (name: string) => (name === 'Hitpoints' ? { name, level: 50, baseLevel: 50, experience: 0 } : undefined),
            getStateAge: () => 0,
        },
        bot: {}, bankObservation: () => null,
        direct: async (a: any) => {
            if (a.type === 'interactNpc') {
                attacks.push(tick);
                dialogOpen = false;
                player.combat = { inCombat: true, targetType: 'npc', targetIndex: 7 };
                wizard.inCombat = true;
                wizard.targetIndex = 32768 + 1;
            }
            return { success: true };
        },
    };
    let result: any;
    const run = runGenericCombatSession(s, { target: 'wizard', cap: 1000, env: {}, stop: () => false, walk: async () => true }).then(r => (result = r));
    const pump = async (n: number) => {
        for (let i = 0; i < n && result === undefined; i++) {
            tick++;
            if (tick === 6) dialogOpen = true;
            for (const f of [...listeners]) f();
            await new Promise(r => setTimeout(r, 0));
        }
    };
    await pump(12);
    // Past the tick cap: the loop ends.
    tick = 100_000;
    await pump(30);
    await run;
    expect(attacks[0]).toBeLessThan(6);
    expect(attacks).toContain(6);
});
