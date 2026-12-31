// Oaks in the low Wilderness, with a helper player whose thrown knives set the timer of each roll.
//
// Server rule (code-read, and measured with extra:wood-knife-beat-short):
// - A tree click rolls when %action_delay = map_clock (woodcut.rs2). The knife reset gives a roll 3 ticks after the last one.
// - A hit of a player queues pvp_retaliate, also after a miss. With auto-retaliate on, no open interaction and no path it sets
//   %action_delay = map_clock + 1 for a shortbow on rapid (auto_retaliate.rs2). A click then rolls 2 ticks after the last roll.
// - Throwing knives on rapid hit every 2 ticks (pvp_ranged.rs2, knives.obj), so one helper sets each roll.
// - A helper with Ranged 1 has a maximum hit of 1. Protect from Missiles scales it to 0 (pvp_combat_damage.rs2), so no hit does damage
//   and the helper gets no XP.
// - A click before the roll swings, and the server repeats it each tick until the roll (woodcut.rs2 cut_tree). After the knife the click goes
//   out one tick early, so it can reach the server a tick late.
// One loop plays both accounts: the helper stops its attack for each change of tree and throws again for the tick after the next roll.
import type { Session } from '../../../core/src/inprocess';
import { holdSessionPrayer } from '../../../core/src/prayer-guard';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { pairTick } from './pair-tick';
import { sendClock } from './send-clock';
import { besideTree, chooseTree, logChance, OAK_START, OAK_TREES, facesTile, MISSILES_LEVEL, stepsTo, THROW_RANGE, throwTile, type Tile } from './oak-plan';

const BONES = 536, KNIFE = 946, LOG = 1511, OAK_LOG = 1521, HANDS = [1059], THROWN = [864, 863], POTIONS = [2434, 139, 141, 143];
/** Monk's robes and the glory: +14 Prayer, so a dose lasts 1.5 times as long. */
export const PRAYER_GEAR: readonly number[] = [544, 542, 1712, 1710, 1708, 1706];
const MISSILES = 13;
const pos = (s: Session): Tile | undefined => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ } : undefined;
};
const sameTile = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;

