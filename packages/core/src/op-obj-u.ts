// Use an inventory item on a ground item (OPOBJU). The SDK has no such action: its BotAction union has
// interactGroundItem (OPOBJ1-5) and spellOnGroundItem (OPOBJT) only (vendor/rs-sdk/server/webclient/src/bot/types.ts).
// The engine reads x, z, obj, useObj, useSlot, useCom (server/engine/src/network/game/client/codec/OpObjUDecoder.ts) and
// drops the click with no message when the obj is not on the tile for this player, or the slot does not hold useObj
// (handler/OpObjUHandler.ts). So the caller sends only while the ground item is in its state.
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { sendRawGroundOp } from './ironman-ground-gate';

// The main backpack (vendor/rs-sdk/server/webclient/src/bot/types.ts INVENTORY_INTERFACE_ID).
export const BACKPACK_COM = 3214;

export type OpObjUClient = {
    writeOpcode?: (opcode: number) => void;
    out?: { p2?: (value: number) => void };
    flush?: () => void;
};

export type OpObjU = { x: number; z: number; obj: number; useObj: number; useSlot: number; useCom?: number };

// Writes the packet and flushes it. False: the client has no raw writer, or the Iron Man ground gate refused the item
// (ironman-ground-gate.ts): nothing is written.
export function writeOpObjU(client: OpObjUClient | undefined, m: OpObjU): boolean {
    const out = client?.out;
    if (typeof client?.writeOpcode !== 'function' || typeof out?.p2 !== 'function') return false;
    return sendRawGroundOp(client, { x: m.x, z: m.z, id: m.obj }, 'use', () => {
        client.writeOpcode!(ClientProt.OPOBJU);
        for (const v of [m.x, m.z, m.obj, m.useObj, m.useSlot, m.useCom ?? BACKPACK_COM]) out.p2!(v);
        client.flush?.();
        return true;
    });
}
