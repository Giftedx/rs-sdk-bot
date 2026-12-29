// The map objects that changed between two versions of the game, and the places in our code that name them.
//   bun tools/map-diff.ts <old> <new> [--json]
// A version is a commit of vendor/rs-sdk, or a commit of this repository that pins one. Each hit is a click, a stand or a
// spawn that a run finds changed. Reads git only: no engine, no checkout of the old version.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..'), SDK = join(ROOT, 'vendor/rs-sdk'), CONTENT = 'server/content';
export type Kind = 'LOC' | 'NPC' | 'OBJ';
export interface Placement { kind: Kind; id: number; x: number; z: number; level: number; shape: number; angle: number }
export interface LocConfig { name: string; width: number; length: number; blocks: boolean; ops: string }
export interface MapSquare { placements: Placement[]; blocked: Set<string> }
export interface Use { file: string; line: number; text: string }
export interface Hit extends Use { what: string; now: string }

export const tileKey = (x: number, z: number, level = 0): string => `${x},${z},${level}`;

/** One jm2 file. `MAP` rows hold the tile flags (`f1` = no walking), the others hold one object each. */
export function parseSquare(text: string, mapX: number, mapZ: number): MapSquare {
    const out: MapSquare = { placements: [], blocked: new Set() };
    let section = '';
    for (const line of text.split('\n')) {
        const head = /^==== (\w+)/.exec(line);
        if (head) { section = head[1]!; continue; }
        const row = /^(\d+) (\d+) (\d+): (.*)$/.exec(line.trim());
        if (!row) continue;
        const level = Number(row[1]), x = mapX * 64 + Number(row[2]), z = mapZ * 64 + Number(row[3]);
        if (section === 'MAP') {
            const flags = /\bf(\d+)/.exec(row[4]!);
            if (flags && Number(flags[1]) & 1) out.blocked.add(tileKey(x, z, level));
        } else if (section === 'LOC' || section === 'NPC' || section === 'OBJ') {
            const [id, shape = 10, angle = 0] = row[4]!.split(/\s+/).map(Number);
            out.placements.push({ kind: section, id: id!, x, z, level, shape: section === 'LOC' ? shape : 10, angle: section === 'LOC' ? angle : 0 });
        }
    }
    return out;
}

export function parseLocConfigs(texts: readonly string[], ids: ReadonlyMap<string, number>): Map<number, LocConfig> {
    const out = new Map<number, LocConfig>();
    for (const text of texts) {
        let config: LocConfig | null = null;
        for (const raw of text.split('\n')) {
            const line = raw.trim(), head = /^\[(\w+)\]$/.exec(line);
            if (head) {
                const id = ids.get(head[1]!);
                config = id === undefined ? null : { name: head[1]!, width: 1, length: 1, blocks: true, ops: '' };
                if (config) out.set(id!, config);
                continue;
            }
            const eq = line.indexOf('=');
            if (!config || eq < 0) continue;
            const key = line.slice(0, eq), value = line.slice(eq + 1);
            if (key === 'width') config.width = Number(value);
            else if (key === 'length') config.length = Number(value);
            else if (key === 'blockwalk') config.blocks = value !== 'no';
            else if (/^op\d$/.test(key)) config.ops += `${config.ops ? ' ' : ''}${key}=${value}`;
        }
    }
    return out;
}

/** The tiles that an object of shape 10 or 11 stands on. Walls and decorations leave their tile free. */
export function footprint(p: Placement, config: LocConfig | undefined): string[] {
    if (p.kind !== 'LOC' || (p.shape !== 10 && p.shape !== 11) || config?.blocks === false) return [];
    const [w, l] = p.angle % 2 ? [config?.length ?? 1, config?.width ?? 1] : [config?.width ?? 1, config?.length ?? 1];
    const out: string[] = [];
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < l; dz++) out.push(tileKey(p.x + dx, p.z + dz, p.level));
    return out;
}

/** The world tiles that a source text names: `x: 3200, z: 3200`, `[3200, 3200]` and `'3200,3200'`. */
export function tilesIn(text: string): { x: number; z: number; line: number }[] {
    const out: { x: number; z: number; line: number }[] = [];
    text.split('\n').forEach((row, i) => {
        for (const m of row.matchAll(/\bx: ?(\d{4}), ?z: ?(\d{4,5})\b|(?<![\d.])(\d{4}), ?(\d{4,5})(?![\d.])/g)) {
            const x = Number(m[1] ?? m[3]), z = Number(m[2] ?? m[4]);
            if (x >= 1800 && x < 4000 && z >= 2300 && z < 11000) out.push({ x, z, line: i + 1 });
        }
    });
    return out;
}

const NEAR = 12, CLOSE_LINES = 6;
const gap = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export interface World { squares: MapSquare[]; configs: Map<number, LocConfig>; names: Record<Kind, Map<number, string>> }

