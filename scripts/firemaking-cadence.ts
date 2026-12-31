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
export interface FmRunResult { ok: boolean; reason: string; fires: FmFire[]; rearms: number; skipped: number }

const LOG_CLOCK = 4, TIMER = 3;

export async function runFmOps(s: Session, ops: readonly FmOp[], opt: { stop?: () => boolean; trace?: (line: string) => void } = {}): Promise<FmRunResult> {
    const fires: FmFire[] = [];
    const trace = opt.trace ?? (() => {});
    const stop = opt.stop ?? (() => false);
    const pos = () => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    const on = (t: { x: number; z: number }) => { const p = pos(); return p.x === t.x && p.z === t.z; };
    const slot = (id: number) => (s.sdk.getInventory() as { id: number; slot: number }[]).find(i => i.id === id)?.slot;
    const level = () => s.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
    const useOn = (id: number): boolean => {
        const a = slot(TINDERBOX), b = slot(id);
        if (a === undefined || b === undefined) return false;
        void s.direct({ type: 'useItemOnItem', sourceSlot: a, targetSlot: b, reason: 'SDK' });
        return true;
    };
    const ground = (id: number, t: { x: number; z: number }) => ((s.sdk.getState() as { groundItems?: { id: number; x: number; z: number }[] } | undefined)?.groundItems ?? [])
        .some(g => g.id === id && g.x === t.x && g.z === t.z);
    const modal = () => { const st = s.sdk.getState(); return !!(st?.dialog?.isOpen || st?.modalOpen); };
    const beat = async () => {
        await waitTicks(s, 1);
        if (modal()) void s.direct({ type: 'closeModal', reason: 'SDK' });
    };
    let free = s.tick() + 1, logDue = -Infinity, timerDue = 0, rearms = 0, skipped = 0;
    // Waits for the push that a fire gives, or for the limit.
    const pushed = async (at: { x: number; z: number }, until: number): Promise<boolean> => {
        while (on(at)) {
            if (s.tick() >= until || stop()) return false;
            await beat();
        }
        return true;
    };
    const walk = async (t: { x: number; z: number }) => {
        for (let n = 0; !on(t) && n < 40 && !stop(); n++) {
            if (n % 5 === 0) void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
            await beat();
        }
    };
    const lit = (op: FmFire['op'], at: { x: number; z: number }) => {
        fires.push({ op, tick: s.tick(), x: at.x, z: at.z });
        free = s.tick() + 2;
        if (op !== 'jogre') logDue = s.tick() + LOG_CLOCK;
        trace(`FIRE ${op} t=${s.tick()} ${at.x},${at.z}`);
    };
    const skip = (o: FmOp, why: string) => { skipped++; trace(`SKIP ${o.op} t=${s.tick()} ${why} me=${JSON.stringify(pos())}`); };
    const done = (ok: boolean, reason: string): FmRunResult => ({ ok, reason, fires, rearms, skipped });
    // The first click on a log starts a 3-tick attempt. A pickup in these ticks does not stop its clock.
    const firstLog = ops.find((o): o is Extract<FmOp, { id: number }> => o.op === 'ground-log');
    if (ops[0]?.op === 'take' && firstLog && on(firstLog)) {
        void s.direct({ type: 'interactGroundItem', x: firstLog.x, z: firstLog.z, itemId: firstLog.id, optionIndex: 4, reason: 'SDK' });
        logDue = s.tick() + 1 + 3;
        await beat();
    }
    for (const o of ops) {
        if (stop()) return done(false, 'stopped');
        // A Jogre fire can come one tick after a log fire, so its wait starts at once.
        while (o.op !== 'jogre' && s.tick() + 1 < free) await beat();
        if (o.op === 'arm') {
            if (!on(o)) await walk(o);
            if (!useOn(OBJ_JOGRE_BONES)) { skip(o, 'no Jogre bone in the pack'); continue; }
            timerDue = s.tick() + 1 + TIMER;
            trace(`ARM t=${s.tick() + 1}`);
            await beat();
            continue;
        }
        const at = { x: o.x, z: o.z };
        if (o.op === 'take') {
            if (!ground(o.id, at)) { skip(o, `no ${o.id} at ${at.x},${at.z}`); continue; }
            void s.direct({ type: 'interactGroundItem', ...at, itemId: o.id, optionIndex: 3, reason: 'SDK' });
            const held = s.sdk.getInventory().length;
            await beat();
            for (let n = 0; s.sdk.getInventory().length === held && n < 4; n++) await beat();
            trace(`TAKE ${o.id} t=${s.tick()} held=${s.sdk.getInventory().length}`);
            continue;
        }
        if (o.op === 'jogre') {
            if (!on(at) && fires.at(-1)?.tick !== s.tick() && timerDue < s.tick()) await walk(at);
            // Not on the tile: the fire came already, or an act before it was lost.
            if (!on(at)) { skip(o, `not on ${at.x},${at.z}`); continue; }
            let burned = await pushed(at, timerDue + 2);
            for (let n = 0; !burned && n < 4 && !stop() && level() >= 30 && ground(OBJ_JOGRE_BONES, at); n++) {
                while (s.tick() + 1 < free) await beat();
                if (!useOn(OBJ_JOGRE_BONES)) break;
                rearms++;
                timerDue = s.tick() + 1 + TIMER;
                trace(`REARM t=${s.tick() + 1}`);
                await beat();
                burned = await pushed(at, timerDue + 1);
            }
            if (burned) lit('jogre', at); else skip(o, `at ${at.x},${at.z}`);
            continue;
        }
        const usable = (id: number) => level() >= (LOG_LEVELS[id] ?? 1);
        const logId: number = o.id;
        const fromPack = (): number | undefined => [logId, ...Object.keys(LOG_LEVELS).map(Number).reverse()].find(id => usable(id) && slot(id) !== undefined);
        const lay = o.op === 'ground-log' && usable(logId) && ground(logId, at);
        if (!lay) {
            const id = fromPack();
            if (id === undefined) { skip(o, `no log ${logId}`); continue; }
            if (!on(at)) await walk(at);
            while (s.tick() + 1 < logDue) await beat();
            useOn(id);
        } else {
            void s.direct({ type: 'interactGroundItem', ...at, itemId: logId, optionIndex: 4, reason: 'SDK' });
            for (let n = 0; !on(at) && n < 12; n++) await beat();
        }
        // A failed roll repeats by itself each 4 ticks. A lost click does not, so it goes out again.
        let burned = false;
        for (let n = 0; n < 6 && !burned && !stop(); n++) {
            burned = await pushed(at, s.tick() + 14);
            if (!burned) { trace(`RECLICK t=${s.tick()} log at ${at.x},${at.z} level=${level()} modal=${!!s.sdk.getState()?.dialog?.isOpen} said=${JSON.stringify((s.sdk.getState()?.gameMessages ?? []).slice(-4).map(m => `${m.tick}:${m.text}`))}`); void s.direct({ type: 'interactGroundItem', ...at, itemId: logId, optionIndex: 4, reason: 'SDK' }); }
        }
        if (burned) lit(lay ? 'ground-log' : 'pack-log', at); else skip(o, `log ${logId} did not light`);
    }
    while (s.tick() < free - 1) await beat();
    return done(true, 'done');
}
