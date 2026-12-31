// Runecraft with no bank: Wizard Cromperty in East Ardougne sends the crafter to the essence mine, Falador Teleport leaves
// the mine beside the Air and Body ruins, and Ardougne Teleport leaves the altar beside the wizard. The server refuses
// neither teleport there (teleport.rs2 pre_tele_checks), and the wizard asks only for Rune Mysteries (wizard_cromperty.rs2).
import { directLocRouted } from '../../../core/src/bank-trip';
import { accountOf as defaultAccountOf, getWorld as defaultGetWorld, sessionDied } from '../../../core/src/bot';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { castUntilLanded } from '../../../core/src/teleport-cast';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { goTo } from '../../../core/src/walk';
import type { Tile } from '../../../core/src/world';
import { xpForLevel } from '../../../core/src/xp-curve';
import { ESSENCE_ROCKS, essenceMineWalkable, essenceRockFootprintDist, mineEssenceBatch } from '../gather/mining';
import { isStopFilePresent } from '../stop';
import { ALL_ALTARS_BY_NAME, ESSENCE, insideRuneAltar, ruinTarget, runeAltarStaging, type RuneAltar } from './altars';
import { dispatchRuneEntry, selectRuinApproachTile } from './bank-craft';
import type { RunecraftExternalDeps } from './types';

const AIR_RUNE = 556, WATER_RUNE = 555, LAW_RUNE = 563;
/** Falador Teleport: 3 air, 1 water, 1 law. Ardougne Teleport: 2 water, 2 law (magic_spells.dbrow). */
export const LOOP_TRIP_RUNES: Readonly<Record<number, number>> = { [LAW_RUNE]: 3, [AIR_RUNE]: 3, [WATER_RUNE]: 3 };
export const WATER_STAFF = 1383;
/** The runes of a trip that the pack holds. A worn staff of water pays its water runes, and the pickaxe takes their slot. */
export function tripRunes(water: boolean): Readonly<Record<number, number>> {
    return water ? { [LAW_RUNE]: 3, [AIR_RUNE]: 3 } : LOOP_TRIP_RUNES;
}
export const wearsWaterStaff = (s: Session): boolean => s.sdk.getEquipment().some(e => e.id === WATER_STAFF);
const CROMPERTY = { id: 844, tile: { x: 2683, z: 3326, level: 0 } as Tile };
const ESSENCE_ROCK = 2491;
export const FALADOR = { spell: 'magic:falador_teleport', x: 2965, z: 3378 };
const ARDOUGNE = { spell: 'magic:ardougne_teleport', x: 2661, z: 3301 };
const ARDOUGNE_LAWS = 2;
/** A lost wizard click is sent again after this many ticks: an answered one lands in the mine after 6. */
const WIZARD_RETRY_TICKS = 8;

export const inEssenceMine = (p: { worldX: number; worldZ: number } | null | undefined): boolean =>
    !!p && p.worldX >= 2880 && p.worldX <= 2943 && p.worldZ >= 4800 && p.worldZ <= 4863;

/** The altar of the next trip: Body from Runecraft 20, Air below it. */
export const loopAltar = (level: number): RuneAltar => ALL_ALTARS_BY_NAME.get(level >= 20 ? 'body' : 'air')!;

/** Essence of one trip: four slots hold the talisman, the law and air runes, and the water runes or the pickaxe. */
const TRIP_ESSENCE = 24, BODY_XP = 187.5, LAW_XP = 237.5, LAW_LEVEL = 54;
/** Laws that the loop still spends from `xp` to `goal`. */
export const loopLaws = (xp: number, goal: number): number => LOOP_TRIP_RUNES[LAW_RUNE]! * Math.ceil(Math.max(0, goal - xp) / (TRIP_ESSENCE * BODY_XP));
/**
 * The essence to craft at the Law altar so that the loop never buys a law. The bank route takes 25 essence a trip and spends
 * one law on Falador Teleport, for 237.5 XP and 0.96 law an essence at about 21 XP a tick, against 26 for the loop. Below
 * Runecraft 54 the altar refuses, so 0. `keep` laws stay for later work: one costs about 2 ticks here and 240 coins in a shop.
 * At the goal the XP is worth nothing, and the essence gives the laws alone.
 */