/** The objects of the squares that one version has and the other does not. */
export function mapChanges(before: World, after: World): { removed: Placement[]; added: Placement[]; blockedNow: Set<string> } {
    const key = (p: Placement) => `${p.kind} ${p.id} ${p.x} ${p.z} ${p.level}`;
    const old = before.squares.flatMap(s => s.placements), now = after.squares.flatMap(s => s.placements);
    const oldKeys = new Set(old.map(key)), nowKeys = new Set(now.map(key));
    const blocked = (w: World): Set<string> => {
        const out = new Set<string>();
        for (const s of w.squares) {
            for (const k of s.blocked) out.add(k);
            for (const p of s.placements) for (const k of footprint(p, w.configs.get(p.id))) out.add(k);
        }
        return out;
    };
    const was = blocked(before), is = blocked(after);
    return { removed: old.filter(p => !nowKeys.has(key(p))), added: now.filter(p => !oldKeys.has(key(p))), blockedNow: new Set([...is].filter(k => !was.has(k))) };
}

export function findHits(before: World, after: World, sources: readonly { file: string; text: string }[]): Hit[] {
    const { removed, added, blockedNow } = mapChanges(before, after), hits: Hit[] = [];
    const label = (p: Placement) => `${p.kind.toLowerCase()} ${p.id} ${(after.names[p.kind].get(p.id) ?? before.names[p.kind].get(p.id)) ?? '?'}`;
    const at = (p: Placement) => `${p.x},${p.z},${p.level}`;
    const nowPlaced = after.squares.flatMap(s => s.placements);
    const fate = (p: Placement): string => {
        const same = nowPlaced.filter(q => q.kind === p.kind && q.id === p.id && q.level === p.level && gap(p, q) <= NEAR).sort((a, b) => gap(p, a) - gap(p, b))[0];
        const swap = added.find(q => q.kind === p.kind && q.x === p.x && q.z === p.z && q.level === p.level);
        return [swap && `tile now has ${label(swap)}`, same ? `nearest now ${at(same)}` : `no other within ${NEAR} tiles`].filter(Boolean).join(', ');
    };
    // Scenery without an option takes no click. What it does to a stand is in `blockedNow`.
    const used = removed.filter(p => p.kind !== 'LOC' || before.configs.get(p.id)?.ops);
    const byTile = new Map<string, Placement[]>();
    for (const p of used) { const k = tileKey(p.x, p.z); byTile.set(k, [...byTile.get(k) ?? [], p]); }
    // The ids in code, and an object of that id near a tile of the same file. A small number is an id only beside a word for it.
    const removedById = new Map<number, Placement[]>();
    for (const p of used) removedById.set(p.id, [...removedById.get(p.id) ?? [], p]);
    const changedOps = new Map<number, string>();
    for (const [id, c] of after.configs) {
        const old = before.configs.get(id);
        if (old && (old.ops !== c.ops || old.width !== c.width || old.length !== c.length || old.blocks !== c.blocks)) {
            changedOps.set(id, `was ${old.ops || 'no option'} ${old.width}x${old.length}${old.blocks ? '' : ' walkable'}, now ${c.ops || 'no option'} ${c.width}x${c.length}${c.blocks ? '' : ' walkable'}`);
        }
    }
    for (const { file, text } of sources) {
        const rows = text.split('\n'), tiles = tilesIn(text), seen = new Set<string>();
        const add = (line: number, what: string, now: string) => {
            const k = `${line} ${what}`;
            if (!seen.has(k)) { seen.add(k); hits.push({ file, line, what, now, text: rows[line - 1]!.trim() }); }
        };
        const exact = new Set<Placement>(), nearSeen = new Set<string>();
        for (const t of tiles) {
            for (const p of byTile.get(tileKey(t.x, t.z)) ?? []) { exact.add(p); add(t.line, `${label(p)} left ${at(p)}`, fate(p)); }
            // Code names no level here, so the ground level counts.
            if (blockedNow.has(tileKey(t.x, t.z))) add(t.line, `tile ${t.x},${t.z} is blocked now`, 'choose another stand');
        }
        rows.forEach((row, i) => {
            if (/^\s*(\/\/|\*)/.test(row)) return;
            for (const m of row.matchAll(/(?<![\d.,#-])\b(\d{2,5})\b(?![.\d])/g)) {
                const id = Number(m[1]);
                const kinds = /npc/i.test(row) ? ['NPC'] : /loc\b|locs?[A-Z_]|_LOC|LOC_|\bid: ?\d|[A-Z_]{3,} = \[?\d/.test(row) ? ['LOC', 'NPC', 'OBJ'] : [];
                if (!kinds.length) continue;
                for (const p of removedById.get(id) ?? []) {
                    if (exact.has(p) || nearSeen.has(label(p)) || !kinds.includes(p.kind) || !tiles.some(t => Math.abs(t.line - i - 1) <= CLOSE_LINES && gap(t, p) <= NEAR)) continue;
                    // One that stands near is found by its id.
                    if (nowPlaced.some(q => q.kind === p.kind && q.id === p.id && q.level === p.level && gap(p, q) <= NEAR)) continue;
                    nearSeen.add(label(p));
                    add(i + 1, `${label(p)} left ${at(p)}, near a tile of this file`, fate(p));
                }
                if (changedOps.has(id) && new RegExp(`\\bid: ?${id}\\b|\\bid === ${id}\\b|\\bloc\\w*\\(${id}\\b|LOC\\w* ?= ?${id}\\b|\\b[a-z]\\w*: ${id}[,} ]`).test(row)) add(i + 1, `loc ${id} ${after.names.LOC.get(id) ?? '?'} changed`, changedOps.get(id)!);
            }
        });
    }
    return hits;
}

const git = (cwd: string, args: string[], input?: string): Buffer => {
    const r = Bun.spawnSync(['git', '-C', cwd, ...args], { stdin: input === undefined ? 'ignore' : Buffer.from(input), windowsHide: true, maxBuffer: 1 << 30 });
    if (!r.success) throw Error(`git ${args.slice(0, 3).join(' ')}: ${r.stderr.toString().trim().slice(0, 200)}`);
    return r.stdout as Buffer;
};
/** Many files of one commit in one git process. */
export function readBlobs(cwd: string, commit: string, paths: readonly string[]): string[] {
    const raw = git(cwd, ['cat-file', '--batch'], paths.map(p => `${commit}:${p}\n`).join(''));
    const out: string[] = [];
    let at = 0;
    for (const _ of paths) {
        const end = raw.indexOf(10, at), head = raw.toString('utf8', at, end), size = / blob (\d+)$/.exec(head)?.[1];
        if (size === undefined) { out.push(''); at = end + 1; continue; }
        out.push(raw.toString('utf8', end + 1, end + 1 + Number(size)));
        at = end + 2 + Number(size);
    }
    return out;
}
const sdkCommit = (ref: string): string => {
    const pin = Bun.spawnSync(['git', '-C', ROOT, 'ls-tree', ref, 'vendor/rs-sdk'], { windowsHide: true }).stdout.toString();
    return /commit ([0-9a-f]{40})/.exec(pin)?.[1] ?? git(SDK, ['rev-parse', `${ref}^{commit}`]).toString().trim();
};
function loadWorld(commit: string, maps: readonly string[]): World {
    const list = git(SDK, ['ls-tree', '-r', '--name-only', commit, CONTENT + '/scripts']).toString().split('\n').filter(f => f.endsWith('.loc'));
    const packs = readBlobs(SDK, commit, ['loc', 'npc', 'obj'].map(k => `${CONTENT}/pack/${k}.pack`)).map(text => new Map(text.split('\n').flatMap(l => {
        const m = /^(\d+)=(\w+)/.exec(l.trim());
        return m ? [[Number(m[1]), m[2]!] as const] : [];
    })));
    const names = { LOC: packs[0]!, NPC: packs[1]!, OBJ: packs[2]! };
    const configs = parseLocConfigs(readBlobs(SDK, commit, list), new Map([...names.LOC].map(([id, name]) => [name, id])));
    const squares = readBlobs(SDK, commit, maps).map((text, i) => { const m = /m(\d+)_(\d+)/.exec(maps[i]!)!; return parseSquare(text, Number(m[1]), Number(m[2])); });
    return { squares, configs, names };
}

if (import.meta.main) {
    const [oldRef, newRef] = process.argv.slice(2).filter(a => !a.startsWith('--'));
    if (!oldRef || !newRef) { console.error('usage: bun tools/map-diff.ts <old commit> <new commit> [--json]'); process.exit(2); }
    const from = sdkCommit(oldRef), to = sdkCommit(newRef);
    const maps = git(SDK, ['diff', '--name-only', from, to, '--', `${CONTENT}/maps`]).toString().split('\n').filter(f => f.endsWith('.jm2'));
    const files = git(ROOT, ['ls-files', 'scripts', 'packages']).toString().split('\n').filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    const hits = findHits(loadWorld(from, maps), loadWorld(to, maps), files.map(file => ({ file, text: readFileSync(join(ROOT, file), 'utf8') })));
    if (process.argv.includes('--json')) console.log(JSON.stringify(hits));
    else {
        let file = '';
        for (const h of hits) {
            if (h.file !== file) console.log(`\n${file = h.file}`);
            console.log(`  ${h.line}: ${h.what}; ${h.now}\n      ${h.text.slice(0, 140)}`);
        }
        console.log(`\nmap-diff: ${maps.length} map squares changed, ${hits.length} hits in ${new Set(hits.map(h => h.file)).size} files`);
    }
}
