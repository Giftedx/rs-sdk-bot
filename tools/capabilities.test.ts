// The capability registry stays true and findable: each path it names exists, each check names test files that
// exist, the plan tables are the current render, and the owner's own phrasings find the right entries.
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brief, BRIEF_MAX } from './brief';
import { CAPABILITIES, type Capability } from './capability-registry';
import {
    duplicateBodies, entryStatus, functionBodies, generatedBlocks, ideaLines, parallelCopies, referencesIn, regenerate, REPO, repoReader, search, searchDocs, sourceFiles, stem, terms,
} from './capabilities';

const read = repoReader();
const files = sourceFiles();
const docs = searchDocs(REPO, read, files);

test('each registry entry names paths that exist, a unique ID, owner words or a code audit source, and a check', () => {
    const problems: string[] = [];
    const ids = new Set<string>();
    for (const e of CAPABILITIES) {
        if (!/^(OI|CA|PC|SP|UF|DU)-\d+$/.test(e.id)) problems.push(`${e.id}: the ID is not OI-, CA-, PC-, SP-, UF- or DU-<n>`);
        if (ids.has(e.id)) problems.push(`${e.id}: duplicate ID`);
        ids.add(e.id);
        if (e.id.startsWith('OI-') && (e.owner === 'code audit' || !e.owner.length)) problems.push(`${e.id}: an owner idea quotes the owner`);
        if (e.id.startsWith('PC-') && (e.owner !== 'code audit' || !e.source || !e.copies)) problems.push(`${e.id}: a parallel copies entry names its source and its copies`);
        if (/^(CA|SP|UF|DU)-/.test(e.id) && !e.source) problems.push(`${e.id}: a code audit entry names its source`);
        if (e.id.startsWith('OI-') && !e.places.length) problems.push(`${e.id}: an owner idea lists its whole scope as places`);
        const paths = [...e.modules, ...e.places.flatMap(p => p.files), ...(e.copies?.members.map(m => m.path) ?? [])];
        for (const p of paths) if (read(p) === null) problems.push(`${e.id}: missing ${p}`);
        for (const p of e.places) for (const v of p.via ?? []) if (read(v) === null) problems.push(`${e.id}: missing via ${v}`);
        const words = e.check.split(/\s+/);
        if (words[0] !== 'bun') problems.push(`${e.id}: the check is not a bun command`);
        if (words[1] === 'test') for (const w of words.slice(2)) if (read(w) === null && !w.startsWith('-')) problems.push(`${e.id}: missing test file ${w}`);
    }
    expect(problems).toEqual([]);
});

// No code can say when such a place is served, so its text stays in each brief after the gap is closed. Never raise the number.
const PLACES_WITHOUT_FILE = 339;
test('a new place names its file, or it is an account or an act of the owner', () => {
    const open = CAPABILITIES.flatMap(e => e.places.filter(p => !p.files.length && p.kind !== 'account' && p.kind !== 'owner').map(p => `${e.id}: ${p.place}`));
    expect(open.length, `a place without a file. The last ones:\n${open.slice(-3).join('\n')}`).toBeLessThanOrEqual(PLACES_WITHOUT_FILE);
});

test('the generated tables are current (bun tools/capabilities.ts --write)', () => {
    for (const [file, blocks] of Object.entries(generatedBlocks(read, files))) {
        const text = read(file)!.replace(/\r\n/g, '\n');
        expect(regenerate(text, blocks, file)).toBe(text);
    }
});

// Real owner phrasings from the transcripts (.practice/owner-ideas-audit/why-fixes-failed.md, C1 and C2): each found
// nothing with the substring search, and each must find its entry and the code that serves it.
test.each<[string, string[], string | null]>([
    ['spotters', ['OI-1'], 'packages/workers/src/combat/npc-spot.ts'],
    ['busy resources', ['OI-1'], 'packages/core/src/site-census.ts'],
    ['contested', ['OI-1'], 'packages/core/src/gather/respawn-race.ts'],
    ['rival', ['OI-1'], 'packages/core/src/rival-feed.ts'],
    ['wait offline', ['OI-1'], 'packages/core/src/wait-offline.ts'],
    ['all respawns and stock', ['OI-1'], null],
    ['blind-act', ['OI-1'], 'packages/core/src/gather/respawn-race.ts'],
    ['reinventing the wheel', ['OI-23'], null],
    ['merge on green', ['OI-2'], null],
])('the owner phrase "%s" finds its entries and code', (phrase, ids, file) => {
    const r = search(phrase, docs, { ownerWords: 5, taskMap: 5, files: 12 });
    const found = r.entries.map(h => h.doc.key);
    for (const id of ids) expect(found).toContain(id);
    if (file) expect(r.files.map(h => h.doc.key)).toContain(file);
});

test('stems join plurals and verb forms', () => {
    expect(stem('spotters')).toBe(stem('spotter'));
    expect(stem('contested')).toBe(stem('contest'));
    expect(stem('resources')).toBe(stem('resource'));
    expect(stem('respawns')).toBe(stem('respawn'));
    expect(terms('busyResources and the offline')).toEqual([stem('busy'), stem('resources'), stem('offline')]);
});

