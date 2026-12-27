import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { isReceiptFile, readZipFile, targetOf, zipFiles, type ReadRange } from './run-files';

test('the receipt set keeps every actor and intermediate save, without the duplicate telemetry streams', () => {
    const dir = 'seed-17/trace/03-thieve-knights/';
    for (const f of ['report.json', 'route-manifest.json', '01-x.bench.log', '01-x.log', '01-x.modules.json', '01-x.sav']) {
        expect(isReceiptFile('seed-17/' + f)).toBe(true);
    }
    for (const f of ['main-2.ticks', 'other-3.ticks', 'plan-01-x.sav', 'engine.actions', 'packets-main.jsonl', 'partner-1-packets-trade.jsonl']) expect(isReceiptFile(dir + f)).toBe(true);
    for (const f of ['main.ticks.ndjson.gz', 'ticks/tool/main.ticks', 'other.sav.shops.json', '../../secret.sav']) {
        expect(isReceiptFile(dir + f)).toBe(false);
    }
});

const LOG = 'a line of the worker log\n'.repeat(5_000);

/** A zip as GitHub keeps it: the local headers have an extra field, and the sizes stand in the central directory. */
function zip(files: { name: string; text: string; stored?: boolean }[], comment = ''): Buffer {
    const parts: Buffer[] = [], directory: Buffer[] = [];
    let offset = 0;
    for (const f of files) {
        const name = Buffer.from(f.name), raw = Buffer.from(f.text), body = f.stored ? raw : deflateRawSync(raw), extra = Buffer.alloc(9, 7);
        const local = Buffer.alloc(30), entry = Buffer.alloc(46);
        local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(extra.length, 28);
        entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(f.stored ? 0 : 8, 10); entry.writeUInt32LE(body.length, 20);
        entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
        parts.push(local, name, extra, body);
        directory.push(entry, name);
        offset += local.length + name.length + extra.length + body.length;
    }
    const list = Buffer.concat(directory), end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(list.length, 12); end.writeUInt32LE(offset, 16); end.writeUInt16LE(comment.length, 20);
    return Buffer.concat([...parts, list, end, Buffer.from(comment)]);
}

/** Answers ranges of `bytes` as the storage does, the later parts first, and counts them. */
function storage(bytes: Buffer) {
    const asked: [number, number][] = [];
    const read: ReadRange = async (from, to) => {
        asked.push([from, to]);
        await Bun.sleep(Math.max(0, 6 - asked.length));
        return new Uint8Array(bytes.subarray(from, to + 1));
    };
    return { read, asked, size: bytes.length };
}

const FILES = [{ name: 'seed-9/', text: '' }, { name: 'seed-9/output/worker.log', text: LOG }, { name: 'seed-9/report.json', text: '{"ok":false}', stored: true }];

test('the list has each file with its size, and no folder', async () => {
    const s = storage(zip(FILES, 'a comment'));
    expect((await zipFiles(s.read, s.size)).map(f => [f.name, f.size])).toEqual([['seed-9/output/worker.log', LOG.length], ['seed-9/report.json', 12]]);
    expect(s.asked).toHaveLength(1);
});

test('one file comes in one request, and the rest of the artifact stays there', async () => {
    const far = zip([...FILES, { name: 'trace', text: Array.from({ length: 60_000 }, (_, i) => i * i).join(), stored: true }]);
    const s = storage(far), files = await zipFiles(s.read, s.size);
    s.asked.length = 0;
    expect(new TextDecoder().decode(await readZipFile(s.read, files[0]!, s.size))).toBe(LOG);
    expect(new TextDecoder().decode(await readZipFile(s.read, files[1]!, s.size))).toBe('{"ok":false}');
    expect(s.asked).toHaveLength(2);
    expect(s.asked.reduce((n, [from, to]) => n + to - from + 1, 0)).toBeLessThan(s.size / 50);
});

test('the parts of a large file join in their order', async () => {
    const s = storage(zip(FILES)), files = await zipFiles(s.read, s.size);
    expect(new TextDecoder().decode(await readZipFile(s.read, files[0]!, s.size, 100))).toBe(LOG);
    expect(s.asked.length).toBeGreaterThan(3);
});

test('a short answer and a file that is no zip are errors', async () => {
    const bytes = zip(FILES), s = storage(bytes), files = await zipFiles(s.read, s.size);
    const short: ReadRange = async (from, to) => (await s.read(from, to)).subarray(0, 60);
    await expect(readZipFile(short, files[0]!, s.size)).rejects.toThrow('bytes came');
    const text = storage(Buffer.from('not found'.repeat(20)));
    await expect(zipFiles(text.read, text.size)).rejects.toThrow('the artifact is no zip');
});

test('a name that leads out of the folder is refused', () => {
    expect(targetOf('/tmp/run', 'seed-9/report.json')).toBe(resolve('/tmp/run/seed-9/report.json'));
    for (const name of ['../report.json', 'seed-9/../../x', resolve('/etc/x')]) expect(() => targetOf('/tmp/run', name)).toThrow('leads out of the folder');
});
