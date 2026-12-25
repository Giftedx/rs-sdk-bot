// Deterministic drift guard for .claude/skills/ironman-hill-climb/{SKILL.md,reference.md}.
// Verifies tool coverage, cited repo paths and markdown links, CLI flag parity against real tool
// sources (including nested --args flags), frontmatter/line budget, and no-diary compliance.
import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PROTECTED_IRONMAN_ACCOUNTS } from '../packages/core/src/ironman-accounts';
import { extractLinks, headingAnchors } from './check-doc-links';
import { flag as diaryFlag } from './check-no-diary';

const REPO = resolve(import.meta.dir, '..');
const SKILL_DIR = join(REPO, '.claude', 'skills', 'ironman-hill-climb');
const SKILL_FILE = join(SKILL_DIR, 'SKILL.md');
const REF_FILE = join(SKILL_DIR, 'reference.md');

export const EXCLUDED_ROUTE_TICK_TOOLS: Readonly<Record<string, string>> = {
    'tools/route-audit-components.ts': 'internal graph component helper imported only by tools/route-audit.ts',
    'tools/route-table-at.ts': 'internal git-blob loader imported only by tools/hosted-route.ts and tools/route-impact.ts',
};

const CORE_WORKFLOW_MODULES = [
    'scripts/ironman-live-run/plan-stages.ts',
    'scripts/ironman-live-run/stage-table.ts',
    'scripts/ironman-live-run/stage-logs.ts',
    'scripts/ironman-live-run/ready-gate.ts',
    'scripts/ironman-live-run/ready-rows.json',
    'scripts/ironman-live-run/session-plan.ts',
    'scripts/ironman-live-run/live-runner.ts',
    'scripts/ironman-live-run/plan-row-live.ts',
    'scripts/ironman-live-run/owner-hold.ts',
    'scripts/measure/route-chain.ts',
    'scripts/measure/ironman-plan-route.ts',
    'packages/core/src/tick-record.ts',
    'packages/planner/src/ironman-cli.ts',
] as const;

const FLAG_SOURCES: Readonly<Record<string, readonly string[]>> = {
    'scripts/ironman-live-run/live-runner.ts': [
        'packages/core/src/ironman-ready-rows.ts',
        'scripts/ironman-live-run/repeat-failure.ts',
    ],
};

const NESTED_ARGS_SOURCES: Readonly<Record<string, readonly string[]>> = {
    'tools/hosted-route.ts': [
        'tools/hosted-route.ts',
        'scripts/measure/route-chain.ts',
        'tools/route-chain-plan.ts',
    ],
    'tools/hosted-bench.ts': [
        'scripts/measure/aio-practice-bench.ts',
    ],
};

const REPO_PATH_RE = /(?<![A-Za-z0-9_./-])((?:packages|scripts|tools|docs|research|knowledge|patches|\.github|\.claude|vendor\/rs-sdk)\/[A-Za-z0-9_.\-/]+\.(?:jsonl|json|yml|ts|js|md))\b/g;

/** Extracts concrete repo-relative file paths from prose, inline code, and fenced blocks. */
export function extractRepoPaths(markdown: string): string[] {
    const found = new Set<string>();
    for (const m of markdown.matchAll(REPO_PATH_RE)) {
        const raw = m[1]!;
        if (raw.includes('<') || raw.includes('*') || raw.includes('{') || raw.includes('$')) continue;
        if (raw.startsWith('.practice/')) continue;
        found.add(raw);
    }
    return [...found].sort();
}

export interface SkillCommand {
    script: string;
    outerFlags: string[];
    nestedFlags: string[];
    raw: string;
}

function tokenizeCommand(cmd: string): string[] {
    const unescaped = cmd.replaceAll('\\|', '|');
    const tokens: string[] = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    for (const m of unescaped.matchAll(re)) {
        tokens.push(m[1] ?? m[2] ?? m[3]!);
    }
    return tokens;
}

function normalizeFlags(token: string): string[] {
    const clean = token.replace(/^\[+|[\],;.]+$/g, '').replace(/\]+$/g, '');
    if (!clean.startsWith('--')) return [];
    const parts = clean.split('|');
    const out: string[] = [];
    for (const p of parts) {
        const trimmed = p.replace(/^\[+|\]+$/g, '');
        const m = /^(--[a-z][a-z0-9-]*)/.exec(trimmed);
        if (m) out.push(m[1]!);
    }
    return out;
}

