import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function runPrinceAtCombat75(prayerGuard: '0' | '1', interruptions = 0) {
    const root = resolve(import.meta.dir, '../..');
    const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
    const script = pathToFileURL(resolve(root, 'scripts/generated/quest-prince.ts')).href;
    const code = `import { mock } from 'bun:test';
    const events = [];
    let wx = 3128, wz = 3247, doorOpen = true, activeMelee = false, dlgOpen = false, lastNpc = '';
    const counts = { 1759: 3, 1765: 1, 1013: 1, 954: 1, 1761: 1, 2349: 1, 1917: 3, 2418: 0, 2419: 0, 2421: 0, 2423: 0, 2424: 0 };
    let interrupted = ${interruptions};
    counts[1917] += interrupted;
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
                getSkill: () => ({ baseLevel: 43, level: 43 }),
                getDialog: () => null,
            },
        },
        msgCount: () => 1,
        canCast: () => true,
        prayerGuardOn: () => ${JSON.stringify(prayerGuard !== '0')},
        protectPrayer: () => ({ release() {} }),
        holdPrayer: () => ({ release() {} }),
        st: () => ({
            player: { combatLevel: 75, worldX: wx, worldZ: wz },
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
        stageFrom: (env) => Number(process.env[env] ?? 0),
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
        openDoor: async (label, dx, dz) => {
            events.push({ type: 'openDoor', label, x: dx, z: dz });
            if (dx === 3128 && dz === 3246) doorOpen = !doorOpen;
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
        npc: (re) => npcs.find((n) => re.test(n.name)) ?? null,
        talkTo: async (n) => { lastNpc = n?.name ?? ''; if (n) { wx = n.x; wz = n.z; } dlgOpen = true; return { success: true }; },
        useOnNpc: async (item, n) => {
            lastNpc = n?.name ?? '';
            if (item === 954) counts[954] = 0;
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
            if (label === 'cell door') { wx = 3123; wz = 3243; }
            await fn();
        },
        talk: async (label) => {
            events.push({ type: 'talk', label, doorOpen, wx, wz });
            if (label === 'keli') counts[2423] = 1;
            if (label === 'ned') counts[2421] = 1;
            if (label === 'aggie') counts[2424] = 1;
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

test('Joe gets three beers in one conversation after two interrupted offers', () => {
    const run = runPrinceAtCombat75('1', 2);
    expect(run.ok).toBe(true);
    expect(run.events.filter(e => e.type === 'offer')).toEqual([5, 4, 3].map(beers => ({ type: 'offer', beers, doorOpen: false })));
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
