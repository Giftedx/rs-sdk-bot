// Bench worker: the Ranged XP a tick of the bow hunt (scripts/route/frem-ikov-misc-prep.ts runIkovGatherCombat) at one
// soft target. It starts at the spot with the kit worn and stops after TICKS, so the rate holds no walk and no bank.
// Usage: bun scripts/measure/soft-target.ts <bot> <site> [TICKS=1500] [PICK=<least arrows of a pile to pick up>]
import { finish, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { ensureRangedRapidStyle } from '../../packages/workers/src/combat/ranged-dragons';
import { HOBGOBLIN_HITPOINTS, HOBGOBLIN_SITES, runIkovGatherCombat } from '../route/frem-ikov-misc-prep';

const IRON_ARROW = 884;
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
const TICKS = arg('TICKS', 1500), PICK = arg('PICK', 0);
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
    const kills = await runIkovGatherCombat(s, {
        inPlace: true, inPlaceStyle: 'ranged', stayAtEnd: true,
        bankTile: at, spotTile: at, label: `soft-target-${name}`, bankLabel: name,
        isTargetNpc: n => n.id in site.hp,
        inBounds: n => n.x >= minX && n.x <= maxX && n.z >= minZ && n.z <= maxZ,
        npcHitpoints: id => site.hp[id],
        idleRecenterRadius: 4,
        wantLootId: () => false,
        arrowPile: PICK,
        nearFinalDrop: () => false,
        goalMet: () => s.tick() >= end || arrows() === 0,
    }, end);
    const ticks = s.tick() - start, gain = xp() - xp0;
    const p = s.sdk.getState()?.player;
    await finish([s], kills > 0 && (ticks >= TICKS || arrows() === 0), `soft-target ${name} kills=${kills} xpPerTick=${(gain / ticks).toFixed(1)} xpGain=${gain} ticks=${ticks} arrows=${arrows0 - arrows()} hpMin=${hpMin} level=${s.sdk.getSkill('Ranged')?.baseLevel} at=${p?.worldX},${p?.worldZ}`);
} catch (e) {
    await finish([s], false, String(e));
}
