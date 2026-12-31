// Oaks in the low Wilderness, with a helper player whose thrown knives set the timer of each roll.
//
// Server rule (code-read):
// - A tree click rolls when %action_delay = map_clock (woodcut.rs2). The knife reset gives a roll 3 ticks after the last one.
// - A hit of a player queues pvp_retaliate, also after a miss. With auto-retaliate on, no open interaction and no path it sets
//   %action_delay = map_clock + 1 for a shortbow on rapid (auto_retaliate.rs2). A click then rolls 2 ticks after the last roll.
// - Throwing knives on rapid hit every 2 ticks (pvp_ranged.rs2, knives.obj), so one helper sets each roll.
// - A helper with Ranged 1 has a maximum hit of 1. Protect from Missiles scales it to 0 (pvp_combat_damage.rs2), so no hit does damage
//   and the helper gets no XP.
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';

export interface Tile { readonly x: number; readonly z: number }
export interface OakTree extends Tile { readonly size: number; readonly oak: boolean }

// The ground at x 3003 to 3027, from z 3544 down to z 3528 (maps/m46_55.jm2, m47_55.jm2). O is an oak, t a normal tree, # is blocked.
const WEST = 3003, NORTH = 3544;
const GROUND = [
    '...#######..##########...',
    '..##...########....####..',
    '.##.................####.',
    '###....OOO...........###.',
    '##.....OOOtt....tt....###',
    '##.....OOOtttt..tt....###',
    '#.......ttttttOOO.....###',
    '........tttt..OOO.....###',
    '.......OOO....OOO......##',
    '.......OOOtt...........##',
    '.......OOOtt...........##',
    '..............tt.tt....##',
    '..............tt.tt....##',
    '........................#',
    '.........................',
    '......tt....##......tt...',
    '......tt....####....tt.tt',
];
export const OAK_TREES: readonly OakTree[] = [
    ...([[3010, 3534], [3010, 3539], [3017, 3536]] as const).map(([x, z]) => ({ x, z, size: 3, oak: true })),
    ...([[3011, 3537], [3013, 3534], [3013, 3537], [3013, 3539], [3015, 3538], [3017, 3532], [3019, 3539], [3020, 3532], [3009, 3528]] as const)
        .map(([x, z]) => ({ x, z, size: 2, oak: false })),
];

const id = (x: number, z: number) => `${x},${z}`;
const free = (x: number, z: number) => GROUND[NORTH - z]?.[x - WEST] === '.';

export function besideTree(at: Tile, t: OakTree): boolean {
    const inX = at.x >= t.x && at.x < t.x + t.size, inZ = at.z >= t.z && at.z < t.z + t.size;
    return ((at.x === t.x - 1 || at.x === t.x + t.size) && inZ) || ((at.z === t.z - 1 || at.z === t.z + t.size) && inX);
}

/** Steps from one tile to each free tile around the trees. A diagonal step needs both side tiles free. */
export function oakSteps(from: Tile): Map<string, number> {
    const dist = new Map([[id(from.x, from.z), 0]]), queue: Tile[] = [from];
    for (let i = 0; i < queue.length; i++) {
        const q = queue[i]!, d = dist.get(id(q.x, q.z))!;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const x = q.x + dx, z = q.z + dz;
            if ((!dx && !dz) || dist.has(id(x, z)) || !free(x, z)) continue;
            if (dx && dz && (!free(x, q.z) || !free(q.x, z))) continue;
            dist.set(id(x, z), d + 1);
            queue.push({ x, z });
        }
    }
    return dist;
}

const STANDS: readonly { readonly at: Tile; readonly trees: readonly number[] }[] = GROUND.flatMap((row, r) => [...row].flatMap((c, i) => {
    const at = { x: WEST + i, z: NORTH - r };
    const trees = c === '.' ? OAK_TREES.flatMap((t, k) => (besideTree(at, t) ? [k] : [])) : [];
    return trees.length ? [{ at, trees }] : [];
}));

