// Iron ore at the hobgoblin mine in the Wilderness (level 31) with a helper player that sets the roll of each second rock beside a tile.
// Usage: bun scripts/measure/iron-player-beat.ts <runner> <helper>   [ORES=n] [CAP=ticks] [HITS=0] [BEAT_TRACE=ticks]. HITS=0: knife only.
// The rule and the planner are in packages/workers/src/gather/iron-beat.ts.
import { finish } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { CAST_TICKS, IronBeatPlan, type Spot } from '../../packages/workers/src/gather/iron-beat';
import { openHelperAndMain, slotOfId, SKILL_MULTI3_MAKE1_A, walkWaypointsSafe } from '../gathering-specialist-lib';

const KNIFE = 946, LOG = 1511, IRON_ORE = 440, SHORTBOW = 841, SHARK = 385;
const RETALIATE_ON = 150, RETALIATE_OFF = 151;
/** Monsters do not hunt a player who stays this long within 21 tiles (Player.ts zonesAfk). */
const AFK_TICKS = 1_005;
/**
 * The helper starts at MEET_FROM, which makes a square of x 3107 to 3127, and waits at WAIT, out of reach of the hobgoblins. The server keeps
 * the last two squares, so the count stays when it comes back. It casts on the runner at MEET from MEET_FROM (row 3767 is clear), and then
 * from CAST_FROM: 7 tiles from the last rock, the reach of the runner's bow, so the runner does not walk when it turns to the helper.
 */
const MEET: Spot = { x: 3126, z: 3767 }, MEET_FROM: Spot = { x: 3117, z: 3767 }, WAIT: Spot = { x: 3132, z: 3770 }, CAST_FROM: Spot = { x: 3107, z: 3767 };
const ROCKS: readonly Spot[] = [[3099, 3765], [3099, 3766], [3099, 3767], [3099, 3768], [3100, 3765], [3100, 3766], [3101, 3765], [3101, 3768]]
    .map(([x, z]) => ({ x: x!, z: z! }));

const [runnerName, helperName] = process.argv.slice(2);
if (!runnerName || !helperName) throw Error('usage: bun scripts/measure/iron-player-beat.ts <runner> <helper>');
const args = Object.fromEntries(process.argv.slice(4).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ORES = Number(args.ORES ?? 200), CAP = Number(args.CAP ?? 1200), TRACE = Number(args.BEAT_TRACE ?? 0), HITS = args.HITS !== '0';

const { main, helper, stopped } = await openHelperAndMain(runnerName, helperName);
if (!helper) throw Error('iron-player-beat needs the helper in this process');
const t0 = main.tick();
const stop = () => stopped() || main.tick() - t0 >= CAP + AFK_TICKS;
const pos = (s: Session): Spot | undefined => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ } : undefined;
};
async function wear(s: Session, ids: readonly number[]) {
    for (const id of ids) {
        const item = s.sdk.getInventory().find(i => i.id === id);
        const op = item?.optionsWithIndex?.find(o => /^(wield|wear|equip)$/i.test(o.text))?.opIndex;
        if (item && op !== undefined) await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
    }
    await waitTicks(s, 1);
    await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
}
const armour = (s: Session) => s.sdk.getInventory().filter(i => /(platebody|platelegs|full helm|kiteshield)$/i.test(i.name)).map(i => i.id);

