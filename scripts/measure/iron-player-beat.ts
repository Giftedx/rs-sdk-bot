// Iron ore at the hobgoblin mine in the Wilderness (level 31) with a helper player that sets the roll of each second rock beside a tile.
// Usage: bun scripts/measure/iron-player-beat.ts <runner> <helper>   [ORES=n] [CAP=ticks] [HITS=0] [BEAT_TRACE=ticks]. HITS=0: knife only.
// The rule and the planner are in packages/workers/src/gather/iron-beat.ts.
import { finish } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { IronBeatPlan, type Spot } from '../../packages/workers/src/gather/iron-beat';
import { openHelperAndMain, slotOfId, SKILL_MULTI3_MAKE1_A } from '../gathering-specialist-lib';

const KNIFE = 946, LOG = 1511, IRON_ORE = 440, SHORTBOW = 841, AIR_RUNE = 556, BRONZE_AXE = 1351, BRONZE_DART = 806;
const AUTO_RETALIATE_ON_COMP = 150;
const ROCKS: readonly Spot[] = [[3099, 3765], [3099, 3766], [3099, 3767], [3099, 3768], [3100, 3765], [3100, 3766], [3101, 3765], [3101, 3768]]
    .map(([x, z]) => ({ x: x!, z: z! }));

const [runnerName, helperName] = process.argv.slice(2);
if (!runnerName || !helperName) throw Error('usage: bun scripts/measure/iron-player-beat.ts <runner> <helper>');
const args = Object.fromEntries(process.argv.slice(4).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ORES = Number(args.ORES ?? 200), CAP = Number(args.CAP ?? 1200), TRACE = Number(args.BEAT_TRACE ?? 0), HITS = args.HITS !== '0';

const { main, helper, stopped } = await openHelperAndMain(runnerName, helperName);
if (!helper) throw Error('iron-player-beat needs the helper in this process');
const t0 = main.tick();
const stop = () => stopped() || main.tick() - t0 >= CAP;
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
    await Promise.all([wear(helper, [...armour(helper), BRONZE_DART]), wear(main, [...armour(main), SHORTBOW])]);
    if (main.sdk.getState()?.autoRetaliateEnabled === false) await main.direct({ type: 'clickComponent', componentId: AUTO_RETALIATE_ON_COMP, reason: 'SDK' });
    await waitTicks(main, 1);

    let respawn = Number(args.RESPAWN ?? 13);
    let plan = new IronBeatPlan(ROCKS, respawn);
    const back = ROCKS.map(() => -Infinity), wasUp = ROCKS.map(() => true), downAt = ROCKS.map(() => -Infinity);
    const seen = new Set<string>(), dropAt = new Map<number, number>(), gaps: Record<number, number> = {}, lags: Record<number, number> = {}, backs: Record<number, number> = {};
    let delay = -Infinity, last = main.tick(), click: { rock: number; at: number } | undefined, walkEnd = -Infinity;
    let made = 0, hits = 0, damage = 0, misses = 0, cuts = 0, asked = 0, useful = 0, lostHits = 0, lag = 2, minHp = 99;
    let askedAt = -99, hitDue = -99, helperBusy = false;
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
                made++;
                if (first < 0) first = n; else gaps[n - last] = (gaps[n - last] ?? 0) + 1;
                last = n;
            } else { failed = true; misses++; }
            click = undefined;
        }
        lastXp = xp;
        let hit = false;
        for (const e of st.combatEvents ?? []) {
            if (e.type !== 'damage_taken' || e.tick !== n) continue;
            const key = `${e.tick}:${e.sourceIndex}:${e.damage}`;
            if (seen.has(key)) continue;
            seen.add(key);
            hit = true;
            hits++;
            damage += e.damage;
        }
        if (hit && askedAt > 0) { lags[n - askedAt] = (lags[n - askedAt] ?? 0) + 1; }
        const idle = n > walkEnd && !ore && !failed;
        if (hit && idle && delay < n) { delay = n + 1; useful++; }
        if (hitDue === n && !hit) lostHits++;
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
        const ask = (due: number) => {
            if (!HITS || n !== due - lag || n - askedAt < 3) return;
            const target = helper.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === main.name.toLowerCase());
            if (!target) return;
            askedAt = n; hitDue = due; helperBusy = true; asked++;
            help.push(helper.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' }));
            note += ` ask@${due}`;
        };
        /** Ask for the hit after the roll at `roll` on rock `i`, when the plan stays on this tile. */
        const askAfter = (roll: number, i: number, stand: Spot) => {
            const then = [...back];
            then[i] = roll + respawn;
            if (plan.next(roll, stand, then, 3, HITS)?.hit) ask(roll + 1);
        };
        if (delay === n + 1 && n >= walkEnd) {
            const free = ROCKS.map((r, i) => i).filter(i => up[i] && beside(ROCKS[i]!));
            const i = free.sort((a, b) => downAt[a]! - downAt[b]!)[0];
            if (i !== undefined) {
                const loc = st.nearbyLocs.find(l => l.x === ROCKS[i]!.x && l.z === ROCKS[i]!.z && (l.id === 2092 || l.id === 2093))!;
                if (pack.length >= 26) drop(1);
                send({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: loc.optionsWithIndex.find(o => /^mine$/i.test(o.text))!.opIndex });
                click = { rock: i, at: n + 1 };
                note += ` click ${loc.x},${loc.z}`;
                askAfter(n + 1, i, at);
            }
        } else if (delay <= n) {
            const waitHit = !failed && hitDue === n + 1;
            if (waitHit) { drop(3); note += ' wait'; }
            else {
                const from = Math.max(last, n - 1), next = plan.next(ore || failed ? n : from, at, back, 3, false);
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
            // The roll at `delay` is on the oldest free rock beside the tile of the walk.
            const i = ROCKS.map((r, i) => i).filter(i => beside(ROCKS[i]!) && (up[i] || back[i]! < delay)).sort((a, b) => downAt[a]! - downAt[b]!)[0];
            if (i !== undefined && n >= walkEnd) askAfter(delay, i, at);
        }
        // One dart only: the helper leaves its target on the tick after the click.
        if (helperBusy && n === askedAt + 1) {
            const axe = slotOfId(helper, BRONZE_AXE), rune = slotOfId(helper, AIR_RUNE);
            if (axe !== undefined && rune !== undefined) help.push(helper.direct({ type: 'useItemOnItem', sourceSlot: axe, targetSlot: rune, reason: 'SDK' }));
            helperBusy = false;
        }
        if (n - begin < TRACE) console.log(`BEAT ${n - begin} p=${at.x},${at.z} ${ore ? 'ORE' : failed ? 'FAIL' : '-'}${hit ? ' HIT' : ''} d=${delay - n} up=${up.map(u => (u ? 1 : 0)).join('')} hp=${hp} made=${made}${note}`);
        await Promise.all([...acts, ...help]);
        await waitTicks(main, 1);
    }
    const span = last - first;
    ok = made >= ORES;
    detail = `made=${made} ticks=${main.tick() - t0} rate=${(span / Math.max(1, made - 1)).toFixed(3)} misses=${misses} cuts=${cuts} asked=${asked} hits=${hits} useful=${useful} lost=${lostHits} damage=${damage} minHp=${minHp} gaps=${JSON.stringify(gaps)} lags=${JSON.stringify(lags)} backs=${JSON.stringify(backs)}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)} ticks=${main.tick() - t0}`;
}
await finish([main, helper], ok, detail);
