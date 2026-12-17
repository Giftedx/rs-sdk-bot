import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PLAN_CODE_ENTRIES, PLAN_CODE_STOPS, planCacheFileKey } from '../src/route-service';
import { cachedClosureRevision, forgetReleaseMemory, releaseFiles, runtimeTrees } from '../src/worker-release';

const SRC = 'packages/core/src/';

// A repository with the plan code (route-worker.ts, plan-cache.ts and the planner they import, which reads a travel
// rules file) and the route service client, which imports session code that no plan runs.
function fixture(): string {
    const root = mkdtempSync(join(tmpdir(), 'plan-cache-key-'));
    for (const dir of ['packages/core/src', 'knowledge', ...runtimeTrees]) mkdirSync(join(root, dir), { recursive: true });
    const files: Record<string, string> = {
        'package.json': '{}', 'bun.lock': '', 'tsconfig.json': '{}',
        [SRC + 'route-worker.ts']: "import { plan } from './world';\nimport { ask } from './route-service-client';\nexport const w = [plan, ask];\n",
        [SRC + 'plan-cache.ts']: "import { plan } from './world';\nexport const c = plan;\n",
        [SRC + 'world.ts']: "import { join } from 'node:path';\nexport const plan = join(import.meta.dir, '..', '..', '..', 'knowledge', 'transports.json');\n",
        [SRC + 'route-service-client.ts']: "import { open } from './host';\nexport const ask = open;\n",
        [SRC + 'host.ts']: 'export const open = 1;\n',
        'knowledge/transports.json': '[]',
    };
    for (const t of runtimeTrees) files[t + '/index.ts'] = 'export {};\n';
    for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
    return root;
}

test('a change to session code that only the route service client names keeps the saved plan cache key', () => {
    const root = fixture();
    try {
        const key = planCacheFileKey('data', root);
        expect(JSON.parse(key)).toEqual({ v: 2, code: cachedClosureRevision(PLAN_CODE_ENTRIES, PLAN_CODE_STOPS, root), dataKey: 'data' });
        expect(releaseFiles(PLAN_CODE_ENTRIES, root, new Map(), new Set(PLAN_CODE_STOPS)).filter(f => !f.startsWith('vendor/'))).toEqual([
            'bun.lock', 'knowledge/transports.json', 'package.json', SRC + 'plan-cache.ts', SRC + 'route-service-client.ts',
            SRC + 'route-worker.ts', SRC + 'world.ts', 'tsconfig.json',
        ]);
        writeFileSync(join(root, SRC + 'host.ts'), 'export const open = 22;\n');
        forgetReleaseMemory();
        expect(planCacheFileKey('data', root)).toBe(key);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a change to the planner, the travel rules, the plan cache, the client itself or the route data changes the key', () => {
    const root = fixture();
    try {
        const seen = new Set([planCacheFileKey('data', root)]);
        const change = (file: string, text: string) => {
            writeFileSync(join(root, file), text);
            forgetReleaseMemory();
            const key = planCacheFileKey('data', root);
            expect(seen.has(key)).toBe(false);
            seen.add(key);
        };
        change(SRC + 'world.ts', "import { join } from 'node:path';\nexport const plan = join(import.meta.dir, '..', '..', '..', 'knowledge', 'transports.json') + 'x';\n");
        change('knowledge/transports.json', '[{"from":1}]');
        change(SRC + 'plan-cache.ts', "import { plan } from './world';\nexport const c = plan + 1;\n");
        change(SRC + 'route-service-client.ts', "import { open } from './host';\nexport const ask = open + 1;\n");
        // The cached record is checked by file stamps: a new process with the same files reads the same key.
        forgetReleaseMemory();
        expect(seen.has(planCacheFileKey('data', root))).toBe(true);
        expect(seen.has(planCacheFileKey('other data', root))).toBe(false);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the real plan code holds the planner and travel rules, not the session, login or walking client code', () => {
    const files = releaseFiles(PLAN_CODE_ENTRIES, resolve(import.meta.dir, '../../..'), new Map(), new Set(PLAN_CODE_STOPS));
    for (const f of [SRC + 'world/pathfinding.ts', SRC + 'travel.ts', SRC + 'trip.ts', SRC + 'plan-cache.ts', SRC + 'route-service-client.ts',
        'knowledge/transports.json', 'knowledge/teleports.json']) expect(files).toContain(f);
    for (const f of [SRC + 'host.ts', SRC + 'bot/open.ts', SRC + 'login-triggers.ts', SRC + 'walk/goto.ts', SRC + 'session-lifecycle.ts',
        SRC + 'worker-release/peers.ts']) expect(files).not.toContain(f);
});
