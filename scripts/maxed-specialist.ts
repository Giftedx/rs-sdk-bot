// All skills to 99 on one fresh account and one login. The legs below play in order.
// Usage: bun scripts/maxed-specialist.ts <account>        plays every leg that the account still lacks
//        bun scripts/maxed-specialist.ts <account> <leg>  plays one leg of this file
// Env: SUPPLIER  the holder of the kit maxed (scripts/aio-logistics.ts specialist-supplier), then the runners of the Body altar
//      (kit runecraft, --role=runner). TANKS  the two duel tanks of the Ranged leg, mode ranged-duel of the measurement cases.
//      MAXED_UNTIL=<leg> ends after that leg, MAXED_FROM=<leg> starts at it, for a measurement.
// The finished legs are in .practice/maxed-specialist/<account>.json, so a second start goes on with the next leg.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { finish, openBot } from '../packages/core/src/bot';
import { openBankOrChest } from '../packages/core/src/bank-trip';
import { formatStep } from '../packages/core/src/chain-step';
import { depositPack } from '../packages/core/src/deposit';
import type { Session } from '../packages/core/src/inprocess';
import { countById } from '../packages/core/src/inventory-count';
import { hasStopFile } from '../packages/core/src/practice-paths';
import { warmRoutePlans } from '../packages/core/src/route-plan';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { xpForLevel } from '../packages/planner/src/curve';
import { accountServer } from '../packages/core/src/quest-complete';
import { followWorldRoster } from '../packages/core/src/roster-feed';
import { censusExclude } from '../packages/core/src/site-census';
import { ownedAccounts } from '../packages/core/src/tradeguard';
import { isLiveWorld } from '../packages/core/src/websocket-proxy';
import { rechargePrayerNearest } from '../packages/core/src/altar';
import { PRAYER_ALTARS } from '../packages/core/src/altar-catalog';
import { getWorld } from '../packages/core/src/bot';
import { DUEL_RANGED_ENV } from '../packages/planner/src/specialists';
import { withdrawItemsBatchFast } from '../packages/workers/src/bank-artisan/burst';
import { equipBatchFastOrBot, unequipBatchFastOrBot } from '../packages/workers/src/combat/tick-combat';
import { fleetNames } from '../packages/workers/src/combat/survivability';
import { MAXED_RUNNERS, MAXED_BANK_TRADES, MAXED_CHICKEN_PEN, MAXED_START_KIT, type MaxedKitRow } from '../packages/workers/src/logistics/maxed-kit';
import { atCourse, onCourseWay, WildWatch } from './agility-wild-watch';
import { eatToFull } from './eat-to-full';
import { fastTradeExternalReceive, GLORY_IDS, parseExternalSuppliers, skillLevel } from './fast-skills-lib';
import { rubTeleport, skipTutorialFast, dropTutorialJunk, walkWaypointsSafe } from './gathering-specialist-lib';
import { holdAccount, type Danger } from './held-legs';
import { attackLineZ, entryLack, lineThreat } from '../packages/workers/src/combat/wild-line';
import { resolveInProcessStep } from './ironman-live-run/plan-row-live';
import { depositEverything, monsterGroups, sessionLeg, warmSlayerTrips } from './slayer-specialist';
import { MAXED_RINGS, maxedBars, maxedGems, maxedHerbs } from './maxed-stock';
import { runFletch99 } from './measure/haggis-first-five';
import { seaSlugAndFly } from './measure/haggis-stage4';
import { bankOpening, magePack, chargeLeg, knightPackLeg, OPENING_STEPS, ridgeExitLeg, slayerPackLeg, type BankOpening, type OpeningStep } from './measure/haggis-stage-seq';
import { runStockBankPrep, windToDraynor } from './measure/haggis-tt-prep';

const ROOT = resolve(import.meta.dir, '..');
type Play = (s: Session, stop: () => boolean, cap: number) => Promise<string | void>;
type Leg = { name: string } & ({ cap: number; play: Play } | { script: string; args: string[]; env?: Record<string, string> });

