// The last line of defence for an Iron Man account's ground items.
//
// The server ends Iron Man status for good when the account takes or lights another player's ground item
// (rs-sdk `Obj.ironmanReasonFor`, `OBJ_TAKEITEM`, `IRONMAN_OBJ_USED`). Every such action leaves the client as one
// packet: OPOBJ1-5, OPOBJT or OPOBJU. This gate sits on the client of each session of a protected account from the
// login on (inprocess/connect.ts), before any worker runs. It lets a ground packet out only while a ground action that
// the loot guard approved for that exact item and tile is being sent. A session with no loot guard, a stopped guard,
// a raw packet writer or a new code path sends nothing to the ground: the gate refuses, it never allows by default.
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { ironmanGroundRules } from './ironman-ground';

/** Client packet opcodes that act on a ground item. */
export const GROUND_ITEM_OPCODES: ReadonlySet<number> = new Set([
    ClientProt.OPOBJ1,
    ClientProt.OPOBJ2,
    ClientProt.OPOBJ3,
    ClientProt.OPOBJ4,
    ClientProt.OPOBJ5,
    ClientProt.OPOBJT,
    ClientProt.OPOBJU,
]);

/**
 * The Iron Man run accounts: the official run and the unofficial runs that rehearse it. A session of one of these
 * accounts gets the gate in every process, whatever the environment: the protection follows the account, not the tool
 * that logs it in.
 */
export const PROTECTED_IRONMAN_ACCOUNTS: ReadonlySet<string> = new Set(['morehaggis', 'haggisiron', 'ironkilt']);

/**
 * The party room (rs-sdk party_room_zones.dbrow: 0_42_54_41_4 to 0_42_54_58_20, both floors). Its balloons and Party
 * Pete drop the chest's items here with the server's party room origin, and taking one ends Iron Man status
 * (`ObjOrigin.PARTY_ROOM`). The gate refuses every ground action on these tiles, approved or not.
 */
export const PARTY_ROOM_AREA = { minX: 2729, maxX: 2746, minZ: 3460, maxZ: 3476 } as const;

export function inPartyRoom(x: number, z: number): boolean {
    return x >= PARTY_ROOM_AREA.minX && x <= PARTY_ROOM_AREA.maxX && z >= PARTY_ROOM_AREA.minZ && z <= PARTY_ROOM_AREA.maxZ;
}

/** True for a protected Iron Man account by its name alone, whatever the environment of the process. */
export function isProtectedIronmanName(account: string | undefined): boolean {
    return !!account && PROTECTED_IRONMAN_ACCOUNTS.has(account.trim().toLowerCase());
}

/**
 * Why a fleet order between these accounts must not run, or null. A protected Iron Man account never gives or takes
 * by fleet order: any trade item outside the partner quest hand-overs ends its status (rs-sdk InvOps.ts INV_TRANSFER),
 * and its quest hand-overs run inside its own route stage.
 */
export function ironmanOrderRefusal(order: { from: string; to: string }): string | null {
    const iron = [order.from, order.to].find(isProtectedIronmanName);
    return iron ? `Iron Man account ${iron} never trades by fleet order` : null;
}

export function isProtectedIronmanAccount(account: string | undefined, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
    return ironmanGroundRules(env) || (!!account && PROTECTED_IRONMAN_ACCOUNTS.has(account.trim().toLowerCase()));
}

/**
 * Set by the loaded lite `zone.ts` when headless-slim's rewrite records each ObjReveal on the client
 * (`client.revealedGround`). Without it the account cannot tell another player's public drop from its own, so the loot
 * guard approves no ground action for a protected account.
 */
export const REVEAL_LEDGER_FLAG = '__rsSdkBotRevealLedger';

export function revealLedgerInstalled(): boolean {
    return (globalThis as Record<string, unknown>)[REVEAL_LEDGER_FLAG] === true;
}

export interface RevealedPile {
    x: number;
    z: number;
    level: number;
    id: number;
    pid: number;
}

/** Takes the reveals the client recorded since the last call. */
export function drainRevealedGround(client: unknown): RevealedPile[] {
    const list = client && typeof client === 'object' ? (client as { revealedGround?: unknown }).revealedGround : undefined;
    return Array.isArray(list) && list.length > 0 ? list.splice(0, list.length) as RevealedPile[] : [];
}

export interface GroundOp {
    x: number;
    z: number;
    id: number;
}

export type GroundOpKind = 'pickup' | 'interact' | 'spell' | 'use';

export interface GroundOpEvent extends GroundOp {
    kind: GroundOpKind;
    basis: string;
}

/** Answers a raw ground packet that has no approved action (OPOBJU from op-obj-u.ts). */
export type GroundDecider = (op: GroundOp, kind: GroundOpKind) => string | null;

interface GateState {
    account: string;
    log: (line: string) => void;
    approval: (GroundOp & { basis: string }) | null;
    sending: boolean;
    decider: GroundDecider | null;
    listeners: Set<(e: GroundOpEvent) => void>;
}

const gates = new WeakMap<object, GateState>();

const sameOp = (a: GroundOp, b: GroundOp) => a.x === b.x && a.z === b.z && a.id === b.id;

export function hasIronmanGroundGate(client: unknown): boolean {
    return !!client && typeof client === 'object' && gates.has(client);
}

/**
 * The loot guard approved this exact ground action. The gate lets out one ground packet for it, in the next call of
 * the client's ground method with the same item and tile. Returns false when the client has no gate.
 */
