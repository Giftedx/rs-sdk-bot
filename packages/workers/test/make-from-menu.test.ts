// The make menus and the server rules behind them. The use on the furnace closes the open box and opens the menu, and the
// client shows both one tick later. A click on a button that is not open on the server is dropped. The boxes come from
// jewellery.rs2 ([label,craft_silver]) and quest_fluffs/scripts/pet.rs2 ([label,kitten_growth]).
import { expect, test } from 'bun:test';
import type { Session } from '../../core/src/inprocess';
import { makeFromMenu } from '../src/quest/prep-utils';

const BUTTON = 8897;
const KITTEN = [{ index: 1, text: 'Click here to continue', componentId: 972 }];
const SILVER = [{ index: 1, text: 'Make X', componentId: 8886 }, { index: 12, text: 'Silver sickle', componentId: BUTTON }];

function furnace(start: 'kitten' | 'silver' | null, opts: { lateUse?: number; noMould?: boolean } = {}) {
    let tick = 0, box: 'kitten' | 'silver' | null = start, product = 0;
    let usedAt = -1, menuAt = Infinity, productAt = Infinity, uses = 0, lost = 0;
    const listeners = new Set<() => void>();
    const clicks: number[] = [];
    const step = () => {
        tick++;
        if (tick === usedAt + 1) box = null;
        if (tick >= menuAt) { box = 'silver'; menuAt = Infinity; }
        if (tick >= productAt) { product = 1; productAt = Infinity; }
        for (const cb of [...listeners]) cb();
        if (listeners.size) queueMicrotask(step);
    };
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { if (!listeners.size) queueMicrotask(step); listeners.add(cb); return () => listeners.delete(cb); },
        sdk: {
            getState: () => ({ tick }),
            getDialog: () => ({ isOpen: box !== null, options: box === 'kitten' ? KITTEN : box === 'silver' && !opts.noMould ? SILVER : [], isWaiting: false }),
            sendClickComponent: async (id: number) => {
                clicks.push(tick);
                if (id === BUTTON && box === 'silver' && usedAt !== tick) { box = null; productAt = tick + 3; } else lost++;
                return { success: true, message: '' };
            },
        },
    } as unknown as Session;
    const use = async () => { uses++; usedAt = tick; menuAt = tick + (uses === 1 ? opts.lateUse ?? 1 : 1); };
    return { s, use, made: () => product > 0, seen: () => ({ tick, uses, lost, clicks }) };
}

test('the box of the kitten is not taken for the menu', async () => {
    const f = furnace('kitten');
    expect(await makeFromMenu(f.s, BUTTON, f.use, f.made)).toBe(true);
    expect(f.seen()).toEqual({ tick: 4, uses: 1, lost: 0, clicks: [1] });
});

test('with no other box the step takes the same ticks', async () => {
    const f = furnace(null);
    expect(await makeFromMenu(f.s, BUTTON, f.use, f.made)).toBe(true);
    expect(f.seen()).toEqual({ tick: 4, uses: 1, lost: 0, clicks: [1] });
});

test('a menu that is open already gets the click with no new use', async () => {
    const f = furnace('silver');
    expect(await makeFromMenu(f.s, BUTTON, f.use, f.made)).toBe(true);
    expect(f.seen()).toEqual({ tick: 3, uses: 0, lost: 0, clicks: [0] });
});

test('a use that opens nothing is sent again', async () => {
    const f = furnace(null, { lateUse: Infinity });
    expect(await makeFromMenu(f.s, BUTTON, f.use, f.made)).toBe(true);
    expect(f.seen()).toMatchObject({ uses: 2, lost: 0 });
});

test('a menu without the button ends in false and sends no click', async () => {
    const f = furnace(null, { noMould: true });
    expect(await makeFromMenu(f.s, BUTTON, f.use, f.made, 2)).toBe(false);
    expect(f.seen()).toMatchObject({ uses: 2, clicks: [] });
});
