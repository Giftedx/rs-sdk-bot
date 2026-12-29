import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A default scope of the prayer guard turns its prayer on only for a threat (guard.test: "a scope costs nothing until an
// attacker comes"). A caller that waits for the prayer before the danger gets it only from a steady scope.
const ROOT = join(import.meta.dir, '../../..');
const REQUEST = /protect(?:Session)?Prayer\(/, WAIT = /waitUntil\(.*(?:activePrayers|\bp[fm]?mOn\b)/;
const NEXT_LINES = 6;
// These two waits belong to the change that gives both fights their own prayer pulse.
const OWN_PULSE = /generated\/quest-(?:mm|grandtree)\.ts$/;

export function waitsWithoutThreat(text: string): number[] {
    const rows = text.split('\n'), out: number[] = [];
    rows.forEach((row, i) => {
        if (!REQUEST.test(row) || /'steady'/.test(row) || /^\s*(?:import|export|\/\/|\*)/.test(row)) return;
        if (rows.slice(i + 1, i + 1 + NEXT_LINES).some(next => WAIT.test(next))) out.push(i + 1);
    });
    return out;
}

test('the search finds a default scope with a wait, and no steady one', () => {
    const wait = '\n    await q.waitUntil(() => !!q.st()?.prayers?.activePrayers?.[14], 4);';
    expect(waitsWithoutThreat(`const pm = q.protectPrayer(14);${wait}`)).toEqual([1]);
    expect(waitsWithoutThreat(`const pm = q.protectPrayer(14, 'steady');${wait}`)).toEqual([]);
    expect(waitsWithoutThreat('const pm = q.protectPrayer(14);\nawait fight();')).toEqual([]);
});

test('each caller that waits for protection with no threat in view asks for a steady scope', () => {
    const found: string[] = [];
    for (const dir of ['scripts', 'packages']) {
        for (const file of new Bun.Glob('**/*.ts').scanSync({ cwd: join(ROOT, dir) })) {
            if (/node_modules|\.test\.ts$/.test(file)) continue;
            const path = `${dir}/${file.replaceAll('\\', '/')}`;
            if (OWN_PULSE.test(path)) continue;
            for (const line of waitsWithoutThreat(readFileSync(join(ROOT, path), 'utf8'))) found.push(`${path}:${line}`);
        }
    }
    expect(found).toEqual([]);
});
