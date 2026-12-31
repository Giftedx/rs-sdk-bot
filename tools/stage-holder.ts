// Moves the part of one holder from a donor with the official stage command (`specialist-supplier --stage`): an observed trade, the holder's bank, and the receipts for tools/specialist-launch.ts.
// The part is that of one supplier of the rehearsal, so it is the part that the launch checks.
// Usage: bun tools/stage-holder.ts <donor> <holder> --for=<specialist> --runner=<index>/<count> [--segment=<file>] [--out=<.practice folder>] [--bank-x=<x> --bank-z=<z>] [--dry-run]
import { resolve } from 'node:path';
import { runAioLogistics } from '../scripts/aio-logistics';
import { rehearsedPart, segmentPath } from '../scripts/specialist-holders';
import { isItemStackable } from '../packages/workers/src/bank-artisan/catalog';
import { SPECIALIST_KITS, type KitSpecItem } from '../packages/workers/src/logistics/specialist-supply';
import itemRows from '../knowledge/items.json';

/** The name of the part in the kit list of this process. The receipts show it. */
export const PART_KIT = 'holder-part';

const nameOf = (id: number): string => {
    const name = itemRows.find((i) => i.id === id)?.name;
    if (!name) throw Error(`item ${id} has no name in knowledge/items.json`);
    return name;
};

export const partKit = (part: readonly { id: number; count: number }[]): KitSpecItem[] =>
    part.map((i) => ({ id: i.id, name: nameOf(i.id), count: i.count, stackable: isItemStackable(i.id) }));

export function parseStageHolderArgs(argv: readonly string[]) {
    const known = ['for', 'runner', 'segment', 'out', 'bank-x', 'bank-z'];
    const flags = new Map<string, string>();
    for (const a of argv.filter((x) => x.startsWith('--') && x !== '--dry-run')) {
        const m = /^--([a-z-]+)=(.+)$/.exec(a);
        if (!m || !known.includes(m[1]!)) throw Error(`stage-holder: unknown flag ${a}`);
        flags.set(m[1]!, m[2]!);
    }
    const [donor, holder, ...rest] = argv.filter((a) => !a.startsWith('--'));
    const specialist = flags.get('for')?.toLowerCase(), runner = /^(\d+)\/(\d+)$/.exec(flags.get('runner') ?? '');
    if (!donor || !holder || rest.length > 0 || !specialist || !runner || Number(runner[1]) >= Number(runner[2])) {
        throw Error('usage: bun tools/stage-holder.ts <donor> <holder> --for=<specialist> --runner=<index>/<count>');
    }
    return {
        donor, holder, specialist,
        index: Number(runner[1]),
        count: Number(runner[2]),
        segment: flags.get('segment'),
        out: flags.get('out') ?? `.practice/specialist-launch/${specialist}/${holder.toLowerCase()}`,
        bank: ['bank-x', 'bank-z'].flatMap((k) => (flags.has(k) ? [`--${k}=${flags.get(k)}`] : [])),
        dryRun: argv.includes('--dry-run'),
    };
}

if (import.meta.main) {
    const o = parseStageHolderArgs(process.argv.slice(2));
    const root = resolve(import.meta.dir, '..');
    const kit = partKit(rehearsedPart(o.segment ? resolve(root, o.segment) : segmentPath(root, o.specialist), o.index, o.count));
    console.log('STAGE_PART ' + JSON.stringify({ donor: o.donor, holder: o.holder, for: o.specialist, runner: `${o.index}/${o.count}`, out: o.out, items: kit.map((k) => ({ id: k.id, name: k.name, count: k.count })) }));
    if (o.dryRun) process.exit(0);
    // The stage command takes a kit by its name from this list. The part exists only in this process.
    (SPECIALIST_KITS as Record<string, readonly KitSpecItem[]>)[PART_KIT] = kit;
    const line = await runAioLogistics('--stage', ['specialist-supplier', o.donor, o.holder, `--kit=${PART_KIT}`, `--out=${o.out}`, ...o.bank]);
    process.exit(/^RESULT ok\b/.test(line) ? 0 : 1);
}
