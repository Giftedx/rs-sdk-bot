import { expect, test } from 'bun:test';
import { planTrip, runesSpent } from '../src/trip';
import { createWorld, type PathLength, type Tile } from '../src/world';
import { loadTravel, travelAllowed } from '../src/travel';
import { fakeGame } from './fakegame';

// Live: HaggisIron at Rellekka (2629,3692) with 3 air, 1 fire and 1 law rune in the pack and air and law runes in the
// bank, a woodcutting bank route to Seers bank (2727,3492). The plan cast Varrock Teleport to Edgeville bank, took 2 air
// runes there for Camelot Teleport, and then had 2 air runes and no law rune: "Camelot teleport: cannot cast now (needs
// 5 airrune, 1 lawrune)".
const rellekka: Tile = { x: 2629, z: 3692, level: 0 }, seersBank: Tile = { x: 2727, z: 3492, level: 0 }, edgeBank: Tile = { x: 3094, z: 3491, level: 0 };
const travels = loadTravel('');
const varrock = travels.find(t => t.id === 'spell:varrock_teleport:to')!;
const camelot = travels.find(t => t.id === 'spell:camelot_teleport:to')!;
// Walks up to 150 tiles: Rellekka to Seers bank (200) needs a teleport, Varrock to Edgeville bank (about 120) does not.
const pathLength: PathLength = (a, b, _bl, tol) => { const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)); return d <= 150 ? Math.max(0, d - tol) : null; };
const pack = { skills: { magic: 88 }, varps: {}, items: ['airrune', 'firerune', 'lawrune'], counts: { airrune: 3, firerune: 1, lawrune: 1 }, coins: 60, packSlots: 6 };
const stock = { coins: 4819, items: { airrune: 100, firerune: 100, lawrune: 28 } };

test('a bank stop after a teleport takes the runes that the teleport spent', () => {
    expect(varrock.to).toMatchObject({ x: 3213, z: 3424 });
    expect(camelot.to).toMatchObject({ x: 2757, z: 3478 });
    const w = createWorld({ transports: [], doors: [], travel: [varrock, camelot], pathLength });
    const plan = planTrip(w, rellekka, seersBank, pack, stock, [edgeBank])!;
    expect(plan).not.toBeNull();
    expect(plan.legs.map(l => l.kind === 'travel' ? l.travel.id : l.kind)).toEqual(['spell:varrock_teleport:to', 'walk']);
    expect(plan.bank?.at).toEqual(edgeBank);
    expect(plan.bank?.then.map(l => l.kind === 'travel' ? l.travel.id : l.kind)).toEqual(['spell:camelot_teleport:to', 'walk']);
    // The pack at the bank: the start pack less the Varrock runes, plus what the stop takes.
    const spent = runesSpent(plan.legs);
    expect(spent).toEqual({ firerune: 1, airrune: 3, lawrune: 1 });
    const atBank: Record<string, number> = {};
    for (const [i, n] of Object.entries(pack.counts)) atBank[i] = n - (spent[i] ?? 0);
    for (const [i, n] of Object.entries(plan.bank!.items)) atBank[i] = (atBank[i] ?? 0) + n;
    expect(plan.bank?.items).toEqual({ airrune: 5, lawrune: 1 });
    expect(travelAllowed(camelot, { ...pack, counts: atBank })).toBe(true);
});

test('runesSpent counts no rune that a worn or held staff gives', () => {
    const legs = [{ kind: 'travel', travel: camelot }, { kind: 'walk', to: seersBank }] as any;
    expect(runesSpent(legs)).toEqual({ airrune: 5, lawrune: 1 });
    expect(runesSpent(legs, ['staff_of_air'])).toEqual({ lawrune: 1 });
    expect(runesSpent(legs, [], ['staff_of_air'])).toEqual({ lawrune: 1 });
});

// A bank shown open with nothing to take: the bank stop takes nothing and closes the bank.
function bankOpenGame(at: Tile) {
    const g = fakeGame({ x: at.x, z: at.z, level: at.level });
    g.state.bank = { isOpen: true, items: [] };
    (g as any).bankObservation = () => (g.state.bank?.isOpen ? { generation: 1, items: [] } : null);
    (g.bot as any).closeBank = async () => { g.state.bank = { isOpen: false, items: [] }; return { success: true }; };
    return g;
}

