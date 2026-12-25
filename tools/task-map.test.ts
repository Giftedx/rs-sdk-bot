// The task map tables stay true: every command names a file that exists, every `bun run` script is in package.json,
// every flag appears in the source of the file it runs, and every home path exists.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { capabilityRows, OWNER_IDEAS_FILE, OWNER_IDEAS_HEADING, OWNER_WORDS_FILE, OWNER_WORDS_HEADING, tableRows, TASK_MAP_FILE, TASK_MAP_HEADING } from './script-index';

const repo = resolve(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(repo, rel), 'utf8');
const pkgScripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;

// `a/{b,c}.ts` -> `a/b.ts`, `a/c.ts` (one brace group per token).
function expand(token: string): string[] {
    const m = /^(.*)\{([^}]+)\}(.*)$/.exec(token);
    return m ? m[2]!.split(',').map((p) => `${m[1]}${p}${m[3]}`) : [token];
}

const codeSpans = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);

// Problems of one command: a missing file, a missing `bun run` script, or a flag absent from the file it runs.
export function commandProblems(command: string): string[] {
    const words = command.split(/\s+/);
    if (words[0] !== 'bun') return [];
    let file: string | undefined;
    if (words[1] === 'run') {
        const script = pkgScripts[words[2] ?? ''];
        if (!script) return [`no package.json script "${words[2]}"`];
        file = script.split(/\s+/).find((w) => /\.(ts|js|mjs)$/.test(w));
    } else if (words[1] === 'test') {
        return words.slice(2).filter((w) => !w.startsWith('-') && !existsSync(join(repo, w))).map((w) => `missing test file ${w}`);
    } else {
        file = words[1];
    }
    if (!file) return [];
    if (!existsSync(join(repo, file))) return [`missing file ${file}`];
    // A route chain with no --to bound runs every segment locally; AGENTS.md sends whole chains to hosted runners.
    if (file === 'scripts/measure/route-chain.ts' && !words.includes('--to')) {
        return [`${file} without --to runs the whole chain locally; use bun tools/hosted-route.ts`];
    }
    const src = read(file);
    return words.filter((w) => /^--[a-z]/.test(w) && !src.includes(w)).map((w) => `${file} has no ${w}`);
}

test('the script contract task map: commands, scripts, flags and homes exist', () => {
    const rows = tableRows(read(TASK_MAP_FILE), TASK_MAP_HEADING);
    expect(rows.length).toBeGreaterThan(15);
    const problems: string[] = [];
    for (const cells of rows) {
        expect(cells).toHaveLength(5);
        const [need, entry, home, , check] = cells as [string, string, string, string, string];
        for (const cmd of [...codeSpans(entry), ...codeSpans(check)]) problems.push(...commandProblems(cmd).map((p) => `${need}: ${p}`));
        if (!codeSpans(check).length) problems.push(`${need}: no cheapest check command`);
        for (const span of codeSpans(home)) {
            if (span.startsWith('bun ') || !span.includes('/')) continue;
            for (const p of expand(span)) if (!existsSync(join(repo, p))) problems.push(`${need}: missing home ${p}`);
        }
    }
    expect(problems).toEqual([]);
});

test('the research index task lookup: entry points and checks exist', () => {
    const rows = tableRows(read('research/INDEX.md'), 'Task lookup');
    expect(rows.length).toBeGreaterThan(15);
    const problems: string[] = [];
    for (const cells of rows) {
        expect(cells).toHaveLength(4);
        for (const cmd of [...codeSpans(cells[2]!), ...codeSpans(cells[3]!)]) problems.push(...commandProblems(cmd).map((p) => `${cells[0]}: ${p}`));
    }
    expect(problems).toEqual([]);
});

test('the glossary owner words: each row names a glossary entry and a start that exists', () => {
    const glossary = read(OWNER_WORDS_FILE);
    const rows = tableRows(glossary, OWNER_WORDS_HEADING);
    expect(rows.length).toBeGreaterThan(20);
    const entries = new Set([...glossary.matchAll(/^\*\*(.+?)\*\*:\s*$/gm)].map((m) => m[1]!));
    const problems: string[] = [];
    for (const cells of rows) {
        expect(cells).toHaveLength(3);
        const [said, term, start] = cells as [string, string, string];
        for (const name of term.split(/,\s*/)) if (!entries.has(name.trim())) problems.push(`${said}: no glossary entry **${name.trim()}**`);
        if (!codeSpans(start).length && !/\]\([^)]+\)/.test(start)) problems.push(`${said}: no start command, file or link`);
        for (const span of codeSpans(start)) {
            if (span.startsWith('bun ')) problems.push(...commandProblems(span).map((p) => `${said}: ${p}`));
            else if (span.includes('/') && !existsSync(join(repo, span.replace(/ .*$/, '')))) problems.push(`${said}: missing ${span}`);
        }
    }
    expect(problems).toEqual([]);
    expect(capabilityRows(glossary, ['wasted', 'ticks'], OWNER_WORDS_HEADING).length).toBeGreaterThan(0);
});

// An owner idea row, generated from tools/capability-registry.ts: ID, owner words, whole scope, modules, the places
// that the code serves now and does not serve yet (computed), next consumer.
test('the owner ideas table: each row names modules that exist, owner words for an OI row, and a place it is not used yet or "none"', () => {
    const rows = tableRows(read(OWNER_IDEAS_FILE), OWNER_IDEAS_HEADING);
    expect(rows.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const cells of rows) {
        expect(cells).toHaveLength(7);
        const [id, words, , modules, , notYet, consumer] = cells as [string, string, string, string, string, string, string];
        if (!/^(OI|CA|DU)-\d+$/.test(id)) problems.push(`${id}: the ID is not OI-, CA- or DU-<n>`);
        if (id.startsWith('OI-') && !words.includes('"')) problems.push(`${id}: no quoted owner words`);
        const paths = codeSpans(modules).filter((s) => s.includes('/'));
        for (const span of paths) for (const p of expand(span)) if (!existsSync(join(repo, p))) problems.push(`${id}: missing ${p}`);
        if (!notYet.trim()) problems.push(`${id}: empty "not used yet"`);
        if (!consumer.trim()) problems.push(`${id}: no next consumer`);
    }
    expect(problems).toEqual([]);
});

test('commandProblems flags a missing file, script and flag', () => {
    expect(commandProblems('bun tools/no-such-tool.ts')).toEqual(['missing file tools/no-such-tool.ts']);
    expect(commandProblems('bun run no-such-script')).toEqual(['no package.json script "no-such-script"']);
    expect(commandProblems('bun tools/script-index.ts --no-such-flag')).toEqual(['tools/script-index.ts has no --no-such-flag']);
    expect(commandProblems('bun tools/script-index.ts --capability')).toEqual([]);
    expect(commandProblems('bun scripts/measure/route-chain.ts ironman-plan-stages')).toEqual([
        'scripts/measure/route-chain.ts without --to runs the whole chain locally; use bun tools/hosted-route.ts',
    ]);
});

test('capabilityRows finds rows by word', () => {
    const rows = capabilityRows(read(TASK_MAP_FILE), ['gear']);
    expect(rows.length).toBe(1);
    expect(rows[0]).toContain('tools/gear.ts');
});
