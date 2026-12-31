// Dragon bones for the Ectofuntus by melee, at the three blue dragons behind the dusty gate (GROWN_DRAGON_CAMP).
// The hunt is runIkovGatherCombat with one prayer held: from melee with the anti-dragon shield worn, from magic without it.
// dragon.rs2 [proc,dragon_fire] caps the fire at 5 with the shield and at 10 with Protect from Magic.
// Usage: bun scripts/route/dragon-bones.ts <account> <bones> [CAP=<ticks>]   (starts at the camp with the kit worn)
import { finish, openBot } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { PROTECT, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { GROWN_DRAGON_CAMP } from '../../packages/workers/src/combat/slayer-training';
import { FALADOR_WEST_BANK } from './smith-unlock';
import { runIkovGatherCombat } from './frem-ikov-misc-prep';

const DRAGON_BONES = 536, SHIELD = 1540;

if (import.meta.main) {
    const [account, want, ...rest] = process.argv.slice(2);
    const cap = Number(rest.find(a => a.startsWith('CAP='))?.slice(4) ?? process.env.CAP ?? 3_000), bones = Number(want);
    if (!account || !Number.isInteger(bones) || bones < 1 || !(cap > 0)) {
        console.error('RESULT fail usage: bun scripts/route/dragon-bones.ts <account> <bones> [CAP=<ticks>]');
        process.exit(2);
    }
    const s = await openBot(account), start = s.tick();
    const held = () => countById(s.sdk.getInventory(), DRAGON_BONES);
    const shield = s.sdk.getEquipment().some(i => i.id === SHIELD);
    const points = () => s.sdk.getState()?.prayers?.prayerPoints ?? 0;
    const from = { points: points(), hp: s.sdk.getSkill('Hitpoints')?.level ?? 0 };
    let kills = 0, error = '';
    const guard = protectSessionPrayer(s.sdk, shield ? PROTECT.melee : PROTECT.magic, 'steady');
    try {
        kills = await runIkovGatherCombat(s, {
            inPlace: true, stayAtEnd: true, label: 'dragon-bones', bankLabel: 'Falador west', bankTile: { ...FALADOR_WEST_BANK, level: 0 },
            spotTile: { x: GROWN_DRAGON_CAMP.x, z: GROWN_DRAGON_CAMP.z, level: 0 },
            isTargetNpc: n => n.id === 55, wantLootId: id => id === DRAGON_BONES, expectsDropOnKill: true,
            nearFinalDrop: () => held() >= bones - 1, goalMet: () => held() >= bones,
        }, start + cap);
    } catch (e) { error = String(e).slice(0, 200); } finally { guard.release(); }
    const p = s.sdk.getState()?.player;
    await finish([s], held() >= bones, `dragon-bones ${JSON.stringify({ shield, kills, bones: held(), ticks: s.tick() - start, points: [from.points, points()], hp: [from.hp, p?.hp], food: s.sdk.getInventory().filter(i => i.id === 379).length, dead: p?.isDead === true, error })}`);
}
