import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function runPrinceAtCombat75(
    prayerGuard: '0' | '1',
    interruptions = 0,
    opts?: { initialBeers?: number; coins?: number; combatLevel?: number; attackLevel?: number; canTeleport?: boolean; from?: number; keliOutside?: boolean; keliGone?: boolean },
) {
    const root = resolve(import.meta.dir, '../..');
    const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
    const script = pathToFileURL(resolve(root, 'scripts/generated/quest-prince.ts')).href;
    const initialBeers = opts?.initialBeers ?? 3 + interruptions;
    const initialCoins = opts?.coins ?? 0;
    const combatLevel = opts?.combatLevel ?? 75;
    const attackLevel = opts?.attackLevel ?? 43;
    const canTeleport = opts?.canTeleport ?? true;
    const fromStage = opts?.from ?? 0;
    const code = `import { mock } from 'bun:test';
    const events = [];
    let wx = 3128, wz = 3247, doorOpen = true, activeMelee = false, dlgOpen = false, lastNpc = '', pubDoorShut = true;
    const counts = { 1759: 3, 1765: 1, 1013: 1, 954: 1, 1761: 1, 2349: 1, 1917: ${initialBeers}, 995: ${initialCoins}, 2421: 0, 2423: 0, ${fromStage >= 30 ? '2418: 1, 2419: 1, 2424: 1' : '2418: 0, 2419: 0, 2424: 0'} };
    let interrupted = ${interruptions};
    const npcs = [
        { index: 1, name: 'Lady Keli', x: 3128, z: 3244, distance: 1, reachable: true },
        { index: 2, name: 'Joe', x: 3123, z: 3245, distance: 1, reachable: true },
        { index: 3, name: 'Prince Ali', x: 3123, z: 3242, distance: 1, reachable: true },
        { index: 4, name: 'Leela', x: 3113, z: 3263, distance: 1, reachable: true },
    ];
    const q = {
        stats: { retries: 0 },
        s: {
            onTick: (cb) => { cb(); return () => {}; },
            direct: async (a) => {
                events.push(a);
                if (a.type === 'togglePrayer' && a.prayerIndex === 14) activeMelee = !activeMelee;
                return { success: true };
            },
            sdk: {
                getSkill: (name) => name === 'Attack' ? ({ baseLevel: ${attackLevel}, level: ${attackLevel} }) : ({ baseLevel: 43, level: 43 }),
                getDialog: () => null,
            },
        },
        msgCount: () => 1,
        canCast: () => ${canTeleport},
        prayerGuardOn: () => ${JSON.stringify(prayerGuard !== '0')},
        protectPrayer: () => ({ release() {} }),
        holdPrayer: () => ({ release() {} }),
        st: () => ({
            player: { combatLevel: ${combatLevel}, worldX: wx, worldZ: wz },
            prayers: { prayerPoints: 43, activePrayers: { 14: activeMelee } },
            nearbyNpcs: npcs,
            opFeedback: {},
            recentDialogs: [],
            gameMessages: [],
        }),
        pos: () => ({ worldX: wx, worldZ: wz, level: 0 }),
        T: () => 0,
        cheb: (tx, tz) => Math.max(Math.abs(wx - tx), Math.abs(wz - tz)),
        has: (id) => (counts[id] ?? 0) > 0,
        cnt: (id) => counts[id] ?? 0,
        sawText: () => true,
        dialogOpen: () => dlgOpen,
        planFor: () => undefined,
        milestone: () => {},
        stageFrom: (env) => Number(process.env[env] ?? ${fromStage}),
        guard: async () => {},
        waitTicks: async () => {},
        waitUntil: async () => true,
        converse: async () => {
            if (lastNpc === 'Lady Keli') counts[2423] = 1;
            if (lastNpc === 'Leela') counts[2418] = 1;
            if (lastNpc === 'Joe') counts[1917] -= 2;
            dlgOpen = false;
        },
        teleport: async (_label, _comp, tx, tz) => { wx = tx; wz = tz; },
        walk: async (label, pts) => {
            events.push({ type: 'walk', label, pts });
            const p = pts[pts.length - 1];
            if (p) { wx = p.x; wz = p.z; }
        },
        shutAt: (dx, dz) => dx === 3053 && dz === 3259 && pubDoorShut ? { id: 1531, x: dx, z: dz } : null,
        openDoor: async (label, dx, dz) => {
            events.push({ type: 'openDoor', label, x: dx, z: dz });
            if (dx === 3128 && dz === 3246) doorOpen = !doorOpen;
            if (dx === 3053 && dz === 3259) pubDoorShut = false;
        },
        findLoc: (pred) => {
            const gate = { id: 2882, name: 'Border gate', x: 3268, z: 3227, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] };
            if (pred(gate)) return gate;
            if (!doorOpen) return null;
            const door = { id: 1536, name: 'Door', x: 3128, z: 3246, optionsWithIndex: [{ text: 'Close', opIndex: 1 }] };
            return pred(door) ? door : null;
        },
        opLoc: async (loc, op) => {
            events.push({ type: 'opLoc', loc, op });
            if (loc?.x === 3128 && loc?.z === 3246) doorOpen = false;
            if (loc?.x === 3268 && loc?.z === 3227) wx = 3268;
        },
        opIndex: () => 1,
        npc: (re) => npcs.find((n) => re.test(n.name) && !(n.index === 1 && (${opts?.keliGone ?? false} || counts[954] === 0))) ?? null,
        talkTo: async (n) => { lastNpc = n?.name ?? ''; if (n) { wx = n.x; wz = n.z; } dlgOpen = true; return { success: true }; },
        useOnNpc: async (item, n) => {
            lastNpc = n?.name ?? '';
            if (item === 954) { events.push({ type: 'rope' }); counts[954] = 0; if (${opts?.keliOutside ?? false}) { wx = 3132; wz = 3242; doorOpen = false; } }
            if (item === 1917) {
                events.push({ type: 'offer', beers: counts[1917], doorOpen });
                const hit = interrupted-- > 0;
                counts[1917]--;
                doorOpen = hit;
                dlgOpen = !hit;
            }
            return { success: true };
        },
        useOnLoc: async (item) => { if (item === 2418) { wx = 3123; wz = 3243; } return { success: true }; },
        useOnItem: async () => { counts[2419] = 1; },
        attackNpc: async () => {},
        step: async (label, fn) => {
            if (label === 'dye wig') counts[2419] = 1;
            if (label === 'cell door') { events.push({ type: 'cell door', wx, wz, doorOpen }); wx = 3123; wz = 3243; }
            await fn();
        },
        talk: async (label, _re, _pats, _ok, _home, _maxTicks, _stopOpen, plan) => {
            events.push({ type: 'talk', label, doorOpen, wx, wz, plan });
            if (label === 'keli') counts[2423] = 1;
            if (label === 'ned') counts[2421] = 1;
            if (label === 'aggie') counts[2424] = 1;
            if (label === 'rusty anchor beer') { counts[995] -= 2; counts[1917]++; }
            if (label === 'osman 2') counts[2423] = 0;
            if (label === 'leela') counts[2418] = 1;
            if (label === 'joe') counts[1917] = 0;
            if (label === 'prince') counts[1013] = 0;
        },
        end: async (ok, msg) => {
            console.log('PRINCE_RESULT ' + JSON.stringify({ ok, msg, events }));
            process.exit(0);
        },
        fail: async (msg) => {
            console.log('PRINCE_FAIL ' + msg);
            process.exit(2);
        },
    };
    mock.module(${JSON.stringify(library)}, () => ({ openQuest: async () => q }));
    await import(${JSON.stringify(script)});`;
    const res = Bun.spawnSync(['bun', '-e', code], {
        cwd: root,
        env: { ...process.env, PRAYER_GUARD: prayerGuard },
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
        timeout: 10000,
    });
    const out = res.stdout.toString();
    const err = res.stderr.toString();
    const json = out.match(/^PRINCE_RESULT (.*)$/m)?.[1];
    if (!json) throw Error(err + out);
    return { code: res.exitCode, ...(JSON.parse(json) as { ok: boolean; msg: string; events: any[] }) };
}

