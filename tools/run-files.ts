// Lists the files that a hosted run kept, and takes single files without the download of the whole artifact. A whole route
// with --trace keeps over 200 MB for each seed, and the log of its worker has 2 MB.
//
// Usage: bun tools/run-files.ts <run id> [words ...] [--artifact <word>] [--receipts] [--get]
//   words        only the files whose path holds each word, such as: bun tools/run-files.ts 51772211414 output .log
//   --artifact   only the artifacts whose name holds this word, such as s9
//   --receipts   select the route files used by tools/ironman-receipts.ts, including qualification inputs
//   --get        writes the files to .practice/run-files/<run id>/<artifact>/. Without it the tool prints the list
// Exit code 0 when a file was found, 1 when none was, 2 for wrong arguments or a run that kept no artifact.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { gh, mapConcurrent, repo, ROOT } from './route-runs';

/** Reads the bytes from..to (both included) of the zip. */
export type ReadRange = (from: number, to: number) => Promise<Uint8Array>;
export interface ZipFile { name: string; size: number; packed: number; offset: number; deflated: boolean }

const PART = 2 << 20;
const CONNECTIONS = 8;
/** The end record of a zip has 22 bytes and at most 65,535 bytes of comment. */
const END_RECORD = 22 + 65_535;
/** The most bytes that the name and the extra fields of a local file header take in a GitHub artifact. */
const HEADER_ROOM = 1_024;
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The files of a zip, from its central directory. */
export async function zipFiles(read: ReadRange, size: number): Promise<ZipFile[]> {
    const from = Math.max(0, size - END_RECORD), tail = await read(from, size - 1), end = view(tail);
    let at = tail.length - 22;
    while (at >= 0 && end.getUint32(at, true) !== 0x06054b50) at--;
    if (at < 0) throw Error('the artifact is no zip');
    const count = end.getUint16(at + 10, true), length = end.getUint32(at + 12, true), start = end.getUint32(at + 16, true);
    if (start === 0xffffffff || count === 0xffff) throw Error('the artifact is a zip64 file, which this tool does not read');
    const directory = start >= from ? tail.subarray(start - from, start - from + length) : await read(start, start + length - 1);
    const d = view(directory), files: ZipFile[] = [];
    for (let i = 0, p = 0; i < count; i++) {
        const nameLength = d.getUint16(p + 28, true);
        files.push({
            name: new TextDecoder().decode(directory.subarray(p + 46, p + 46 + nameLength)),
            deflated: d.getUint16(p + 10, true) === 8,
            packed: d.getUint32(p + 20, true), size: d.getUint32(p + 24, true), offset: d.getUint32(p + 42, true),
        });
        p += 46 + nameLength + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    }
    return files.filter(f => !f.name.endsWith('/'));
}

/** The bytes of one file. A large file comes in parts over several connections, because one connection is slow. */
export async function readZipFile(read: ReadRange, file: ZipFile, size: number, part = PART): Promise<Uint8Array> {
    const last = Math.min(size, file.offset + 30 + HEADER_ROOM + file.packed) - 1;
    const starts = Array.from({ length: Math.ceil((last + 1 - file.offset) / part) }, (_, i) => file.offset + i * part);
    const bytes = Buffer.concat(await mapConcurrent(starts, CONNECTIONS, from => read(from, Math.min(last, from + part - 1))));
    const header = view(bytes), body = 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const packed = bytes.subarray(body, body + file.packed);
    if (packed.length !== file.packed) throw Error(`${file.name}: ${packed.length} of ${file.packed} bytes came`);
    return file.deflated ? inflateRawSync(packed) : packed;
}

/** Where `name` of the zip goes below `folder`. A name that leads out of the folder is refused. */
export function targetOf(folder: string, name: string): string {
    const to = resolve(folder, name);
    if (!to.startsWith(resolve(folder) + sep)) throw Error(`the file name ${JSON.stringify(name)} leads out of the folder`);
    return to;
}

