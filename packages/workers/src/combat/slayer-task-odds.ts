// Offline task distribution from the pinned server tables. Callers supply quest exclusions.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const configs = resolve(import.meta.dir, '../../../../vendor/rs-sdk/server/content/scripts/skill_slayer/configs');
const lines = (file: string) => readFileSync(resolve(configs, file), 'utf8').split(/\r?\n/);
type Row = { task: string; weight: number; min: number; max: number };

/** The tasks of a master in the order in which slayer_task.rs2 rolls them. */
export function masterTable(master: string): Row[] {
    const rows: Record<string, Record<string, string>> = {}, order: string[] = [];
    let at = '';
    for (const line of lines('slayer_tasks.dbrow')) {
        const head = line.match(/^\[(\w+)\]/), data = line.match(/^data=(\w+),(.*)/);
        if (head) rows[at = head[1]!] = {};
        else if (data) rows[at]![data[1]!] = data[2]!;
    }
    for (const line of lines('slayer_master_tasks.dbrow')) {
        const head = line.match(/^\[(\w+)_task_table/), task = line.match(/^data=task,(\w+)/);
        if (head) at = head[1]!;
        else if (task && at === master) order.push(task[1]!);
    }
    return order.map(k => ({ task: rows[k]!.task!.replace('^slayer_', ''), weight: Number(rows[k]!.weight), min: Number(rows[k]!.min_amount), max: Number(rows[k]!.max_amount) }));
}
const LEVELS = new Map(lines('slayer_req.enum').flatMap(l => { const m = l.match(/val=\^slayer_(\w+),(\d+)/); return m ? [[m[1]!, Number(m[2])] as const] : []; }));
export const PLURAL: Record<string, string> = { firegiant: 'fire giants', troll: 'trolls', hellhound: 'hellhounds', lesserdemon: 'lesser demons', bluedragon: 'blue dragons', pyrefiend: 'pyrefiends',
    cavecrawler: 'cave crawlers', crawlinghand: 'crawling hands', blackdemon: 'black demons', jelly: 'jellies', shadowwarrior: 'shadow warriors', infernalmage: 'infernal mages', banshee: 'banshees',
    mossgiant: 'moss giant', icegiant: 'ice giants', werewolf: 'werewolves' };

/** The odds of each draw at a Slayer level: a pass takes each row with 1 in `weight`, and passes repeat until one hits. */
export function odds(table: Row[], level: number, closed: ReadonlySet<string>): (Row & { p: number })[] {
    const open = table.filter(r => (LEVELS.get(r.task) ?? 0) <= level && !closed.has(r.task));
    let left = 1;
    const pass = open.map(r => { const p = left / r.weight; left -= p; return { ...r, p }; });
    // generate_slayer_task makes at most 25 passes, then takes the last eligible row.
    const fallback = left ** 25;
    return pass.map((r, i) => ({ ...r, p: r.p * (1 - fallback) / (1 - left) + (i === pass.length - 1 ? fallback : 0) }));
}
