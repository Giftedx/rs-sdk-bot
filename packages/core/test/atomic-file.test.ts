import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExclusiveAtomic, writeAtomicFile, writeAtomicFileAsync } from '../src/atomic-file';

// A full disk creates the file and then refuses its bytes.
const fullDisk = (tmp: string) => {
    writeFileSync(tmp, '');
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
};

test('a write that a full disk refuses keeps the old content and leaves no temporary file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atomic-file-')), file = join(dir, 'state.json');
    try {
        writeAtomicFile(file, '{"v":1}');
        expect(() => writeAtomicFile(file, '{"v":2}', { write: fullDisk })).toThrow('ENOSPC');
        await expect(writeAtomicFileAsync(file, '{"v":2}', { write: async tmp => fullDisk(tmp) })).rejects.toThrow('ENOSPC');
        expect(() => createExclusiveAtomic(join(dir, 'lock.json'), '{}', { write: fullDisk })).toThrow('ENOSPC');
        expect(readFileSync(file, 'utf8')).toBe('{"v":1}');
        expect(existsSync(join(dir, 'lock.json'))).toBe(false);
        expect(readdirSync(dir)).toEqual(['state.json']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an async write that is no longer wanted leaves the old content and no temporary file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atomic-file-')), file = join(dir, 'state.json');
    try {
        writeAtomicFile(file, '{"v":1}');
        let wanted = true;
        await writeAtomicFileAsync(file, '{"v":2}', { shouldCommit: () => wanted, write: async (tmp, text) => { writeFileSync(tmp, text); wanted = false; } });
        expect(readFileSync(file, 'utf8')).toBe('{"v":1}');
        expect(readdirSync(dir)).toEqual(['state.json']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});
