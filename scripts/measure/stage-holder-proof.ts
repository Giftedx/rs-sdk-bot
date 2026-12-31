// Practice proof of tools/stage-holder.ts: one donor stages the two parts of the smithing rehearsal, and the receipts must prove them.
// Usage: bun scripts/measure/stage-holder-proof.ts <donor> <holder0> <holder1>   (bench case extra:stage-holder-parts)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { rehearsedPart } from '../specialist-holders';
import { sumItemId } from '../specialist-companions';
import { sumCounts } from '../../packages/core/src/inventory-count';
import { SMITH_GIVERS } from '../../packages/workers/src/logistics/smithing-relay';
import { smithingHelperSave } from './specialist-fast-skills-cases';

type Rows = { id: number; count: number }[];

if (import.meta.main) {
    const [donor, ...holders] = process.argv.slice(2);
    const root = resolve(import.meta.dir, '../..');
    const dir = mkdtempSync(join(root, '.practice', 'stage-proof-'));
    const segment = join(dir, 'segment.json');
    writeFileSync(segment, JSON.stringify({ suppliers: Array.from({ length: SMITH_GIVERS }, (_, i) => ({ save: smithingHelperSave(i) })) }));
    let ok = holders.length === SMITH_GIVERS, items = 0;
    try {
        for (const [i, holder] of holders.entries()) {
            const out = join(dir, String(i));
            const run = Bun.spawnSync(['bun', 'tools/stage-holder.ts', donor!, holder, '--for=haggissmith', `--runner=${i}/${SMITH_GIVERS}`, `--segment=${segment}`, `--out=${relative(root, out)}`],
                { cwd: root, env: process.env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
            if (run.exitCode !== 0) { ok = false; break; }
            const delivery = JSON.parse(readFileSync(join(out, 'delivery.json'), 'utf8')) as { observed: boolean; from: string; to: string; at: number; before: Rows; after: Rows; items: Rows };
            const bank = JSON.parse(readFileSync(join(out, 'bank.json'), 'utf8')) as { name: string; bankAt: number; bank: Rows };
            const proved = rehearsedPart(segment, i, SMITH_GIVERS).every((p) =>
                sumItemId(delivery.items, p.id) === p.count && sumItemId(delivery.after, p.id) - sumItemId(delivery.before, p.id) === p.count && sumItemId(bank.bank, p.id) === p.count);
            ok &&= proved && delivery.observed && delivery.from === donor && delivery.to === holder && bank.name === holder && delivery.at <= bank.bankAt;
            items += sumCounts(delivery.items);
            console.log(`STAGE_PROOF part=${i} proved=${proved} rows=${delivery.items.length}`);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    console.log(`RESULT ${ok ? 'ok' : 'fail'} staged ${holders.length} parts, ${items} items`);
    process.exit(ok ? 0 : 1);
}