const DRAYNOR: [number, number, number] = [3092, 3243, 1];
const items = (rows: readonly (readonly [number, number])[]) => rows.map(([id, amount]) => ({ id, amount }));
/** The packs of the quests around Draynor and Falador (haggis-stage-seq.ts buildStagingPlan with the realistic bill). */
const OPENING: BankOpening = {
    stock: [], prayerGoal: 43, quest: true, kitchen: true, anvil: true, west: true, herb: true, woods: true, drops: false,
    vampire: items([[1917, 1], [2347, 1], [1550, 1], [563, 2], [554, 100], [556, 100], [562, 50], [385, 4], [2434, 1], [1712, 1], [1755, 1]]),
    falador: items([[434, 6], [436, 4], [440, 2], [1059, 1], [1985, 1], [2434, 1], [379, 4], [565, 30], [556, 153], [563, 1], [555, 1]]),
    druid: items([[2132, 1], [2134, 1], [2136, 1], [2138, 1]]),
    prep: s => runStockBankPrep(s, MAXED_RINGS), gems: maxedGems(), smithing: maxedBars(), herbs: maxedHerbs(),
};
/** The bows of the duels, the ring to the Duel Arena and the glory back. */
export const MAXED_DUEL_PACK = items([[841, 1], [857, 1], [861, 1], [884, 500], [892, 1500], [1731, 1], [2552, 1], [1712, 1]]);
/** The long walks of the quest legs, whose first plan holds a tick for more than 0.2 s. */
const LONG_WALKS = [[[3222, 3218], [3243, 3208]],
    [[3092, 3244], [2566, 3197]], [[3308, 3120], [2522, 3494]], [[2884, 3398], [3259, 3382]], [[2931, 3536], [3095, 3469]], [[2442, 4429], [2511, 3494]]] as const;
/** The planner makes other legs for another purse and for other teleport items, so each walk is planned with its pack. */
const RUNES = ['airrune', 'firerune', 'waterrune', 'staff_of_fire'], KEYS = ['dramen_staff', 'lawrune', 'airrune', 'firerune', 'dusty_key'];
const LATE = { magic: 99, ranged: 99, strength: 60, agility: 99, mining: 99, fishing: 99 };
const WALK_PACKS: readonly { from: readonly number[]; items: readonly string[]; coins: number; skills?: Record<string, number>; drained?: boolean }[] = [
    { from: [3222, 3092], items: RUNES, coins: 0, skills: { magic: 99, ranged: 99 } }, { from: [3308], items: [], coins: 0 }, { from: [3308], items: [], coins: 60_000 },
    { from: [2884], items: KEYS, coins: 0, skills: LATE, drained: true }, { from: [2931, 2442], items: KEYS, coins: 15_000, skills: LATE },
];
const tile = ([x, z, level = 0]: readonly [number, number, number?]) => ({ x, z, level });
const BLOOD_RUNE = 565, CHARGE_XP = 180 * 25;
/**
 * One cast of Charge takes 3 blood runes. A long fight with Kolodion takes more blood runes than its XP saves, and 2 spare casts were too few
 * in one of six runs. So the pack has 14 spare casts, or all blood runes of the bank.
 */
export const chargePack = (magicXp: number, banked: number) => magePack.map(i => i.id === BLOOD_RUNE
    ? { ...i, amount: Math.min(banked, 3 * (Math.ceil((xpForLevel(99) - magicXp) / CHARGE_XP) + 14)) } : i);
/** Only food goes into the Wilderness, so a death there costs the way back and nothing else. */
export const MAXED_WILD_FOOD = items([[385, 12]]);
/** From the bank of Edgeville to the gate of the Wilderness course. */
const TO_RIDGE: [number, number, number][] = [[3094, 3500, 3], [3100, 3559, 4], [3100, 3690, 6], [3040, 3820, 5], [3012, 3904, 3], [2998, 3916, 1]];

const missing = (offer: readonly { id: number; count: number }[], rows: readonly MaxedKitRow[]) =>
    rows.filter(r => countById(offer, r.certId ?? r.id) < r.count);