export function approveGroundOp(client: unknown, op: GroundOp, basis: string): boolean {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (!g) return false;
    g.approval = { ...op, basis };
    return true;
}

/** Withdraws an approval that was not used (the action failed before its packet). */
export function clearGroundApproval(client: unknown): void {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (g) g.approval = null;
}

/** The loot guard answers raw ground packets: null allows, a text refuses. Returns an undo function. */
export function setGroundDecider(client: unknown, decider: GroundDecider): () => void {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (!g) return () => {};
    g.decider = decider;
    return () => { if (g.decider === decider) g.decider = null; };
}

/** Called after each ground packet the gate let out. Returns an undo function. */
export function onGroundOp(client: unknown, cb: (e: GroundOpEvent) => void): () => void {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (!g) return () => {};
    g.listeners.add(cb);
    return () => { g.listeners.delete(cb); };
}

/**
 * Sends a raw ground packet through the gate. With no gate on the client it only calls `write`. With a gate, the
 * decider must allow the item and tile; otherwise nothing is written and the result is false.
 */
export function sendRawGroundOp(client: unknown, op: GroundOp, kind: GroundOpKind, write: () => boolean): boolean {
    const g = client && typeof client === 'object' ? gates.get(client) : undefined;
    if (!g) return write();
    const refusal = inPartyRoom(op.x, op.z) ? 'party room tile' : g.decider ? g.decider(op, kind) : 'no loot guard on the session';
    if (refusal !== null) {
        g.log(`IRONMAN_GROUND_REFUSED ${JSON.stringify({ account: g.account, kind, ...op, why: refusal })}`);
        return false;
    }
    return emitThrough(g, op, kind, 'decider', write);
}

function emitThrough<T>(g: GateState, op: GroundOp, kind: GroundOpKind, basis: string, send: () => T): T {
    g.sending = true;
    let out: T;
    try {
        out = send();
    } finally {
        g.sending = false;
    }
    const event: GroundOpEvent = { ...op, kind, basis };
    g.log(`IRONMAN_GROUND_OP ${JSON.stringify({ account: g.account, ...event })}`);
    for (const cb of [...g.listeners]) {
        try { cb(event); } catch { /* a listener never blocks the action */ }
    }
    return out;
}

type GroundMethod = (x: number, z: number, id: number, ...rest: unknown[]) => unknown;

const GROUND_METHODS: readonly [string, GroundOpKind][] = [
    ['pickupGroundItem', 'pickup'],
    ['interactGroundItem', 'interact'],
    ['spellOnGroundItem', 'spell'],
];

/**
 * Puts the gate on a session's client. `writeOpcode` refuses every ground opcode that is not sent from an approved
 * ground method call; each ground method refuses an item and tile with no approval. Returns an undo function.
 */
export function installIronmanGroundGate(
    client: Record<string, unknown>,
    opts: { account: string; log?: (line: string) => void },
): () => void {
    if (gates.has(client)) return () => {};
    const g: GateState = {
        account: opts.account,
        log: opts.log ?? (line => console.log(line)),
        approval: null,
        sending: false,
        decider: null,
        listeners: new Set(),
    };
    gates.set(client, g);
    const restores: (() => void)[] = [];

    const origWrite = client.writeOpcode as ((opcode: number) => void) | undefined;
    if (typeof origWrite === 'function') {
        const gatedWrite = function (this: unknown, opcode: number) {
            if (GROUND_ITEM_OPCODES.has(opcode) && !g.sending) {
                g.log(`IRONMAN_GROUND_REFUSED ${JSON.stringify({ account: g.account, opcode, why: 'ground packet outside an approved ground action' })}`);
                throw new Error(`IRONMAN_GROUND_GATE: opcode ${opcode} refused for Iron Man account ${g.account}: no approved ground action`);
            }
            return origWrite.call(this, opcode);
        };
        client.writeOpcode = gatedWrite;
        restores.push(() => { if (client.writeOpcode === gatedWrite) client.writeOpcode = origWrite; });
    }

    for (const [name, kind] of GROUND_METHODS) {
        const orig = client[name] as GroundMethod | undefined;
        if (typeof orig !== 'function') continue;
        const gated = function (this: unknown, x: number, z: number, id: number, ...rest: unknown[]) {
            const op = { x, z, id };
            // A ground method that calls another one inside an approved send.
            if (g.sending) return orig.call(this, x, z, id, ...rest);
            const approval = g.approval;
            g.approval = null;
            if (!approval || !sameOp(approval, op) || inPartyRoom(x, z)) {
                const why = inPartyRoom(x, z) ? 'party room tile' : approval ? `approval names ${approval.id} at ${approval.x},${approval.z}` : 'no approval from the loot guard';
                g.log(`IRONMAN_GROUND_REFUSED ${JSON.stringify({ account: g.account, kind, ...op, why })}`);
                return { success: false, reason: 'ironman_ground_gate', message: `IronmanGroundGate refused ${kind} of ground item ${id} at ${x},${z}: ${why}` };
            }
            return emitThrough(g, op, kind, approval.basis, () => orig.call(this, x, z, id, ...rest));
        };
        client[name] = gated;
        restores.push(() => { if (client[name] === gated) client[name] = orig; });
    }

    return () => {
        for (const r of restores.reverse()) r();
        gates.delete(client);
    };
}
