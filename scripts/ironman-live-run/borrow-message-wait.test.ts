// A step borrows the session of the row and sees only the messages of its own time. A wait of the SDK must see the same
// messages: the walker takes its mark from getState and then waits for the answer of a door.
import { expect, test } from 'bun:test';
import type { Session } from '../../packages/core/src/inprocess';
import { ActionHelpers } from '../../vendor/rs-sdk/sdk/actions-helpers';
import { BotSDK } from '../../vendor/rs-sdk/sdk/index';
import { borrowSession } from './plan-row-live';

const OLD_LOCKED = { type: 0, text: 'This door is locked.', sender: '', tick: 5449, observationId: 5931 };
const DOOR = { id: 1530, name: 'Door', x: 3098, z: 3270, level: 0, distance: 4, reachable: true };
const doorLoc = (option: string) => ({ ...DOOR, options: [option], optionsWithIndex: [{ text: option, opIndex: 1 }] });

function fixture(answer: { opens: boolean; message?: string }) {
    const sdk = new BotSDK({ botUsername: 'test' } as never) as any;
    let tick = 7449, revision = 8204;
    let messages: object[] = [OLD_LOCKED];
    const publish = (option: string) => {
        sdk.state = { tick, revision: ++revision, player: { worldX: 3103, worldZ: 3269, level: 0 }, nearbyLocs: [doorLoc(option)], gameMessages: messages, recentDialogs: [] };
        for (const l of [...sdk.stateListeners]) l(sdk.state);
    };
    publish('Open');
    sdk.sendInteractLoc = async () => {
        setTimeout(() => {
            tick++;
            if (answer.message) messages = [...messages, { type: 0, text: answer.message, sender: '', tick, observationId: revision + 1 }];
            publish(answer.opens ? 'Close' : 'Open');
        }, 5);
        return { success: true, message: 'ok' };
    };
    const real = { name: 'HaggisAgain', sdk, ended: new Promise(() => {}), client: {}, onTick: () => () => {}, tick: () => tick } as unknown as Session;
    return { sdk, handle: borrowSession(real, { logoutComponentId: 2458 }) };
}

test('an old "locked" message from before the step does not lock the first door of the step', async () => {
    const { sdk, handle } = fixture({ opens: true });
    expect(sdk.getState().gameMessages).toEqual([]);
    expect(await new ActionHelpers(sdk).openDoorAt(DOOR.x, DOOR.z)).toBe('opened');
    handle.cleanup();
});

test('a door that answers "locked" during the step still reads as locked', async () => {
    const { sdk, handle } = fixture({ opens: false, message: 'This door is locked.' });
    expect(await new ActionHelpers(sdk).openDoorAt(DOOR.x, DOOR.z)).toBe('locked');
    handle.cleanup();
});

test('the wait returns the view of the step, and the cleanup gives the SDK its own wait back', async () => {
    const { sdk, handle } = fixture({ opens: true });
    expect((await sdk.waitForCondition(() => true)).gameMessages).toEqual([]);
    handle.cleanup();
    expect(Object.hasOwn(sdk, 'waitForCondition')).toBe(false);
    expect((await sdk.waitForCondition(() => true)).gameMessages).toEqual([OLD_LOCKED]);
});
