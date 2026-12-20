import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { isPartnerQuestItem } from '../../../vendor/rs-sdk/server/engine/src/engine/entity/Ironman';
import { BotSDK } from '../../../vendor/rs-sdk/sdk/index';
import { approveGroundOp, installIronmanGroundGate, PARTY_ROOM_AREA } from '../src/ironman-ground-gate';
import {
    approveShopBuy,
    DUEL_ACCEPT_BUTTONS,
    GRAND_EXCHANGE_CLOSE,
    GRAND_EXCHANGE_FIRST,
    GRAND_EXCHANGE_LAST,
    hasIronmanLossGate,
    installIronmanLossGate,
    IRONMAN_PARTNER_QUEST_ITEM_IDS,
    SHOP_SHELF_INV,
    TRADE_CONFIRM_ACCEPT,
    TRADE_CONFIRM_ID,
    TRADE_CONFIRM_OFFER_INVS,
    TRADE_MAIN_ACCEPT,
    TRADE_MAIN_ID,
    TRADE_MAIN_OFFER_INVS,
} from '../src/ironman-loss-gate';
import { startInProcessSession } from '../src/inprocess';

const PACK = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content/pack');
const packNames = (file: string) => new Map(readFileSync(join(PACK, file), 'utf8').split(/\r?\n/).filter(Boolean).map(l => {
    const at = l.indexOf('=');
    return [Number(l.slice(0, at)), l.slice(at + 1)] as const;
}));

// A lite client double: the methods write the opcode, then the payload, as lite/actions.ts does.
function makeClient(offers: Record<number, number[]> = {}, modal = -1) {
    const written: number[] = [];
    const payload: number[] = [];
    const client: any = {
        mainModalId: modal,
        writeOpcode(op: number) { written.push(op); },
        out: { p1(v: number) { payload.push(v); }, p2(v: number) { payload.push(v); } },
        ifType(id: number) {
            const ids = offers[id];
            if (!ids) return undefined;
            return { linkObjType: Int32Array.from([...ids.map(i => i + 1), 0, 0]), linkObjNumber: Int32Array.from([...ids.map(() => 1), 0, 0]) };
        },
        clickComponent(id: number) { this.writeOpcode(ClientProt.IF_BUTTON); this.out.p2(id); return true; },
        invButton(op: number, item: number, slot: number, com: number) { this.writeOpcode(op); this.out.p2(item); this.out.p2(slot); this.out.p2(com); return true; },
        interactPlayer(index: number, option: number) {
            this.writeOpcode([ClientProt.OPPLAYER1, ClientProt.OPPLAYER2, ClientProt.OPPLAYER3, ClientProt.OPPLAYER4, ClientProt.OPPLAYER5][option - 1]);
            this.out.p2(index);
            return { success: true };
        },
    };
    const lines: string[] = [];
    installIronmanLossGate(client, { account: 'HaggisIron', log: l => lines.push(l) });
    return { client, written, payload, lines };
}

const tradeOffers = (mine: number[], theirs: number[], screen: 'main' | 'confirm') => screen === 'main'
    ? { [TRADE_MAIN_OFFER_INVS[0]!]: mine, [TRADE_MAIN_OFFER_INVS[1]!]: theirs }
    : { [TRADE_CONFIRM_OFFER_INVS[0]!]: mine, [TRADE_CONFIRM_OFFER_INVS[1]!]: [], [TRADE_CONFIRM_OFFER_INVS[2]!]: theirs, [TRADE_CONFIRM_OFFER_INVS[3]!]: [] };

describe('player packets', () => {
    test('attack, challenge, option 5, spell on a player and item on a player are refused before a byte leaves', () => {
        const { client, written, payload, lines } = makeClient();
        for (const option of [1, 2, 5]) expect(() => client.interactPlayer(3, option)).toThrow('IRONMAN_LOSS_GATE');
        expect(() => client.writeOpcode(ClientProt.OPPLAYERT)).toThrow('IRONMAN_LOSS_GATE');
        expect(() => client.writeOpcode(ClientProt.OPPLAYERU)).toThrow('IRONMAN_LOSS_GATE');
        expect(written).toEqual([]);
        expect(payload).toEqual([]);
        expect(lines.filter(l => l.startsWith('IRONMAN_LOSS_REFUSED'))).toHaveLength(5);
    });

    test('follow and a trade request pass: they move no item', () => {
        const { client, written, payload } = makeClient();
        client.interactPlayer(3, 3);
        client.interactPlayer(3, 4);
        expect(written).toEqual([ClientProt.OPPLAYER3, ClientProt.OPPLAYER4]);
        expect(payload).toEqual([3, 3]);
    });
});

