// Cook's Assistant & Witch's Potion end-to-end job orchestration using gatherQuestItems + completeCook / completeHetty.
import { isFleetAccountName, matchesLogin } from '../../../core/src/account-name';
import { ClientProt } from '../../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { accountOf, openBot, settle } from '../../../core/src/bot';
import { equipmentObserved } from '../../../core/src/container-observation';
import { depositPack } from '../../../core/src/deposit';
import { BRONZE_PICKAXE, WOOLLY_SHEEP } from '../../../core/src/gather';
import type { Session } from '../../../core/src/inprocess';
import { readQuestJournalStage } from '../../../core/src/quest-journal';
import { questFlags } from '../../../core/src/quest-status';
import { GIANT_ARROWS, GIANT_BOWS } from '../../../core/src/ranged-tiers';
import { planTripOffThread } from '../../../core/src/route-plan';
import { holdSessionEater } from '../../../core/src/sustain';
import { waitUntil } from '../../../core/src/ticks';
import { FAR_WALK_TILES, sessionWalker, walkPath, walkRoute, withoutTeleports, type PathPoint } from '../../../core/src/walk';
import { GROUND_SHEARS, inSheepPen, SHEEP_PEN_GATE_ENTRY, takeGroundShears } from '../gather/foraging';
import { type CastDebit, gatherQuestItems, HETTY_EYE_MAX, hettyTravelChecks, type HettyTravelDebit } from './items-order';
import { LUMBRIDGE_KNIFE, takeLumbridgeKnife, takesLumbridgeKnife } from './helpers';
import { questSpec } from './order';
import { hettyPotionWaits } from './resume';
import { resolveCompleteCook, resolveCompleteHetty, resolveLeaveRuneStarter } from './runtime';
import { inMorytania, leaveMorytania } from './sweep-travel';

export type CookPlanToken = 'R' | 'F' | number;
// father_urhney.rs2:2-51: 11 tokens (3 server ticks) advance through Aereck's branch, set %prieststart = 2 and add amulet 552.
export const COOK_URHNEY_PLAN: readonly CookPlanToken[] = ['R', 2472, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R'];

// Writes a server-truth dialogue plan in one flush (5 USER_EVENT packets per tick); returns drain ticks or 0 on mocks.
export function sendCookTalkPlan(client: unknown, plan: readonly CookPlanToken[]): number {
    const c = client as {
        chatModalId?: number;
        writeOpcode?: (opcode: number) => void;
        out?: { p1?: (value: number) => void; p2?: (value: number) => void };
        flush?: () => void;
    } | undefined;
    if (!c || typeof c.writeOpcode !== 'function' || typeof c.out?.p2 !== 'function') return 0;
    let n = 0;
    const modalId = typeof c.chatModalId === 'number' && c.chatModalId !== -1 ? c.chatModalId : 0;
    for (const token of plan) {
        if (token === 'R') {
            c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
            c.out.p2(modalId);
            n++;
        } else if (token === 'F') {
            if (typeof c.out.p1 === 'function') {
                while (n % 5 !== 0) {
                    c.writeOpcode(ClientProt.CHAT_SETMODE);
                    c.out.p1(0);
                    c.out.p1(0);
                    c.out.p1(0);
                    n++;
                }
            }
        } else {
            c.writeOpcode(ClientProt.IF_BUTTON);
            c.out.p2(token);
            n++;
        }
    }
    c.flush?.();
    return Math.ceil(n / 5);
}

export const cookJobRuntime = {
    gatherQuestItems,
    leaveRuneStarter: resolveLeaveRuneStarter,
    completeCook: resolveCompleteCook,
    completeHetty: resolveCompleteHetty,
    planTrip: planTripOffThread,
    walkRoute,
    depositPack,
    leaveMorytania,
};

/** The least Hitpoints at the entry: 10, or half of a lower maximum. A rat of the swamp leaves a new account at 9 of 10. */
export const questEntryHitpoints = (maxHp = 20): number => Math.min(10, Math.ceil(maxHp / 2));

/** The planned walks of these jobs refuse a route with a trapdoor or a teleport, and Morytania has no other way west. */
export async function leaveMorytaniaFirst(s: Session): Promise<void> {
    const p = s.sdk.getState()?.player;
    if (!p || !inMorytania(p)) return;
    const start = s.tick();
    const left = await cookJobRuntime.leaveMorytania(s);
    console.log(`QUEST_COOK_JOB_MORYTANIA_EXIT ${JSON.stringify({ from: [p.worldX, p.worldZ], ok: left.ok, ticks: s.tick() - start, detail: left.detail })}`);
    if (!left.ok) throw Error(`route: Morytania exit failed: ${left.detail ?? 'no detail'}`);
}

// One planned walk to a fixed tile, as gatherQuestItems walks its far legs: the world planner prices danger against
// the account's Hitpoints, and a route with a fare, a teleport or a bank stop is refused, so the plan has no teleport. A short walk stays one walkPath.
export async function walkPlanned(s: Session, to: PathPoint, opts: { deadline: number; stop: () => boolean }) {
    const tol = to.tol ?? 2;
    const p = s.sdk.getState()?.player;
    if (!p) return { ok: false, detail: 'no player state' };
    if (Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) > FAR_WALK_TILES) {
        const from = { x: p.worldX, z: p.worldZ, level: p.level };
        const plan = await cookJobRuntime.planTrip(from, { x: to.x, z: to.z, level: p.level }, { ...withoutTeleports(accountOf(s)), coins: 0 });
        if (opts.stop()) return { ok: false, detail: 'stopped' };
        if (!plan) return { ok: false, detail: `no HP-safe route ${from.x},${from.z} -> ${to.x},${to.z}` };
        if (plan.bank || plan.legs.some((l) => l.kind === 'travel')) return { ok: false, detail: `unsupported route ${from.x},${from.z} -> ${to.x},${to.z}` };
        const abort = new AbortController();
        const off = s.onTick(() => {
            if (opts.stop()) abort.abort();
        });
        try {
            const result = await cookJobRuntime.walkRoute(s, plan.legs, { legTimeoutTicks: Math.max(1, Math.min(100, opts.deadline - s.tick())), signal: abort.signal });
            if (!result.ok) return { ok: false, detail: 'route: ' + result.detail };
        } finally {
            off();
        }
    }
    const at = s.sdk.getState()?.player;
    if (at && at.level === p.level && Math.max(Math.abs(at.worldX - to.x), Math.abs(at.worldZ - to.z)) <= tol) return { ok: true, detail: 'arrived' };
    return walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol }], { maxTicks: Math.max(1, opts.deadline - s.tick()), stop: opts.stop });
}

type Item = { id: number; count: number };

export interface CookJobSnapshot {
    account: string;
    position: { x: number; z: number; level: number };
    hp: number;
    lifeId: number;
    respawns: number;
    quest: 'unknown' | 'not started' | 'started' | 'complete';
    qp: number;
    cookingXp: number;
    magicXp?: number;
    pack: Item[];
    bank: Item[];
    equipment: (Item & { slot: number })[];
    bankGeneration: number;
}

const sum = (items: readonly Item[], id: number) => {
    let n = 0;
    for (let i = 0; i < items.length; i++) {
        const row = items[i]!;
        if (row.id === id) n += row.count;
    }
    return n;
};
const holdings = (s: CookJobSnapshot) => [...s.pack, ...s.bank];
const assets = (s: CookJobSnapshot, id: number) => sum(holdings(s), id);
const ingredients = [1944, 1927, 1933];
const WEAPON_SLOT = 3;
const QUIVER_SLOT = 13;
/**
 * `before` with the change that a quest fight makes to a worn bow with no arrow left (emptyBow in scripts/generated/quest-lib.ts):
 * the arrows of the pack go into the quiver, or the bow goes into the pack.
 */
