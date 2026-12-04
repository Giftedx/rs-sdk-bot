import { expect, test } from 'bun:test';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { canSendCountNow, canWriteHeldUse, clearCountFlag, sendCountNow, writeHeldUse } from '../src/bank-artisan/crafting-production';

test('sendCountNow writes RESUME_P_COUNTDIALOG (180) with a 4-byte count, without waiting for the count box', () => {
    const wrote: [string, number][] = [];
    let flushed = 0;
    const client = { writeOpcode: (op: number) => wrote.push(['op', op]), out: { p4: (v: number) => wrote.push(['p4', v]) }, flush: () => flushed++, dialogInputOpen: false };
    expect(canSendCountNow(client)).toBe(true);
    expect(sendCountNow(client, 27)).toBe(true);
    expect(wrote).toEqual([['op', 180], ['p4', 27]]);
    expect(flushed).toBe(1);
    expect(sendCountNow(client, 0)).toBe(false);
    expect(wrote).toHaveLength(2);

    // A client with no raw writer (the browser client) keeps the menu waits.
    expect(canSendCountNow({ submitCountDialog: () => true })).toBe(false);
    expect(sendCountNow(undefined, 5)).toBe(false);

    // The count box the server opened after it took the count is cleared on the client.
    client.dialogInputOpen = true;
    clearCountFlag(client);
    expect(client.dialogInputOpen).toBe(false);
});

test('writeHeldUse writes OPHELDU with the target item and slot first, then the used item and slot, both on component 3214', () => {
    const wrote: [string, number][] = [];
    const client = { writeOpcode: (op: number) => wrote.push(['op', op]), out: { p2: (v: number) => wrote.push(['p2', v]) }, flush: () => {} };
    expect(canWriteHeldUse(client)).toBe(true);
    // Knife (946) in slot 0 used on the willow log (1519) that withdraw-all puts in slot 1.
    expect(writeHeldUse(client, { obj: 1519, slot: 1, useObj: 946, useSlot: 0 })).toBe(true);
    expect(wrote).toEqual([['op', ClientProt.OPHELDU], ['p2', 1519], ['p2', 1], ['p2', 3214], ['p2', 946], ['p2', 0], ['p2', 3214]]);
    expect(writeHeldUse(client, { obj: 1519, slot: -1, useObj: 946, useSlot: 0 })).toBe(false);
    expect(canWriteHeldUse({})).toBe(false);
});
