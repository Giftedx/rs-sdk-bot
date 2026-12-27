import { expect, test } from 'bun:test';
import { attachKittenBox } from '../src/bot/monitors';

const CONTINUE = { index: 1, text: 'Click here to continue', componentId: 972, buttonType: 6 };
/** A box as the client shows it: the speaker, one line and the continue button. */
const box = (text: string, pageId = 'p1', options = [CONTINUE]) => ({ isOpen: true, isWaiting: false, pageId, options,
    allComponents: [{ id: 970, text: 'Bot' }, { id: 971, text }, { id: 972, text: 'Click here to continue' }] });
const CLOSED = { isOpen: false, isWaiting: false, options: [] };

/** Plays one dialog state for each tick and gives the actions as [tick, action]. */
function play(dialogs: unknown[], direct?: (a: unknown) => Promise<unknown>) {
    let onTick = () => {}, tick = 0;
    const sent: [number, any][] = [];
    attachKittenBox({
        onTick: (fn: () => void) => { onTick = fn; return () => {}; },
        tick: () => tick,
        sdk: { getState: () => dialogs[tick] === undefined ? null : { dialog: dialogs[tick] } },
        direct: (a: unknown) => { sent.push([tick, a]); return direct ? direct(a) : Promise.resolve({ success: true }); },
    } as unknown as Parameters<typeof attachKittenBox>[0]);
    for (; tick < dialogs.length; tick++) onTick();
    return sent;
}

test('the box of a kitten gets its answer on the tick that shows it, once for each page', () => {
    for (const text of ["I think it's hungry!", "I think it's really hungry!", 'I think it wants some attention.', "I think it's feeling lonely."]) {
        const sent = play([CLOSED, box(text), box(text), CLOSED]);
        expect(sent).toEqual([[1, { type: 'clickDialogOption', optionIndex: 1, reason: 'kitten box', guard: { pageId: 'p1', componentId: 972 } }]]);
    }
});

test('two boxes in a row get two answers, and a lost click goes out again after 4 ticks', () => {
    const hungry = box("I think it's hungry!", 'p1'), alone = box("I think it's feeling lonely.", 'p2');
    expect(play([hungry, alone, CLOSED]).map(([t, a]) => [t, a.guard.pageId])).toEqual([[0, 'p1'], [1, 'p2']]);
    expect(play(Array(9).fill(hungry)).map(([t]) => t)).toEqual([0, 4, 8]);
});

test('a page of a quest, a level-up and a make menu stay for the script', () => {
    // quest_eadgar.rs2:159 and quest_death: the account also says "I think it's ..." there.
    const others = ["I think it's probably heard enough.", "I think it's a workaround", 'You have reached a Crafting level of 99!', 'What would you like to make?', 'I think it is its favourite.'];
    expect(play([null, undefined, CLOSED, ...others.map(t => box(t)), box("I think it's hungry!", 'p9', [])])).toEqual([]);
});

test('a session that ended does not throw', async () => {
    const sent = play([box("I think it's hungry!")], () => Promise.reject(new Error('session ended')));
    await Promise.resolve();
    expect(sent).toHaveLength(1);
});

test('getDialog shows no box while a kitten asks, and each other box as it is', () => {
    let open: unknown = CLOSED;
    const sdk = { getState: () => ({ dialog: open }), getDialog: () => open };
    attachKittenBox({ onTick: () => () => {}, tick: () => 1, sdk, direct: async () => ({ success: true }) } as unknown as Parameters<typeof attachKittenBox>[0]);
    expect(sdk.getDialog()).toBe(CLOSED);
    open = box("I think it's hungry!");
    expect(sdk.getDialog()).toBeNull();
    open = box("You'll never manage to pull one over on me!");
    expect(sdk.getDialog()).toBe(open);
});