async function wieldRapid(s: Session, ids: readonly number[]): Promise<void> {
    const item = s.sdk.getInventory().find(i => ids.includes(i.id));
    const op = item?.optionsWithIndex?.find(o => /^wield$/i.test(o.text))?.opIndex;
    if (item && op !== undefined) {
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    for (let i = 0; i < 5; i++) {
        await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
        if (await waitUntil(s, () => s.sdk.getState()?.combatStyle?.currentStyle === 1, { timeoutTicks: 2 })) return;
    }
    throw Error('the rapid style did not start');
}
const retaliate = (s: Session, on: boolean) => s.direct({ type: 'clickComponent', componentId: on ? RETALIATE_ON : RETALIATE_OFF, reason: 'SDK' });
export const missilesOn = (s: Session) => Boolean((s.sdk.getState() as { prayers?: { activePrayers?: boolean[] } } | undefined)?.prayers?.activePrayers?.[MISSILES]);

/**
 * Protect from Missiles for the whole beat. A flick of the prayer guard takes inputs of the tick and sends the attack again, so the
 * guard is held while this loop owns the button. The eat guard and the floor of Hitpoints stay on.
 */
function holdMissiles(s: Session) {
    const guard = holdSessionPrayer(s.sdk);
    return {
        button: () => ((s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= MISSILES_LEVEL && (s.sdk.getSkill('Prayer')?.level ?? 0) > 0 && !missilesOn(s)
            ? { type: 'togglePrayer', prayerIndex: MISSILES } : undefined),
        release: () => guard.release(),
    };
}

/** The bow sets the length of the retaliation. runOakBeat starts the prayer. */
export async function readyChopper(s: Session): Promise<void> {
    for (const i of s.sdk.getInventory().filter(q => PRAYER_GEAR.includes(q.id))) {
        await s.direct({ type: 'useInventoryItem', slot: i.slot, optionIndex: i.optionsWithIndex?.find(q => /^wear$/i.test(q.text))?.opIndex ?? 2, reason: 'SDK' });
    }
    // The first search of a process takes 10 times longer than the later ones, so it runs before the first tree.
    for (let i = 0; i < 6; i++) chooseTree({ at: OAK_START, now: 0, level: 1 + 15 * i, back: OAK_TREES.map(() => 0) }, { plays: 120 });
    await wieldRapid(s, [841]);
    await retaliate(s, true);
}

export async function readyThrower(s: Session): Promise<void> {
    const ranged = s.sdk.getSkill('Ranged')?.baseLevel;
    if (ranged !== 1) throw Error(`the helper has Ranged ${ranged}. Only Ranged 1 does no damage`);
    await wieldRapid(s, THROWN);
    await retaliate(s, false);
}

/** A swap of the worn gloves for the second pair: it ends the interaction and costs nothing (OpHeldHandler.ts). */
function swapHands(s: Session): Record<string, unknown> | undefined {
    const hands = s.sdk.getInventory().find(i => HANDS.includes(i.id));
    return hands && { type: 'useInventoryItem', slot: hands.slot, optionIndex: hands.optionsWithIndex?.find(q => /^wear$/i.test(q.text))?.opIndex ?? 2, reason: 'SDK' };
}

/** Ends the attack of the helper. */
export async function stopThrower(s: Session): Promise<void> {
    const swap = swapHands(s);
    if (swap) await s.direct({ ...swap, reason: 'SDK' } as never);
}

/** Keeps the text of an action that the client or the server refused. */
const watch = (sent: Promise<unknown>, n: number, a: Record<string, unknown>, to: string[]) => sent.then(r => {
    const out = r as { success?: boolean; message?: string } | undefined;
    if (out?.success === false) to.push(`${n} ${String(a.type)}: ${out.message ?? ''}`);
}, e => { to.push(`${n} ${String(a.type)}: ${e instanceof Error ? e.message : String(e)}`); });

/** The plan of the woodcutter: the tree, its tile, and the tick of the next roll. `knife` marks a roll that no hit sets. */
interface Plan { readonly tree: number; readonly stand: Tile; readonly roll: number; readonly knife: boolean }

/** The helper. The server goes on with an attack, so it needs a click only for the first throw after a stop. */
export class KnifeThrower {
    readonly throwsAt: number[] = [];
    holds = 0;
    private left?: number;
    private attackAt = -1;
    private attacking = false;
    private post?: Tile;
    /** The tick of the click whose first hit is not seen yet. */
    private clickAt?: number;
    readonly refused: string[] = [];
    /**
     * Ticks from the click to the hit: 2 when the server plays the helper before the woodcutter, else 3 (Player.ts processQueue).
     * The server draws a new order each 100 to 150 ticks (PlayerLoop.ts), so each first hit after a click sets it again.
     */
    lead = 2;
    get aim(): string { return this.post ? `${this.post.x},${this.post.z}` : '-'; }
    flips = 0;
    /** What the helper did in this tick, for the trace: T for a throw that left since the last tick, A for the click to attack, S for a stop. */
    did = '';
    constructor(readonly s: Session, readonly target: string) {}

    /** No hit came on the tick that needed it: the server has the other order now. */
    missed(): void { this.lead = 5 - this.lead; this.flips++; }

    /** True when the helper throws now, so a late hit can still come. */
    get busy(): boolean { return this.attacking; }

    /** `plan` is new when `fresh` is set. A hit is wanted on the tick after its roll, and then on each second tick. */
    step(n: number, plan: Plan, fresh: boolean, safe: boolean, facing: boolean): Promise<unknown>[] {
        const st = this.s.sdk.getState(), at = pos(this.s), acts: Promise<unknown>[] = [];
        const count = st?.equipment.find(i => i && THROWN.includes(i.id))?.count ?? 0;
        this.did = '';
        if (this.left !== undefined && count < this.left) { this.throwsAt.push(n); this.did += 'T'; }
        this.left = count;
        if (this.clickAt !== undefined && facing && n >= this.clickAt + 2) {
            const lead = (n - this.clickAt) % 2 === 0 ? 2 : 3;
            if (lead !== this.lead) this.flips++;
            this.lead = lead;
            this.clickAt = undefined;
        }
        if (!at) return acts;
        const send = (a: Record<string, unknown> | undefined) => { if (a) acts.push(watch(this.s.direct({ ...a, reason: 'SDK' } as never), n, a, this.refused)); };
        const walk = (to: Tile) => send({ type: 'walkTo', x: to.x, z: to.z, running: true });
        if (!safe) {
            // Without the prayer a knife can do damage.
            if (this.attacking) { this.holds++; send(swapHands(this.s)); this.attacking = false; this.did += 'S'; }
            this.attackAt = n + 1;
            // The helper follows the woodcutter, so it stands right when the prayer starts.
            if (fresh) this.post = throwTile(plan.stand, at);
            if (this.post && !sameTile(this.post, at)) walk(this.post);
            return acts;
        }
        if (fresh && plan.knife) {
            this.post = throwTile(plan.stand, at);
            if (this.post && !sameTile(this.post, at)) walk(this.post);
            else if (this.attacking) { send(swapHands(this.s)); this.did += 'S'; }
            this.attacking = false;
        }
        if (plan.knife && !this.attacking) this.attackAt = plan.roll + 1 - this.lead;
        const inSight = Math.max(Math.abs(at.x - plan.stand.x), Math.abs(at.z - plan.stand.z)) <= THROW_RANGE && facesTile(at, plan.stand);
        if (count && !this.attacking && n >= this.attackAt && !inSight && this.post && !sameTile(this.post, at)) walk(this.post);
        if (count && !this.attacking && n >= this.attackAt && inSight) {
            const t = st?.nearbyPlayers.find(p => p.name.toLowerCase() === this.target.toLowerCase());
            if (!t) return acts;
            send({ type: 'interactPlayer', playerIndex: t.index, optionIndex: 2, approach: false });
            this.attacking = true;
            this.did += 'A';
            this.attackAt = this.clickAt = n;
        }
        return acts;
    }
}

export interface OakBeatOptions {
    readonly thrower: KnifeThrower;
    readonly stop: () => boolean;
    readonly done: (rolls: number, xp: number) => boolean;
    readonly trace?: number;
    readonly respawn?: number;
}
export interface OakBeatResult {
    rolls: number; logs: number; ticks: number; hitRolls: number; knifeRolls: number; moves: number; damage: number;
    /** `lost`: clicks that gave no roll. `noHit`: hits that did not come in time. `rewalks`: plans made again after a stop on the way. */
    lost: number; noHit: number; drinks: number; rewalks: number; buried: number; expected: number;
    gaps: Record<number, number>; backs: Record<number, number>;
    /** Clicks after a knife that went out one tick early. */
    earlies: number;
    sendMs: string;
}

export async function runOakBeat(s: Session, o: OakBeatOptions): Promise<OakBeatResult> {
    const missiles = holdMissiles(s), helperGuard = holdSessionPrayer(o.thrower.s.sdk);
    try { return await playOakBeat(s, o, missiles.button); } finally { missiles.release(); helperGuard.release(); }
}

async function playOakBeat(s: Session, o: OakBeatOptions, prayer: () => Record<string, unknown> | undefined): Promise<OakBeatResult> {
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a');
    let respawn = o.respawn ?? 20;
    const up = OAK_TREES.map(() => true), fell = OAK_TREES.map(() => 0), back = OAK_TREES.map(() => 0);
    const gaps: Record<number, number> = {}, backs: Record<number, number> = {};
    const res = { rolls: 0, logs: 0, hitRolls: 0, knifeRolls: 0, moves: 0, damage: 0, lost: 0, noHit: 0, drinks: 0, rewalks: 0, buried: 0, earlies: 0 };
    let expected = 0, last = begin, plan: Plan | undefined, xp = s.sdk.getSkillXp('Woodcutting') ?? 0;
    // Until the prayer is on, each roll takes the knife and each knife tick takes a bone.
    const burying = () => (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < MISSILES_LEVEL && s.sdk.getInventory().some(i => i.id === BONES);
    let lastLevel = s.sdk.getSkill('Woodcutting')?.level ?? 1, waited = false, early = -1, plannedAt = begin, was: Tile | undefined;
    const seen = new Set<string>(), refused: string[] = [], clock = sendClock(s), pair = pairTick(s, o.thrower.s);
    while (!o.stop()) {
        await pair.both();
        const n = s.tick(), st = s.sdk.getState(), at = pos(s);
        if (!st || !at) { await waitTicks(s, 1); continue; }
        const level = s.sdk.getSkill('Woodcutting')?.level ?? 1, pack = s.sdk.getInventory();
        const locs = OAK_TREES.map(t => st.nearbyLocs.find(l => l.x === t.x && l.z === t.z && l.optionsWithIndex.some(q => /chop/i.test(q.text))));
        OAK_TREES.forEach((t, i) => {
            const now = !!locs[i];
            if (up[i] && !now) { fell[i] = n; back[i] = n + (t.oak ? respawn : respawn * 8); }
            if (!up[i] && now) {
                back[i] = 0;
                if (t.oak && fell[i]) { const took = n - fell[i]!; backs[took] = (backs[took] ?? 0) + 1; if (took >= 12 && took <= 30) respawn = took; }
            }
            if (!now && back[i]! <= n) back[i] = n + 1;
            up[i] = now;
        });
        for (const e of (st.combatEvents ?? []) as { type?: string; tick?: number; damage?: number }[]) {
            const key = `${e.tick}:${e.type}:${e.damage}`;
            if (e.type === 'damage_taken' && !seen.has(key)) { seen.add(key); if ((e.tick ?? 0) > begin) res.damage += e.damage ?? 0; }
        }
        const acts: Promise<unknown>[] = [];
        const send = (a: Record<string, unknown> | undefined) => { if (a) acts.push(watch(s.direct({ ...a, reason: 'SDK' } as never), n, a, refused)); };
        const slot = (want: number) => pack.find(i => i.id === want)?.slot;
        let note = '', fresh = false;
        const choose = (from: number, soonest = 0) => {
            const next = chooseTree({ at, now: from, level, back, levelled: level > lastLevel }, { respawn, plays: 120 });
            if (!next) return;
            const walk = sameTile(at, next.stand) ? 0 : Math.ceil(next.steps / 2);
            const roll = Math.max(next.roll, soonest, burying() ? n + walk + 3 : 0), knife = roll - last !== 2;
            plan = { tree: next.tree, stand: next.stand, roll, knife };
            fresh = true;
            plannedAt = n;
            if (!sameTile(at, next.stand)) {
                // The window of a new level stops the walk.
                send({ type: 'closeModal' });
                send({ type: 'walkTo', x: next.stand.x, z: next.stand.z, running: true });
                res.moves++;
            }
            note += ` ${knife ? 'knife' : 'hit'} ${next.tree}@${next.stand.x},${next.stand.z} r=${roll - n}`;
        };
        const nowXp = s.sdk.getSkillXp('Woodcutting') ?? 0;
        if (!plan) choose(n, n + 3);
        else if (plan.roll === n) {
            // The server writes this text for each roll. A click with a timer in the past gives no text and no roll.
            const swung = (st.gameMessages ?? []).some(m => (m.tick === n || (early === n && m.tick === n - 1)) && /You swing your axe/i.test(m.text));
            if (swung) {
                res.rolls++;
                expected += logChance(OAK_TREES[plan.tree]!.oak, level);
                if (nowXp > xp) res.logs++;
                if (plan.knife) res.knifeRolls++; else res.hitRolls++;
                if (res.rolls > 1) gaps[n - last] = (gaps[n - last] ?? 0) + 1;
                note = nowXp > xp ? ' LOG' : ' miss';
                last = n;
                if (o.done(res.rolls, nowXp)) break;
                if (locs[plan.tree] && (OAK_TREES[plan.tree]!.oak || level < 15)) {
                    const beat = missilesOn(s) && o.thrower.busy;
                    plan = { ...plan, stand: at, roll: beat ? n + 2 : n + 3, knife: !beat };
                    fresh = !beat;
                }
                else choose(n);
            } else {
                res.lost++;
                note = ' LOST';
                choose(n, n + 3);
            }
        } else if (plan.roll < n) {
            // The loop missed the tick of the roll.
            res.lost++;
            note = ' SKIP';
            choose(n, n + 3);
        } else if (!locs[plan.tree] && back[plan.tree]! + 1 > plan.roll) {
            // Another player cut this tree, or it stays away longer than planned.
            choose(n, n + 3);
        } else if ((!sameTile(at, plan.stand) && was && sameTile(at, was) && n - plannedAt >= 2) || n - Math.max(last, plannedAt) > respawn) {
            // A window or a hit ended the walk, or no roll came for the time of a whole respawn. Without a new click nothing goes on.
            res.rewalks++;
            note = ' REWALK';
            choose(n, n + 3);
        }
        was = at;
        xp = nowXp;
        lastLevel = level;
        if (!plan) { await waitTicks(s, 1); continue; }
        const low = (s.sdk.getSkill('Prayer')?.level ?? 0) <= 12, drink = low ? pack.find(i => POTIONS.includes(i.id)) : undefined;
        if (plan.knife && plan.roll - n >= 3) {
            // The walk is behind, so the roll waits for it.
            const need = Math.ceil(stepsTo(at, plan.stand) / 2) + 1;
            if (need > plan.roll - n) { plan = { ...plan, roll: n + need }; note += ` slow ${need}`; }
        } else if (!plan.knife && plan.roll === n + 2 && drink) {
            // A potion holds the player for 2 ticks. The hits wait in the queue, and the roll comes 2 ticks later.
            plan = { ...plan, roll: n + 4 };
            res.drinks++;
            note += ' DRINK';
            send({ type: 'useInventoryItem', slot: drink.slot, optionIndex: drink.optionsWithIndex?.find(q => /^drink$/i.test(q.text))?.opIndex ?? 1 });
        }
        const facing = st.player?.combat?.targetType === 'player';
        if (!plan.knife && n === plan.roll - 1 && !facing) {
            res.noHit++;
            if (!waited && o.thrower.busy) {
                // The server drew a new order, so the hit comes one tick later. The rolls go on from there.
                waited = true;
                o.thrower.missed();
                plan = { ...plan, roll: n + 2 };
                note += ' WAIT';
            } else {
                waited = false;
                plan = { ...plan, roll: n + 3, knife: true };
                fresh = true;
                note += ' NOHIT';
            }
        } else if (facing) waited = false;
        const pray = prayer();
        if (pray) { send(pray); note += ' PRAY'; }
        if (st.modalOpen || st.dialog?.isOpen) send({ type: 'closeModal' });
        const left = plan.roll - n, loc = locs[plan.tree];
        // A window or another input of this tick ends the swing that waits.
        const waiting = early === n + 1 && left === 1 && !acts.length;
        const chop = (l: NonNullable<typeof loc>) => send({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: l.optionsWithIndex.find(q => /chop/i.test(q.text))?.opIndex ?? 1 });
        const drops = (most: number): number => {
            const keep = slot(LOG), junk = pack.filter(i => (i.id === LOG || i.id === OAK_LOG) && i.slot !== keep).slice(0, most);
            for (const j of junk) send({ type: 'dropItem', slot: j.slot });
            return junk.length;
        };
        if (left === 1) {
            if (loc && besideTree(at, OAK_TREES[plan.tree]!)) {
                if (!waiting) { chop(loc); note += ' click'; }
            } else {
                note += ` LATE ${stepsTo(at, plan.stand)}`;
                res.lost++;
                // The timer of this roll ends in the next tick, and the knife sets it only after that (cut_logs.rs2).
                choose(n, n + 4);
            }
        }
        if (plan.knife && plan.roll - n === 3) {
            const knife = slot(KNIFE), log = slot(LOG);
            if (knife !== undefined && log !== undefined) {
                send({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log });
                send({ type: 'clickComponent', componentId: makeOne });
                // A bone closes the window too, and it holds the player until the click of the roll.
                const bone = burying() && sameTile(at, plan.stand) ? pack.find(i => i.id === BONES) : undefined;
                if (bone) { note += ' BURY'; res.buried++; }
                send(bone ? { type: 'useInventoryItem', slot: bone.slot, optionIndex: bone.optionsWithIndex?.find(q => /^bury$/i.test(q.text))?.opIndex ?? 1 } : { type: 'closeModal' });
            }
        } else if (left === 2 && plan.knife && loc && sameTile(at, plan.stand) && !burying() && pack.length < 26) {
            // The timer of the knife runs, so this swing waits for its roll.
            chop(loc);
            early = plan.roll;
            res.earlies++;
            note += ' early';
        } else if (left === 2) {
            // A clear input ends the interaction with the tree, so the hit of the next tick counts.
            if (!drops(2) && !plan.knife) send(swapHands(s));
        }
        acts.push(...o.thrower.step(n, plan, fresh, missilesOn(s), facing));
        clock.sent();
        if (n - begin < (o.trace ?? 0)) {
            const h = pos(o.thrower.s);
            console.log(`OAK ${n - begin} p=${at.x},${at.z} h=${h?.x},${h?.z} L${o.thrower.lead} k=${o.thrower.did} up=${up.map(u => (u ? 1 : 0)).join('')} lvl=${level}${facing ? ' face' : ''}${note}${plan.knife ? ` t=${o.thrower.aim}` : ''} ${(st.gameMessages ?? []).filter(m => m.tick === n).map(m => m.text).join('|')}`);
        }
        // An answer can take some ticks, and the next tick cannot wait for it.
        void Promise.allSettled(acts);
        await waitTicks(s, 1);
    }
    clock.stop();
    pair.stop();
    if (o.trace) console.log(`REFUSED main ${refused.slice(0, 30).join(' | ')}\nREFUSED helper ${o.thrower.refused.slice(0, 30).join(' | ')}`);
    return { ...res, expected: Math.round(expected * 10) / 10, ticks: s.tick() - begin, gaps, backs, sendMs: `${clock.text()} pair=${pair.waits}/${pair.lost}` };
}
