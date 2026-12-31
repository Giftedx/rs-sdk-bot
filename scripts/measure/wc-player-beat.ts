// Woodcutting 1-99 with a chop each 2 ticks: a helper player throws darts at the runner in the low Wilderness.
// Usage: bun scripts/measure/wc-player-beat.ts <runner> <helper>   Env: CAP (ticks), GOAL (level), WC_TRACE=1.
//
// Mechanism (code-read):
// - Each player attack queues pvp_retaliate on the target, also after a miss (pvp_ranged.rs2). With auto-retaliate on and
//   busy2 = false, the queue sets %action_delay = map_clock + attackrate/2 - (1 on rapid) (auto_retaliate.rs2). A shortbow
//   on rapid gives clock + 1, and a tree click on the next tick rolls at once (woodcut.rs2).
// - A dart on rapid has a 2-tick attack, so one attacker gives a roll each 2 ticks. A single-way zone is enough.
// - busy2 is an open interaction or a path. So the runner clears its tree click on each hit tick before the queue runs.
import { finish } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { openHelperAndMain, slotOfId, walkWaypointsSafe } from '../gathering-specialist-lib';

const AXE = 1359, SHORTBOW = 841, AIR_RUNE = 556, LOGS = 1511, OAK_LOGS = 1521, LOBSTER = 379, BRONZE_DART = 806;
const AUTO_RETALIATE_ON_COMP = 150;
const OAKS: readonly (readonly [number, number])[] = [[3010, 3534], [3010, 3539], [3017, 3536], [3010, 3525]];
const START = [3013, 3536, 1] as const;

const [runnerName, helperName] = process.argv.slice(2);
if (!runnerName || !helperName) throw Error('usage: bun scripts/measure/wc-player-beat.ts <runner> <helper>');
const CAP = Number(process.env.CAP ?? 3600);
const GOAL = Number(process.env.GOAL ?? 99);
const TRACE = process.env.WC_TRACE === '1';

type Tile = { x: number; z: number };
const size = (oak: boolean) => (oak ? 3 : 2);
const beside = (p: Tile, t: Tile, n: number) =>
    ((p.x === t.x - 1 || p.x === t.x + n) && p.z >= t.z && p.z < t.z + n) || ((p.z === t.z - 1 || p.z === t.z + n) && p.x >= t.x && p.x < t.x + n);
const gap = (p: Tile, t: Tile, n: number) =>
    Math.max(t.x - 1 - p.x, 0, p.x - t.x - n, t.z - 1 - p.z, p.z - t.z - n);

async function wear(s: Session, ids: readonly number[]): Promise<void> {
    for (const id of ids) {
        const item = s.sdk.getInventory().find(i => i.id === id);
        if (!item) continue;
        const op = item.optionsWithIndex?.find(o => /^(wield|wear|equip)$/i.test(o.text))?.opIndex ?? 2;
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
    }
    await waitTicks(s, 1);
    await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
}

const { main, helper, stopped } = await openHelperAndMain(runnerName, helperName);
if (!helper) throw Error('wc-player-beat needs the helper in this process');
const t0 = main.tick();
const stop = () => stopped() || main.tick() - t0 >= CAP;
const pos = (s: Session): Tile | undefined => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ } : undefined;
};
let lastHit = -99, hits = 0, damage = 0;
const seen = new Set<string>();
const armour = (s: Session) => s.sdk.getInventory().filter(i => /^(bronze|iron) (platebody|platelegs|full helm|kiteshield)$/i.test(i.name)).map(i => i.id);

