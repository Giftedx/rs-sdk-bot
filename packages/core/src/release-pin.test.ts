import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { changedOf, driftOf, pinFilter, pinKey, readPinManifest } from './release-pin-load';
import { PINNED_JSON, PIN_KEEP_MS, createReleasePin, pinDir, pinnedEnv, prunePins } from './release-pin';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

// A checkout with one release: scripts/b.ts imports scripts/lib/a.ts, and knowledge/k.json is release data.
function checkout(): string {
    const base = mkdtempSync(join(tmpdir(), 'release-pin-'));
    dirs.push(base);
    mkdirSync(join(base, 'scripts', 'lib'), { recursive: true });
    mkdirSync(join(base, 'knowledge'), { recursive: true });
    writeFileSync(join(base, 'scripts', 'lib', 'a.ts'), "export const a = 'old';\n");
    writeFileSync(join(base, 'scripts', 'b.ts'), "import { a } from './lib/a';\nexport const b = 'b-old:' + a;\n");
    writeFileSync(join(base, 'knowledge', 'k.json'), '{"k":1}');
    writeFileSync(join(base, 'scripts', 'ready.json'), '{}');
    return base;
}
const pin = (base: string, now?: number) => createReleasePin('r'.repeat(64), base, {
    roots: ['scripts'], releaseFiles: () => ['scripts/b.ts', 'scripts/lib', 'knowledge/k.json', 'scripts/ready.json'],
    startOnly: ['scripts/ready.json'], ...(now ? { now } : {}),
});
// A pull: every file of the release changes, and the new b.ts names an export the old a.ts does not have.
function pull(base: string): void {
    writeFileSync(join(base, 'scripts', 'lib', 'a.ts'), "export const a = 'new';\nexport const added = 1;\n");
    writeFileSync(join(base, 'scripts', 'b.ts'), "import { a, added } from './lib/a';\nexport const b = 'b-new:' + a + added;\n");
}
async function runChild(base: string, env: Record<string, string | undefined>, code: string): Promise<string> {
    writeFileSync(join(base, 'entry.ts'), code);
    const p = Bun.spawn(['bun', join(base, 'entry.ts')], { cwd: base, env, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    return (out + err).trim();
}

describe('release pin', () => {
    test('a process on the pin imports the pinned code after a pull moves the checkout', async () => {
        const base = checkout(), manifest = pin(base);
        pull(base);
        const out = await runChild(base, pinnedEnv(process.env, manifest), "const m = await import('./scripts/b.ts');\nconsole.log(m.b);\n");
        expect(out).toBe('b-old:old');
    });

    test('a process with no pin imports the checkout', async () => {
        const base = checkout();
        pin(base);
        pull(base);
        const env = { ...process.env, RELEASE_PIN: undefined };
        expect(await runChild(base, env, "console.log((await import('./scripts/b.ts')).b);\n")).toBe('b-new:new1');
    });

    // The runner pins itself at run time (live-runner.ts pinLoadedRelease), after the process started.
    test('a Worker thread of a process that pinned itself at run time takes the same pin', async () => {
        const base = checkout();
        writeFileSync(join(base, 'scripts', 'w.ts'), "import { b } from './b';\npostMessage(b);\n");
        const manifest = pin(base);
        pull(base);
        writeFileSync(join(base, 'scripts', 'w.ts'), "postMessage('w-new');\n");
        const load = resolve(import.meta.dir, 'release-pin-load.ts').replaceAll('\\', '/');
        const code = [
            `const { installReleasePin } = await import(${JSON.stringify(load)});`,
            `installReleasePin(${JSON.stringify(manifest)});`,
            "const w = new Worker(new URL('./scripts/w.ts', import.meta.url).href);",
            'console.log(await new Promise(r => { w.onmessage = e => { r(e.data); w.terminate(); }; }));',
        ].join('\n');
        expect(await runChild(base, { ...process.env, RELEASE_PIN: undefined }, code)).toBe('b-old:old');
    });

    // Windows CI: tmpdir() is a short 8.3 path (RUNNER~1) and Bun loads a module at its long path. A link gives the same
    // two spellings of one folder on every platform.
    test('a pin holds when the checkout root and the module paths spell the folder in two ways', async () => {
        const real = checkout(), link = `${real}-link`;
        symlinkSync(real, link, 'junction');
        dirs.push(link);
        const manifest = pin(link);
        pull(real);
        expect(await runChild(link, pinnedEnv(process.env, manifest), "console.log((await import('./scripts/b.ts')).b);\n")).toBe('b-old:old');
    });

    test('a pin that cannot be read leaves the process on the checkout', async () => {
        const base = checkout();
        pull(base);
        const out = await runChild(base, pinnedEnv(process.env, join(base, 'missing.json')), "console.log((await import('./scripts/b.ts')).b);\n");
        expect(out).toContain('[release-pin] not installed');
        expect(out).toContain('b-new:new1');
    });

    test('the manifest holds code blobs and data stamps, and two pins of one release share the blobs', () => {
        const base = checkout(), file = pin(base), m = readPinManifest(file);
        expect(Object.keys(m.code).sort()).toEqual(['scripts/b.ts', 'scripts/lib/a.ts']);
        expect(Object.keys(m.data).sort()).toEqual(['knowledge/k.json', 'scripts/ready.json']);
        const blobs = () => readdirSync(join(pinDir(base), 'blobs'), { recursive: true }).length;
        const before = blobs();
        expect(pin(base)).toBe(file);
        expect(blobs()).toBe(before);
    });

    test('drift names a changed data file, not a rewrite with the same bytes, nor a start-only file', () => {
        const base = checkout(), m = readPinManifest(pin(base));
        const seen = new Map();
        expect(driftOf(m, seen)).toEqual([]);
        const later = new Date(Date.now() + 60_000);
        utimesSync(join(base, 'knowledge', 'k.json'), later, later);
        writeFileSync(join(base, 'scripts', 'ready.json'), '{"rows":{"x":{}}}');
        expect(driftOf(m, seen)).toEqual([]);
        pull(base);
        expect(driftOf(m, seen)).toEqual([]);
        writeFileSync(join(base, 'knowledge', 'k.json'), '{"k":2}');
        expect(driftOf(m, seen)).toEqual(['knowledge/k.json']);
        rmSync(join(base, 'knowledge', 'k.json'));
        expect(driftOf(m, new Map())).toEqual(['knowledge/k.json']);
    });

    test('a pinned JSON file is served from the pin and is no drift', async () => {
        const base = checkout(), [boards] = PINNED_JSON;
        mkdirSync(join(base, 'packages', 'planner', 'src'), { recursive: true });
        writeFileSync(join(base, boards!), '{"price":1}');
        const manifest = createReleasePin('r'.repeat(64), base, { roots: ['scripts'], releaseFiles: () => [boards!, 'knowledge/k.json'] });
        const m = readPinManifest(manifest);
        expect(Object.keys(m.data)).toEqual(['knowledge/k.json']);
        // The other pinned tables are absent from this checkout.
        expect(Object.keys(m.code)).toContain(boards!);
        writeFileSync(join(base, boards!), '{"price":2}');
        expect(driftOf(m)).toEqual([]);
        const load = resolve(import.meta.dir, 'release-pin-load.ts').replaceAll('\\', '/');
        const code = `const { pinnedSource } = await import(${JSON.stringify(load)}); console.log(pinnedSource(${JSON.stringify(join(base, boards!))}));`;
        expect(await runChild(base, pinnedEnv(process.env, manifest), code)).toBe('{"price":1}');
        expect(await runChild(base, { ...process.env, RELEASE_PIN: undefined }, code)).toBe('{"price":2}');
    });

    test('Haggis prices and travel keep one table through a pull, while launch can see the change', async () => {
        const base = checkout(), rel = 'packages/planner/src/haggis-boards.json';
        mkdirSync(join(base, 'packages', 'planner', 'src'), { recursive: true });
        const file = join(base, rel);
        const table = (n: number) => JSON.stringify({ activities: [{ id: 'task', ticks: { realistic: n } }], places: { camp: { x: n } } });
        writeFileSync(file, table(1));
        const manifest = createReleasePin('h'.repeat(64), base, { roots: ['scripts'], releaseFiles: () => [rel, 'knowledge/k.json'] });
        writeFileSync(file, table(2));
        const src = resolve(import.meta.dir, '../../planner/src/haggis').replaceAll('\\', '/');
        const code = `
            const { haggisActivities } = await import(${JSON.stringify(src + '/boards.ts')});
            const { haggisTravel } = await import(${JSON.stringify(src + '/travel.ts')});
            const file = ${JSON.stringify(file)};
            console.log(haggisActivities(file)[0].ticks.realistic, haggisTravel(file, file + '.legs').places.camp.x);
        `;
        expect(await runChild(base, pinnedEnv(process.env, manifest), code)).toBe('1 1');
        expect(await runChild(base, { ...process.env, RELEASE_PIN: undefined }, code)).toBe('2 2');
        const m = readPinManifest(manifest);
        expect(changedOf(m, f => f === rel)).toEqual([rel]);
        expect(driftOf(m)).toEqual([]);
        writeFileSync(join(base, 'knowledge/k.json'), '{"k":20}');
        expect(driftOf(m)).toEqual(['knowledge/k.json']);
    });

    test('changedOf names the pinned files that the checkout holds with other bytes, of those asked for', () => {
        const base = checkout(), m = readPinManifest(pin(base));
        expect(changedOf(m, () => true)).toEqual([]);
        writeFileSync(join(base, 'scripts', 'b.ts'), 'export const b = 2;\n');
        expect(changedOf(m, () => true)).toEqual(['scripts/b.ts']);
        expect(changedOf(m, rel => rel !== 'scripts/b.ts')).toEqual([]);
        rmSync(join(base, 'scripts', 'lib', 'a.ts'));
        expect(changedOf(m, () => true).sort()).toEqual(['scripts/b.ts', 'scripts/lib/a.ts']);
    });

    test('the filter matches code under the pinned roots in any case and separator, with an import query', () => {
        // A path of the platform the test runs on: node:path resolves a Windows path only on Windows.
        const win = process.platform === 'win32', base = win ? 'F:\\dev\\repo' : '/dev/repo';
        const at = (...p: string[]) => [base, ...p].join(win ? '\\' : '/');
        const f = pinFilter(base, ['scripts', 'packages']);
        expect(f.test(at('scripts', 'route', 'x.ts'))).toBe(true);
        if (win) expect(f.test('f:/DEV/repo/scripts/x.ts')).toBe(true);
        // An import with a query belongs to its owner's plugin (host.ts, plan-row-live.ts), which reads pinnedSource.
        expect(f.test(at('scripts', 'x.ts?hostfn=1'))).toBe(false);
        // A quest script that runs again keeps its pinned bytes (freshScript in sweep-travel.ts).
        expect(f.test(at('scripts', 'x.ts?run=one-1'))).toBe(true);
        expect(f.test(at('packages', 'core', 'src', 'bot.mjs'))).toBe(true);
        // A vendor module stays on disk: other plugins rewrite vendor modules, and drift() checks the vendor files.
        expect(f.test(at('vendor', 'rs-sdk', 'sdk', 'pathfinding.ts'))).toBe(false);
        expect(f.test(at('knowledge', 'items.json'))).toBe(false);
        expect(f.test(at('node_modules', 'x', 'index.js'))).toBe(false);
        expect(f.test(`${base}2${win ? '\\' : '/'}scripts${win ? '\\' : '/'}x.ts`)).toBe(false);
        expect(pinKey(base, at('scripts', 'x.ts?hostfn=1'))).toBe('scripts/x.ts');
    });

    test('the pin env adds one preload to BUN_OPTIONS and keeps options already set', () => {
        const env = pinnedEnv({ BUN_OPTIONS: '--smol' }, 'm.json');
        expect(env.RELEASE_PIN).toBe('m.json');
        expect(env.BUN_OPTIONS).toMatch(/^--smol --preload \S+release-pin-load\.ts$/);
        expect(pinnedEnv(env, 'm.json').BUN_OPTIONS).toBe(env.BUN_OPTIONS);
    });

    test('an old manifest and its blobs go; the kept manifest and its blobs stay', () => {
        const base = checkout(), now = Date.now(), keep = pin(base, now);
        const old = join(pinDir(base), `${'o'.repeat(64)}.json`);
        writeFileSync(old, JSON.stringify({ code: { 'scripts/gone.ts': 'ab'.repeat(32) } }));
        mkdirSync(join(pinDir(base), 'blobs', 'ab'), { recursive: true });
        writeFileSync(join(pinDir(base), 'blobs', 'ab', 'ab'.repeat(32)), 'x');
        const past = new Date(now - PIN_KEEP_MS - 60_000);
        utimesSync(old, past, past);
        expect(prunePins(pinDir(base), keep, now)).toEqual({ manifests: 1, blobs: 1 });
        for (const sha of Object.values(readPinManifest(keep).code)) {
            expect(readFileSync(join(pinDir(base), 'blobs', sha.slice(0, 2), sha), 'utf8').length).toBeGreaterThan(0);
        }
    });

    test('each plugin that rewrites a repository module reads it through pinnedSource', () => {
        const root = resolve(import.meta.dir, '..', '..', '..');
        for (const file of ['packages/core/src/host.ts', 'scripts/ironman-live-run/plan-row-live.ts']) {
            const src = readFileSync(join(root, file), 'utf8');
            expect(src).not.toMatch(/Source\(readFileSync\(file/);
            expect(src).toMatch(/hostedCallableSource\(pinnedSource\(file\)/);
        }
    });

    test('pinnedSource serves the pinned bytes of a held file and the checkout for any other', async () => {
        const base = checkout(), manifest = pin(base);
        pull(base);
        writeFileSync(join(base, 'scripts', 'added.ts'), "export const added = 'new file';\n");
        const load = resolve(import.meta.dir, 'release-pin-load.ts').replaceAll('\\', '/');
        const code = [
            `const { pinnedSource } = await import(${JSON.stringify(load)});`,
            `console.log(JSON.stringify([pinnedSource(${JSON.stringify(join(base, 'scripts', 'lib', 'a.ts'))} + '?hostfn=1'), pinnedSource(${JSON.stringify(join(base, 'scripts', 'added.ts'))})]));`,
        ].join('\n');
        const out = JSON.parse(await runChild(base, pinnedEnv(process.env, manifest), code));
        expect(out).toEqual(["export const a = 'old';\n", "export const added = 'new file';\n"]);
    });
});

describe('release check of a pinned process', () => {
    const r = 'a'.repeat(64), held = (drift: string[]) => ({ release: r, manifest: 'm.json', drift: () => drift, changed: () => [], source: () => '' });
    test('the pin answers the check while no data file changed; a WORKER_ENTRY release or no pin checks the checkout', async () => {
        const { pinnedReleaseHold } = await import('./worker-release');
        expect(pinnedReleaseHold(r, {}, held([]))).toBeNull();
        expect(pinnedReleaseHold('b'.repeat(64), {}, held([]))).toContain('release source changed');
        expect(pinnedReleaseHold(r, {}, held(['knowledge/items.json']))).toContain('release source changed');
        expect(pinnedReleaseHold(r, {}, null)).toBeUndefined();
        expect(pinnedReleaseHold(r, { WORKER_ENTRY: 'scripts/aio-skiller.ts' }, held([]))).toBeUndefined();
    });
});