async function trade(s: Session, holder: string, rows: readonly MaxedKitRow[], waitFor: number): Promise<void> {
    const at = s.tick();
    let short = '';
    await fastTradeExternalReceive(s, [holder], {
        deadlineTick: at + waitFor, offerTimeoutTicks: 25,
        acceptOffer: offer => {
            const left = missing(offer, rows).map(r => `${r.id}:${countById(offer, r.certId ?? r.id)}/${r.count}`).join(' ');
            if (left !== short && offer.length) console.log(`MAXED_KIT_SHORT ${left || 'none'}`);
            short = left;
            return !left;
        },
    });
    console.log(`MAXED_KIT rows=${rows.length} ticks=${s.tick() - at}`);
}
/** The tutorial, Fletching 99 and Magic 7 at the chicken pen, then the bank of Draynor. */
const start: Play = async (s, stop) => {
    const holder = parseExternalSuppliers()[0]!;
    if (skillLevel(s, 'Fletching') < 99) {
        await skipTutorialFast(s, stop);
        await dropTutorialJunk(s, stop, s.sdk.getInventory().length);
        await walkWaypointsSafe(s, [[MAXED_CHICKEN_PEN.x, MAXED_CHICKEN_PEN.z, 1]], stop);
        if (!missing(s.sdk.getInventory(), MAXED_START_KIT.slice(1)).length) console.log('MAXED_KIT start kit held');
        else await trade(s, holder, MAXED_START_KIT, 1_500);
        if (!(await equipBatchFastOrBot(s, [1381], { stop })).ok) throw Error('Missing air staff');
        console.log('FLETCH ticks=' + await runFletch99(s, stop));
    }
    await windToDraynor(s, stop);
    return 'at Draynor';
};

async function packFromBank(s: Session, pack: readonly { id: number; amount: number }[], stop: () => boolean): Promise<void> {
    await depositEverything(s);
    const take = await withdrawItemsBatchFast(s, pack, { stop });
    const short = pack.filter(i => countById(s.sdk.getInventory(), i.id) !== i.amount);
    if (!take.ok || short.length) throw Error('pack ' + JSON.stringify({ take, short }));
    await s.bot.closeBank();
}
/** The bow kit from the bank of Draynor. The duel script goes on from the kit in the pack. */
const bows: Play = async (s, stop) => {
    await walkWaypointsSafe(s, [DRAYNOR], stop);
    await packFromBank(s, MAXED_DUEL_PACK, stop);
};
const toDraynor = (s: Session, stop: () => boolean) => rubTeleport(s, GLORY_IDS, /draynor/i,
    p => p.level === 0 && p.worldX >= 3098 && p.worldX <= 3115 && p.worldZ >= 3240 && p.worldZ <= 3260, stop);
const fromArena: Play = async (s, stop) => {
    await toDraynor(s, stop);
    await walkWaypointsSafe(s, [DRAYNOR], stop);
    const worn = s.sdk.getEquipment();
    if (worn.length && !await unequipBatchFastOrBot(s, worn.map(i => ({ slot: i.slot, id: i.id })), { stop })) throw Error('worn kit stays on');
    // The enchants of the next leg take their air runes from the staff.
    await packFromBank(s, items([[1381, 1]]), stop);
    if (!(await equipBatchFastOrBot(s, [1381], { stop })).ok) throw Error('Missing air staff');
};
const toCourse: Play = async (s, stop) => {
    const bank = async () => { await walkWaypointsSafe(s, [[3094, 3491, 2]], stop); await packFromBank(s, MAXED_WILD_FOOD, stop); };
    const lack = () => { const p = s.sdk.getState()!.player!, pray = s.sdk.getSkill('Prayer'); return entryLack({ hp: p.hp, maxHp: p.maxHp, prayer: pray?.level ?? 0, basePrayer: pray?.baseLevel ?? 1 }); };
    const player = s.sdk.getState()?.player, food = () => countById(s.sdk.getInventory(), 385);
    // After a flight on the way in, the account goes on from its tile and does not walk back to the bank.
    if (player && onCourseWay(player) && food() >= 6) {
        if (lack()?.startsWith('hp')) await eatToFull(s);
        if (!lack() && food() >= 6) return void await walkWaypointsSafe(s, TO_RIDGE.filter(([, z]) => z > player.worldZ), stop);
    }
    await bank();
    // HaggisMaxed went in with 55 of 89 Hitpoints and no Prayer points, and died.
    const meal = await eatToFull(s);
    if (lack()?.startsWith('prayer')) {
        const altar = await rechargePrayerNearest(s, await getWorld(), { destination: { x: 3094, z: 3491, level: 0 }, endLevel: 0 });
        if (!altar.ok) throw Error('altar ' + altar.detail);
        await bank();
    } else if (meal.eaten) await packFromBank(s, MAXED_WILD_FOOD, stop);
    console.log(`WILD_ENTRY hp=${meal.hp} eaten=${meal.eaten} lack=${lack()}`);
    if (lack()) throw Error('Wilderness entry: ' + lack());
    await walkWaypointsSafe(s, TO_RIDGE, stop);
};

