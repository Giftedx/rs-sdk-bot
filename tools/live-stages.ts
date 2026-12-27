// Writes scripts/measure/live-stages.json.gz: for each live Iron Man run in the tick records, the exact account at the
// start of each stage (the XP, the pack, the worn items, the bank and the complete quests) and the logged-in ticks that the stage took.
// A practice game drifts from the live account: another stage made the nails, or luck gave other drops. From this file,
// tools/cut-sweep.ts --live <account> starts each stage with what the live account held there.
//
// Usage: bun tools/live-stages.ts [--accounts WeeHaggis,HaggisNew] [--base <main checkout>] [--write]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { goodsOf, LIVE_STAGES_FILE, type GoodsStatus, type LiveStage, type LiveStages } from '../scripts/measure/live-goods';
import { linesOf } from './live-crowd';
import { addWorld, emptyWorld, stageName } from './live-parity';

type Held = GoodsStatus['inventory'];
type Skill = { baseLevel: number; experience: number };
interface Seen { skills?: Skill[]; inventory?: Held; equipment?: Held; bank?: Held }

/** The account at the start of each stage, from the lines of its records in the order of time. A stage counts once: a later try starts part-way. */
export function stageStarts(records: Iterable<Iterable<string>>): Map<string, ReturnType<typeof goodsOf>> {
    const out = new Map<string, ReturnType<typeof goodsOf>>(), tried = new Set<string>(), now: Seen = {};
    for (const lines of records) {
        let stage = '', fresh = false;
        for (const line of lines) {
            if (/^\{"k":"m(eta)?"/.test(line)) {
                const row = /"row":"([^"]+)"/.exec(line)?.[1];
                if (row && stageName(row) !== stage) { stage = stageName(row); fresh = !tried.has(stage); }
                continue;
            }
            if (!/^\{"k":"[ps]"/.test(line) || !fresh && !/"(?:skills|inventory|equipment|bank)":/.test(line)) continue;
            const d = (JSON.parse(line) as { d: Omit<Seen, 'bank'> & { bank?: { items?: Held } } }).d;
            if (d.skills?.length === 21) now.skills = d.skills;
            if (d.inventory) now.inventory = d.inventory;
            if (d.equipment) now.equipment = d.equipment;
            if (d.bank?.items?.length) now.bank = d.bank.items;
            if (!fresh || !now.skills || !now.inventory) continue;
            fresh = false;
            tried.add(stage);
            if (now.bank) out.set(stage, goodsOf({
                skills: now.skills.map(s => ({ currentLevel: s.baseLevel, xp: s.experience })),
                inventory: now.inventory, equipment: now.equipment ?? [], bank: now.bank, bankAt: 1,
            }));
        }
    }
    return out;
}

/** The complete quests at the start of each stage: those of the receipt of the stage that ended before it. */
export function stageQuests(logs: Iterable<string>): Map<string, string[]> {
    const ends = [...logs].flatMap(text => [...text.matchAll(/^STAGE_RECEIPT (\{.*\})\r?$/gm)].map(m => JSON.parse(m[1]!) as { stage: string; finishedAt: string; state?: { quests?: string[] } }))
        .sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
    const out = new Map<string, string[]>();
    let before: string[] | undefined;
    for (const e of ends) {
        const stage = stageName(e.stage);
        if (before && !out.has(stage)) out.set(stage, before);
        before = e.state?.quests ?? before;
    }
    return out;
}

if (import.meta.main) {
    const { values } = parseArgs({ options: { accounts: { type: 'string', default: 'WeeHaggis,HaggisNew' }, base: { type: 'string', default: mainCheckout(resolve(import.meta.dir, '..')) }, write: { type: 'boolean', default: false } } });
    const root = join(values.base, '.practice', 'ticks'), all = readdirSync(root, { recursive: true }) as string[];
    const at = (f: string) => Number(/-(\d{13})\.ticks/.exec(f)?.[1] ?? 0);
    const runs: LiveStages = {};
    for (const account of values.accounts.split(',')) {
        const files = all.filter(f => new RegExp(`[\\\\/]${account}-\\d{13}\\.ticks`, 'i').test(f)).sort((a, b) => at(a) - at(b)).map(f => join(root, f));
        const world = emptyWorld();
        for (const f of files) try { addWorld(linesOf(f), world); } catch (e) { console.error(`${f}: ${String(e).slice(0, 100)}`); }
        const starts = stageStarts(files.map(linesOf)), logs = join(values.base, '.practice', 'ironman-live-run', 'logs', account);
        const quests = stageQuests(existsSync(logs) ? readdirSync(logs).filter(f => f.endsWith('.log')).map(f => readFileSync(join(logs, f), 'utf8')) : []);
        runs[account] = Object.fromEntries([...starts].flatMap(([stage, goods]): [string, LiveStage][] => stage && world.stageTicks.get(stage) ? [[stage, { ticks: world.stageTicks.get(stage)!, goods: { ...goods, ...(quests.has(stage) ? { quests: quests.get(stage)! } : {}) } }]] : []));
        const stages = Object.values(runs[account]!);
        console.log(`${account}: ${files.length} records, ${stages.length} stages, ${stages.reduce((n, s) => n + s.ticks, 0)} ticks`);
    }
    if (values.write) {
        const gz = Bun.gzipSync(JSON.stringify(runs), { level: 9 });
        writeFileSync(LIVE_STAGES_FILE, gz);
        console.log(`${LIVE_STAGES_FILE}: ${gz.length} bytes`);
    }
}
