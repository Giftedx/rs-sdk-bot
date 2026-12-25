import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { COLLISION_DATA_DTS, collisionStub, runTypecheck, withCollisionStub } from './fast-tsc.mjs';

const modulesDir = join(resolve(import.meta.dir, '..'), 'node_modules');
const OPTIONS = { target: 'ES2020', lib: ['ES2020'], types: [], module: 'ESNext', moduleResolution: 'bundler', strict: true, noEmit: true, skipLibCheck: true };

function project(prefix: string, files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), prefix)), tsconfigPath = join(dir, 'tsconfig.json');
    const put = (rel: string, text: string) => { mkdirSync(join(dir, rel, '..'), { recursive: true }); writeFileSync(join(dir, rel), text); };
    // `old` names an error that only a wrong file list would show.
    put('tsconfig.json', JSON.stringify({ compilerOptions: OPTIONS, include: ['src/**/*.ts'], exclude: ['src/old'] }));
    put('src/old/broken.ts', 'export const x: number = "not checked";\n');
    // A wrong shape: only the declaration file can give the type.
    put('vendor/rs-sdk/sdk/collision-data.json', '{"wrong": true}\n');
    for (const [rel, text] of Object.entries(files)) put(rel, text);
    return { dir, tsconfigPath, put, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('the project check uses the file list of the project and a build info file, and finds errors behind a barrel and a deleted file', async () => {
    const p = project('fast-tsc-project-', {
        'vendor/rs-sdk/sdk/pathfinding.ts': "import collisionData from './collision-data.json';\nexport const firstZone: [number, number, number] = collisionData.zones[0]!;\n",
        'src/leaf.ts': 'export const score: number = 10;\n',
        'src/barrel.ts': "export { score } from './leaf';\n",
        'src/caller.ts': "import { score } from './barrel';\nimport { firstZone } from '../vendor/rs-sdk/sdk/pathfinding';\nexport const total: number = score + firstZone[0];\n",
    });
    const buildInfoFile = join(p.dir, 'cache', 'ci.tsbuildinfo');
    const check = () => runTypecheck({ tsconfigPath: p.tsconfigPath, modulesDir, buildInfoFile });
    try {
        for (let run = 0; run < 2; run++) {
            expect(await check()).toEqual({ exitCode: 0, diagnosticsText: '', files: [] });
            expect(existsSync(buildInfoFile)).toBe(true);
        }
        p.put('src/leaf.ts', 'export const score: string = "broken";\n');
        const broken = await check();
        expect(broken.exitCode).toBe(2);
        expect(broken.diagnosticsText).toMatch(/^src\/caller\.ts\(3,14\): error TS2322:/);
        rmSync(join(p.dir, 'src', 'leaf.ts'));
        const deleted = await check();
        expect(deleted.exitCode).toBe(2);
        expect(deleted.diagnosticsText).toMatch(/^src\/barrel\.ts\(1,\d+\): error TS2307:/);
        expect(existsSync(collisionStub(p.dir))).toBe(false);
    } finally { p.done(); }
}, 20_000);

test('the declaration file goes after a failed run, also when a stopped run left it, and a different file stays', () => {
    const p = project('fast-tsc-stub-', {}), stub = collisionStub(p.dir);
    try {
        expect(() => withCollisionStub(p.dir, () => { expect(existsSync(stub)).toBe(true); throw Error('the compiler did not start'); })).toThrow('did not start');
        expect(existsSync(stub)).toBe(false);
        writeFileSync(stub, COLLISION_DATA_DTS);
        expect(withCollisionStub(p.dir, () => existsSync(stub))).toBe(true);
        expect(existsSync(stub)).toBe(false);
        writeFileSync(stub, 'export {};\n');
        withCollisionStub(p.dir, () => {});
        expect(existsSync(stub)).toBe(true);
        // An SDK with no collision data gets no file.
        rmSync(join(p.dir, 'vendor'), { recursive: true });
        withCollisionStub(p.dir, () => {});
        expect(readdirSync(p.dir)).not.toContain('vendor');
    } finally { p.done(); }
});

test('a check that could not run fails with the reason', async () => {
    const p = project('fast-tsc-cli-', { 'src/a.ts': 'export const a: number = 1;\n' });
    try {
        const none = join(p.dir, 'no-modules');
        expect(await runTypecheck({ tsconfigPath: p.tsconfigPath, modulesDir: none })).toEqual({ exitCode: 2, files: [], diagnosticsText: `fast-tsc: typescript-native not found in ${none}. Run bun install.\n` });
        const cli = (...args: string[]) => {
            const r = Bun.spawnSync(['node', join(import.meta.dir, 'fast-tsc.mjs'), ...args, '--modules', modulesDir], { stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, FAST_TSC_BUILDINFO: '' } });
            return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
        };
        expect(cli('-p', p.tsconfigPath)).toEqual({ code: 0, out: '' });
        expect(cli('-p', join(p.dir, 'gone.json'))).toEqual({ code: 2, out: `fast-tsc: missing tsconfig ${join(p.dir, 'gone.json')}\n` });
        p.put('src/a.ts', 'export const a: number = "x";\n');
        const failed = cli('-p', p.tsconfigPath);
        expect(failed.code).toBe(2);
        expect(failed.out).toContain('error TS2322');
    } finally { p.done(); }
}, 20_000);
