// Deterministic drift guard for .claude/skills/fast-dev and .agents/skills/fast-dev.
// Verifies mirror byte-equality, AGENTS.md/CLAUDE.md wiring, frontmatter/line budget, tool coverage,
// cited repo paths and markdown links, CLI flag parity against real tool sources, and no-diary compliance.
import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { extractLinks, headingAnchors } from './check-doc-links';
import { flag as diaryFlag } from './check-no-diary';

const REPO = resolve(import.meta.dir, '..');
const CLAUDE_SKILL_DIR = join(REPO, '.claude', 'skills', 'fast-dev');
const AGENTS_SKILL_DIR = join(REPO, '.agents', 'skills', 'fast-dev');
const SKILL_FILES = ['SKILL.md', 'references/tools.md', 'agents/openai.yaml'] as const;

const REQUIRED_FAST_TOOLS = [
    'tools/test-shards.ts',
    'tools/typecheck-narrow.ts',
    'tools/fast-tsc.mjs',
    'tools/check-pin.ts',
    'tools/check-no-diary.ts',
    'tools/check-doc-links.ts',
    'tools/check-architecture.ts',
    'tools/check-reuse.ts',
    'tools/check-rev289-parity.ts',
    'tools/check-rev289-names.ts',
    'tools/capabilities.ts',
    'tools/feedback-budget.ts',
    'tools/test-budget.ts',
    'tools/test-times.ts',
    'tools/now.ts',
    'tools/brief.ts',
    'tools/script-index.ts',
    'tools/branch-overlap.ts',
    'tools/game-data.ts',
    'tools/gear.ts',
    'tools/item-sources.ts',
    'tools/plan-cost.ts',
    'tools/pk-sim.ts',
    'tools/restart-check.ts',
    'tools/map-diff.ts',
    'tools/route-impact.ts',
    'tools/route-ledger.ts',
    'tools/run-files.ts',
    'tools/hosted-bench.ts',
    'tools/hosted-route.ts',
    'tools/cut-sweep.ts',
    'tools/worktree-setup.ts',
    'packages/core/src/replay.ts',
    'packages/core/test/fake.ts',
    'packages/core/test/fakegame.ts',
] as const;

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

const REPO_PATH_RE = /(?<![A-Za-z0-9_./-])((?:packages|scripts|tools|docs|research|knowledge|patches|\.github|\.claude|\.agents|vendor\/rs-sdk)\/[A-Za-z0-9_.\-/]+\.(?:jsonl|json|yml|ts|mjs|js|md|yaml))\b/g;

function extractRepoPaths(markdown: string): string[] {
    const found = new Set<string>();
    for (const m of markdown.matchAll(REPO_PATH_RE)) {
        const raw = m[1]!;
        if (raw.includes('<') || raw.includes('*') || raw.includes('{') || raw.includes('$')) continue;
        if (raw.startsWith('.practice/')) continue;
        found.add(raw);
    }
    return [...found].sort();
}

function tokenizeCommand(cmd: string): string[] {
    const unescaped = cmd.replaceAll('\\|', '|');
    const tokens: string[] = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    for (const m of unescaped.matchAll(re)) tokens.push(m[1] ?? m[2] ?? m[3]!);
    return tokens;
}

function normalizeFlags(token: string): string[] {
    const clean = token.replace(/^\[+|[\],;.]+$/g, '').replace(/\]+$/g, '');
    if (!clean.startsWith('--')) return [];
    const out: string[] = [];
    for (const part of clean.split('|')) {
        const trimmed = part.replace(/^\[+|\]+$/g, '');
        const m = /^(--[a-z][a-z0-9-]*)/.exec(trimmed);
        if (m) out.push(m[1]!);
    }
    return out;
}