/** The bank trades. A trade that is in the bank already does not come again. */
const kit: Play = async (s, stop) => {
    const holder = parseExternalSuppliers()[0]!;
    await toDraynor(s, stop);
    await walkWaypointsSafe(s, [DRAYNOR], stop);
    await depositEverything(s);
    for (const rows of MAXED_BANK_TRADES) {
        const bank = s.sdk.getState()?.bank?.items ?? [];
        if (!rows.some(r => countById(bank, r.id) < r.count)) continue;
        await s.bot.closeBank();
        await trade(s, holder, rows, 1_500);
        await depositEverything(s);
    }
};

const worker = (name: string, script: string, args: string[] = [], env: Record<string, string> = {}): Leg => ({ name, script, args, env });
/** The key trip ends with no points and with the runes of the Varrock Teleport. One named altar needs one plan, and the search over all altars holds a tick for 1.5 s. */
async function prayAtVarrock(s: Session): Promise<string> {
    const altar = await rechargePrayerNearest(s, await getWorld(), { altars: PRAYER_ALTARS.filter(a => a.name === 'Varrock South-East Chaos Altar') });
    if (!altar.ok) throw Error('altar ' + altar.detail);
    return `prayer=${altar.after}`;
}
const quest = (name: string, env: Record<string, string> = {}) =>
    worker(name, 'scripts/aio-quester.ts', ['sweep', name], { QUEST_SWEEP_STRICT_SOURCES: '1', ...env });
const opening = (step: OpeningStep): Leg => ({ name: step, cap: 4_000, play: (s, stop, cap) => bankOpening(s, stop, cap, OPENING, step) });