test('Joe gets a fresh set from the pub if the first beer was lost to an interruption', () => {
    const run = runPrinceAtCombat75('1', 1, { initialBeers: 3, attackLevel: 99, coins: 2, canTeleport: true });
    expect(run.ok).toBe(true);
    expect(run.events.filter(e => e.type === 'offer').map(e => e.beers)).toEqual([3, 3]);
    expect(run.events.filter(e => e.label === 'rusty anchor beer')).toHaveLength(1);
    expect(run.events.some(e => e.label === 'rusty anchor door out')).toBe(true);
});

test('Joe gets three beers in one conversation after two interrupted offers', () => {
    const run = runPrinceAtCombat75('1', 2);
    expect(run.ok).toBe(true);
    expect(run.events.filter(e => e.type === 'offer')).toEqual([5, 4, 3].map(beers => ({ type: 'offer', beers, doorOpen: false })));
});

test('quest-prince buys 3 beers at Rusty Anchor Inn after Aggie when starting without beers', () => {
    const run = runPrinceAtCombat75('1', 0, { initialBeers: 0, coins: 20, combatLevel: 75, attackLevel: 99, canTeleport: true });
    expect(run.ok).toBe(true);
    const buys = run.events.filter(e => e.type === 'talk' && e.label === 'rusty anchor beer');
    expect(buys.length).toBe(3);
    expect(buys[0]?.plan).toEqual([2461, 'R', 'R', 'R', 'R']);
    // With Lumbridge Teleport available, exits directly by teleport without opening pub door.
    expect(run.events.some(e => e.type === 'openDoor' && e.label === 'rusty anchor door out')).toBe(false);
    // Low-combat account without teleport buys 5 beers and opens the pub door on foot.
    const low = runPrinceAtCombat75('1', 0, { initialBeers: 0, coins: 20, combatLevel: 20, attackLevel: 20, canTeleport: false });
    expect(low.ok).toBe(true);
    expect(low.events.filter(e => e.type === 'talk' && e.label === 'rusty anchor beer').length).toBe(5);
    expect(low.events.some(e => e.type === 'openDoor' && e.label === 'rusty anchor door out')).toBe(true);
    // Resume from stage 40 (Joe already drunk) never detours to Rusty Anchor Inn.
    const resume40 = runPrinceAtCombat75('1', 0, { initialBeers: 0, coins: 20, from: 40 });
    expect(resume40.ok).toBe(true);
    expect(resume40.events.some(e => e.label === 'rusty anchor beer')).toBe(false);
});

