// Unified deterministic knowledge build orchestrator.
// Usage: bun packages/knowledge/src/build-all.ts [--check]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..');

export const BUILD_STEPS: readonly string[] = [
    'packages/knowledge/src/build.ts',
    'packages/knowledge/src/actions.ts',
    'packages/knowledge/src/teleports.ts',
    'packages/knowledge/src/npc-travel.ts',
    'packages/knowledge/src/shortcuts.ts',
    'packages/knowledge/src/landing-holds.ts',
    'packages/knowledge/src/ladders.ts',
    'packages/knowledge/src/skill-tools.ts',
    'packages/knowledge/src/item-sources.ts',
];

const STATIC_HAND_FILES = ['rates.json', 'special-crossings.json'] as const;

function runStep(script: string, outDir?: string): void {
    const res = Bun.spawnSync(['bun', script], {
        cwd: REPO_ROOT,
        stdout: 'inherit',
        stderr: 'inherit',
        windowsHide: true,
        env: {
            ...process.env,
            KNOWLEDGE_CACHE: '0',
            ...(outDir ? { KNOWLEDGE_OUT_DIR: outDir } : {}),
        },
    });
    if (res.exitCode !== 0) {
        throw new Error(`knowledge:build step failed (${res.exitCode}): ${script}`);
    }
}

// The differences between the committed knowledge/ files and a fresh build in `builtDir`: a built file that is missing or
// differs, and a committed .json or .md file that no build step writes. The hand-kept files are not build outputs.
export function knowledgeMismatches(knowledgeRoot: string, builtDir: string): string[] {
    const hand = STATIC_HAND_FILES as readonly string[];
    const files = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile() && !hand.includes(e.name)).map(e => e.name).sort();
    const built = files(builtDir), mismatches: string[] = [];
    for (const name of built) {
        const actualPath = join(knowledgeRoot, name);
        if (!existsSync(actualPath)) {
            mismatches.push(`missing in knowledge/: ${name}`);
            continue;
        }
        const actual = readFileSync(actualPath, 'utf8');
        const expected = readFileSync(join(builtDir, name), 'utf8');
        if (actual !== expected) mismatches.push(`stale in knowledge/: ${name} (expected ${expected.length}B, got ${actual.length}B)`);
    }
    for (const name of files(knowledgeRoot)) {
        if (/\.(?:json|md)$/.test(name) && !built.includes(name)) mismatches.push(`orphaned in knowledge/ (no build step writes it): ${name}`);
    }
    return mismatches;
}

export function runBuildAll(check: boolean): void {
    if (!check) {
        for (const step of BUILD_STEPS) {
            console.log(`[knowledge:build] ${step}`);
            runStep(step);
        }
        return;
    }

    const knowledgeRoot = join(REPO_ROOT, 'knowledge');
    const tmpDir = mkdtempSync(join(tmpdir(), 'knowledge-check-'));
    try {
        for (const file of STATIC_HAND_FILES) {
            const src = join(knowledgeRoot, file);
            if (existsSync(src)) copyFileSync(src, join(tmpDir, file));
        }
        const uberSrc = join(knowledgeRoot, 'ubermouse', 'world.json');
        if (existsSync(uberSrc)) {
            mkdirSync(join(tmpDir, 'ubermouse'), { recursive: true });
            copyFileSync(uberSrc, join(tmpDir, 'ubermouse', 'world.json'));
        }

        for (const step of BUILD_STEPS) {
            console.log(`[knowledge:build --check] ${step}`);
            runStep(step, tmpDir);
        }

        const mismatches = knowledgeMismatches(knowledgeRoot, tmpDir);
        if (mismatches.length > 0) {
            throw new Error(`knowledge:build --check failed:\n${mismatches.join('\n')}`);
        }
        console.log('knowledge:build --check PASS');
    } finally {
        rmSync(tmpDir, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    const check = process.argv.includes('--check');
    runBuildAll(check);
}