export const MAXED_LEGS: readonly Leg[] = [
    { name: 'start', cap: 2_000, play: start },
    worker('altars', 'scripts/runecraft-specialist.ts', [], { CAP: '6000', RC_BURSTS: '1' }),
    { name: 'kit', cap: 2_500, play: kit },
    { name: 'bows', cap: 200, play: bows },
    worker('ranged', 'scripts/ranged-specialist.ts', [], { ...DUEL_RANGED_ENV, CAP: '7000' }),
    { name: 'from-arena', cap: 300, play: fromArena },
    ...OPENING_STEPS.map(opening),
    worker('woods', 'scripts/generated/woodcutting.ts', [], {
        WC_GIVERS: '', WC_SITE: 'draynor', TARGET: '99', PRAYER_TARGET: '99', WC_BANK_BONES: '1', WC_BURY: '1', CAP: '9000' }),
    worker('fires', 'scripts/aio-skiller.ts', ['firemaking', 'order', 'TARGET_LEVEL=99', 'PROGRESSIVE=stock', 'CLEAR_PACK=1', 'TOOL_BUDGET=0', 'CAP=2500']),
    quest('arena'),
    { name: 'knight-pack', cap: 320, play: knightPackLeg },
    worker('knights', 'scripts/aio-skiller.ts', ['thieving', 'knights', 'TARGET_LEVEL=99', 'TICKS=6000', 'STUN_RELOG=0', 'STUN_SUPERHEAT_IRON=to80']),
    { name: 'charge', cap: 1_600, play: (s, stop, cap) => chargeLeg(s, stop, s.tick() + cap, banked => chargePack(s.sdk.getSkillXp('Magic') ?? 0, banked(BLOOD_RUNE))) },
    quest('desertrescue', { TOURIST_TRAP_PICKS: 'agility,agility', TOURIST_TRAP_STRENGTH: '1', QUEST_SPARE_MEALS: '3' }),
    quest('waterfall'),
    worker('mine', 'scripts/route/zoo-iron.ts', ['99']),
    { name: 'fish', cap: 4_500, play: async (s, stop, cap) => JSON.stringify(await seaSlugAndFly(s, stop, cap, 800)) },
    worker('cook', 'scripts/aio-skiller.ts', ['cooking', 'food', '3000', 'tuna,lobster,swordfish,shark', 'TARGET_LEVEL=99']),
    { name: 'to-course', cap: 900, play: toCourse },
    worker('agility', 'scripts/aio-skiller.ts', ['agility', 'order', 'wilderness', '99', 'AGI_POTION=0', 'AGI_MAX_LAPS=100', 'AGI_MAX_TICKS=8500', 'AGI_PROGRESS_TICKS=150', 'AGI_ENTRY_TICKS=400']),
    { name: 'ridge-exit', cap: 600, play: ridgeExitLeg },
    quest('zanaris', { QUEST_PRAYER_POTION: '1' }),
    { name: 'slayer-pack', cap: 400, play: slayerPackLeg },
    worker('dusty-key', 'scripts/aio-quester.ts', ['dusty-key']),
    { name: 'pray', cap: 300, play: prayAtVarrock },
    worker('slayer', 'scripts/route/slayer-training.ts', ['99', 'CAP=150000'], { SLAYER_VIALS_FIRST: '1', SLAYER_GROWN_DRAGONS: '1' }),
];

const progressFile = (account: string) => join(ROOT, '.practice', 'maxed-specialist', `${account.toLowerCase()}.json`);
function readDone(account: string): string[] {
    const file = progressFile(account);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { done: string[] }).done : [];
}
function writeDone(account: string, done: readonly string[]): void {
    mkdirSync(dirname(progressFile(account)), { recursive: true });
    writeFileSync(progressFile(account), JSON.stringify({ done }) + '\n');
}

/** The feed of the live world shows a killer about 16 seconds before it is near the course. */
let feedWatch: WildWatch | undefined, fledAt = 90;
/** A player of another owner who can attack us in the Wilderness, now or after the next steps to the north, or who comes to the course or to the way there. */
function lineWatch(account: string): (s: Session) => Danger | null {
    const server = accountServer(account), live = isLiveWorld(server);
    // On a practice world each bot of the world is an owned account, the hunter of a case too.
    const ours = new Set([...fleetNames(), ...(live ? ownedAccounts(server!) : [])].map(n => n.toLowerCase()));
    if (live) feedWatch = new WildWatch(censusExclude({ site: 'wild-laps', account, owned: [...ours] }), followWorldRoster);
    let last = 0;
    return s => {
        const state = s.sdk.getState(), at = state?.player;
        if (!at) return null;
        const north = at.worldZ >= last;
        last = at.worldZ;
        if (feedWatch && onCourseWay(at)) {
            const name = feedWatch.wayHunters(state as never, at.combatLevel, at)[0];
            if (name) {
                fledAt = at.combatLevel;
                const combat = feedWatch.combatOf(name) ?? state.nearbyPlayers?.find(p => p.name === name)?.combatLevel ?? at.combatLevel;
                return { text: `${name} (combat ${combat}) comes to ${at.worldX},${at.worldZ}`, name, line: attackLineZ(combat - at.combatLevel) };
            }
            // On the course the feed decides alone: the laps go on while a killer only stands south of it.
            if (feedWatch.fresh() && atCourse(at)) return null;
        }
        const other = lineThreat(at, state.nearbyPlayers ?? [], ours, north);
        if (other) fledAt = at.combatLevel;
        return other && { text: `${other.name} (combat ${other.combatLevel}) at ${other.x},${other.z}`, name: other.name, line: other.line };
    };
}

