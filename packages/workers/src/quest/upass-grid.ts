import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isLocalServer } from '../../../core/src/localserver';

// upass_grid.rs2 picks one of five bands, then two more within one band of the
// previous column. Probe interior bands first while another column remains:
// an edge leaves only two choices. This caps a fresh search at six falls.
export function gridTrials(col: number, prev?: number): number[] {
    if (!col || prev === undefined) return [3, 4, 2, 5, 1];
    const adjacent = [prev, prev + 1, prev - 1].filter(b => b >= 1 && b <= 5);
    const edge = (b: number) => Number(b === 1 || b === 5);
    return col === 1 ? adjacent.sort((a, b) => edge(a) - edge(b)) : adjacent;
}

function valid(path: unknown): path is number[] {
    return Array.isArray(path) && path.length === 3 && path.every((b, i) =>
        Number.isInteger(b) && b >= 1 && b <= 5 && (!i || Math.abs(b - path[i - 1]) <= 1));
}

// One rehearsal owns one character across logouts. Never read or persist a grid from another seed.
const rehearsal = new AsyncLocalStorage<{ name: string; path?: number[] }>();
export function withPracticeGrid<T>(name: string, run: () => T): T {
    return rehearsal.run({ name: name.toLowerCase() }, run);
}

export function passGrid(s: { name: string; lifecycle?: { server?: string } }, dir = resolve(import.meta.dir, '../../../../.practice/upass-grid')) {
    const server = s.lifecycle?.server?.trim().toLowerCase();
    const run = rehearsal.getStore();
    if (run && s.name && run.name === s.name.toLowerCase() && (!server || isLocalServer(server))) {
        return {
            read: () => run.path?.slice() ?? null,
            save(path: number[]) { if (valid(path)) run.path = path.slice(); },
        };
    }
    if (!server || isLocalServer(server) || !s.name) return;
    const key = createHash('sha256').update(JSON.stringify([server, s.name.toLowerCase()])).digest('hex');
    const file = join(dir, key + '.json');
    return {
        read(): number[] | null {
            try {
                const path = JSON.parse(readFileSync(file, 'utf8'));
                if (valid(path)) return path;
            } catch { /* No recorded crossing. */ }
            return null;
        },
        save(path: number[]) {
            if (!valid(path)) return;
            try {
                mkdirSync(dir, { recursive: true });
                writeFileSync(file, JSON.stringify(path));
            } catch { /* A read-only directory only costs another search. */ }
        },
    };
}
