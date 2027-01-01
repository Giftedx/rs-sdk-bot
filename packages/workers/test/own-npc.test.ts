import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attachOwnKillLootGuard } from '../../core/src/loot';
import { JAIL_KEY, OWN_NPCS, ownDrop, ownNpc, type OwnNpcRule, type SeenNpc } from '../src/quest/helpers';
import { classifyLegendsFightRefusal } from '../src/quest/legends-helpers';
import { REPO_ROOT } from '../src/quest/types';

const ME = 32768 + 7, RIVAL = 32768 + 9;
const npc = (index: number, as: Partial<SeenNpc>, x: number, z: number, targetIndex = -1): SeenNpc => ({ index, x, z, targetIndex, distance: index, hp: 50, ...as });

// In practice, beside a second account with an own demon: bun tools/hosted-bench.ts 'extra:grandtree-demon-rival extra:mm-demon-rival'
// --seeds 7,8,9.
// The bot took the first or the nearest NPC of the name. The lower index is the nearer one here: the one of the other player.
const CASES: [string, OwnNpcRule, Partial<SeenNpc>, string][] = [
    ['Count Draynor', OWN_NPCS.countDraynor, { name: 'Count Draynor' }, 'vampire'],
    ['the black demon of Glough', OWN_NPCS.blackDemon, { name: 'Black demon' }, 'grandtree'],
    ['the young Dagannoth', OWN_NPCS.dagannothJunior, { id: 1347 }, 'horror'],
    ['the Dagannoth mother', OWN_NPCS.dagannothMother, { id: 1351 }, 'horror'],
    ['Koschei', OWN_NPCS.koschei, { id: 1290 }, 'viking'],
    ['the Draugen', OWN_NPCS.draugen, { id: 1279 }, 'viking'],
    ['the skeleton hellhound', OWN_NPCS.hellhound, { name: 'Skeleton Hellhound' }, 'routequest'],
    ['the jungle demon', OWN_NPCS.jungleDemon, { name: 'Jungle Demon' }, 'mm'],
    ['Arrg', OWN_NPCS.arrg, { name: 'Arrg' }, 'trolllove'],
    ['the Tough Guy', OWN_NPCS.feudFighter, { name: 'Tough Guy' }, 'feud'],
    ['the Bandit champion', OWN_NPCS.feudFighter, { name: 'Bandit champion' }, 'feud'],
    ['Dad', OWN_NPCS.dad, { name: 'Dad' }, 'troll'],
    ['the tree spirit', OWN_NPCS.treeSpirit, { name: 'Tree spirit' }, 'zanaris'],
    ['the Tyras guard', OWN_NPCS.tyrasGuard, { id: 1200 }, 'regicide'],
];

