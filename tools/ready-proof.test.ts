import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { git, proofCommit, proofLine, proofWords, READY_LIST, rowChanges, rowProofs, stepReader, type RowProof } from './ready-proof';

const proof = (over: Partial<RowProof> = {}): RowProof => ({ row: 'slayer-99', commit: 'a9ad6b2e0e', sdkBehind: 0, own: 0, ownFiles: [], shared: 0, ...over });

describe('the proof of a ready row', () => {
    test('the last commit that the text names is that of the newest proof', () => {
        expect(proofCommit('hosted route chain 502 (master c07337324d, seeds 7/8/9): 2 ticks; restamped on Qual 507 (master 336eb410b9, SDK c67c6f8c0e): 2 ticks')).toBe('336eb410b9');
        expect(proofCommit('hosted route chain 523 (commit a9ad6b2e0e, seeds 7/8/9)')).toBe('a9ad6b2e0e');
        expect(proofCommit('hosted run 52378149396, seed 7')).toBeNull();
    });

    test('the proofs are those of the checkout that plays, and not of the checkout of the tool', async () => {
        const root = mkdtempSync(join(tmpdir(), 'ready-proof-'));
        try {
            git(root, 'init', '-q');
            git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'proof');
            const commit = git(root, 'rev-parse', '--short=10', 'HEAD')!.trim();
            mkdirSync(dirname(join(root, READY_LIST)), { recursive: true });
            writeFileSync(join(root, READY_LIST), JSON.stringify({ rows: { 'slayer-99': { reviews: ['#1'], practice: `hosted route chain 1 (commit ${commit}, seed 7)`, method: 'm' } } }));
            expect(await rowProofs('Haggis', ['slayer-99', 'rune-axe'], 'HEAD', root)).toMatchObject([{ row: 'slayer-99', commit }, { row: 'rune-axe', commit: null }]);
        } finally { rmSync(root, { recursive: true, force: true }); }
    });

    test('a commit counts as own when it changed a file that few rows use, and as shared when it changed only the others', () => {
        const files = new Set(['slayer.ts', 'crowd.ts', 'walk.ts']), uses = new Map([['slayer.ts', 1], ['crowd.ts', 2], ['walk.ts', 60]]);
        const commits = [{ id: '1', files: ['slayer.ts', 'walk.ts'] }, { id: '2', files: ['slayer.ts', 'crowd.ts'] }, { id: '3', files: ['walk.ts'] }, { id: '4', files: ['other.ts'] }];
        expect(rowChanges(files, commits, uses, 80)).toEqual({ own: 2, ownFiles: ['slayer.ts', 'crowd.ts'], shared: 1 });
    });

    test('a step has the static imports of its script, and a mode of a dispatcher adds the files that name the mode', () => {
        const sources: Record<string, { text: string; static: string[]; lazy: string[] }> = {
            'scripts/route/slayer.ts': { text: '', static: ['worker.ts'], lazy: ['rare.ts'] }, 'worker.ts': { text: '', static: ['walk.ts'], lazy: [] },
            'scripts/aio-skiller.ts': { text: `'own-curse'`, static: ['walk.ts'], lazy: ['magic.ts', 'mining.ts'] },
            'magic.ts': { text: `mode === 'own-curse'`, static: [], lazy: [] }, 'mining.ts': { text: `mode === 'essence'`, static: [], lazy: [] },
        };
        const entries = (c: { scriptArgs: string[] }) => ['scripts/chain.ts', c.scriptArgs[0]!.split(' ')[0]!];
        const filesOf = stepReader(entries, file => sources[file] ?? { text: '', static: [], lazy: [] });
        expect([...filesOf(['scripts/route/slayer.ts 99'])].sort()).toEqual(['scripts/route/slayer.ts', 'walk.ts', 'worker.ts']);
        expect([...filesOf(['scripts/aio-skiller.ts magic own-curse 66'])].sort()).toEqual(['magic.ts', 'scripts/aio-skiller.ts', 'walk.ts']);
    });

    test('a line names each row whose proof is old, and there is none while no proof is old', () => {
        expect(proofLine('Haggis', [proof(), proof({ row: 'rune-axe', shared: 9 })])).toBeNull();
        expect(proofLine('Haggis', [proof({ sdkBehind: 54, own: 7, ownFiles: ['a/slayer.ts', 'a/crowd.ts', 'a/bones.ts'] }), proof({ row: 'rune-axe', sdkBehind: 54 })]))
            .toBe('proof   Haggis next rows: each proof older than the SDK pin (54 commits); slayer-99 7 commits since (slayer.ts, crowd.ts, +1); rune-axe own code not changed. Details: bun tools/ready-proof.ts');
        expect(proofLine('Haggis', [proof({ own: 1, ownFiles: ['a/slayer.ts'] }), proof({ row: 'rune-axe' })])).toBe('proof   Haggis next rows: slayer-99 1 commit since (slayer.ts). Details: bun tools/ready-proof.ts');
        expect(proofLine('Haggis', [proof({ commit: null, sdkBehind: null })])).toContain('slayer-99 has no proof with a commit');
    });

    test('the full words say what is not known', () => {
        expect(proofWords(proof({ sdkBehind: null, shared: 3 }))).toBe('slayer-99: proof at a9ad6b2e0e, an SDK pin that is not in this checkout; 0 commits since changed its own code, 3 more changed only shared code');
    });
});