test('a barrel import counts the module behind it that exports the imported name, and no other', () => {
    const dir = mkdtempSync(join(tmpdir(), 'capabilities-'));
    try {
        mkdirSync(join(dir, 'packages/core/src/gather'), { recursive: true });
        writeFileSync(join(dir, 'packages/core/src/gather/race.ts'), 'export function raceTake() {}\n');
        writeFileSync(join(dir, 'packages/core/src/gather/plan.ts'), 'export function plan() {}\n');
        writeFileSync(join(dir, 'packages/core/src/gather.ts'), "export { raceTake } from './gather/race';\nexport * from './gather/plan';\n");
        writeFileSync(join(dir, 'packages/core/src/a.ts'), "import { raceTake } from './gather';\n");
        writeFileSync(join(dir, 'packages/core/src/b.ts'), "import { plan } from './gather';\n// import { raceTake } from './gather/race';\n");
        const r = repoReader(dir);
        expect(referencesIn('packages/core/src/a.ts', r('packages/core/src/a.ts')!, r).has('packages/core/src/gather/race.ts')).toBe(true);
        const b = referencesIn('packages/core/src/b.ts', r('packages/core/src/b.ts')!, r);
        expect(b.has('packages/core/src/gather/race.ts')).toBe(false);
        expect(b.has('packages/core/src/gather/plan.ts')).toBe(true);

        const entry: Capability = {
            id: 'OI-99', title: 't', owner: [{ words: 'w', source: 's' }], words: [], scope: 's', check: 'bun test', next: 'n',
            modules: ['packages/core/src/gather/race.ts'],
            places: [
                { place: 'a', kind: 'worker', files: ['packages/core/src/a.ts'] },
                { place: 'b', kind: 'worker', files: ['packages/core/src/b.ts'] },
                { place: 'both', kind: 'worker', files: ['packages/core/src/a.ts', 'packages/core/src/b.ts'] },
                { place: 'matched', kind: 'account', files: ['packages/core/src/b.ts'], match: 'import \\{ plan \\}' },
                { place: 'missing', kind: 'worker', files: ['packages/core/src/none.ts'] },
            ],
            copies: { job: 'races', members: [{ path: 'packages/core/src/gather/race.ts', symbol: 'function raceTake' }], detect: 'function plan\\b' },
        };
        const st = entryStatus(entry, r);
        expect(st.served.map(s => s.place.place)).toEqual(['a', 'matched']);
        expect(st.unserved.map(s => s.place.place)).toEqual(['b', 'both', 'missing']);
        expect(st.unserved.find(s => s.place.place === 'missing')!.missing).toEqual(['packages/core/src/none.ts']);
        expect(parallelCopies(entry, sourceFiles(dir), r)).toEqual(['packages/core/src/gather/race.ts', 'packages/core/src/gather/plan.ts']);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the loop screen prints at most 5 idea lines, each with its brief command', () => {
    const lines = ideaLines(read, 5);
    expect(lines.length).toBeLessThanOrEqual(5);
    for (const l of lines) expect(l).toMatch(/^ideas /);
    expect(lines.some(l => l.includes('OI-1') && l.includes('bun tools/brief.ts OI-1'))).toBe(true);
    expect(ideaLines(read, 1).length).toBeLessThanOrEqual(1);
});

test('the brief of an owner phrase carries the entry, its places not served yet, its modules and its check', () => {
    const text = brief('dedicated spotters');
    expect(text).toContain('### OI-1');
    expect(text).toContain('Not served yet');
    expect(text).toContain('packages/workers/src/combat/npc-spot.ts');
    expect(text).toContain('Cheapest check: bun test');
    expect(brief('PC-8')).toContain('Parallel copies');
});

test('the brief of a common phrase stays short: the files first, three entries in full, one line for each of the next twelve', () => {
    const text = brief('new ironman account live run'), lines = text.split('\n');
    expect(text.length).toBeLessThan(BRIEF_MAX);
    expect(lines.filter(l => l.startsWith('### ')).length).toBe(3);
    expect(lines.filter(l => /^- [A-Z]+-\d+ .* not served$/.test(l)).length).toBe(12);
    expect(text).toMatch(/^- and \d+ more\. Use more exact words/m);
    expect(lines.findIndex(l => l.startsWith('Nearest source files'))).toBeLessThan(lines.findIndex(l => l.startsWith('### ')));
    const shown = lines.flatMap(l => /^(?:###|-) ([A-Z]+-\d+) /.exec(l)?.[1] ?? []);
    expect(new Set(shown).size).toBe(shown.length);
    expect(brief('OI-1').length).toBeGreaterThan(5_000);
});

test('the duplicate body scan finds a function copied into another file, identical or near', () => {
    const long = Array.from({ length: 12 }, (_, i) => `    const v${i} = input * ${i} + offset;`).join('\n');
    const files: Record<string, string> = {
        'packages/core/src/a.ts': `export function shared(input: number, offset: number): { n: number } {\n${long}\n    return { n: v1 };\n}\n`,
        'tools/b.ts': `function shared(input: number, offset: number) {\n${long}\n    return { n: v1 };\n}\n`,
        'tools/c.ts': `// a comment\nfunction near(input: number, offset: number) {\n${long}\n    return { n: v2 };\n}\n`,
        'tools/d.ts': `function near(input: number, offset: number) {\n${long}\n    return { n: v3 };\n}\n`,
        'scripts/generated/e.ts': `function shared(input: number, offset: number) {\n${long}\n}\n`,
    };
    expect(functionBodies(files['packages/core/src/a.ts']!).map(f => f.name)).toEqual(['shared']);
    const found = duplicateBodies(Object.keys(files), f => files[f] ?? null);
    expect(found.identical).toEqual(['shared: packages/core/src/a.ts, tools/b.ts']);
    expect(found.near).toEqual(['near: tools/c.ts, tools/d.ts', 'shared: packages/core/src/a.ts, tools/b.ts']);
});
