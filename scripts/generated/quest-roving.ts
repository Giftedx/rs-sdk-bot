// Roving Elves from any state of the quest. Regicide and Waterfall Quest must be complete; Agility 56.
// Reward: 1 QP, 10,000 Strength XP before the server rate and a crystal bow (ROVING_GIFT=shield: the shield).
// The order: Islwyn and Eluned in Isafdar, the guardian of Glarial's tomb, Eluned again, the seed under the falls, Islwyn.
// The tomb takes no weapon, no armour and no rune, so one bank stop at Ardougne lays everything else away and the runes of
// the teleports wait on the ground before the tombstone (as scripts/generated/waterfall.ts does).
// The elves stay 500 ticks in the first clearing and 500 in the second (roving_camps.rs2). The way always leads to the
// first one, and the bot waits there logged out when they are away.
// packages/workers/src/quest/roving.ts reads the stage, the place and the kit; tirannwn-walk.ts finds the way in Isafdar.
import { openQuest } from './quest-lib';
import {
    ELF_CAMP, ROVING, ROVING_AGILITY, ROVING_ITEM as ITEM, ROVING_QUESTS, ElfPhase, rovingKit, rovingCasts, rovingEatLine, rovingLaws, rovingPlace, rovingRunes, rovingShort, rovingSpell, rovingStage, tombWorn, type RovingSpell,
} from '../../packages/workers/src/quest/roving';
import { groundSteps, planTirannwn, tirannwnWalker, type CanStep } from '../../packages/workers/src/quest/tirannwn-walk';
import { mealTakes } from '../../packages/workers/src/quest/favour';
import { buyFromNpcShop, closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { shopFailure } from '../route/errand-kit';
import { SUPER_STRENGTH_IDS } from '../../packages/workers/src/combat/slayer-training';
import { prayBefore } from '../../packages/workers/src/quest/sweep-travel';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { gatherItems } from '../../packages/core/src/gather';
import { questFlags } from '../../packages/core/src/quest-status';
import { offlineClock, waitOfflineText } from '../../packages/core/src/wait-offline';
import { getWorld, relogAllowed, relogSession } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { foodTotalHeal, totalAvailableHeal } from '../../packages/core/src/sustain';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';

const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 };
const AEMAD = { x: 2613, z: 3294 };
const LANDING = { ardougne: { x: 2661, z: 3305 }, camelot: { x: 2757, z: 3478 }, lumbridge: { x: 3222, z: 3218 } } as const;
const GATE = { id: 3945, x: 2384, z: 3334 };                    // Arandar: it moves the player two tiles, both ways
const GOLRIE_LADDER = { x: 2533, z: 3155 }, GOLRIE_HOME = { x: 2579, z: 4451 }, GOLRIE_UP = { x: 2597, z: 4437 };
const TOMBSTONE = { id: 1992, x: 2558, z: 3444 };
const TOMB_STAND = { x: 2557, z: 3444 };
const TOMB_CHEST = { shut: 1994, open: 1995, x: 2530, z: 9844 };
const RAFT = { id: 1987, x: 2509, z: 3493 };
const ROCK = { id: 1996, roped: 1997, x: 2512, z: 3468 };
const TREE = { id: 2020, x: 2512, z: 3465 };
const LEDGE_DOOR = { id: 2010, x: 2511, z: 3464 };
const KEY_CRATE = { id: 1999, x: 2589, z: 9888 };
const HALL_DOORS = [1516, 1519], HALL_DOOR = { x: 2564, z: 9881 };
const GIANT_DOOR = { id: 2002, x: 2568, z: 9893 };              // its tile is a corridor that a fire giant cannot enter
const RAISED_DOOR = { id: 2002, x: 2566, z: 9901 };             // with the Waterfall Quest done it leads to the raised room
const RAISED_EXIT = { id: 2002, x: 2604, z: 9900 };
const FALLS_EXIT = { id: 2000, x: 2575, z: 9861 };
const BARREL = { id: 2022, x: 2512, z: 3463 };
const PLANTING = { x: 2603, z: 9912 };
const PFM = 14;
const RUNES = [ITEM.law, ITEM.water, ITEM.air, ITEM.earth];
/** Hitpoints of food for the guardian: about 25 blows of 0 to 16, and Protect from Melee does not stop half of them. */
const FIGHT_HEAL = 130;
/** More meals when a law is short: the ways out of Isafdar then go on foot past its traps and wolves. */
const FOOT_HEAL = 100;
const ISLWYN = /^islwyn$/i, ELUNED = /^eluned$/i, GUARDIAN = /^moss giant$/i;
const GIFT = (process.argv.find(a => a.startsWith('ROVING_GIFT='))?.slice(12) ?? process.env.ROVING_GIFT ?? 'bow').toLowerCase();
/** Logged-out waits for the elves in one run. Two are enough unless they leave in the middle of a talk. */
const RELOG_MAX = 6;
/** A relog costs 6 ticks and the login. */
const RELOG_WORTH = 15;

