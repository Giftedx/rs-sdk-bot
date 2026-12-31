// 3-tick knife reset and 5-per-tick drop burst helpers shared by gathering loops.
// Cut logs sets %action_delay = clock + 2 when older than clock and queues a 2-tick weak action
// (cut_logs.rs2). OpLoc/OpNpc/OpHeld clear that pending cut before execution while keeping %action_delay.
export const KNIFE = 946;
export const NORMAL_LOGS = 1511;
export const OAK_LOGS = 1521;
export const WILLOW_LOGS = 1519;
export const USER_EVENT_CAP = 5;

export interface KnifeResetLogSpec {
    readonly id: number;
    readonly fletchLevel: number;
    readonly menu: 'skill_multi3:make1_a' | 'skill_multi2:make1_a';
}

export const RESET_LOG_SPECS: readonly KnifeResetLogSpec[] = [
    { id: NORMAL_LOGS, fletchLevel: 1, menu: 'skill_multi3:make1_a' },
    { id: OAK_LOGS, fletchLevel: 20, menu: 'skill_multi2:make1_a' },
    { id: WILLOW_LOGS, fletchLevel: 35, menu: 'skill_multi2:make1_a' },
];

/** Pick the preferred fletchable log in `items` eligible at `fletchLevel` (normal logs first). */
export function pickKnifeResetLog(
    items: readonly { id: number; count?: number }[],
    fletchLevel = 1,
): KnifeResetLogSpec | undefined {
    return RESET_LOG_SPECS.find(
        spec => fletchLevel >= spec.fletchLevel && items.some(i => i.id === spec.id && (i.count ?? 1) > 0),
    );
}

/** Return the matching knife-reset log spec when `inventory` holds both a knife and an eligible log. */
export function findKnifeResetLog(
    inventory: readonly { id: number; count?: number }[],
    fletchLevel = 1,
): KnifeResetLogSpec | undefined {
    if (!inventory.some(i => i.id === KNIFE && (i.count ?? 1) > 0)) return undefined;
    return pickKnifeResetLog(inventory, fletchLevel);
}

export type KnifeAction =
    | { type: 'useItemOnItem'; sourceSlot: number; targetSlot: number; reason?: string }
    | { type: 'clickComponent'; componentId: number; reason?: string }
    | { type: 'closeModal'; reason?: string }
    | { type: 'dropItem'; slot: number; reason?: string }
    | { type: 'interactLoc'; x: number; z: number; locId: number; optionIndex: number; reason?: string }
    | { type: 'useInventoryItem'; slot: number; optionIndex: number; reason?: string };

export interface InvSlotItem {
    id: number;
    slot: number;
    name?: string;
}

/** Compute updated `%action_delay` after queuing a knife cut in `tick`. */
export function knifeDelay(delay: number, tick: number): number {
    return delay < tick ? tick + 2 : delay;
}

/** True when inventory holds at least one knife and one protected normal log. */
export function hasKnifeAndLogs(inventory: readonly { id: number }[]): boolean {
    return inventory.some(i => i.id === KNIFE) && inventory.some(i => i.id === NORMAL_LOGS);
}

/** Return the protected normal-log slot to keep when a knife is held. */
export function protectedLogSlot(inventory: readonly { id: number; slot: number }[], protect = true): number | undefined {
    if (!protect || !inventory.some(i => i.id === KNIFE)) return undefined;
    return inventory.find(i => i.id === NORMAL_LOGS)?.slot;
}

/** Return droppable slots matching `shouldDrop`, preserving knife and one protected normal log. */
export function droppableSlotsWithProtectedLog<T extends { id: number; slot: number }>(
    inventory: readonly T[],
    shouldDrop: (item: T) => boolean,
    protectNormalLog?: boolean,
): number[] {
    const keepLogSlot = protectedLogSlot(inventory, protectNormalLog ?? true);
    const slots: number[] = [];
    for (const item of inventory) {
        if (item.id === KNIFE) continue;
        if (keepLogSlot !== undefined && item.slot === keepLogSlot) continue;
        if (shouldDrop(item)) slots.push(item.slot);
    }
    return slots;
}

/** Send up to 5 `dropItem` packets per tick (within server USER_EVENT limit). */
export async function dropSlotsBurst(
    direct: (action: { type: 'dropItem'; slot: number; reason: string }) => Promise<unknown>,
    slots: readonly number[],
    options: {
        perTick?: number;
        step?: () => Promise<void>;
        isStopped?: () => boolean;
        reason?: string;
    } = {},
): Promise<number> {
    if (slots.length === 0) return 0;
    const perTick = Math.max(1, Math.min(USER_EVENT_CAP, Math.trunc(options.perTick ?? USER_EVENT_CAP)));
    const reason = options.reason ?? 'SDK';
    let dropped = 0;
    for (let i = 0; i < slots.length; i += perTick) {
        if (options.isStopped?.()) break;
        const batch = slots.slice(i, i + perTick);
        await Promise.all(batch.map(slot => direct({ type: 'dropItem', slot, reason })));
        dropped += batch.length;
        if (!options.step || i + perTick >= slots.length) break;
        await options.step();
    }
    return dropped;
}

/** Build the knife-on-logs + Make 1 action pair, or undefined when knife or target log is missing. */
export function knifeCut(
    inventory: readonly { id: number; slot: number }[],
    make1: number,
    logId = NORMAL_LOGS,
): KnifeAction[] | undefined {
    const knife = inventory.find(i => i.id === KNIFE)?.slot;
    const log = inventory.find(i => i.id === logId)?.slot;
    if (knife === undefined || log === undefined) return undefined;
    return [
        { type: 'useItemOnItem', sourceSlot: knife, targetSlot: log },
        { type: 'clickComponent', componentId: make1 },
    ];
}

