// Readiness belongs to this connection, not to a globally cached component.
const equipment = new WeakMap<object, boolean>();
export function equipmentObserved(client: object): boolean { return equipment.get(client) === true; }
export function setEquipmentObserved(client: object, ready: boolean): void { equipment.set(client, ready); }
/**
 * The pack is known on this connection. The login script sends the pack and then the worn items (login.rs2
 * initalltabs), and an empty pack holds no item to show, so a seen worn container means the pack came too. A wait for
 * a pack with an item in it held an empty pack for its whole timeout: 10 ticks with the bank open at the start of
 * extra:rune-pickaxe-row-yanille (shop-buy.ts).
 */
export function packObserved(client: unknown, packItems: number): boolean {
    return packItems > 0 || (!!client && typeof client === 'object' && equipmentObserved(client));
}
