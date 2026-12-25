import { afterAll, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keptReads } from './rank-latest';

const dir = mkdtempSync(join(tmpdir(), 'rank-latest-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type Read = { at: number; rows: { board: string; rank: number }[] };
const maps = () => ({ ranks: new Map<string, Read>(), boards: new Map<string, Read>() });
const written = async (file: string, text: string) => { for (let i = 0; i < 200 && !(existsSync(file) && readFileSync(file, 'utf8') === text); i++) await Bun.sleep(10); return readFileSync(file, 'utf8'); };

test('a new server starts with the reads of the one before it, each with its own time', async () => {
    const file = join(dir, 'kept.json'), day = 86_400_000, now = 100 * day, first = maps(), save = keptReads(file, first, { now });
    save();
    first.ranks.set('Worker', { at: now - 5_000, rows: [{ board: 'Mining', rank: 2 }] });
    first.ranks.set('Left', { at: now - 8 * day, rows: [{ board: 'Mining', rank: 9 }] });
    first.boards.set('Mining', { at: now - 9_000, rows: [{ board: 'Mining', rank: 1 }] });
    save();
    await written(file, JSON.stringify({ ranks: Object.fromEntries(first.ranks), boards: Object.fromEntries(first.boards) }));

    const next = maps();
    keptReads(file, next, { now });
    expect([...next.ranks]).toEqual([['Worker', { at: now - 5_000, rows: [{ board: 'Mining', rank: 2 }] }]]);
    expect(next.boards.get('Mining')!.at).toBe(now - 9_000);
});

test('a damaged file fills nothing, and a read-only server writes nothing', async () => {
    const file = join(dir, 'cut.json'), cut = '{"ranks":{"Worker":{"at":1,"ro', next = maps();
    writeFileSync(file, cut);
    const save = keptReads(file, next, { readOnly: true });
    expect(next.ranks.size).toBe(0);
    next.ranks.set('Worker', { at: 1, rows: [] });
    save();
    await Bun.sleep(50);
    expect(readFileSync(file, 'utf8')).toBe(cut);
});
