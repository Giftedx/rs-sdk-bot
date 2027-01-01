// Fresh-clock Slayer 99 specialist. One account plays the legs below in order on one login.
// Usage: bun scripts/slayer-specialist.ts <account>            plays every leg that the account still lacks
//        bun scripts/slayer-specialist.ts <account> <leg>      plays one leg
// Env: SUPPLIER  the tank that holds the kit slayer-melee, TANKS  the two duel tanks,
//      COURIER   the holder of the kit slayer beside the chest of the Duel Arena (scripts/aio-logistics.ts specialist-supplier).
// SLAYER_UNTIL=<leg> ends after that leg, for a measurement.
// The finished legs are in .practice/slayer-specialist/<account>.json, so a second start goes on with the next leg.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { finish, openBot } from '../packages/core/src/bot';
import { openBankOrChest } from '../packages/core/src/bank-trip';
import { depositPack } from '../packages/core/src/deposit';
import type { Session } from '../packages/core/src/inprocess';
import { countById } from '../packages/core/src/inventory-count';
import { hasStopFile } from '../packages/core/src/practice-paths';
import { routeDangerAccountKey } from '../packages/core/src/danger';
import { WARM_HUBS, warmRoutePlans } from '../packages/core/src/route-plan';
import { formatStep } from '../packages/core/src/chain-step';
import { runChild } from '../packages/core/src/run-child';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { SLAYER_MELEE_ENV } from '../packages/planner/src/specialists';
import { withdrawItemsBatchFast } from '../packages/workers/src/bank-artisan/burst';
import { ALL_SLAYER_CAMPS, STRONG_SLAYER_CAMPS } from '../packages/workers/src/combat/slayer-training';
import { CHAELDAR_TILE } from '../packages/core/src/zanaris';
import { equipBatchFastOrBot, unequipBatchFastOrBot } from '../packages/workers/src/combat/tick-combat';
import { SLAYER_KIT_GIVE } from '../packages/workers/src/logistics/specialist-supply';
import { castTeleport } from '../packages/workers/src/runecraft/teleport-loop';
import { cutUnlockedGems } from './crafting-specialist';
import { fastTradeExternalReceive, skillLevel } from './fast-skills-lib';
import { enchantHeldRings } from './magic-specialist';
import { buryAllBones } from './prayer-specialist';
import { walkWaypointsSafe } from './gathering-specialist-lib';
import { holdAccount } from './held-legs';
import { resolveInProcessStep } from './ironman-live-run/plan-row-live';

const ROOT = resolve(import.meta.dir, '..');
export const SLAYER_LEGS = ['melee', 'kit', 'logs', 'lost-city', 'key-pack', 'key', 'slayer'] as const;
export type SlayerLeg = (typeof SLAYER_LEGS)[number];

type Item = { id: number; amount: number };
const CHISEL = 1755, BONES = 536, WHIP = 4151, AMULET = 1725;
/** Up to 14 of 18 opals broke in rehearsal, and Crafting stopped at 19. The jade brings it to the sapphires then. */
const GEM_ROUNDS: readonly (readonly Item[])[] = [
    [{ id: CHISEL, amount: 1 }, { id: 1625, amount: 18 }, { id: 1623, amount: 9 }],
    [{ id: CHISEL, amount: 1 }, { id: 1627, amount: 6 }, { id: 1623, amount: 9 }],
];
const RING_RUNES: readonly Item[] = [{ id: 564, amount: 40 }, { id: 555, amount: 20 }, { id: 556, amount: 100 }];
const RING_ROUNDS: readonly (readonly Item[])[] = [[{ id: 1637, amount: 12 }, { id: 1639, amount: 13 }], [{ id: 1639, amount: 7 }]];
/** Woodcutting 36 and Lost City: the axe and the knife, two restores, food and the runes of three teleports. */
export const SWAMP_PACK: readonly Item[] = [
    { id: 1359, amount: 1 }, { id: 946, amount: 1 }, { id: 2434, amount: 2 }, { id: 379, amount: 6 },
    { id: 563, amount: 4 }, { id: 556, amount: 15 }, { id: 557, amount: 3 }, { id: 554, amount: 2 },
];
/** The dusty key: the weapon, food and the runes of two teleports. */
export const KEY_PACK: readonly Item[] = [
    { id: WHIP, amount: 1 }, { id: AMULET, amount: 1 }, { id: 563, amount: 2 }, { id: 556, amount: 6 },
    { id: 555, amount: 1 }, { id: 554, amount: 1 }, { id: 385, amount: 8 },
];
export const SLAYER_LEG_LEVELS = { Prayer: 90, Crafting: 31, Magic: 45, Woodcutting: 36 } as const;

