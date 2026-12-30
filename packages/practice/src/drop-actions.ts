// Practice-only: the server drops a skill action, then none for N ticks, then the next one, as the live server does.
// The live server rolls a flag for each account every 500 ticks (World.AFK_EVENTRATE, a chance of 1/24 to 1/12). The next
// script that asks `afk_event` then ends without an effect and without a message, although no random event can spawn there.
// The practice engine always answers 0 (patches/rs-sdk.md item 12), so a normal rehearsal never shows a worker that waits
// for a dropped action. stack.ts preloads this module into a local practice engine when SIM_DROP_EVERY holds N.
// It changes no pinned source: it replaces one entry of the command table.
//
// A probe or a whole route takes it as a setting: tools/hosted-route.ts --args "... --set SIM_DROP_EVERY=60".
// Read the result: bun tools/run-files.ts <run> drops.ndjson --get, then
//   bun packages/practice/src/drop-actions.ts .practice/run-files/<run>
import { appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { countEvent } from './world-events';

export const DROP_EVERY_ENV = 'SIM_DROP_EVERY';
/** engineCommand gives this one to the engine process alone. Bench and worker processes hold SIM_DROP_EVERY and may import this module. */
export const ENGINE_DROP_ENV = 'SIM_ENGINE_DROP_EVERY';

export interface DropPlayer { username: string; x: number; z: number; level: number }
interface DropState { activePlayer: DropPlayer; script: { name: string }; pushInt(value: number): void }

/** N of SIM_DROP_EVERY, or 0 when it is not set. */
export function dropEvery(value: string | undefined): number {
    if (!value) return 0;
    const every = Number(value);
    if (!Number.isSafeInteger(every) || every < 10 || every > 100_000) throw Error(`${DROP_EVERY_ENV} needs a tick count of 10 to 100000`);
    return every;
}

/**
 * The answer to `afk_event`: 1 for the first skill action that comes `every` ticks or more after the last drop, so a worker
 * never loses two clicks in a row. The seed moves the first drop, so each seed drops other actions. `write` gets one line
 * for each drop, and one for the next action of the same script: its `after` is the time that the worker lost.
 */
export function dropRule(every: number, seed: number, tick: () => number, write: (line: string) => void): (state: DropState) => void {
    const next = new Map<string, number>(), open = new Map<string, Map<string, number>>();
    const first = (seed * 37) % every;
    return state => {
        const p = state.activePlayer, now = tick(), script = state.script.name;
        const waits = open.get(p.username) ?? open.set(p.username, new Map()).get(p.username)!;
        const since = waits.get(script);
        if (since !== undefined) {
            waits.delete(script);
            write(JSON.stringify({ t: now, player: p.username, again: script, after: now - since }));
        }
        const drop = now >= (next.get(p.username) ?? first);
        if (drop) {
            next.set(p.username, now + every);
            waits.set(script, now);
            write(JSON.stringify({ t: now, player: p.username, drop: script, at: [p.x, p.z, p.level] }));
            countEvent('drops');
        }
        state.pushInt(drop ? 1 : 0);
    };
}

/** The drops stand beside the tick record of the case, else in the engine log. */
export function dropWriter(env: Readonly<Record<string, string | undefined>>): (line: string) => void {
    const beside = env.SIM_TRACE_FILE ?? env.SIM_ACTION_FILE;
    if (!beside) return line => console.log(`SIM_DROP ${line}`);
    const file = join(dirname(beside), 'drops.ndjson');
    return line => appendFileSync(file, line + '\n');
}

interface DropLine { t: number; player: string; drop?: string; at?: [number, number, number]; again?: string; after?: number }

/**
 * One line for each script: its drops, and the ticks until its next action. A drop has no next action when it hit the last
 * one of a step, or when the worker stopped there. The waits of more than `long` ticks follow, the longest first.
 */
export function dropTable(files: readonly { name: string; text: string }[], long = 12): string {
    const scripts = new Map<string, { waits: number[]; last: number }>(), slow: { after: number; line: string }[] = [];
    for (const { name, text } of files) {
        const open = new Map<string, DropLine>();
        for (const row of text.split('\n').filter(Boolean)) {
            const l = JSON.parse(row) as DropLine, script = (l.drop ?? l.again)!, key = `${l.player} ${script}`;
            const sum = scripts.get(script) ?? scripts.set(script, { waits: [], last: 0 }).get(script)!;
            if (l.drop) { open.set(key, l); sum.last++; continue; }
            const from = open.get(key);
            open.delete(key);
            sum.last--;
            sum.waits.push(l.after!);
            if (l.after! > long) slow.push({ after: l.after!, line: `${l.after} ticks after ${script} at tick ${from?.t} on ${from?.at?.join(',')} in ${name}` });
        }
    }
    const lines = [...scripts].map(([script, { waits, last }]) => {
        const sorted = waits.toSorted((a, b) => a - b);
        return { n: waits.length + last, text: `${script}: ${waits.length + last} drops, ${sorted[sorted.length >> 1] ?? '-'} ticks lost in the middle, ${sorted.at(-1) ?? '-'} at most, ${last} with no next action` };
    });
    return [...lines.sort((a, b) => b.n - a.n).map(l => l.text), ...slow.sort((a, b) => b.after - a.after).map(s => s.line)].join('\n');
}

/** The drops.ndjson files at or below a path. */
export const dropFiles = (path: string): string[] =>
    !statSync(path).isDirectory() ? [path] : (readdirSync(path, { recursive: true }) as string[]).filter(f => /(?:^|[\\/])drops\.ndjson$/.test(f)).map(f => join(path, f));

async function install(engineRoot: string, every: number) {
    const load = (p: string) => import(pathToFileURL(join(engineRoot, p)).href);
    // The import order of save-endpoint.ts: the pack tools first, then World.
    await load('tools/pack/PackAll.ts');
    const World = (await load('src/engine/World.ts')).default as { currentTick: number };
    const { HANDLERS_TABLE: table } = (await load('src/engine/script/ScriptRunner.ts')).default as { HANDLERS_TABLE: (((state: DropState) => void) | undefined)[] };
    // ScriptOpcode itself is a const enum: it does not exist at run time.
    const code = ((await load('src/engine/script/ScriptOpcode.ts')).ScriptOpcodeMap as Map<string, number>).get('AFK_EVENT');
    if (code === undefined || !table?.[code]) throw Error('the engine has no afk_event command to replace');
    table[code] = dropRule(every, Number(process.env.SIM_SEED ?? 0), () => World.currentTick, dropWriter(process.env));
}

// Main engine thread only: the worker threads must never load a second World.
if (!import.meta.main && isMainThread && process.env[ENGINE_DROP_ENV])
    await install(process.cwd(), dropEvery(process.env[ENGINE_DROP_ENV]));

if (import.meta.main) {
    const files = process.argv.slice(2).flatMap(dropFiles);
    console.log(files.length ? dropTable(files.map(name => ({ name, text: readFileSync(name, 'utf8') }))) : 'no drops.ndjson there');
}
