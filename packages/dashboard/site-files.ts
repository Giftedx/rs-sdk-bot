import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, unlinkSync, rmdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

// Mirror the publisher's generated site, including removals. Compare bytes, since Git checkout times
// differ and a same-size edit or a failed publish can leave either side newer.
export function syncSiteFiles(source: string, target: string, generated: Map<string, Buffer>) {
    const root = resolve(target);
    const src = resolve(source);
    if (src === root || src.startsWith(root + sep) || root.startsWith(src + sep) ||
        !lstatSync(src).isDirectory() || !lstatSync(root).isDirectory()) throw Error('Invalid site directories');
    const wanted = new Map<string, string | Buffer>();
    const walk = (dir: string, prefix: string, visit: (path: string, name: string, directory: boolean) => void) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.toLowerCase() === '.git') continue;
            if (!entry.isFile() && !entry.isDirectory()) throw Error('Unsupported site entry: ' + entry.name);
            const name = prefix + entry.name, path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path, name + '/', visit);
            visit(path, name, entry.isDirectory());
        }
    };
    walk(src, '', (path, name, dir) => { if (!dir) wanted.set(name, path); });
    for (const [name, bytes] of generated) {
        if (name.split('/').some(n => !n || n === '.' || n === '..' || n.toLowerCase() === '.git' || /[\\:]/.test(n)))
            throw Error('Invalid generated site path');
        wanted.set(name, bytes);
    }
    const dirs = new Set<string>();
    for (const name of wanted.keys()) {
        for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) dirs.add(name.slice(0, i));
    }
    const left = Buffer.allocUnsafe(64 * 1024), right = Buffer.allocUnsafe(left.length);
    const matches = (from: string | Buffer, path: string) => {
        if (!existsSync(path)) return false;
        const size = typeof from === 'string' ? lstatSync(from).size : from.length;
        if (lstatSync(path).size !== size) return false;
        const dest = openSync(path, 'r');
        let input: number | undefined;
        try {
            if (typeof from === 'string') input = openSync(from, 'r');
            for (let at = 0; at < size; at += left.length) {
                const n = Math.min(left.length, size - at);
                if (readSync(dest, right, 0, n, at) !== n) return false;
                if (typeof from === 'string' && readSync(input!, left, 0, n, at) !== n) return false;
                const bytes = typeof from === 'string' ? left.subarray(0, n) : from.subarray(at, at + n);
                if (!bytes.equals(right.subarray(0, n))) return false;
            }
            return true;
        } finally { closeSync(dest); if (input !== undefined) closeSync(input); }
    };
    let written = 0, removed = 0;
    walk(root, '', (path, name, dir) => {
        if (dir) { if (!dirs.has(name)) rmdirSync(path); }
        else if (!wanted.has(name)) { unlinkSync(path); removed++; }
    });
    for (const dir of dirs) mkdirSync(join(root, dir), { recursive: true });
    for (const [name, from] of wanted) {
        const path = join(root, name);
        if (matches(from, path)) continue;
        if (typeof from === 'string') copyFileSync(from, path);
        else writeFileSync(path, from);
        written++;
    }
    return { written, removed };
}
