// The ticks the server holds the player after a loc op moves it: knowledge/landing-holds.json.
// Run: bun packages/knowledge/src/landing-holds.ts -> knowledge/landing-holds.json.
//
// A loc script that moves the player with p_teleport or p_telejump and then runs p_delay(n) leaves the player delayed
// for the landing tick and n more ticks. The server drops each op packet that a delayed player sends (OpLocHandler.ts:14,
// "cannot interact while delayed", and the other client handlers that check player.delayed), so a click in that window
// does nothing. packages/core/src/landing-hold.ts reads this table and holds the next click to the first tick the server
// accepts it.
//
// Method: each loc op trigger (oploc1-5, oplocu, oploct) that can move the player is read path by path, with its @label
// jumps and ~procs inlined. On a path, a move followed by p_delay(n) before any pause (p_pausebutton, p_countdialog) or
// the end of the script gives a hold of n. A move that reaches a pause or the end first is "free": no hold. A trigger with
// a free path is kept with `free: true`, and the runtime does not hold after it, because the bot cannot see which path
// ran. A trigger that the statement parser does not read (a while loop) or that has more paths than the step budget is
// counted in `unread` and gets no entry.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listConfigFilesByExt, parseConfigs, type ConfigBlock } from './config';
import { parsePack } from './pack';
import { contentRoot, knowledgeDir } from './paths';
import { astOf, movingScripts, parseScripts, type Ctx, type Expr, type Script, type Stmt } from './shortcuts';

export interface LandingHold {
    loc: string;
    /** The n of the p_delay(n) after the move: the server accepts a click sent n + 1 ticks after the landing tick. */
    delay: number;
    /** A path of the trigger moves the player with no delay after it. */
    free?: true;
    src: string; // trigger header line
    delaySrc: string; // the p_delay line
}

const MOVES = new Set(['p_teleport', 'p_telejump']);
const PAUSES = new Set(['p_pausebutton', 'p_countdialog']);
const MAX_DEPTH = 12;
const MAX_STEPS = 50_000;
const TRIGGERS: ReadonlyArray<[string, string]> = [
    ['oploc1', '1'], ['oploc2', '2'], ['oploc3', '3'], ['oploc4', '4'], ['oploc5', '5'], ['oplocu', 'u'], ['oploct', 't'],
];

export interface TriggerRead { holds: { delay: number; src: string }[]; free: number; freeSrc: string[]; unread: string | null }
// A path's state: the src line of a move that no delay or pause has closed (m), whether a pause came before that move
// (mp), and whether the path has paused (d). A move that a dialogue led to and that ends with no hold is not counted as
// free: the bot answers that dialogue, so its next click does not follow the landing at once.
interface St { m: string | null; mp: boolean; d: boolean }
type K = (p: St) => void;
const stKey = (p: St) => `${p.mp ? 1 : 0}${p.d ? 1 : 0}${p.m ?? ''}`;
// Procs whose moves are not the loc's own: the ring of life teleport (ring_of_life.rs2), which ~damage_self runs only for a
// worn ring of life at low hitpoints.
const RARE_PROCS = new Set(['ring_of_life_check']);
class Stop extends Error {}

const callsOf = (e: Expr, out: Extract<Expr, { k: 'call' }>[] = []): Extract<Expr, { k: 'call' }>[] => {
    if (e.k === 'bin') { callsOf(e.a, out); callsOf(e.b, out); }
    else if (e.k === 'neg') callsOf(e.a, out);
    else if (e.k === 'call') { for (const a of e.args) callsOf(a, out); out.push(e); }
    return out;
};

