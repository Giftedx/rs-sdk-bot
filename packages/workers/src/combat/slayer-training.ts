// Turael's task table, slayer_category and the corresponding server map NPC spawns.
// The master and gem dialogues expose the assignment. The two permanent Slayer varps do not transmit.
import { accountOf, finish, getWorld, openBot, sessionDied } from '../../../core/src/bot';
import { ensureBankOpen, findNearestBank } from '../../../core/src/bank-trip';
import { inWilderness } from '../../../core/src/danger';
import { depositPack } from '../../../core/src/deposit';
import { PLAIN_FOOD } from '../../../core/src/eat-guard';
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { applyOpenBoardStyle } from '../../../core/src/open-board-style';
import { wornWeaponStyle } from '../../../core/src/opponent';
import { stopFilePaths } from '../../../core/src/practice-paths';
import { hasSessionPrayerGuard, PROTECT, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { isLevelUpDialog } from '../../../core/src/tick-burst';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { expandPath, goTo, sessionWalker, walkPath, type PathDeps } from '../../../core/src/walk';
import { xpForLevel } from '../../../core/src/xp-curve';
import type { CombatEvent, NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { isStopFilePresent } from '../stop';
import { reconcileCombatLoadout } from './gear';
import { inMorytania, leaveMorytania, onMorytaniaSurface, reachStart } from '../quest/sweep-travel';
import { attackNpcNonBlocking, equipBatchFastOrBot, findAttackOp, isNpcTargetingMe, isNpcTargetingOtherPlayer, rechargeCombatAltarIfLow, resolveSelfSlot, withdrawFastOrBot } from './tick-combat';

type Point = { x: number; z: number; level: number };
type Camp = Point & { ids: readonly number[] };
const camp = (x: number, z: number, ids: number[], level = 0): Camp => ({ x, z, ids, level });
const TURAEL = { x: 2931, z: 3536, level: 0 };
const GEM = 4155, EARMUFFS = 4166, ROPE = 954, ANTIDOTE = 175;
export const SLAYER_CAMPS = {
    monkeys: camp(2920, 3027, [132]),
    spiders: camp(3167, 3247, [59, 61]),
    dwarves: camp(3016, 3448, [118, 206]),
    // small_bat has a dedicated ai_spawn that skips the generic combat XP multiplier.
    bats: camp(2586, 3475, [78]),
    // Nine brown bears east of Ardougne, with a four-tile wander range.
    bears: camp(2703, 3337, [105]),
    ghosts: camp(2465, 3220, [491]),
    kalphite: camp(3493, 9510, [1153], 2),
    dogs: camp(2659, 3478, [99]),
    goblins: camp(2954, 3500, [298, 299]),
    // Six wolves on the same side of the battlefield, away from White Wolf Mountain's switchbacks.
    wolves: camp(2470, 3274, [95]),
    // Six short-roaming skeletons south of the Edgeville Wilderness gate respawn in 70 ticks.
    skeletons: camp(3096, 9900, [91]),
    'crawling hands': camp(3417, 3570, [1648, 1653, 1654]),
    banshees: camp(3433, 3552, [1612]),
    werewolves: camp(3485, 3489, [1024, 1025, 1026, 1027, 1028, 1029, 1030, 1031, 1032, 1033, 1034, 1035]),
    // The Druidic Ritual gathering route reaches the Port Sarim giant rats outside the fenced pen.
    rats: camp(2999, 3194, [87, 47]),
    cows: camp(3029, 3305, [81]),
    birds: camp(3018, 3294, [41]),
    scorpions: camp(3292, 3297, [107]),
    // West Ardougne needs a quest crossing. The four armed zombies in m48_154 are south of the Wilderness gate.
    zombies: camp(3124, 9861, [75]),
    'cave crawlers': camp(2784, 9998, [1600, 1601, 1602, 1603]),
};
type Task = { name: keyof typeof SLAYER_CAMPS; left: number };

export function readSlayerTask(text: string): Task | 'unassigned' | undefined {
    const line = text.toLowerCase().replace(/(?:\||\\n|\s)+/g, ' ');
    if (line.includes('you need something new to hunt.')) return 'unassigned';
    const first = /start you off hunting ([a-z ]+), you'll need to kill (\d+) of them/.exec(line);
    const next = /your new task is to kill (\d+) ([a-z ]+)\./.exec(line);
    const resume = /currently assigned to kill ([a-z ]+); only (\d+) more to go/.exec(line);
    const name = first?.[1] ?? next?.[2] ?? resume?.[1];
    if (!name) return;
    const left = Number(first?.[2] ?? next?.[1] ?? resume?.[2]);
    if (!Object.hasOwn(SLAYER_CAMPS, name) || !Number.isSafeInteger(left) || left < 1) throw Error('unsupported Slayer assignment ' + name);
    return { name: name as Task['name'], left };
}

const GEM_CHOICE = /^(how am i doing so far\?|that's all thanks\.?)$/i;
const MASTER_CHOICE = /^(who are you\?|never heard of you\.*|wow, can you teach me\?|i need another assignment\.?|no that's okay, i'll take a task from you\.?|okay, great!)$/i;

const dialogueCursor = (s: Session) => Math.max(0, ...(s.sdk.getState()?.recentDialogs ?? []).map(d => d.observationId ?? 0));

// StateCollector publishes the page text in recentDialogs, sometimes a tick after the options.
// Read only pages that arrived after this interaction. A previous task can still be in the list.
export async function readSlayerDialogue(s: Session, gem: boolean, stop: () => boolean, cursor: number): Promise<Task | 'unassigned'> {
    let result: Task | 'unassigned' | undefined;
    let sent: string | undefined;
    let canRetryApproach = !gem;
    const start = s.tick();
    while (!stop() && s.tick() - start < 65) {
        for (const entry of s.sdk.getState()?.recentDialogs ?? []) {
            if ((entry.observationId ?? 0) > cursor) {
                canRetryApproach = false;
                result ??= readSlayerTask(entry.text.join(' '));
            }
        }
        const d = s.sdk.getDialog();
        if (d?.isOpen) {
            canRetryApproach = false;
            const text = [d.text, ...(d.allComponents ?? []).map(c => c.text)].filter(Boolean).join(' ');
            result ??= readSlayerTask(text);
            const page = d.pageId ?? JSON.stringify([text, d.options]);
            if (!d.isWaiting && sent !== page) {
                const choice = d.options.find(o => (gem ? GEM_CHOICE : MASTER_CHOICE).test(o.text.trim()));
                if (!choice && (d.options.length > 1 || (d.options.length && !/continue/i.test(d.options[0]!.text)))) {
                    throw Error('unexpected Slayer dialogue choices');
                }
                const click = choice ? await s.sdk.clickDialogByText(choice.text) : await s.sdk.sendClickDialog(d.options[0]?.index ?? 0);
                if (!click.success) throw Error('Slayer dialogue rejected: ' + click.message);
                sent = page;
            }
        } else if (result) {
            return result;
        } else if (canRetryApproach && s.tick() - start >= 6) {
            // A moving Turael can keep the approach active without opening a page.
            // Reacquire once, only before the first page, inside the original deadline.
            const npc = s.sdk.getState()?.nearbyNpcs.find(n => n.id === 70 && n.name === 'Turael');
            if (!npc || !(await s.sdk.sendInteractNpc(npc.index, 1)).success) throw Error('Turael approach lost');
            canRetryApproach = false;
        }
        await waitTicks(s, 1);
    }
    throw Error('Slayer assignment not observed');
}

// A late respawn can put the last hit and the server's XP queue across the no-credit deadline.
// Only positive player damage to this victim buys time. Repeated clicks and other combat do not.
export function slayerCreditStalled(now: number, since: number, victim: number | undefined, events: readonly CombatEvent[] = []): boolean {
    if (now - since < 85) return false;
    if (victim === undefined || now - since >= 125) return true;
    // Four missed swings can separate the last damaging hit from the kill. Allow
    // up to five 4t swings only with two distinct damage ticks in the last six.
    let first: number | undefined, latest = -Infinity;
    for (const e of events) {
        if (e.type !== 'damage_dealt' || e.sourceType !== 'player' || e.targetType !== 'npc' ||
            e.targetIndex !== victim || !(e.damage > 0 && e.tick <= now && e.tick >= now - 24)) continue;
        if (now - e.tick <= 12) return false;
        first ??= e.tick;
        latest = Math.max(latest, e.tick);
        if (first !== e.tick && now - latest <= 20) return false;
    }
    return true;
}

export function slayerTarget(s: Session, site: Camp, victim?: number, plan?: PathDeps['plan']): NearbyNpc | undefined {
    const st = s.sdk.getState();
    if (!st || st.player?.level !== site.level) return;
    const self = resolveSelfSlot(st, s.client);
    const from = { x: st.player.worldX, z: st.player.worldZ };
    const radius = 15;
    const candidates = st.nearbyNpcs.flatMap(n => {
        const defending = isNpcTargetingMe(st, n, self);
        if (n.reachable === false || !site.ids.includes(n.id) || n.hp === 0 || findAttackOp(n) === undefined ||
            isNpcTargetingOtherPlayer(st, n, self) || (n.inCombat && !defending)) return [];
        const to = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z };
        // A worker can step beyond the camp boundary while the player closes. Finish a short pursuit
        // within one camp diameter, but never start a new pull outside the original radius.
        const pursuing = n.index === victim;
        const limit = plan && (pursuing || defending) ? 2 * radius : radius;
        if (Math.max(Math.abs(to.x - site.x), Math.abs(to.z - site.z)) > limit) return [];
        return [{ n, defending, pursuing, to }];
    }).sort((a,b) => Number(b.defending) - Number(a.defending) ||
        Number(b.pursuing) - Number(a.pursuing) || a.n.distance - b.n.distance);
    if (!plan) return candidates[0]?.n;
    // The client's reachable flag includes the 153-tile route through the Soldier tunnels.
    // Validate the priority target first. Only search for alternatives if it cannot be pursued.
    let best: NearbyNpc | undefined, shortest = 2 * radius + 1;
    for (const { n, to, pursuing, defending } of candidates) {
        if (n.distance >= shortest) continue;
        if (to.x === from.x && to.z === from.z) return n;
        const corners = plan(site.level, from, to);
        const end = corners.at(-1);
        if (!end || end.x !== to.x || end.z !== to.z) continue;
        const steps = expandPath(from, corners).length;
        if (steps >= shortest) continue;
        if (defending || pursuing) return n;
        best = n;
        shortest = steps;
    }
    return best;
}

const near = (s: Session, goal: Point, radius: number) => {
    const p = s.sdk.getState()?.player;
    return p && p.level === goal.level && Math.max(Math.abs(p.worldX - goal.x), Math.abs(p.worldZ - goal.z)) <= radius;
};

const CAVE = { x: 2796, z: 3615, level: 0 }, BURROW = { x: 3226, z: 3108, level: 0 };
const CAVE_EXIT = { x: 2808, z: 10002, level: 0 }, BURROW_EXIT = { x: 3483, z: 9510, level: 2 };
const EDGE_EXIT = { x: 3096, z: 3467, level: 0 };
const EDGE_CAMPS: readonly Point[] = [SLAYER_CAMPS.zombies, SLAYER_CAMPS.skeletons];
type Walk = (p: Point, tolerance: number) => Promise<void>;

async function travel(s: Session, dest: Point, radius: number, stop: () => boolean) {
    if (stop()) throw Error('Slayer travel stopped');
    if (near(s, dest, radius)) return;
    const ac = new AbortController();
    const off = s.onTick(() => { if (stop()) ac.abort(); });
    try {
        const world = await getWorld();
        const p = s.sdk.getState()?.player;
        if (!p) throw Error('Slayer travel needs player location');
        const east = onMorytaniaSurface({ worldX: dest.x, worldZ: dest.z, level: dest.level });
        if (east && !onMorytaniaSurface(p)) {
            // Use the scripted barrier before the walker approaches the tower's double doors.
            await reachStart(s, world, dest.z >= 3536 ? { x: 3428, z: 3534, level: 0 } : dest);
        } else if (!east && inMorytania(p)) {
            const exit = await leaveMorytania(s);
            if (!exit.ok) throw Error(exit.detail ?? 'Slayer Paterdomus exit failed');
        }
        if (stop()) throw Error('Slayer travel stopped');
        if (near(s, dest, radius)) return;
        if (EDGE_CAMPS.includes(dest) || dest === EDGE_EXIT) {
            // The Edgeville floor trapdoor requires the native combat crossing, including its reverse ladder.
            const { createEdgevilleTravel } = await import('./survivability');
            const walker = await sessionWalker(s);
            const edge = createEdgevilleTravel(s);
            try {
                const ground = async (x: number, z: number, tol: number) => {
                    if (near(s, { x, z, level: 0 }, tol)) return true;
                    return (await walkPath(walker, [{ x, z, tol }], { signal: ac.signal, maxTicks: 180 })).ok;
                };
                if (!await edge.walk(s, 'giant', dest, ground, stop, radius)) throw Error('Slayer Edgeville crossing failed');
                return;
            } finally { edge.close(); }
        }
        const step = await goTo(s, world, dest, accountOf(s), { legTimeoutTicks: 120, signal: ac.signal });
        if (stop()) throw Error('Slayer travel stopped');
        if (!step.ok && !near(s, dest, radius)) throw Error('Slayer travel failed at ' + dest.x + ',' + dest.z + ': ' + step.reason + ' ' + (step.detail ?? ''));
    } finally { off(); }
}

async function passage(s: Session, walk: Walk, here: Point, there: Point, id: number) {
    await walk(here, 2);
    const find = (key: number) => s.sdk.getState()?.nearbyLocs.find(l => l.id === key && Math.abs(l.x - here.x) <= 2 && Math.abs(l.z - here.z) <= 2);
    if (id === 3828 && !find(id)) {
        const bare = find(3827), rope = s.sdk.getInventory().find(i => i.id === ROPE);
        if (!bare || !rope) throw Error('Kalphite entrance needs rope');
        if (!(await s.sdk.sendUseItemOnLoc(rope.slot, bare.x, bare.z, bare.id)).success ||
            !await waitUntil(s, () => !!find(id), { timeoutTicks: 10 })) throw Error('Kalphite rope not attached');
    }
    const loc = find(id);
    if (!loc || !(await s.sdk.sendInteractLoc(loc.x, loc.z, id, 1)).success ||
        !await waitUntil(s, () => !!near(s, there, 3), { timeoutTicks: 10 })) throw Error('Slayer passage failed ' + id);
}

async function leaveCamp(s: Session, walk: Walk) {
    if (EDGE_CAMPS.some(site => near(s, site, 18))) await walk(EDGE_EXIT, 2);
    if (near(s, CAVE_EXIT, 50)) await passage(s, walk, CAVE_EXIT, CAVE, 4500);
    if (near(s, BURROW_EXIT, 35)) {
        await passage(s, walk, BURROW_EXIT, BURROW, 3829);
        // shantay_pass.rs2 oploc1 returns north free. The paid guard transport is southbound only.
        await walk({ x: 3304, z: 3115, level: 0 }, 1);
        const gate = s.sdk.getState()?.nearbyLocs.find(l => l.id === 4031);
        if (!gate || !(await s.sdk.sendInteractLoc(gate.x, gate.z, gate.id, 1)).success ||
            !await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) >= 3118, { timeoutTicks: 10 })) {
            throw Error('Slayer Shantay exit not confirmed');
        }
    }
}