export interface WcKnifeCycleParams {
    inventory: readonly InvSlotItem[];
    tree: { x: number; z: number; locId: number; optionIndex: number };
    make1: number;
    dropSlot?: number;
    bury?: { slot: number; optionIndex: number };
    levelled?: boolean;
    moved?: boolean;
    isDialogOpen: () => boolean;
    send: (actions: KnifeAction[]) => Promise<void>;
    waitTicks: (ticks: number) => Promise<void>;
}

/**
 * Execute one 3-tick woodcutting knife-reset cycle with T+1 `closeModal` level-up protection
 * and optional bone burying in the knife tick (skipped on move or level-up ticks).
 */
export async function runWcKnifeCycle(p: WcKnifeCycleParams): Promise<{
    mode: 'bury' | 'standard';
    dropped: boolean;
    modalClosed: boolean;
}> {
    const cut = knifeCut(p.inventory, p.make1);
    if (!cut) throw Error('wc knife reset needs knife and normal logs');
    const keepLog = protectedLogSlot(p.inventory, true);
    const safeDropSlot =
        p.dropSlot !== undefined &&
        p.dropSlot !== keepLog &&
        p.inventory.find(i => i.slot === p.dropSlot)?.id !== KNIFE
            ? p.dropSlot
            : undefined;
    const prefix: KnifeAction[] = safeDropSlot !== undefined ? [{ type: 'dropItem', slot: safeDropSlot }] : [];
    // Bury runs in the knife tick only when steady (not moved and not just levelled) so its delay does not hold a level-up modal into T+2.
    if (p.bury && !p.moved && !p.levelled) {
        await p.send([...prefix, ...cut, { type: 'useInventoryItem', slot: p.bury.slot, optionIndex: p.bury.optionIndex }]);
        await p.waitTicks(2);
        let modalClosed = false;
        const interact: KnifeAction = {
            type: 'interactLoc',
            x: p.tree.x,
            z: p.tree.z,
            locId: p.tree.locId,
            optionIndex: p.tree.optionIndex,
        };
        if (p.isDialogOpen()) {
            await p.send([{ type: 'closeModal' }, interact]);
            modalClosed = true;
        } else {
            await p.send([interact]);
        }
        await p.waitTicks(1);
        return { mode: 'bury', dropped: safeDropSlot !== undefined, modalClosed };
    }
    await p.send([
        ...prefix,
        ...cut,
        { type: 'interactLoc', x: p.tree.x, z: p.tree.z, locId: p.tree.locId, optionIndex: p.tree.optionIndex },
        // The server refuses the click on a tree that fell in this tick, and without the close the queued cut takes the log.
        { type: 'closeModal' },
    ]);
    await p.waitTicks(1);
    let modalClosed = false;
    if (p.isDialogOpen() || p.levelled) {
        await p.send([{ type: 'closeModal' }]);
        modalClosed = true;
    }
    await p.waitTicks(2);
    return { mode: 'standard', dropped: safeDropSlot !== undefined, modalClosed };
}

/** One input of the hit beat: end the interaction, click the tree, or cut with the knife and click the tree. */
export type HitBeatInput = 'none' | 'clear' | 'click' | 'knife';

/** `delay` is `%action_delay`. `chopping` is true while the server repeats the click on the tree. */
export interface HitBeatState {
    delay: number;
    chopping: boolean;
}

/** Play tick `t` as the server does: the input, then a hit of the attacker, then the interaction with the tree. */
export function hitBeatTick(s: HitBeatState, t: number, input: HitBeatInput, hit: boolean): HitBeatState & { roll: boolean } {
    let { delay, chopping } = s;
    if (input === 'clear') chopping = false;
    if (input === 'knife') delay = knifeDelay(delay, t);
    if (input === 'click' || input === 'knife') chopping = true;
    // auto_retaliate.rs2 returns while the player has an interaction, so a hit on a chopping player changes nothing.
    if (hit && !chopping && delay < t) delay = t + 1;
    const roll = chopping && delay === t;
    if (chopping && delay < t) delay = t + 3;
    return { delay, chopping, roll };
}

/**
 * Pick the input of tick `t` that gives the most rolls in the next `depth` ticks, and the earliest rolls among equals.
 * `hits` holds the ticks in which the attacker swings. One attacker with a swing each 5 ticks gives 2 rolls in 5 ticks.
 */
export function planHitBeat(s: HitBeatState, t: number, hits: ReadonlySet<number>, depth = 13): HitBeatInput {
    const seen = new Map<string, readonly [number, HitBeatInput]>();
    const best = (st: HitBeatState, at: number): readonly [number, HitBeatInput] => {
        if (at >= t + depth) return [0, 'none'];
        const key = `${at},${Math.max(st.delay, at - 1)},${st.chopping}`;
        const old = seen.get(key);
        if (old) return old;
        let top: readonly [number, HitBeatInput] = [-1, 'none'];
        for (const input of ['none', 'clear', 'click', 'knife'] as const) {
            if (input === 'knife' && st.delay >= at) continue;
            const next = hitBeatTick(st, at, input, hits.has(at));
            const value = best(next, at + 1)[0] + (next.roll ? 1000 - (at - t) : 0);
            if (value > top[0]) top = [value, input];
        }
        seen.set(key, top);
        return top;
    };
    return best(s, t)[1];
}
