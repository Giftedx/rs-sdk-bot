// The last line of defence against every other way an Iron Man account loses its status.
//
// The server (rs-sdk `IronmanDisqualifyReason`, `Player.disqualifyIronman`) ends Iron Man status for good on a trade, a
// Grand Exchange offer or collection, a duel stake, PvP loot, a party room item, an unstocked or overstocked shop buy, or
// too much PvP combat XP. The ground gate (ironman-ground-gate.ts) covers the ground items: ground pickup, PvP loot and
// party room items. This gate covers the packets of the rest, on the client of each session of a protected account
// from the login on (inprocess/connect.ts), before any worker runs:
//
// - OPPLAYER1 (duel and game challenge), OPPLAYER2 (attack), OPPLAYER5, OPPLAYERT (spell on a player) and OPPLAYERU
//   (item on a player): refused always. OPPLAYER3 (follow) and OPPLAYER4 (trade request) pass: a request moves no item.
// - IF_BUTTON on a trade accept: passes only when every item in both offers passes the server's partner quest rule
//   (rs-sdk `isPartnerQuestItem`, InvOps.ts INV_TRANSFER). On a duel accept or a Grand Exchange button other than
//   close: refused always.
// - INV_BUTTON1-5 on the shop shelf (a buy): passes only with an approval of the shop guard for that item and slot.
//
// The gate reads the component of IF_BUTTON and INV_BUTTON before the packet leaves: it holds the opcode until the
// payload is written, then writes the whole packet or nothing. A held packet whose payload is not the expected run of
// p2 writes is refused. The gate refuses when it cannot read what it needs: it never allows by default.
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';

/**
 * The item ids a trade may hold without ending Iron Man status: the obj debugnames of rs-sdk
 * `IRONMAN_PARTNER_QUEST_ITEMS` and their noted (`cert_`) forms, from server/content/pack/obj.pack. The Shield of Arrav
 * and Heroes' Quest hand-overs need another player. The test reads obj.pack and the server rule to prove this list.
 */
export const IRONMAN_PARTNER_QUEST_ITEM_IDS: ReadonlySet<number> = new Set([
    759, 760, // phoenixkey2: the weapon store key
    763, 764, // arravshield1
    765, 766, // arravshield2
    769, 770, // arravcertificate
    1577, 1578, // petecandlestick
    1586, 1587, // misc_key
    1588, // grip_keys (no noted form)
]);

export const TRADE_MAIN_ID = 3323;
export const TRADE_CONFIRM_ID = 3443;
export const TRADE_MAIN_ACCEPT = 3420;
export const TRADE_CONFIRM_ACCEPT = 3546;
/** trademain:inv and trademain:otherinv. */
export const TRADE_MAIN_OFFER_INVS: readonly number[] = [3415, 3416];
/** tradeconfirm:inv1, inv2, otherinv1, otherinv2: the server fills inv1 or inv2 by the number of items. */
export const TRADE_CONFIRM_OFFER_INVS: readonly number[] = [3542, 3538, 3532, 3539];
/** duel_select_type:accept and duel_confirm:accept. A duel with a stake ends Iron Man status at its end. */
export const DUEL_ACCEPT_BUTTONS: ReadonlySet<number> = new Set([6674, 6520]);
/** grand_exchange and grand_exchange_side components (interface.pack 40000-40753). Place and collect live here. */
export const GRAND_EXCHANGE_FIRST = 40000;
export const GRAND_EXCHANGE_LAST = 40753;
export const GRAND_EXCHANGE_CLOSE = 40003;
/** The shop shelf (shop_template:inv). INV_BUTTON on it buys. */
export const SHOP_SHELF_INV = 3900;

/** Opcodes refused for a protected account whatever they carry. */
export const REFUSED_PLAYER_OPCODES: ReadonlyMap<number, string> = new Map([
    [ClientProt.OPPLAYER1, 'duel or game challenge'],
    [ClientProt.OPPLAYER2, 'attack on a player (PvP XP, PvP loot)'],
    [ClientProt.OPPLAYER5, 'player option 5'],
    [ClientProt.OPPLAYERT, 'spell on a player (PvP XP)'],
    [ClientProt.OPPLAYERU, 'item on a player'],
]);