/** `tick0` is the tick of the run at which the session opened, and `phase` what the run knows of the elves. */
interface Leg { session?: Session; stage?: number; relogs: number; tick0: number; /** Logged-in ticks of the sessions before this one. */ played: number; phase: ElfPhase; /** A bank stop of an earlier leg took all the runes that the account has. */ banked?: boolean }
/** Ends a leg: the next one goes on with the new session. */
class Relogged extends Error { constructor(readonly leg: Leg) { super('relogged'); } }

async function runLeg(leg: Leg): Promise<Leg | null> {
    const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
    const prevQuestId = handoff.QUEST_SCRIPT_ID;
    handoff.QUEST_SCRIPT_ID = 'quest-roving';
    let eatLine = (_max: number): number => 45;
    const q = await openQuest({ session: leg.session, ownsSession: !!leg.session, cap: 6000, eatAt: max => eatLine(max), burst: true });
    try {
        const p = prepHandle(q);
        const held = (id: number) => q.cnt(id);
        const x = () => q.pos()?.worldX ?? 0, z = () => q.pos()?.worldZ ?? 0;
        const place = () => rovingPlace({ x: x(), z: z(), level: q.lvl() });
        const worn = (): any[] => q.s.sdk.getEquipment().filter((i: any) => i.count > 0);
        const { outOfPit, walkLeg } = tirannwnWalker(q);
        let stage = leg.stage ?? 0;
        const kit = () => rovingKit(stage, held);
        const runes = (stock: (id: number) => number = () => Infinity) => rovingShort(rovingRunes(stage, held, place(), id => held(id) + stock(id)), held);
        /** A trip of the quest: the router keeps the law runes of the teleports that follow. */
        const go = (label: string, to: { x: number; z: number; tol: number }) => q.travel(label, to, { reserve: new Map([[ITEM.law, rovingLaws(stage, held, place())]]) });
        /** The bank has been asked for the runes: what is short now is not there. */
        let banked = leg.banked ?? false;

        const shut = async () => {
            const modal = () => (q.s.client as any)?.mainModalId ?? -1;
            if (!q.dialogOpen() && modal() === -1) return;
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.waitUntil(() => !q.dialogOpen() && modal() === -1, 3);
        };
        const spell = (exit: boolean): RovingSpell | undefined => {
            const { legs, exit: last } = rovingCasts(stage, held, place());
            return rovingSpell(exit, legs + last - 1, held(ITEM.law), name => q.canCast(`magic:${name}_teleport`));
        };
        const cast = async (label: string, name: RovingSpell) => {
            await shut();
            const to = LANDING[name];
            await q.teleport(label, `magic:${name}_teleport`, to.x, to.z, { noWalkFallback: true });
            if (!q.near(to.x, to.z, 8)) await q.fail(`${label}: no ${name} teleport from ${x()},${z()}`);
        };
        let dropped: { id: number; n: number }[] = [], droppedAt = 0;
        /** Up the ladder, and the runes that lie beside the tombstone. */
        const leaveTomb = async () => {
            await q.walk('to the tomb ladder', [{ x: 2555, z: 9844, tol: 1 }]);
            await q.climb('tomb ladder', () => q.locAt(2556, 9844), /climb-up/i, () => z() < 4000);
            for (const { id, n } of dropped) {
                for (let k = 0; k < 6 && held(id) < n && q.T() - droppedAt < 300; k++) {
                    const pile = (q.st()?.groundItems ?? []).find((g: any) => g.id === id && canSessionLootGroundItem(q.s, g));
                    if (pile) await q.s.direct({ type: 'pickupItem', x: pile.x, z: pile.z, itemId: id, reason: 'SDK' });
                    await q.waitUntil(() => held(id) >= n, 3);
                }
            }
            if (dropped.length) console.log(`ROVING_RUNES ${JSON.stringify({ ground: q.T() - droppedAt, back: dropped.map(d => [d.id, held(d.id), d.n]) })}`);
            dropped = [];
        };
        const doorTo = (label: string, l: { id: number; x: number; z: number }, arrived: () => boolean, ticks = 15) =>
            q.step(label, () => q.opLoc(l), arrived, ticks, 4);

        // The bank stop. Everything that the tomb refuses stays in the bank, so no later leg needs a bank.
        const packHeal = () => totalAvailableHeal(q.inv() as { id: number; count: number }[], q.food);
        const tombAhead = () => stage < ROVING.fetchSeed || (stage === ROVING.fetchSeed && !held(ITEM.oldSeed)) || (stage < ROVING.seedPlanted && !held(ITEM.amulet));
        let toElves = false;
        eatLine = max => rovingEatLine(max, place(), toElves, packHeal() - (tombAhead() ? FIGHT_HEAL / 2 : 0));
        const kitIds = () => new Set<number>([...kit().map(n => n.id), ...RUNES, ITEM.pebble, ITEM.amulet, ITEM.key, ITEM.oldSeed, ITEM.seed, ITEM.coins, ITEM.climbingBoots, ...SUPER_STRENGTH_IDS, ...q.food]);
        const clean = () => !tombAhead() || (q.inv().every((i: any) => kitIds().has(i.id)) && worn().every(tombWorn));
        const lacks = () => rovingShort(kit(), held).filter(n => n.id !== ITEM.pebble || !banked);
        /** The runes of the exit alone are no reason for a bank stop. */
        const legRunes = () => { const n = 2 * rovingCasts(stage, held, place()).legs; return held(ITEM.law) >= n && held(ITEM.water) >= n; };
        const ready = () => !lacks().length && (banked || legRunes()) && clean() && (!tombAhead() || packHeal() >= FIGHT_HEAL / 2) && q.inv().length <= 26;
        const takeOff = async () => {
            for (const i of worn().filter(i => !tombWorn(i))) await q.s.sdk.sendUseEquipmentItem(i.slot, 1);
            await q.waitUntil(() => worn().every(tombWorn), 4);
        };
        const buyRope = async () => {
            if (held(ITEM.rope) || !kit().some(n => n.id === ITEM.rope)) return;
            await go('to Aemad', { ...AEMAD, tol: 2 });
            await buyFromNpcShop(p, /^(aemad|kortan)$/i, [{ id: ITEM.rope, pattern: /^rope$/i, wantTotal: 1 }]);
            if (!held(ITEM.rope)) await q.fail(held(ITEM.coins) < 60 ? shopFailure('no rope at Aemad', held(ITEM.coins), 60) : `no rope at Aemad ${waitOfflineText(100)}`);
        };
        /** A spade lies 42 tiles from this bank (m40_52.jm2, 2574,3331). Bench extra:roving-lost-spade. */
        const takeSpade = async () => {
            if (held(ITEM.spade) || !kit().some(n => n.id === ITEM.spade)) return;
            const why = await gatherItems(q.s, await getWorld(), [{ id: ITEM.spade, count: 1, how: 'spawn' }]);
            console.log(`ROVING_SPADE_AGAIN ${JSON.stringify({ held: held(ITEM.spade), why })}`);
            if (!held(ITEM.spade)) await q.fail(`no spade: ${why}`);
        };
        const bankStop = async () => {
            await shut();
            if (place() === 'tomb') await leaveTomb();
            else if (place() !== 'outside') await leave('to the bank');
            if (tombAhead() && 28 - q.inv().length >= worn().filter(i => !tombWorn(i)).length) await takeOff();
            const bank = await openBankChecked(p, 'roving kit', ARDY_NORTH_BANK);
            await depositAllExcept(p, kitIds());
            if (tombAhead() && !worn().every(tombWorn)) {
                await closeBankChecked(p);
                await takeOff();
                await openBankChecked(p, 'roving armour', ARDY_NORTH_BANK);
                await depositAllExcept(p, kitIds());
            }
            const stock = (id: number) => bank[id] ?? 0;
            // The seeds, the amulet and the key can lie in the bank after an earlier run.
            const extra = stage < ROVING.seedPlanted ? [ITEM.key, ITEM.amulet, ITEM.oldSeed, ITEM.seed].filter(id => !held(id) && stock(id)).map(id => ({ id, amount: 1 })) : [];
            const take = [...extra, ...rovingShort(kit(), held).map(n => ({ id: n.id, amount: n.count }))];
            // After Islwyn's word Golrie has another pebble (roving_golrie.rs2).
            const missing = take.filter(t => stock(t.id) < t.amount && t.id !== ITEM.rope && t.id !== ITEM.spade && t.id !== ITEM.pebble);
            if (missing.length) await q.fail(`Roving Elves needs ${missing.map(t => `${t.amount} of item ${t.id} (bank ${stock(t.id)})`).join(', ')}`);
            const noRope = take.some(t => t.id === ITEM.rope && !stock(t.id));
            if (noRope && held(ITEM.coins) < 60) take.push({ id: ITEM.coins, amount: Math.min(stock(ITEM.coins), 60) });
            const potion = tombAhead() && !SUPER_STRENGTH_IDS.some(held) ? [...SUPER_STRENGTH_IDS].reverse().find(stock) : undefined;
            if (potion !== undefined) take.push({ id: potion, amount: 1 });
            const boots = tombAhead() && !worn().some(i => i.slot === 10) && !held(ITEM.climbingBoots) && stock(ITEM.climbingBoots) > 0;
            if (boots) take.push({ id: ITEM.climbingBoots, amount: 1 });
            for (const r of runes(stock)) take.push({ id: r.id, amount: Math.min(r.count, stock(r.id)) });
            const want = take.filter(t => t.amount > 0 && stock(t.id) >= t.amount);
            const meals = q.food.map(id => ({ id, heal: foodTotalHeal(id) ?? 0 })).filter(f => f.heal > 0);
            const slots = want.filter(t => !held(t.id)).length;
            // Two slots stay free for the amulet and the seed.
            const foot = runes(stock).some(r => r.id === ITEM.law && stock(r.id) < r.count) ? FOOT_HEAL : 0;
            want.push(...mealTakes((tombAhead() ? FIGHT_HEAL : 60) + foot - packHeal(), 26 - q.inv().length - slots, meals, stock));
            await withdrawIdsChecked(p, want);
            banked = true;
            console.log(`ROVING_BANK ${JSON.stringify({ stage, t: q.T(), took: want, short: runes(stock) })}`);
            await closeBankChecked(p);
            if (boots) {
                await q.s.bot.equipItem(q.inv().find((i: any) => i.id === ITEM.climbingBoots) as any);
                await q.waitUntil(() => !held(ITEM.climbingBoots), 3);
            }
            await takeSpade();
            await buyRope();
            if (lacks().length) await q.fail(`Roving Elves kit short ${JSON.stringify(lacks())}`);
            // Two altars stand near this bank, and each way through Isafdar and both fights use Protect from Melee.
            const unprayed = await prayBefore(q.s, await getWorld(), 'roving', new Map([[ITEM.law, rovingLaws(stage, held, place())]]), { x: GATE.x + 1, z: GATE.z + 2, level: 0 });
            if (unprayed) console.log(`ROVING_PRAY ${JSON.stringify({ problem: unprayed })}`);
        };
        const outside = async () => {
            if (!ready()) return bankStop();
            if (place() !== 'outside') await leave(`leave ${place()}`);
        };

        // Isafdar. The world router stops at the gate of Arandar.
        let can: CanStep | undefined;
        /** Out of Tirannwn or of the falls. */
        const leave = async (label: string, exit = false): Promise<void> => {
            if (['falls', 'key room', 'raised room', 'ledge'].includes(place())) return leaveFalls();
            const by = spell(exit);
            if (by) return cast(label, by);
            if (place() !== 'tirannwn') await q.fail(`${label}: no teleport from ${x()},${z()}`);
            await shut();
            await outOfPit();
            can ??= await groundSteps();
            const way = planTirannwn(can, { x: x(), z: z() }, { x: GATE.x + 1, z: GATE.z - 1 });
            if (way === undefined) await q.fail(`${label}: no way on foot from ${x()},${z()}, and no runes for a teleport`);
            const hp0 = q.hp(), heal0 = packHeal(), t0 = q.T();
            await walkLeg('to the gate', way!);
            await doorTo('Arandar gate', GATE, () => z() > GATE.z);
            console.log(`ROVING_WALK ${JSON.stringify({ ticks: q.T() - t0, hp0, hp: q.hp(), heal0, heal: packHeal(), way })}`);
        };
        const toCamp = async () => {
            if (place() !== 'tirannwn') {
                await outside();
                toElves = true;
                try {
                    await go('to Arandar', { x: 2385, z: 3336, tol: 1 });
                    // The walk eats on its way, so this waits only after a short one.
                    await q.waitUntil(() => q.hp() > eatLine(q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99) || !packHeal(), 30);
                } finally { toElves = false; }
                await doorTo('Arandar gate', GATE, () => z() <= 3333 && z() > 3000);
                await q.waitTicks(1);
            }
            await outOfPit();
            can ??= await groundSteps();
            const way = planTirannwn(can, { x: x(), z: z() }, ELF_CAMP);
            if (way === undefined) {
                // A tile that no leg passes, such as the camp of the Tyras: out and in again by the gate.
                const by = spell(false);
                if (!by) await q.fail(`off the ways of Isafdar at ${x()},${z()}, and no runes for a teleport`);
                await cast('off the ways of Isafdar', by!);
                return toCamp();
            }
            const hp0 = q.hp(), heal0 = packHeal(), t0 = q.T();
            await walkLeg('to the elves', way);
            if (way) console.log(`ROVING_WALK ${JSON.stringify({ ticks: q.T() - t0, hp0, hp: q.hp(), heal0, heal: packHeal(), way })}`);
        };
        const elves = async (): Promise<void> => {
            const here = () => !!q.npc(ISLWYN) && !!q.npc(ELUNED);
            const now = () => leg.tick0 + q.T();
            await toCamp();
            await q.waitUntil(here, 3);
            for (let online = 0; ; ) {
                leg.phase.see(now(), here());
                if (here()) return;
                const wait = leg.phase.wait(now());
                const clock = offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => q.s.tick() });
                const relog = !!clock && wait > RELOG_WORTH && leg.relogs < RELOG_MAX && await relogAllowed(q.s);
                console.log(`ROVING_WAIT ${JSON.stringify({ stage, t: q.T(), wait, relogs: leg.relogs, relog })}`);
                if (clock && relog) {
                    const out = now();
                    await shut();
                    const session = await relogSession(q.s, { beforeLogin: () => clock.wait(Math.max(0, wait - clock.elapsed() - clock.dialTicks)) });
                    throw new Relogged({ session, stage, relogs: leg.relogs + 1, tick0: out + clock.elapsed(), played: leg.played + out - leg.tick0, phase: leg.phase, banked });
                }
                const t0 = q.T();
                await q.waitUntil(here, Math.max(RELOG_WORTH, wait + 5));
                online += q.T() - t0;
                if (!here() && online > CAMP_WAIT) await q.fail(`the elves are away at tick ${q.T()} ${waitOfflineText(wait)}`);
            }
        };
        const talk = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, max = 80) => {
            for (let k = 0; k < 3 && !ok(); k++) {
                await elves();
                await q.talk(label, re, pats, () => ok() || !q.npc(re), ELF_CAMP, max, true);
                leg.phase.see(leg.tick0 + q.T(), !!q.npc(re));
            }
            if (!ok()) await q.fail(`${label}: no answer`);
        };

        const golriePebble = async () => {
            await go('to Golrie', { x: GOLRIE_LADDER.x, z: GOLRIE_LADDER.z + 1, tol: 1 });
            await q.climb('down to Golrie', () => q.locAt(GOLRIE_LADDER.x, GOLRIE_LADDER.z), /climb-down/i, () => z() > 4000);
            await q.talk('Golrie', /^golrie$/i, [/^Yes please/i, /^Goodbye Golrie/i], () => held(ITEM.pebble) > 0, GOLRIE_HOME, 40, true);
            await shut();
            if (!held(ITEM.pebble)) await q.fail('Golrie gave no pebble');
            await q.dash('back to the ladder', GOLRIE_UP.x, GOLRIE_UP.z, 2);
            await q.climb('up from Golrie', () => q.findLoc((l: any) => /ladder/i.test(l.name) && l.distance <= 12), /climb-up/i, () => z() < 4000);
        };

        const tomb = async () => {
            if (place() !== 'tomb') {
                await outside();
                // The bank held the seed and the amulet of an earlier run.
                if ((stage !== ROVING.fetchSeed || held(ITEM.oldSeed)) && held(ITEM.amulet)) return;
                if (!held(ITEM.pebble)) await golriePebble();
                await go('to the tombstone', { ...TOMB_STAND, tol: 1 });
                await q.waitUntil(() => !q.st()?.player?.isMoving, 3);
                const count = new Map(RUNES.map(id => [id, held(id)]));
                dropped = [...count].filter(([, n]) => n > 0).map(([id, n]) => ({ id, n }));
                await shut();
                await q.step('runes down', async () => {
                    for (const r of q.inv().filter((i: any) => RUNES.includes(i.id as never))) void q.s.direct({ type: 'dropItem', slot: r.slot, reason: 'SDK' });
                    return q.waitTicks(1);
                }, () => !RUNES.some(held), 4);
                droppedAt = q.T();
                await q.step('pebble', () => q.useOnLoc(ITEM.pebble, TOMBSTONE), () => place() === 'tomb', 15);
            }
            if (stage === ROVING.fetchSeed && !held(ITEM.oldSeed)) await guardian();
            if (!held(ITEM.amulet)) {
                await q.walk('to the chest', [{ x: TOMB_CHEST.x, z: TOMB_CHEST.z + 1, tol: 1 }]);
                const chest = (id: number) => q.findLoc((l: any) => l.id === id && l.x === TOMB_CHEST.x && l.z === TOMB_CHEST.z);
                await q.step('amulet', async () => {
                    const shutChest = chest(TOMB_CHEST.shut);
                    if (shutChest) {
                        await q.opLoc(shutChest, q.opIndex(shutChest, /open/i));
                        await q.waitUntil(() => !!chest(TOMB_CHEST.open), 6);
                    }
                    const open = chest(TOMB_CHEST.open);
                    if (open) await q.opLoc(open, q.opIndex(open, /search/i));
                }, () => held(ITEM.amulet) > 0, 8, 6);
            }
            await leaveTomb();
        };
        // The guardian gives the seed only to an account with no seed in the pack, and the drop lies under the giant.
        const guardian = async () => {
            const t0 = q.T(), hp0 = q.hp();
            const seed = () => (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.oldSeed && canSessionLootGroundItem(q.s, g));
            const giant = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => GUARDIAN.test(n.name) && n.hp !== 0).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (!giant()) await q.walk('to the guardian', [{ x: 2543, z: 9845, tol: 2 }]);
            const dose = [...SUPER_STRENGTH_IDS].reverse().find(held);
            if (dose !== undefined) await q.step('super strength', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(dose)!, optionIndex: 1, reason: 'SDK' }), () => !held(dose) || (q.s.sdk.getSkill('Strength')?.level ?? 0) > (q.s.sdk.getSkill('Strength')?.baseLevel ?? 0), 4, 2);
            await q.strengthStyle('guardian');
            await q.fightReady('guardian');
            const cover = q.protectPrayer(PFM);
            try {
                let target = -1, blow = -9;
                for (let k = 0; k < 900 && !held(ITEM.oldSeed); k++) {
                    await q.guard('guardian');
                    const drop = seed();
                    if (drop) {
                        await q.s.bot.pickupItem(drop);
                        await q.waitUntil(() => held(ITEM.oldSeed) > 0, 4);
                        continue;
                    }
                    // The one that fights the bot stays the target: another one would make a second foe.
                    const n = (q.st()?.nearbyNpcs ?? []).find((g: any) => g.index === target && g.hp !== 0) ?? giant();
                    if (n && (n.index !== target || (!q.engaged(n) && q.s.tick() - blow > 3))) { target = n.index; blow = q.s.tick(); await q.attack(n); }
                    await q.waitTicks(1);
                }
            } finally { cover.release(); }
            if (!held(ITEM.oldSeed)) await q.fail('the guardian gave no seed');
            console.log(`ROVING_GUARDIAN ${JSON.stringify({ ticks: q.T() - t0, hp0, hp: q.hp(), heal: packHeal() })}`);
        };

        const hallDoor = () => q.findLoc((l: any) => HALL_DOORS.includes(l.id) && l.z === HALL_DOOR.z && Math.abs(l.x - 2564.5) <= 1);
        const openHallDoor = () => q.step('double door', () => { const d = hallDoor(); return d ? q.opLoc(d, q.opIndex(d, /^open$/i)) : undefined; }, () => !hallDoor(), 6, 6);
        const falls = async () => {
            if (!['raft island', 'tree island', 'ledge', 'falls', 'key room', 'raised room'].includes(place())) {
                await outside();
                await go('to the raft', { x: 2511, z: 3494, tol: 1 });
                await doorTo('raft', RAFT, () => place() === 'raft island', 20);
            }
            if (place() === 'raft island') {
                await q.dash('to the rock', 2512, 3477, 0);
                await q.step('rope to the rock', async () => {
                    if (q.findLoc((l: any) => l.id === ROCK.roped && l.x === ROCK.x && l.z === ROCK.z)) return q.waitTicks(3);
                    return q.useOnLoc(ITEM.rope, ROCK);
                }, () => q.near(2513, 3468, 0), 18, 5);
                await q.waitTicks(1);
            }
            if (place() === 'tree island') await q.step('rope to the tree', () => q.useOnLoc(ITEM.rope, TREE), () => place() === 'ledge', 15, 4);
            if (place() === 'ledge') await doorTo('ledge door', LEDGE_DOOR, () => place() === 'falls');
            const cover = q.protectPrayer(PFM);
            try {
                if (place() === 'falls') {
                    if (!held(ITEM.key)) {
                        await q.walk('to the crate', [{ x: 2574, z: 9873, tol: 1 }, { x: 2584, z: 9876, tol: 1 }, { x: 2589, z: 9887, tol: 1 }]);
                        await doorTo('key crate', KEY_CRATE, () => held(ITEM.key) > 0);
                    }
                    // The router takes a shut door for an open one, so the bot opens the double door from its south side.
                    await q.dash('to the double door', HALL_DOOR.x, HALL_DOOR.z - 1, 1);
                    await openHallDoor();
                    await q.step('past the giants', async () => {
                        if (q.near(GIANT_DOOR.x, GIANT_DOOR.z, 0)) return q.useOnLoc(ITEM.key, GIANT_DOOR);
                        const d = hallDoor();
                        if (d && z() < HALL_DOOR.z) return q.opLoc(d, q.opIndex(d, /^open$/i));
                        await q.s.direct({ type: 'walkTo', x: GIANT_DOOR.x, z: GIANT_DOOR.z, running: true, reason: 'SDK' });
                        await q.waitUntil(() => q.near(GIANT_DOOR.x, GIANT_DOOR.z, 0), 9);
                        if (q.near(GIANT_DOOR.x, GIANT_DOOR.z, 0)) return q.useOnLoc(ITEM.key, GIANT_DOOR);
                    }, () => place() === 'key room', 6, 8);
                }
                if (place() === 'key room') await q.step('raised room door', () => q.useOnLoc(ITEM.key, RAISED_DOOR), () => place() === 'raised room', 15, 4);
            } finally { cover.release(); }
            if (!q.near(PLANTING.x, PLANTING.z, 6)) await q.walk('to the chalice', [{ ...PLANTING, tol: 4 }]);
            await q.waitUntil(() => !q.st()?.player?.isMoving, 2);
            await q.step('plant the seed', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.seed)!, optionIndex: 1, reason: 'SDK' }), () => !held(ITEM.seed), 9, 5);
        };

        /** Down to the hall, out to the ledge and into the river by the barrel. It lands nearer to Arandar than Ardougne Teleport. */
        const leaveFalls = async () => {
            await shut();
            const cover = q.protectPrayer(PFM);
            try {
                if (place() === 'raised room') await q.step('out of the raised room', () => q.useOnLoc(ITEM.key, RAISED_EXIT), () => place() === 'key room', 15, 4);
                if (place() === 'key room') await q.step('back past the giants', () => q.useOnLoc(ITEM.key, GIANT_DOOR), () => z() <= GIANT_DOOR.z, 12, 5);
                if (place() === 'falls') {
                    if (z() >= HALL_DOOR.z) {
                        await q.dash('to the double door', HALL_DOOR.x, HALL_DOOR.z, 1);
                        await openHallDoor();
                    }
                    await q.dash('to the falls exit', FALLS_EXIT.x, FALLS_EXIT.z + 2, 1);
                    await doorTo('falls exit', FALLS_EXIT, () => place() === 'ledge');
                }
            } finally { cover.release(); }
            await doorTo('barrel', BARREL, () => place() === 'outside');
            await q.waitTicks(1);
        };

        const roomForGift = async () => {
            if (q.inv().length < 28) return;
            const spare = q.inv().find((i: any) => q.food.includes(i.id)) ?? q.inv().find((i: any) => i.id === ITEM.rope);
            if (spare) await q.step('room for the gift', () => q.s.direct({ type: 'dropItem', slot: spare.slot, reason: 'SDK' }), () => q.inv().length < 28, 4);
        };

        const agility = q.s.sdk.getSkill('Agility')?.baseLevel ?? 0;
        if (leg.stage === undefined) {
            await shut();
            stage = await readQuestJournalStage(q, 'roving', /Roving Elves/i, rovingStage);
            const flags = questFlags(q.s.client) ?? [];
            const open = ROVING_QUESTS.filter(name => flags.length && !flags.some((f: any) => f.name === name && f.state === 'complete'));
            if (stage < ROVING.complete && (open.length || agility < ROVING_AGILITY)) await q.fail(`Roving Elves needs ${[...open, ...(agility < ROVING_AGILITY ? [`Agility ${ROVING_AGILITY}`] : [])].join(', ')}`);
        }
        console.log(`ROVING_START ${JSON.stringify({ hp: q.hp(), heal: packHeal(), stage, place: place(), relogs: leg.relogs, short: rovingShort(kit(), held) })}`);
        // Eluned makes another seed only when the bank holds none. A leg after a wait beside the elves goes on from there.
        if (stage === ROVING.seedEnchanted && !held(ITEM.seed) && !banked) await bankStop();
        let stuck = 0;
        const done = () => (questFlags(q.s.client) ?? []).some((f: any) => /^Roving Elves/i.test(f.name) && f.state === 'complete');
        let gained = 0;
        while (stage < ROVING.complete) {
            const from = stage, t0 = q.T(), seeds = held(ITEM.oldSeed) + held(ITEM.seed);
            if (stage <= ROVING.toldIslwyn) {
                await talk('Islwyn', ISLWYN, [/^Tell the truth\?/i, /^Maybe I could help/i], () => q.sawText(/don't know the consecration process/i));
                stage = ROVING.offeredHelp;
            } else if (stage === ROVING.offeredHelp) {
                await talk('Eluned', ELUNED, [], () => q.sawText(/guardian will be protecting the seed/i));
                stage = ROVING.fetchSeed;
            } else if (stage === ROVING.fetchSeed && !held(ITEM.oldSeed)) {
                await tomb();
            } else if (stage === ROVING.fetchSeed || (stage === ROVING.seedEnchanted && !held(ITEM.seed))) {
                await talk(stage === ROVING.fetchSeed ? 'Eluned seed' : 'Eluned another seed', ELUNED, [], () => held(ITEM.seed) > 0);
                stage = ROVING.seedEnchanted;
            } else if (stage === ROVING.seedEnchanted) {
                if (!held(ITEM.amulet) && !['falls', 'key room', 'raised room'].includes(place())) await tomb();
                await falls();
                stage = ROVING.seedPlanted;
            } else {
                const strength0 = q.xp('Strength');
                await roomForGift();
                await talk('Islwyn gift', ISLWYN, [GIFT === 'shield' ? /Shield please/i : /Give me the bow/i], done);
                gained = q.xp('Strength') - strength0;
                stage = ROVING.complete;
            }
            console.log(`ROVING ${JSON.stringify({ from, to: stage, ticks: q.T() - t0, t: q.T() })}`);
            q.milestone(stage);
            stuck = stage === from && held(ITEM.oldSeed) + held(ITEM.seed) === seeds ? stuck + 1 : 0;
            if (stuck >= 3) await q.fail(`stage ${stage} does not move`);
        }
        // The next row cannot walk out of Isafdar.
        if (place() !== 'outside') await leave('leave Isafdar', true);
        await q.end(true, `Roving Elves complete qp=1 relogs=${leg.relogs} played=${leg.played + q.T()} strength=${gained}`);
        return null;
    } catch (error) {
        if (error instanceof Relogged) return error.leg;
        throw error;
    } finally {
        if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
        await q.dispose().catch(() => undefined);
    }
}
/** Online ticks that a session with no logged-out wait spends at the camp. */
const CAMP_WAIT = 1040;

for (let leg: Leg | null = { relogs: 0, tick0: 0, played: 0, phase: new ElfPhase() }; leg;) leg = await runLeg(leg);