function extractCommandSnippets(markdown: string): string[] {
    const snippets: string[] = [];
    const lines = markdown.split(/\r?\n/);
    let inFence = false;
    for (const line of lines) {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            continue;
        }
        if (inFence) {
            const t = line.trim();
            if (/^bun\s+/.test(t)) snippets.push(t);
            continue;
        }
        for (const span of line.matchAll(/`([^`]+)`/g)) {
            const text = span[1]!.trim();
            if (/^bun\s+/.test(text)) snippets.push(text);
        }
    }
    return snippets;
}

/** Extracts `bun <script.ts> ...` and `bun run bench ...` commands with outer and nested `--args` flags. */
export function extractSkillCommands(markdown: string): SkillCommand[] {
    const commands: SkillCommand[] = [];
    for (const raw of extractCommandSnippets(markdown)) {
        const tokens = tokenizeCommand(raw);
        if (tokens[0] !== 'bun') continue;
        let script: string | null = null;
        let argStart = 2;
        if (tokens[1] === 'run' && tokens[2] === 'bench') {
            script = 'scripts/measure/aio-practice-bench.ts';
            argStart = 3;
        } else if (tokens[1] && /^(?:packages|scripts|tools)\/.+\.ts$/.test(tokens[1])) {
            script = tokens[1];
            argStart = 2;
        }
        if (!script) continue;
        const outerFlags: string[] = [];
        const nestedFlags: string[] = [];
        for (let i = argStart; i < tokens.length; i++) {
            const tok = tokens[i]!;
            if (tok === '--args') {
                outerFlags.push('--args');
                const next = tokens[i + 1];
                if (next && !next.startsWith('-- ')) {
                    for (const sub of tokenizeCommand(next)) {
                        nestedFlags.push(...normalizeFlags(sub));
                    }
                    i++;
                }
                continue;
            }
            if (tok === '--set' || tok.startsWith('--set=')) {
                outerFlags.push('--set');
                if (tok === '--set') i++;
                continue;
            }
            outerFlags.push(...normalizeFlags(tok));
        }
        commands.push({ script, outerFlags, nestedFlags, raw });
    }
    return commands;
}

export interface UnknownFlag {
    script: string;
    flag: string;
    scope: 'outer' | 'nested';
    raw: string;
}

function readCached(root: string, cache: Map<string, string>, rel: string): string {
    const hit = cache.get(rel);
    if (hit !== undefined) return hit;
    const abs = join(root, rel);
    const text = existsSync(abs) ? readFileSync(abs, 'utf8') : '';
    cache.set(rel, text);
    return text;
}

function hasFlag(source: string, flag: string): boolean {
    const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${escaped}(?![a-z0-9-])`).test(source);
}

/** Checks every flag cited in skill commands against the target script source (and explicit FLAG_SOURCES). */
export function findUnknownFlags(markdown: string, root = REPO): { commands: SkillCommand[]; checkedFlags: number; unknown: UnknownFlag[] } {
    const cache = new Map<string, string>();
    const commands = extractSkillCommands(markdown);
    const unknown: UnknownFlag[] = [];
    let checkedFlags = 0;

    for (const cmd of commands) {
        const outerText = [cmd.script, ...(FLAG_SOURCES[cmd.script] ?? [])]
            .map(p => readCached(root, cache, p))
            .join('\n');
        for (const f of cmd.outerFlags) {
            checkedFlags++;
            if (!hasFlag(outerText, f)) unknown.push({ script: cmd.script, flag: f, scope: 'outer', raw: cmd.raw });
        }
        if (cmd.nestedFlags.length) {
            const nestedText = (NESTED_ARGS_SOURCES[cmd.script] ?? [cmd.script])
                .map(p => readCached(root, cache, p))
                .join('\n');
            for (const f of cmd.nestedFlags) {
                checkedFlags++;
                if (!hasFlag(nestedText, f)) unknown.push({ script: cmd.script, flag: f, scope: 'nested', raw: cmd.raw });
            }
        }
    }

    return { commands, checkedFlags, unknown };
}

function loadSkillDocs() {
    const skillText = readFileSync(SKILL_FILE, 'utf8');
    const refText = readFileSync(REF_FILE, 'utf8');
    return { skillText, refText, combined: `${skillText}\n${refText}` };
}