const rearmed = (before: CookJobSnapshot, after: CookJobSnapshot): CookJobSnapshot => {
    const bow = before.equipment.find((i) => i.slot === WEAPON_SLOT && GIANT_BOWS.some((t) => t.ids.includes(i.id)));
    if (!bow) return before;
    const off = !after.equipment.some((i) => i.slot === WEAPON_SLOT || i.slot === QUIVER_SLOT);
    const arrows = before.pack.find((i) => GIANT_ARROWS.some((a) => a.id === i.id) && assets(after, i.id) < assets(before, i.id));
    const quiver = before.equipment.filter((i) => i.slot === QUIVER_SLOT);
    return {
        ...before,
        pack: [...before.pack.filter((i) => i !== arrows), ...(off ? [{ id: bow.id, count: 1 }] : [])],
        equipment: [
            ...before.equipment.filter((i) => i.slot !== QUIVER_SLOT && !(off && i === bow)),
            ...(arrows ? [{ id: arrows.id, count: arrows.count + sum(quiver, arrows.id), slot: QUIVER_SLOT }] : quiver),
        ],
    };
};
/** Whether the account wears the same items after the job, apart from the items of `skip`. A fight with a bow spends arrows. */
const sameWorn = (before: CookJobSnapshot, after: CookJobSnapshot, skip: readonly number[] = []) => {
    const rows = (s: CookJobSnapshot, quiver: boolean) =>
        s.equipment.filter((i) => !skip.includes(i.id) && (i.slot === QUIVER_SLOT) === quiver).sort((a, b) => a.slot - b.slot);
    const had = rows(before, true)[0];
    const has = rows(after, true)[0];
    return JSON.stringify(rows(before, false)) === JSON.stringify(rows(after, false)) && (!has || (has.id === had?.id && has.count <= had.count));
};

// gained: items the job picks for a later quest; each must rise by the number of times it is listed. worn: items the job gains and wears
// for a later quest; each must be worn once after and absent before. eaten: food ids that may only go down (the HP floor
// eats them when a monster hits the account). equipped: items owned in pack/bank before and worn in equipment after.
export function cookJobChecks(before: CookJobSnapshot, after: CookJobSnapshot, requireBank = true, gained: readonly number[] = [], worn: readonly number[] = [], eaten: readonly number[] = [], equipped: readonly number[] = []) {
    before = rearmed(before, after);
    const ids = new Set([...holdings(before), ...holdings(after)].map((i) => i.id));
    const changed = new Set([...ingredients, 1925, 1931, 1947, ...gained, ...eaten, ...equipped]);
    const wornOk = worn.every((id) => sum(after.equipment, id) === 1 && sum(before.equipment, id) === 0 && assets(after, id) === 0 && assets(before, id) === 0);
    const equippedOk = equipped.every((id) => sum(after.equipment, id) === 1 && sum(before.equipment, id) === 0 && assets(after, id) === assets(before, id) - 1);
    return {
        entry: before.quest === 'not started' || before.quest === 'started',
        identity: before.account.toLowerCase() === after.account.toLowerCase(),
        quest: after.quest === 'complete',
        questPoints: after.qp === before.qp + 1,
        reward: after.cookingXp - before.cookingXp >= 300 && (after.cookingXp - before.cookingXp) % 300 === 0,
        ingredients: ingredients.every((id) => assets(after, id) === Math.max(0, assets(before, id) - 1)),
        containers: [
            [1927, 1925],
            [1933, 1931],
        ].every(([product, container]) => assets(after, container!) === assets(before, container!) - (assets(before, product!) > 0 ? 0 : 1)),
        grain: assets(after, 1947) >= Math.max(0, assets(before, 1947) - 1) && assets(after, 1947) <= Math.max(1, assets(before, 1947)),
        assets: [...ids].filter((id) => !changed.has(id)).every((id) => assets(before, id) === assets(after, id)),
        gained: gained.every((id) => assets(after, id) === assets(before, id) + gained.filter((g) => g === id).length),
        eaten: eaten.every((id) => assets(after, id) <= assets(before, id)),
        equipment: sameWorn(before, after, [...worn, ...equipped]) && wornOk && equippedOk,
        alive: after.hp > 0 && after.lifeId === before.lifeId && after.respawns === before.respawns,
        ...(requireBank ? { bank: after.bankGeneration > before.bankGeneration } : {}),
    };
}

export function parseCookJobArgs(args: string[], budget = process.env.CAP ?? '2400') {
    const [name, quest] = args;
    const cap = Number(budget);
    if (
        (args.length !== 1 && !(args.length === 2 && quest === 'hetty')) ||
        !name ||
        !isFleetAccountName(name) ||
        !Number.isSafeInteger(cap) ||
        cap < 1 ||
        (quest === 'hetty' && cap > 6000)
    ) {
        throw Error('usage: quest-cook-job <account> [hetty]; CAP must be a positive integer (Hetty <=6000)');
    }
    return quest === 'hetty' ? { name, cap, quest: 'hetty' as const } : { name, cap };
}

const flag = (s: Session, key = 'cook') => questFlags(s.client)?.find((q) => q.name === questSpec(key).label)?.state ?? 'unknown';
const equipmentReady = (s: Session) => !!s.client && typeof s.client === 'object' && equipmentObserved(s.client);
const qp = (s: Session) => Number((s.client as any).varServ?.[questSpec('cook').qpVarpId]);

export function observeCookJobSnapshot(s: Session, requireBank = true, key = 'cook'): CookJobSnapshot {
    const state = s.sdk.getState();
    const p = state?.player;
    const b = s.bankObservation?.() ?? (!requireBank ? { items: [], generation: 0 } : null);
    if (
        !p ||
        !b ||
        !Array.isArray(state.inventory) ||
        !Array.isArray(state.equipment) ||
        !equipmentReady(s) ||
        flag(s, key) === 'unknown' ||
        !Number.isSafeInteger(qp(s)) ||
        qp(s) < 0 ||
        s.sdk.getSkillXp('Cooking') === null ||
        (key === 'hetty' && s.sdk.getSkillXp('Magic') === null)
    ) {
        throw Error('Cook snapshot unobserved');
    }
    return {
        account: p.name,
        position: { x: p.worldX, z: p.worldZ, level: p.level },
        hp: p.hp,
        lifeId: p.lifeId,
        respawns: p.respawnCount,
        quest: flag(s, key),
        qp: qp(s),
        cookingXp: s.sdk.getSkillXp('Cooking')!,
        ...(key === 'hetty' ? { magicXp: s.sdk.getSkillXp('Magic')! } : {}),
        pack: state.inventory.map((i) => ({ id: i.id, count: i.count })),
        bank: b.items.map((i) => ({ id: i.id, count: i.count })),
        equipment: state.equipment.map((i) => ({ id: i.id, count: i.count, slot: i.slot })),
        bankGeneration: b.generation,
    };
}

// routeEndKitchen ends a live job at the kitchen after the hand-in. The final bank pass proves retained assets only when
// the bank is part of the comparison: a kit bank or a gather bank observation. A pack-only job (both containers carried,
// no bank opened) compares the pack against its entry pack, so a walk to the bank observes nothing that the checks use.
export function cookEndsAtKitchen(o: { routeEndKitchen: boolean; fromPack: boolean; kitBank: boolean; bankEntry: boolean }) {
    return o.routeEndKitchen && o.fromPack && !o.kitBank && !o.bankEntry;
}

