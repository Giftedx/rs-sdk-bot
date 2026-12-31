// Runs Jogre bone fires beside the log fires of one Firemaking line.
// Logs: a roll each 4 ticks (skill_firemaking/scripts/firemaking.rs2, %action_delay). Jogre bones: tinderbox on a bone in
// the pack drops that bone and starts a 3-tick timer, which lights a Jogre bone on the tile where the player then stands
// (quests/quest_tbwt/scripts/tbwt_jogre_bones.rs2). The timer does not read %action_delay. A walk or an interaction with
// the ground clears it, so the log after an armed timer comes from the pack.
// Clock: a packet that is sent when the client shows tick n counts in tick n + 1. A fire in tick T pushes the player one
// tile west in tick T, refuses the packets of T + 1 and pays its XP in T + 1.
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';

export const OBJ_JOGRE_BONES = 3125;
export const TINDERBOX = 590;
export const JOGRE_XP = 2250;
const LOG_LEVELS: Readonly<Record<number, number>> = { 1511: 1, 1521: 15, 1519: 30, 1517: 45, 1515: 60, 1513: 75 };

export type FmOp =
    | { op: 'pack-log' | 'ground-log' | 'take'; id: number; x: number; z: number }
    | { op: 'arm'; x: number; z: number }
    | { op: 'jogre'; x: number; z: number };

export interface FmFire { op: 'pack-log' | 'ground-log' | 'jogre'; tick: number; x: number; z: number }
export interface FmRunResult { ok: boolean; reason: string; fires: FmFire[]; skipped: number }

const LOG_CLOCK = 4, TIMER = 3, PACK_SLOTS = 28;
/** From this level each roll of a fire succeeds (stat_random(firemaking, 64, 512)). */
const SURE_LEVEL = 43;
/** At level 1 a roll fails 3 times in 4, so 12 failed rolls in a row are normal. */
const MAX_MISSES = 60;
/** The timer can start a little before the level of sure rolls. The log fire between the start of the timer
 * and the bone fire gives the last levels. */
const ARM_LEVEL = 40;

/**
 * Plays the acts in order. The log clock decides: a log click that comes one tick late starts a new attempt and costs 4 ticks,
 * and a lost bone costs about 1 tick. So an act that would delay the next log is left out, and no act waits for the proof of
 * the act before it.
 */
