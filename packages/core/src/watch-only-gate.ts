// The watch-only gate of a spotter session (spot-hold.ts). A spotter looks at a site that an Iron Man of this fleet
// will use. Some of its actions could end that Iron Man's status or take the thing it waits for:
// - A sell to a shop can put an item that the shop does not stock on its shelf (an Iron Man buy of it gives
//   SHOP_UNSTOCKED, Player.ts ironmanShopBuy) or overstock it (a buy at 90% of the price or less adds to the
//   SHOP_PRICE_MANIPULATION limit, Ironman.ts IRONMAN_SHOP_OVERSTOCK_PRICE). A buy takes the stock the Iron Man needs.
// - A drop makes a ground item that another player owns; an Iron Man pickup of it gives GROUND_PICKUP (Obj.ts
//   ironmanReasonFor). Damage on an NPC can give the spotter the NPC's drop, with the same result.
// - A trade or a duel needs a player op (TRADE, DUEL_STAKE).
// - A gather (mine, chop, pick, take, fish, steal) takes the unit that the Iron Man waits for.
// The gate refuses these on the client itself, before any worker runs, so a new code path cannot send them. It wraps
// executeBotAction (every SDK action of an in-process session, inprocess/shim.ts) and writeOpcode (every packet). It
// refuses by default: an action type not on the allow list, an NPC op that is not a talk or trade op, a loc op whose
// text it cannot read, and a packet of a denied opcode.
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';

/** Packets a spotter never sends: ground items, spells and items on NPCs, player ops, held-item ops, shop and bank. */
export const WATCH_ONLY_DENIED_OPCODES: ReadonlySet<number> = new Set([
    ClientProt.OPOBJ1, ClientProt.OPOBJ2, ClientProt.OPOBJ3, ClientProt.OPOBJ4, ClientProt.OPOBJ5, ClientProt.OPOBJT, ClientProt.OPOBJU,
    ClientProt.OPNPCT, ClientProt.OPNPCU,
    ClientProt.OPPLAYER1, ClientProt.OPPLAYER2, ClientProt.OPPLAYER3, ClientProt.OPPLAYER4, ClientProt.OPPLAYER5, ClientProt.OPPLAYERT, ClientProt.OPPLAYERU,
    ClientProt.OPHELD1, ClientProt.OPHELD2, ClientProt.OPHELD3, ClientProt.OPHELD4, ClientProt.OPHELD5, ClientProt.OPHELDT, ClientProt.OPHELDU,
    ClientProt.OPLOCT, ClientProt.OPLOCU,
    ClientProt.INV_BUTTON1, ClientProt.INV_BUTTON2, ClientProt.INV_BUTTON3, ClientProt.INV_BUTTON4, ClientProt.INV_BUTTON5, ClientProt.INV_BUTTOND,
    ClientProt.RESUME_P_COUNTDIALOG,
]);

/** Packets that act on one NPC or loc: let out only from an action that the gate checked. */
export const WATCH_ONLY_TARGET_OPCODES: ReadonlySet<number> = new Set([
    ClientProt.OPNPC1, ClientProt.OPNPC2, ClientProt.OPNPC3, ClientProt.OPNPC4, ClientProt.OPNPC5,
    ClientProt.OPLOC1, ClientProt.OPLOC2, ClientProt.OPLOC3, ClientProt.OPLOC4, ClientProt.OPLOC5,
]);

/**
 * SDK actions a spotter may send. interactNpc, talkToNpc and interactLoc also pass an op text check. togglePrayer is a
 * prayer button (a component click): the prayer guard protects the spotter on its walk and takes nothing from a site.
 */
export const WATCH_ONLY_ACTIONS: ReadonlySet<string> = new Set([
    'none', 'wait', 'walkTo', 'setTab', 'closeModal', 'closeShop', 'clickDialogOption', 'clickComponent',
    'scanNearbyLocs', 'scanGroundItems', 'interactNpc', 'talkToNpc', 'interactLoc', 'togglePrayer',
]);

/** NPC ops that open a dialog or a shop view, or pay a fare. Attack and pickpocket are not on it. */
export const WATCH_ONLY_NPC_OPS = /^(talk-to|talk|trade|travel|pay-fare|pay fare|fare)$/i;
/** Loc ops that take a unit of a shared resource. */
export const WATCH_ONLY_GATHER_LOC_OPS = /^(mine|chop|chop down|cut|pick|pick-from|take|take-from|net|small net|big net|bait|lure|harpoon|cage|fish|steal|steal-from|loot|search)$/i;

export type WatchOnlyAction = { type?: string; npcIndex?: number; optionIndex?: number; x?: number; z?: number; locId?: number; componentId?: number };

export interface WatchOnlyResolvers {
    /** The text of `optionIndex` (1-5) of the NPC at `npcIndex`, or null when the client does not show it. */
    npcOp: (npcIndex: number, optionIndex: number) => string | null;
    /** The text of `optionIndex` (1-5) of the loc `locId` at x,z, or null when the client does not show it. */
    locOp: (x: number, z: number, locId: number, optionIndex: number) => string | null;
}