function extractCommandSnippets(markdown: string): string[] {
    const snippets: string[] = [];
    let inFence = false;
    for (const line of markdown.split(/\r?\n/)) {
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

function findUnknownFlags(markdown: string, root = REPO): { checkedFlags: number; unknown: string[] } {
    const cache = new Map<string, string>();
    const readCached = (rel: string) => {
        const hit = cache.get(rel);
        if (hit !== undefined) return hit;
        const abs = join(root, rel);
        const text = existsSync(abs) ? readFileSync(abs, 'utf8') : '';
        cache.set(rel, text);
        return text;
    };
    const hasFlag = (source: string, f: string) => new RegExp(`${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`).test(source);

    const unknown: string[] = [];
    let checkedFlags = 0;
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

        const outerText = readCached(script);
        const nestedText = (NESTED_ARGS_SOURCES[script] ?? [script]).map(readCached).join('\n');
        for (let i = argStart; i < tokens.length; i++) {
            const tok = tokens[i]!;
            if (tok === '--args') {
                checkedFlags++;
                if (!hasFlag(outerText, '--args')) unknown.push(`${script}:--args`);
                const next = tokens[i + 1];
                if (next && !next.startsWith('-- ')) {
                    for (const sub of tokenizeCommand(next)) {
                        for (const f of normalizeFlags(sub)) {
                            checkedFlags++;
                            if (!hasFlag(nestedText, f)) unknown.push(`${script}:nested:${f}`);
                        }
                    }
                    i++;
                }
                continue;
            }
            if (tok === '--set' || tok.startsWith('--set=')) {
                checkedFlags++;
                if (!hasFlag(outerText, '--set')) unknown.push(`${script}:--set`);
                if (tok === '--set') i++;
                continue;
            }
            for (const f of normalizeFlags(tok)) {
                checkedFlags++;
                if (!hasFlag(outerText, f)) unknown.push(`${script}:${f}`);
            }
        }
    }
    return { checkedFlags, unknown };
}

test('.claude/skills/fast-dev and .agents/skills/fast-dev exist and are byte-for-byte identical', () => {
    for (const rel of SKILL_FILES) {
        const claudeFile = join(CLAUDE_SKILL_DIR, rel);
        const agentsFile = join(AGENTS_SKILL_DIR, rel);
        expect(existsSync(claudeFile), `missing ${claudeFile}`).toBe(true);
        expect(existsSync(agentsFile), `missing ${agentsFile}`).toBe(true);
        expect(readFileSync(claudeFile).equals(readFileSync(agentsFile)), `${rel} differs between .claude and .agents`).toBe(true);
    }
});

test('AGENTS.md links fast-dev and CLAUDE.md imports AGENTS.md', () => {
    const agentsMd = readFileSync(join(REPO, 'AGENTS.md'), 'utf8');
    const claudeMd = readFileSync(join(REPO, 'CLAUDE.md'), 'utf8');
    expect(agentsMd).toContain('.claude/skills/fast-dev/SKILL.md');
    expect(claudeMd.trim()).toBe('@AGENTS.md');
});

test('SKILL.md frontmatter is model-invoked within line budget and openai.yaml allows implicit invocation', () => {
    const skillText = readFileSync(join(CLAUDE_SKILL_DIR, 'SKILL.md'), 'utf8');
    const yamlText = readFileSync(join(CLAUDE_SKILL_DIR, 'agents/openai.yaml'), 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(skillText);
    expect(fm).not.toBeNull();
    expect(fm![1]).toContain('name: fast-dev');
    expect(fm![1]).not.toContain('disable-model-invocation: true');
    const desc = /^description:\s*"([^"]+)"/m.exec(fm![1]!);
    expect(desc).not.toBeNull();
    expect(desc![1]!.length).toBeLessThanOrEqual(450);

    const lineCount = skillText.trimEnd().split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(160);
    expect(yamlText).toContain('allow_implicit_invocation: true');
});

test('covers every core fast-dev tool and test helper', () => {
    const combined = `${readFileSync(join(CLAUDE_SKILL_DIR, 'SKILL.md'), 'utf8')}\n${readFileSync(join(CLAUDE_SKILL_DIR, 'references/tools.md'), 'utf8')}`;
    const missing = REQUIRED_FAST_TOOLS.filter(rel => !combined.includes(rel));
    expect(missing).toEqual([]);
});

test('every cited repo path and relative markdown link exists on disk', () => {
    const skillFile = join(CLAUDE_SKILL_DIR, 'SKILL.md');
    const refFile = join(CLAUDE_SKILL_DIR, 'references/tools.md');
    const skillText = readFileSync(skillFile, 'utf8');
    const refText = readFileSync(refFile, 'utf8');
    const paths = extractRepoPaths(`${skillText}\n${refText}`);
    expect(paths.length).toBeGreaterThan(35);
    expect(paths.filter(p => !existsSync(join(REPO, p)))).toEqual([]);

    for (const [file, text] of [[skillFile, skillText], [refFile, refText]] as const) {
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

test('every CLI flag cited in fast-dev commands exists in the real tool source', () => {
    const combined = `${readFileSync(join(CLAUDE_SKILL_DIR, 'SKILL.md'), 'utf8')}\n${readFileSync(join(CLAUDE_SKILL_DIR, 'references/tools.md'), 'utf8')}`;
    const { checkedFlags, unknown } = findUnknownFlags(combined, REPO);
    expect(checkedFlags).toBeGreaterThanOrEqual(40);
    expect(unknown).toEqual([]);
});

test('SKILL.md and references/tools.md pass no-diary check', () => {
    expect(diaryFlag(readFileSync(join(CLAUDE_SKILL_DIR, 'SKILL.md'), 'utf8'))).toEqual([]);
    expect(diaryFlag(readFileSync(join(CLAUDE_SKILL_DIR, 'references/tools.md'), 'utf8'))).toEqual([]);
});