// Westernmost onion tile right inside Fred's west gate (3186,3268): routeOnion stops here on the west walk from the
// mill to Lumbridge kitchen before Cook hand-in, then walks straight from the kitchen to Draynor bank.
const FRED_ONIONS_WEST = { x: 3188, z: 3268, tol: 1 };
// routeBankFirst serves a route whose next quest is Sheep Shearer: from the mill the job picks the m49_51 ground
// shears, walks to Draynor bank (rev 289 has no Lumbridge castle bank) and banks the starter kit, then completes the
// quest and ends in the kitchen. The pack then holds the shears, the food and the axe, and room for 24 wool.
const BANK_FIRST_KEEP = new Set([1944, 1927, 1933, 1735, 2309, 315, 1351]);
// routeUrhney (on top of routeBankFirst) serves a route whose Restless Ghost an earlier segment started with Father
// Aereck (stage 1): from Draynor bank the job takes the Amulet of Ghostspeak from Father Urhney (stage 2,
// father_urhney.rs2) and wears it, then walks to the kitchen. The Ghost then walks from Fred's farm to the coffin.
// Draynor -> Urhney -> kitchen is 406 planner tiles against 188; Fred's farm -> Urhney -> coffin is 415 against 108.
const URHNEY_DOOR = { x: 3234, z: 3156 };
const URHNEY_APPROACH = { x: 3234, z: 3157, tol: 0 };
const GHOST_AMULET = 552;
// routeWestFirst (on top of routeUrhney) reorders the job for the same route: Urhney straight from the church, Draynor
// bank (the containers stay in the pack), the shears, the flour, PEN_WOOL wool in Fred's pen, the egg, the east cows,
// the kitchen. The Sheep segment then finds no regrowing sheep. The tour is 806 planner tiles against 797.
const WEST_FIRST_KEEP = new Set([...BANK_FIRST_KEEP, 1925, 1931]);
const PEN_STILE = { id: 993, x: 3197, z: 3276 };
const PEN_STILE_NORTH = { x: 3197, z: 3277, tol: 1 };
const PEN_WOOL = 8;
// Jail guard #447 (3109,3237) has wander=5, hunt=5 -> max west hunt tile is 3099. Walking straight north along x=3098
// (z=3225..3247) stays outside Jail guard aggro and east of the Draynor bank wall (zero Dark wizard #174 exposure).
const DRAYNOR_EAST_SOUTH = { x: 3098, z: 3225, tol: 0 };
const DRAYNOR_EAST_NORTH = { x: 3098, z: 3247 };
const DRAYNOR_BANK_NORTH = { x: 3092, z: 3245, tol: 1 };
// Two young dark wizards spawn at 3084-3085,3236-3238, beside the Draynor bank door (seed 9: HP_FLOOR eat
// by=Dark_wizard#174). The west-first job accepts starter food that the HP floor ate if the east-wall approach falls back.
const STARTER_FOOD = [315, 2309];
const WOOL = 1737;

export type CookPenSheep = { id: number; index: number; distance: number; x: number; z: number; reachable?: boolean | null };

// Prefer reachable woolly sheep inside Fred's pen, apply a +4 distance penalty to recently escaped/snagged sheep
// (for 5 ticks) instead of hard-skipping across the pen, and bias toward the SE exit gate (3211,3262) so the final
// shears exit directly toward the Egg.
export function pickCookPenSheep<T extends CookPenSheep>(
    npcs: readonly T[] | undefined,
    escapedAt: ReadonlyMap<number, number>,
    tick: number,
    remaining: number,
): T | undefined {
    const woolly = (npcs ?? []).filter((n) => WOOLLY_SHEEP.includes(n.id) && inSheepPen({ worldX: n.x, worldZ: n.z, level: 0 }));
    if (woolly.length === 0) return undefined;
    const reachable = woolly.filter((n) => n.reachable !== false);
    const pool = reachable.length > 0 ? reachable : woolly;
    const gateWeight = remaining <= 1 ? 0.85 : remaining <= 3 ? 0.4 : 0.15;
    const gateDist = (n: T) => Math.max(Math.abs(n.x - SHEEP_PEN_GATE_ENTRY.x), Math.abs(n.z - SHEEP_PEN_GATE_ENTRY.z));
    const score = (n: T) => {
        const escaped = escapedAt.get(n.index);
        const penalty = escaped !== undefined && tick - escaped <= 5 ? 4 : 0;
        return n.distance + penalty + gateDist(n) * gateWeight;
    };
    return [...pool].sort((a, b) => score(a) - score(b) || gateDist(a) - gateDist(b) || a.distance - b.distance)[0];
}

