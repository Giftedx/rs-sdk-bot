// Can a quest go on after a stop? Asks the quest sweep only for its first decision, so it needs no engine. Two lists:
//   RESTART_REFUSED  a quest entry of a live run (QUEST_SWEEP_ENTRY and QUEST_SWEEP_RESUME in the stage logs) that this
//                    code refuses today
//   RESTART_GAP      a journal stage that the reader of a route quest can return and that has no way on from the start
//                    tile. A stop at that stage ends the row. "in place" marks a quest that can go on where the account
//                    stands, for some tiles and items
// tools/cut-sweep.ts plays real restarts on an engine: use it to prove the repair of a gap.
//
// Usage: bun tools/restart-check.ts [--base <checkout with the live logs>]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { QUEST_RESUME, questEntry, resumeStart, type QuestJournalState, type QuestResume } from '../packages/workers/src/quest/resume';
import { PLAN_ROWS } from '../scripts/ironman-live-run/plan-stages';

export interface Entry { quest: string; journal: QuestJournalState; questPoints?: number; stage?: number; inPlace?: boolean; log: string }

/** The quest entries of one stage log, each with the journal stage that the sweep read after it. */
export function entriesOf(text: string, log: string): Entry[] {
    const out: Entry[] = [];
    for (const [, kind, json] of text.matchAll(/^QUEST_SWEEP_(ENTRY|RESUME) (\{.*\})\r?$/gm)) {
        const d = JSON.parse(json!) as { quest: string; journal: QuestJournalState; questPoints: number | 'unknown'; stage?: number; inPlace?: boolean };
        const last = out.at(-1);
        if (kind === 'ENTRY') out.push({ quest: d.quest, journal: d.journal, ...(typeof d.questPoints === 'number' ? { questPoints: d.questPoints } : {}), log });
        else if (last?.quest === d.quest) Object.assign(last, d.stage === undefined ? {} : { stage: d.stage }, d.inPlace ? { inPlace: true } : {});
    }
    return out;
}

/** The refusal of the first decision at a recorded entry, or null. An entry that went on in place needs its tile, so it is no refusal here. */
export function refusalOf(e: Entry): string | null {
    const entry = questEntry(e.quest, e.quest, e.journal, e.questPoints);
    if (entry.kind === 'refuse') return entry.reason;
    if (entry.kind === 'run' || e.stage === undefined || e.inPlace) return null;
    const start = resumeStart(entry.resume, e.quest, e.stage);
    return start.kind === 'refuse' ? start.reason : null;
}

/** The numbers that a journal reader names as its result. A stage that the reader takes from a named constant is not in this list. */
export const readerStages = (resume: Pick<QuestResume, 'stage'>): number[] =>
    [...new Set([...resume.stage.toString().matchAll(/(?:\breturn|[?:])\s*(-?\d+)\b/g)].map(m => Number(m[1])))].sort((a, b) => a - b);

export const gapsOf = (resume: QuestResume): number[] =>
    readerStages(resume).filter(s => s !== 0 && s < resume.complete && resumeStart(resume, '', s).kind === 'refuse');

/** The quests that the steps of the plan rows sweep, each with its rows. */
export function routeQuests(rows: Readonly<Record<string, object>> = PLAN_ROWS): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [row, spec] of Object.entries(rows)) for (const step of 'steps' in spec ? spec.steps as { text: string }[] : []) {
        const words = /scripts\/aio-quester\.ts sweep ((?:[a-z0-9]+(?: |$))+)/.exec(step.text)?.[1]?.trim().split(' ') ?? [];
        for (const quest of words) out.set(quest, [...new Set([...out.get(quest) ?? [], row])]);
    }
    return out;
}

if (import.meta.main) {
    const { values } = parseArgs({ options: { base: { type: 'string' } } });
    const logs = join(values.base ?? mainCheckout(resolve(import.meta.dir, '..')), '.practice', 'ironman-live-run', 'logs');
    const files = existsSync(logs) ? (readdirSync(logs, { recursive: true }) as string[]).filter(f => f.endsWith('.log')) : [];
    const entries = files.flatMap(f => entriesOf(readFileSync(join(logs, f), 'utf8'), f.replaceAll('\\', '/')));
    const refused = entries.flatMap(e => { const why = refusalOf(e); return why ? [{ e, why }] : []; });
    for (const { e, why } of refused) console.log(`RESTART_REFUSED ${e.log} ${why}`);
    let gaps = 0;
    for (const [quest, rows] of routeQuests()) {
        const resume = QUEST_RESUME[quest], stages = resume ? gapsOf(resume) : [];
        gaps += stages.length;
        if (stages.length) console.log(`RESTART_GAP ${quest} ${stages.join(',')}${resume!.inPlace ? ' (in place for some)' : ''} rows ${rows.join(', ')}`);
    }
    console.log(`restart-check: ${entries.length} live quest entries in ${files.length} logs, ${entries.filter(e => e.journal === 'started').length} on a started quest, ${refused.length} refused; ${gaps} journal stages of the route have no way on from the start tile`);
}