const progressFile = (account: string) => join(ROOT, '.practice', 'slayer-specialist', `${account.toLowerCase()}.json`);
export function nextLegs(done: readonly string[]): SlayerLeg[] {
    return SLAYER_LEGS.filter(leg => !done.includes(leg));
}
function readDone(account: string): string[] {
    const file = progressFile(account);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { done: string[] }).done : [];
}
function writeDone(account: string, done: readonly string[]): void {
    mkdirSync(dirname(progressFile(account)), { recursive: true });
    writeFileSync(progressFile(account), JSON.stringify({ done }) + '\n');
}

const bankCount = (s: Session, id: number) => countById(s.sdk.getState()?.bank?.items ?? [], id);

async function openedBank(s: Session): Promise<void> {
    for (let i = 0; i < 4; i++) {
        if (s.sdk.getState()?.bank?.isOpen || (await openBankOrChest(s)).success) return;
        await waitTicks(s, 2);
    }
    throw Error('bank did not open');
}

async function take(s: Session, pack: readonly Item[], stop: () => boolean): Promise<void> {
    await openedBank(s);
    const got = await withdrawItemsBatchFast(s, pack, { stop });
    if (!got.ok || !pack.every(i => countById(s.sdk.getInventory(), i.id) >= i.amount)) throw Error('pack short: ' + JSON.stringify(got));
    await s.bot.closeBank();
}

/** Opens the bank and puts the whole pack in it. */
export async function depositEverything(s: Session): Promise<void> {
    await openedBank(s);
    await depositPack(s);
    if (s.sdk.getInventory().length) throw Error('deposit left ' + s.sdk.getInventory().length + ' items');
}

/** Coins that the holder may spend on its walk to the arena: the gate of Al Kharid takes 10. */
const WALK_COINS = 100;
export const missingFromOffer = (offer: readonly { id: number; count: number }[]) =>
    SLAYER_KIT_GIVE.filter(k => countById(offer, k.certId ?? k.id) < k.count - (k.id === 995 ? WALK_COINS : 0));

/** One trade beside the chest of the Duel Arena, then Crafting 31 and Magic 45 from the bank. */
async function kitLeg(s: Session, courier: string, stop: () => boolean): Promise<string> {
    // A duel ends beside the arenas, 20 tiles west of the chest.
    await walkWaypointsSafe(s, [[3380, 3268, 1]], stop);
    const worn = s.sdk.getEquipment();
    if (worn.length && !await unequipBatchFastOrBot(s, worn.map(i => ({ slot: i.slot, id: i.id })), { stop })) throw Error('worn kit stays on');
    await depositEverything(s);
    if (bankCount(s, CHISEL) === 0) {
        await s.bot.closeBank();
        const at = s.tick();
        let short = '';
        await fastTradeExternalReceive(s, [courier], {
            deadlineTick: at + 1_500, offerTimeoutTicks: 20,
            acceptOffer: offer => {
                const missing = missingFromOffer(offer).map(k => `${k.id}:${countById(offer, k.certId ?? k.id)}/${k.count}`).join(' ');
                if (missing !== short && offer.length) console.log(`SLAYER_KIT_SHORT ${missing || 'none'}`);
                short = missing;
                return !missing;
            },
        });
        console.log(`SLAYER_KIT traded in ${s.tick() - at} ticks`);
        await depositEverything(s);
    }
    const prayerStart = s.tick();
    while (skillLevel(s, 'Prayer') < SLAYER_LEG_LEVELS.Prayer && !stop()) {
        const amount = Math.min(28, bankCount(s, BONES));
        if (!amount) throw Error('bones ran out at Prayer ' + skillLevel(s, 'Prayer'));
        await take(s, [{ id: BONES, amount }], stop);
        await buryAllBones(s, SLAYER_LEG_LEVELS.Prayer, s.tick() + 120);
        await depositEverything(s);
    }
    console.log(`SLAYER_PRAYER level=${skillLevel(s, 'Prayer')} ticks=${s.tick() - prayerStart}`);
    for (const round of GEM_ROUNDS) {
        if (skillLevel(s, 'Crafting') >= SLAYER_LEG_LEVELS.Crafting) break;
        await take(s, round.map(i => ({ id: i.id, amount: Math.min(i.amount, bankCount(s, i.id)) })).filter(i => i.amount > 0), stop);
        await cutUnlockedGems(s, SLAYER_LEG_LEVELS.Crafting, s.tick() + 120);
        await depositEverything(s);
    }
    for (const rings of RING_ROUNDS) {
        if (skillLevel(s, 'Magic') >= SLAYER_LEG_LEVELS.Magic) break;
        await take(s, [...RING_RUNES.map(r => ({ id: r.id, amount: Math.min(r.amount, bankCount(s, r.id)) })), ...rings], stop);
        await enchantHeldRings(s, SLAYER_LEG_LEVELS.Magic, s.tick() + 200);
        await depositEverything(s);
    }
    for (const skill of ['Prayer', 'Crafting', 'Magic'] as const) {
        if (skillLevel(s, skill) < SLAYER_LEG_LEVELS[skill]) throw Error(`${skill} ${skillLevel(s, skill)} after the kit leg`);
    }
    await take(s, SWAMP_PACK, stop);
    if (!await castTeleport(s, { spell: 'magic:lumbridge_teleport', x: 3222, z: 3218 }, stop)) throw Error('Lumbridge teleport');
    return 'at Lumbridge';
}