/** The chance of a log in one roll with a rune axe (trees.dbrow, PlayerOps.ts STAT_RANDOM). */
export function logChance(oak: boolean, level: number): number {
    const low = oak ? 112 : 224, high = oak ? 350 : 700;
    return Math.min(1, (Math.floor((low * (99 - level)) / 98) + Math.floor((high * (level - 1)) / 98) + 1) / 256);
}

export interface NextTree { readonly tree: number; readonly stand: Tile; readonly steps: number; readonly roll: number }

/** The next tree and its tile after a roll at `last`. `back[i]` is the first tick that shows tree i again, 0 when it stands now. */
export function nextTree(at: Tile, last: number, level: number, back: readonly number[], respawn = 20): NextTree | undefined {
    const reach = (from: Tile, now: number, tree: number, ready: number): NextTree | undefined => {
        const steps = oakSteps(from);
        let best: NextTree | undefined;
        for (const s of STANDS) {
            const far = s.trees.includes(tree) ? steps.get(id(s.at.x, s.at.z)) : undefined;
            if (far === undefined) continue;
            const roll = Math.max(now + (far === 0 ? 2 : Math.max(3, Math.ceil(far / 2) + 1)), ready + 1);
            if (!best || roll < best.roll || (roll === best.roll && far < best.steps)) best = { tree, stand: s.at, steps: far, roll };
        }
        return best;
    };
    let best: NextTree | undefined, bestCost = Infinity;
    OAK_TREES.forEach((t, i) => {
        if (t.oak && level < 15) return;
        const go = reach(at, last, i, back[i]!);
        if (!go) return;
        // A normal tree falls with its log, an oak with 1 log in 8. The ticks to the tree after this one count that often.
        let after = Infinity;
        OAK_TREES.forEach((u, j) => {
            if (j === i || (level >= 15) !== u.oak) return;
            const then = reach(go.stand, go.roll, j, back[j]!);
            if (then) after = Math.min(after, then.roll - go.roll - 2);
        });
        if (after === Infinity) after = respawn;
        const cost = (go.roll - last + (t.oak ? after / 8 : after)) * 430 - (t.oak ? 937.5 : 625) * logChance(t.oak, level);
        if (cost < bestCost) { bestCost = cost; best = go; }
    });
    return best;
}

const KNIFE = 946, LOG = 1511, OAK_LOG = 1521, HANDS = [1059, 1063], THROWN = [864, 863], POTIONS = [2434, 139, 141, 143];
const MISSILES = 13;
const pos = (s: Session): Tile | undefined => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ } : undefined;
};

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

/** The bow sets the length of the retaliation, and the prayer takes the damage. */
export async function readyChopper(s: Session): Promise<void> {
    await wieldRapid(s, [841]);
    await retaliate(s, true);
    if (!missilesOn(s)) await s.direct({ type: 'togglePrayer', prayerIndex: MISSILES, reason: 'SDK' });
    if (!await waitUntil(s, () => missilesOn(s), { timeoutTicks: 4 })) throw Error('Protect from Missiles did not start');
}

export async function readyThrower(s: Session): Promise<void> {
    const ranged = s.sdk.getSkill('Ranged')?.baseLevel;
    if (ranged !== 1) throw Error(`the helper has Ranged ${ranged}. Only Ranged 1 does no damage`);
    await wieldRapid(s, THROWN);
    await retaliate(s, false);
}