const INV_BUTTONS: readonly number[] = [
    ClientProt.INV_BUTTON1,
    ClientProt.INV_BUTTON2,
    ClientProt.INV_BUTTON3,
    ClientProt.INV_BUTTON4,
    ClientProt.INV_BUTTON5,
];

/** Opcodes the gate holds, and the number of p2 writes of their payload (lite/actions.ts). */
const HELD_PAYLOAD: ReadonlyMap<number, number> = new Map([
    [ClientProt.IF_BUTTON, 1],
    ...INV_BUTTONS.map(op => [op, 3] as [number, number]),
]);

const PACKET_WRITERS = ['p1', 'p3', 'p4', 'ip2', 'ip4', 'p8', 'pjstr', 'pdata', 'p1Enc'] as const;

export interface ShopBuyOp {
    slot: number;
    id: number;
    amount: 1 | 5 | 10;
}

interface GateState {
    account: string;
    log: (line: string) => void;
    shopApproval: ShopBuyOp | null;
}

const gates = new WeakMap<object, GateState>();

export function hasIronmanLossGate(client: unknown): boolean {
    return !!client && typeof client === 'object' && gates.has(client);
}

/**
 * The shop guard approved this exact buy. The gate lets out one shop shelf INV_BUTTON for it. Returns false when the
 * client has no gate.
 */
export function approveShopBuy(client: unknown, op: ShopBuyOp): boolean {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (!g) return false;
    g.shopApproval = { ...op };
    return true;
}

/** Withdraws a shop approval that was not used. */
export function clearShopApproval(client: unknown): void {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (g) g.shopApproval = null;
}

/** An interface component's inventory as item ids, or null when the client cannot show it. */
function readInvIds(client: Record<string, unknown>, id: number): number[] | null {
    const lookup = client.ifType as ((id: number) => unknown) | undefined;
    if (typeof lookup !== 'function') return null;
    let com: { linkObjType?: ArrayLike<number> | null; linkObjNumber?: ArrayLike<number> | null } | undefined;
    try {
        com = lookup.call(client, id) as typeof com;
    } catch {
        return null;
    }
    const types = com?.linkObjType;
    if (!types) return null;
    const ids: number[] = [];
    for (let slot = 0; slot < types.length; slot++) {
        const raw = types[slot] ?? 0;
        if (raw > 0 && (com?.linkObjNumber?.[slot] ?? 1) > 0) ids.push(raw - 1);
    }
    return ids;
}

/**
 * Why accepting the open trade would end Iron Man status, or null when every item in both offers passes the partner
 * quest rule. An empty trade moves nothing, so the server ends nothing.
 */
export function tradeAcceptRefusal(client: Record<string, unknown>, component: number): string | null {
    const modal = client.mainModalId;
    const invs = component === TRADE_MAIN_ACCEPT && modal === TRADE_MAIN_ID ? TRADE_MAIN_OFFER_INVS
        : component === TRADE_CONFIRM_ACCEPT && modal === TRADE_CONFIRM_ID ? TRADE_CONFIRM_OFFER_INVS
            : null;
    if (!invs) return `trade accept ${component} without its trade screen open (modal ${String(modal)})`;
    const bad: number[] = [];
    for (const inv of invs) {
        const ids = readInvIds(client, inv);
        if (!ids) return `trade offer ${inv} cannot be read`;
        for (const id of ids) if (!IRONMAN_PARTNER_QUEST_ITEM_IDS.has(id)) bad.push(id);
    }
    return bad.length ? `trade holds items ${bad.join(',')} that are not partner quest items` : null;
}

/** Why this IF_BUTTON would end Iron Man status, or null. */
export function ifButtonRefusal(client: Record<string, unknown>, component: number): string | null {
    if (component === TRADE_MAIN_ACCEPT || component === TRADE_CONFIRM_ACCEPT) return tradeAcceptRefusal(client, component);
    if (DUEL_ACCEPT_BUTTONS.has(component)) return 'duel accept (duel stake)';
    if (component >= GRAND_EXCHANGE_FIRST && component <= GRAND_EXCHANGE_LAST && component !== GRAND_EXCHANGE_CLOSE) return 'Grand Exchange button';
    return null;
}

/**
 * Puts the gate on a session's client. Wraps `writeOpcode`: refused opcodes throw before a byte is written, held
 * opcodes wait for their payload. Returns an undo function.
 */
