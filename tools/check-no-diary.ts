// No-diary rule (AGENTS.md "Keep knowledge small"): docs, plans, research and configs state what is true now. Git
// commits are the only history. This check flags history in prose: dates, before/after wording, update logs and
// attempt stories. Text in backticks, quotes and link targets is exempt (paths, game text, file names). TypeScript
// comments get the date rule only: the wording rules would flag present-tense code words such as "no longer".
// Usage: bun tools/check-no-diary.ts [--list]   exit 1 when a flagged line exists.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const DIARY: { id: string; re: RegExp }[] = [
    { id: 'date', re: /\b20\d\d-[01]\d-[0-3]\d\b/ },
    { id: 'before-after', re: /\((?:was|previously|before|formerly)\b|\b(?:previously|formerly|used to|no longer|anymore|any more)\b/i },
    { id: 'history-verb', re: /\b(?:was|were|has been|have been) (?:replaced|superseded|fixed|retired|removed|added|changed|moved|renamed|dropped|reverted|resolved|flipped|rejected|revoked)\b/i },
    { id: 'update-log', re: /\b(?:update[sd]?\s*[:(]|\*\*resolved\b|superseded\b|earlier (?:finding|version|script|run|claim|plan)|next owner|as of\b)/i },
    { id: 'attempt-story', re: /\b(?:first|second|third|another|retried|earlier|later) (?:attempt|try|tries|pass|session)\b|\b(?:this|last|that) (?:session|night|morning|week)\b|\b(?:today|yesterday|overnight|tonight)\b/i },
    { id: 'run-log', re: /\b(?:each (?:trained|farmed|completed|ran)|(?:trained|farmed)\b[^.\n]{0,120}\bin [\d,]+(?:,\s*[\d,]+)* ticks\b|(?:two|three|four|five|\d+) such (?:ends|runs|attempts)\b|within \d+\s*s of its RESULT\b|over (?:two|three|four|five|\d+) [\d,]+-tick runs\b)/i },
];

// Exempt spans: `code`, "quotes", link targets (...) after ], and bare file paths.
export function prose(line: string): string {
    return line.replace(/`[^`]*`/g, ' ').replace(/"[^"]*"/g, ' ').replace(/\]\([^)]*\)/g, ']').replace(/\S*[\\/]\S*/g, ' ');
}

const DIARY_ANY_RE = new RegExp(DIARY.map(d => `(?:${d.re.source})`).join('|'), 'i');
const FENCE_RE = /^\s*```/;

export function flag(text: string): { line: number; id: string; text: string }[] {
    if (!DIARY_ANY_RE.test(text)) return [];
    const out: { line: number; id: string; text: string }[] = [];
    let fence = false;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        if (raw.includes('```') && FENCE_RE.test(raw)) { fence = !fence; continue; }
        if (fence || !raw || !DIARY_ANY_RE.test(raw)) continue;
        const p = prose(raw);
        for (let j = 0; j < DIARY.length; j++) {
            const d = DIARY[j]!;
            if (d.re.test(p)) { out.push({ line: i + 1, id: d.id, text: raw.trim().slice(0, 160) }); break; }
        }
    }
    return out;
}

// A comment starts at line start or after white space, so the // of a URL is not one.
const DATE = DIARY.find(d => d.id === 'date')!.re;
const LINE_COMMENT_RE = /(?:^|\s)\/\/(.*)$/;
const BLOCK_COMMENT_RE = /^\s*(?:\/\*|\*)(.*)$/;
export function flagComments(text: string): { line: number; id: string; text: string }[] {
    if (!text.includes('20') || !DATE.test(text)) return [];
    const out: { line: number; id: string; text: string }[] = [];
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]!;
        if (!DATE.test(raw)) continue;
        const c = LINE_COMMENT_RE.exec(raw)?.[1] ?? BLOCK_COMMENT_RE.exec(raw)?.[1];
        if (c !== undefined && DATE.test(prose(c))) out.push({ line: i + 1, id: 'date', text: raw.trim().slice(0, 160) });
    }
    return out;
}

// The files the rule covers: hand-written Markdown and TypeScript outside generated and vendored trees, plus
// swarm.json job notes. Agent skills under .claude/skills are covered; the rest of .claude (worktrees, settings) is not.
const SKIP_DIRS = new Set(['node_modules', 'vendor', '.git', '.practice', '.claude', '.superpowers', 'archive']);
const EXTRA_DIRS = ['.claude/skills'];
function walkRoots(root: string, walk: (dir: string) => void): void {
    walk(root);
    for (const d of EXTRA_DIRS) if (existsSync(join(root, d))) walk(join(root, d));
}
function walkCovered(root: string): { md: string[]; ts: string[] } {
    const md: string[] = [];
    const ts: string[] = [];
    const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (SKIP_DIRS.has(e.name)) continue;
            const p = join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith('.md')) {
                const rel = relative(root, p).replace(/\\/g, '/');
                if (!GENERATED.has(rel)) md.push(p);
            } else if (e.name.endsWith('.ts')) {
                const rel = relative(root, p).replace(/\\/g, '/');
                if (!GENERATED.has(rel)) ts.push(p);
            }
        }
    };
    walkRoots(root, walk);
    md.sort();
    ts.sort();
    return { md, ts };
}

