import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleRsWorldRequest, lookupAsset } from './serve-rsworld';

test('lookupAsset rejects malformed URI encodings with 400 and blocks parent traversal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rsworld-'));
    try {
        const buildDir = join(dir, 'build');
        mkdirSync(join(dir, 'caches'), { recursive: true });
        mkdirSync(buildDir, { recursive: true });
        writeFileSync(join(buildDir, 'index.html'), '<h1>ok</h1>');
        writeFileSync(join(dir, 'caches', 'map.dat'), 'map');

        expect(lookupAsset('/%E0%A4%A', dir, buildDir)).toEqual({ ok: false, status: 400 });
        expect(lookupAsset('/../secret.txt', dir, buildDir)).toEqual({ ok: true, path: null });
        expect(lookupAsset('/index.html', dir, buildDir)).toEqual({ ok: true, path: join(buildDir, 'index.html') });
        expect(lookupAsset('/caches/map.dat', dir, buildDir)).toEqual({ ok: true, path: join(dir, 'caches', 'map.dat') });

        const badRes = handleRsWorldRequest(new Request('http://127.0.0.1:3000/%E0%A4%A'), dir, buildDir);
        expect(badRes.status).toBe(400);
        const okRes = handleRsWorldRequest(new Request('http://127.0.0.1:3000/'), dir, buildDir);
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
