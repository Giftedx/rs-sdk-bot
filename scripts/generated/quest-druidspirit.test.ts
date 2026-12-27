import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// A charged pouch can reveal the attacker on approach. Use a separate process for the quest module mocks.
test('Nature Spirit confirms melee cover before a ghast can change type and releases it after interruption', () => {
    const moduleUrl = (file: string) => JSON.stringify(pathToFileURL(resolve(import.meta.dir, file)).href);
    const code = `import { mock } from 'bun:test';
    const questStatus = await import(${moduleUrl('../../packages/core/src/quest-status.ts')});
    mock.module(${moduleUrl('../../packages/core/src/quest-status.ts')}, () => ({
        ...questStatus,
        questFlags: () => [{ name: 'Nature Spirit', state: 'started' }],
    }));
    let q;
    mock.module(${moduleUrl('quest-lib.ts')}, () => ({ openQuest: async () => q }));
    {
        const mode = process.env.GHAST_MODE;
        const events = [];
        let active = false;
        q = {
            stageFrom: () => 95, s: { onTick: () => () => {} },
            pos: () => ({ worldX: 3430, worldZ: 3330 }),
            st: () => ({
                skills: [{ name: 'Prayer', baseLevel: mode === 'low' ? 42 : 43 }],
                prayers: { prayerPoints: 12, activePrayers: { 14: active } },
                nearbyNpcs: [{ id: 1052, index: 7, name: 'Ghast', combatLevel: 0, distance: 1 }],
            }),
            msgCount: () => 0, has: id => id === 2958,
            guard: async () => {}, walk: async () => events.push('walk'),
            protectPrayer: id => { events.push(id); return { release: () => events.push('release') }; },
            waitUntil: async (predicate, ticks) => {
                if (predicate()) return true;
                events.push(ticks);
                active = mode === 'ready';
                return predicate();
            },
            useOnNpc: (id, npc) => { events.push([id, npc.index, active]); throw Error('interrupted'); },
            fail: async reason => { events.push(reason); },
        };
        await import(${moduleUrl('quest-druidspirit.ts')});
        console.log('GHAST_TEST ' + JSON.stringify(events));
    }`;
    const [ready, blocked, low] = ['ready', 'blocked', 'low'].map(mode => {
        const res = Bun.spawnSync(['bun', '-e', code], {
            cwd: resolve(import.meta.dir, '../..'), windowsHide: true, timeout: 3000,
            env: { ...process.env, PRAYER_GUARD: '1', GHAST_MODE: mode }, stdout: 'pipe', stderr: 'pipe',
        });
        const result = res.stdout.toString().match(/^GHAST_TEST (.*)$/m);
        if (!result || res.exitCode !== 0) throw Error(res.stderr.toString() + res.stdout.toString());
        return JSON.parse(result[1]!);
    });
    expect(ready).toEqual([14, 4, 'walk', [2958, 7, true], 'release', 'Error: interrupted']);
    expect(blocked).toEqual([14, 4, 'release', 'Error: ghast melee protection unavailable']);
    expect(low).toEqual(['walk', [2958, 7, false], 'Error: interrupted']);
});

test('Nature Spirit scales hidden-ghast pouch wait with NPC distance so approach walks never resend OpNpcU on transform tick', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(resolve(import.meta.dir, 'quest-druidspirit.ts'), 'utf8');
    const idx = src.indexOf('const h = hidden();');
    expect(idx).toBeGreaterThan(-1);
    const slice = src.slice(idx, idx + 280);
    expect(slice).toContain('Math.min(10, Math.max(5, Math.ceil((h.distance ?? 0) / 2) + 4))');
    expect(slice).toContain('await q.waitUntil(() => !!visible(), waitTicks);');
});

test('a run that goes on with the washing bowl takes the bowl again, because each new bowl brings the mirror', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(resolve(import.meta.dir, 'quest-druidspirit.ts'), 'utf8');
    const block = src.slice(src.indexOf('if (!q.has(ITEM.mirror)) {'), src.indexOf("await enterDoor('door 1'"));
    expect(block).toContain("await q.step('bowl', () => takeFrom(ITEM.bowl, BOWL), () => q.cnt(ITEM.bowl) > bowls || mirrorLies(), 10, 6);");
    expect(block.indexOf("await q.step('mirror'")).toBeGreaterThan(block.indexOf("await q.step('bowl'"));
    const quest = resolve(import.meta.dir, '../../vendor/rs-sdk/server/content/scripts/quests/quest_druidspirit');
    const server = readFileSync(resolve(quest, 'scripts/quest_druidspirit.rs2'), 'utf8');
    const taken = server.slice(server.indexOf('[opobj3,bowl_empty_filliman]'), server.indexOf('[oploc1,grotto_druidicspirit]'));
    expect(taken.indexOf('obj_takeitem(inv);')).toBeGreaterThan(0);
    expect(taken.indexOf('obj_add(obj_coord, mirror, 1, 200);')).toBeGreaterThan(taken.indexOf('obj_takeitem(inv);'));
    expect(/\[bowl_empty_filliman\][^[]*respawnrate=3\s/.test(readFileSync(resolve(quest, 'configs/quest_druidspirit.obj'), 'utf8'))).toBe(true);
});