describe('trade accept', () => {
    test('a confirm screen of only Shield of Arrav and Heroes\' Quest hand-overs passes', () => {
        const { client, written, payload } = makeClient(tradeOffers([759], [1586, 760], 'confirm'), TRADE_CONFIRM_ID);
        client.clickComponent(TRADE_CONFIRM_ACCEPT);
        expect(written).toEqual([ClientProt.IF_BUTTON]);
        expect(payload).toEqual([TRADE_CONFIRM_ACCEPT]);
    });

    test('any other item on either side is refused, and nothing is written', () => {
        for (const [mine, theirs] of [[[995], [759]], [[759], [995]], [[1589], []]] as [number[], number[]][]) {
            const { client, written, payload, lines } = makeClient(tradeOffers(mine, theirs, 'confirm'), TRADE_CONFIRM_ID);
            expect(() => client.clickComponent(TRADE_CONFIRM_ACCEPT)).toThrow('IRONMAN_LOSS_GATE');
            expect(written).toEqual([]);
            expect(payload).toEqual([]);
            expect(lines.join('\n')).toContain('not partner quest items');
        }
    });

    test('the offer screen is checked too, and an empty trade passes as on the server', () => {
        const bad = makeClient(tradeOffers([], [995], 'main'), TRADE_MAIN_ID);
        expect(() => bad.client.clickComponent(TRADE_MAIN_ACCEPT)).toThrow('IRONMAN_LOSS_GATE');
        const empty = makeClient(tradeOffers([], [], 'main'), TRADE_MAIN_ID);
        empty.client.clickComponent(TRADE_MAIN_ACCEPT);
        expect(empty.written).toEqual([ClientProt.IF_BUTTON]);
    });

    test('an offer the client cannot read, or an accept without its screen, is refused', () => {
        const unreadable = makeClient({}, TRADE_CONFIRM_ID);
        expect(() => unreadable.client.clickComponent(TRADE_CONFIRM_ACCEPT)).toThrow('IRONMAN_LOSS_GATE');
        const wrongScreen = makeClient(tradeOffers([759], [], 'confirm'), TRADE_MAIN_ID);
        expect(() => wrongScreen.client.clickComponent(TRADE_CONFIRM_ACCEPT)).toThrow('IRONMAN_LOSS_GATE');
        expect(unreadable.written).toEqual([]);
        expect(wrongScreen.written).toEqual([]);
    });
});

describe('duel, Grand Exchange and other buttons', () => {
    test('duel accepts and Grand Exchange buttons are refused; Grand Exchange close and other buttons pass', () => {
        const { client, written, payload } = makeClient();
        for (const id of [...DUEL_ACCEPT_BUTTONS, GRAND_EXCHANGE_FIRST, 40004, GRAND_EXCHANGE_LAST]) {
            expect(() => client.clickComponent(id)).toThrow('IRONMAN_LOSS_GATE');
        }
        client.clickComponent(GRAND_EXCHANGE_CLOSE);
        client.clickComponent(151);
        expect(written).toEqual([ClientProt.IF_BUTTON, ClientProt.IF_BUTTON]);
        expect(payload).toEqual([GRAND_EXCHANGE_CLOSE, 151]);
    });
});