let ok = false, detail = '';
try {
    await wear(helper, [...armour(helper), BRONZE_DART]);
    let lastAttack = -99, attacks = 0;
    // The helper attacks again only when the beat stops. A click during the beat could move it.
    helper.onTick(() => {
        const now = helper.tick();
        const target = helper.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === main.name.toLowerCase());
        if (!target || target.distance > 12 || now - lastAttack < 4 || main.tick() - lastHit < 4) return;
        const p = pos(main);
        if (!p || p.z < 3522) return;
        lastAttack = now;
        attacks++;
        void helper.direct({ type: 'interactPlayer', playerIndex: target.index, optionIndex: 2, reason: 'SDK' });
    });

    await wear(main, [...armour(main), SHORTBOW]);
    if (main.sdk.getState()?.autoRetaliateEnabled === false)
        await main.direct({ type: 'clickComponent', componentId: AUTO_RETALIATE_ON_COMP, reason: 'SDK' });
    await walkWaypointsSafe(main, [[...START]], stop);
    const arrive = main.tick() - t0;

    let rolls = 0, logs = 0, lateHits = 0, noTree = 0, walks = 0, eats = 0;
    let lastXp = main.sdk.getSkillXp('Woodcutting') ?? 0;
    // First tick on which the runner has no open interaction and no path, or Infinity until a clear is sent.
    let freeAt = main.tick() + 1;
    let goalTile: Tile | null = null;
    const deadUntil = new Map<string, number>();
    const marks: string[] = [];

    const clear = () => {
        const axe = slotOfId(main, AXE), rune = slotOfId(main, AIR_RUNE);
        freeAt = main.tick() + 1;
        goalTile = null;
        return axe !== undefined && rune !== undefined
            ? main.direct({ type: 'useItemOnItem', sourceSlot: axe, targetSlot: rune, reason: 'SDK' })
            : main.direct({ type: 'closeModal', reason: 'SDK' });
    };

    while (!stop()) {
        const now = main.tick(), st = main.sdk.getState(), p = pos(main);
        if (!st || !p) { await waitTicks(main, 1); continue; }
        const xp = main.sdk.getSkillXp('Woodcutting') ?? 0, level = main.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        if (xp > lastXp) { logs++; lastXp = xp; }
        if (level >= GOAL) { ok = true; break; }
        if ((now - t0) % 200 === 0) marks.push(`${now - t0}:${level}`);

        let hit = false;
        for (const e of st.combatEvents ?? []) {
            if (e.type !== 'damage_taken' || e.tick !== now) continue;
            const key = `${e.tick}:${e.sourceIndex}:${e.damage}`;
            if (seen.has(key)) continue;
            seen.add(key);
            hit = true;
            hits++;
            damage += e.damage;
        }
        if (hit) lastHit = now;

        const oak = level >= 15, n = size(oak);
        const alive = st.nearbyLocs.filter(l => (oak ? /^oak$/i : /^tree$/i).test(l.name)
            && l.optionsWithIndex?.some(o => /chop/i.test(o.text)) && l.x >= 3008 && l.x <= 3021 && l.z >= 3522 && l.z <= 3542);
        if (oak) for (const [x, z] of OAKS) {
            const key = `${x},${z}`;
            if (alive.some(l => l.x === x && l.z === z)) deadUntil.delete(key);
            else if (!deadUntil.has(key)) deadUntil.set(key, now + 29);
        }
        const here = alive.find(l => beside(p, l, n));
        const acts: Promise<unknown>[] = [];
        const pack = main.sdk.getInventory();
        const hp = main.sdk.getSkill('Hitpoints')?.level ?? 10;
        const food = pack.find(i => i.id === LOBSTER);

        if (here && hit && now >= freeAt) {
            const junk = pack.find(i => i.id === LOGS || i.id === OAK_LOGS);
            if (junk && pack.length >= 24) acts.push(main.direct({ type: 'dropItem', slot: junk.slot, reason: 'SDK' }));
            const op = here.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
            acts.push(main.direct({ type: 'interactLoc', x: here.x, z: here.z, locId: here.id, optionIndex: op, reason: 'SDK' }));
            rolls++;
            freeAt = Infinity;
            goalTile = null;
        } else if (here) {
            if (hit) lateHits++;
            // Food adds to %action_delay, so the runner eats inside a beat only when it must.
            if (food && hp <= 4) { acts.push(main.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' })); eats++; }
            acts.push(clear());
        } else {
            noTree++;
            if (food && hp <= 7) { acts.push(main.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' })); eats++; }
            const next = [
                ...alive.map(l => ({ x: l.x, z: l.z, wait: 0 })),
                ...(oak ? OAKS.filter(([x, z]) => deadUntil.has(`${x},${z}`)).map(([x, z]) => ({ x, z, wait: Math.max(0, deadUntil.get(`${x},${z}`)! - now) })) : []),
            ].sort((a, b) => Math.max(a.wait, Math.ceil(gap(p, a, n) / 2)) - Math.max(b.wait, Math.ceil(gap(p, b, n) / 2)) || gap(p, a, n) - gap(p, b, n))[0];
            if (!next || beside(p, next, n)) acts.push(clear());
            else if (!goalTile || !beside(goalTile, next, n)) {
                const stands: { x: number; z: number; far: number; away: number }[] = [];
                for (let i = 0; i < n; i++) for (const [x, z] of [[next.x + i, next.z - 1], [next.x + i, next.z + n], [next.x - 1, next.z + i], [next.x + n, next.z + i]] as const) {
                    const far = Math.max(Math.abs(x - p.x), Math.abs(z - p.z));
                    const away = Math.min(...OAKS.filter(([a, b]) => a !== next.x || b !== next.z).map(([a, b]) => gap({ x, z }, { x: a, z: b }, 3)));
                    stands.push({ x, z, far: Math.ceil(far / 2), away });
                }
                stands.sort((a, b) => a.far - b.far || a.away - b.away);
                const stand = stands.find(t => { const path = main.sdk.findPath(t.x, t.z); return path.success && path.reachedDestination === true; });
                if (stand) {
                    walks++;
                    goalTile = { x: stand.x, z: stand.z };
                    freeAt = now + 1 + stand.far;
                    acts.push(main.direct({ type: 'walkTo', x: stand.x, z: stand.z, running: true, reason: 'SDK' }));
                } else acts.push(clear());
            }
        }
        if (TRACE && now - t0 - arrive < 260)
            console.log(`BEAT t=${now - t0} p=${p.x},${p.z} hit=${hit ? 1 : 0} free=${now >= freeAt || freeAt === now + 1 ? 1 : 0} here=${here ? `${here.x},${here.z}` : '-'} lvl=${level} xp=${xp} hp=${hp} rolls=${rolls} logs=${logs}`);
        await Promise.all(acts);
        await waitTicks(main, 1);
    }
    detail = `level=${main.sdk.getSkill('Woodcutting')?.baseLevel} xp=${main.sdk.getSkillXp('Woodcutting')} ticks=${main.tick() - t0} arrive=${arrive} rolls=${rolls} logs=${logs} hits=${hits} lateHits=${lateHits} noTree=${noTree} walks=${walks} eats=${eats} damage=${damage} attacks=${attacks} combat=${main.sdk.getState()?.player?.combatLevel}/${helper.sdk.getState()?.player?.combatLevel} marks=${marks.join('|')}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)} ticks=${main.tick() - t0}`;
}
await finish([main, helper], ok, detail);
