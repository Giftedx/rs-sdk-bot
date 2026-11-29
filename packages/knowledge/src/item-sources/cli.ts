import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { knowledgeDir } from '../paths';
import { buildItemSources } from './build';
import { counts, gapsMarkdown, serializeItemSources } from './report';
import { readMarket } from './stock-adapter';

export function runItemSourcesCli(argv: readonly string[]): void {
    if (argv.includes('--owned')) {
        console.error('owned fleet stock lives outside packages/knowledge; run: bun tools/item-sources.ts --owned');
        process.exit(2);
    }
    const arg = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
    const marketFile = arg('--market');
    // Committed knowledge/item-sources.json stays deterministic without volatile .practice snapshots unless --market is given.
    const market = marketFile ? readMarket(resolve(marketFile)) : null;
    const rows = buildItemSources({ market, owned: null });
    const file = arg('--out') ?? join(knowledgeDir(), 'item-sources.json');
    writeFileSync(file, serializeItemSources(rows, market, null));
    writeFileSync(join(knowledgeDir(), 'item-sources-gaps.md'), gapsMarkdown(rows, market));
    console.log(JSON.stringify(counts(rows)));
}