test('covers every Ironman, route, tick, and hosted tool plus core workflow modules', () => {
    const { combined } = loadSkillDocs();
    const toolsDir = join(REPO, 'tools');
    const toolFiles = readdirSync(toolsDir)
        .filter(f => /^(?:ironman-|route-|tick-|hosted-).+\.ts$/.test(f) && !f.endsWith('.test.ts'))
        .map(f => `tools/${f}`)
        .sort();

    for (const [excluded, reason] of Object.entries(EXCLUDED_ROUTE_TICK_TOOLS)) {
        expect(existsSync(join(REPO, excluded)), `excluded tool missing: ${excluded}`).toBe(true);
        expect(reason.trim().length).toBeGreaterThan(10);
        expect(combined.includes(excluded), `excluded tool should not be cited: ${excluded}`).toBe(false);
    }

    const missingTools = toolFiles.filter(rel => !(rel in EXCLUDED_ROUTE_TICK_TOOLS) && !combined.includes(rel));
    expect(missingTools).toEqual([]);

    const missingModules = CORE_WORKFLOW_MODULES.filter(rel => !combined.includes(rel));
    expect(missingModules).toEqual([]);
});

test('every cited repo path and relative markdown link exists on disk', () => {
    const { skillText, refText, combined } = loadSkillDocs();
    const paths = extractRepoPaths(combined);
    expect(paths.length).toBeGreaterThan(40);
    const missingPaths = paths.filter(p => !existsSync(join(REPO, p)));
    expect(missingPaths).toEqual([]);

    for (const [file, text] of [[SKILL_FILE, skillText], [REF_FILE, refText]] as const) {
        for (const link of extractLinks(text)) {
            if (/^[a-z][a-z0-9+.-]*:/i.test(link.target)) continue;
            const [relPart, anchor] = link.target.split('#');
            const targetPath = relPart ? resolve(dirname(file), relPart) : file;
            expect(existsSync(targetPath), `${file}:${link.line} broken link ${link.target}`).toBe(true);
            if (anchor && targetPath.endsWith('.md')) {
                const anchors = headingAnchors(readFileSync(targetPath, 'utf8'));
                expect(anchors.has(anchor.toLowerCase()), `${file}:${link.line} broken anchor #${anchor}`).toBe(true);
            }
        }
    }
});

test('every CLI flag cited in skill commands exists in the real tool source', () => {
    const { combined } = loadSkillDocs();
    const { commands, checkedFlags, unknown } = findUnknownFlags(combined, REPO);
    expect(commands.length).toBeGreaterThanOrEqual(20);
    expect(checkedFlags).toBeGreaterThanOrEqual(40);
    expect(unknown).toEqual([]);
});

test('findUnknownFlags catches retired --args on bun run bench and invented hosted-route flags', () => {
    const bad = [
        '```',
        "bun run bench '^extra:route:ironman-plan-stages:01-start$' --seed 9 --args '--profile'",
        'bun tools/hosted-route.ts ironman-plan-stages --not-a-real-flag',
        '```',
    ].join('\n');
    const { unknown } = findUnknownFlags(bad, REPO);
    expect(unknown.map(u => `${u.script}:${u.flag}`)).toEqual([
        'scripts/measure/aio-practice-bench.ts:--args',
        'tools/hosted-route.ts:--not-a-real-flag',
    ]);
});

// The plan gets new rows and new accounts play it, so a count or a name in the text turns a right result into a fault.
test('the skill names no run and no count of stages or rows', () => {
    const text = `${readFileSync(SKILL_FILE, 'utf8')}\n${readFileSync(REF_FILE, 'utf8')}`;
    expect(text.match(/\bstages=\d+|\b\d{2,} (?:plan )?(?:stages|rows)\b/g) ?? []).toEqual([]);
    expect([...PROTECTED_IRONMAN_ACCOUNTS].filter(name => new RegExp(`\\b${name}\\b`, 'i').test(text))).toEqual([]);
});

test('SKILL.md frontmatter, line budget, and no-diary compliance hold', () => {
    const { skillText, refText } = loadSkillDocs();
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText);
    expect(fm).not.toBeNull();
    expect(fm![1]).toContain('name: ironman-hill-climb');
    expect(fm![1]).toContain('description: ');
    expect(fm![1]).toContain('disable-model-invocation: true');

    const lineCount = skillText.trimEnd().split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(160);

    expect(diaryFlag(skillText)).toEqual([]);
    expect(diaryFlag(refText)).toEqual([]);
});