async function openArtifact(slug: string, id: number): Promise<{ read: ReadRange; size: number }> {
    // The token goes to api.github.com only. The storage address of the answer carries a signature of its own.
    const token = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
    const answer = await fetch(`https://api.github.com/repos/${slug}/actions/artifacts/${id}/zip`, {
        headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'run-files' }, redirect: 'manual',
    });
    const url = answer.headers.get('location');
    if (!url) throw Error(`GitHub gives no address for artifact ${id}: ${answer.status} ${(await answer.text()).slice(0, 200)}`);
    const get = async (from: number, to: number) => {
        for (let left = 3; ; left--) {
            try {
                const r = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal: AbortSignal.timeout(60_000) });
                if (r.status !== 206) throw Error(`the storage answers ${r.status}`);
                return { bytes: new Uint8Array(await r.arrayBuffer()), size: Number(r.headers.get('content-range')?.split('/')[1]) };
            } catch (error) { if (left <= 0) throw error; }
        }
    };
    const { size } = await get(0, 0);
    return { read: async (from, to) => (await get(from, to)).bytes, size };
}

export function isReceiptFile(name: string): boolean {
    if (!/^seed-\d+\//.test(name)) return false;
    const path = name.slice(name.indexOf('/') + 1);
    return /^(?:report\.json|route-manifest\.json|[^/]+\.(?:log|modules\.json|sav))$/.test(path)
        || /^trace\/[^/]+\/[^/]+\.(?:ticks|sav|actions|jsonl)$/.test(path);
}

async function main(argv: string[]): Promise<number> {
    const start = Date.now();
    const at = argv.indexOf('--artifact'), wanted = at >= 0 ? argv.splice(at, 2)[1] ?? '' : '';
    const receipts = argv.includes('--receipts'), take = argv.includes('--get');
    const [run, ...words] = argv.filter(a => a !== '--get' && a !== '--receipts');
    if (!run || !/^\d+$/.test(run) || words.some(w => w.startsWith('--'))) {
        console.error('usage: bun tools/run-files.ts <run id> [words ...] [--artifact <word>] [--receipts] [--get]');
        return 2;
    }
    const slug = repo();
    const { artifacts } = JSON.parse(gh(['api', `repos/${slug}/actions/runs/${run}/artifacts?per_page=100`])) as { artifacts: { id: number; name: string; expired: boolean }[] };
    const open = artifacts.filter(a => !a.expired && a.name.includes(wanted) && (!receipts || a.name.startsWith('route-chain-')));
    if (!open.length) {
        console.error(`run-files: run ${run} keeps no artifact${wanted ? ` with "${wanted}" in its name` : ''}; it has ${artifacts.map(a => a.name).join(', ') || 'none'}`);
        return 2;
    }
    let found = 0, taken = 0;
    for (const artifact of open) {
        const { read, size } = await openArtifact(slug, artifact.id);
        const files = (await zipFiles(read, size)).filter(f => (!receipts || isReceiptFile(f.name)) && words.every(w => f.name.includes(w)));
        if (!files.length) continue;
        found += files.length;
        console.log(`${artifact.name}  ${(size / 1e6).toFixed(1)} MB`);
        // The receipt set holds hundreds of small files. Large files already use parallel range requests.
        const parallel = receipts && files.every(f => f.packed + HEADER_ROOM + 30 <= PART);
        await mapConcurrent(files, parallel ? CONNECTIONS : 1, async file => {
            if (!take) { console.log(`  ${String(file.size).padStart(11)}  ${file.name}`); return; }
            const to = targetOf(join(ROOT, '.practice', 'run-files', run, artifact.name), file.name);
            const bytes = await readZipFile(read, file, size);
            mkdirSync(dirname(to), { recursive: true });
            writeFileSync(to, bytes);
            taken += file.packed;
            console.log(`  ${to}`);
        });
    }
    console.log(`run-files: ${found} files${take ? `, ${(taken / 1e6).toFixed(1)} MB came` : ''} in ${((Date.now() - start) / 1000).toFixed(1)} s`);
    return found ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
