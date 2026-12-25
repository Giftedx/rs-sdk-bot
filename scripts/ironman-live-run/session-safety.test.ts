import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('a write that a full disk refuses outside every catch does not end the run; any other stray error still does', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'process-hooks-')), child = join(dir, 'child.ts');
    writeFileSync(child, `
        import { installSafeProcessHooks } from ${JSON.stringify(resolve(import.meta.dir, 'session-safety.ts'))};
        installSafeProcessHooks(() => []);
        const full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', path: 'status.json' });
        void Promise.reject(full());
        setTimeout(() => { throw full(); }, 10);
        setTimeout(() => { console.log('ALIVE'); throw new TypeError('script fault'); }, 100);
        setTimeout(() => console.log('NEVER'), 10_000);
    `);
    try {
        const p = Bun.spawn(['bun', child], { stdout: 'pipe', stderr: 'pipe', windowsHide: true });
        const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
        expect(out.trim()).toBe('ALIVE');
        expect(err.match(/^LOG_LOST .*$/gm)).toEqual(['LOG_LOST status.json: ENOSPC; the program goes on']);
        expect(err).toContain('[session-safety] uncaughtException: ');
        expect(err).toContain('script fault');
        expect(code).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
}, 20_000);