async function keyPackLeg(s: Session, stop: () => boolean): Promise<string> {
    if (!await castTeleport(s, { spell: 'magic:varrock_teleport', x: 3212, z: 3424 }, stop)) throw Error('Varrock teleport');
    await walkWaypointsSafe(s, [[3253, 3420, 2]], stop);
    await depositEverything(s);
    await take(s, KEY_PACK, stop);
    if (!(await equipBatchFastOrBot(s, [WHIP, AMULET], { stop })).ok) throw Error('key trip gear');
    return 'key pack ready';
}

/** One leg on its own login, or on the login that holdAccount lends. */
export async function sessionLeg(account: string, leg: string, cap: number, play: (s: Session, stop: () => boolean, cap: number) => Promise<string | void>, run = 'slayer'): Promise<void> {
    let stopped = false;
    const s = await openBot(account, { onStop: async () => { stopped = true; } });
    const start = s.tick();
    const stop = () => stopped || hasStopFile(account, ROOT) || s.tick() - start >= cap;
    let ok = false, detail: string;
    try {
        await waitUntil(s, st => !!st?.inGame && !!st.player, { timeoutTicks: 20 });
        await waitTicks(s, 2);
        detail = await play(s, stop, cap) ?? '';
        ok = !stop();
    } catch (e) { detail = String(e); }
    await finish([s], ok, `${run}-${leg} ticks=${s.tick() - start} ${detail}`);
}

/** The command of a leg that another script plays. */
export function childOf(leg: SlayerLeg, account: string): { args: string[]; env: Record<string, string> } {
    switch (leg) {
        case 'melee': return { args: ['scripts/defence-specialist.ts', account], env: { ...SLAYER_MELEE_ENV } };
        case 'logs': return { args: ['scripts/generated/woodcutting.ts', account], env: { TARGET: String(SLAYER_LEG_LEVELS.Woodcutting), CAP: '900', WC_SITE: 'lumbridge', WC_BURY: '0' } };
        case 'lost-city': return { args: ['scripts/aio-quester.ts', account, 'zanaris'], env: { LOST_CITY_ZOMBIE_EAT_AT: '32' } };
        case 'key': return { args: ['scripts/aio-quester.ts', account, 'dusty-key'], env: {} };
        case 'slayer': return { args: ['scripts/route/slayer-training.ts', account, '99', 'CAP=150000'], env: {} };
        default: return { args: ['scripts/slayer-specialist.ts', account, leg], env: {} };
    }
}

/** One pair of levels for each set of monsters that can kill the account, over the ranges [highest, lowest]. */
export function monsterGroups(combat: readonly [number, number], hits: readonly [number, number], prayer = 90): { hitpoints: number; combatLevel: number }[] {
    const groups = new Map<string, { hitpoints: number; combatLevel: number }>();
    for (let combatLevel = combat[0]; combatLevel >= combat[1]; combatLevel--) for (let hitpoints = hits[0]; hitpoints >= hits[1]; hitpoints--) {
        const key = routeDangerAccountKey({ skills: { magic: 60, prayer, hitpoints }, baseSkills: { prayer: 90 }, combatLevel, varps: {}, items: [] });
        if (!groups.has(key)) groups.set(key, { hitpoints, combatLevel });
    }
    return [...groups.values()];
}