/** The helper attacks the woodcutter. The server goes on with the attack, so a new click goes out only when no knife left for some ticks. */
export class KnifeThrower {
    throws = 0;
    readonly at: number[] = [];
    readonly clicks: number[] = [];
    private left?: number;
    private lastThrow = -99;
    private clicked = -99;
    private held = -99;
    holds = 0;
    constructor(readonly s: Session, readonly target: string, readonly safe: () => boolean) {}
    async step(): Promise<void> {
        const n = this.s.tick(), st = this.s.sdk.getState();
        const count = st?.equipment.find(i => i && THROWN.includes(i.id))?.count ?? 0;
        if (this.left !== undefined && count < this.left) { this.throws++; this.lastThrow = n; this.at.push(n); }
        this.left = count;
        if (!this.safe()) {
            // Without the prayer a knife can do damage. A walk to the own tile ends the attack.
            const p = st?.player;
            if (p && this.held !== n) { this.held = n; this.holds++; await this.s.direct({ type: 'walkTo', x: p.worldX, z: p.worldZ, running: false, reason: 'SDK' }); }
            return;
        }
        const t = st?.nearbyPlayers.find(p => p.name.toLowerCase() === this.target.toLowerCase());
        if (!t || !count || n - this.lastThrow < 4 || n - this.clicked < 4) return;
        this.clicked = n;
        this.clicks.push(n);
        await this.s.direct({ type: 'interactPlayer', playerIndex: t.index, optionIndex: 2, reason: 'SDK' });
    }
}

export interface OakBeatOptions {
    readonly stop: () => boolean;
    readonly done: (rolls: number, xp: number) => boolean;
    readonly trace?: number;
    readonly respawn?: number;
}
export interface OakBeatResult { rolls: number; logs: number; ticks: number; hitRolls: number; knifeRolls: number; moves: number; damage: number; lost: number; expected: number; gaps: Record<number, number>; backs: Record<number, number> }

