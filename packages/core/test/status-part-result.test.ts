import { expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { holdPartResults, noteStatusLine, startStatus } from '../src/status';

test('the result of a part stays out of the row until the run ends', () => {
    const name = `StatusPart${process.pid}`, file = resolve(import.meta.dir, '../../../.practice/sim/status', name + '.json');
    const callbacks: (() => void)[] = [];
    const session: any = { name, sdk: { getState: () => ({ skills: [], inventory: [], equipment: [] }) }, tick: () => 1, onTick: (cb: () => void) => { callbacks.push(cb); return () => {}; } };
    const status = startStatus(session, 'localhost:8888');
    const result = () => { for (let n = 0; n < 5; n++) callbacks.forEach(cb => cb()); return JSON.parse(readFileSync(file, 'utf8')).result; };
    try {
        const parts = holdPartResults(name);
        noteStatusLine(name, 'RESULT ok qp=4 waterfall');
        expect(result()).toBe('');
        parts.end();
        expect(result()).toBe('');
        noteStatusLine(name, 'RESULT ok Maxed legs=32');
        expect(result()).toBe('ok Maxed legs=32');
    } finally { status.stop(); rmSync(file, { force: true }); rmSync(file + '.tmp', { force: true }); }
});
