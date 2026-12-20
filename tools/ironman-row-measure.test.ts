import { expect, test } from 'bun:test';
import { bestSeen, codeCheck, commandTarget, earliestArrival, measureReport, measureSpan, MINDER_RULE, phaseStats, phaseWaste, readyCheckLine, rowSpans, sharedReport, SIGIL_RULE, stateFolder, stepsBetween, walkFloor, type Attempt, type Phase, type PhaseStat } from './ironman-row-measure';

const info = { source: 'fixture', account: 'Fixture', row: 'r', file: 'f', login: true, startedAt: 0 };

test('a replay shares unchanged indexes but updates proximity, partial deltas and removals across skipped ticks', () => {
    const f = stateFolder(t => t !== 3);
    f.add({ k: 's', t: 1, d: {
        player: { worldX: 1, worldZ: 3 }, nearbyLocs: [{ id: 8, x: 2, z: 3 }],
        skills: [{ name: 'Magic', experience: 17 }], nearbyNpcs: [{ index: 1, x: 5, z: 5 }],
        inventory: [{ slot: 0, id: 2, count: 8 }], groundItems: [{ id: 3, x: 1, z: 3 }],
    } });
    f.add({ k: 's', t: 2, d: { player: { worldX: 20, worldZ: 3 } } });
    f.add({ k: 'p', t: 2, d: { skills: [{ name: 'Magic', experience: 18 }], inventory: [] } });
    f.add({ k: 's', t: 3, x: ['groundItems', 'nearbyNpcs', 'nearbyLocs'] });
    f.add({ k: 's', t: 4 });
    const a = f.states.get(1)!, b = f.states.get(2)!, c = f.states.get(4)!;
    expect(b.xp).toBe(a.xp);
    expect(b.locs).toBe(a.locs);
    expect(b.npcs).toBe(a.npcs);
    expect(b.items).toBe(a.items);
    expect([a.near, b.near]).toEqual(['8@2,3', '']);
    expect([b.xp.get('Magic'), c.xp.get('Magic')]).toEqual([17, 18]);
    expect([b.inv, c.inv]).toEqual(['[[0,2,8]]', '[]']);
    expect([c.items.size, c.npcs.size, c.locs.size]).toEqual([0, 0, 0]);
    expect(f.states.has(3)).toBe(false);
});

type S = { x?: number; z?: number; level?: number; mining?: number; bank?: boolean; dialog?: string; comps?: string[]; pageId?: string; waiting?: boolean; anim?: number; inv?: number; locs?: [number, number, number][]; npcs?: number[]; msgs?: string[]; named?: [string, number, number][]; delayed?: boolean; greegree?: boolean };
/** Record lines with a full state on each tick (a delta line may hold every key). */
function record(states: S[], extra: any[] = []): any[] {
    const lines: any[] = [{ k: 'meta', v: 1, account: 'Fixture', row: 'r' }];
    states.forEach((s, i) => lines.push({ k: 's', t: i + 1, d: {
        player: { worldX: s.x ?? 3200, worldZ: s.z ?? 3200, level: s.level ?? 0, animId: s.anim ?? -1, runEnergy: 100, combat: { inCombat: false }, ...(s.delayed !== undefined ? { delayed: s.delayed } : {}) },
        skills: [{ name: 'Mining', experience: s.mining ?? 0 }], inventory: [{ slot: 0, id: 440, count: s.inv ?? 0 }],
        bank: { isOpen: !!s.bank }, shop: { isOpen: false }, dialog: s.dialog !== undefined ? { isOpen: true, text: s.dialog, options: s.comps ? [{ text: 'Click here to continue' }] : [], ...(s.comps ? { allComponents: s.comps.map(text => ({ text })) } : {}), ...(s.pageId ? { pageId: s.pageId } : {}), isWaiting: !!s.waiting } : { isOpen: false },
        equipment: s.greegree ? [{ slot: 3, id: 4031 }] : [], nearbyPlayers: [], gameMessages: (s.msgs ?? []).map(text => ({ tick: i + 1, text })),
        nearbyLocs: (s.locs ?? []).map(([id, x, z]) => ({ id, x, z })), nearbyNpcs: [...(s.npcs ?? []).map(index => ({ index })), ...(s.named ?? []).map(([name, x, z], j) => ({ index: 900 + j, name, x, z }))],
    } }));
    return [...lines, ...extra].sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}

