// Groups audited Windows tests and checks their isolated JUnit cases against separate process runs.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Pure tests only. A changed test or imported module goes back to its own
// process until matched standalone and --isolate runs verify every case.
export const WINDOWS_BATCH = [
    'packages/workers/test/tbwt-karambwan.test.ts',
    'packages/practice/test/ready.test.ts',
    'packages/core/test/localserver.test.ts',
    'packages/planner/test/curve.test.ts',
    'packages/workers/test/tourist-trap-picks.test.ts',
    'packages/planner/test/measure.test.ts',
    'scripts/quest-zanaris-plan.test.ts',
    'packages/workers/test/logistics-loadout-space.test.ts',
];
const sources = [
    ...WINDOWS_BATCH,
    'packages/workers/src/quest/tbwt-karambwan.ts',
    'packages/practice/src/ready.ts',
    'packages/core/src/localserver.ts',
    'packages/planner/src/curve.ts',
    'packages/core/src/xp-curve.ts',
    'packages/workers/src/quest/tourist-trap-picks.ts',
    'packages/planner/src/measure.ts',
    'scripts/quest-zanaris-plan.ts',
    'packages/workers/src/logistics/loadout-space.ts',
];
const digest = (rows: unknown) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');

export function auditedBatch(root: string): boolean {
    try {
        return digest(sources.map(f => [f, readFileSync(resolve(root, f), 'utf8').replaceAll('\r\n', '\n')]))
            === '2103c859e0d134537f42a4ee8124245a0ded0be4300af880767bce0fd29b5450';
    } catch { return false; }
}

// Match the standalone JUnit multiset, including file, line, case name,
// enclosing describe and assertion count. Nested suites share a file.
export function completeBatch(xml: string): boolean {
    const cases = [...xml.matchAll(/<testcase\b[^>]*>/g)].map(([row]) =>
        row.replaceAll('\\', '/').replace(/ time="[^"]*"/, '')).sort();
    return xml.trimEnd().endsWith('</testsuites>') && !/<(?:failure|skipped|error)\b/.test(xml)
        && digest(cases) === 'a58aa6b20bd69335b3511f7c9d080e7300f2d6b8ed63897654e14de3fae352cb';
}

// Keep unrelated files in their original parts, then in their original
// process queues. A partial file selection always runs as singletons.
export function groupWindowsBatch(parts: string[][]): string[][] {
    if (!WINDOWS_BATCH.every(file => parts.some(part => part.includes(file)))) return parts;
    return parts.map(part => [
        ...part.filter(f => !WINDOWS_BATCH.includes(f)),
        ...(part.includes(WINDOWS_BATCH[0]!) ? WINDOWS_BATCH : []),
    ]);
}