describe('shop shelf', () => {
    test('a buy passes only with the shop guard\'s approval for that item and slot, once', () => {
        const { client, written, payload } = makeClient();
        expect(() => client.invButton(ClientProt.INV_BUTTON2, 1931, 0, SHOP_SHELF_INV)).toThrow('IRONMAN_LOSS_GATE');
        approveShopBuy(client, { slot: 1, id: 1931, amount: 1 });
        expect(() => client.invButton(ClientProt.INV_BUTTON2, 1931, 0, SHOP_SHELF_INV)).toThrow('IRONMAN_LOSS_GATE');
        approveShopBuy(client, { slot: 0, id: 1931, amount: 1 });
        client.invButton(ClientProt.INV_BUTTON2, 1931, 0, SHOP_SHELF_INV);
        expect(() => client.invButton(ClientProt.INV_BUTTON2, 1931, 0, SHOP_SHELF_INV)).toThrow('IRONMAN_LOSS_GATE');
        expect(written).toEqual([ClientProt.INV_BUTTON2]);
        expect(payload).toEqual([1931, 0, SHOP_SHELF_INV]);
    });

    test('an INV_BUTTON on another inventory passes with its payload in order', () => {
        const { client, written, payload } = makeClient();
        client.invButton(ClientProt.INV_BUTTON1, 385, 4, 5382);
        expect(written).toEqual([ClientProt.INV_BUTTON1]);
        expect(payload).toEqual([385, 4, 5382]);
    });
    test('a smaller approval cannot authorize a larger buy or be reused after rejection', () => {
        const { client, written } = makeClient();
        for (const [amount, opcode] of [[1, ClientProt.INV_BUTTON2], [5, ClientProt.INV_BUTTON3], [10, ClientProt.INV_BUTTON4]] as const) {
            const approve = () => approveShopBuy(client, { slot: 0, id: 1931, amount });
            approve();
            expect(() => client.invButton(amount === 10 ? ClientProt.INV_BUTTON2 : ClientProt.INV_BUTTON4, 1931, 0, SHOP_SHELF_INV)).toThrow('quantity');
            expect(() => client.invButton(opcode, 1931, 0, SHOP_SHELF_INV)).toThrow('without an approval');
            approve();
            client.invButton(opcode, 1931, 0, SHOP_SHELF_INV);
        }
        expect(written).toEqual([ClientProt.INV_BUTTON2, ClientProt.INV_BUTTON3, ClientProt.INV_BUTTON4]);
    });
});

describe('held packets', () => {
    test('a held packet whose payload is not its p2 run is refused, and nothing of it is written', () => {
        const { client, written, payload } = makeClient();
        client.writeOpcode(ClientProt.IF_BUTTON);
        expect(() => client.out.p1(5)).toThrow('IRONMAN_LOSS_GATE');
        expect(written).toEqual([]);
        expect(payload).toEqual([]);
        // The packet buffer is whole again.
        client.out.p1(7);
        expect(payload).toEqual([7]);
    });

    test('a held opcode without its payload is dropped when the next opcode is written', () => {
        const { client, written, lines } = makeClient();
        client.writeOpcode(ClientProt.IF_BUTTON);
        client.writeOpcode(ClientProt.MOVE_GAMECLICK);
        expect(written).toEqual([ClientProt.MOVE_GAMECLICK]);
        expect(lines.join('\n')).toContain('held packet without its payload');
    });

    test('a client with no packet buffer refuses held opcodes', () => {
        const written: number[] = [];
        const client: any = { writeOpcode(op: number) { written.push(op); } };
        installIronmanLossGate(client, { account: 'HaggisIron', log: () => {} });
        expect(() => client.writeOpcode(ClientProt.IF_BUTTON)).toThrow('IRONMAN_LOSS_GATE');
        expect(written).toEqual([]);
    });
});

