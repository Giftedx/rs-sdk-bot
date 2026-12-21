import { afterAll, test, expect } from 'bun:test';
import { mkdtempSync, existsSync, statSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'pathcache-'));
const original = join(dir, 'cold.snap'), cut = join(dir, 'cut.snap'), first = join(dir, 'first.snap');
afterAll(() => {
    for (const f of [original, cut, first]) rmSync(f, { force: true });
    rmdirSync(dir);
});

type Probe = { restored: boolean; ms: number; paths: string[]; written?: boolean };
async function run(file: string, fixture = 'pathcache-probe.ts'): Promise<Probe> {
    const p = Bun.spawn([process.execPath, '--no-install', join(import.meta.dir, 'fixtures', fixture), file],
        { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
    const deadline = setTimeout(() => p.kill(), 12_000);
    try {
        const [exitCode, out, err] = await Promise.all([p.exited, new Response(p.stdout).text(), new Response(p.stderr).text()]);
        if (exitCode !== 0) throw Error(fixture + ' exited ' + exitCode + ': ' + err.slice(-400));
        const line = out.split(/\r?\n/).find(l => l.startsWith('PROBE '));
        if (!line) throw new Error(`no PROBE line: ${out.slice(-400)}`);
        return JSON.parse(line.slice(6));
    } finally {
        clearTimeout(deadline);
    }
}

// Share only the immutable cold input. Each restore and rebuild runs in a fresh process.
let built: Promise<Probe> | undefined;
const coldBuild = () => built ??= run(original);

// Seen: three proof runs built the snapshot at once and wrote the same file. A cut-off file must be
// rebuilt, never restored as a partial map.
test.concurrent('a truncated snapshot is rebuilt, not restored', async () => {
    const cold = await coldBuild();
    const half = Math.floor(statSync(original).size / 2);
    await Bun.write(cut, await Bun.file(original).slice(0, half).arrayBuffer());
    expect(statSync(cut).size).toBe(half);
    const again = await run(cut);
    expect(again.restored).toBe(false);
    expect(again.paths).toEqual(cold.paths);
}, 120_000);

// Pathfinding setup takes about 14 s per process (12.8 s of it is allocating 136,704 zones in rsmod's wasm memory).
// A saved copy of that memory must give the same paths, and load much faster.
test.concurrent('a restored pathfinding snapshot gives the same paths as a cold build, and loads fast', async () => {
    const cold = await coldBuild();
    expect(cold.restored).toBe(false);
    expect(existsSync(original)).toBe(true);
    const warm = await run(original);
    expect(warm.restored).toBe(true);
    expect(warm.paths).toEqual(cold.paths);
    expect(warm.paths.every(p => p.length > 0)).toBe(true);
    expect(warm.ms).toBeLessThan(3000);
}, 120_000);

// A process that does not call loadPathfinding (a bot at one bank) reaches the grid by its first SDK path call.
test.concurrent('the first SDK path call restores a valid snapshot, and with none it builds the grid and saves the snapshot', async () => {
    const none = await run(first, 'pathcache-first-use-probe.ts');
    expect(none.restored).toBe(false);
    expect(none.written).toBe(true);
    expect(none.paths.every(p => p.length > 0)).toBe(true);
    const warm = await run(first, 'pathcache-first-use-probe.ts');
    expect(warm.restored).toBe(true);
    expect(warm.paths).toEqual(none.paths);
    expect(warm.ms).toBeLessThan(5000);
}, 180_000);

test.concurrent('an open diagonal door is cleared from the grid; a locked one stays', async () => {
    const { diagonalDoors, openDiagonalDoors } = await import('../src/pathcache');
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const file = join(mkdtempSync(join(tmpdir(), 'diag-')), 'doors.json');
    writeFileSync(file, JSON.stringify([{ x: 3160, z: 3440, level: 0, shape: 9, kind: 'open' }, { x: 1, z: 1, level: 0, shape: 9, kind: 'locked' }, { x: 2, z: 2, level: 0, kind: 'open' }]));
    const calls: unknown[][] = [];
    expect(openDiagonalDoors({ changeLoc: (...a: unknown[]) => { calls.push(a); } } as any, diagonalDoors(file))).toBe(1);
    expect(calls).toEqual([[3160, 3440, 0, 1, 1, true, false, false]]);
});
