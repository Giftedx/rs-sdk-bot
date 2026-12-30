// Bench worker: the Ranged XP a tick of the bow hunt (scripts/route/frem-ikov-misc-prep.ts runIkovGatherCombat) at one
// soft target. It starts at the spot with the kit worn and stops after TICKS, so the rate holds no walk and no bank.
// XP=<n> measures the whole visit to the giants in place of the rate: the walk from the bank tile where it starts, the hunt to that
// XP with the arrow kinds in the pack, their big bones buried and the body talisman picked up, and the teleport to Falador.
// Usage: bun scripts/measure/soft-target.ts <bot> <site> [TICKS=1500] [PICK=<least arrows of a pile to pick up>] [XP=<Ranged XP>]
import { finish, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { ensureRangedRapidStyle } from '../../packages/workers/src/combat/ranged-dragons';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { equipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { createEdgevilleTravel } from '../../packages/workers/src/combat/survivability';
import { castTeleportTo, HOBGOBLIN_HITPOINTS, HOBGOBLIN_SITES, runIkovGatherCombat } from '../route/frem-ikov-misc-prep';

const IRON_ARROW = 884, BIG_BONES = 532, BODY_TALISMAN = 1446, ARROWS = [884, 886, 888];
/** Spawn boxes of the map files with room to wander, and the hitpoints of the npc configs. */
const SITES: Record<string, { spot: { x: number; z: number }; box: readonly [number, number, number, number]; hp: Readonly<Record<number, number>> }> = {
    hobgoblin: { spot: HOBGOBLIN_SITES.peninsula.spot, box: [2896, 3256, 2930, 3304], hp: HOBGOBLIN_HITPOINTS },
    terrorbird: { spot: { x: 2380, z: 3436 }, box: [2368, 3422, 2390, 3447], hp: { 136: 34 } },
    ghoul: { spot: { x: 3416, z: 3511 }, box: [3404, 3502, 3428, 3525], hp: { 1218: 50 } },
    'moss-giant': { spot: { x: 2555, z: 3405 }, box: [2543, 3395, 2563, 3416], hp: { 112: 60 } },
    'falador-guard': { spot: { x: 2961, z: 3386 }, box: [2946, 3375, 2972, 3402], hp: { 9: 22 } },
    'ardougne-guard': { spot: { x: 2660, z: 3306 }, box: [2645, 3295, 2672, 3322], hp: { 32: 22 } },
    // The room of three beside the blue dragon camp, away from the grown dragons (slayer-training.ts SLAYER_CAMPS).
    'baby-dragon': { spot: { x: 2896, z: 9766 }, box: [2885, 9757, 2908, 9778], hp: { 52: 50 } },
    'hill-giant': { spot: { x: 3113, z: 9831 }, box: [3094, 9822, 3127, 9855], hp: { 117: 35 } },
};
const [bot, name = '', ...args] = process.argv.slice(2);
const site = SITES[name];
const arg = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? fallback);
const TICKS = arg('TICKS', 1500), PICK = arg('PICK', 0), XP = arg('XP', 0);
if (!bot || !site || !Number.isSafeInteger(TICKS) || TICKS < 1 || !Number.isSafeInteger(PICK) || PICK < 0) {
    console.log(`RESULT fail usage: bun scripts/measure/soft-target.ts <bot> <${Object.keys(SITES).join('|')}> [TICKS=1500] [PICK=0]`);
    process.exit(2);
}
const s = await openBot(bot);
try {
    // Rapid shoots every 3 ticks and Accurate every 4 (player_ranged.rs2), for the same XP a hitpoint.
    if (!await ensureRangedRapidStyle(s)) throw Error('Rapid is not set');
    const xp = () => s.sdk.getSkillXp('Ranged') ?? 0;
    const arrows = () => countById(s.sdk.getInventory(), IRON_ARROW) + countById(s.sdk.getEquipment(), IRON_ARROW);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const start = s.tick(), xp0 = xp(), arrows0 = arrows(), end = start + TICKS;
    let hpMin = hp();
    s.onTick(() => { hpMin = Math.min(hpMin, hp()); });
    const [minX, minZ, maxX, maxZ] = site.box;
    const at = { ...site.spot, level: 0 };
    const target = xp0 + XP, over = () => XP ? xp() >= target : s.tick() >= end;
    if (XP) {
        const travel = createEdgevilleTravel(s as any), walker = await sessionWalker(s);
        try {
            if (!await travel.walk(s as any, 'giant', at, async (x, z, tol = 2) => (await walkPath(walker, [{ x, z, tol }])).ok, () => false, 2)) throw Error('the way to the giants failed');
        } finally { travel.close(); }
        console.log(`SOFT_TARGET_WAY ${JSON.stringify({ ticks: s.tick() - start })}`);
    }
    let kills = 0;
    for (const arrow of XP ? ARROWS : [IRON_ARROW]) {
        const worn = () => s.sdk.getEquipment().some(e => e.slot === 13 && e.id === arrow);
        if (over() || (XP && !worn() && !countById(s.sdk.getInventory(), arrow))) continue;
        if (XP && !worn()) await equipBatchFastOrBot(s as any, [arrow], { timeoutTicks: 6, stackIds: new Set([arrow]) });
        const left = () => countById(s.sdk.getInventory(), arrow) + countById(s.sdk.getEquipment(), arrow);
        kills += await runIkovGatherCombat(s, {
        inPlace: true, inPlaceStyle: 'ranged', stayAtEnd: true,
        bankTile: at, spotTile: at, label: `soft-target-${name}`, bankLabel: name,
        isTargetNpc: n => n.id in site.hp,
        inBounds: n => n.x >= minX && n.x <= maxX && n.z >= minZ && n.z <= maxZ,
        npcHitpoints: id => site.hp[id],
        idleRecenterRadius: 4,
        wantLootId: id => XP > 0 && (id === BIG_BONES || (id === BODY_TALISMAN && !countById(s.sdk.getInventory(), BODY_TALISMAN))),
        ...(XP ? { bury: BIG_BONES } : {}),
        arrowPile: PICK,
        nearFinalDrop: () => false,
        goalMet: () => over() || left() === 0,
        }, XP ? s.tick() + 10_000 : end);
    }
    if (XP) await castTeleportTo(s, 'magic:falador_teleport', { x: 2965, z: 3378 });
    const ticks = s.tick() - start, gain = xp() - xp0;
    const p = s.sdk.getState()?.player;
    await finish([s], kills > 0 && (XP ? xp() >= target : ticks >= TICKS || arrows() === 0), `soft-target ${name} kills=${kills} xpPerTick=${(gain / ticks).toFixed(1)} xpGain=${gain} ticks=${ticks} arrows=${arrows0 - arrows()} hpMin=${hpMin} talisman=${countById(s.sdk.getInventory(), BODY_TALISMAN)} level=${s.sdk.getSkill('Ranged')?.baseLevel} at=${p?.worldX},${p?.worldZ}`);
} catch (e) {
    await finish([s], false, String(e));
}
