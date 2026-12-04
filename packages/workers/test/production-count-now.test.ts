import { expect, test } from 'bun:test';
import { canSendCountNow, clearCountFlag, sendCountNow } from '../src/bank-artisan/crafting-production';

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
