import { expect, test } from 'bun:test';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { hasWatchOnlyGate, installWatchOnlyGate, stateLocOp, watchOnlyRefusal, WATCH_ONLY_DENIED_OPCODES } from '../src/watch-only-gate';

// NPC 0: a shopkeeper (Talk-to, Trade). NPC 1: a monster (op2 Attack). NPC 2: a man (Talk-to, Attack, Pickpocket).
const npcs = [
    { type: { op: ['Talk-to', null, 'Trade', null, null] } },
    { type: { op: [null, 'Attack', null, null, null] } },
    { type: { op: ['Talk-to', 'Attack', 'Pickpocket', null, null] } },
];
const locs = [
    { id: 1530, x: 10, z: 10, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
    { id: 2111, x: 2820, z: 2998, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }, { text: 'Prospect', opIndex: 2 }] },
];
const locOp = stateLocOp(() => ({ nearbyLocs: locs }));

function fakeClient() {
    const sent: number[] = [];
    const client: Record<string, unknown> = {
        npc: npcs,
        // A lite action writes its opcode inside executeBotAction (lite/actions.ts).
        executeBotAction(action: { type: string; npcIndex?: number; optionIndex?: number }) {
            if (action.type === 'interactNpc') (client.writeOpcode as (o: number) => void)([ClientProt.OPNPC1, ClientProt.OPNPC2, ClientProt.OPNPC3][action.optionIndex! - 1]!);
            if (action.type === 'interactLoc') (client.writeOpcode as (o: number) => void)(ClientProt.OPLOC1);
            if (action.type === 'shopSell') (client.writeOpcode as (o: number) => void)(ClientProt.INV_BUTTON1);
            return { success: true };
        },
        writeOpcode(op: number) { sent.push(op); },
    };
    return { client, sent };
}

test('the spotter may walk, talk, open a shop and open a door', () => {
    const r = { npcOp: (i: number, op: number) => npcs[i]?.type.op[op - 1] ?? null, locOp };
    expect(watchOnlyRefusal({ type: 'walkTo' }, r)).toBeNull();
    expect(watchOnlyRefusal({ type: 'talkToNpc', npcIndex: 0 }, r)).toBeNull();
    expect(watchOnlyRefusal({ type: 'interactNpc', npcIndex: 0, optionIndex: 3 }, r)).toBeNull();
    expect(watchOnlyRefusal({ type: 'interactLoc', x: 10, z: 10, locId: 1530, optionIndex: 1 }, r)).toBeNull();
    expect(watchOnlyRefusal({ type: 'closeShop' }, r)).toBeNull();
    // Live: the prayer guard of the IronHaggis spotter was refused 9 times on its walk to shilo-gems.
    expect(watchOnlyRefusal({ type: 'togglePrayer' }, r)).toBeNull();
});

test('the spotter never buys, sells, drops, takes, attacks, steals, mines or trades', () => {
    const r = { npcOp: (i: number, op: number) => npcs[i]?.type.op[op - 1] ?? null, locOp };
    for (const type of ['shopBuy', 'shopSell', 'dropItem', 'pickupItem', 'interactGroundItem', 'spellOnNpc', 'useItemOnNpc', 'interactPlayer',
        'spellOnPlayer', 'bankWithdraw', 'bankDeposit', 'useInventoryItem', 'searchGE', 'spellOnGroundItem', 'useItemOnLoc']) {
        expect(watchOnlyRefusal({ type }, r)).toMatch(/not a watch action/);
    }
    expect(watchOnlyRefusal({ type: 'interactNpc', npcIndex: 1, optionIndex: 2 }, r)).toMatch(/Attack/);
    expect(watchOnlyRefusal({ type: 'interactNpc', npcIndex: 2, optionIndex: 3 }, r)).toMatch(/Pickpocket/);
    // talkToNpc sends op 1: a monster has none.
    expect(watchOnlyRefusal({ type: 'talkToNpc', npcIndex: 1 }, r)).toMatch(/no text/);
    expect(watchOnlyRefusal({ type: 'interactLoc', x: 2820, z: 2998, locId: 2111, optionIndex: 1 }, r)).toMatch(/Mine/);
    // A loc the state does not show: refused, not allowed by default.
    expect(watchOnlyRefusal({ type: 'interactLoc', x: 1, z: 1, locId: 9, optionIndex: 1 }, r)).toMatch(/no text/);
    expect(watchOnlyRefusal({ type: 'clickComponent', componentId: 3420 }, r)).toMatch(/trade/);
});

test('the installed gate refuses the action and every packet of a denied opcode', () => {
    const { client, sent } = fakeClient();
    const lines: string[] = [];
    const undo = installWatchOnlyGate(client, { account: 'IrnBru', locOp, log: l => lines.push(l) });
    expect(hasWatchOnlyGate(client)).toBe(true);
    const exec = client.executeBotAction as (a: unknown) => { success: boolean; reason?: string };
    expect(exec({ type: 'interactNpc', npcIndex: 0, optionIndex: 3 }).success).toBe(true);
    expect(exec({ type: 'interactNpc', npcIndex: 1, optionIndex: 2 })).toMatchObject({ success: false, reason: 'watch_only' });
    expect(exec({ type: 'shopSell' })).toMatchObject({ success: false, reason: 'watch_only' });
    expect(sent).toEqual([ClientProt.OPNPC3]);
    // A raw packet writer outside a checked action: target ops and denied opcodes both throw.
    const write = client.writeOpcode as (o: number) => void;
    expect(() => write(ClientProt.OPNPC2)).toThrow(/WATCH_ONLY_GATE/);
    for (const op of WATCH_ONLY_DENIED_OPCODES) expect(() => write(op)).toThrow(/WATCH_ONLY_GATE/);
    write(ClientProt.MOVE_GAMECLICK);
    expect(sent.at(-1)).toBe(ClientProt.MOVE_GAMECLICK);
    expect(lines.some(l => l.startsWith('WATCH_ONLY_REFUSED'))).toBe(true);
    undo();
    expect(hasWatchOnlyGate(client)).toBe(false);
});

test('the shop buy and sell, drop and ground packets are on the deny list', () => {
    for (const op of [ClientProt.INV_BUTTON1, ClientProt.INV_BUTTON2, ClientProt.INV_BUTTON3, ClientProt.INV_BUTTON4, ClientProt.INV_BUTTON5,
        ClientProt.OPHELD5, ClientProt.OPOBJ3, ClientProt.OPNPCT, ClientProt.OPPLAYER4]) {
        expect(WATCH_ONLY_DENIED_OPCODES.has(op)).toBe(true);
    }
});

test('a client with no action or packet hook refuses the gate, so the spotter does not log in to the site', () => {
    expect(() => installWatchOnlyGate({ writeOpcode: () => {} }, { account: 'IrnBru', locOp })).toThrow(/no executeBotAction/);
    expect(() => installWatchOnlyGate({ executeBotAction: () => ({}) }, { account: 'IrnBru', locOp })).toThrow(/no executeBotAction/);
});