/** Plans the walks to all camps before the login. The levels open doors, and each set of open doors has its own plans. */
export async function warmSlayerTrips(skills: Record<string, number> = { strength: 70 }, tools: readonly string[] = []): Promise<void> {
    // The walk goes to the camp with the ids of its monsters, and a plan to the bare tile is another plan.
    // The camps of all tasks, from the altar of Lumbridge, from the door of Zanaris, from Chaeldar, from Camelot and from Turael.
    const turael = { x: 2931, z: 3536, level: 0 }, starts = [WARM_HUBS[0]!, { x: 3201, z: 3169, level: 0 }, CHAELDAR_TILE, WARM_HUBS[2]!];
    const camps = [...Object.values(ALL_SLAYER_CAMPS), ...Object.values(STRONG_SLAYER_CAMPS)];
    const purse = [...tools, 'dramen_staff', 'necklace_of_minigames_8', 'lawrune', 'airrune', 'waterrune', 'earthrune', 'firerune'];
    // One pair of levels for each set of deadly monsters, from the last tasks back to the end of the duels.
    for (const who of monsterGroups([126, 81], [99, 45])) {
        await warmRoutePlans([...WARM_HUBS.map(to => [turael, to] as const), ...starts.map(from => [from, turael] as const), ...camps.map(to => [turael, to] as const)], purse, { ...who, skills, coins: 15_000 });
        await warmRoutePlans(starts.flatMap(from => camps.map(to => [from, to] as const)), purse, { ...who, skills, coins: 15_000 });
        // The pack can hold the pass of the Kharidian Desert, which opens the camps behind the gate.
        if (tools.length) await warmRoutePlans(camps.map(to => [turael, to] as const), [...purse, 'shantay_pass'], { ...who, skills, coins: 15_000 });
    }
    await warmRoutePlans();
}

/** Plays the legs that the account still lacks on one login. */
async function runLegs(account: string): Promise<void> {
    // A rehearsal names the holder among the tanks. The holder takes no duel.
    const holder = (process.env.PRACTICE_SUPPLIER ?? '').split(',')[0]!, tanks = (process.env.PRACTICE_TANKS ?? '').split(',').filter(Boolean);
    if (holder && tanks.length > 2) process.env.PRACTICE_TANKS = tanks.filter(t => t !== holder).join(',');
    // The melee leg gets its own settings back in childOf; the other legs keep their defaults.
    for (const key of [...Object.keys(SLAYER_MELEE_ENV), 'CAP']) delete process.env[key];
    const done = readDone(account).slice(), until = process.env.SLAYER_UNTIL ?? 'slayer', held = holdAccount(account);
    await warmSlayerTrips();
    for (const leg of nextLegs(done)) {
        if (hasStopFile(account, ROOT)) return held.end(false, 'stop file');
        const { args, env } = childOf(leg, account);
        const step = await resolveInProcessStep(formatStep({ script: args[0]!, args: args.slice(2), env }));
        const result = await held.run(step);
        console.log(`SLAYER_LEG ${leg} ${result.slice(0, 260)}`);
        if (!/^RESULT ok\b/.test(result)) return held.end(false, `leg ${leg}: ${result.replace(/^RESULT fail\s*/, '')}`);
        done.push(leg);
        writeDone(account, done);
        if (leg === until && leg !== 'slayer') return held.end(true, `Slayer legs to ${leg}`);
    }
    return held.end(true, 'Slayer 99 legs=' + done.length);
}

if (import.meta.main) {
    const [account, leg] = process.argv.slice(2);
    if (!account || (leg && !(SLAYER_LEGS as readonly string[]).includes(leg))) throw Error(`usage: slayer-specialist.ts <account> [${SLAYER_LEGS.join('|')}]`);
    if (leg === 'kit') {
        // One holder can bring both kits (kit slayer-run).
        const courier = (process.env.COURIER ?? process.env.PRACTICE_SUPPLIER ?? process.env.SUPPLIER ?? '').split(',')[0]!.trim();
        if (!courier) throw Error('missing COURIER or SUPPLIER');
        await sessionLeg(account, leg, 2_000, (s, stop) => kitLeg(s, courier, stop));
    } else if (leg === 'key-pack') await sessionLeg(account, leg, 400, keyPackLeg);
    else if (leg) {
        const { args, env } = childOf(leg as SlayerLeg, account);
        const result = await runChild(args, { ...process.env, ...env });
        console.log(result);
        process.exit(/^RESULT ok\b/.test(result) ? 0 : 1);
    } else await runLegs(account);
}