async function assignment(s: Session, walk: Walk, stop: () => boolean, resume: boolean): Promise<Task> {
    const gem = s.sdk.getInventory().find(i => i.id === GEM);
    if (resume && gem) {
        const cursor = dialogueCursor(s);
        if (!(await s.sdk.sendUseItem(gem.slot, 1)).success) throw Error('Slayer gem rejected');
        const active = await readSlayerDialogue(s, true, stop, cursor);
        if (active !== 'unassigned') return active;
    }
    if (!gem && s.sdk.getInventory().length >= 28) throw Error('reserve one slot for the enchanted gem');
    await leaveCamp(s, walk);
    await walk(TURAEL, 3);
    const master = s.sdk.getState()?.nearbyNpcs.find(n => n.id === 70 && n.name === 'Turael');
    const cursor = dialogueCursor(s);
    if (!master || !(await s.sdk.sendInteractNpc(master.index, 1)).success) throw Error('Turael unavailable');
    const task = await readSlayerDialogue(s, false, stop, cursor);
    if (task === 'unassigned' || !s.sdk.getInventory().some(i => i.id === GEM)) throw Error('missing Slayer task or enchanted gem');
    return task;
}

export function slayerGoal(skill: {baseLevel: number; experience: number} | null, target: number): boolean {
    if (!Number.isSafeInteger(target) || target < 2 || target > 99) throw Error('invalid Slayer target');
    if (!skill || !Number.isFinite(skill.experience)) throw Error('Slayer skill unavailable on this SDK');
    return skill.baseLevel >= target && skill.experience >= xpForLevel(target);
}