describe('the own quest NPC beside the one of another player', () => {
    for (const [label, rule, as, quest] of CASES) {
        test(`${label}: at the start, and in the middle of the fight`, () => {
            const own = ownNpc(rule), theirs = npc(1, as, 100, 100, RIVAL);
            own.wake([theirs]);
            own.see([theirs], ME);
            expect(own.find([theirs])).toBeUndefined();
            const mine = npc(5, as, 104, 100, ME);
            own.see([theirs, mine], ME);
            expect(own.find([theirs, mine])?.index).toBe(5);
            // It turns away for a cutscene, a new form or a knock-back.
            const away = { ...mine, targetIndex: -1 }, second = npc(2, as, 101, 100, RIVAL);
            own.see([theirs, second, away], ME);
            expect(own.find([theirs, second, away])?.index).toBe(5);
            // It is dead: the fight ends, and the one of the other player is no target.
            own.see([theirs, second], ME);
            expect(own.find([theirs, second])).toBeUndefined();
        });
        test(`${label}: the script asks the shared helper`, () => {
            const key = Object.entries(OWN_NPCS).find(([, r]) => r === rule)![0];
            expect(readFileSync(join(REPO_ROOT, `scripts/generated/quest-${quest}.ts`), 'utf8')).toContain(`q.ownNpc(OWN_NPCS.${key})`);
        });
    }

    test('an NPC that does not turn to the player at once is known by its spawn tile', () => {
        for (const [rule, as] of [[OWN_NPCS.countDraynor, { name: 'Count Draynor' }], [OWN_NPCS.blackDemon, { name: 'Black demon' }], [OWN_NPCS.dagannothJunior, { id: 1344 }], [OWN_NPCS.dagannothMother, { id: 1348 }], [OWN_NPCS.hellhound, { name: 'Skeleton Hellhound' }]] as const) {
            const own = ownNpc(rule), at = rule.spawn, left = npc(1, as, at.x, at.z);
            own.wake([left]);
            own.see([left], ME);
            expect(own.find([left])).toBeUndefined();
            const mine = npc(5, as, at.x, at.z);
            own.see([left, mine], ME);
            expect(own.find([left, mine])?.index).toBe(5);
        }
    });

    test('a shared NPC is a target while no other player fights it, and not after a refusal', () => {
        const own = ownNpc(OWN_NPCS.chompy), theirs = npc(1, { name: 'Chompy bird' }, 1, 1), mine = npc(5, { name: 'Chompy bird' }, 2, 2);
        expect(own.find([theirs, mine], 10)?.index).toBe(1);
        own.refuse(1, 10 + classifyLegendsFightRefusal('This is not your Chompy Bird to shoot.')!);
        expect(own.find([theirs, mine], 11)?.index).toBe(5);
        expect(own.find([theirs], 11)).toBeUndefined();
    });

    test('each refusal of the server is read', () => {
        for (const text of ["It's not after you...", 'That is not your opponent!', "That is someone else's prey...", 'That is not your enemy!', 'This is not your Chompy Bird to shoot.'])
            expect(classifyLegendsFightRefusal(text)).toBe(600);
        for (const text of ['Someone else is fighting that.', 'Someone else is already fighting that.']) expect(classifyLegendsFightRefusal(text)).toBe(8);
    });
});

// The server closes the open chat at each attack click (OpNpcHandler, clearPendingAction). A loop that waits for the chat
// to close, and has no click that closes it, stands still until its limit.
test('no fight loop waits for an open chat that it does not close', () => {
    for (const [quest, attack] of [
        ['chompybird', 'if (switched || toggled || (t % 4 === 0 && !q.engaged(wolf))) {'],
        ['hero', 'if (switched || (!q.fighting(n) && q.T() - last >= 2)) {'],
        ['horror', 'if (!inCombat || q.T() - lastCast >= 4) {'],
        ['horror', 'else if (n && jrReady) {'],
    ] as const) expect(readFileSync(join(REPO_ROOT, `scripts/generated/quest-${quest}.ts`), 'utf8')).toContain(attack);
});

test('a jail key counts only when the own kill of this login dropped it', async () => {
    // A relog forgets the kill before: its key at 2932,9692 stays on the ground, and the loot guard refuses each pickup.
    const JAILER = 201, old = { id: JAIL_KEY, x: 2932, z: 9692, count: 1, reachable: true, distance: 1 };
    let tick = 100;
    const listeners = new Set<() => void>();
    const st: any = {
        player: { name: 'Tester', worldX: 2932, worldZ: 9693, level: 0, combat: { targetType: 'none', targetIndex: -1 } },
        nearbyPlayers: [], nearbyNpcs: [{ index: 9, id: JAILER, x: 2934, z: 9693, size: 1, hp: 3 }], inventory: [], groundItems: [old],
    };
    const s: any = {
        name: 'Tester', client: {}, tick: () => tick, sdk: { getState: () => ({ ...st, tick }) }, direct: async () => ({ success: true }),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); }, ended: new Promise(() => {}),
    };
    attachOwnKillLootGuard(s, { log: () => {} });
    expect(ownDrop(s, JAIL_KEY)).toBeUndefined();

    await s.direct({ type: 'interactNpc', npcIndex: 9, optionIndex: 2, reason: 'SDK' });
    st.nearbyNpcs[0].hp = 0;
    st.groundItems.push({ ...old, x: 2934, z: 9693, distance: 2 });
    tick++;
    for (const cb of [...listeners]) cb();
    // The key of the second jailer lies farther away than the refused one.
    expect(ownDrop(s, JAIL_KEY)).toMatchObject({ x: 2934, z: 9693 });
});