let ok = false, detail = '';
try {
    await Promise.all([wear(helper, armour(helper)), wear(main, [...armour(main), SHORTBOW])]);
    const retaliate = async (x: Session, on: boolean) => {
        if (x.sdk.getState()?.autoRetaliateEnabled !== on) await x.direct({ type: 'clickComponent', componentId: on ? RETALIATE_ON : RETALIATE_OFF, reason: 'SDK' });
    };
    await Promise.all([retaliate(main, true), retaliate(helper, false)]);
    const eat = (x: Session, below: number) => {
        const food = x.sdk.getInventory().find(i => i.id === SHARK);
        return food && (x.sdk.getSkill('Hitpoints')?.level ?? 99) < below ? x.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' }) : undefined;
    };
    const go = (x: Session, to: Spot) => x.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
    await go(helper, WAIT);
    await waitTicks(main, 10);
    for (let i = 0; i < Number(args.AFK ?? AFK_TICKS) && !stopped(); i++) {
        await eat(helper, 7);
        // A dropped bucket counts as progress: the session watch stops a player after 900 ticks without any.
        if (i === 500) for (const x of [main, helper]) await x.direct({ type: 'dropItem', slot: slotOfId(x, 1925)!, reason: 'SDK' });
        if (i % 100 === 99) await main.direct({ type: 'walkTo', x: 3087 + (i % 200 === 99 ? 1 : 0), z: 3496, running: false, reason: 'SDK' });
        await waitTicks(main, 1);
    }
    console.log(`BEAT waited ${main.tick() - t0} stopped=${stopped()} hp=${helper.sdk.getSkill('Hitpoints')?.level} in=${helper.sdk.getState()?.inGame}/${main.sdk.getState()?.inGame}`);
    const left = main.tick(), foodLeft = helper.sdk.getInventory().filter(i => i.id === SHARK).length;
    // One spell as soon as the runner is in reach, and then one in each 6 ticks: no monster can start a fight with the runner.
    const spell = componentId('magic:wind_strike');
    let castAt = -Infinity, castTick = -99, casts = 0;
    const cast = () => {
        const target = helper.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === main.name.toLowerCase());
        if (!target || main.tick() + 1 < castAt || Math.abs(target.x - (pos(helper)?.x ?? 0)) > 9) return undefined;
        castTick = main.tick() + 1;
        castAt = castTick + CAST_TICKS;
        casts++;
        return helper.direct({ type: 'spellOnPlayer', playerIndex: target.index, spellComponent: spell, reason: 'SDK' });
    };
    void go(helper, MEET_FROM);
    await walkWaypointsSafe(main, [[3112, 3560, 4], [3126, 3650, 4], [MEET.x, 3745, 1], [MEET.x, MEET.z, 0]], stop);
    const magic = () => helper.sdk.getSkillXp('Magic') ?? 0;
    let magicXp = magic(), landed = false;
    for (let i = 0; i < 60 && !stop(); i++) {
        const at = pos(main)!, from = pos(helper)!;
        if (magic() > magicXp) { magicXp = magic(); landed = true; }
        if (TRACE) console.log(`BEAT in ${main.tick()} p=${at.x},${at.z} helper=${from.x},${from.z} castAt=${castAt} xp=${magicXp} hp=${main.sdk.getSkill('Hitpoints')?.level}`);
        if (at.x === 3100 && at.z === 3767 && landed) break;
        const acts: Promise<unknown>[] = [], sent = cast();
        if (sent) acts.push(sent);
        else if (landed && from.x > CAST_FROM.x && main.tick() > castTick) acts.push(go(helper, CAST_FROM));
        if (landed && at.x > 3100) acts.push(go(main, { x: 3100, z: 3767 }));
        await Promise.all(acts);
        await waitTicks(main, 1);
    }
    const arrive = main.tick() - left;
    const p0 = pos(main);
    if (p0?.x !== 3100 || p0.z !== 3767) throw Error(`the runner stands at ${p0?.x},${p0?.z}`);
    const style = (x: Session) => JSON.stringify((x.sdk.getState() as { combatStyle?: unknown } | null)?.combatStyle);
    if (TRACE) console.log(`BEAT styles main=${style(main)} helper=${style(helper)} retaliate=${main.sdk.getState()?.autoRetaliateEnabled}`);
    let respawn = Number(args.RESPAWN ?? 13);
    let plan = new IronBeatPlan(ROCKS, respawn);
    const back = ROCKS.map(() => -Infinity), wasUp = ROCKS.map(() => true), downAt = ROCKS.map(() => -Infinity);
    const dropAt = new Map<number, number>(), gaps: Record<number, number> = {}, backs: Record<number, number> = {};
    let delay = -Infinity, last = main.tick(), click: { rock: number; at: number } | undefined, walkEnd = -Infinity;
    let made = 0, damage = 0, misses = 0, cuts = 0, useful = 0, minHp = 99, late = 0, lead: 1 | 2 = 1, facing = false, waitTo = -99, flips = 0;
    let lastXp = main.sdk.getSkillXp('Mining') ?? 0, first = -1;
    const begin = main.tick();

    while (!stop() && made < ORES) {
        const n = main.tick(), st = main.sdk.getState(), at = pos(main);
        if (!st || !at) { await waitTicks(main, 1); continue; }
        const up = ROCKS.map(r => st.nearbyLocs.some(l => l.x === r.x && l.z === r.z && l.optionsWithIndex?.some(o => /^mine$/i.test(o.text)) && /rock/i.test(l.name) && l.id !== undefined && (l.id === 2092 || l.id === 2093)));
        ROCKS.forEach((_, i) => {
            if (wasUp[i] && !up[i]) { downAt[i] = n; back[i] = n + respawn; }
            if (!wasUp[i] && up[i]) {
                if (downAt[i]! > 0) backs[n - downAt[i]!] = (backs[n - downAt[i]!] ?? 0) + 1;
                back[i] = -Infinity;
            }
            if (!up[i] && back[i]! <= n) back[i] = n + 1;
            wasUp[i] = up[i]!;
        });
        const xp = main.sdk.getSkillXp('Mining') ?? 0;
        let ore = false, failed = false;
        if (click && n >= click.at) {
            if (xp > lastXp) {
                ore = true;
                if (n - last === 2) useful++;
                made++;
                if (first < 0) first = n; else gaps[n - last] = (gaps[n - last] ?? 0) + 1;
                last = n;
            } else {
                misses++;
                // No swing: the delay was over, and the click started a full swing of 2 ticks. Its roll needs a new click.
                if (st.gameMessages?.some(m => m.tick === n && /swing your pick/i.test(m.text))) failed = true;
                else { delay = n + 2; late++; }
            }
            click = undefined;
        }
        lastXp = xp;
        // The runner turns to the helper on the tick of the hit. With the delay over, the hit sets it to the next tick.
        const face = st.player?.combat?.targetType === 'player', hit = face && !facing;
        facing = face;
        if (hit && (n === castTick || n === castTick + 1)) {
            const now = n === castTick ? 1 : 2;
            if (now !== lead) flips++;
            lead = now;
        }
        if (hit && delay < n && !ore) delay = n + 1;
        else if (!hit && lead === 2 && n === castTick + 1 && n === waitTo) { lead = 1; flips++; }
        for (const e of st.combatEvents ?? []) if (e.type === 'damage_taken' && e.tick === n) damage += e.damage;
        const hp = main.sdk.getSkill('Hitpoints')?.level ?? 10;
        minHp = Math.min(minHp, hp);

        const acts: Promise<unknown>[] = [], help: Promise<unknown>[] = [];
        const send = (a: Record<string, unknown>) => acts.push(main.direct({ ...a, reason: 'SDK' } as never));
        const pack = main.sdk.getInventory();
        const drop = (most: number) => {
            for (const i of pack.filter(i => (i.id === IRON_ORE || /^uncut /i.test(i.name)) && n - (dropAt.get(i.slot) ?? -9) >= 3).slice(0, most)) {
                dropAt.set(i.slot, n);
                send({ type: 'dropItem', slot: i.slot });
            }
        };
        let note = '';
        const beside = (r: Spot) => Math.abs(r.x - at.x) + Math.abs(r.z - at.z) === 1;
        if (delay === n + 1 && n >= walkEnd) {
            const free = ROCKS.map((r, i) => i).filter(i => up[i] && beside(ROCKS[i]!));
            const i = free.sort((a, b) => downAt[a]! - downAt[b]!)[0];
            if (i !== undefined) {
                const loc = st.nearbyLocs.find(l => l.x === ROCKS[i]!.x && l.z === ROCKS[i]!.z && (l.id === 2092 || l.id === 2093))!;
                if (pack.length >= 26) drop(1);
                send({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: loc.optionsWithIndex.find(o => /^mine$/i.test(o.text))!.opIndex });
                click = { rock: i, at: n + 1 };
                note += ` click ${loc.x},${loc.z}`;
                facing = false;
                if (HITS && lead === 2) {
                    // The helper plays after the runner: its cast goes out with the click, and its hit comes on the tick after the roll.
                    const then = [...back];
                    then[i] = n + 1 + respawn;
                    if (plan.next(n + 1, at, then, 4, castAt, 2)?.hit) {
                        const sent = cast();
                        if (sent) { help.push(sent); waitTo = n + 2; note += ' cast2'; }
                    }
                }
            }
        } else if (delay <= n) {
            const from = failed || ore ? n : Math.max(last, n - 1);
            const next = plan.next(from, at, back, 4, HITS && lead === 1 && from === n ? castAt : Infinity, 1);
            const sent = next?.hit ? cast() : undefined;
            if (sent) {
                help.push(sent);
                waitTo = n + 2;
                drop(3);
                note += ' cast1';
            } else if (waitTo > n) { drop(2); note += ' wait'; }
            else {
                if (next) {
                    const steps = plan.stepsFrom(at).get(`${next.stand.x},${next.stand.z}`) ?? 0;
                    const cut = next.roll - n <= 3;
                    if (steps > 0) {
                        send({ type: 'walkTo', x: next.stand.x, z: next.stand.z, running: true });
                        walkEnd = n + Math.ceil(steps / 2);
                    }
                    if (cut) {
                        send({ type: 'useItemOnItem', sourceSlot: slotOfId(main, KNIFE), targetSlot: slotOfId(main, LOG) });
                        send({ type: 'clickComponent', componentId: SKILL_MULTI3_MAKE1_A });
                        delay = n + 3;
                        cuts++;
                    }
                    if (cut || failed) send({ type: 'closeModal' });
                    if (!cut) drop(2);
                    note += ` go ${next.stand.x},${next.stand.z} r=${next.roll}${cut ? ' cut' : ''}`;
                }
            }
        } else {
            drop(2);
        }
        // The single-way rule holds monsters off the runner until the 8th tick after a cast.
        if (n + 1 >= castTick + 7) { const sent = cast(); if (sent) { help.push(sent); note += ' guard'; } }
        const meal = eat(helper, 7);
        if (meal) help.push(meal);
        if (n - begin < TRACE) console.log(`BEAT ${n - begin} p=${at.x},${at.z} ${ore ? 'ORE' : failed ? 'FAIL' : '-'}${hit ? ' HIT' : ''} L${lead} d=${delay - n} up=${up.map(u => (u ? 1 : 0)).join('')} hp=${hp} made=${made} mxp=${helper.sdk.getSkillXp('Magic')}${note} ${(st.gameMessages ?? []).filter(m => m.tick === n).map(m => m.text).join('|')}`);
        await Promise.all([...acts, ...help]);
        await waitTicks(main, 1);
    }
    const span = last - first;
    ok = made >= ORES;
    detail = `made=${made} ticks=${main.tick() - t0} rate=${(span / Math.max(1, made - 1)).toFixed(3)} misses=${misses} late=${late} arrive=${arrive} food=${foodLeft} cuts=${cuts} casts=${casts} useful=${useful} flips=${flips} damage=${damage} minHp=${minHp} gaps=${JSON.stringify(gaps)} backs=${JSON.stringify(backs)}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)} ticks=${main.tick() - t0}`;
}
await finish([main, helper], ok, detail);