export function lawBatchEssence(xp: number, laws: number, goal = xpForLevel(99), keep = 0): number {
    if (xp < xpForLevel(LAW_LEVEL) || laws >= loopLaws(xp, goal) + keep) return 0;
    const perXp = xp >= goal ? 0 : LOOP_TRIP_RUNES[LAW_RUNE]! / (TRIP_ESSENCE * BODY_XP);
    // The way to the altar bank and the way back to the wizard take three laws, and the last trip is a whole one.
    return 25 * Math.ceil((Math.max(0, goal - xp) * perXp + 2 * LOOP_TRIP_RUNES[LAW_RUNE]! + keep - laws) / (24 / 25 + LAW_XP * perXp) / 25);
}

/** A batch before the laws end pays from this essence count: its one way to the altar bank and back costs about 150 ticks. */
const TOP_UP_ESSENCE = 75;
/** Where a law batch gets its talisman. A death can take it, and after Troll Stronghold Dunstan gives another one free of
 *  charge (quests/quest_death/scripts/death_smithy.rs2:108). */
export const lawTalismanSource = (owned: number, trollDone: boolean): 'bank' | 'dunstan' | 'none' => (owned > 0 ? 'bank' : trollDone ? 'dunstan' : 'none');

/** True when a loop above Runecraft 54 has laws for its trips but not the `keep` laws of the rows after it. */
export const lawTopUp = (xp: number, laws: number, keep: number, goal = xpForLevel(99)): boolean =>
    keep > 0 && xp < goal && lawBatchEssence(xp, laws, goal, keep) >= TOP_UP_ESSENCE;

/** With too few laws below Runecraft 54: the essence to craft at the loop's own altar, from a bank, until 20 or 54. */
export function lowBatchEssence(xp: number): number {
    const body = xp >= xpForLevel(20);
    return Math.max(0, Math.ceil((xpForLevel(body ? LAW_LEVEL : 20) - xp) / (body ? BODY_XP : 125)));
}

/** The essence of the batches that follow the low batch from `xp`: one stay at the essence bank mines for all of them. */
export function laterBatchEssence(xp: number, keep: number, goal = xpForLevel(99)): number {
    if (xp >= xpForLevel(LAW_LEVEL)) return 0;
    return (xp < xpForLevel(20) ? lowBatchEssence(xpForLevel(20)) : 0) + lawBatchEssence(xpForLevel(LAW_LEVEL), 0, goal, keep);
}

/** With no Law altar: the essence for the Body altar from `xp` to the goal, and below Runecraft 20 also that of the Air altar. */
export function bodyBatchEssence(xp: number, goal = xpForLevel(99)): number {
    const from = Math.max(xp, xpForLevel(20));
    return (xp < xpForLevel(20) ? lowBatchEssence(xp) : 0) + Math.max(0, Math.ceil((goal - from) / BODY_XP));
}

/** The essence for the Air altar that gives the air runes of every trip up to `goal`. */
export function airBatchEssence(xp: number, level: number, held: number, goal = xpForLevel(99)): number {
    const trips = loopLaws(xp, goal) / LOOP_TRIP_RUNES[LAW_RUNE]!;
    // Two more casts: the way to the altar bank and the way back.
    return Math.max(0, Math.ceil((LOOP_TRIP_RUNES[AIR_RUNE]! * (trips + 2) - held) / (Math.floor(level / 11) + 1)));
}

/** Whether the loop can drop its air talisman: the body altar gives the levels, and no air batch has to come. */
export const airTalismanSpent = (xp: number, level: number, airs: number, goal = xpForLevel(99)): boolean =>
    level >= 20 && airBatchEssence(xp, level, airs, goal) === 0;

export interface TeleportLoopOptions {
    cap: number;
    maxTrips?: number;
    /** The XP that ends the loop, when something after it gives the rest of the target level. */
    goalXp?: number;
    stop?: () => boolean;
    deps?: Pick<RunecraftExternalDeps, 'getWorld' | 'accountOf'>;
}
export interface TeleportLoopResult { ok: boolean; level: number; xp: number; trips: number; essence: number; ticks: number; failure?: string }

/** Casts from the pack, up to three times. True when the player stands at the landing. */
export async function castTeleport(s: Session, to: { spell: string; x: number; z: number }, stop: () => boolean): Promise<boolean> {
    const near = () => {
        const p = s.sdk.getState()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 12;
    };
    return castUntilLanded(s, to.spell, near, stop);
}

