// Thin ranking view over Haggis solo specialist models, Haggis Overall finishes, and canonical specialist specs.
// Usage: bun packages/planner/src/rank-cli.ts [snapshot=defaultHiscoresPath()] [--write|--out=path] [--ge]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gameDialAddress, LIVE_BASE } from '../../core/src/websocket-proxy';
import { defaultHiscoresPath, loadSnapshot } from './haggis';
import { compareSoloVsOverall } from './specialists';

type Market = { name: string; bid: number | null; ask: number | null; buyQuantity: number; sellQuantity: number; lastPrice: number | null; volume: number };

async function queryGe(query: string): Promise<Market | null> {
    const res = await fetch(gameDialAddress(`${LIVE_BASE}/api/market/items?q=${encodeURIComponent(query)}`));
    if (!res.ok) return null;
    const j = (await res.json()) as { items: Market[] };
    return j.items.find(i => i.name.toLowerCase() === query.toLowerCase()) ?? j.items[0] ?? null;
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    if (args.includes('--help') || args.includes('-h')) {
        console.log(`Ranks the skill boards by the ticks that a specialist account would finish ahead of rank 1.
Usage: bun packages/planner/src/rank-cli.ts [<hiscores file>] [--write | --out=<path>] [--ge]
  --write   writes the table to research/board-ranking.md
  --ge      adds the live price of dragon bones`);
        process.exit(0);
    }
    const writeDefault = args.includes('--write');
    const outArg = args.find(a => a.startsWith('--out='))?.slice('--out='.length);
    const fetchGe = args.includes('--ge');
    const snapArg = args.find(a => !a.startsWith('--'));
    const root = resolve(import.meta.dir, '..', '..', '..');
    const snapFile = snapArg ? resolve(snapArg) : defaultHiscoresPath();
    const rawSnap = JSON.parse(readFileSync(snapFile, 'utf8')) as { takenAt?: string };
    const rows = compareSoloVsOverall(loadSnapshot(snapFile), 'realistic');

    const lines = [
        '# Board ranking (solo specialist vs Overall model)',
        '',
        `Snapshot: \`${snapFile}\` (taken \`${rawSnap.takenAt ?? 'unknown'}\`).`,
        'Margin = leader ticks - canonical solo specialist plan ticks (positive beats #1).',
        '',
        '| Board | Account | #1 (ticks) | Solo plan | Solo model | Overall model | Solo margin |',
        '|---|---|---|---|---|---|---|',
        ...rows
            .slice()
            .sort((a, b) => (b.soloMargin ?? -1e9) - (a.soloMargin ?? -1e9))
            .map(r => `| ${r.board} | ${r.account} | ${r.leaderTicks ?? '-'} | ${r.soloPlanTicks} | ${r.soloModelTicks ?? '-'} | ${r.overallFinishTicks ?? '-'} | ${r.soloMargin ?? '-'} |`),
        '',
    ];

    if (fetchGe) {
        const probe = await queryGe('dragon bones');
        lines.push(`Live GE probe (dragon bones): ${probe ? `bid=${probe.bid ?? '-'} ask=${probe.ask ?? '-'} sellers=${probe.sellQuantity}` : 'unavailable'}`);
    }

    const report = lines.join('\n');
    console.log(report);
    if (writeDefault || outArg) {
        const dest = outArg ? resolve(outArg) : join(root, 'research', 'board-ranking.md');
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, report);
        console.log(`wrote ${dest}`);
    }
}
