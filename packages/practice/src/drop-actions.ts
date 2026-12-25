// Practice-only: the server drops one skill action in each window of N ticks, as the live server does.
// The live server rolls a flag for each account every 500 ticks (World.AFK_EVENTRATE, a chance of 1/24 to 1/12). The next
// script that asks `afk_event` then ends without an effect and without a message, although no random event can spawn there.
// The practice engine always answers 0 (patches/rs-sdk.md item 12), so a normal rehearsal never shows a worker that waits
// for a dropped action. stack.ts preloads this module into a local practice engine when SIM_DROP_EVERY holds N.
// It changes no pinned source: it replaces one entry of the command table.
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

export const DROP_EVERY_ENV = 'SIM_DROP_EVERY';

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
 * The answer to `afk_event`: 1 for the first skill action of each window of `every` ticks. The seed moves the windows, so
 * each seed drops other actions. `write` gets one line for each drop, and one for the next action of the same script: its
 * `after` is the time that the worker lost.
 */
export function dropRule(every: number, seed: number, tick: () => number, write: (line: string) => void): (state: DropState) => void {
    const window = new Map<string, number>(), open = new Map<string, Map<string, number>>();
    const offset = (seed * 37) % every;
    return state => {
        const p = state.activePlayer, now = tick(), script = state.script.name, mine = Math.floor((now + offset) / every);
        const waits = open.get(p.username) ?? open.set(p.username, new Map()).get(p.username)!;
        const since = waits.get(script);
        if (since !== undefined) {
            waits.delete(script);
            write(JSON.stringify({ t: now, player: p.username, again: script, after: now - since }));
        }
        const drop = window.get(p.username) !== mine;
        if (drop) {
            window.set(p.username, mine);
            waits.set(script, now);
            write(JSON.stringify({ t: now, player: p.username, drop: script, at: [p.x, p.z, p.level] }));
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
if (!import.meta.main && isMainThread && process.env[DROP_EVERY_ENV] && process.env.SIM_LOCKSTEP === '1')
    await install(process.cwd(), dropEvery(process.env[DROP_EVERY_ENV]));