/** Trips until Runecraft `target`, from a pack that holds the talisman and the runes, with the pickaxe or a staff of water
 *  (and the pickaxe in the pack) worn. It ends with failure `no teleport runes` when the pack cannot pay the next trip. */
export async function runTeleportLoop(s: Session, target: number, o: TeleportLoopOptions): Promise<TeleportLoopResult> {
    const start = s.tick(), life = s.sdk.getState()?.player, goal = o.goalXp ?? xpForLevel(target);
    const getWorld = o.deps?.getWorld ?? defaultGetWorld, accountOf = o.deps?.accountOf ?? defaultAccountOf;
    let ended = false;
    void s.ended.then(() => { ended = true; });
    const st = () => s.sdk.getState();
    const pos = () => st()?.player;
    const inv = () => s.sdk.getInventory();
    const count = (id: number) => countById(inv(), id);
    const level = () => s.sdk.getSkill('Runecraft')?.baseLevel ?? 1;
    const xp = () => s.sdk.getSkillXp('Runecraft') ?? 0;
    const stopReason = () => (sessionDied(life, pos()) ? 'died' : ended ? 'session-ended' : o.stop?.() ? 'operator'
        : isStopFilePresent(s.name) ? 'stop-file' : s.tick() - start >= o.cap ? 'tick-cap' : undefined);
    const stop = () => stopReason() !== undefined;
    const check = (stage: string) => { const why = stopReason(); if (why) throw Error(`stopped at ${stage}: ${why}`); };
    const startXp = xp();
    let trips = 0, essence = 0, busyUntil = 0;

    const walkUntil = async (to: Tile, ready: () => boolean) => {
        if (ready()) return;
        const ac = new AbortController();
        const off = s.onTick(() => { if (stop() || ready()) ac.abort(); });
        try {
            const walked = await goTo(s, await getWorld(), to, accountOf(s), { signal: ac.signal });
            if (!walked.ok && !ready()) { check('walk'); throw Error(`no walk to ${to.x},${to.z}: ${walked.detail ?? walked.reason}`); }
        } finally { off(); }
    };
    const teleport = async (to: typeof FALADOR) => {
        if (s.tick() < busyUntil) await waitTicks(s, busyUntil - s.tick());
        if (to === ARDOUGNE) await dropWaste();
        const landed = await castTeleport(s, to, stop);
        check('teleport');
        if (!landed) throw Error(`${to.spell} did not land`);
    };
    const wizard = () => (st()?.nearbyNpcs ?? []).find(n => n.id === CROMPERTY.id && n.reachable !== false);
    const enterMine = async () => {
        for (let attempt = 0; attempt < 4 && !inEssenceMine(pos()); attempt++) {
            check('wizard');
            if (!wizard()) await walkUntil(CROMPERTY.tile, () => !!wizard());
            const npc = wizard();
            if (!npc) { await waitTicks(s, 1); continue; }
            const op = npc.optionsWithIndex.find(x => /teleport/i.test(x.text))?.opIndex ?? 3;
            const reply = await s.sdk.sendInteractNpc(npc.index, op);
            if (!reply.success || !directLocRouted(reply)) { await walkUntil(CROMPERTY.tile, () => false); continue; }
            await waitUntil(s, () => stop() || inEssenceMine(pos()), { timeoutTicks: WIZARD_RETRY_TICKS + (npc.distance ?? 0) });
        }
        check('wizard');
        if (!inEssenceMine(pos())) throw Error('Wizard Cromperty did not teleport');
    };
    const mine = async () => {
        const p = pos()!;
        const rock = [...ESSENCE_ROCKS].sort((a, b) => essenceRockFootprintDist(a, p) - essenceRockFootprintDist(b, p))[0]!;
        await mineEssenceBatch(s, {
            count: () => count(ESSENCE),
            full: () => inv().length >= 28,
            stop,
            busy: () => false,
            click: () => s.sdk.sendInteractLoc(rock.x, rock.z, ESSENCE_ROCK, 1),
            gain: n => { essence += n; },
            runeRock: rock,
            walkable: essenceMineWalkable,
        });
        check('mine');
    };
    const enterAltar = async (a: RuneAltar) => {
        const { at, q } = ruinTarget(a);
        const ruin = () => st()?.nearbyLocs.find(l => l.id === q.id && l.x === at.x && l.z === at.z && l.distance <= 14 && l.reachable !== false);
        const useTalisman = async () => {
            const talisman = inv().find(i => i.id === a.talisman);
            if (!talisman) throw Error(`no ${a.name} talisman in the pack`);
            const reply = await s.sdk.sendUseItemOnLoc(talisman.slot, at.x, at.z, q.id);
            return { success: reply.success && directLocRouted(reply) };
        };
        for (const to of [selectRuinApproachTile(a, pos()), runeAltarStaging(a)]) {
            await walkUntil(to, () => !!ruin());
            check('ruins');
            const entry = await dispatchRuneEntry(s, { stop, entered: () => insideRuneAltar(a, pos()), dispatch: useTalisman, timeoutTicks: 22 });
            check('ruins');
            if (entry.entered) return;
        }
        throw Error(`${a.name} altar entry failed`);
    };
    const craft = async (a: RuneAltar) => {
        const before = xp(), held = count(ESSENCE);
        const altar = () => s.sdk.findNearbyLoc(/^altar$/i, { withOption: /craft/i });
        if (!altar()) await waitUntil(s, () => stop() || !!altar(), { timeoutTicks: 5 });
        for (let attempt = 0; attempt < 3 && count(ESSENCE) > 0; attempt++) {
            check('altar');
            const loc = altar();
            if (!loc) throw Error(`${a.name} altar not seen`);
            await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, loc.optionsWithIndex?.find(x => /craft/i.test(x.text))?.opIndex ?? 1);
            await waitUntil(s, () => stop() || count(ESSENCE) === 0, { timeoutTicks: 20 });
        }
        check('altar');
        // The altar takes the essence and then holds the player for p_delay(3) (runecraft.rs2).
        busyUntil = s.tick() + 4;
        if (count(ESSENCE) > 0 || xp() <= before) throw Error(`${a.name} altar left ${count(ESSENCE)} of ${held} essence`);
    };
    /** Body runes and a spent air talisman take slots of the next essence load. */
    const dropWaste = async () => {
        // Up to the target level and not to `goal`: the lamps that shorten the loop can fail, and then an air batch pays the rest.
        const spent = airTalismanSpent(xp(), level(), count(AIR_RUNE), xpForLevel(target));
        const waste = inv().filter(i => i.id === loopAltar(20).rune || (spent && i.id === loopAltar(1).talisman));
        for (const i of waste) await s.sdk.sendDropItem(i.slot);
    };

    const done = (failure?: string): TeleportLoopResult => ({
        ok: !failure, level: level(), xp: xp() - startXp, trips, essence, ticks: s.tick() - start, ...(failure ? { failure } : {}),
    });
    try {
        while (xp() < goal && trips < (o.maxTrips ?? Infinity)) {
            check('trip');
            const at = s.tick(), a = loopAltar(level());
            if (!insideRuneAltar(a, pos())) {
                if (count(ESSENCE) === 0 || inEssenceMine(pos())) {
                    if (Object.entries(tripRunes(wearsWaterStaff(s))).some(([id, n]) => count(Number(id)) < n)) return done('no teleport runes');
                    if (!inEssenceMine(pos())) {
                        const p = pos()!;
                        if (Math.max(Math.abs(p.worldX - CROMPERTY.tile.x), Math.abs(p.worldZ - CROMPERTY.tile.z)) > 80 && count(LAW_RUNE) >= 5) await teleport(ARDOUGNE);
                        await enterMine();
                    }
                    if (inv().length < 28) await mine();
                    await teleport(FALADOR);
                }
                await enterAltar(a);
            }
            if (count(ESSENCE) > 0) await craft(a);
            trips++;
            console.log('RUNE_LOOP_TRIP ' + JSON.stringify({ trip: trips, altar: a.name, ticks: s.tick() - at, level: level(), xp: xp(), laws: count(LAW_RUNE) }));
            if (xp() >= goal) break;
            // The next trip takes three laws, the way to the wizard included. With fewer the batch starts here, not in Ardougne.
            const last = trips >= (o.maxTrips ?? Infinity);
            if (last && count(LAW_RUNE) < ARDOUGNE_LAWS) break;
            if (!last && count(LAW_RUNE) < LOOP_TRIP_RUNES[LAW_RUNE]!) return done('no teleport runes');
            await teleport(ARDOUGNE);
        }
        return done();
    } catch (e) {
        return done((e as Error).message);
    }
}