test('a cast after a bank stop that the pack cannot pay is replanned from the bank, not failed', async () => {
    const { goTo } = await import('../src/walk');
    const g = bankOpenGame(edgeBank);
    const asked: { from: Tile; to: Tile; law: number }[] = [];
    const world: any = {
        route: (a: Tile, b: Tile, acct: { counts?: Record<string, number> }) => {
            asked.push({ from: a, to: b, law: acct.counts?.lawrune ?? 0 });
            return { ok: true, cost: 30, legs: [{ kind: 'walk', to: b }] };
        },
    };
    const lines: string[] = [], log = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try {
        const r = await goTo(g as any, world, seersBank, { skills: { magic: 88 }, varps: {}, items: [] }, {
            noHarmCheck: true,
            legTimeoutTicks: 20,
            precomputedPlan: {
                from: edgeBank,
                to: seersBank,
                plan: { cost: 40, legs: [], bank: { at: edgeBank, coins: 0, items: {}, then: [{ kind: 'travel', travel: camelot, to: camelot.to } as any, { kind: 'walk', to: seersBank }] } },
            },
        });
        expect(r.ok).toBe(true);
    } finally {
        console.log = log;
        g.stop();
    }
    expect(asked).toEqual([{ from: edgeBank, to: seersBank, law: 0 }]);
    expect(g.calls).toContain(`walk ${seersBank.x},${seersBank.z}`);
    const replan = lines.find(l => l.startsWith('WALK_REPLAN_NO_SPELLS '));
    expect(replan).toBeDefined();
    expect(JSON.parse(replan!.slice('WALK_REPLAN_NO_SPELLS '.length))).toMatchObject({ part: 'after-bank', failed: 'Camelot teleport: cannot cast now (needs 5 airrune, 1 lawrune)', ok: true });
});

test('a cast on the first legs that the pack cannot pay is replanned to the goal', async () => {
    const { goTo } = await import('../src/walk');
    const g = fakeGame({ x: rellekka.x, z: rellekka.z, level: 0 });
    const world: any = { route: (_a: Tile, b: Tile) => ({ ok: true, cost: 200, legs: [{ kind: 'walk', to: b }] }) };
    const log = console.log;
    console.log = () => {};
    try {
        const r = await goTo(g as any, world, seersBank, { skills: { magic: 88 }, varps: {}, items: [] }, {
            noHarmCheck: true,
            legTimeoutTicks: 20,
            precomputedPlan: { from: rellekka, to: seersBank, plan: { cost: 40, legs: [{ kind: 'travel', travel: camelot, to: camelot.to } as any, { kind: 'walk', to: seersBank }] } },
        });
        expect(r.ok).toBe(true);
    } finally {
        console.log = log;
        g.stop();
    }
    expect(g.calls).toContain(`walk ${seersBank.x},${seersBank.z}`);
});

// Live: the IronHaggis site spotter walked from the Heroes' Guild basement to Shilo Village by a plan that stopped at
// Catherby bank for 5 air runes; its watch-only gate refused the withdraw, and "walk to shilo-gems: bank stop at
// 2947,3368: withdraw outcome unknown 556:0/5" ended the walk at the bank.
test('a bank stop that takes nothing goes on by a route for the pack, not failed', async () => {
    const { goTo } = await import('../src/walk');
    const g = bankOpenGame(edgeBank);
    const asked: { from: Tile; to: Tile }[] = [];
    const world: any = { route: (a: Tile, b: Tile) => { asked.push({ from: a, to: b }); return { ok: true, cost: 30, legs: [{ kind: 'walk', to: b }] }; } };
    const lines: string[] = [], log = console.log;
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
    try {
        const r = await goTo(g as any, world, seersBank, { skills: { magic: 88 }, varps: {}, items: [] }, {
            noHarmCheck: true,
            legTimeoutTicks: 20,
            precomputedPlan: {
                from: edgeBank,
                to: seersBank,
                plan: { cost: 40, legs: [], bank: { at: edgeBank, coins: 0, items: { airrune: 5 }, then: [{ kind: 'travel', travel: camelot, to: camelot.to } as any, { kind: 'walk', to: seersBank }] } },
            },
        });
        expect(r.ok).toBe(true);
    } finally {
        console.log = log;
        g.stop();
    }
    expect(asked).toEqual([{ from: edgeBank, to: seersBank }]);
    expect(g.calls).toContain(`walk ${seersBank.x},${seersBank.z}`);
    const replan = lines.find(l => l.startsWith('WALK_REPLAN_BANK_STOP '));
    expect(replan).toBeDefined();
    expect(JSON.parse(replan!.slice('WALK_REPLAN_BANK_STOP '.length))).toMatchObject({ from: edgeBank, to: seersBank, ok: true });
});

test('a watch-only session plans no bank stop', async () => {
    const { canBankStop } = await import('../src/walk');
    const { installWatchOnlyGate } = await import('../src/watch-only-gate');
    const bot = { openBank: async () => ({ success: true }) };
    const client: Record<string, unknown> = { executeBotAction: () => ({ success: true }), writeOpcode: () => {} };
    expect(canBankStop({ name: 'Spotter', bot, client })).toBe(true);
    expect(canBankStop({ bot, client })).toBe(false);
    installWatchOnlyGate(client, { account: 'Spotter', locOp: () => null });
    expect(canBankStop({ name: 'Spotter', bot, client })).toBe(false);
});