/** Trade window buttons (tradeguard.ts): a spotter has no trade open, but the gate does not rely on that. */
const TRADE_COMPONENTS: ReadonlySet<number> = new Set([3420, 3546]);

/** Why the spotter may not send `action`, or null to let it out. */
export function watchOnlyRefusal(action: WatchOnlyAction | null | undefined, r: WatchOnlyResolvers): string | null {
    const type = action?.type;
    if (!type || !WATCH_ONLY_ACTIONS.has(type)) return `watch-only: ${type ?? 'unknown'} is not a watch action`;
    if (type === 'clickComponent' && TRADE_COMPONENTS.has(Number(action.componentId))) return 'watch-only: trade button';
    if (type === 'interactNpc' || type === 'talkToNpc') {
        const op = type === 'talkToNpc' ? 1 : Number(action.optionIndex);
        const text = Number.isInteger(action.npcIndex) && op >= 1 && op <= 5 ? r.npcOp(action.npcIndex!, op) : null;
        if (!text) return `watch-only: npc op ${op} has no text`;
        return WATCH_ONLY_NPC_OPS.test(text.trim()) ? null : `watch-only: npc op ${text}`;
    }
    if (type === 'interactLoc') {
        const op = Number(action.optionIndex);
        const text = op >= 1 && op <= 5 && Number.isInteger(action.locId) ? r.locOp(Number(action.x), Number(action.z), action.locId!, op) : null;
        if (!text) return `watch-only: loc op ${op} has no text`;
        return WATCH_ONLY_GATHER_LOC_OPS.test(text.trim()) ? `watch-only: loc op ${text}` : null;
    }
    return null;
}

/** The NPC op text from a lite client's NPC table (StateCollector reads the same `type.op`). */
export function clientNpcOp(client: unknown): WatchOnlyResolvers['npcOp'] {
    return (npcIndex, optionIndex) => {
        const op = (client as { npc?: ({ type?: { op?: (string | null)[] | null } } | null)[] } | null)?.npc?.[npcIndex]?.type?.op?.[optionIndex - 1];
        return typeof op === 'string' && op ? op : null;
    };
}

/** The loc op text from a state's nearbyLocs (each loc lists `optionsWithIndex`). */
export function stateLocOp(state: () => { nearbyLocs?: readonly { id: number; x: number; z: number; optionsWithIndex?: readonly { text: string; opIndex: number }[] }[] } | null | undefined): WatchOnlyResolvers['locOp'] {
    return (x, z, locId, optionIndex) => {
        const loc = state()?.nearbyLocs?.find(l => l.id === locId && l.x === x && l.z === z);
        return loc?.optionsWithIndex?.find(o => o.opIndex === optionIndex)?.text ?? null;
    };
}

const gated = new WeakSet<object>();

export const hasWatchOnlyGate = (client: unknown): boolean => !!client && typeof client === 'object' && gated.has(client);

/**
 * Puts the gate on a spotter session's client. Throws when the client has no executeBotAction or writeOpcode: a
 * spotter with no gate must not log in to a site. Returns an undo function.
 */
export function installWatchOnlyGate(
    client: Record<string, unknown>,
    o: { account: string; locOp: WatchOnlyResolvers['locOp']; npcOp?: WatchOnlyResolvers['npcOp']; log?: (line: string) => void },
): () => void {
    if (!client || typeof client !== 'object') throw Error(`watch-only gate: no client for ${o.account}`);
    if (gated.has(client)) return () => {};
    const exec = client.executeBotAction as ((action: unknown) => unknown) | undefined;
    const write = client.writeOpcode as ((opcode: number) => unknown) | undefined;
    if (typeof exec !== 'function' || typeof write !== 'function') throw Error(`watch-only gate: client of ${o.account} has no executeBotAction or writeOpcode`);
    const log = o.log ?? (line => console.log(line));
    const r: WatchOnlyResolvers = { npcOp: o.npcOp ?? clientNpcOp(client), locOp: o.locOp };
    let checked = 0;
    const gatedExec = function (this: unknown, action: unknown) {
        const why = watchOnlyRefusal(action as WatchOnlyAction, r);
        if (why) {
            log(`WATCH_ONLY_REFUSED ${JSON.stringify({ account: o.account, action: (action as WatchOnlyAction | null)?.type ?? null, why })}`);
            return { success: false, reason: 'watch_only', message: why };
        }
        checked++;
        try {
            return exec.call(this, action);
        } finally {
            checked--;
        }
    };
    const gatedWrite = function (this: unknown, opcode: number) {
        if (WATCH_ONLY_DENIED_OPCODES.has(opcode) || (WATCH_ONLY_TARGET_OPCODES.has(opcode) && checked === 0)) {
            log(`WATCH_ONLY_REFUSED ${JSON.stringify({ account: o.account, opcode })}`);
            throw Error(`WATCH_ONLY_GATE: opcode ${opcode} refused for spotter ${o.account}`);
        }
        return write.call(this, opcode);
    };
    client.executeBotAction = gatedExec;
    client.writeOpcode = gatedWrite;
    gated.add(client);
    return () => {
        if (client.executeBotAction === gatedExec) client.executeBotAction = exec;
        if (client.writeOpcode === gatedWrite) client.writeOpcode = write;
        gated.delete(client);
    };
}
