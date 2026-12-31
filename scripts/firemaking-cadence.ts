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

export type FmOp =
    | { op: 'pack-log'; id: number; x: number; z: number }
    | { op: 'ground-log'; id: number; x: number; z: number }
    | { op: 'arm' }
    | { op: 'jogre'; x: number; z: number }
    | { op: 'take'; id: number };

export interface FmFire { op: 'pack-log' | 'ground-log' | 'jogre'; tick: number; x: number; z: number }
export interface FmRunResult { ok: boolean; reason: string; fires: FmFire[]; rearms: number }

const LOG_CLOCK = 4, TIMER = 3;

export async function runFmOps(s: Session, ops: readonly FmOp[], opt: { stop?: () => boolean; onFire?: (n: number) => void; trace?: (line: string) => void } = {}): Promise<FmRunResult> {
    const fires: FmFire[] = [];
    const trace = opt.trace ?? (() => {});
    const pos = () => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    const slot = (id: number) => (s.sdk.getInventory() as { id: number; slot: number }[]).find(i => i.id === id)?.slot;
    const useOn = (id: number) => {
        const a = slot(TINDERBOX), b = slot(id);
        if (a === undefined || b === undefined) return undefined;
        return s.direct({ type: 'useItemOnItem', sourceSlot: a, targetSlot: b, reason: 'SDK' });
    };
    let free = s.tick() + 1, logDue = -Infinity, timerDue = 0, rearms = 0;
    const fail = (reason: string): FmRunResult => ({ ok: false, reason: `${reason} at op ${i} me=${JSON.stringify(pos())}`, fires, rearms });
    const modal = () => { const st = s.sdk.getState(); return !!(st?.dialog?.isOpen || st?.modalOpen); };
    const beat = async () => {
        await waitTicks(s, 1);
        if (modal()) void s.direct({ type: 'closeModal', reason: 'SDK' });
    };
    // Waits for the push that a fire gives, or for the limit.
    const pushed = async (at: { x: number; z: number }, until: number): Promise<boolean> => {
        while (pos().x === at.x && pos().z === at.z) {
            if (s.tick() >= until || opt.stop?.()) return false;
            await beat();
        }
        return true;
    };
    const lit = (op: FmFire['op'], at: { x: number; z: number }) => {
        fires.push({ op, tick: s.tick(), ...at });
        free = s.tick() + 2;
        if (op !== 'jogre') logDue = s.tick() + LOG_CLOCK;
        trace(`FIRE ${op} t=${s.tick()} ${at.x},${at.z}`);
        opt.onFire?.(fires.length);
    };
    let i = 0;
    for (; i < ops.length; i++) {
        if (opt.stop?.()) return fail('stopped');
        const o = ops[i]!;
        // A Jogre fire can come one tick after a log fire, so its wait starts at once.
        while (o.op !== 'jogre' && s.tick() + 1 < free) await beat();
        if (o.op === 'take') {
            const me = pos();
            void s.direct({ type: 'interactGroundItem', x: me.x, z: me.z, itemId: o.id, optionIndex: 3, reason: 'SDK' });
            await beat();
            continue;
        }
        if (o.op === 'arm') {
            const act = useOn(OBJ_JOGRE_BONES);
            if (!act) return fail('no Jogre bone in the pack');
            void act;
            timerDue = s.tick() + 1 + TIMER;
            trace(`ARM t=${s.tick() + 1}`);
            await beat();
            continue;
        }
        const at = { x: o.x, z: o.z }, me = pos();
        if (me.x !== at.x || me.z !== at.z) return fail(`not on the tile ${o.op} ${at.x},${at.z}`);
        if (o.op === 'jogre') {
            for (let n = 0; !(await pushed(at, timerDue + 2)); n++) {
                if (opt.stop?.() || n === 3) return fail('Jogre fire did not come');
                if (!useOn(OBJ_JOGRE_BONES)) return fail('no Jogre bone to start the timer again');
                rearms++;
                timerDue = s.tick() + 1 + TIMER;
                trace(`REARM t=${s.tick() + 1}`);
                await beat();
            }
            lit('jogre', at);
            continue;
        }
        if (o.op === 'pack-log') {
            while (s.tick() + 1 < logDue) await beat();
            const act = useOn(o.id);
            if (!act) return fail(`no log ${o.id} in the pack`);
            void act;
        } else void s.direct({ type: 'interactGroundItem', x: at.x, z: at.z, itemId: o.id, optionIndex: 4, reason: 'SDK' });
        // A failed roll repeats by itself each 4 ticks.
        if (!(await pushed(at, s.tick() + 80))) return fail(`log ${o.id} did not light`);
        lit(o.op, at);
    }
    while (s.tick() < free - 1) await beat();
    return { ok: true, reason: 'done', fires, rearms };
}