test('a gather loop counts its in-between ticks as server timer, and its floor is (n - 1) x gap + 1', () => {
    // A click at tick 1, then one ore every 3 ticks from tick 3: ticks 4,5 / 7,8 are the pickaxe delay.
    const states: S[] = [{}, {}, { mining: 35, inv: 1 }, { mining: 35, inv: 1 }, { mining: 35, inv: 1 }, { mining: 70, inv: 2 }, { mining: 70, inv: 2 }, { mining: 70, inv: 2 }, { mining: 105, inv: 3 }];
    const lines = record(states, [{ k: 'a', t: 1, i: 0, a: { type: 'interactLoc' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]);
    const span = measureSpan(lines, 0, 9, info);
    const idle = span.ticks.filter(k => k.idle).map(k => `${k.t}:${k.idle}:${k.phase}`);
    // Tick 1 is the login tick: the bot sends its first command after it.
    expect(idle).toEqual(['1:botWait:wait', '2:timer:action', '4:timer:action', '5:timer:action', '7:timer:action', '8:timer:action']);
    const action = phaseStats([span]).get('action')!;
    expect(action.floor).toBe(2 * 3 + 1);
    expect(action.skills.get('Mining')).toEqual({ ticks: 8, rewards: 3 });
    expect(action.timerRules).toContain('skill_mining/scripts/mining.rs2:77 %action_delay = map_clock + $mining_rate (the pickaxe)');
});

test('idle ticks after an effect with no command are bot waits; after a refused command they are rest', () => {
    const states: S[] = [{}, { x: 3202 }, { x: 3202 }, { x: 3202 }, { x: 3202 }, { x: 3202 }];
    const lines = record(states, [
        { k: 'a', t: 1, i: 0, a: { type: 'walkTo' } }, { k: 'r', t: 1, i: 0, r: { success: true } },
        { k: 'a', t: 4, i: 1, a: { type: 'walkTo' } }, { k: 'r', t: 4, i: 1, r: { success: false, message: 'Failed to walk' } },
    ]);
    const span = measureSpan(lines, 0, 6, info);
    expect(span.ticks.map(k => `${k.t}:${k.phase}${k.idle ? '/' + k.idle : ''}`)).toEqual(['1:wait/botWait', '2:travel', '3:wait/botWait', '4:wait/botWait', '5:travel/rest', '6:travel/rest']);
    const stats = phaseStats([span]);
    expect(stats.get('travel')!.refused.get('walkTo: Failed to walk')).toBe(1);
    expect(stats.get('wait')!.botWait).toBe(3);
});

test('the travel floor is the straight run between jumps; a jump counts at the ticks it took', () => {
    // 10 tiles in 6 ticks (floor 5), then a teleport (1 tick).
    const states: S[] = [{ x: 3200 }, { x: 3202 }, { x: 3204 }, { x: 3205 }, { x: 3206 }, { x: 3208 }, { x: 3210 }, { x: 2900 }];
    const span = measureSpan(record(states), 0, 8, info);
    const travel = phaseStats([span]).get('travel')!;
    expect(travel.ticks).toBe(7);
    expect(travel.jumps).toBe(1);
    expect(travel.floor).toBe(5 + 1);
});

test('a walk floor uses the shortest path, capped by the steps taken and at least the straight line', () => {
    const a = { x: 0, z: 0 }, b = { x: 10, z: 0 };
    expect(walkFloor(0, a, b, 14)).toBe(5);
    expect(walkFloor(0, a, b, 14, () => 12)).toBe(6);
    expect(walkFloor(0, a, b, 14, () => 30)).toBe(7);
    expect(walkFloor(0, a, b, 14, () => null)).toBe(5);
    expect(walkFloor(0, a, b, 4, () => 12)).toBe(5);
});

test('dialogue pages set its floor, the bank has no rule floor, and packets go to the phase of their command', () => {
    const states: S[] = [{}, { dialog: 'a' }, { dialog: 'a' }, { dialog: 'b' }, {}, { bank: true }];
    const lines = record(states, [
        { k: 'a', t: 2, i: 0, a: { type: 'clickDialogOption' } }, { k: 'r', t: 2, i: 0, r: { success: true } },
        { k: 'n', t: 2, ops: [166] }, { k: 'n', t: 5, ops: [181] },
    ]);
    const stats = phaseStats([measureSpan(lines, 0, 6, info)]);
    expect(stats.get('dialogue')!.floor).toBe(2);
    expect(stats.get('dialogue')!.ops.get(166)).toBe(1);
    expect(stats.get('bank')!.floor).toBeNull();
});

test('each ~mesbox page counts in the dialogue floor, also a page that repeats the line before it', () => {
    // merlins-crystal, route chain 50291468678 seed 8 t33095-33099: the crate ride's mesbox pages have an empty dialog
    // text and one "Click here to continue" option; their lines are components, and "And wait..." shows twice.
    const page = (comps: string[], pageId: string): S => ({ dialog: '', comps, pageId });
    const states: S[] = [{},
        page(['You climb inside the crate and wait.', 'Click here to continue'], 'p:2165'),
        page(['You wait.', 'Click here to continue'], 'p:2168'),
        page(['And wait...', 'Click here to continue'], 'p:2171'),
        page(['And wait...', 'Click here to continue'], 'p:2173'),
        { ...page(['And wait...', 'Click here to continue'], 'p:2174'), waiting: true }, // clicked: the same page
        page(['You hear voices outside the crate.', '@dbl@Is this your crate, Arhein?', 'Click here to continue'], 'p:2175'),
        page(['You hear voices outside the crate.', '@dbl@Is this your crate, Arhein?', 'Click here to continue'], 'p:2175'), // not clicked yet
        {}];
    const lines = record(states, [2, 3, 4, 5, 7, 8].flatMap((t, i) => [{ k: 'a', t, i, a: { type: 'clickDialogOption', optionIndex: 0 } }, { k: 'r', t, i, r: { success: true } }]));
    const span = measureSpan(lines, 1, 9, info);
    expect(span.ticks.filter(k => k.page).map(k => k.t)).toEqual([2, 3, 4, 5, 7]);
    expect(phaseStats([span]).get('dialogue')!.floor).toBe(5);
});

test('a page on an XP tick (a level-up) is an action tick and stays out of the dialogue floor', () => {
    const states: S[] = [{}, { mining: 35, inv: 1, dialog: 'Congratulations, you just advanced a Mining level.' }, { mining: 35, inv: 1, dialog: 'b' }, { mining: 35, inv: 1 }];
    const span = measureSpan(record(states, [{ k: 'a', t: 2, i: 0, a: { type: 'clickDialogOption' } }, { k: 'r', t: 2, i: 0, r: { success: true } }]), 1, 4, info);
    expect(span.ticks.filter(k => k.page).map(k => `${k.t}:${k.phase}`)).toEqual(['2:action', '3:dialogue']);
    const stats = phaseStats([span]);
    expect([stats.get('dialogue')!.ticks, stats.get('dialogue')!.floor]).toEqual([1, 1]);
});

test('row spans cut a carried session at its row marks; a record that a later step opens is no login', () => {
    const lines = [
        { k: 'meta', row: 'a' }, { k: 's', t: 1, d: {} }, { k: 'm', t: 2, row: 'a', step: 'one' }, { k: 's', t: 5, d: {} },
        { k: 'm', t: 5, row: 'b' }, { k: 'm', t: 6, row: 'b', step: 'two' }, { k: 's', t: 9, d: {} }, { k: 'end', t: 9 },
    ];
    expect(rowSpans(lines)).toEqual([
        { row: 'a', from: 0, to: 5, login: true, steps: [{ step: 'one', from: 2 }] },
        { row: 'b', from: 5, to: 9, login: false, steps: [{ step: 'two', from: 6 }] },
    ]);
    const later = [{ k: 'meta' }, { k: 'p', t: 40, d: {} }, { k: 's', t: 41, d: {} }, { k: 'end', t: 50 }];
    expect(rowSpans(later)).toEqual([{ row: null, from: 39, to: 50, login: false }]);
});

test('the report prints the board cost, the waste above floor, and bench against live per phase', () => {
    const walk = (n: number): S[] => Array.from({ length: n }, (_, i) => ({ x: 3200 + i }));
    const span = (n: number, kind: string) => measureSpan(record(walk(n)), 0, n, { ...info, source: kind });
    const attempts: Attempt[] = [
        { label: 'bench seed 7', kind: 'bench', spans: [span(9, 'bench')] },
        { label: 'live A', kind: 'live', spans: [span(5, 'live')] },
    ];
    const out: string[] = [];
    measureReport('r', attempts, l => out.push(l));
    const text = out.join('\n');
    expect(text).toContain('MEASURE bench seed 7: board cost 15 t = logged-in 9 t + 6 x 1 login(s)');
    expect(text).toMatch(/WASTE \d+ t above floor: travel \+\d+/);
    expect(text).toContain('READY_CHECK code pass; uncuttable: travel');
    expect(text).toMatch(/READY_ROW r: code pass \(2\/2 attempt\(s\) pass\); board cost bench seed 7 15, live A 11; spread 11-15 t \(36%\)/);
    expect(text).toContain('BENCH_VS_LIVE r: bench 1 attempt(s) mean 9 t, live 1 mean 5 t');
    expect(text).toMatch(/ {2}travel: bench 8 t, live 4 t \(\+4\)/);
});

test('the ready check names a phase over its margin and the ticks that code can cut', () => {
    // One step, then 30 ticks with no command: the wait phase is 31 t above its floor of 0, over the 20 t margin.
    const states: S[] = [{ x: 3200 }, { x: 3201 }, ...Array.from({ length: 30 }, () => ({ x: 3201 }))];
    const lines = record(states, [{ k: 'a', t: 1, i: 0, a: { type: 'walkTo' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]);
    const out: string[] = [];
    measureReport('r', [{ label: 'live A', kind: 'live', spans: [measureSpan(lines, 0, 32, info)] }], l => out.push(l));
    expect(out.join('\n')).toContain('READY_CHECK code fail: wait cut 31 t over a margin of 20 (+31 above floor); uncuttable: none');
    expect(out.join('\n')).toContain('READY_ROW r: code fail (0/1 attempt(s) pass)');
});

test('the code check passes excess that code cannot cut and names it; cuttable ticks over the margin fail', () => {
    const stat = (o: Partial<PhaseStat>): PhaseStat => ({
        ticks: 0, commands: 1, packets: 0, ops: new Map(), timer: 0, botWait: 0, rest: 0, respawn: 0, script: 0, rule: 0, ruleBy: new Map(), floor: 0, floorRule: 'rule', timerRules: new Set(),
        timerBy: new Map(), refused: new Map(), messages: new Map(), players: 0, walkTicks: 0, jumps: 0, noRun: 0, skills: new Map(), toward: new Map(), ...o,
    });
    // fm-30-unlock seed 9 in short: 238 t of action above a floor of 100 with 147 t of woodcut chance timers and 2 t of
    // no-effect commands; 32 t of bot waits; 60 t of combat above its floor.
    const none = (['travel', 'bank', 'shop', 'dialogue', 'combat', 'action', 'wait'] as Phase[]).map(p => [p, stat({ commands: 0 })] as const);
    const stats = new Map<Phase, PhaseStat>([
        ...none,
        ['action', stat({ ticks: 338, floor: 100, timer: 147, rest: 2, timerBy: new Map([['Woodcutting', 140], ['no new command', 7]]) })],
        ['wait', stat({ ticks: 32, botWait: 32 })],
        ['combat', stat({ ticks: 260, floor: 200 })],
    ]);
    const phases = phaseWaste(stats, new Map());
    const action = phases.find(w => w.p === 'action')!;
    expect([action.n, action.cut, action.uncut, action.uncutCause]).toEqual([238, 2, 236, 'Woodcutting chance timers 147 t, 89 t with no named cause']);
    expect(codeCheck(phases).over.map(w => w.p)).toEqual(['wait']);
    expect(readyCheckLine(phases)).toBe('READY_CHECK code fail: wait cut 32 t over a margin of 20 (+32 above floor); uncuttable: action 236 t (Woodcutting chance timers 147 t, 89 t with no named cause); combat 60 t (combat hit rolls 60 t)');
    // Without the bot waits the same luck passes the code check.
    const lucky = phaseWaste(new Map([...stats, ['wait', stat({ commands: 0 })]]), new Map());
    expect(readyCheckLine(lucky)).toStartWith('READY_CHECK code pass; uncuttable: action 236 t');
    // Action-delay ticks (engineGaps) are named apart from the chance timers.
    const delayed = phaseWaste(new Map([...stats, ['action', stat({ ticks: 130, floor: 100, timer: 30, timerBy: new Map([['Woodcutting', 20], ['action delay', 10]]) })]]), new Map());
    expect(delayed.find(w => w.p === 'action')!.uncutCause).toBe('Woodcutting chance timers 20 t, action delays 10 t');
});

test('the shared sum takes the mean of the bench seeds and of the runs, times the boards open at the row', () => {
    // Idle ticks with no command are bot waits: a wait phase with a floor of 0.
    const idle = (n: number, label: string, kind: 'bench' | 'live', run: string): Attempt =>
        ({ label, kind, run, spans: [measureSpan(record(Array.from({ length: n }, () => ({}))), 0, n, info)] });
    const a = [idle(4, 'bench s7', 'bench', 'bench'), idle(8, 'bench s8', 'bench', 'bench'), idle(12, 'live IronKilt', 'live', 'live IronKilt')];
    const reports = measureReport('r', a, () => {});
    const waits = reports.map(r => phaseWaste(r.stats, bestSeen(reports)).find(w => w.p === 'wait')?.n ?? 0);
    expect(waits[0]).toBeGreaterThan(0);
    const lines: string[] = [];
    const parts = sharedReport([{ row: 'r', openBoards: 21, reports }, { row: 'unplayed', openBoards: 20, reports: [] }],
        [{ cause: 'wait offline (a relog)', row: 'r', run: 'live IronKilt', count: 2 }, { cause: 'route-service timeout', row: 'gone', run: 'bench', count: 1 }], l => lines.push(l));
    const expected = ((waits[0]! + waits[1]!) / 2 + waits[2]!) / 2;
    const wait = parts.find(p => p.phase === 'wait')!;
    expect(wait.ticks).toBeCloseTo(expected);
    expect(wait.boardTicks).toBeCloseTo(expected * 21);
    expect(wait.codeCut).toBeCloseTo(expected);
    expect(wait.codeCutBoardTicks).toBeCloseTo(expected * 21);
    expect(lines.some(l => l.includes('1 of 2 row(s) measured; runs: bench 1 row(s), live IronKilt 1 row(s)'))).toBe(true);
    expect(lines.some(l => l.startsWith('SHARED 1 bot waits between commands (wait): '))).toBe(true);
    expect(lines.find(l => l.startsWith('CAUSE wait offline'))).toContain('252 board-t of relogs');
    expect(lines.find(l => l.startsWith('CAUSE route-service timeout'))).toContain('1 in rows outside the order');
});

test('a door op, a server message and a respawn are effects of the world, not bot waits; a failure message is not', () => {
    const door: [number, number, number][] = [[1530, 3202, 3200]], open: [number, number, number][] = [[1531, 3202, 3200]];
    const states: S[] = [
        { x: 3200, locs: door }, { x: 3201, locs: door }, { x: 3201, locs: door },          // t1-3: walk, arrive
        { x: 3201, locs: open },                                                              // t4: the door opens
        { x: 3203, locs: open }, { x: 3203, locs: open, msgs: ['You buy a pint.'] },          // t5 walk, t6 a server message
        { x: 3203, locs: open, msgs: ["I can't reach that!"] },                              // t7 a failure message
        { x: 3203, locs: open }, { x: 3203, locs: open }, { x: 3203, locs: open, npcs: [7] }, // t8-9 no wizard; t10 it respawns
        { x: 3203, locs: open, npcs: [7] },
    ];
    const cmd = (t: number, i: number, a: any) => [{ k: 'a', t, i, a }, { k: 'r', t, i, r: { success: true } }];
    const lines = record(states, [
        ...cmd(0, 0, { type: 'walkTo', x: 3201, z: 3200 }), ...cmd(3, 1, { type: 'interactLoc', locId: 1530, x: 3202, z: 3200 }),
        ...cmd(4, 2, { type: 'walkTo', x: 3203, z: 3200 }), ...cmd(10, 3, { type: 'interactNpc', npcIndex: 7, optionIndex: 2 }),
    ]);
    expect(commandTarget({ type: 'interactNpc', npcIndex: 7 })).toEqual({ npc: 7 });
    expect(commandTarget({ type: 'pickupItem', itemId: 557, x: 1, z: 2 })).toEqual({ item: '557@1,2' });
    const span = measureSpan(lines, 0, 11, info);
    const at = (t: number) => span.ticks.find(k => k.t === t)!;
    expect([at(4).world, at(4).phase, at(4).idle]).toEqual(['loc', 'travel', undefined]);
    expect([at(6).world, at(6).idle]).toEqual(['message', undefined]);
    // The failure message is no effect: t7 stays idle, and with t8-9 it waits for the wizard that respawns at t10.
    expect([at(7).world, at(7).idle, at(8).idle, at(9).idle, at(10).idle]).toEqual([undefined, 'respawn', 'respawn', 'respawn', 'botWait']);
    const st = phaseStats([span]).get('wait')!;
    expect([st.botWait, st.respawn]).toEqual([2, 3]);
});

// Route chain 50278698592 seed 8, tourist-trap t4977-4998: every chicken of the pen was dead. The bot stood until one
// respawned, walked toward it, and attacked it 2 ticks later.
test('a respawn wait that a walk toward the new target ends is a wait on the world', () => {
    const states: S[] = [
        { x: 3200 }, { x: 3201 }, { x: 3201 }, { x: 3201 }, { x: 3201 }, // t2 arrive; t3-5 no chicken
        ...[3201, 3202, 3203, 3203].map(x => ({ x, named: [['Chicken', 3205, 3200]] as [string, number, number][] })), // t6 one respawns 4 tiles off
    ];
    const cmd = (t: number, i: number, a: any) => [{ k: 'a', t, i, a }, { k: 'r', t, i, r: { success: true } }];
    // In the other run the chicken is first seen 12 tiles off, after the walk: the walk brought it into view.
    const far = states.map((s, i) => (i === 5 ? { x: 3201 } : s.named ? { ...s, named: [['Chicken', 3214, 3200]] as [string, number, number][] } : s));
    const lines = (later: boolean) => record(later ? far : states, [
        ...cmd(1, 0, { type: 'walkTo', x: 3201, z: 3200 }),
        ...cmd(6, 1, { type: 'walkTo', x: 3203, z: 3200 }), ...cmd(8, 2, { type: 'interactNpc', npcIndex: 900, optionIndex: 2 }),
    ]);
    const idle = (later: boolean) => measureSpan(lines(later), 1, 9, info).ticks.filter(k => k.t >= 3 && k.t <= 6).map(k => k.idle);
    expect(idle(false)).toEqual(['respawn', 'respawn', 'respawn', 'botWait']);
    expect(idle(true)).toEqual(['botWait', 'botWait', 'botWait', 'botWait']);
});

test('bot waits inside a server script are not bot waits; an idle that the bot ends is', () => {
    // fight-arena seed 7 in short: the bot uses the key (t1) and stands still t2-10 (longer than a server timer); the
    // script teleports the player (t11), holds it (t12) and forcemoves it (t13-14); t15 is a server message; then the
    // bot idles t16-18 and walks (sent t18, moves t19). A prayer flick (t5) is no command here.
    const still = (n: number, x: number): S[] => Array.from({ length: n }, () => ({ x }));
    const states: S[] = [
        { x: 3200, anim: 1 }, ...still(9, 3200), { x: 3220 }, { x: 3220 }, { x: 3221 }, { x: 3222 },
        { x: 3222, msgs: ['Ogres attack!'] }, ...still(3, 3222), { x: 3224 },
    ];
    const cmd = (t: number, i: number, a: any) => [{ k: 'a', t, i, a }, { k: 'r', t, i, r: { success: true } }];
    const lines = record(states, [
        ...cmd(0, 0, { type: 'useItemOnLoc', locId: 80, x: 3200, z: 3201 }), ...cmd(5, 1, { type: 'togglePrayer', prayerIndex: 14 }),
        ...cmd(18, 2, { type: 'walkTo', x: 3224, z: 3200 }),
    ]);
    const span = measureSpan(lines, 0, 19, info);
    const at = (t: number) => span.ticks.find(k => k.t === t)!.idle ?? '';
    // The flick acts on nothing: the wait after it (t6-10) is still the script's.
    expect([2, 5, 6, 12, 16, 18].map(at)).toEqual(['script', 'script', 'script', 'script', 'botWait', 'botWait']);
    const st = phaseStats([span]).get('wait')!;
    expect([st.script, st.botWait]).toEqual([10, 3]);
    expect(phaseWaste(phaseStats([span]), new Map()).find(w => w.p === 'wait')!.uncutCause).toBe('server script waits 10 t');
});

test('1-2 tick bot waits inside the action delay and on arrival are engine time; a longer idle is a bot wait', () => {
    const cmd = (t: number, i: number, a: any) => [{ k: 'a', t, i, a }, { k: 'r', t, i, r: { success: true } }];
    const tree = { type: 'interactLoc', locId: 1276, x: 3086, z: 3244 };
    // fm-30-unlock seed 9 t893-902 in short: the bot walks to the tree (t1-2), arrives (t2), waits a tick (t3), and
    // swings (t4, t6, t8) with a tick between, clicking the tree and flicking prayer on each gap tick.
    const chop: S[] = [{ x: 3200 }, { x: 3201 }, { x: 3201 }, { x: 3201, anim: 875 }, { x: 3201 }, { x: 3201, anim: 875 }, { x: 3201 }, { x: 3201, anim: 875 }];
    const chopLines = record(chop, [
        ...cmd(0, 0, tree), ...cmd(3, 1, tree), ...cmd(3, 2, { type: 'togglePrayer', prayerIndex: 14 }), ...cmd(5, 3, tree), ...cmd(7, 4, tree),
    ]);
    const c = measureSpan(chopLines, 0, 8, info);
    const at = (s: typeof c, t: number) => { const k = s.ticks.find(x => x.t === t)!; return `${k.idle ?? ''}${k.engine ? ' engine' : ''}`; };
    expect([3, 5, 7].map(t => at(c, t))).toEqual(['timer engine', 'timer engine', 'timer engine']);
    expect(phaseStats([c]).get('action')!.timerBy.get('action delay')).toBe(3);
    // wc-3t-draynor seed 7 t2451-2459 in short: a fire lights (XP, t2), the bot waits a tick (t3), walks to the tree
    // (t4) and swings (t5). Then it idles 4 ticks (t6-9) before its next click: a bot wait.
    const fire: S[] = [{ x: 3093 }, { x: 3093, mining: 40 }, { x: 3093, mining: 40 }, { x: 3091, mining: 40 }, { x: 3091, mining: 40, anim: 875 },
        ...Array.from({ length: 4 }, () => ({ x: 3091, mining: 40 })), { x: 3091, mining: 40, anim: 875 }];
    const fireLines = record(fire, [...cmd(0, 0, { type: 'useItemOnItem', slot: 1 }), ...cmd(3, 1, tree), ...cmd(9, 2, tree)]);
    const f = measureSpan(fireLines, 0, 10, info);
    expect([3, 6, 9].map(t => at(f, t))).toEqual(['timer engine', 'botWait', 'botWait']);
});

test('bot waits while Sir Vyvin blocks both cupboard stand tiles are quest rule waits (route chain 50250737461 seed 8)', () => {
    // Ticks 10354-10364 of the knights-sword row: the player waits on 2981,3334 on level 2; Sir Vyvin's tiles as recorded.
    const vyvin: [number, number][] = [[2984, 3334], [2984, 3334], [2984, 3334], [2984, 3334], [2984, 3334], [2984, 3334], [2984, 3335], [2985, 3335], [2985, 3335], [2984, 3335], [2983, 3335]];
    // The walk to 2981,3334 lands at the first of these ticks.
    const room = (named: boolean): S[] => [{ x: 2983, z: 3334, level: 2 }, ...vyvin.map(([x, z]) => ({ x: 2981, z: 3334, level: 2, ...(named ? { named: [['Sir Vyvin', x, z]] as [string, number, number][] } : {}) }))];
    const span = (named: boolean) => measureSpan(record(room(named), [{ k: 'a', t: 1, i: 0, a: { type: 'walkTo' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]), 1, 12, info);
    // At 2983,3335 he stands 2 tiles from the east stand tile: that tick is the bot's.
    expect(span(true).ticks.map(k => k.idle)).toEqual([undefined, ...Array(9).fill('rule'), 'botWait']);
    expect(span(false).ticks.map(k => k.idle)).toEqual([undefined, ...Array(10).fill('botWait')]);
    const stat = phaseStats([span(true)]).get('wait')!;
    expect([stat.rule, stat.botWait, [...stat.ruleBy.keys()]]).toEqual([9, 1, ['quest_squire.rs2:212 Sir Vyvin within 1 tile of both cupboard stands']]);
    // READY_CHECK names the rule of the uncut ticks.
    const out: string[] = [];
    measureReport('r', [{ label: 'live A', kind: 'live', spans: [span(true)] }], l => out.push(l));
    expect(out.find(l => l.trim().startsWith('READY_CHECK'))).toContain('quest rule waits 9 t (quest_squire.rs2:212 Sir Vyvin within 1 tile of both cupboard stands 9)');
});

test('a witch-garden walk is a rule wait only above the earliest arrival the witch allows (route chain 50250737461 seed 9)', () => {
    // Ticks 8262-8290 of the witchs-house row: the player waits on 2921,3466 (hedge cover) for 17 t, then runs to the shed
    // door at 2934,3463. The witch's x as recorded; she is out of view from 8286.
    const p: [number, number][] = [[2918, 3466], [2920, 3466], ...Array(18).fill([2921, 3466]), [2923, 3466], [2925, 3466], [2927, 3466], [2929, 3466], [2931, 3466], [2933, 3466], [2933, 3464], [2933, 3463], [2934, 3463]];
    const w = [2923, 2924, 2925, 2926, 2927, 2928, 2929, 2930, 2929, 2928, 2927, 2926, 2925, 2924, 2923, 2922, 2921, 2920, 2919, 2918, 2917, 2916, 2915, 2914];
    const states: S[] = [{ x: 2916, z: 3466 }, ...p.map(([x, z], i) => ({ x, z, ...(w[i] !== undefined ? { named: [['Nora T. Hagg', w[i]!, 3463]] as [string, number, number][] } : {}) }))];
    // The bot's commands as recorded (tick 8262 is tick 2 here): walks at 8261, 8281, 8283, 8285 and 8287, the shed key at 8289.
    const sent = [[1, 'walkTo'], [21, 'walkTo'], [23, 'walkTo'], [25, 'walkTo'], [27, 'walkTo'], [29, 'useItemOnLoc']].flatMap(([t, type], i) => [{ k: 'a', t, i, a: { type } }, { k: 'r', t, i, r: { success: true } }]);
    const span = measureSpan(record(states, sent), 1, states.length, info);
    // The same path with the witch at her recorded tiles: 2922 at 8265, 2924 at 8267 and 2926 at 8268 behind her, the
    // hedge at 2928 until she is back at 2926 (8273), then the run: the shed door at 8277, 13 t before 8290.
    const rule = span.ticks.filter(k => k.idle === 'rule').length, bot = span.ticks.filter(k => k.idle === 'botWait').length;
    expect([rule, bot]).toEqual([4, 13]);
});

test('earliestArrival walks 2 tiles a tick and waits where it is not caught', () => {
    const path = [0, 1, 2, 3, 4].map(x => ({ x, z: 0 }));
    expect(earliestArrival(path, 0, 50, () => false)).toBe(2);
    // Tile 2 is caught until tick 6: a run from 0 lands on it, so the player goes 1, 3, 4.
    expect(earliestArrival(path, 0, 50, (t, k) => t.x === 2 && k < 6)).toBe(3);
    // Tiles 1-3 caught until tick 6: 0 at ticks 1-5, then 2 at 6, 4 at 7.
    expect(earliestArrival(path, 0, 50, (t, k) => t.x >= 1 && t.x <= 3 && k < 6)).toBe(7);
});

test('ticks after a state with player.delayed are server script waits; with no delayed field the measure is as before', () => {
    // fight-arena seed 7 t1894-1907 in short: the bot continues General Khazard's dialog (t1), ogre_attack_justin holds
    // the player still with p_delay for 12 ticks (state delayed at t2-t12), and the bot walks on at t14.
    const states = (delayed: boolean): S[] => [{ dialog: 'Quick, help him!', delayed: delayed ? false : undefined },
        ...Array.from({ length: 12 }, (_, i) => ({ delayed: delayed ? i < 11 : undefined })), { delayed: delayed ? false : undefined }, { x: 3201 }];
    const extra = [{ k: 'a', t: 14, i: 0, a: { type: 'walkTo', x: 3201, z: 3200 } }, { k: 'r', t: 14, i: 0, r: { success: true } }];
    const kinds = (delayed: boolean) => measureSpan(record(states(delayed), extra), 0, 15, info).ticks.filter(k => k.t >= 2 && k.t <= 14).map(k => k.idle);
    expect(kinds(true)).toEqual(['botWait', ...Array(11).fill('script'), 'botWait']);
    expect(kinds(false)).toEqual(Array(13).fill('botWait'));
});

test('a diagonal step at a witch garden corner goes round it (route chain 50256421439 seed 7, t793-794)', () => {
    // The hedge blocks the diagonal: 2901,3461 -> 2902,3460 walks through 2901,3460.
    expect(stepsBetween({ x: 2901, z: 3461 }, { x: 2902, z: 3460 })).toEqual([{ x: 2901, z: 3460 }, { x: 2902, z: 3460 }]);
    // Off the corridor a diagonal step stays 1 tile.
    expect(stepsBetween({ x: 2950, z: 3400 }, { x: 2951, z: 3401 })).toEqual([{ x: 2951, z: 3401 }]);
    expect(stepsBetween({ x: 2904, z: 3460 }, { x: 2906, z: 3460 })).toEqual([{ x: 2905, z: 3460 }, { x: 2906, z: 3460 }]);
});

test("bot waits while the Monkey's Aunt catches each tile beside the Monkey Child are quest rule waits (route chain 50261125121 seed 7)", () => {
    // Ticks 23315-23322 of the monkey-madness row: the player waits on 2746,2800 outside her garden, the tiles as recorded.
    const aunt: [number, number][] = [[2742, 2794], [2742, 2794], [2742, 2794], [2742, 2794], [2742, 2794], [2743, 2793], [2743, 2792], [2743, 2792]];
    const child: [number, number][] = [[2744, 2795], [2743, 2795], [2743, 2795], [2743, 2795], [2743, 2795], [2743, 2795], [2743, 2795], [2743, 2794]];
    // Tick 23240 of the same row: she is south of her garden (2741,2786) and the child is in it, so the talk is safe.
    const away: S = { x: 2746, z: 2800, named: [["The Monkey's Aunt", 2741, 2786], ['Monkey Child', 2745, 2795]] };
    const wait = (greegree: boolean): S[] => [{ x: 2746, z: 2802 }, ...aunt.map(([x, z], i) => ({ x: 2746, z: 2800, greegree, named: [["The Monkey's Aunt", x, z], ['Monkey Child', child[i]![0], child[i]![1]]] as [string, number, number][] })), away];
    const span = (greegree: boolean) => measureSpan(record(wait(greegree), [{ k: 'a', t: 1, i: 0, a: { type: 'walkTo' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]), 1, 11, info);
    // The walk lands on the first tick (a move); the 7 ticks after it are rule waits.
    expect(span(false).ticks.map(k => k.idle)).toEqual([undefined, ...Array(7).fill('rule'), 'botWait']);
    // A worn greegree turns her check off.
    expect(span(true).ticks.map(k => k.idle)).toEqual([undefined, ...Array(8).fill('botWait')]);
    const stat = phaseStats([span(false)]).get('wait')!;
    expect([stat.rule, stat.botWait, [...stat.ruleBy.keys()]]).toEqual([7, 1, ["mm_monkeys_aunt.rs2:5-29 the Monkey's Aunt within 5 tiles of each tile beside the Monkey Child"]]);
});

test('a quiet stretch split by a server message is still the script wait of the teleport at its end (route chain 50373523891 seed 7)', () => {
    // The hangar op at tick 1, still ticks with a message at tick 8, and the teleport at tick 12. No command after the op.
    const at: S = { x: 2394, z: 9884 };
    const states: S[] = [{ x: 2393, z: 9885 }, at, at, at, at, at, at, { ...at, msgs: ['sound...'] }, at, at, at, { x: 2585, z: 4516 }];
    const span = measureSpan(record(states, [{ k: 'a', t: 1, i: 0, a: { type: 'interactLoc' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]), 1, 12, info);
    expect(span.ticks.filter(k => k.idle === 'botWait').map(k => k.t)).toEqual([]);
    // Ticks 3-7 come before the message: the script's, not the bot's.
    expect(span.ticks.filter(k => k.idle === 'script').map(k => k.t)).toEqual([3, 4, 5, 6, 7]);
});

test('bot waits before the sigil shakes are rule waits (route chain 50373523891 seed 8 t25058-25066)', () => {
    // The sigil op, 12 still ticks, then the shake message on the last tick.
    const still: S[] = Array.from({ length: 12 }, () => ({ x: 2805, z: 2762 }));
    const lines = record([...still, { x: 2805, z: 2762, msgs: ['The 10th squad sigil begins to shake violently!'] }],
        [{ k: 'a', t: 1, i: 0, a: { type: 'useInventoryItem' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]);
    const span = measureSpan(lines, 1, 13, info);
    // Ticks 2-3 are the bot's own; ticks 4-12 (the 9 before the message at 13) are the timer.
    expect(span.ticks.filter(k => k.idle === 'rule').map(k => k.t)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(span.ticks.filter(k => k.idle === 'rule').every(k => k.rule === SIGIL_RULE)).toBe(true);
});

test('bot waits on the zoo cage call tile with no minder in sight are rule waits (route chain 50374340598 seed 8)', () => {
    const minder = (x: number, z: number): S => ({ x: 2601, z: 3276, named: [['Monkey Minder', x, z]] });
    const lines = record([{ x: 2601, z: 3277 }, minder(2603, 3275), minder(2604, 3275), minder(2606, 3276), minder(2602, 3274), minder(2602, 3274)],
        [{ k: 'a', t: 1, i: 0, a: { type: 'walkTo' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]);
    const span = measureSpan(lines, 1, 6, info);
    // Ticks 3-4 have the minder out of sight; tick 5 has him south of the gate, so that wait is the bot's own.
    expect(span.ticks.map(k => k.idle)).toEqual([undefined, 'rule', 'rule', 'botWait', 'botWait']);
    expect(span.ticks.find(k => k.idle === 'rule')!.rule).toBe(MINDER_RULE);
});

test('the Marim jail cell waits up to the patrol window are rule waits; the bot owns the ticks after it', () => {
    // monkey-madness, route chain 50295358473 seed 8 t22914-22918: Trefaji stands at the lane top (SW 2772,2801), Aberab
    // rests (2765,2803); at t22917 Trefaji steps west down the column (2771,2801) and the bot leaves the cell on the next
    // state. The bot toggles prayer each tick: a flick acts on nothing, so the cell ticks are bot waits.
    const cell = (z: number, trefaji: number): S => ({ x: 2771, z, named: [['Trefaji', trefaji, 2801], ['Aberab', 2765, 2803]] });
    const states: S[] = [cell(2794, 2772), cell(2794, 2772), cell(2794, 2772), cell(2794, 2771), cell(2795, 2770), cell(2795, 2770), cell(2795, 2770)];
    const prayer = [2, 3, 4, 5, 6].map((t, i) => [{ k: 'a', t, i, a: { type: 'togglePrayer' } }, { k: 'r', t, i, r: { success: true } }]).flat();
    const kinds = (leave: boolean) => {
        const span = measureSpan(record(states.map((s, i) => (!leave && i >= 4 ? { ...s, z: 2794 } : s)), [...prayer, ...(leave ? [{ k: 'a', t: 4, i: 9, a: { type: 'interactLoc', x: 2771, z: 2795 } }, { k: 'r', t: 4, i: 9, r: { success: true } }] : [])]), 1, 7, info);
        return span.ticks.map(k => `${k.t}:${k.idle ?? '-'}`);
    };
    // Ticks 2-4 wait for the window (open on 4); the bot leaves on 5.
    expect(kinds(true).slice(0, 4)).toEqual(['2:rule', '3:rule', '4:rule', '5:-']);
    // The bot misses the window: tick 5 on is its own waste.
    expect(kinds(false).slice(0, 4)).toEqual(['2:rule', '3:rule', '4:rule', '5:botWait']);
});

test('the toy timer after the bananas and the aunt in her garden are rule waits, also for ticks with prayer flicks alone', () => {
    // monkey-madness, route chain 50295358473 seed 8: the bot gives the bananas at t24229 (2743,2794); it waits by the
    // child for the toy timer, then at 2746,2800 while the aunt stands in her garden (t24299 on, 2741-2743,2792-2794).
    // It flicks prayer each tick.
    const child: [string, number, number] = ['Monkey Child', 2742, 2794];
    const give: S = { x: 2743, z: 2794, dialog: 'You give the monkey child your bananas.', named: [child, ["The Monkey's Aunt", 2743, 2787]] };
    const byChild: S = { x: 2743, z: 2793, named: [child, ["The Monkey's Aunt", 2733, 2792]] };
    const outside = (ax: number, az: number): S => ({ x: 2746, z: 2800, named: [child, ["The Monkey's Aunt", ax, az]] });
    // Tick 2 opens the page and tick 3 closes it; ticks 4-101 wait on the timer (it ends on tick 102); the bot walks
    // out (sent on 101); ticks 103-104 wait for the aunt; on tick 105 she is home.
    const states: S[] = [byChild, give, ...Array.from({ length: 99 }, () => byChild), outside(2742, 2794), outside(2742, 2794), outside(2743, 2792), outside(2733, 2792)];
    const flicks = states.map((_, t) => [{ k: 'a', t, i: t, a: { type: 'togglePrayer' } }, { k: 'r', t, i: t, r: { success: true } }]).flat();
    const walk = [{ k: 'a', t: 101, i: 999, a: { type: 'walkTo', x: 2746, z: 2800 } }, { k: 'r', t: 101, i: 999, r: { success: true } }];
    const span = measureSpan(record(states, [...flicks, ...walk]), 1, 105, info);
    const rule = (t: number) => { const k = span.ticks.find(k => k.t === t)!; return k.idle === 'rule' ? k.rule!.split(' ')[0] : k.idle ?? '-'; };
    expect([4, 50, 101, 103, 104, 105].map(rule)).toEqual(['mm_monkey_child.rs2:142', 'mm_monkey_child.rs2:142', 'mm_monkey_child.rs2:142', 'mm_monkeys_aunt.rs2:5-29', 'mm_monkeys_aunt.rs2:5-29', 'botWait']);
});

test('Big Chompy Bird Hunting: waits beside a placed toad and before Rantz misses are rule waits (route chain 50378174471 seed 8)', () => {
    // Ticks 4131-4173 of the qp-mid-skilling row: three toads at 2633,2968-2969 and 2634,2968, the player on 2633,2968; a
    // chompy lands at 2624,2963 in tick 4148 and Rantz's miss message comes 25 ticks later.
    const toads: [string, number, number][] = [['Bloated Toad', 2633, 2968], ['Bloated Toad', 2633, 2969], ['Bloated Toad', 2634, 2968], ['Rantz', 2630, 2981]];
    const chompy: [string, number, number] = ['Chompy bird', 2624, 2963];
    // Tick 2: the toad leaves the pack (the effect of the command).
    const states: S[] = [
        { x: 2633, z: 2968, inv: 1 },
        ...Array.from({ length: 5 }, (): S => ({ x: 2633, z: 2968, named: toads })),
        ...Array.from({ length: 6 }, (): S => ({ x: 2633, z: 2968, named: [...toads, chompy] })),
        { x: 2633, z: 2968, named: [...toads, chompy], msgs: ['Rantz keeps missing the chompy bird...'] },
        { x: 2633, z: 2968, named: [...toads, chompy] },
    ];
    const span = measureSpan(record(states, [{ k: 'a', t: 1, i: 0, a: { type: 'useInventoryItem' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]), 1, states.length, info);
    const rule = (t: number) => { const k = span.ticks.find(k => k.t === t)!; return k.idle === 'rule' ? k.rule!.split(' ')[0] : k.idle ?? '-'; };
    // Ticks 3-6: toads, no chompy (the rolls). Ticks 7-12: the chompy is in view, Rantz has not shot yet. Tick 13: his
    // message (a world effect). Tick 14: a wait after the shot is the bot's.
    expect([3, 6, 7, 12, 13, 14].map(rule)).toEqual(['bloated_toad.rs2:89-117', 'bloated_toad.rs2:89-117', 'chompy_bird.rs2:12,221-253', 'chompy_bird.rs2:12,221-253', '-', 'botWait']);
    // With no miss message (the player has the bow), a chompy in view is the bot's to kill: its waits stay bot waits.
    const own = measureSpan(record(states.slice(0, 12), [{ k: 'a', t: 1, i: 0, a: { type: 'useInventoryItem' } }, { k: 'r', t: 1, i: 0, r: { success: true } }]), 1, 12, info);
    expect(own.ticks.filter(k => k.t >= 7).map(k => k.idle)).toEqual(Array(6).fill('botWait'));
});