/** The suppliers of a leg: the tanks for the duels, else the holder and the runners. */
export async function helpersOf(leg: string, env: Readonly<Record<string, string | undefined>> = process.env): Promise<Record<string, string>> {
    const practice = !!env.PRACTICE_SUPPLIER, all = parseExternalSuppliers(env);
    const tanks = practice ? all.slice(1 + MAXED_RUNNERS) : (env.TANKS ?? '').split(',').map(t => t.trim()).filter(Boolean);
    const names = (leg === 'ranged' ? tanks : all.slice(0, 1 + MAXED_RUNNERS)).join(','), key = practice ? 'PRACTICE_' : '';
    // The runners go on while the account is logged out, so its clock reads the ticks of the practice world.
    return { [key + 'SUPPLIER']: names, [key + 'TANKS']: tanks.join(','), ...(practice ? { PRACTICE_TICK_PORT: String((await import('../packages/practice/src/rehearse')).ISOLATED.save) } : {}) };
}

async function runLegs(account: string): Promise<void> {
    for (const key of ['CAP', 'TARGET']) delete process.env[key];
    const from = process.env.MAXED_FROM ?? MAXED_LEGS[0]!.name, until = process.env.MAXED_UNTIL ?? 'slayer';
    const danger = lineWatch(account), done = readDone(account).slice();
    const held = holdAccount(account, { danger, clear: () => feedWatch ? feedWatch.clear(fledAt, 45_000, undefined, undefined, true) : Bun.sleep(90_000) });
    await warmSlayerTrips(LATE, ['rope', 'glarials_amulet_waterfall_quest', 'dusty_key']);
    const walks = LONG_WALKS.map(([a, b]) => [tile(a), tile(b)] as const);
    // The key trip ends with no Prayer points. Combat 80 to 90 with Hitpoints 60 to 96: the levels from the end of the Ranged leg to the first Slayer task.
    for (const w of WALK_PACKS) for (const who of w.drained ? monsterGroups([90, 85], [92, 45], 0) : monsterGroups([88, 80], [96, 60])) {
        await warmRoutePlans(walks.filter(([from]) => w.from.some(x => x === from.x)), w.items, { ...who, coins: w.coins, prayer: w.drained ? 0 : 90, skills: w.skills });
    }
    let total = 0;
    for (const leg of MAXED_LEGS.slice(MAXED_LEGS.findIndex(l => l.name === from)).filter(l => !done.includes(l.name))) {
        if (hasStopFile(account, ROOT)) return held.end(false, 'stop file');
        const at = held.tick();
        const step = await resolveInProcessStep(formatStep('play' in leg
            ? { script: 'scripts/maxed-specialist.ts', args: [leg.name], env: await helpersOf(leg.name) } : { script: leg.script, args: leg.args, env: { ...await helpersOf(leg.name), ...leg.env } }));
        const result = await held.run(step), ticks = held.tick() - at;
        total += ticks;
        console.log(`MAXED_LEG ${leg.name} ticks=${ticks} total=${total} ${result.slice(0, 260)}`);
        if (!/^RESULT ok\b/.test(result)) return held.end(false, `leg ${leg.name}: ${result.replace(/^RESULT fail\s*/, '')}`);
        done.push(leg.name);
        writeDone(account, done);
        if (leg.name === until && until !== 'slayer') return held.end(true, `Maxed legs to ${until}`);
    }
    return held.end(true, 'Maxed legs=' + done.length);
}

if (import.meta.main) {
    const [account, name] = process.argv.slice(2);
    const leg = MAXED_LEGS.find(l => l.name === name);
    if (!account || (name && !(leg && 'play' in leg))) throw Error('usage: maxed-specialist.ts <account> [leg]');
    if (leg && 'play' in leg) await sessionLeg(account, leg.name, leg.cap, leg.play, 'maxed');
    else await runLegs(account);
}
