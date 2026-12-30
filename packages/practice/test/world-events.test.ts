import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shopVisits } from '../src/live-shelves';
import { engineCommand } from '../src/stack';
import { countEvent, EVENTS_ENV, eventLines, readEvents, watchEvents } from '../src/world-events';

test('a case names the events of each switch that is on, and a switch that did nothing', () => {
    const env = { SIM_LIVE_DOORS: '1', SIM_LATE_CLICKS: '0.04' };
    expect(eventLines('row', { doors: 5, late: 2 }, { doors: 9, late: 2, crowd: 3 }, env)).toEqual([
        'WORLD_EVENTS {"case":"row","late":0,"doors":4}',
        expect.stringMatching(/^WORLD_EVENTS_GAP \{"case":"row","none":\["late"\]/) as unknown as string,
    ]);
    expect(eventLines('row', {}, { doors: 1, late: 1 }, env)).toHaveLength(1);
});

test('a case without a switch prints nothing', () => {
    expect(eventLines('row', {}, { doors: 4 }, {})).toEqual([]);
    expect(eventLines('row', {}, {}, { SIM_LATE_CLICKS: '0' })).toEqual([]);
});

test('the engine writes its counts and the bench reads those of its own case', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'world-events-')), file = join(dir, 'events.json');
    try {
        countEvent('drops', file);
        await Bun.sleep(20);
        const done = watchEvents('row', file, { SIM_DROP_EVERY: '60' });
        countEvent('drops', file);
        countEvent('drops', file);
        await Bun.sleep(20);
        expect(readEvents(file)).toEqual({ drops: 3 });
        expect(done()).toEqual(['WORLD_EVENTS {"case":"row","drops":2}']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a buyer counts only when a player opens the shop, once for each visit', () => {
    const visits = shopVisits(type => (type === 4 ? 'archeryshop' : 'bank'), { archeryshop: {} });
    const at = (...types: number[]) => visits([{ username: 'a', invListeners: types.map(type => ({ type })) }]);
    expect([at(), at(4, 9), at(4, 9), at(9), at(4)]).toEqual([0, 1, 0, 0, 1]);
});

test('the engine gets the count file only with a switch', () => {
    const start = (doors?: string) => engineCommand({ lockstep: { seed: 7 }, instance: 'x1' }, 8888, 'linux', undefined, false, undefined, undefined, undefined, undefined, doors).env;
    expect(start('1')[EVENTS_ENV]).toMatch(/sim-events-x1\.json$/);
    expect(start()[EVENTS_ENV]).toBeUndefined();
});