const PASS = 1854;
// anti_poison.rs2 grants 20 or 5 timers of 30 ticks. Allow one in-flight timer,
// six ticks to renew and three ticks for consume_effects.rs2 before the next attack.
const antidotes = [[2448, 181, 183, 185], [2446, ANTIDOTE, 177, 179]].flatMap((ids, strength) =>
    ids.map((id, i) => {
        const duration = (strength === 0 ? 19 : 4) * 30 - 6;
        return { id, next: ids[i + 1] ?? 229, duration, cover: (duration - 3) * (4 - i) };
    }));
const cover = (items: Stock) => antidotes.reduce((ticks, d) => ticks + countById(items, d.id) * d.cover, 0);
const bottle = antidotes.find(d => d.id === ANTIDOTE)!.cover;
// Budget one crawler respawn cycle per credit plus passage in and out. Check again
// between kills because a contested spawn or slow kill can run past this estimate.
const crawlerBudget = (left: number) => 30 * left + 60;
// extra:slayer-crawlers-full spends up to 12 points in 50 kills. Keep the four-point
// stop reserve and the ordinary assignment floor even on a short gem resume.
export const crawlerPrayer = (left: number) => Math.max(12, 4 + Math.ceil(12 * left / 50));
function antidoteWithdrawals(pack: Stock, bank: Stock, budget: number) {
    let missing = budget - cover(pack);
    const requests: {id: number; amount: number}[] = [];
    for (const d of antidotes) {
        if (missing <= 0) break;
        const amount = Math.min(countById(bank, d.id), Math.ceil(missing / d.cover));
        if (amount > 0) requests.push({ id: d.id, amount });
        missing -= amount * d.cover;
    }
    return requests;
}