test('quest-prince shuts the jail door and protects above combat 52 (draynor jailguard aggressive_melee)', () => {
    const manual = runPrinceAtCombat75('0');
    expect(manual.code).toBe(0);
    expect(manual.events.some(e => e.type === 'walk' && e.label === 'into jail')).toBe(true);
    expect(manual.events.some(e => e.type === 'opLoc' && e.loc?.x === 3128 && e.loc?.z === 3246)).toBe(true);
    expect(manual.events.some(e => e.type === 'togglePrayer' && e.prayerIndex === 14)).toBe(true);

    const guarded = runPrinceAtCombat75('1');
    expect(guarded.code).toBe(0);
    expect(guarded.events.some(e => e.type === 'walk' && e.label === 'into jail')).toBe(true);
    expect(guarded.events.some(e => e.type === 'opLoc' && e.loc?.x === 3128 && e.loc?.z === 3246)).toBe(true);
    expect(guarded.events.some(e => e.type === 'togglePrayer')).toBe(false);
});

test('quest-prince goes back into the jail for the cell door after Keli took the rope outside', () => {
    const cell = (run: ReturnType<typeof runPrinceAtCombat75>) => run.events.filter(e => e.type === 'cell door').map(e => [e.wx, e.wz]);
    const outside = runPrinceAtCombat75('1', 0, { keliOutside: true });
    expect(outside.ok).toBe(true);
    expect(cell(outside)).toEqual([[3128, 3245]]);
    const last = outside.events.findIndex(e => e.type === 'cell door');
    expect(outside.events.slice(last - 2, last).map(e => [e.type, e.label])).toEqual([['openDoor', 'jail door'], ['walk', 'into jail to the cell']]);
    // Inside the jail the step needs no walk.
    expect(runPrinceAtCombat75('1').events.some(e => e.label === 'into jail to the cell')).toBe(false);
});

// Bench extra:sweep-prince-resume-50: the cell door refused the key on 12 of 12 seeds, "You'd better get rid of Lady Keli".
test('a resume after the rope ties Keli again when she is back, and goes to the cell door when she is not', () => {
    const order = (run: ReturnType<typeof runPrinceAtCombat75>) => run.events.filter(e => e.type === 'rope' || e.type === 'cell door').map(e => e.type);
    expect(order(runPrinceAtCombat75('1', 0, { from: 50 }))).toEqual(['rope', 'cell door']);
    expect(order(runPrinceAtCombat75('1', 0, { from: 50, keliGone: true }))).toEqual(['cell door']);
});
