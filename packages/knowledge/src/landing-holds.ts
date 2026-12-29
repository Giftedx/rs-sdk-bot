// The ticks the server holds the player after a loc op moves it: knowledge/landing-holds.json.
// Run: bun packages/knowledge/src/landing-holds.ts -> knowledge/landing-holds.json.
//
// A loc script that moves the player with p_teleport, p_telejump or p_exactmove and then runs p_delay(n) leaves the player delayed
// for the landing tick and n more ticks. The server drops each op packet that a delayed player sends (OpLocHandler.ts:14,
// "cannot interact while delayed", and the other client handlers that check player.delayed), so a click in that window
// does nothing. packages/core/src/landing-hold.ts reads this table and holds the next click to the first tick the server
// accepts it.
//
// Method: each loc op trigger (oploc1-5, oplocu, oploct) that can move the player is read path by path, with its @label
// jumps and ~procs inlined. The hold of a path comes from the delays after its last move: the player stays delayed
// through the moves before it (the toll gate, border_gate.rs2:73-75 and :122-124, teleports onto the gate with p_delay(2)
// and then through it with p_delay(0)), so the bot's next click follows the last landing. A chain of delays with no
// pause between them adds up: p_delay(a) then p_delay(b) holds the player a + 1 + b + 1 ticks, the same as p_delay(a + b
// + 1) (the Legends cave rock, quest_legends.rs2:349-353, holds 5 ticks after its landing). A last move that reaches a
// pause (p_pausebutton, p_countdialog) or the end of the script before a delay is "free": no hold. The paths fall in two
// kinds that the bot can tell apart: those with a dialogue before the last move (`dialogDelay`, `dialogFree`) and those
// with none (`delay`, `free`). A kind with a free path gets no hold, because the bot cannot see which path of it ran. The
// strength trial gate (quest_legends.rs2:380) shows why the kinds differ: after its dialogue the doors open with no
// delay, and the bot clicks in the landing tick; with no dialogue there is no path. A trigger that the statement parser does not read (a while loop) or that has more paths than the step budget is
// counted in `unread` and gets no entry.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listConfigFilesByExt, parseConfigs, type ConfigBlock } from './config';
import { parsePack } from './pack';
import { contentRoot, knowledgeDir } from './paths';
import { astOf, movingScripts, parseScripts, type Ctx, type Expr, type Script, type Stmt } from './shortcuts';

export interface LandingHold {
    loc: string;
    /** No dialogue before the last move: the n of the p_delay(n) chain after it. The server accepts a click n + 1 ticks after the landing tick. */
    delay?: number;
    /** No dialogue before the last move: a path lands with no delay. */
    free?: true;
    /** A dialogue before the last move: the n of the p_delay(n) chain after it. */
    dialogDelay?: number;
    /** A dialogue before the last move: a path lands with no delay. */
    dialogFree?: true;
    src: string; // trigger header line
    delaySrc: string; // the p_delay line of the longest hold
}

// p_exactmove places the player at its end tile with Player.teleport (Player.ts exactMove), so the client sees a teleport.
const MOVES = new Set(['p_teleport', 'p_telejump', 'p_exactmove']);
const PAUSES = new Set(['p_pausebutton', 'p_countdialog']);
const MAX_DEPTH = 12;
const MAX_STEPS = 50_000;
const TRIGGERS: ReadonlyArray<[string, string]> = [
    ['oploc1', '1'], ['oploc2', '2'], ['oploc3', '3'], ['oploc4', '4'], ['oploc5', '5'], ['oplocu', 'u'], ['oploct', 't'],
];
const NPC_TRIGGERS: ReadonlyArray<[string, string]> = [
    ['opnpc1', '1'], ['opnpc2', '2'], ['opnpc3', '3'], ['opnpc4', '4'], ['opnpc5', '5'], ['opnpcu', 'u'], ['opnpct', 't'],
];

export interface TriggerRead { holds: { delay: number; src: string; dialog: boolean; at: string }[]; free: number; dialogFree: number; freeSrc: string[]; freeAt: string[]; unread: string | null }
// A path's state: the src line of a move that no delay or pause has closed (m), whether a pause came before that move
// (mp), whether the path has paused (d), the delay chain that closed the path's last move (h, `<n>|<mp>|<src>`), and
// whether a later p_delay still adds to that chain (c: no pause since), and the count of moves on the path (n).
// A move is the path's anchor: the event the bot sees, after which the hold counts.
interface St { m: string | null; mp: boolean; d: boolean; h: string | null; c: boolean; n: number; dest?: string | null }
type K = (p: St) => void;
const stKey = (p: St, trackN = true) => `${p.mp ? 1 : 0}${p.d ? 1 : 0}${p.c ? 1 : 0}${trackN ? p.n : 0}${p.m ?? ''}|${p.h ?? ''}|${trackN ? (p.dest ?? '') : ''}`;
// Procs whose moves are not the loc's own: the ring of life teleport (ring_of_life.rs2), which ~damage_self runs only for a
// worn ring of life at low hitpoints. ~crystal_use of the same proc acts only on a worn crystal bow or shield
// (crystal_equipment.rs2).
const RARE_PROCS = new Set(['ring_of_life_check', 'crystal_use']);
class Stop extends Error {}