export async function runQuestCookJob(
    name: string,
    cap: number,
    existingSession?: Session,
    routeCheckpoint = false,
    routeOnion = false,
    routeBankFirst = false,
    routeUrhney = false,
    routeWestFirst = false,
    routeWearPickaxe = process.env.COOK_ROUTE_WEAR_PICKAXE === '1',
    routeEndKitchen = process.env.COOK_ROUTE_END_KITCHEN === '1',
    routeKnife = process.env.COOK_ROUTE_KNIFE === '1',
) {
    parseCookJobArgs([name], String(cap));
    const completeCook = await cookJobRuntime.completeCook();
    const leaveRuneStarter = await cookJobRuntime.leaveRuneStarter();
    const s = existingSession ?? (await openBot(name));
    const deadline = s.tick() + cap;
    holdSessionEater(s.sdk);
    let before: CookJobSnapshot | undefined;
    let after: CookJobSnapshot | undefined;
    let gather: Awaited<ReturnType<typeof gatherQuestItems>> | undefined;
    let quest: Awaited<ReturnType<typeof completeCook>> | undefined;
    let checks: ReturnType<typeof cookJobChecks> | undefined;
    let detail = '';
    let workOk = false;
    let ended = false;
    let dead = false;
    let life: number | undefined;
    let respawns: number | undefined;
    void s.ended.then(() => {
        ended = true;
    });
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player;
        dead ||= !!p && (p.isDead || (life !== undefined && p.lifeId !== life) || (respawns !== undefined && p.respawnCount !== respawns));
    });
    const guard = () => {
        if (dead) throw Error('Cook job death');
        if (ended) throw Error('Cook job session ended');
        if (s.tick() >= deadline) throw Error('Cook job deadline');
    };
    const wait = async (pred: () => boolean, ticks: number) => {
        guard();
        const ok = await waitUntil(s, () => {
            guard();
            return pred();
        }, { timeoutTicks: Math.max(1, Math.min(ticks, deadline - s.tick())) });
        guard();
        return ok;
    };
    const walk = async (label: string, points: PathPoint[]) => {
        guard();
        const p = s.sdk.getState()?.player;
        if (label === 'cook kitchen door approach' && p && p.level === 0 && Math.max(Math.abs(p.worldX - 3207), Math.abs(p.worldZ - 3218)) <= 1) {
            return;
        }
        const effective = label === 'cook kitchen entry' ? [{ x: 3208, z: 3214, tol: 1 }] : points;
        const result = await walkPath(await sessionWalker(s), effective, { maxTicks: deadline - s.tick(), stop: () => ended || dead || s.tick() >= deadline });
        guard();
        if (!result.ok) throw Error(`${label}: ${result.detail}`);
    };
    const dialogOpen = () => {
        const c = s.client as { chatModalId?: number; dialogInputOpen?: boolean } | undefined;
        if (c && typeof c.chatModalId === 'number' && c.chatModalId === -1 && !c.dialogInputOpen) return false;
        return !!s.sdk.getDialog()?.isOpen;
    };
    const liveDialogOpen = () => {
        const c = s.client as { chatModalId?: number } | undefined;
        if (c && typeof c.chatModalId === 'number') return c.chatModalId !== -1;
        return !!s.sdk.getDialog()?.isOpen;
    };
    const startTalk = async (label: string, re: RegExp, done: () => boolean, attempt: number) => {
        if (attempt === 0 && typeof s.sdk.sendTalkToNpc === 'function') {
            const npc = (s.sdk.getState()?.nearbyNpcs ?? []).find((n) => re.test(n.name) && n.reachable !== false);
            if (npc) {
                const sent = await s.sdk.sendTalkToNpc(npc.index);
                if (!sent.success) throw Error(`${label}: dialogue refused`);
                if (await wait(() => liveDialogOpen() || done(), 15)) return;
            }
        }
        const result = await s.bot.talkTo(re);
        if (!result.success) throw Error(`${label}: dialogue refused`);
    };
    const converse = async (patterns: RegExp[], ok: () => boolean, ticks: number) => {
        const end = Math.min(deadline, s.tick() + ticks);
        while (s.tick() < end) {
            guard();
            if (ok()) return true;
            const d = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const options = d.options ?? [];
                const choice = options.find((o) => patterns.some((re) => re.test(o.text)));
                if (options.some((o) => !/click here to continue/i.test(o.text)) && !choice) throw Error('Cook dialogue option unknown');
                const result = choice
                    ? await s.sdk.clickDialogByText(new RegExp('^' + choice.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'))
                    : await s.sdk.sendClickDialog(0);
                if (!result.success) throw Error('Cook dialogue click refused');
            }
            const tick = s.tick();
            await wait(() => s.tick() > tick, 1);
        }
        return ok();
    };
    try {
        await leaveRuneStarter(s, () => ended || dead || s.tick() >= deadline);
        guard();
        if (
            !(await wait(() => {
                const st = s.sdk.getState();
                const p = st?.player;
                return (
                    !!p &&
                    flag(s) !== 'unknown' &&
                    Array.isArray(st?.inventory) &&
                    Array.isArray(st?.equipment) &&
                    equipmentReady(s) &&
                    Number.isSafeInteger(qp(s)) &&
                    s.sdk.getSkillXp('Cooking') !== null
                );
            }, 20))
        ) {
            throw Error('Cook entry unobserved within deadline');
        }
        const p = s.sdk.getState()!.player!;
        life = p.lifeId;
        respawns = p.respawnCount;
        if (!matchesLogin(p.name, name)) throw Error('Cook account identity mismatch');
        const least = questEntryHitpoints(p.maxHp);
        if (p.hp < least || p.isDead) throw Error(`Cook entry needs at least ${least} HP`);
        if (flag(s) === 'complete') throw Error('quest already complete');
        const entry = observeCookJobSnapshot(s, false);
        console.log('QUEST_COOK_JOB_OBSERVED_ENTRY ' + JSON.stringify(entry));
        const held = (id: number) => sum(entry.pack, id) > 0;
        const fromPack = entry.position.x > 3150 && (held(1927) || held(1925)) && (held(1933) || held(1931)) && entry.pack.length <= 26;
        if (routeCheckpoint && (s.lifecycle?.domain !== 'practice' || !fromPack)) throw Error('Cook route checkpoint needs a practice session with both containers in the pack');
        const bankFirst = routeCheckpoint && routeBankFirst;
        if (routeBankFirst && (!routeCheckpoint || routeOnion)) throw Error('Cook bank-first route needs the route checkpoint and no onion');
        const ghostStage = () => questFlags(s.client)?.find((f) => f.name === 'The Restless Ghost')?.state ?? 'unknown';
        if (routeUrhney && (!bankFirst || ghostStage() !== 'started' || sum(entry.pack, GHOST_AMULET) || entry.equipment.some((i) => i.id === GHOST_AMULET))) {
            throw Error('Cook Urhney route needs bank-first, a started Ghost and no amulet');
        }
        const onion = routeCheckpoint && routeOnion;
        const freshBinEmpty = s.lifecycle?.domain === 'practice' && entry.quest === 'not started' && entry.cookingXp === 0;
        const westFirst = routeWestFirst && routeUrhney;
        if (routeWestFirst && !routeUrhney) throw Error('Cook west-first route needs the Urhney route');
        const wearPickaxe = routeWearPickaxe && bankFirst;
        if (routeWearPickaxe && !bankFirst) throw Error('Cook wear-pickaxe route needs bank-first');
        if (wearPickaxe && (sum(entry.pack, BRONZE_PICKAXE) !== 1 || entry.equipment.some((i) => i.id === BRONZE_PICKAXE))) {
            throw Error('Cook wear-pickaxe route needs one bronze pickaxe in the pack');
        }
        const halt = () => ended || dead || s.tick() >= deadline;
        const pack = () => s.sdk.getState()?.inventory ?? [];
        const pickaxeWorn = () => !!s.sdk.getState()?.equipment?.some((i) => i.id === BRONZE_PICKAXE);
        const startWearPickaxe = async () => {
            if (!wearPickaxe || pickaxeWorn()) return;
            const slot = pack().find((i) => i.id === BRONZE_PICKAXE)?.slot;
            if (slot !== undefined && typeof s.direct === 'function') {
                await s.direct({ type: 'useInventoryItem', slot, optionIndex: 2, reason: 'SDK' });
            }
        };
        const ensurePickaxeWorn = async () => {
            if (!wearPickaxe) return;
            for (let attempt = 0; attempt < 3 && !pickaxeWorn(); attempt++) {
                const slot = pack().find((i) => i.id === BRONZE_PICKAXE)?.slot;
                if (slot !== undefined && typeof s.direct === 'function') {
                    await s.direct({ type: 'useInventoryItem', slot, optionIndex: 2, reason: 'SDK' });
                }
                await wait(pickaxeWorn, 3);
            }
            if (!pickaxeWorn() || sum(pack(), BRONZE_PICKAXE) > 0) throw Error('Cook bronze pickaxe not worn');
        };
        const bankKitKeep = (base: ReadonlySet<number>) => {
            if (!wearPickaxe) return base;
            const keep = new Set(base);
            keep.delete(1351);
            return keep;
        };
        let kitBank: { before: CookJobSnapshot['bank']; after: CookJobSnapshot['bank']; generationBefore: number; generationAfter: number } | undefined;
        const pickShears = async () => {
            const toShears = await walkPlanned(s, { x: GROUND_SHEARS.x, z: GROUND_SHEARS.z, tol: 2 }, { deadline, stop: halt });
            guard();
            if (!toShears.ok) throw Error('Cook shears walk: ' + toShears.detail);
            await takeGroundShears(s, halt);
            guard();
        };
        const pickKnife = () => takeLumbridgeKnife(s, async (to) => {
            const near = await walkPlanned(s, to, { deadline, stop: halt });
            guard();
            return near.ok;
        });
        const walkDraynorEastWall = async () => {
            const toSouth = await walkPlanned(s, DRAYNOR_EAST_SOUTH, { deadline, stop: halt });
            guard();
            if (!toSouth.ok || typeof s.direct !== 'function') return false;
            const startHp = s.sdk.getState()?.player?.hp ?? 0;
            const sendNorth = () => s.direct({ type: 'walkTo', x: DRAYNOR_EAST_NORTH.x, z: DRAYNOR_EAST_NORTH.z, running: true, reason: 'SDK' });
            await sendNorth();
            const init = s.sdk.getState()?.player;
            let lastX = init?.worldX, lastZ = init?.worldZ, lastTick = s.tick(), still = 0, resends = 0;
            let hurt = false, drifted = false;
            await wait(() => {
                const cur = s.sdk.getState()?.player;
                if (!cur || cur.level !== 0) return true;
                if (cur.hp < startHp || cur.combat?.inCombat) {
                    hurt = true;
                    return true;
                }
                if (cur.worldX > DRAYNOR_EAST_NORTH.x) {
                    drifted = true;
                    return true;
                }
                if (Math.abs(cur.worldX - DRAYNOR_EAST_NORTH.x) <= 1 && cur.worldZ >= DRAYNOR_EAST_NORTH.z) return true;
                if (s.tick() !== lastTick) {
                    lastTick = s.tick();
                    if (cur.worldX === lastX && cur.worldZ === lastZ) {
                        if (++still >= 2) {
                            if (resends < 1) {
                                resends++;
                                still = 0;
                                void sendNorth();
                            } else {
                                return true;
                            }
                        }
                    } else {
                        still = 0;
                        lastX = cur.worldX;
                        lastZ = cur.worldZ;
                    }
                }
                return false;
            }, 32);
            guard();
            if (hurt || drifted) return false;
            const at = s.sdk.getState()?.player;
            return !!at && at.level === 0 && Math.abs(at.worldX - DRAYNOR_EAST_NORTH.x) <= 1 && at.worldZ >= DRAYNOR_EAST_NORTH.z;
        };
        const bankKit = async (keep: ReadonlySet<number>) => {
            await ensurePickaxeWorn();
            const eastWallOk = westFirst ? await walkDraynorEastWall() : false;
            const toBank = await walkPlanned(s, eastWallOk ? DRAYNOR_BANK_NORTH : questSpec('cook').bank.at(-1)!, { deadline, stop: halt });
            guard();
            if (!toBank.ok) throw Error('Cook kit bank walk: ' + toBank.detail);
            const opened = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success || !(await wait(() => (s.bankObservation?.()?.generation ?? 0) > opened, 12))) throw Error('Cook kit bank unobserved');
            const first = s.bankObservation!()!;
            const kitBefore = first.items.map((i) => ({ id: i.id, count: i.count }));
            await cookJobRuntime.depositPack(s, (item) => keep.has(item.id));
            if (!(await wait(() => pack().every((i) => keep.has(i.id)) && (s.bankObservation?.()?.generation ?? 0) > first.generation, 12))) {
                throw Error('Cook kit deposit unobserved');
            }
            const last = s.bankObservation!()!;
            kitBank = { before: kitBefore, after: last.items.map((i) => ({ id: i.id, count: i.count })), generationBefore: first.generation, generationAfter: last.generation };
            if (typeof s.sdk.sendCloseModal === 'function') {
                if (!(await s.sdk.sendCloseModal()).success) throw Error('Cook kit bank close refused');
            } else if (!(await s.bot.closeBank()).success) {
                throw Error('Cook kit bank close refused');
            }
        };
        const visitUrhney = async () => {
            const toUrhney = await walkPlanned(s, URHNEY_APPROACH, { deadline, stop: halt });
            guard();
            if (!toUrhney.ok) throw Error('Cook Urhney walk: ' + toUrhney.detail);
            const door = s.sdk.getState()?.nearbyLocs.find((l) => l.x === URHNEY_DOOR.x && l.z === URHNEY_DOOR.z && l.optionsWithIndex?.some((o) => /^open$/i.test(o.text)));
            if (door && !(await s.bot.openDoor(door)).success) throw Error('Cook Urhney door refused');
            const amulet = () => sum(pack(), GHOST_AMULET);
            for (let attempt = 0; attempt < 2 && !amulet(); attempt++) {
                guard();
                if (!liveDialogOpen()) await startTalk('Cook Urhney', /^father urhney$/i, () => amulet() > 0, attempt);
                if (attempt === 0 && liveDialogOpen()) {
                    const drain = sendCookTalkPlan(s.client, COOK_URHNEY_PLAN);
                    if (drain > 0 && (await wait(() => amulet() > 0, drain + 2))) break;
                }
                await converse([/father aereck sent me/i, /got a ghost haunting/i], () => amulet() > 0, 60);
            }
            if (!amulet()) throw Error('Cook Urhney amulet unobserved');
            const worn = () => !!s.sdk.getState()?.equipment?.some((i) => i.id === GHOST_AMULET);
            for (let attempt = 0; attempt < 3 && !worn(); attempt++) {
                const slot = pack().find((i) => i.id === GHOST_AMULET)?.slot;
                if (slot !== undefined) await s.direct({ type: 'useInventoryItem', slot, optionIndex: 2, reason: 'SDK' });
                await wait(worn, 3);
            }
            if (!worn() || amulet()) throw Error('Cook Urhney amulet not worn');
            console.log(`MILESTONE cook-urhney ${s.tick()}`);
        };
        // Shear PEN_WOOL woolly sheep in Fred's pen. They regrow 100 ticks after the shear (shear_sheep.rs2), long before
        // the Sheep segment, so that segment finds every pen sheep woolly and shears only the rest.
        const shearAtPen = async () => {
            const toStile = await walkPlanned(s, PEN_STILE_NORTH, { deadline, stop: halt });
            guard();
            if (!toStile.ok) throw Error('Cook pen walk: ' + toStile.detail);
            const stile = s.sdk.getState()?.nearbyLocs.find((l) => l.id === PEN_STILE.id && l.x === PEN_STILE.x && l.z === PEN_STILE.z);
            const op = stile?.optionsWithIndex?.find((o) => /^climb-over$/i.test(o.text))?.opIndex;
            if (!stile || op === undefined || !(await s.sdk.sendInteractLoc(stile.x, stile.z, stile.id, op)).success) throw Error('Cook pen stile refused');
            if (!(await wait(() => inSheepPen(s.sdk.getState()?.player), 10))) throw Error('Cook pen entry unobserved');
            const wool = () => sum(pack(), WOOL);
            const start = wool();
            let misses = 0;
            // As runWool's shear loop (foraging.ts): an escape ends the wait at once and adds a +4 distance penalty for
            // 5 ticks, and two still ticks away from the sheep end it too (a pen tree or bush snags the chase).
            const escapedAt = new Map<number, number>();
            while (wool() - start < PEN_WOOL) {
                guard();
                const shears = pack().find((i) => i.id === GROUND_SHEARS.id);
                if (!shears) throw Error('Cook pen shears missing');
                const remaining = PEN_WOOL - (wool() - start);
                const sheep = pickCookPenSheep(s.sdk.getState()?.nearbyNpcs, escapedAt, s.tick(), remaining);
                if (!sheep) throw Error('Cook pen: no woolly sheep');
                const before = wool();
                const msgs = s.sdk.getState()?.gameMessages ?? [];
                const msgRev = Math.max(0, ...msgs.map((m) => m.observationId ?? 0));
                const msgTick = Math.max(-1, ...msgs.map((m) => m.tick));
                const escaped = () =>
                    (s.sdk.getState()?.gameMessages ?? []).some(
                        (m) => (m.observationId !== undefined ? m.observationId > msgRev : m.tick > msgTick) && /sheep manages to get away|already been shorn/i.test(m.text),
                    );
                await s.sdk.sendUseItemOnNpc(shears.slot, sheep.index);
                const initPlayer = s.sdk.getState()?.player;
                let lastX = initPlayer?.worldX, lastZ = initPlayer?.worldZ, lastTick = s.tick(), still = 0;
                const done = () => {
                    if (wool() > before || escaped()) return true;
                    const cur = (s.sdk.getState()?.nearbyNpcs ?? []).find((n) => n.index === sheep.index && WOOLLY_SHEEP.includes(n.id));
                    if (!cur) return true;
                    if (s.tick() !== lastTick) {
                        lastTick = s.tick();
                        const p = s.sdk.getState()?.player;
                        if (p && cur.distance > 1 && lastX !== undefined && lastZ !== undefined && p.worldX === lastX && p.worldZ === lastZ) {
                            if (++still >= 2) return true;
                        } else still = 0;
                        lastX = p?.worldX;
                        lastZ = p?.worldZ;
                    }
                    return false;
                };
                await wait(done, Math.max(12, sheep.distance * 2 + 4));
                if (wool() > before) {
                    escapedAt.delete(sheep.index);
                    misses = 0;
                } else {
                    if (escaped() || still >= 2) escapedAt.set(sheep.index, s.tick());
                    if (++misses > 20) throw Error('Cook pen shearing made no progress');
                }
            }
            console.log(`MILESTONE cook-pen ${s.tick()} wool=${wool() - start}`);
        };
        if (wearPickaxe) await startWearPickaxe();
        const tookKnife = takesLumbridgeKnife(routeKnife && fromPack && !routeCheckpoint, entry.position, entry.pack, entry.equipment) && (await pickKnife());
        if (westFirst) {
            await visitUrhney();
            await bankKit(bankKitKeep(WEST_FIRST_KEEP));
            await pickShears();
        }
        gather = await cookJobRuntime.gatherQuestItems(s, 'cook', null, deadline - s.tick(), {
            fromPack,
            stayAtFarm: (bankFirst || onion) && !westFirst,
            freshBinEmpty,
            ...(westFirst ? { westFirst: { afterFlour: shearAtPen } } : {}),
            stop: () => ended || dead,
            onBank: (bank) => {
                before = { ...entry, bank: bank.items.map((i) => ({ id: i.id, count: i.count })), bankGeneration: bank.generation };
                for (const [product, container] of [
                    [1927, 1925],
                    [1933, 1931],
                ]) {
                    if (!assets(before, product!) && !assets(before, container!)) throw Error(`missing container ${container}`);
                }
                console.log('QUEST_COOK_JOB_ENTRY ' + JSON.stringify(before));
            },
        });
        if (!gather.ok || (!fromPack && !before)) throw Error('Cook gather did not complete');
        if (bankFirst) {
            if (!westFirst) {
                await pickShears();
                await bankKit(bankKitKeep(BANK_FIRST_KEEP));
                if (routeUrhney) await visitUrhney();
            }
            // completeCook walks the last tiles and opens the kitchen door from this approach tile.
            const toCastle = await walkPlanned(s, { x: 3207, z: 3218, tol: 1 }, { deadline, stop: halt });
            guard();
            if (!toCastle.ok) throw Error('Cook castle walk: ' + toCastle.detail);
        } else if (onion) {
            const field = await walkPlanned(s, FRED_ONIONS_WEST, { deadline, stop: halt });
            guard();
            if (!field.ok) throw Error('Cook onion field: ' + field.detail);
            const held = sum(s.sdk.getState()?.inventory ?? [], 1957);
            const loc = s.sdk.findNearbyLoc(/^onion$/i);
            if (!loc) throw Error('Cook onion missing');
            if (typeof s.sdk.sendInteractLoc === 'function') {
                const sent = await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, 2);
                if (!sent.success) await s.bot.interactLoc(loc, 2);
            } else {
                await s.bot.interactLoc(loc, 2);
            }
            if (!(await wait(() => sum(s.sdk.getState()?.inventory ?? [], 1957) === held + 1, 12))) throw Error('Cook onion pick unobserved');
            // Every tile within tol:2 of 3208,3214 lies inside the kitchen (3205..3212, 3212..3216), so completeCook talks directly.
            const toKitchen = await walkPlanned(s, { x: 3208, z: 3214, tol: 2 }, { deadline, stop: halt });
            guard();
            if (!toKitchen.ok) throw Error('Cook kitchen walk: ' + toKitchen.detail);
        }
        const pos = () => s.sdk.getState()!.player!;
        quest = await completeCook({
            pos,
            lvl: () => pos().level,
            near: (x: number, z: number, r: number) => Math.max(Math.abs(pos().worldX - x), Math.abs(pos().worldZ - z)) <= r,
            cnt: (id: number) => sum(s.sdk.getState()?.inventory ?? [], id),
            questState: () => flag(s),
            packReady: () => Array.isArray(s.sdk.getState()?.inventory),
            waitUntil: wait,
            walk,
            dialogOpen,
            converse,
            milestone: (step: string) => console.log(`MILESTONE cook-${step} ${s.tick()}`),
            openDoor: async (_label: string, x: number, z: number) => {
                guard();
                const door = s.sdk.getState()?.nearbyLocs.find((l) => l.x === x && l.z === z && l.optionsWithIndex?.some((o) => /^open$/i.test(o.text)));
                if (door) {
                    const result = await s.bot.openDoor(door);
                    if (!result.success) throw Error('Cook door refused');
                }
                guard();
            },
            talk: async (label: string, re: RegExp, patterns: RegExp[], ok: () => boolean, _home: any, ticks = 60, stopOpen = false, plan?: readonly CookPlanToken[]) => {
                const done = () => ok() && (stopOpen || !dialogOpen());
                for (let attempt = 0; attempt < 2; attempt++) {
                    guard();
                    if (done()) return;
                    if (!liveDialogOpen()) await startTalk(label, re, done, attempt);
                    if (done()) return;
                    if (attempt === 0 && plan?.length && liveDialogOpen()) {
                        const drain = sendCookTalkPlan(s.client, plan);
                        if (drain > 0 && (await wait(done, drain + 2))) return;
                    }
                    if (await converse(patterns, done, ticks)) return;
                }
                throw Error(`${label}: effect unobserved`);
            },
        });
        guard();
        const endKitchen = cookEndsAtKitchen({ routeEndKitchen, fromPack, kitBank: !!kitBank, bankEntry: !!before });
        if (endKitchen) console.log('QUEST_COOK_JOB_END ' + JSON.stringify({ at: 'kitchen', tick: s.tick() }));
        if (!kitBank && !endKitchen) {
            const retained = await walkPlanned(s, questSpec('cook').bank.at(-1)!, { deadline, stop: halt });
            guard();
            if (!retained.ok) throw Error('Cook retained stock: ' + retained.detail);
        }
        if (kitBank) {
            before = { ...entry, bank: kitBank.before, bankGeneration: kitBank.generationBefore };
            after = { ...observeCookJobSnapshot(s, false), bank: kitBank.after, bankGeneration: kitBank.generationAfter };
            checks = cookJobChecks(
                before,
                after,
                true,
                [GROUND_SHEARS.id, ...(westFirst ? Array<number>(PEN_WOOL).fill(WOOL) : [])],
                routeUrhney ? [GHOST_AMULET] : [],
                westFirst ? STARTER_FOOD : [],
                wearPickaxe ? [BRONZE_PICKAXE] : [],
            );
        } else if (routeCheckpoint || endKitchen) {
            before = { ...entry, bank: [], bankGeneration: 0 };
            after = { ...observeCookJobSnapshot(s, false), bank: [], bankGeneration: 0 };
            checks = cookJobChecks(before, after, false, [...(onion ? [1957] : []), ...(tookKnife ? [LUMBRIDGE_KNIFE.id] : [])]);
        } else {
            const generation = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success || !(await wait(() => (s.bankObservation?.()?.generation ?? 0) > generation, 12))) {
                throw Error('Cook final bank unobserved');
            }
            after = observeCookJobSnapshot(s);
            if (!before) {
                before = { ...entry, bank: [], bankGeneration: -1 };
                checks = cookJobChecks(before, { ...after, bank: [] });
            } else {
                checks = cookJobChecks(before, after);
            }
            if (!(await s.bot.closeBank()).success) throw Error('Cook final bank close refused');
        }
        guard();
        if (!Object.values(checks).every(Boolean)) throw Error('Cook final checks failed');
        detail = 'Cook complete; observed QP, Cooking XP, input costs and retained assets';
        workOk = true;
    } catch (error) {
        detail = String(error);
    } finally {
        off();
    }
    let logout = false;
    const settled = existingSession
        ? true
        : await settle([s], workOk, detail, {
              log: (line) => {
                  console.log(line);
                  if (line === 'LOGOUT logged-out') logout = true;
              },
          });
    return {
        ok: Boolean(workOk && settled && (existingSession ? true : logout) && gather?.ok === true && quest?.ok === true && !!checks && Object.values(checks).every(Boolean)),
        account: name,
        gather,
        quest,
        checks,
        before,
        after,
        logout,
        detail,
        ticks: cap - (deadline - s.tick()),
    };
}