export function covered(root: string, ext = '.md'): string[] {
    const files: string[] = [];
    const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (SKIP_DIRS.has(e.name)) continue;
            const p = join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else if (e.name.endsWith(ext) && !GENERATED.has(relative(root, p).replace(/\\/g, '/'))) files.push(p);
        }
    };
    walkRoots(root, walk);
    return files.sort();
}
// Written by generators (do not hand-edit): knowledge/build.ts, planner rank-cli.ts, tools/learn.ts.
const GENERATED = new Set(['knowledge/BUILD.md', 'research/board-ranking.md', 'research/learning-report.md',
    // Attribution notices keep upstream dates and revisions as license evidence.
    'knowledge/ubermouse/NOTICE.md']);

export function check(root: string) {
    const results: { file: string; flags: ReturnType<typeof flag> }[] = [];
    const { md, ts } = walkCovered(root);
    for (const f of md) results.push({ file: relative(root, f).replace(/\\/g, '/'), flags: flag(readFileSync(f, 'utf8')) });
    for (const f of ts) results.push({ file: relative(root, f).replace(/\\/g, '/'), flags: flagComments(readFileSync(f, 'utf8')) });
    const swarm = join(root, 'swarm.json');
    if (existsSync(swarm) && statSync(swarm).isFile()) {
        const plan = JSON.parse(readFileSync(swarm, 'utf8'));
        // Generated job notes are rewritten on every pass, so only hand-written notes are checked.
        const notes = (plan.jobs ?? []).filter((j: { note?: string; autopilot?: string }) => j.note && !j.autopilot).map((j: { note: string; account?: string }, i: number) => ({ line: i + 1, id: 'job-note', text: `${j.account ?? '?'}: ${j.note.slice(0, 120)}` }));
        results.push({ file: 'swarm.json', flags: notes });
    }
    return results.filter(r => r.flags.length);
}

export async function checkAsync(root: string) {
    const results: { file: string; flags: ReturnType<typeof flag> }[] = [];
    const { md, ts } = walkCovered(root);
    const swarm = join(root, 'swarm.json');
    const hasSwarm = existsSync(swarm) && statSync(swarm).isFile();
    const [mdTexts, tsTexts, swarmText] = await Promise.all([
        Promise.all(md.map(f => Bun.file(f).text())),
        Promise.all(ts.map(f => Bun.file(f).text())),
        hasSwarm ? Bun.file(swarm).text() : Promise.resolve(null),
    ]);
    for (let i = 0; i < md.length; i++) {
        const flags = flag(mdTexts[i]!);
        if (flags.length) results.push({ file: relative(root, md[i]!).replace(/\\/g, '/'), flags });
    }
    for (let i = 0; i < ts.length; i++) {
        const flags = flagComments(tsTexts[i]!);
        if (flags.length) results.push({ file: relative(root, ts[i]!).replace(/\\/g, '/'), flags });
    }
    if (swarmText !== null) {
        const plan = JSON.parse(swarmText);
        const notes = (plan.jobs ?? []).filter((j: { note?: string; autopilot?: string }) => j.note && !j.autopilot).map((j: { note: string; account?: string }, i: number) => ({ line: i + 1, id: 'job-note', text: `${j.account ?? '?'}: ${j.note.slice(0, 120)}` }));
        if (notes.length) results.push({ file: 'swarm.json', flags: notes });
    }
    return results;
}

if (import.meta.main) {
    if (process.argv.slice(2).some(a => a === '--help' || a === '-h')) {
        console.log('Usage: bun tools/check-no-diary.ts [--list]');
        process.exit(0);
    }
    const root = resolve(import.meta.dir, '..');
    const results = await checkAsync(root), total = results.reduce((n, r) => n + r.flags.length, 0);
    if (process.argv.includes('--list')) for (const r of results) for (const f of r.flags) console.log(`${r.file}:${f.line} [${f.id}] ${f.text}`);
    else for (const r of results.sort((a, b) => b.flags.length - a.flags.length)) console.log(`${String(r.flags.length).padStart(5)} ${r.file}`);
    console.log(`no-diary: ${total} flagged lines in ${results.length} files`);
    process.exit(total ? 1 : 0);
}