export interface Effects { move: boolean; delay: boolean; pause: boolean }
const MOVE_RE = /\b(p_teleport|p_telejump)\s*\(/, DELAY_RE = /\bp_delay\s*\(/, PAUSE_RE = /\b(p_pausebutton|p_countdialog)\b/;

// What each script can do, through the procs, labels and queues it names (as movingScripts follows them). A call to a
// proc that can neither move nor delay the player is read as its summary: the statement parser does not read while
// loops, and text procs such as ~mesbox have one.
export function scriptEffects(scripts: Map<string, Script>): Map<string, Effects> {
    const out = new Map<string, Effects>();
    const callees = new Map<string, string[]>();
    for (const [k, s] of scripts) {
        const t = s.body.map(b => b.text).join('\n');
        out.set(k, { move: MOVE_RE.test(t), delay: DELAY_RE.test(t), pause: PAUSE_RE.test(t) });
        const list: string[] = [];
        for (const m of t.matchAll(/~(\w+)/g)) list.push(`proc,${m[1]}`);
        for (const m of t.matchAll(/@(\w+)/g)) list.push(`label,${m[1]}`);
        callees.set(k, list);
    }
    for (let changed = true; changed;) {
        changed = false;
        for (const [k, list] of callees) {
            const e = out.get(k)!;
            for (const c of list) {
                const f = out.get(c);
                if (!f) continue;
                if (f.move && !e.move) { e.move = true; changed = true; }
                if (f.delay && !e.delay) { e.delay = true; changed = true; }
                if (f.pause && !e.pause) { e.pause = true; changed = true; }
            }
        }
    }
    return out;
}

// The script with each while loop removed that cannot move, delay or pause the player: the statement parser does not
// read while loops, and such a loop (text wrapping, a search of a table) does not change a hold.
export function withoutQuietLoops(s: Script, effects: Map<string, Effects>): Script {
    const loud = (t: string) => MOVE_RE.test(t) || DELAY_RE.test(t) || PAUSE_RE.test(t)
        || [...t.matchAll(/([~@])(\w+)/g)].some(m => { const f = effects.get(`${m[1] === '~' ? 'proc' : 'label'},${m[2]}`); return !f || f.move || f.delay || f.pause; });
    const body: Script['body'] = [];
    for (let i = 0; i < s.body.length; i++) {
        if (!/^while\s*\(/.test(s.body[i]!.text.trim())) { body.push(s.body[i]!); continue; }
        let depth = 0, opened = false, j = i;
        for (; j < s.body.length; j++) {
            const t = s.body[j]!.text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
            for (const c of t) { if (c === '{') { depth++; opened = true; } else if (c === '}') depth--; }
            if (opened && depth <= 0) break;
        }
        const text = s.body.slice(i, j + 1).map(b => b.text).join('\n');
        if (j < s.body.length && depth === 0 && !loud(text)) { i = j; continue; }
        body.push(s.body[i]!);
    }
    return body.length === s.body.length ? s : { ...s, body };
}

// Reads one trigger path by path: the holds that its moves end in, and the moves that end with no hold.
export function readTrigger(scripts: Map<string, Script>, trigger: Script, effects: Map<string, Effects> = scriptEffects(scripts)): TriggerRead {
    const ctx = { ast: new Map() } as unknown as Ctx;
    const out: TriggerRead = { holds: [], free: 0, freeSrc: [], unread: null };
    // Each continuation runs once for each pending value: two branches that join run the rest of the script once.
    const once = (k: K): K => { const done = new Set<string>(); return p => { const key = stKey(p); if (done.has(key)) return; done.add(key); k(p); }; };
    const freed = (p: St, at: string) => {
        if (p.m === null || p.mp) return;
        out.free++;
        const v = `${p.m} -> ${at}`;
        if (!out.freeSrc.includes(v) && out.freeSrc.length < 8) out.freeSrc.push(v);
    };
    const paused = (p: St, at: string): St => { freed(p, at); return { m: null, mp: false, d: true }; };
    const seen = new Set<string>();
    let steps = 0;
    const stop = (why: string): never => { out.unread ??= why; throw new Stop(why); };
    const step = () => { if (++steps > MAX_STEPS) stop(`more than ${MAX_STEPS} steps`); };
    const ast = (s: Script): Stmt[] => { try { return astOf(ctx, withoutQuietLoops(s, effects)); } catch (e) { return stop(`${s.type},${s.name}: ${String((e as Error).message ?? e)}`); } };
    const endScript: K = p => freed(p, 'end');
    const calls = (list: Extract<Expr, { k: 'call' }>[], i: number, p: St, s: Script, depth: number, k: K, stack: string[]): void => {
        step();
        if (i === list.length) return k(p);
        const e = list[i]!;
        const next: K = once(q => calls(list, i + 1, q, s, depth, k, stack));
        if (!e.proc) {
            if (MOVES.has(e.n)) return next({ m: `${s.file}:${e.line}`, mp: p.d, d: p.d });
            if (e.n === 'p_delay' && p.m !== null) {
                const a = e.args[0];
                if (a?.k !== 'num') return stop(`p_delay(${a?.k}) at ${s.file}:${e.line}`);
                const key = `${a.v}@${s.file}:${e.line}`;
                if (!seen.has(key)) { seen.add(key); out.holds.push({ delay: a.v, src: `${s.file}:${e.line}` }); }
                return next({ m: null, mp: false, d: p.d });
            }
            if (PAUSES.has(e.n)) return next(paused(p, `${s.file}:${e.line}`));
            return next(p);
        }
        const proc = scripts.get(`proc,${e.n}`);
        if (!proc || RARE_PROCS.has(e.n)) return next(p);
        const fx = effects.get(`proc,${e.n}`);
        if (fx && !fx.move && !fx.delay) return next(fx.pause ? paused(p, `~${e.n} at ${s.file}:${e.line}`) : p);
        return body(proc, p, depth + 1, next, stack);
    };
    // A proc's return and the end of its body go back to the caller. A label's go to the end of the script.
    const body = (s: Script, p: St, depth: number, k: K, stack: string[]): void => {
        const key = `${s.type},${s.name}`;
        // A recursive call repeats what the path has read: the path goes on after it.
        if (stack.includes(key)) return k(p);
        if (depth > MAX_DEPTH) return stop(`depth at ${key}`);
        list(ast(s), 0, p, s, depth, k, k, [...stack, key]);
    };
    const list = (stmts: Stmt[], i: number, p: St, s: Script, depth: number, k: K, ret: K, stack: string[]): void => {
        step();
        if (i === stmts.length) return k(p);
        const st = stmts[i]!;
        const next: K = once(q => list(stmts, i + 1, q, s, depth, k, ret, stack));
        switch (st.k) {
            case 'expr': return calls(callsOf(st.e), 0, p, s, depth, next, stack);
            case 'def': return st.e ? calls(callsOf(st.e), 0, p, s, depth, next, stack) : next(p);
            case 'assign': return calls(callsOf(st.e), 0, p, s, depth, next, stack);
            case 'return': return calls(st.es.flatMap(e => callsOf(e)), 0, p, s, depth, ret, stack);
            case 'jump': {
                const label = scripts.get(`label,${st.n}`);
                return calls(st.args.flatMap(e => callsOf(e)), 0, p, s, depth, q => (label ? body(label, q, depth + 1, endScript, stack) : endScript(q)), stack);
            }
            case 'if':
                return calls(callsOf(st.c), 0, p, s, depth, q => {
                    list(st.then, 0, q, s, depth, next, ret, stack);
                    if (st.else) list(st.else, 0, q, s, depth, next, ret, stack);
                    else next(q);
                }, stack);
            case 'switch':
                return calls(callsOf(st.e), 0, p, s, depth, q => {
                    for (const c of st.cases) list(c.body, 0, q, s, depth, next, ret, stack);
                    if (!st.cases.some(c => c.labels.includes('default'))) next(q);
                }, stack);
            case 'while': return stop(`while loop at ${s.file}:${st.line}`);
        }
    };
    try { body(trigger, { m: null, mp: false, d: false }, 0, endScript, []); } catch (e) { if (!(e instanceof Stop)) out.unread ??= String((e as Error).message ?? e); }
    return out;
}

export interface LandingHoldsOutput {
    note: string;
    counts: { triggers: number; holds: number; free: number; unread: number };
    holds: Record<string, LandingHold>;
}

// Builds the table from parsed scripts, loc configs and loc.pack. The key is `<loc id>:<op>`, the op 1-5, u (item on the
// loc) or t (spell on the loc). A loc's own trigger wins over its category trigger, as in the engine. Of several holds on
// a trigger's paths the table keeps the longest: a click held a tick too long costs a tick, a dropped one costs a retry.
export function buildLandingHolds(scripts: Map<string, Script>, locConfigs: Map<string, ConfigBlock>, locPack: Map<number, string>): LandingHoldsOutput {
    const moving = movingScripts(scripts);
    const effects = scriptEffects(scripts);
    const holds: Record<string, LandingHold> = {};
    const cache = new Map<string, TriggerRead>();
    let unread = 0, free = 0;
    const read = (s: Script): TriggerRead => {
        const k = `${s.type},${s.name}`;
        let r = cache.get(k);
        if (!r) { r = readTrigger(scripts, s, effects); cache.set(k, r); if (r.unread) unread++; }
        return r;
    };
    for (const [id, name] of [...locPack].sort((a, b) => a[0] - b[0])) {
        const category = locConfigs.get(name)?.props.category?.[0];
        for (const [type, op] of TRIGGERS) {
            const s = scripts.get(`${type},${name}`) ?? (category ? scripts.get(`${type},_${category}`) : undefined);
            if (!s || !moving.has(`${s.type},${s.name}`)) continue;
            const r = read(s);
            if (r.unread || !r.holds.length) continue;
            const top = r.holds.reduce((a, b) => (b.delay > a.delay ? b : a));
            const h: LandingHold = { loc: name, delay: top.delay, src: `${s.file}:${s.line}`, delaySrc: top.src };
            if (r.free > 0) { h.free = true; free++; }
            holds[`${id}:${op}`] = h;
        }
    }
    return {
        note: 'Generated by packages/knowledge/src/landing-holds.ts. The ticks the server keeps the player delayed after a loc op '
            + 'moves it (p_teleport or p_telejump, then p_delay(n)). Key: <loc id>:<op>. A click sent less than delay + 1 ticks after '
            + 'the landing tick is dropped (OpLocHandler.ts:14). free: a path of the trigger moves the player with no delay.',
        counts: { triggers: cache.size, holds: Object.keys(holds).length, free, unread },
        holds,
    };
}

export function loadLandingHoldsInput(): { scripts: Map<string, Script>; locConfigs: Map<string, ConfigBlock>; locPack: Map<number, string> } {
    const root = contentRoot();
    const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
    const files = listConfigFilesByExt(['.rs2', '.loc'], root);
    const locConfigs = new Map<string, ConfigBlock>();
    for (const f of files.get('.loc')!) for (const b of parseConfigs(read(f), f)) locConfigs.set(b.name, b);
    return {
        scripts: parseScripts(files.get('.rs2')!.map(f => ({ text: read(f), file: f }))),
        locConfigs,
        locPack: parsePack(read('pack/loc.pack')),
    };
}

if (import.meta.main) {
    const { scripts, locConfigs, locPack } = loadLandingHoldsInput();
    const out = buildLandingHolds(scripts, locConfigs, locPack);
    writeFileSync(join(knowledgeDir(), 'landing-holds.json'), JSON.stringify(out, null, 1) + '\n');
    console.log(`landing-holds: ${out.counts.holds} loc ops hold the player after a move (${out.counts.free} also move with no hold); `
        + `${out.counts.triggers} moving triggers read, ${out.counts.unread} not read`);
}
