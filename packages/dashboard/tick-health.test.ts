import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { COMBAT_READY_WASTE_PCT } from '../core/src/ledger';

// tickHealthView from the server source, without the server's state imports (as alerts.test.ts reads alerts).
const server = readFileSync(new URL('./server/state/views.ts', import.meta.url), 'utf8');
const start = server.indexOf('function tickHealthView('), end = server.indexOf('\nexport {', start);
if (start < 0 || end < start) throw Error('Missing dashboard tickHealthView');
const code = new Bun.Transpiler({ loader: 'ts' }).transformSync(server.slice(start, end));
const tickHealthView = new Function('COMBAT_READY_WASTE_PCT', `${code};return tickHealthView;`)(COMBAT_READY_WASTE_PCT) as (bots: any[]) => { highWaste: any[] };

const bot = (name: string, tickStats: object) => ({ name, fresh: true, tickStats: { ticks: 600, windowTicks: 300, standStillPct: 5, windowStandStillPct: 5, ...tickStats } });

test('a fight whose weapon stands ready in 15% of the window is high waste, below it is not', () => {
    const view = tickHealthView([
        bot('Swinger', { windowCombatWastePct: COMBAT_READY_WASTE_PCT - 0.1 }),
        bot('Lagger', { windowCombatWastePct: COMBAT_READY_WASTE_PCT, script: 'aio-fighter' }),
        bot('Idler', { windowStandStillPct: 60, windowCombatWastePct: 30, topIdleBy: [['after:walkTo', 9]] }),
    ]);
    expect(view.highWaste.map(x => [x.name, x.why, x.combatWastePct])).toEqual([
        ['Idler', 'after:walkTo', undefined],
        ['Lagger', 'combat-ready', COMBAT_READY_WASTE_PCT],
    ]);
    expect(view.highWaste[1]).toMatchObject({ windowTicks: 300, script: 'aio-fighter' });
});

test('a short window does not raise the combat waste alert', () => {
    expect(tickHealthView([bot('Fresh', { windowTicks: 59, windowCombatWastePct: 50 })]).highWaste).toEqual([]);
});