async function bankAntidotes(s: Session, walk: Walk, stop: () => boolean, budget: number) {
    const state = s.sdk.getState(), p = state?.player;
    if (!p || stop()) throw Error('Slayer bank start unknown or stopped');
    if (!state.bank.isOpen) await walk(findNearestBank({ x: p.worldX, z: p.worldZ, level: p.level }).coord, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer bank unavailable');
    try {
        await depositPack(s, i => i.id !== 229);
        const inv = s.sdk.getInventory();
        const requests = antidoteWithdrawals(inv, s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], budget);
        const before = cover(inv);
        if (requests.length && (!(await withdrawFastOrBot(s, requests)).ok || cover(s.sdk.getInventory()) <= before)) {
            throw Error('Slayer antipoison withdrawal failed');
        }
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
}

// The paid Shantay crossing requires a pass even if the rope is already in the pack.
export async function slayerSupplies(s: Session, name: Task['name'], walk: Walk, stop: () => boolean, left = 12) {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const fromMaster = name === 'banshees' && !s.sdk.getEquipment().some(i => i.id === EARMUFFS) && !held(EARMUFFS);
    const buy = async (shop: RegExp, where: Point, id: number, total: number) => {
        const amount = total - held(id);
        if (amount <= 0) return;
        await walk(where, 3);
        if (stop() || !(await s.bot.openShop(shop)).success) throw Error('Slayer supply shop unavailable ' + shop.source);
        try {
            const item = s.sdk.getState()?.shop.shopItems.find(i => i.id === id);
            const cash = held(995);
            if (stop() || !item || item.count < amount || item.buyPrice <= 0 || item.buyPrice * amount > cash - 60 ||
                s.sdk.getInventory().length + amount > 28) throw Error('Slayer stock, cash or pack space short for ' + id);
            await s.bot.buyFromShop(item, amount);
            if (!await waitUntil(s, () => held(id) >= total && held(995) < cash, { timeoutTicks: 8 })) throw Error('Slayer purchase unobserved ' + id);
        } finally { await s.bot.closeShop(); }
    };
    if (fromMaster) await buy(/^Turael$/i, TURAEL, EARMUFFS, 1);
    if (name === 'cave crawlers') {
        const budget = crawlerBudget(left);
        const deficit = () => Math.ceil((budget - cover(s.sdk.getInventory())) / bottle);
        if (deficit() <= 0) return;
        await leaveCamp(s, walk);
        if (cover(s.bankView?.() ?? []) || s.sdk.getInventory().length + deficit() > 28) {
            await bankAntidotes(s, walk, stop, budget);
        }
        if (deficit() > 0) await buy(/^Jiminua$/i, { x: 2767, z: 3122, level: 0 }, ANTIDOTE, held(ANTIDOTE) + deficit());
        if (deficit() > 0) throw Error('Slayer antipoison shortage after resupply');
    }
    if (name === 'kalphite' && !near(s, BURROW_EXIT, 35)) {
        await buy(/^Arhein$/i, { x: 2803, z: 3430, level: 0 }, ROPE, 1);
        await buy(/^Shantay$/i, { x: 3304, z: 3123, level: 0 }, PASS, 1);
    }
}

async function antipoison(s: Session): Promise<number> {
    const inv = s.sdk.getInventory();
    const dose = antidotes.find(d => countById(inv, d.id));
    const potion = inv.find(i => i.id === dose?.id);
    const drink = potion?.optionsWithIndex.find(o => /^drink$/i.test(o.text));
    if (!dose || !potion || !drink) throw Error('Slayer needs antipoison');
    const sent = s.tick();
    if (!(await s.sdk.sendUseItem(potion.slot, drink.opIndex)).success ||
        !await waitUntil(s, () => s.sdk.getInventory().some(i => i.slot === potion.slot && i.id === dose.next), { timeoutTicks: 6 })) {
        throw Error('Slayer antipoison dose unconfirmed');
    }
    const expires = s.tick() + dose.duration;
    // consume_effects.rs2 delays through the dose message. The slot changes before inputs resume.
    const delay = sent + 3 - s.tick();
    if (delay > 0) await waitTicks(s, delay);
    return expires;
}

async function hunt(s: Session, task: Task, done: () => boolean, stop: () => boolean, walk: Walk): Promise<number> {
    const site = SLAYER_CAMPS[task.name];
    const cave = task.name === 'cave crawlers';
    const burrow = task.name === 'kalphite';
    await slayerSupplies(s, task.name, walk, stop, task.left);
    const muffs = () => s.sdk.getEquipment().some(i => i.id === EARMUFFS);
    if (task.name === 'banshees' && !muffs()) {
        if (!(await equipBatchFastOrBot(s, [EARMUFFS], { stop })).ok || !muffs()) throw Error('equip earmuffs before banshees');
    }
    let safeUntil = Infinity;
    const enterCave = async () => {
        const inside = near(s, CAVE_EXIT, 50);
        if (!inside) await walk(CAVE, 2);
        safeUntil = await antipoison(s);
        if (!inside && !stop()) await passage(s, walk, CAVE, CAVE_EXIT, 4499);
    };
    if (cave) await enterCave();
    if (stop()) return 0;
    if (burrow && !near(s, BURROW_EXIT, 35)) await passage(s, walk, BURROW, BURROW_EXIT, 3828);
    await walk(site, 4);
    const plan = burrow ? (await sessionWalker(s)).plan : undefined;
    const xp = () => s.sdk.getSkill('Slayer')?.experience ?? -1;
    let credited = 0, last = xp(), since = s.tick(), victim: number | undefined, lostAt: number | undefined;
    let repositioned = false;
    const prayer = protectSessionPrayer(s.sdk, PROTECT.melee);
    try {
        while (!stop()) {
            const state = s.sdk.getState();
            const player = state?.player;
            if (!state || !player || xp() < last) throw Error('Slayer state lost');
            if (xp() > last) {
                last = xp();
                since = s.tick();
                repositioned = false;
                credited++;
                victim = undefined;
                lostAt = undefined;
                if (credited === task.left || done()) return credited;
                if (cave && safeUntil - s.tick() < 100 && !cover(s.sdk.getInventory())) {
                    await slayerSupplies(s, task.name, walk, stop, task.left - credited);
                    await enterCave();
                    await walk(site, 4);
                    since = s.tick();
                    continue;
                }
            }
            if (slayerCreditStalled(s.tick(), since, victim, state.combatEvents)) {
                throw Error('no Slayer credit after ' + (s.tick() - since) + ' ticks on ' + task.name);
            }
            if (task.name === 'banshees' && !muffs()) throw Error('earmuffs missing');
            if (s.tick() >= safeUntil) {
                safeUntil = await antipoison(s);
                continue; // Refresh combat state after the drink delay.
            }
            const active = state.nearbyNpcs.find(n => n.index === victim && n.hp !== 0 && site.ids.includes(n.id));
            const levelUp = isLevelUpDialog(state);
            if (levelUp && active) {
                const sentAt = s.tick();
                await attackNpcNonBlocking(s, active, { xp, stop });
                if (s.tick() !== sentAt) continue;
            } else if (!active || player.combat?.targetType !== 'npc' || player.combat.targetIndex !== victim) {
                // A dying NPC loses its target before the server queues Slayer credit. Do not pull the next
                // spawn across the last kill of a task.
                if (victim !== undefined && !active) lostAt ??= s.tick();
                const canPull = victim === undefined || active || s.tick() - (lostAt ?? s.tick()) >= 3;
                const target = canPull ? slayerTarget(s, site, victim, plan) : undefined;
                // An attack clears the level-up modal. After kill credit the next valid pull
                // does both jobs. Keep Continue for a camp with no eligible target.
                if (levelUp && !target) {
                    const sentAt = s.tick();
                    await s.sdk.sendClickDialog(0);
                    if (s.tick() !== sentAt) continue;
                }
                // A pursuit can end outside sight of the spawn cluster or inside a fenced enclosure.
                // Use the door-aware walker once per kill, then wait for a reachable target without spamming OpNpc.
                if (!levelUp && canPull && !repositioned && !target && !near(s, site, 2)) {
                    repositioned = true;
                    await walk(site, 2);
                    continue;
                }
                if (target) {
                    await applyOpenBoardStyle(s.sdk, 'Slayer', 'focus-last-melee');
                    if (stop() || done()) break;
                    const sentAt = s.tick();
                    const hit = await attackNpcNonBlocking(s, target, { xp, stop });
                    if (hit.success) { victim = target.index; lostAt = undefined; }
                    if (s.tick() !== sentAt) continue;
                }
            }
            await waitTicks(s, 1);
        }
        throw Error('Slayer hunt stopped');
    } finally { prayer.release(); }
}

type Stock = readonly {id: number; count: number}[];
export function slayerTrainSkill(level: (skill: string) => number) {
    return ['Attack', 'Strength', 'Defence'].sort((a, b) => level(a) - level(b))[0]!;
}

export function slayerWithdrawals(pack: Stock, bank: Stock, magic = 1) {
    const requests: {id: number; amount: number}[] = [];
    const take = (id: number, amount: number) => {
        const n = Math.min(amount, countById(bank, id));
        if (n > 0) requests.push({ id, amount: n });
        return Math.max(n, 0);
    };
    take(995, 15_000 - countById(pack, 995));
    for (const id of [GEM, ROPE, PASS, EARMUFFS]) take(id, 1 - countById(pack, id));
    requests.push(...antidoteWithdrawals(pack, bank, 2 * bottle));
    // Camelot and Falador share the same law and air stacks. Load up to the
    // cook-catherby stock in one visit so later tasks need no bank stop per pair.
    const have = (id: number) => countById(pack, id);
    const owned = (id: number) => have(id) + countById(bank, id);
    const pair = Math.min(2, owned(563), Math.floor(owned(556) / 3));
    const casts = magic >= 45 ? Math.max(pair, Math.min(15, owned(563), Math.floor(owned(556) / 5))) : pair;
    if (magic >= 25 && casts && (owned(554) || (magic >= 31 && owned(557)) ||
        (magic >= 37 && owned(555)) || (magic >= 45 && owned(556) >= 5))) {
        take(563, casts - have(563));
        take(556, casts * (magic >= 45 ? 5 : 3) - have(556));
        take(554, casts - have(554));
        if (magic >= 31) take(557, casts - have(557));
        if (magic >= 37) take(555, casts - have(555));
    }
    let need = 6 - countById(pack, PLAIN_FOOD);
    for (const id of [385, 373, 379, 365, 361, 329, ...PLAIN_FOOD.filter(n => ![385, 373, 379, 365, 361, 329].includes(n))]) {
        if (need <= 0) break;
        need -= take(id, need);
    }
    return requests;
}

const armed = (s: Session) => {
    const weapon = s.sdk.getEquipment().find(i => i.slot === 3);
    return !!weapon && wornWeaponStyle(weapon.id) === 'melee';
};

async function provision(s: Session, walk: Walk, stop: () => boolean) {
    const inv = () => s.sdk.getInventory();
    if (armed(s) && inv().some(i => PLAIN_FOOD.includes(i.id)) && inv().length <= 22 && countById(inv(), 995) >= 500) return;
    await leaveCamp(s, walk);
    const p = s.sdk.getState()?.player;
    if (!p) throw Error('Slayer bank start unknown');
    const bank = findNearestBank({ x: p.worldX, z: p.worldZ, level: p.level });
    if (!s.sdk.getState()?.bank.isOpen) await walk(bank.coord, 4);
    if (!(await ensureBankOpen(s, { requireObservation: true, stop })).ok || stop()) throw Error('Slayer bank unavailable');
    try {
        await depositPack(s, i => [995, GEM, EARMUFFS, ROPE, PASS].includes(i.id) || antidotes.some(d => d.id === i.id));
        const trainSkill = slayerTrainSkill(skill => s.sdk.getSkill(skill)?.baseLevel ?? 1);
        await reconcileCombatLoadout(s, { style: 'melee', trainSkill, bankOpen: true,
            leaveBankOpen: true, strict: true, label: 'Slayer', stop, loadout: { requireWeapon: true } });
        if (!armed(s) || stop()) throw Error('Slayer melee kit unavailable');
        const requests = slayerWithdrawals(inv(), s.bankObservation?.()?.items ?? s.sdk.getState()?.bank.items ?? [], s.sdk.getSkill('Magic')?.level);
        if (requests.length && !(await withdrawFastOrBot(s, requests)).ok) throw Error('Slayer bank withdrawal failed');
    } finally { if (s.sdk.getState()?.bank.isOpen) await s.bot.closeBank(); }
    if (countById(inv(), 995) < 500) throw Error('Slayer bank lacks fare and supply reserve');
}

export async function runSlayerTraining(s: Session, target: number, cap: number, interrupted: () => boolean) {
    const start = s.tick(), born = s.sdk.getState()?.player;
    const skill = () => s.sdk.getSkill('Slayer');
    const done = () => slayerGoal(skill(), target);
    const initial = skill()?.experience;
    const melee = ['Attack', 'Strength', 'Defence'].map(name => ({ name, startXp: s.sdk.getSkill(name)?.experience }));
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    const halted = () => {
        const state = s.sdk.getState(), p = state?.player;
        return !p || !born || sessionDied(born, p) || p.isDead || p.hp < 20 || inWilderness(p.worldX, p.worldZ) ||
            s.tick() - start >= cap || interrupted();
    };
    const stop = () => halted() || points() < 4;
    const walk = (p: Point, radius: number) => travel(s, p, radius, stop);
    let tasks = 0, kills = 0;
    while (!done()) {
        if (halted()) throw Error('Slayer stopped by health, budget or owner hold');
        if (!hasSessionPrayerGuard(s.sdk) ||
            (born?.combatLevel ?? 0) < 70 || (s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < 43 ||
            ['Attack', 'Strength'].some(k => (s.sdk.getSkill(k)?.baseLevel ?? 0) < 60)) {
            throw Error('Slayer needs combat 70, Attack and Strength 60, Prayer 43 with guard');
        }
        if (points() < 12) {
            await leaveCamp(s, (dest, radius) => travel(s, dest, radius, halted));
            await rechargeCombatAltarIfLow(s, { stop: halted, label: 'Slayer' });
        }
        if (stop() || points() < 12) throw Error('Slayer needs at least 12 Prayer points before the next assignment');
        await provision(s, walk, stop);
        if (!s.sdk.getInventory().some(i => PLAIN_FOOD.includes(i.id))) throw Error('Slayer needs food');
        const task = await assignment(s, walk, stop, tasks === 0);
        if (task.name === 'cave crawlers' && points() < crawlerPrayer(task.left)) {
            await leaveCamp(s, walk);
            await rechargeCombatAltarIfLow(s, { stop, label: 'Slayer crawlers' });
            if (stop() || points() < crawlerPrayer(task.left)) throw Error('Slayer crawler Prayer reserve unavailable');
        }
        const before = skill()!.experience;
        const count = await hunt(s, task, done, stop, walk);
        kills += count;
        tasks++;
        console.log('MILESTONE slayer task=' + task.name + ' credited=' + count + ' xp=' + (skill()!.experience - before));
    }
    await leaveCamp(s, walk);
    const meleeXp = Object.fromEntries(melee.map(({ name, startXp }) => {
        const endXp = s.sdk.getSkill(name)?.experience;
        return [name, startXp == null || endXp == null ? null : endXp - startXp];
    }));
    return { tasks, kills, xp: skill()!.experience - initial!, level: skill()!.baseLevel, ticks: s.tick() - start, meleeXp };
}

export function parseSlayerTrainingArgs(argv: readonly string[], envCap = process.env.CAP) {
    const [account, ...args] = argv;
    const caps = args.filter(a => a.startsWith('CAP='));
    const levels = args.filter(a => !a.startsWith('CAP='));
    const cap = Number(caps[0]?.slice(4) ?? envCap ?? 1_500_000), target = Number(levels[0] ?? 99);
    if (!account || levels.length > 1 || caps.length > 1 || !Number.isSafeInteger(cap) || cap < 1 || !Number.isSafeInteger(target) || target < 2 || target > 99) {
        throw Error('Usage: bun scripts/route/slayer-training.ts <account> [targetLevel=99] [CAP=ticks]');
    }
    return { account, cap, target };
}

export async function runSlayerTrainingCli(argv: readonly string[] = process.argv.slice(2)) {
    const { account, cap, target } = parseSlayerTrainingArgs(argv);
    const holds = stopFilePaths(account);
    if (isStopFilePresent(account, holds)) throw Error('Slayer owner stop before login');
    const s = await openBot(account);
    let stopped = false;
    s.ended?.then(() => { stopped = true; });
    const interrupt = () => { stopped = true; };
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    let detail: string, ok = false;
    try {
        const result = await runSlayerTraining(s, target, cap, () => stopped || isStopFilePresent(account, holds));
        detail = JSON.stringify(result);
        ok = true;
    } catch (e) {
        detail = String(e);
    } finally {
        process.off('SIGINT', interrupt);
        process.off('SIGTERM', interrupt);
    }
    return await finish([s], ok, 'Slayer ' + detail);
}