// Betty asks 3 to HETTY_EYE_MAX for the eye, by her shelf, and Wydin 1 for the beef. Only missing inputs may be bought.
export function hettyJobChecks(
    before: CookJobSnapshot,
    after: CookJobSnapshot,
    purchases: { id: number; coins: number }[],
    travel: HettyTravelDebit[] = [],
    requireBank = true,
    casts: readonly CastDebit[] = [],
) {
    before = rearmed(before, after);
    const ids = new Set([...holdings(before), ...holdings(after)].map((i) => i.id));
    const owned = (id: number) => assets(before, id);
    const left = (id: number) => assets(after, id);
    const eye = owned(221) ? 0 : 1;
    const meat = [2146, 2142, 2132].every((id) => !owned(id)) ? 1 : 0;
    const selected = owned(2146) ? 2146 : owned(2142) ? 2142 : owned(2132) ? 2132 : 0;
    const debit = purchases.reduce((n, p) => n + p.coins, 0);
    const cast = (id: number) => casts.reduce((n, c) => n + (c.runes[id] ?? 0), 0);
    return {
        entry: before.quest === 'not started' || before.quest === 'started',
        identity: before.account.toLowerCase() === after.account.toLowerCase(),
        quest: after.quest === 'complete',
        questPoints: after.qp === before.qp + 1,
        reward: after.magicXp !== undefined && before.magicXp !== undefined && after.magicXp - before.magicXp - casts.reduce((n, c) => n + c.magicXp, 0) === 8125,
        purchases:
            purchases.length === eye + meat &&
            purchases.filter((p) => p.id === 221 && p.coins >= 1 && p.coins <= HETTY_EYE_MAX).length === eye &&
            purchases.filter((p) => p.id === 2132 && p.coins === 1).length === meat,
        travel: hettyTravelChecks(travel) && debit <= HETTY_EYE_MAX + 1 && travel.reduce((n, d) => n + d.coins, 0) <= 60,
        coins: left(995) === owned(995) - debit - travel.reduce((n, d) => n + d.coins, 0),
        ingredients:
            [1957, 221, 300].every((id) => left(id) === Math.max(0, owned(id) - 1)) &&
            [2146, 2142, 2132].every((id) => left(id) === owned(id) - (selected === id ? 1 : 0)),
        assets: [...ids].filter((id) => ![995, 1957, 221, 300, 2146, 2142, 2132].includes(id)).every((id) => owned(id) - cast(id) === left(id)),
        equipment: sameWorn(before, after),
        alive: after.hp > 0 && after.lifeId === before.lifeId && after.respawns === before.respawns,
        ...(requireBank ? { bank: after.bankGeneration > before.bankGeneration } : {}),
    };
}

