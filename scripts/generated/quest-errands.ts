// The steps that a quest script of errands repeats: shut a page, wear, take off, use and click an item, and talk to someone at a
// known place. A script names its next errand from the state of the quest, so each step first looks if it is done already.
import type { openQuest } from './quest-lib';

type Quest = Awaited<ReturnType<typeof openQuest>>;
export type Spot = { x: number; z: number; level?: number; tol?: number };

export function questErrands(q: Quest, go: (label: string, to: Spot) => Promise<void>) {
    const worn = (id: number): boolean => q.s.sdk.getEquipment().some((i: any) => i.id === id && i.count > 0);
    const held = (id: number): number => q.cnt(id) + (worn(id) ? 1 : 0);
    const here = () => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0, level: q.lvl() ?? 0 });
    const modal = (): number => (q.s.client as any)?.mainModalId ?? -1;
    const packed = (id: number) => q.inv().find((i: any) => i.id === id);

    // An open page or window ends with the next click in the world, but an item click needs it shut.
    const shut = async (): Promise<void> => {
        if (!q.dialogOpen() && modal() === -1) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !q.dialogOpen() && modal() === -1, 3);
    };
    const wear = async (id: number): Promise<void> => {
        if (worn(id)) return;
        await shut();
        await q.step(`wear ${id}`, () => { const item = packed(id); return item && q.s.bot.equipItem(item as any); }, () => worn(id), 4);
    };
    const takeOff = async (id: number): Promise<void> => {
        if (!worn(id)) return;
        await shut();
        await q.step(`take off ${id}`, () => { const item = q.s.sdk.getEquipment().find((i: any) => i.id === id); return item && q.s.bot.unequipItem(item as any); }, () => !worn(id), 4);
    };
    const use = async (label: string, a: number, b: number, done: () => boolean, ticks = 5): Promise<void> => {
        await shut();
        await q.step(label, () => q.useOnItem(a, b), done, ticks);
    };
    const click = async (label: string, id: number, done: () => boolean, ticks = 6, option = 1): Promise<void> => {
        await shut();
        await q.step(label, () => { const item = packed(id); return item && q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: option, reason: 'SDK' }); }, done, ticks);
    };
    const talk = async (label: string, re: RegExp, at: Spot, pats: RegExp[], ok: () => boolean, max = 80): Promise<void> => {
        if (ok()) return;
        const n = q.npc(re);
        if (!n || q.lvl() !== (at.level ?? 0) || n.distance > 5 || n.reachable === false) await go(label, at);
        await shut();
        await q.talk(label, re, pats, ok, { x: at.x, z: at.z }, max, true);
    };
    const pickUp = async (label: string, id: number, done: () => boolean): Promise<void> => {
        await shut();
        await q.step(label, () => {
            const g = ((q.st()?.groundItems ?? []) as any[]).filter(i => i.id === id).sort((a, b) => a.distance - b.distance)[0];
            return g && q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
        }, done, 10, 4);
    };
    return { worn, held, here, modal, shut, wear, takeOff, use, click, talk, pickUp };
}