export async function runFmOps(s: Session, ops: readonly FmOp[], opt: { stop?: () => boolean; trace?: (line: string) => void } = {}): Promise<FmRunResult> {
    const fires: FmFire[] = [];
    const trace = opt.trace ?? (() => {});
    const stop = opt.stop ?? (() => false);
    type Tile = { x: number; z: number };
    const pos = () => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    const steps = (t: Tile) => { const p = pos(); return Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)); };
    const on = (t: Tile) => steps(t) === 0;
    const pack = () => s.sdk.getInventory() as { id: number; slot: number }[];
    const slot = (id: number) => pack().find(i => i.id === id)?.slot;
    const held = (id: number) => pack().filter(i => i.id === id).length;
    const level = () => s.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
    const usable = (id: number) => level() >= (LOG_LEVELS[id] ?? 100);
    const KINDS = Object.keys(LOG_LEVELS).map(Number).sort((a, b) => LOG_LEVELS[b]! - LOG_LEVELS[a]!);
    const packLog = (id: number) => [id, ...KINDS].find(k => usable(k) && slot(k) !== undefined);
    const useOn = (id: number) => {
        const a = slot(TINDERBOX), b = slot(id);
        if (a !== undefined && b !== undefined) void s.direct({ type: 'useItemOnItem', sourceSlot: a, targetSlot: b, reason: 'SDK' });
    };
    const click = (id: number, t: Tile, optionIndex: 3 | 4) => void s.direct({ type: 'interactGroundItem', x: t.x, z: t.z, itemId: id, optionIndex, reason: 'SDK' });
    const ground = (id: number, t: Tile) => ((s.sdk.getState() as { groundItems?: { id: number; x: number; z: number }[] } | undefined)?.groundItems ?? [])
        .some(g => g.id === id && g.x === t.x && g.z === t.z);
    const beat = async () => {
        await waitTicks(s, 1);
        const st = s.sdk.getState();
        if (st?.dialog?.isOpen || st?.modalOpen) void s.direct({ type: 'closeModal', reason: 'SDK' });
    };
    const walk = async (t: Tile) => {
        for (let n = 0; !on(t) && n < 40 && !stop(); n++) {
            if (n % 5 === 0) void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
            await beat();
        }
    };
    // `free`: the first tick whose packets count. `due`: the tick of the next log roll. `boneDue`: the tick of the bone timer, or 0.
    let free = s.tick() + 1, due = -Infinity, boneDue = 0, skipped = 0;
    const lit = (op: FmFire['op'], at: Tile) => {
        fires.push({ op, tick: s.tick(), x: at.x, z: at.z });
        free = s.tick() + 2;
        if (op !== 'jogre') due = s.tick() + LOG_CLOCK;
        if (op === 'jogre' || boneDue <= s.tick()) boneDue = 0;
        trace(`FIRE ${op} t=${s.tick()} ${at.x},${at.z}`);
    };
    const skip = (o: FmOp, why: string) => { skipped++; trace(`SKIP ${o.op} t=${s.tick()} ${why} me=${JSON.stringify(pos())}`); };
    const done = (ok: boolean, reason: string): FmRunResult => ({ ok, reason, fires, skipped });

    /** Takes items of one tile while the clock leaves a tick for each. Returns the items that stay on the ground. */
    const take = async (t: Tile, ids: readonly number[]): Promise<number[]> => {
        const before = new Map(ids.map(id => [id, held(id)] as const));
        for (;;) {
            while (s.tick() + 1 < free && !stop()) await beat();
            const got = new Map([...before].map(([id, n]) => [id, held(id) - n] as const));
            const rest = ids.filter(id => { const n = got.get(id)!; if (n > 0) got.set(id, n - 1); return n <= 0; });
            const id = rest.find(k => ground(k, t));
            const at = s.tick() + 1 + Math.max(0, Math.ceil(steps(t) / 2) - 1);
            if (id === undefined || stop() || (due !== -Infinity && at >= due)) return rest;
            // Lost logs can fill the pack with bones. A log is worth more than a bone.
            const spare = pack().length >= PACK_SLOTS && id !== OBJ_JOGRE_BONES ? slot(OBJ_JOGRE_BONES) : undefined;
            if (spare !== undefined) void s.direct({ type: 'dropItem', slot: spare, reason: 'SDK' });
            click(id, t, 3);
            await beat();
            trace(`TAKE ${id} t=${s.tick()} held=${pack().length}`);
        }
    };

    // The first click on a log starts a 3-tick attempt. A pickup in these ticks does not stop its clock.
    const firstLog = ops.find((o): o is Extract<FmOp, { id: number }> => o.op === 'ground-log');
    if (ops[0]?.op === 'take' && firstLog && on(firstLog)) {
        click(firstLog.id, firstLog, 4);
        due = s.tick() + 1 + 3;
        await beat();
    }
    let owed: number[] = [];
    for (let k = 0; k < ops.length; k++) {
        const o = ops[k]!, at = { x: o.x, z: o.z };
        if (stop()) return done(false, 'stopped');
        // The XP of a fire shows one tick after the push, and the level decides which log burns. A bone fire can come in that tick.
        while (o.op !== 'jogre' && s.tick() + 1 < free && !stop()) await beat();
        if (o.op === 'take') {
            const ids = [o.id];
            while (ops[k + 1]?.op === 'take') ids.push((ops[++k] as { id: number }).id);
            owed = await take(at, ids.sort((a, b) => Number(a === OBJ_JOGRE_BONES) - Number(b === OBJ_JOGRE_BONES)));
            if (owed.length) skip(o, `left ${owed.join(',')}`);
            continue;
        }
        if (o.op === 'arm') {
            const next = ops.slice(k + 1).find(q => q.op === 'jogre');
            // The timer must end after the next log fire, and its roll must succeed.
            if (level() < ARM_LEVEL || slot(OBJ_JOGRE_BONES) === undefined || packLog(0) === undefined || !next || !ground(OBJ_JOGRE_BONES, next)) { skip(o, 'no bone, log or level'); continue; }
            if (!on(at)) await walk(at);
            while (s.tick() + 1 < Math.max(free, due - 2) && !stop()) await beat();
            if (s.tick() + 1 >= due) { skip(o, 'no tick left'); continue; }
            const n = held(OBJ_JOGRE_BONES);
            useOn(OBJ_JOGRE_BONES);
            await beat();
            boneDue = s.tick() + TIMER + (held(OBJ_JOGRE_BONES) < n ? 0 : 1);
            trace(`ARM t=${boneDue - TIMER}`);
            continue;
        }
        if (o.op === 'jogre') {
            // After a bone fire the first packet counts 2 ticks later. A click for the next log clears the timer.
            if (!boneDue || !on(at) || boneDue + 2 > due) { skip(o, `timer ${boneDue}, log ${due}`); boneDue = 0; continue; }
            while (on(at) && s.tick() <= boneDue && !stop()) await beat();
            if (on(at)) { skip(o, 'no fire'); boneDue = 0; } else lit('jogre', at);
            continue;
        }

        const planned: number = o.id;
        const lying = () => (o.op === 'ground-log' ? [planned, ...KINDS].find(q => usable(q) && ground(q, at)) : undefined);
        let id = lying(), fromPack = id === undefined, log = id ?? packLog(planned) ?? 0, n = held(log);
        if (!log) { skip(o, `no log ${planned}`); owed = []; continue; }
        const send = () => { if (fromPack) useOn(log); else { boneDue = 0; click(log, at, 4); } };
        if (fromPack && !on(at)) await walk(at);
        while (s.tick() + 1 < (fromPack ? Math.max(free, due) : free) && !stop()) await beat();
        send();
        let start = s.tick() + 1, stood = on(at), fire: FmFire['op'] | undefined, misses = 0;
        // One tick. It says if a fire pushed the player off the tile.
        const burned = async (): Promise<boolean> => {
            await beat();
            if (on(at)) {
                if (!stood) { stood = true; start = Math.max(start, s.tick()); }
                return false;
            }
            // A roll in the tick of the arrival pushes at once, so the player never shows on the tile.
            const p = pos();
            if (!stood && !(s.tick() >= due && p.x === at.x - 1 && p.z === at.z)) return false;
            // A late click leaves the timer time to light its own bone on this tile. The log stays there, and its clock runs.
            const bone = fromPack && boneDue > 0 && s.tick() !== due && (s.tick() === boneDue || s.tick() === boneDue + 1);
            fire = bone ? 'jogre' : fromPack ? 'pack-log' : 'ground-log';
            return true;
        };
        while (misses < (level() < SURE_LEVEL ? MAX_MISSES : 4) && !stop() && !await burned()) {
            if (!stood) { if (s.tick() - start > 12) break; continue; }
            if (due < start) due = start + LOG_CLOCK - 1;
            if (s.tick() < due) continue;
            // A failed roll or a late click: both give the next roll 4 ticks later.
            misses++;
            due += LOG_CLOCK;
            trace(`MISS t=${s.tick()} ${o.op} level=${level()}`);
            if (await burned()) break;
            if (!fromPack && (id = lying()) !== log) {
                // A second click for a pickup can take the log of this tile. It is in the pack then.
                fromPack = id === undefined;
                log = id ?? packLog(planned) ?? 0;
                n = held(log);
                if (!log) break;
                if (fromPack) { send(); start = s.tick() + 1; due = start + LOG_CLOCK - 1; continue; }
            }
            if (fromPack) {
                if (await burned()) break;
                if (held(log) === n) { send(); start = s.tick() + 1; due = start + LOG_CLOCK - 1; }
                continue;
            }
            const extra = owed.find(q => ground(q, at));
            if (extra !== undefined) {
                const had = held(extra);
                click(extra, at, 3);
                if (await burned()) break;
                if (held(extra) > had) owed.splice(owed.indexOf(extra), 1);
            }
            send();
        }
        owed = [];
        if (fire) lit(fire, at); else skip(o, `log ${log} did not light`);
    }
    while (s.tick() < free - 1) await beat();
    return done(true, 'done');
}
