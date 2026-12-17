import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..', '..');

// CI shard 3/3 of #2588: a test file before plan-runner-loot.test.ts installed the host.ts console patch, and then
// plan-row-live.ts loaded and kept that patch as its raw console. A nested step line went back to the hosted step, and
// the two patches called each other: `RangeError: Maximum call stack size exceeded` at host.ts fmt and plan-row-live.ts
// log, and the step ended with code 1. The child below patches the console the way host.ts does before it loads
// plan-row-live.ts.
test('a step host that loads after a host console patch writes nested lines to the raw console', () => {
    const dir = mkdtempSync(join(tmpdir(), 'step-host-console-'));
    try {
        const src = (rel: string) => JSON.stringify(join(ROOT, rel).replaceAll('\\', '/'));
        writeFileSync(join(dir, 'step.ts'), "console.log('RESULT ok nested');\n");
        writeFileSync(join(dir, 'child.ts'), [
            `const { currentHostedScope, rawConsole } = await import(${src('packages/core/src/bot.ts')});`,
            "console.log = (...a: unknown[]) => { const hosted = currentHostedScope(); if (hosted) hosted.log(a.map(String).join(' ')); else rawConsole.log(...a); };",
            `const { runStepInProcess } = await import(${src('scripts/ironman-live-run/plan-row-live.ts')});`,
            "const r = await runStepInProcess({ account: 'IrnBru', step: { script: 'step.ts', args: [], env: {} },",
            `    open: (async () => { throw Error('no login'); }) as never, out: line => console.log(line), root: ${JSON.stringify(dir.replaceAll('\\', '/'))} });`,
            "rawConsole.log('STEP_CODE ' + r.code + ' ' + r.result);",
            'process.exit(0);',
        ].join('\n'));
        const child = Bun.spawnSync(['bun', join(dir, 'child.ts')], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', windowsHide: true, timeout: 20_000 });
        const output = child.stdout.toString() + child.stderr.toString();
        expect(output).not.toContain('Maximum call stack size exceeded');
        expect(output).toContain('STEP_CODE 0 RESULT ok nested');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}, 30_000);