export function installIronmanLossGate(
    client: Record<string, unknown>,
    opts: { account: string; log?: (line: string) => void },
): () => void {
    if (gates.has(client)) return () => {};
    const origWrite = client.writeOpcode as ((opcode: number) => void) | undefined;
    if (typeof origWrite !== 'function') return () => {};
    const g: GateState = { account: opts.account, log: opts.log ?? (line => console.log(line)), shopApproval: null };
    gates.set(client, g);

    type Out = Record<string, unknown> & { p2: (v: number) => void };
    let hold: { opcode: number; need: number; values: number[]; out: Out; restore: () => void } | null = null;

    const refuse = (detail: Record<string, unknown>, why: string): never => {
        g.log(`IRONMAN_LOSS_REFUSED ${JSON.stringify({ account: g.account, ...detail, why })}`);
        throw new Error(`IRONMAN_LOSS_GATE: refused for Iron Man account ${g.account}: ${why}`);
    };

    const decide = (opcode: number, values: readonly number[]): string | null => {
        if (opcode === ClientProt.IF_BUTTON) return ifButtonRefusal(client, values[0]!);
        const [id, slot, component] = values as [number, number, number];
        if (component !== SHOP_SHELF_INV) return null;
        const approval = g.shopApproval;
        g.shopApproval = null;
        if (!approval) return 'shop buy without an approval of the shop guard';
        if (approval.slot !== slot || approval.id !== id) return `shop approval names item ${approval.id} in slot ${approval.slot}`;
        // LiteClient actions.shopBuy emits INV_BUTTON2/3/4 for Buy 1/5/10 respectively.
        const expected = approval.amount === 1 ? ClientProt.INV_BUTTON2 :
            approval.amount === 5 ? ClientProt.INV_BUTTON3 : approval.amount === 10 ? ClientProt.INV_BUTTON4 : null;
        if (opcode !== expected) return 'shop buy quantity differs from approval';
        return null;
    };

    const finish = (h: NonNullable<typeof hold>, origP2: (v: number) => void) => {
        const why = decide(h.opcode, h.values);
        if (why !== null) refuse({ opcode: h.opcode, payload: h.values }, why);
        origWrite.call(client, h.opcode);
        for (const v of h.values) origP2.call(h.out, v);
    };

    const startHold = (opcode: number, need: number) => {
        const out = client.out as Out | undefined;
        if (!out || typeof out.p2 !== 'function') refuse({ opcode }, 'no packet buffer to hold the payload');
        const o = out as Out;
        const origP2 = o.p2;
        const saved = PACKET_WRITERS.map(name => [name, Object.getOwnPropertyDescriptor(o, name)] as const);
        const ownP2 = Object.getOwnPropertyDescriptor(o, 'p2');
        const restore = () => {
            for (const [name, desc] of [...saved, ['p2', ownP2] as const]) {
                if (desc) Object.defineProperty(o, name, desc);
                else delete o[name];
            }
        };
        const h = { opcode, need, values: [] as number[], out: o, restore };
        hold = h;
        o.p2 = function (v: number) {
            h.values.push(v & 0xffff);
            if (h.values.length < h.need) return;
            hold = null;
            restore();
            finish(h, origP2);
        };
        for (const name of PACKET_WRITERS) {
            if (typeof o[name] !== 'function') continue;
            o[name] = function () {
                hold = null;
                restore();
                refuse({ opcode, payload: h.values, write: name }, `payload of opcode ${opcode} is not ${need} p2 writes`);
            };
        }
    };

    const gatedWrite = function (this: unknown, opcode: number) {
        if (hold) {
            // The held packet got no payload: nothing of it was written. Drop it.
            const h = hold;
            hold = null;
            h.restore();
            g.log(`IRONMAN_LOSS_REFUSED ${JSON.stringify({ account: g.account, opcode: h.opcode, payload: h.values, why: 'held packet without its payload' })}`);
        }
        const refused = REFUSED_PLAYER_OPCODES.get(opcode);
        if (refused) refuse({ opcode }, refused);
        const need = HELD_PAYLOAD.get(opcode);
        if (need === undefined) return origWrite.call(this, opcode);
        startHold(opcode, need);
    };
    client.writeOpcode = gatedWrite;

    return () => {
        if (hold) { hold.restore(); hold = null; }
        if (client.writeOpcode === gatedWrite) client.writeOpcode = origWrite;
        gates.delete(client);
    };
}