export async function runOakBeat(s: Session, o: OakBeatOptions): Promise<OakBeatResult> {
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a');
    let respawn = o.respawn ?? 20;
    const up = OAK_TREES.map(() => true), fell = OAK_TREES.map(() => 0), back = OAK_TREES.map(() => 0);
    const gaps: Record<number, number> = {}, backs: Record<number, number> = {};
    const res = { rolls: 0, logs: 0, hitRolls: 0, knifeRolls: 0, moves: 0, damage: 0, lost: 0 };
    let expected = 0;
    // `delay` is the tick on which a click rolls, `roll` the tick of the click that is on its way, `last` the last roll.
    let delay = -1, byKnife = false, roll = -1, last = begin, walkEnd = -1, waitFrom = begin, aim: NextTree | undefined;
    let xp = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const seen = new Set<string>();
    while (!o.stop() && !o.done(res.rolls, xp)) {
        const n = s.tick(), st = s.sdk.getState(), at = pos(s);
        if (!st || !at) { await waitTicks(s, 1); continue; }
        const level = s.sdk.getSkill('Woodcutting')?.level ?? 1, pack = s.sdk.getInventory();
        const locs = OAK_TREES.map(t => st.nearbyLocs.find(l => l.x === t.x && l.z === t.z && l.optionsWithIndex.some(q => /chop/i.test(q.text))));
        OAK_TREES.forEach((t, i) => {
            const now = !!locs[i];
            if (up[i] && !now) { fell[i] = n; back[i] = n + (t.oak ? respawn : respawn * 6); }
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
        let note = '';
        const nowXp = s.sdk.getSkillXp('Woodcutting') ?? 0;
        // The server writes this text for each roll. A click with a timer in the past gives no text and no roll.
        const swung = (st.gameMessages ?? []).some(m => m.tick === n && /You swing your axe/i.test(m.text));
        if (roll === n && !swung) { res.lost++; delay = -1; waitFrom = n; note = ' LOST'; }
        else if (roll === n) {
            res.rolls++;
            expected += logChance(OAK_TREES[aim!.tree]!.oak, level);
            if (nowXp > xp) res.logs++;
            if (byKnife) res.knifeRolls++; else res.hitRolls++;
            if (res.rolls > 1) gaps[n - last] = (gaps[n - last] ?? 0) + 1;
            last = n;
            delay = -1;
            waitFrom = n;
            note = nowXp > xp ? ' LOG' : ' miss';
        }
        xp = nowXp;
        const acts: Promise<unknown>[] = [];
        const send = (a: Record<string, unknown>) => { acts.push(s.direct({ ...a, reason: 'SDK' } as never)); };
        const slot = (want: number) => pack.find(i => i.id === want)?.slot;
        if (!missilesOn(s) && (s.sdk.getSkill('Prayer')?.level ?? 0) > 0) { send({ type: 'togglePrayer', prayerIndex: MISSILES }); note += ' PRAY'; }
        if (st.modalOpen || st.dialog?.isOpen) send({ type: 'closeModal' });
        // A hit turned the woodcutter to the helper in this tick, so a click in the next one rolls.
        const facing = st.player?.combat?.targetType === 'player';
        if (facing && delay < n && roll !== n) { delay = n + 1; byKnife = false; note += ' HIT'; }
        const standing = n >= walkEnd;
        if (!aim || !locs[aim.tree] || roll === n) {
            const here = aim && locs[aim.tree] && besideTree(at, OAK_TREES[aim.tree]!) && OAK_TREES[aim.tree]!.oak ? aim : undefined;
            aim = here ?? nextTree(at, Math.max(last, n - 1), level, back, respawn);
        }
        const loc = aim ? locs[aim.tree] : undefined, beside = !!aim && besideTree(at, OAK_TREES[aim.tree]!);
        // A clear input ends the interaction with the tree or the helper, so the next hit counts.
        const clear = () => {
            const low = (s.sdk.getSkill('Prayer')?.level ?? 0) <= 12, drink = low ? pack.find(i => POTIONS.includes(i.id)) : undefined;
            const keep = slot(LOG), junk = pack.filter(i => (i.id === LOG || i.id === OAK_LOG) && i.slot !== keep);
            const hands = pack.find(i => HANDS.includes(i.id));
            if (drink) send({ type: 'useInventoryItem', slot: drink.slot, optionIndex: drink.optionsWithIndex?.find(q => /^drink$/i.test(q.text))?.opIndex ?? 1 });
            if (junk.length) for (const j of junk.slice(0, 2)) send({ type: 'dropItem', slot: j.slot });
            else if (!drink && hands) send({ type: 'useInventoryItem', slot: hands.slot, optionIndex: hands.optionsWithIndex?.find(q => /^wear$/i.test(q.text))?.opIndex ?? 2 });
        };
        const cut = () => {
            const knife = slot(KNIFE), log = slot(LOG);
            if (knife === undefined || log === undefined) return;
            send({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log });
            send({ type: 'clickComponent', componentId: makeOne });
            send({ type: 'closeModal' });
            delay = n + 3;
            byKnife = true;
        };
        if (delay === n + 1 && loc && beside && standing) {
            send({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: loc.optionsWithIndex.find(q => /chop/i.test(q.text))?.opIndex ?? 1 });
            roll = n + 1;
            note += ` click ${loc.x},${loc.z}`;
        } else if (delay > n + 1) {
            note += ' wait';
        } else if (aim && !beside && standing) {
            send({ type: 'walkTo', x: aim.stand.x, z: aim.stand.z, running: true });
            const steps = oakSteps(at).get(id(aim.stand.x, aim.stand.z)) ?? 9;
            walkEnd = n + Math.max(1, Math.ceil(steps / 2));
            res.moves++;
            note += ` go ${aim.stand.x},${aim.stand.z}`;
            if (loc && steps <= 4 && delay <= n) cut();
        } else if (aim && !beside) {
            note += ' walk';
        } else if (loc && beside && n - waitFrom >= 5 && delay <= n) {
            // No hit came: the knife gives the roll.
            cut();
            waitFrom = n;
            note += ' knife';
        } else {
            clear();
            note += ' clear';
        }
        if (n - begin < (o.trace ?? 0)) console.log(`OAK ${n - begin} p=${at.x},${at.z} d=${delay - n} up=${up.map(u => (u ? 1 : 0)).join('')} lvl=${level}${facing ? ' face' : ''}${note} ${(st.gameMessages ?? []).filter(m => m.tick === n).map(m => m.text).join('|')}`);
        await Promise.all(acts);
        await waitTicks(s, 1);
    }
    return { ...res, expected: Math.round(expected * 10) / 10, ticks: s.tick() - begin, gaps, backs };
}
