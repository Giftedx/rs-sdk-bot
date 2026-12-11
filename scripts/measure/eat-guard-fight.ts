// Shows the eat guard (packages/core/src/eat-guard.ts) in a fight: the script attacks hill giants and sends no eat input.
// Usage: bun scripts/measure/eat-guard-fight.ts <bot> [capTicks=600]. The account starts in the hill giant room with a
// weapon, plain food and edible items that are not plain food: the bench case `extra:giant-eat-guard` has the start
// state. `otherKept` in the RESULT line counts the edible items that are not plain food, left and at the start: the
// guard must eat none. EAT_GUARD=0 runs the comparison without the guard.
import { openBot, finish } from '../../packages/core/src/bot';
import { PLAIN_FOOD } from '../../packages/core/src/eat-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { countWhere } from '../../packages/core/src/inventory-count';

const HILL_GIANT = 117;
const [bot, cArg] = process.argv.slice(2);
const CAP = Number(cArg ?? 600);
const s = await openBot(bot!);
try {
    await waitTicks(s, 3);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const food = () => countWhere((s.sdk.getState()?.inventory ?? []), i => i.optionsWithIndex.some(o => /^eat$/i.test(o.text)));
    const other = () => countWhere((s.sdk.getState()?.inventory ?? []), i => !PLAIN_FOOD.includes(i.id) && i.optionsWithIndex.some(o => /^(eat|drink)$/i.test(o.text)));
    const life = s.sdk.getState()!.player!.lifeId, food0 = food(), other0 = other(), t0 = s.tick();
    const alive = () => { const p = s.sdk.getState()?.player; return !!p && !p.isDead && p.lifeId === life; };
    let kills = 0, hpMin = hp();
    // EAT_TRACE=1 prints one line for each tick where Hitpoints or the food count changed.
    let seen = '';
    const off = s.onTick(() => {
        const h = hp(); if (h > 0) hpMin = Math.min(hpMin, h);
        const st = s.sdk.getState(), now = `${h} food=${food()} dialog=${!!st?.dialog?.isOpen} modal=${!!st?.modalOpen}`;
        if (process.env.EAT_TRACE === '1' && now !== seen) { seen = now; console.log(`EAT_TRACE ${s.tick() - t0} hp=${now}`); }
    });
    while (alive() && s.tick() - t0 < CAP) {
        const target = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => n.id === HILL_GIANT && n.hp !== 0).sort((a, b) => a.distance - b.distance)[0];
        if (!target) { await waitTicks(s, 2); continue; }
        const a = await s.bot.attack(target);
        if (!a.success) { await waitTicks(s, 1); continue; }
        const gone = await waitUntil(s, st => !alive() || !(st?.nearbyNpcs ?? []).some((n: { index: number }) => n.index === target.index), { timeoutTicks: 150 });
        if (gone && alive()) kills++;
    }
    off();
    await finish([s], alive(), `kills=${kills} eaten=${food0 - food()} otherKept=${other()}/${other0} hpMin=${hpMin} hp=${hp()} ticks=${s.tick() - t0}`);
} catch (e) { await finish([s], false, String(e)); }