test('spell teleport leg never clicks a stale pre-cast dialog on the cast tick (ResumePauseButton delayed=true)', async () => {
    const { walkRoute } = await import('../src/walk');
    const g = fakeGame({ x: 2482, z: 3481, level: 0 });
    g.state.skills = [{ name: 'Magic', level: 88, baseLevel: 88, experience: 4_500_000 }];
    g.state.inventory = [
        { id: 556, slot: 0, count: 10 },
        { id: 554, slot: 1, count: 10 },
        { id: 563, slot: 2, count: 10 },
    ];
    // Simulate a stale quest-complete/mesbox dialog still open in client state before Varrock Teleport fires.
    g.state.dialog = { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Click here to continue' }] };
    let dialogClicks = 0;
    const origClick = g.sdk.sendClickDialog.bind(g.sdk);
    g.sdk.sendClickDialog = async (idx: number) => {
        dialogClicks++;
        return origClick(idx);
    };
    const origDirect = g.direct.bind(g);
    g.direct = async (a: any) => {
        if (a?.type === 'clickComponent') {
            // Server closes modal, sets delayed=true, and lands in Varrock after 3 ticks.
            const castTick = g.tick();
            const off = g.onTick(() => {
                if (g.tick() >= castTick + 3) {
                    g.state.player.worldX = varrock.to.x;
                    g.state.player.worldZ = varrock.to.z;
                    g.state.dialog.isOpen = false;
                    off();
                }
            });
            return { success: true };
        }
        return origDirect(a);
    };
    try {
        const r = await walkRoute(g as any, [{ kind: 'travel', travel: varrock, to: varrock.to } as any], {
            noHarmCheck: true,
            legTimeoutTicks: 20,
        });
        expect(r.ok).toBe(true);
        expect(dialogClicks).toBe(0);
    } finally {
        g.stop();
    }
});

// Hosted run 51803622409: the knight farm left Falador bank open and asked for Ardougne. The server dropped three casts of 12
// ticks each on the open bank, and the walk then went on foot.
test('a teleport from a bank that nobody closed shuts the bank first and casts once', async () => {
    const { walkRoute } = await import('../src/walk');
    const g = bankOpenGame({ x: 2946, z: 3368, level: 0 });
    g.state.skills = [{ name: 'Magic', level: 88, baseLevel: 88, experience: 4_500_000 }];
    g.state.inventory = [{ id: 556, slot: 0, count: 10 }, { id: 554, slot: 1, count: 10 }, { id: 563, slot: 2, count: 10 }];
    const sent: string[] = [];
    const origDirect = g.direct.bind(g);
    g.direct = async (a: any) => {
        if (a?.type === 'closeModal') {
            sent.push('close');
            const off = g.onTick(() => { g.state.bank = { isOpen: false, items: [] }; off(); });
            return { success: true };
        }
        if (a?.type === 'clickComponent') {
            sent.push(g.state.bank.isOpen ? 'dropped cast' : 'cast');
            if (!g.state.bank.isOpen) Object.assign(g.state.player, { worldX: varrock.to.x, worldZ: varrock.to.z });
            return { success: true };
        }
        return origDirect(a);
    };
    try {
        const r = await walkRoute(g as any, [{ kind: 'travel', travel: varrock, to: varrock.to } as any], { noHarmCheck: true, legTimeoutTicks: 20 });
        expect(r.ok).toBe(true);
    } finally { g.stop(); }
    expect(sent).toEqual(['close', 'cast']);
});

// teleport.rs2 returns with no message when its random event roll is due, also on the live server with the events off.
test('a dropped cast is cast again after 5 ticks', async () => {
    const { walkRoute } = await import('../src/walk');
    const g = fakeGame({ x: 2946, z: 3368, level: 0 });
    g.state.skills = [{ name: 'Magic', level: 88, baseLevel: 88, experience: 4_500_000 }];
    g.state.inventory = [{ id: 556, slot: 0, count: 10 }, { id: 554, slot: 1, count: 10 }, { id: 563, slot: 2, count: 10 }];
    const casts: number[] = [], origDirect = g.direct.bind(g);
    g.direct = async (a: any) => {
        if (a?.type !== 'clickComponent') return origDirect(a);
        casts.push(g.tick());
        if (casts.length > 1) Object.assign(g.state.player, { worldX: varrock.to.x, worldZ: varrock.to.z });
        return { success: true };
    };
    try {
        const r = await walkRoute(g as any, [{ kind: 'travel', travel: varrock, to: varrock.to } as any], { noHarmCheck: true, legTimeoutTicks: 20 });
        expect(r.ok).toBe(true);
    } finally { g.stop(); }
    expect(casts).toHaveLength(2);
    expect(casts[1]! - casts[0]!).toBeLessThanOrEqual(8);
});

test('rub travel leg skips a stale pre-rub dialog on sentAt and clicks the fresh dialog on the next tick', async () => {
    const { walkRoute } = await import('../src/walk');
    const dueling = travels.find(t => t.run.how === 'rub' && t.run.items.includes('ring_of_dueling_8'))!;
    expect(dueling).toBeDefined();
    const g = fakeGame({ x: 3092, z: 3243, level: 0 });
    g.state.inventory = [{ id: 2552, slot: 0, count: 1 }];
    g.state.dialog = { isOpen: true, isWaiting: false, options: [{ index: 0, text: 'Stale mesbox' }] };
    const clickTicks: number[] = [];
    let rubTick = -1;
    g.sdk.sendClickDialog = async () => {
        clickTicks.push(g.tick());
        g.state.dialog.isOpen = false;
        g.state.player.worldX = dueling.to.x;
        g.state.player.worldZ = dueling.to.z;
    };
    const origDirect = g.direct.bind(g);
    g.direct = async (a: any) => {
        if (a?.type === 'useInventoryItem') {
            rubTick = g.tick();
            const off = g.onTick(() => {
                if (g.tick() > rubTick) {
                    g.state.dialog = {
                        isOpen: true,
                        isWaiting: false,
                        options: [{ index: 1, text: dueling.run.how === 'rub' ? (dueling.run.option ?? 'Castle Wars') : 'Castle Wars' }],
                    };
                    off();
                }
            });
            return { success: true };
        }
        return origDirect(a);
    };
    try {
        const r = await walkRoute(g as any, [{ kind: 'travel', travel: dueling, to: dueling.to } as any], {
            noHarmCheck: true,
            legTimeoutTicks: 20,
        });
        expect(r.ok).toBe(true);
        expect(rubTick).toBeGreaterThanOrEqual(0);
        expect(clickTicks).toHaveLength(1);
        expect(clickTicks[0]).toBeGreaterThan(rubTick);
    } finally {
        g.stop();
    }
});

// Hosted run 51802585695: the first Ardougne Teleport of the session did not land and the server said nothing. The spell then
// stayed out for the rest of the session, and Clock Tower took the boat: 450 ticks for 68.
test.each([
    ["You haven't learnt how to cast this spell yet.", { elenaquest: 29 }],
    ['You must have completed Plague City to use this spell.', { elenaquest: 29 }],
    ['', {}],
])('a cast that did not land puts the scroll stage on record only when the server says so: %p', async (answer, stages) => {
    const { goTo } = await import('../src/walk');
    const { savedGuildEvidence } = await import('../src/guild-facts');
    const g = fakeGame({ x: rellekka.x, z: rellekka.z, level: 0 });
    const ardougne = { ...travels.find(t => t.id === 'spell:ardougne_teleport:to')!, coins: 0, runes: [] };
    // Only the quest need stays: the account meets it.
    ardougne.needs = ardougne.needs.filter(n => 'varp' in n);
    expect(ardougne.needs).toMatchObject([{ varp: 'elenaquest', value: 30 }]);
    const client = (g as any).client ?? ((g as any).client = {});
    const direct = g.direct.bind(g);
    g.direct = async (a: any) => {
        if (a?.type === 'clickComponent' && answer) g.state.gameMessages = [{ type: 0, text: answer, tick: g.tick() }];
        return direct(a);
    };
    const world: any = { route: (_a: Tile, b: Tile) => ({ ok: true, cost: 200, legs: [{ kind: 'walk', to: b }] }) };
    // A copy: mock.module changes the module object in place, so the object itself would put the fake back.
    const door = { ...(await import('../src/door-policy')) };
    const real = door.accountForSdk;
    const { mock } = await import('bun:test');
    mock.module('../src/door-policy', () => ({ ...door, accountForSdk: (sdk: any) => ({ ...real(sdk), questStages: { elenaquest: 30 } }) }));
    const log = console.log;
    console.log = () => {};
    try {
        await goTo(g as any, world, seersBank, { skills: { magic: 88 }, varps: {}, items: [] }, {
            noHarmCheck: true, legTimeoutTicks: 20,
            precomputedPlan: { from: rellekka, to: seersBank, plan: { cost: 40, legs: [{ kind: 'travel', travel: ardougne, to: ardougne.to } as any, { kind: 'walk', to: seersBank }] } },
        });
    } finally { console.log = log; g.stop(); mock.module('../src/door-policy', () => door); }
    expect(savedGuildEvidence(client).stages).toEqual(stages);
});
