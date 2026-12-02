// Gap-closer lever rows (research/gap-closers.md) for the haggis-cli --levers table: the Overall finish with each
// lever alone on top of no levers, and with it removed last from all levers.
//
// A safe lever is on unless disabled. A retired lever is off unless named in `owner` (model.ts isOn), so its row
// turns it on: alone is no safe levers plus it, last is all safe levers plus it. A saving is the finish without the
// lever minus the finish with it, so a retired lever that loses ticks shows a negative saving.
import type { TravelModel } from '../travel';
import { LEVERS, TRICKS, type Activity, type Board, type Mode } from './model';
import { scheduleOverall } from './schedule';

export interface LeverRun { fin: number; slack: number; wins: string[] }
export type LeverClass = 'safe' | 'retired';
export interface LeverRow {
    id: string;
    cls: LeverClass;
    savedAlone: Record<Mode, number>;
    savedLast: Record<Mode, number>;
}

export interface LeverTable {
    // Overall with `disable` safe levers off, `owner` retired levers on, and all tricks when `tricks` is set.
    run(mode: Mode, disable: readonly string[], owner?: readonly string[], tricks?: boolean): LeverRun;
    // No safe lever, no retired lever.
    base(mode: Mode): LeverRun;
    // Every safe lever, no retired lever.
    all(mode: Mode): LeverRun;
    row(id: string): LeverRow;
}

const MODES: Mode[] = ['floor', 'realistic'];

export function leverTable(boards: Board[], activities: Activity[], travel?: TravelModel): LeverTable {
    const safe = LEVERS.filter(l => !l.retired).map(l => l.id);
    const cache = new Map<string, LeverRun>();
    const run = (mode: Mode, disable: readonly string[], owner: readonly string[] = [], tricks = false): LeverRun => {
        const dis = new Set(disable), own = new Set(owner);
        const sig = `${mode}|${tricks ? 1 : 0}|` + LEVERS.map(l => (l.retired ? own.has(l.id) : !dis.has(l.id)) ? '1' : '0').join('');
        const hit = cache.get(sig);
        if (hit) return hit;
        const r = scheduleOverall(boards, activities, { mode, tricks: new Set(tricks ? TRICKS : []), disable: dis, owner: own, travel });
        const o = r.boards.find(b => b.id === 'overall')!;
        const res = { fin: o.finish ?? NaN, slack: o.slack ?? NaN, wins: r.boards.filter(b => b.status === 'WIN' && b.deadline !== null).map(b => b.id) };
        cache.set(sig, res);
        return res;
    };
    const base = (mode: Mode) => run(mode, safe);
    const all = (mode: Mode) => run(mode, []);
    const row = (id: string): LeverRow => {
        const lever = LEVERS.find(l => l.id === id);
        if (!lever) throw new Error(`unknown lever ${id}`);
        const alone = (m: Mode) => lever.retired ? run(m, safe, [id]) : run(m, safe.filter(s => s !== id));
        const last = (m: Mode) => lever.retired ? run(m, [], [id]) : run(m, [id]);
        const savedAlone = {} as Record<Mode, number>, savedLast = {} as Record<Mode, number>;
        for (const m of MODES) {
            savedAlone[m] = base(m).fin - alone(m).fin;
            // Safe: all minus it, compared with all. Retired: all plus it, compared with all.
            savedLast[m] = lever.retired ? all(m).fin - last(m).fin : last(m).fin - all(m).fin;
        }
        return { id, cls: lever.retired ? 'retired' : 'safe', savedAlone, savedLast };
    };
    return { run, base, all, row };
}