describe('the gate mirrors the server', () => {
    test('the partner quest ids are every obj, noted forms too, that rs-sdk isPartnerQuestItem passes', () => {
        const server = [...packNames('obj.pack')].filter(([, name]) => isPartnerQuestItem(name)).map(([id]) => id).sort((a, b) => a - b);
        expect([...IRONMAN_PARTNER_QUEST_ITEM_IDS].sort((a, b) => a - b)).toEqual(server);
    });

    test('the component ids name the trade, duel and Grand Exchange components of interface.pack', () => {
        const ifs = packNames('interface.pack');
        expect(ifs.get(TRADE_MAIN_ID)).toBe('trademain');
        expect(ifs.get(TRADE_CONFIRM_ID)).toBe('tradeconfirm');
        expect(ifs.get(TRADE_MAIN_ACCEPT)).toBe('trademain:accept');
        expect(ifs.get(TRADE_CONFIRM_ACCEPT)).toBe('tradeconfirm:accept');
        expect(TRADE_MAIN_OFFER_INVS.map(id => ifs.get(id))).toEqual(['trademain:inv', 'trademain:otherinv']);
        expect(TRADE_CONFIRM_OFFER_INVS.map(id => ifs.get(id))).toEqual(['tradeconfirm:inv1', 'tradeconfirm:inv2', 'tradeconfirm:otherinv1', 'tradeconfirm:otherinv2']);
        expect([...DUEL_ACCEPT_BUTTONS].map(id => ifs.get(id)).sort()).toEqual(['duel_confirm:accept', 'duel_select_type:accept']);
        const ge = [...ifs].filter(([, name]) => /^grand_exchange(_side)?(:|$)/.test(name)).map(([id]) => id);
        expect(Math.min(...ge)).toBe(GRAND_EXCHANGE_FIRST);
        expect(Math.max(...ge)).toBe(GRAND_EXCHANGE_LAST);
        expect(ge).toHaveLength(GRAND_EXCHANGE_LAST - GRAND_EXCHANGE_FIRST + 1);
        expect(ifs.get(GRAND_EXCHANGE_CLOSE)).toBe('grand_exchange:close');
        expect(ifs.get(SHOP_SHELF_INV)).toBe('shop_template:inv');
    });
});

describe('party room ground items', () => {
    test('an approved ground action on a party room tile is refused', () => {
        const written: number[] = [];
        const client: any = {
            writeOpcode(op: number) { written.push(op); },
            out: { p2() {} },
            pickupGroundItem(x: number, z: number, id: number) { this.writeOpcode(ClientProt.OPOBJ3); this.out.p2(x); this.out.p2(z); this.out.p2(id); return { success: true }; },
        };
        installIronmanGroundGate(client, { account: 'HaggisIron', log: () => {} });
        const op = { x: PARTY_ROOM_AREA.minX + 4, z: PARTY_ROOM_AREA.minZ + 12, id: 1038 };
        approveGroundOp(client, op, 'test');
        expect(client.pickupGroundItem(op.x, op.z, op.id).reason).toBe('ironman_ground_gate');
        approveGroundOp(client, { ...op, x: PARTY_ROOM_AREA.minX - 1 }, 'test');
        expect(client.pickupGroundItem(PARTY_ROOM_AREA.minX - 1, op.z, op.id).success).toBe(true);
        expect(written).toEqual([ClientProt.OPOBJ3]);
    });
});

test('the login puts the loss gate on a protected account by name, and not on its partner in the same process', async () => {
    const base = mkdtempSync(join(tmpdir(), 'loss-gate-'));
    class FakeActions { constructor(public sdk: unknown) {} }
    const fakeStart = async (o: any) => {
        let done = false, resolveStopped!: (v: unknown) => void;
        const stopped = new Promise(r => { resolveStopped = r; });
        const end = (reason: string) => { if (done) return; done = true; o.onEnd({ reason }); resolveStopped({ reason }); };
        const client: any = { collectBotState: () => ({}), executeBotAction: () => ({ success: true }), setOnGameTickCallback: () => {}, writeOpcode: () => {}, out: { p2() {} }, end };
        o.onClient(client);
        return { client, stop: () => end('stopped'), stopped };
    };
    const open = (name: string) => startInProcessSession({ name, password: 'fixture-only', server: 'localhost:8888' }, {
        startSession: fakeStart, sdk: new BotSDK({ botUsername: name, password: 'fixture-only', autoLaunchBrowser: false, autoReconnect: false } as any),
        Actions: FakeActions as any, cacheDir: base, lifecycle: { root: join(base, 'lifecycle') }, recordOwned: () => {},
    });
    const prior = process.env.IRONMAN_LIVE_STAGE;
    try {
        process.env.IRONMAN_LIVE_STAGE = '1';
        const iron = await open('HaggisIron');
        const partner = await open('Mightyrod');
        expect(hasIronmanLossGate(iron.client)).toBe(true);
        expect(hasIronmanLossGate(partner.client)).toBe(false);
        (iron.client as any).end('logged-out'); (partner.client as any).end('logged-out');
    } finally {
        if (prior === undefined) delete process.env.IRONMAN_LIVE_STAGE; else process.env.IRONMAN_LIVE_STAGE = prior;
        rmSync(base, { recursive: true, force: true });
    }
});
