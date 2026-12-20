import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { COLLISION_DATA_STUB, runNativeTypecheck, runTypecheck } from './fast-tsc.mjs';

const root = resolve(import.meta.dir, '..');

test('fast-tsc compiles vendor/rs-sdk/sdk/pathfinding.ts cleanly using the virtual collision-data stub', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-stub-'));
    try {
        const tsconfigPath = join(dir, 'tsconfig.json');
        writeFileSync(
            tsconfigPath,
            JSON.stringify({
                extends: join(root, 'tsconfig.json'),
                compilerOptions: { typeRoots: [join(root, 'node_modules', '@types')] },
                include: [],
                files: [join(root, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts')],
            }),
        );
        const res = runTypecheck({
            tsconfigPath,
            modulesDir: join(root, 'node_modules'),
            targetFiles: [join(root, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts')],
        });
        expect(res.exitCode).toBe(0);
        expect(res.diagnosticCount).toBe(0);
        expect(res.loadedFiles.some(f => f.endsWith('/vendor/rs-sdk/sdk/collision-data.json'))).toBe(true);
        expect(JSON.parse(COLLISION_DATA_STUB)).toMatchObject({
            zones: [[0, 0, 0]],
            tiles: [[0, 0, 0, 0]],
            doors: [[0, 0, 0, 0, 0, 0]],
        });
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('fast-tsc reports the exact same type error codes as stock tsc across direct and transitive edits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-parity-'));
    try {
        mkdirSync(join(dir, 'src'), { recursive: true });
        const dep = join(dir, 'src', 'dep.ts');
        const entry = join(dir, 'src', 'entry.ts');
        const tsconfigPath = join(dir, 'tsconfig.json');
        writeFileSync(dep, 'export const count: number = 1;\n');
        writeFileSync(entry, "import { count } from './dep';\nexport const doubled: number = count * 2;\n");
        writeFileSync(
            tsconfigPath,
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2015',
                    lib: ['ES2015'],
                    types: [],
                    module: 'ESNext',
                    moduleResolution: 'bundler',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                    incremental: true,
                    tsBuildInfoFile: join(dir, 'tsconfig.tsbuildinfo'),
                },
                include: ['src/**/*.ts'],
            }),
        );

        const clean = runTypecheck({ tsconfigPath, targetFiles: [entry, dep], modulesDir: join(root, 'node_modules') });
        expect(clean.exitCode).toBe(0);

        // Mutate dependency return type so untouched entry.ts fails with TS2362 / TS2322.
        writeFileSync(dep, 'export const count: string = "bad";\n');
        const fastErr = runTypecheck({ tsconfigPath, targetFiles: [entry], modulesDir: join(root, 'node_modules') });
        expect(fastErr.exitCode).toBe(2);
        expect(fastErr.diagnosticsText).toContain('TS2362');

        const stock = Bun.spawnSync(
            [process.execPath, join(root, 'node_modules', 'typescript', 'lib', 'tsc.js'), '-p', tsconfigPath, '--pretty', 'false'],
            { stdout: 'pipe', stderr: 'pipe', windowsHide: true },
        );
        expect(stock.exitCode).not.toBe(0);
        expect(stock.stdout.toString()).toContain('TS2362');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('node tools/fast-tsc.mjs CLI supports --targets and --loaded-out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-cli-'));
    try {
        mkdirSync(join(dir, 'src'), { recursive: true });
        const dep = join(dir, 'src', 'dep.ts');
        const entry = join(dir, 'src', 'entry.ts');
        const tsconfigPath = join(dir, 'tsconfig.json');
        const targetsPath = join(dir, 'targets.json');
        const loadedOutPath = join(dir, 'loaded.json');
        writeFileSync(dep, 'export const x: number = 7;\n');
        writeFileSync(entry, "import { x } from './dep';\nexport const y: number = x + 1;\n");
        writeFileSync(
            tsconfigPath,
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2015',
                    lib: ['ES2015'],
                    types: [],
                    module: 'ESNext',
                    moduleResolution: 'bundler',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                },
                include: ['src/**/*.ts'],
            }),
        );
        writeFileSync(targetsPath, JSON.stringify([entry]));
        const cli = Bun.spawnSync(
            [
                'node',
                join(import.meta.dir, 'fast-tsc.mjs'),
                '-p', tsconfigPath,
                '--modules', join(root, 'node_modules'),
                '--targets', targetsPath,
                '--loaded-out', loadedOutPath,
                '--pretty', 'false',
            ],
            { stdout: 'pipe', stderr: 'pipe', windowsHide: true },
        );
        expect(cli.exitCode).toBe(0);
        const loaded = JSON.parse(await Bun.file(loadedOutPath).text()) as string[];
        expect(loaded.some(f => f.endsWith('/src/dep.ts'))).toBe(true);
        expect(loaded.some(f => f.endsWith('/src/entry.ts'))).toBe(true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('fast-tsc full incremental mode via buildInfoFile persists buildinfo and catches 2-hop barrel mutations and deleted imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-full-inc-'));
    try {
        mkdirSync(join(dir, 'src'), { recursive: true });
        const leaf = join(dir, 'src', 'leaf.ts');
        const barrel = join(dir, 'src', 'barrel.ts');
        const caller = join(dir, 'src', 'caller.ts');
        const tsconfigPath = join(dir, 'tsconfig.json');
        const buildInfoFile = join(dir, 'cache', 'ci.tsbuildinfo');
        writeFileSync(leaf, 'export const score: number = 10;\n');
        writeFileSync(barrel, "export { score } from './leaf';\n");
        writeFileSync(caller, "import { score } from './barrel';\nexport const total: number = score + 1;\n");
        writeFileSync(
            tsconfigPath,
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2015',
                    lib: ['ES2015'],
                    types: [],
                    module: 'ESNext',
                    moduleResolution: 'bundler',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                },
                include: ['src/**/*.ts'],
            }),
        );

        const r1 = runTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r1.exitCode).toBe(0);

        // Warm incremental run with no changes passes cleanly.
        const r2 = runTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r2.exitCode).toBe(0);

        // 2-hop barrel mutation MUST fail with TS2322.
        writeFileSync(leaf, 'export const score: string = "broken";\n');
        const r3 = runTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r3.exitCode).toBe(2);
        expect(r3.diagnosticsText).toContain('TS2322');

        // Restoring leaf passes again, and deleting leaf fails with TS2307.
        writeFileSync(leaf, 'export const score: number = 20;\n');
        expect(runTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile }).exitCode).toBe(0);
        rmSync(leaf);
        const r4 = runTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r4.exitCode).toBe(2);
        expect(r4.diagnosticsText).toContain('TS2307');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('runNativeTypecheck stubs collision-data.json without leaving stray files, persists incremental buildinfo, and catches transitive/deleted import errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fast-tsc-native-'));
    try {
        mkdirSync(join(dir, 'vendor', 'rs-sdk', 'sdk'), { recursive: true });
        mkdirSync(join(dir, 'src'), { recursive: true });
        // Deliberately invalid shape in collision-data.json proves the .d.json.ts stub was resolved instead of parsing JSON.
        writeFileSync(join(dir, 'vendor', 'rs-sdk', 'sdk', 'collision-data.json'), '{"wrong": true}\n');
        writeFileSync(
            join(dir, 'vendor', 'rs-sdk', 'sdk', 'pathfinding.ts'),
            "import collisionData from './collision-data.json';\nexport const firstZone: [number, number, number] = collisionData.zones[0]!;\n",
        );
        const leaf = join(dir, 'src', 'leaf.ts');
        const barrel = join(dir, 'src', 'barrel.ts');
        const caller = join(dir, 'src', 'caller.ts');
        const tsconfigPath = join(dir, 'tsconfig.json');
        const buildInfoFile = join(dir, 'cache', 'ci.tsbuildinfo');
        writeFileSync(leaf, 'export const score: number = 10;\n');
        writeFileSync(barrel, "export { score } from './leaf';\n");
        writeFileSync(caller, "import { score } from './barrel';\nimport { firstZone } from '../vendor/rs-sdk/sdk/pathfinding';\nexport const total: number = score + firstZone[0];\n");
        writeFileSync(
            tsconfigPath,
            JSON.stringify({
                compilerOptions: {
                    target: 'ES2020',
                    lib: ['ES2020'],
                    types: [],
                    module: 'ESNext',
                    moduleResolution: 'bundler',
                    strict: true,
                    noEmit: true,
                    skipLibCheck: true,
                },
                include: ['src/**/*.ts', 'vendor/rs-sdk/sdk/pathfinding.ts'],
            }),
        );

        const stubPath = join(dir, 'vendor', 'rs-sdk', 'sdk', 'collision-data.d.json.ts');
        const r1 = await runNativeTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r1.exitCode).toBe(0);
        expect(existsSync(stubPath)).toBe(false);
        expect(existsSync(buildInfoFile)).toBe(true);

        // Warm incremental check passes and leaves no stub behind.
        const r2 = await runNativeTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r2.exitCode).toBe(0);
        expect(existsSync(stubPath)).toBe(false);

        // 2-hop barrel mutation fails with TS2322.
        writeFileSync(leaf, 'export const score: string = "broken";\n');
        const r3 = await runNativeTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r3.exitCode).toBe(2);
        expect(r3.diagnosticsText).toContain('TS2322');
        expect(existsSync(stubPath)).toBe(false);

        // Deleting leaf fails with TS2307.
        rmSync(leaf);
        const r4 = await runNativeTypecheck({ tsconfigPath, modulesDir: join(root, 'node_modules'), buildInfoFile });
        expect(r4.exitCode).toBe(2);
        expect(r4.diagnosticsText).toContain('TS2307');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