// The drink after an earlier hand-in: it takes no item and no coin.
export function hettyDrinkChecks(before: CookJobSnapshot, after: CookJobSnapshot) {
    const ids = new Set([...holdings(before), ...holdings(after)].map((i) => i.id));
    return {
        entry: before.quest === 'started',
        identity: before.account.toLowerCase() === after.account.toLowerCase(),
        quest: after.quest === 'complete',
        questPoints: after.qp === before.qp + 1,
        reward: after.magicXp !== undefined && before.magicXp !== undefined && after.magicXp - before.magicXp === 8125,
        assets: [...ids].every((id) => assets(before, id) === assets(after, id)),
        alive: after.hp > 0 && after.lifeId === before.lifeId && after.respawns === before.respawns,
    };
}

// routeCheckpoint ends a practice route segment at Hetty's house: the strict Ironman route goes on to Rimmington,
// the Hobgoblin Peninsula and Falador after Witch's Potion, so the walk back to Draynor is not on the route.
// skipBankIfReady lets a route checkpoint skip Draynor bank when the tool, onion, shop coins and free slots fit.
export async function runQuestHettyJob(
    name: string,
    cap: number,
    existingSession?: Session,
    routeCheckpoint: boolean | 'carry-pickaxe' = false,
    skipBankIfReady = process.env.HETTY_ROUTE_SKIP_BANK === '1',
) {
    parseCookJobArgs([name, 'hetty'], String(cap));
    const carryPickaxe = routeCheckpoint === 'carry-pickaxe';
    const allowFromPack = Boolean(routeCheckpoint) && skipBankIfReady;
    const pickaxeCarried = (packItems: readonly Item[], equipmentItems: readonly Item[]) =>
        sum(packItems, BRONZE_PICKAXE) + sum(equipmentItems, BRONZE_PICKAXE);
    const completeHetty = await cookJobRuntime.completeHetty();
    const leaveRuneStarter = await cookJobRuntime.leaveRuneStarter();
    const s = existingSession ?? (await openBot(name));
    const deadline = s.tick() + cap;
    holdSessionEater(s.sdk);
    const workDeadline = deadline - Math.min(64, cap - 1);
    let before: CookJobSnapshot | undefined;
    let after: CookJobSnapshot | undefined;
    let gather: Awaited<ReturnType<typeof gatherQuestItems>> | undefined;
    let quest: Awaited<ReturnType<typeof completeHetty>> | undefined;
    const casts: CastDebit[] = [];
    let checks: ReturnType<typeof hettyJobChecks> | ReturnType<typeof hettyDrinkChecks> | undefined;
    let detail = '';
    let workOk = false;
    let ended = false;
    let life: number | undefined;
    let respawns: number | undefined;
    void s.ended.then(() => {
        ended = true;
    });
    const unsafe = () => {
        const p = s.sdk.getState()?.player;
        return ended || (!!p && (p.isDead || (life !== undefined && p.lifeId !== life) || (respawns !== undefined && p.respawnCount !== respawns)));
    };
    const stopped = () => unsafe() || s.tick() >= workDeadline;
    // The bank changes only while it is open, and the session observes it only while it is open. The route
    // checkpoint keeps the last observation from the gather's bank visit in place of a final bank visit.
    let lastBank: { generation: number; items: Item[] } | undefined;
    const offBank = routeCheckpoint
        ? s.onTick(() => {
              const b = s.bankObservation?.();
              if (b) lastBank = { generation: b.generation, items: b.items.map((i) => ({ id: i.id, count: i.count })) };
          })
        : () => {};
    const guard = () => {
        if (ended) throw Error('Hetty job session ended');
        if (unsafe()) throw Error('Hetty job death');
        if (s.tick() >= workDeadline) throw Error('Hetty job deadline');
    };
    const observe = async (pred: () => boolean, ticks: number) => {
        guard();
        const reached = await waitUntil(s, () => {
            guard();
            return pred();
        }, { timeoutTicks: Math.max(1, Math.min(ticks, workDeadline - s.tick())) });
        guard();
        if (!reached) throw Error('Hetty effect unobserved');
    };
    try {
        await observe(() => !!s.sdk.getState()?.player, 20);
        const start = s.sdk.getState()!.player!;
        life = start.lifeId;
        respawns = start.respawnCount;
        if (!matchesLogin(start.name, name)) throw Error('Hetty identity mismatch');
        await leaveRuneStarter(s, stopped);
        guard();
        await leaveMorytaniaFirst(s);
        guard();
        await observe(() => {
            try {
                observeCookJobSnapshot(s, false, 'hetty');
                return true;
            } catch {
                return false;
            }
        }, 20);
        const entry = observeCookJobSnapshot(s, false, 'hetty');
        life = entry.lifeId;
        respawns = entry.respawns;
        if (!matchesLogin(entry.account, name)) throw Error('Hetty identity mismatch');
        const least = questEntryHitpoints(s.sdk.getState()?.player?.maxHp);
        if (entry.hp < least) throw Error(`Hetty entry needs at least ${least} HP`);
        if (entry.quest === 'complete') throw Error('quest already complete');
        if (routeCheckpoint && s.lifecycle?.domain !== 'practice') throw Error('Hetty route checkpoint needs a practice session');
        // The pickaxe is in the pack (strict route), worn in righthand (guide route) or in the bank; the gather and
        // exit checks below require exactly one on the player (pack or equipment).
        if (carryPickaxe && pickaxeCarried(entry.pack, entry.equipment) > 1) throw Error('Hetty carry checkpoint needs at most one bronze pickaxe in the entry pack');
        console.log('QUEST_HETTY_OBSERVED_ENTRY ' + JSON.stringify(entry));
        // A run that stopped between the hand-in and the cauldron needs no ingredients: it drinks, and buys nothing.
        const short = [1957, 221, 2146].some((id) => sum(entry.pack, id) < 1);
        const potionWaits = short && entry.quest === 'started' && await readQuestJournalStage(
            { s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, 'hetty', /Witch's Potion/i, hettyPotionWaits);
        guard();
        if (potionWaits) before = { ...entry, bank: [], bankGeneration: 0 };
        gather = potionWaits ? { ok: true, ticks: 0, pack: entry.pack } : await cookJobRuntime.gatherQuestItems(s, 'hetty', null, workDeadline - s.tick(), {
            stop: stopped,
            onCast: (debit) => casts.push(debit),
            fromPack: allowFromPack,
            retainPackId: carryPickaxe ? BRONZE_PICKAXE : undefined,
            onBank: (bank) => {
                before = { ...entry, bank: bank.items.map((i) => ({ id: i.id, count: i.count })), bankGeneration: bank.generation };
                console.log('QUEST_HETTY_ENTRY ' + JSON.stringify(before));
            },
        });
        guard();
        const skippedBank = allowFromPack && !before;
        if (!gather.ok || (!skippedBank && !before)) throw Error('Hetty gather incomplete');
        if (carryPickaxe && pickaxeCarried(gather.pack, s.sdk.getState()?.equipment ?? []) !== 1) throw Error('Hetty gather did not retain the bronze pickaxe');
        const walk = await walkPlanned(s, { x: 2968, z: 3206, tol: 1 }, { deadline: workDeadline, stop: stopped });
        guard();
        if (!walk.ok) throw Error('Hetty approach: ' + walk.detail);
        quest = await completeHetty(s, workDeadline - s.tick(), stopped);
        guard();
        if (potionWaits) {
            after = { ...observeCookJobSnapshot(s, false, 'hetty'), bank: [], bankGeneration: 0 };
            checks = hettyDrinkChecks(before!, after);
        } else if (routeCheckpoint) {
            if (skippedBank) {
                before = { ...entry, bank: [], bankGeneration: 0 };
                after = { ...observeCookJobSnapshot(s, false, 'hetty'), bank: [], bankGeneration: 0 };
            } else {
                if (!lastBank || lastBank.generation < before!.bankGeneration) throw Error('Hetty route checkpoint: gather bank observation missing');
                after = { ...observeCookJobSnapshot(s, false, 'hetty'), bank: lastBank.items, bankGeneration: lastBank.generation };
            }
            if (carryPickaxe && pickaxeCarried(after.pack, after.equipment) !== 1) throw Error('Hetty checkpoint did not retain the bronze pickaxe');
            checks = hettyJobChecks(before!, after, gather.purchases ?? [], gather.travel ?? [], false, casts);
        } else {
            const back = await walkPlanned(s, { x: 3092, z: 3243, tol: 1 }, { deadline: workDeadline, stop: stopped });
            guard();
            if (!back.ok) throw Error('Hetty retained stock: ' + back.detail);
            const generation = s.bankObservation?.()?.generation ?? 0;
            if (!(await s.bot.openBank()).success) throw Error('Hetty final bank refused');
            await observe(() => (s.bankObservation?.()?.generation ?? 0) > generation, 12);
            after = observeCookJobSnapshot(s, true, 'hetty');
            checks = hettyJobChecks(before!, after, gather.purchases ?? [], gather.travel ?? [], true, casts);
            if (!(await s.bot.closeBank()).success) throw Error('Hetty final bank close refused');
        }
        guard();
        if (!Object.values(checks).every(Boolean)) throw Error('Hetty final checks failed');
        workOk = true;
        detail = 'Hetty complete; QP+1, Magic+8125, costs, assets and life observed';
    } catch (error) {
        detail = String(error);
        const p = s.sdk.getState()?.player;
        if (!unsafe() && p?.combat?.inCombat && p.level === 0 && p.worldX >= 2953 && p.worldX <= 2960 && p.worldZ >= 3201 && p.worldZ <= 3206) {
            try {
                const retreat = await walkPath(
                    await sessionWalker(s),
                    [
                        { x: 2956, z: 3206, tol: 0 },
                        { x: 2956, z: 3214, tol: 1 },
                    ],
                    { maxTicks: Math.max(1, Math.min(32, deadline - s.tick())), stop: () => unsafe() || s.tick() >= deadline },
                );
                if (!retreat.ok) throw Error('retreat: ' + retreat.detail);
                const quiet = await waitUntil(s, () => unsafe() || s.sdk.getState()?.player?.combat?.inCombat === false, {
                    timeoutTicks: Math.max(1, Math.min(32, deadline - s.tick())),
                });
                if (!quiet || unsafe()) throw Error('combat exit unobserved');
            } catch (recovery) {
                detail += '; Hetty recovery: ' + String(recovery);
            }
        }
    }
    offBank();
    let logout = false;
    const settled = existingSession
        ? true
        : await settle([s], workOk, detail, {
              log: (line) => {
                  console.log(line);
                  if (line === 'LOGOUT logged-out') logout = true;
                  if (/^WARN .*?(?:logout|session close)/.test(line)) logout = false;
              },
          });
    return {
        ok: !!(workOk && settled && (existingSession ? true : logout) && gather?.ok && quest?.ok),
        account: name,
        questKey: 'hetty',
        gather,
        quest,
        checks,
        before,
        after,
        logout,
        detail,
        ticks: cap - (deadline - s.tick()),
    };
}