const callsOf = (e: Expr, out: Extract<Expr, { k: 'call' }>[] = []): Extract<Expr, { k: 'call' }>[] => {
    if (e.k === 'bin') { callsOf(e.a, out); callsOf(e.b, out); }
    else if (e.k === 'neg') callsOf(e.a, out);
    else if (e.k === 'call') { for (const a of e.args) callsOf(a, out); out.push(e); }
    return out;
};

export interface Effects { move: boolean; delay: boolean; pause: boolean }
const MOVE_RE = /\b(p_teleport|p_telejump|p_exactmove)\s*\(/, DELAY_RE = /\bp_delay\s*\(/, PAUSE_RE = /\b(p_pausebutton|p_countdialog)\b/;

// Splits the top-level comma-separated arguments of a call starting at its '(' index, respecting string literals
// (including nested `<...>` tags) and nested parentheses. Returns null if the call is unclosed.
function splitTopArgs(text: string, openIdx: number): string[] | null {
    const args: string[] = [];
    let depth = 0, start = openIdx + 1;
    for (let i = openIdx; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if (c === 34 /* '"' */) {
            let j = i + 1, tagDepth = 0;
            while (j < text.length) {
                const ch = text.charCodeAt(j);
                if (ch === 92 /* '\\' */) { j += 2; continue; }
                if (tagDepth === 0 && ch === 34 /* '"' */) break;
                if (ch === 60 /* '<' */) tagDepth++;
                else if (ch === 62 /* '>' */ && tagDepth > 0) tagDepth--;
                else if (tagDepth > 0 && ch === 34 /* '"' */) {
                    j++;
                    while (j < text.length && text.charCodeAt(j) !== 34) j += text.charCodeAt(j) === 92 ? 2 : 1;
                }
                j++;
            }
            i = j;
            continue;
        }
        if (c === 40 /* '(' */) depth++;
        else if (c === 41 /* ')' */) {
            depth--;
            if (depth === 0) {
                const tail = text.slice(start, i).trim();
                if (tail || args.length) args.push(tail);
                return args;
            }
        } else if (c === 44 /* ',' */ && depth === 1) {
            args.push(text.slice(start, i).trim());
            start = i + 1;
        }
    }
    return null;
}

// Collects every static callee of each script: ~proc, @label, direct jump(label), and label-typed arguments passed to
// trampolines such as @multi2..5(_header), @player_consume_item, and @mining_firstswing.
function collectCallees(scripts: Map<string, Script>): Map<string, string[]> {
    const labelParamIdx = new Map<string, number[]>();
    for (const [k, s] of scripts) {
        if (s.type !== 'label' && s.type !== 'proc') continue;
        const idx: number[] = [];
        s.params.forEach((q, i) => { if (q.type === 'label') idx.push(i); });
        if (idx.length) labelParamIdx.set(k, idx);
    }
    const callees = new Map<string, string[]>();
    for (const [k, s] of scripts) {
        const t = s.body.map(b => b.text).join('\n');
        const list: string[] = [];
        for (const m of t.matchAll(/~(\.?\w+)/g)) list.push(`proc,${m[1]}`);
        for (const m of t.matchAll(/@(\w+)/g)) list.push(`label,${m[1]}`);
        for (const m of t.matchAll(/\bjump\s*\(\s*([A-Za-z_]\w*)\s*\)/g)) list.push(`label,${m[1]}`);
        if (labelParamIdx.size) {
            for (const m of t.matchAll(/([~@])(\.?\w+)\s*\(/g)) {
                const target = `${m[1] === '~' ? 'proc' : 'label'},${m[2]}`;
                const indices = labelParamIdx.get(target);
                if (!indices) continue;
                const args = splitTopArgs(t, m.index! + m[0].length - 1);
                if (!args) continue;
                for (const idx of indices) {
                    const arg = args[idx];
                    if (arg && /^[A-Za-z_]\w*$/.test(arg)) list.push(`label,${arg}`);
                }
            }
        }
        callees.set(k, list);
    }
    return callees;
}

// What each script can do, through the procs, labels and queues it names (as movingScripts follows them). A call to a
// proc that can neither move nor delay the player is read as its summary: the statement parser does not read while
// loops, and text procs such as ~mesbox have one.
export function scriptEffects(scripts: Map<string, Script>, anchorRe: RegExp = MOVE_RE): Map<string, Effects> {
    const out = new Map<string, Effects>();
    for (const [k, s] of scripts) {
        const t = s.body.map(b => b.text).join('\n');
        out.set(k, { move: anchorRe.test(t), delay: DELAY_RE.test(t), pause: PAUSE_RE.test(t) });
    }
    const callees = collectCallees(scripts);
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
export function withoutQuietLoops(s: Script, effects: Map<string, Effects>, anchorRe: RegExp = MOVE_RE): Script {
    const loud = (t: string) => anchorRe.test(t) || DELAY_RE.test(t) || PAUSE_RE.test(t) || /\bjump\s*\(/.test(t)
        || [...t.matchAll(/([~@])(\.?\w+)/g)].some(m => { const f = effects.get(`${m[1] === '~' ? 'proc' : 'label'},${m[2]}`); return !f || f.move || f.delay || f.pause; });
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

type Call = Extract<Expr, { k: 'call' }>;
// The event a hold counts from. `at` names the anchor of a call, or null for any other call. `must`: a proc that can
// make the anchor is called to make it (a move), so its paths with no anchor go on only when none has one.
export interface Anchor { re: RegExp; must: boolean; all?: boolean; at(e: Call, s: Script): string | null }
export const MOVE_ANCHOR: Anchor = { re: MOVE_RE, must: true, at: (e, s) => (MOVES.has(e.n) ? `${s.file}:${e.line}` : null) };
// A game message (mes) with a text that the bot can match. A mes with a computed text is an anchor with no key.
export const UNKEYED = '';
export const MES_ANCHOR: Anchor = {
    re: /\bmes\s*\(/, must: false, all: true,
    at: e => (e.n !== 'mes' ? null : e.args.length === 1 && e.args[0]!.k === 'str' ? e.args[0]!.v : UNKEYED),
};
// A hold chain: `<n><SEP><dialog 0|1><SEP><delay src><SEP><anchor>`. A message text can hold any printable character.
const SEP = '\u0001';

// Reads one trigger path by path: the holds that its anchors (moves by default) end in, and the anchors that end with no hold.
export function readTrigger(scripts: Map<string, Script>, trigger: Script, effects: Map<string, Effects> = scriptEffects(scripts), anchor: Anchor = MOVE_ANCHOR): TriggerRead {
    const ctx = { ast: new Map() } as unknown as Ctx;
    const out: TriggerRead = { holds: [], free: 0, dialogFree: 0, freeSrc: [], freeAt: [], unread: null };
    const trackN = anchor.must;
    // Each continuation runs once for each pending value: two branches that join run the rest of the script once.
    const once = (k: K): K => { const done = new Set<string>(); return p => { const key = stKey(p, trackN); if (done.has(key)) return; done.add(key); k(p); }; };
    // Tail-jumped labels with no open anchor or delay chain produce the same holds/freeAt regardless of which dialogue
    // branch reached them; memoizing them collapses exponential multi-menu dialogue DAGs (e.g. gujuo, desertrescue).
    const labelDone = new Set<string>();
    const freed = (p: St, at: string) => {
        if (p.m === null) return;
        if (p.mp) out.dialogFree++; else out.free++;
        if (!out.freeAt.includes(p.m)) out.freeAt.push(p.m);
        const v = `${p.m} -> ${at}`;
        if (!out.freeSrc.includes(v) && out.freeSrc.length < 8) out.freeSrc.push(v);
    };
    const seen = new Set<string>();
    const recordHold = (h: string | null) => {
        if (h === null || seen.has(h)) return;
        seen.add(h);
        const [n, mp, src, at] = h.split(SEP);
        out.holds.push({ delay: Number(n), src: src!, dialog: mp === '1', at: at! });
    };
    const paused = (p: St, at: string): St => {
        freed(p, at);
        if (anchor.all && p.m === null) {
            recordHold(p.h);
            return { m: null, mp: false, d: true, h: null, c: false, n: p.n, dest: null };
        }
        return { m: null, mp: false, d: true, h: p.m === null ? p.h : null, c: false, n: p.n, dest: null };
    };
    let steps = 0;
    const stop = (why: string): never => { out.unread ??= why; throw new Stop(why); };
    const step = () => { if (++steps > MAX_STEPS) stop(`more than ${MAX_STEPS} steps`); };
    const ast = (s: Script): Stmt[] => { try { return astOf(ctx, withoutQuietLoops(s, effects, anchor.re)); } catch (e) { return stop(`${s.type},${s.name}: ${String((e as Error).message ?? e)}`); } };
    const endScript: K = p => {
        if (p.m !== null) return freed(p, 'end');
        recordHold(p.h);
    };
    // The number and label arguments of the procs and labels on the path, by parameter name: agility_exactmove runs
    // p_delay($movement_delay) with the delay its caller passes, and multi2..5 / player_consume_item / mining_firstswing
    // transfer control via jump($label).
    type Env = ReadonlyMap<string, number | string>;
    const numOf = (a: Expr | undefined, env: Env): number | undefined => {
        if (a?.k === 'num') return a.v;
        if (a?.k === 'var') { const v = env.get(a.n.replace(/^\$/, '')); return typeof v === 'number' ? v : undefined; }
        return undefined;
    };
    const labelOf = (a: Expr | undefined, env: Env): string | undefined => {
        if (a?.k === 'id') return a.n;
        if (a?.k === 'var') {
            const v = env.get(a.n.replace(/^\$/, ''));
            return typeof v === 'string' && !v.startsWith('lit:') && !v.startsWith('var:') ? v : undefined;
        }
        return undefined;
    };
    const coordOf = (a: Expr | undefined, env: Env, depth: number): string | null => {
        if (a?.k === 'coord') return `lit:${a.v}`;
        if (a?.k === 'var') {
            const name = a.n.replace(/^\$/, '');
            const v = env.get(name);
            if (typeof v === 'string' && (v.startsWith('lit:') || v.startsWith('var:'))) return v;
            return `var:${depth}:${name}`;
        }
        return null;
    };
    const bind = (s: Script, args: Expr[], env: Env, depth: number): Env => {
        const out = new Map<string, number | string>();
        s.params.forEach((q, i) => {
            const key = q.name.replace(/^\$/, '');
            if (q.type === 'label') {
                const l = labelOf(args[i], env);
                if (l !== undefined) out.set(key, l);
            } else if (q.type === 'coord') {
                const c = coordOf(args[i], env, depth);
                if (c !== null) out.set(key, c);
            } else {
                const v = numOf(args[i], env);
                if (v !== undefined) out.set(key, v);
            }
        });
        return out;
    };
    const calls = (list: Extract<Expr, { k: 'call' }>[], i: number, p: St, s: Script, depth: number, k: K, stack: string[], env: Env): void => {
        step();
        if (i === list.length) return k(p);
        const e = list[i]!;
        const next: K = once(q => calls(list, i + 1, q, s, depth, k, stack, env));
        if (!e.proc) {
            if (e.n === 'jump') {
                const target = labelOf(e.args[0], env);
                const label = target ? scripts.get(`label,${target}`) : undefined;
                return label ? body(label, p, depth, endScript, stack, bind(label, [], env, depth)) : endScript(p);
            }
            const at = anchor.at(e, s);
            if (at !== null) {
                if (anchor.must && MOVES.has(e.n)) {
                    const dest = coordOf(e.n === 'p_exactmove' ? e.args[1] : e.args[0], env, depth);
                    // A trailing p_teleport($end) immediately after p_exactmove($start, $end) + p_delay(n)
                    // (e.g. fence.rs2:27-28 mournerstewfence) lands on the same tile already sent by p_exactmove,
                    // so the client's landing tick was the p_exactmove tick and the delay still holds after it.
                    if ((e.n === 'p_teleport' || e.n === 'p_telejump') && dest !== null && p.dest === dest && p.m === null && p.h !== null) {
                        return next(p);
                    }
                    return next({ m: at, mp: p.d, d: p.d, h: null, c: false, n: p.n + 1, dest });
                }
                if (anchor.all) {
                    if (p.m !== null) freed(p, at || `${s.file}:${e.line}`);
                    else recordHold(p.h);
                }
                return next({ m: at, mp: p.d, d: p.d, h: null, c: false, n: p.n + 1, dest: null });
            }
            if (e.n === 'p_delay' && p.m !== null) {
                const v = numOf(e.args[0], env);
                if (v === undefined) return stop(`p_delay(${e.args[0]?.k}) at ${s.file}:${e.line}`);
                return next({ m: null, mp: false, d: p.d, h: [v, p.mp ? 1 : 0, `${s.file}:${e.line}`, p.m].join(SEP), c: true, n: p.n, dest: p.dest ?? null });
            }
            if (e.n === 'p_delay' && p.c && p.h !== null) {
                const v = numOf(e.args[0], env);
                if (v === undefined) return next({ ...p, c: false });
                const [n, mp, src, at] = p.h.split(SEP);
                return next({ ...p, h: [Number(n) + v + 1, mp, src, at].join(SEP) });
            }
            if (PAUSES.has(e.n)) return next(paused(p, `${s.file}:${e.line}`));
            return next(p);
        }
        const proc = scripts.get(`proc,${e.n}`);
        if (!proc || RARE_PROCS.has(e.n)) return next(p);
        const fx = effects.get(`proc,${e.n}`);
        if (fx && !fx.move && !fx.delay) return next(fx.pause ? paused(p, `~${e.n} at ${s.file}:${e.line}`) : p);
        if (!fx?.move) return body(proc, p, depth + 1, next, stack, bind(proc, e.args, env, depth));
        // A proc that can move the player is called to move it: ~forcemove's agility_walk returns at once only for a walk
        // of 0 tiles. Its paths that do not move go on only when none of its paths moves.
        const back: St[] = [];
        body(proc, p, depth + 1, q => { back.push(q); }, stack, bind(proc, e.args, env, depth));
        const moved = anchor.must ? back.filter(q => q.n > p.n) : [];
        for (const q of moved.length ? moved : back) next(q);
        return;
    };
    // A proc's return and the end of its body go back to the caller. A label's go to the end of the script.
    const body = (s: Script, p: St, depth: number, k: K, stack: string[], env: Env): void => {
        const labelArgs = s.params.filter(q => q.type === 'label').map(q => String(env.get(q.name.replace(/^\$/, '')) ?? '')).join(',');
        const key = labelArgs ? `${s.type},${s.name}(${labelArgs})` : `${s.type},${s.name}`;
        // A recursive call repeats what the path has read: the path goes on after it.
        if (stack.includes(key)) return k(p);
        if (s.type === 'label' && k === endScript && p.m === null && p.h === null) {
            const envKey = env.size ? [...env].map(([ek, ev]) => `${ek}=${ev}`).join(',') : '';
            const lk = `${key}|${envKey}|${stKey(p, trackN)}`;
            if (labelDone.has(lk)) return;
            labelDone.add(lk);
        }
        if (depth > MAX_DEPTH) return stop(`depth at ${key}`);
        list(ast(s), 0, p, s, depth, k, k, [...stack, key], env);
    };
    const list = (stmts: Stmt[], i: number, p: St, s: Script, depth: number, k: K, ret: K, stack: string[], env: Env): void => {
        step();
        if (i === stmts.length) return k(p);
        const st = stmts[i]!;
        const next: K = once(q => list(stmts, i + 1, q, s, depth, k, ret, stack, env));
        switch (st.k) {
            case 'expr': return calls(callsOf(st.e), 0, p, s, depth, next, stack, env);
            case 'def': {
                const after: K = q => next(q.dest === `var:${depth}:${st.n.replace(/^\$/, '')}` ? { ...q, dest: null } : q);
                return st.e ? calls(callsOf(st.e), 0, p, s, depth, after, stack, env) : after(p);
            }
            case 'assign': {
                const after: K = q => next(q.dest && st.targets.some(t => t.local && q.dest === `var:${depth}:${t.n.replace(/^\$/, '')}`) ? { ...q, dest: null } : q);
                return calls(callsOf(st.e), 0, p, s, depth, after, stack, env);
            }
            case 'return': return calls(st.es.flatMap(e => callsOf(e)), 0, p, s, depth, ret, stack, env);
            case 'jump': {
                const label = scripts.get(`label,${st.n}`);
                const to: K = q => (label ? body(label, q, depth + 1, endScript, stack, bind(label, st.args, env, depth)) : endScript(q));
                return calls(st.args.flatMap(e => callsOf(e)), 0, p, s, depth, to, stack, env);
            }
            case 'if':
                return calls(callsOf(st.c), 0, p, s, depth, q => {
                    list(st.then, 0, q, s, depth, next, ret, stack, env);
                    if (st.else) list(st.else, 0, q, s, depth, next, ret, stack, env);
                    else next(q);
                }, stack, env);
            case 'switch':
                return calls(callsOf(st.e), 0, p, s, depth, q => {
                    for (const c of st.cases) list(c.body, 0, q, s, depth, next, ret, stack, env);
                    if (!st.cases.some(c => c.labels.includes('default'))) next(q);
                }, stack, env);
            case 'while': return stop(`while loop at ${s.file}:${st.line}`);
        }
    };
    try { body(trigger, { m: null, mp: false, d: false, h: null, c: false, n: 0 }, 0, endScript, [], new Map()); } catch (e) { if (!(e instanceof Stop)) out.unread ??= String((e as Error).message ?? e); }
    return out;
}

export interface MessageHold {
    /** The n of the p_delay(n) chain after the message: the server accepts a click n + 1 ticks after the message tick. */
    delay: number;
    src: string; // a trigger that ends with the message and its delay
    delaySrc: string;
    /** True when a [queue,*] or [ai_queue*,*] cutscene trigger prints this message (may fire >30t after the player's last op). */
    queue?: true;
}

export interface DelayedModalHold {
    modal: string;
    src: string; // first if_openmain callsite
}

export interface LandingHoldsOutput {
    note: string;
    counts: { triggers: number; holds: number; free: number; unread: number; messageTriggers: number; messages: number; modals: number };
    holds: Record<string, LandingHold>;
    messages: Record<string, MessageHold>;
    modals: Record<string, DelayedModalHold>;
}

// The op triggers of locs, held items, ground objs and NPCs: the scripts that a bot's click starts.
const OP_TRIGGER = /^op(loc|held|obj|npc)([1-5]|u|t)$/;
// Queued player/NPC cutscene triggers (e.g. boss defeat queues, Shantay pass, Legends bullroarer) that run p_delay.
const QUEUE_TRIGGER = /^(queue|ai_queue\d+)$/;
// A text this short ("Ok.") can come from a script that the bot did not start.
const MIN_MESSAGE_CHARS = 12;

// The holds that start at a game message. A loc or item script that prints its last message with mes and then runs
// p_delay(n) leaves the player delayed for the message tick and n more: Shilo Village's dig prints "You might just be
// able to crawl through it..." and runs p_delay(1) (quest_zombiequeen.rs2:444-446), and the candle that the bot used on
// the fissure in the message tick was dropped (route chain 50304550294 seed 8, 13 ticks). The key is the message text
// as the script writes it (`<...>` is a computed part). A text that ends any read path with no delay, or that a
// computed message follows, gets no entry: the bot cannot tell which path printed it. Of several holds the longest wins.
export function buildMessageHolds(scripts: Map<string, Script>, freeMessages?: Iterable<string>): { triggers: number; messages: Record<string, MessageHold> } {
    const effects = scriptEffects(scripts, MES_ANCHOR.re);
    const best = new Map<string, MessageHold>(), free = new Set<string>(freeMessages);
    for (const [, s] of scripts) {
        if (OP_TRIGGER.test(s.type) || QUEUE_TRIGGER.test(s.type) || s.type === 'proc' || s.type === 'label') continue;
        if (s.file.startsWith('_test/') || s.file.includes('/_test/')) continue;
        for (const line of s.body) {
            for (const m of line.text.matchAll(/\bmes\s*\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)) free.add(m[1]!);
        }
    }
    let triggers = 0;
    for (const [k, s] of scripts) {
        const isOp = OP_TRIGGER.test(s.type);
        const isQueue = !isOp && QUEUE_TRIGGER.test(s.type);
        if (!isOp && !isQueue) continue;
        if (s.file.startsWith('_test/') || s.file.includes('/_test/')) continue;
        const fx = effects.get(k);
        // A trigger with a message and no delay is read too: its messages end with no hold.
        if (!fx?.move) continue;
        triggers++;
        const r = readTrigger(scripts, s, effects, MES_ANCHOR);
        if (r.unread) continue;
        for (const t of r.freeAt) free.add(t);
        for (const h of r.holds) {
            const old = best.get(h.at);
            const queueFlag = isQueue || old?.queue ? { queue: true as const } : {};
            if (!old || h.delay < old.delay) best.set(h.at, { delay: h.delay, src: `${s.file}:${s.line}`, delaySrc: h.src, ...queueFlag });
            else if (isQueue && !old.queue) best.set(h.at, { ...old, queue: true });
        }
    }
    const messages: Record<string, MessageHold> = {};
    for (const [t, h] of [...best].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (t === UNKEYED || free.has(t) || t.replace(/<[^>]*>/g, '').length < MIN_MESSAGE_CHARS) continue;
        messages[t] = h;
    }
    return { triggers, messages };
}

// Non-interactive main modals (such as sailing cutscenes: ship_journey, misc_shipjourney, swamp_boatjourney) that
// have no if_button handler and where every non-test if_openmain callsite delays the player and closes the modal
// with if_close. While such a modal is open the server drops world ops and MoveClick (player.delayed).
export function buildDelayedModals(
    scripts: Map<string, Script>,
    interfacePack?: Map<number, string>,
    effects: Map<string, Effects> = scriptEffects(scripts),
): Record<string, DelayedModalHold> {
    if (!interfacePack) return {};
    const idByName = new Map<string, number>();
    for (const [id, name] of interfacePack) {
        if (!name.includes(':')) idByName.set(name, id);
    }
    const hasButton = new Set<string>();
    const closes = new Set<string>();
    const callees = new Map<string, string[]>();
    for (const [k, s] of scripts) {
        if (s.type === 'if_button') hasButton.add(s.name.split(':')[0]!);
        const t = s.body.map(b => b.text).join('\n');
        if (/\bif_close\b/.test(t)) closes.add(k);
        const list: string[] = [];
        for (const m of t.matchAll(/~(\w+)/g)) list.push(`proc,${m[1]}`);
        for (const m of t.matchAll(/@(\w+)/g)) list.push(`label,${m[1]}`);
        callees.set(k, list);
    }
    for (let changed = true; changed;) {
        changed = false;
        for (const [k, list] of callees) {
            if (closes.has(k)) continue;
            if (list.some(c => closes.has(c))) { closes.add(k); changed = true; }
        }
    }
    const opens = new Map<string, { src: string; ok: boolean }[]>();
    for (const [, s] of scripts) {
        if (s.file.startsWith('_test/') || s.file.includes('/_test/')) continue;
        for (let i = 0; i < s.body.length; i++) {
            const line = s.body[i]!;
            for (const m of line.text.matchAll(/\bif_openmain\s*\(\s*([a-z0-9_]+)\s*\)/g)) {
                const name = m[1]!;
                const tail = s.body.slice(i).map(b => b.text).join('\n');
                const tailCalls = [...tail.matchAll(/([~@])(\w+)/g)].map(x => `${x[1] === '~' ? 'proc' : 'label'},${x[2]}`);
                const delays = DELAY_RE.test(tail) || tailCalls.some(c => effects.get(c)?.delay);
                const closed = /\bif_close\b/.test(tail) || tailCalls.some(c => closes.has(c));
                const list = opens.get(name) ?? [];
                list.push({ src: `${s.file}:${line.line}`, ok: delays && closed });
                opens.set(name, list);
            }
        }
    }
    const entries: [number, string, string][] = [];
    for (const [name, list] of opens) {
        if (hasButton.has(name) || !list.every(x => x.ok)) continue;
        const id = idByName.get(name);
        if (id === undefined) continue;
        const firstSrc = [...list].sort((a, b) => (a.src < b.src ? -1 : 1))[0]!.src;
        entries.push([id, name, firstSrc]);
    }
    entries.sort((a, b) => a[0] - b[0]);
    const modals: Record<string, DelayedModalHold> = {};
    for (const [id, modal, src] of entries) modals[String(id)] = { modal, src };
    return modals;
}

// Builds the table from parsed scripts, loc/npc configs and loc.pack/npc.pack. Loc keys are `<loc id>:<op>`, NPC keys
// are `npc:<npc id>:<op>`, with op 1-5, u (item on target) or t (spell on target). An entity's own trigger wins over
// its category trigger, as in the engine. Of several holds on a trigger's paths the table keeps the longest: a click
// held a tick too long costs a tick, a dropped one costs a retry.
export function buildLandingHolds(
    scripts: Map<string, Script>,
    locConfigs: Map<string, ConfigBlock>,
    locPack: Map<number, string>,
    npcConfigs?: Map<string, ConfigBlock>,
    npcPack?: Map<number, string>,
    interfacePack?: Map<number, string>,
    freeMessages?: Iterable<string>,
): LandingHoldsOutput {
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
    const collect = (
        pack: Map<number, string>,
        configs: Map<string, ConfigBlock>,
        triggers: ReadonlyArray<[string, string]>,
        keyOf: (id: number, op: string) => string,
    ) => {
        for (const [id, name] of [...pack].sort((a, b) => a[0] - b[0])) {
            const category = configs.get(name)?.props.category?.[0];
            for (const [type, op] of triggers) {
                const s = scripts.get(`${type},${name}`) ?? (category ? scripts.get(`${type},_${category}`) : undefined);
                const sk = s ? `${s.type},${s.name}` : '';
                if (!s || (!moving.has(sk) && !effects.get(sk)?.move)) continue;
                const r = read(s);
                if (r.unread || !r.holds.length) continue;
                const isNpc = s.type.startsWith('opnpc');
                const top = isNpc
                    ? r.holds.reduce((a, b) => (b.delay < a.delay ? b : a))
                    : r.holds.reduce((a, b) => (b.delay > a.delay ? b : a));
                const h: LandingHold = { loc: name, src: `${s.file}:${s.line}`, delaySrc: top.src };
                const direct = r.holds.filter(x => !x.dialog), dialog = r.holds.filter(x => x.dialog);
                if (direct.length) h.delay = Math.max(...direct.map(x => x.delay));
                if (r.free > 0) h.free = true;
                if (dialog.length) h.dialogDelay = isNpc ? Math.min(...dialog.map(x => x.delay)) : Math.max(...dialog.map(x => x.delay));
                if (r.dialogFree > 0) h.dialogFree = true;
                if (h.free || h.dialogFree) free++;
                holds[keyOf(id, op)] = h;
            }
        }
    };
    collect(locPack, locConfigs, TRIGGERS, (id, op) => `${id}:${op}`);
    if (npcConfigs && npcPack) collect(npcPack, npcConfigs, NPC_TRIGGERS, (id, op) => `npc:${id}:${op}`);
    const msg = buildMessageHolds(scripts, freeMessages);
    const modals = buildDelayedModals(scripts, interfacePack, effects);
    return {
        note: 'Generated by packages/knowledge/src/landing-holds.ts. The ticks the server keeps the player delayed after a loc or NPC op '
            + 'moves it (p_teleport, p_telejump or p_exactmove, then p_delay(n)). Key: <loc id>:<op> or npc:<npc id>:<op>. A click sent less than delay + 1 ticks after '
            + 'the landing tick is dropped (OpLocHandler.ts:14). delay/free: paths with no dialogue before the last move; '
            + 'dialogDelay/dialogFree: paths with one. free: a path of that kind lands with no delay. messages: the same hold after '
            + 'a loc, item, obj or NPC op script prints its last game message (mes, then p_delay(n)). Key: the message text. '
            + 'modals: non-interactive main modals whose every if_openmain callsite delays the player until if_close. Key: interface id.',
        counts: { triggers: cache.size, holds: Object.keys(holds).length, free, unread, messageTriggers: msg.triggers, messages: Object.keys(msg.messages).length, modals: Object.keys(modals).length },
        holds,
        messages: msg.messages,
        modals,
    };
}

export function loadLandingHoldsInput(): {
    scripts: Map<string, Script>;
    locConfigs: Map<string, ConfigBlock>;
    locPack: Map<number, string>;
    npcConfigs: Map<string, ConfigBlock>;
    npcPack: Map<number, string>;
    interfacePack: Map<number, string>;
    freeMessages: Set<string>;
} {
    const root = contentRoot();
    const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
    const files = listConfigFilesByExt(['.rs2', '.loc', '.npc', '.dbrow'], root);
    const locConfigs = new Map<string, ConfigBlock>();
    for (const f of files.get('.loc')!) for (const b of parseConfigs(read(f), f)) locConfigs.set(b.name, b);
    const npcConfigs = new Map<string, ConfigBlock>();
    for (const f of files.get('.npc')!) for (const b of parseConfigs(read(f), f)) npcConfigs.set(b.name, b);
    // Consumption dbrow messages (e.g. "You eat the Karambwan.", "You drink the cocktail.") are printed via db_getfield
    // with no p_delay on normal items; mark them free so a custom effect sharing the same text never creates a false hold.
    const freeMessages = new Set<string>();
    for (const f of files.get('.dbrow') ?? []) {
        for (const m of read(f).matchAll(/^data=consume_message\d*,(.+)$/gm)) freeMessages.add(m[1]!.trim());
    }
    return {
        scripts: parseScripts(files.get('.rs2')!.map(f => ({ text: read(f), file: f }))),
        locConfigs,
        locPack: parsePack(read('pack/loc.pack')),
        npcConfigs,
        npcPack: parsePack(read('pack/npc.pack')),
        interfacePack: parsePack(read('pack/interface.pack')),
        freeMessages,
    };
}

if (import.meta.main) {
    const { scripts, locConfigs, locPack, npcConfigs, npcPack, interfacePack, freeMessages } = loadLandingHoldsInput();
    const out = buildLandingHolds(scripts, locConfigs, locPack, npcConfigs, npcPack, interfacePack, freeMessages);
    writeFileSync(join(knowledgeDir(), 'landing-holds.json'), JSON.stringify(out, null, 1) + '\n');
    console.log(`landing-holds: ${out.counts.holds} loc/NPC ops hold the player after a move (${out.counts.free} also move with no hold); `
        + `${out.counts.triggers} moving triggers read, ${out.counts.unread} not read; ${out.counts.messages} messages hold the player `
        + `(${out.counts.messageTriggers} op triggers read); ${out.counts.modals} delayed modals`);
}
