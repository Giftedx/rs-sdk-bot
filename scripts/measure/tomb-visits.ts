// Bench worker: visits to Glarial's tomb (Waterfall Quest), to count the attacks of the level 84 giants, which Protect
// from Melee does not always stop. `plan` is the walk of the quest (tomb-giants.ts), `direct` runs straight.
// The account is level 40 in Hitpoints, so that one hit does not end the count, and drinks prayer potions between visits.
// Usage: bun scripts/measure/tomb-visits.ts <bot> [plan|direct] [visits]
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { TombVisit, TOMB_CHEST_STAND, TOMB_COFFIN_STAND, TOMB_LADDER_STAND, type Tile } from '../../packages/workers/src/quest/tomb-giants';

const PEBBLE = 294;
const TOMBSTONE = { id: 1992, x: 2558, z: 3444 };
const COFFIN = { id: 1993, x: 2542, z: 9811 };
const POTIONS = [143, 141, 139, 2434];
const GIANT_IMPACT = 339;

const [bot, mode = 'plan', visitsArg = '20'] = process.argv.slice(2);
const s = await openBot(bot!).catch(e => finish([], false, `login: ${String(e)}`));
let attacks = 0, passed = 0, damage = 0, visits = 0;
const ticks: number[] = [];
try {
    const st = () => s.sdk.getState() as any;
    const pos = () => st()?.player;
    const inTomb = () => (pos()?.worldZ ?? 0) > 9000;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const points = () => st()?.prayers?.prayerPoints ?? 0;
    let impact = false, lastHp = hp();
    s.onTick(() => {
        const now = pos()?.spotanimId === GIANT_IMPACT, lost = Math.max(0, lastHp - hp());
        damage += lost;
        lastHp = hp();
        if (now && !impact) {
            attacks++;
            if (lost) passed++;
            console.log(`TOMB_ATTACK visit=${visits + 1} at=${pos()?.worldX},${pos()?.worldZ} lost=${lost} points=${points()}`);
        }
        impact = now;
    });
    const session = await sessionWalker(s as any);
    // The quest walks here under Protect from Melee, and the count needs the walk that the danger check would refuse.
    const walker = { ...session, danger: () => ({ verdict: 'clear' as const, start: false, summary: { zone: '', damage: 0, need: 0, needHeal: 0 } }) };
    const direct = async (to: Tile) => { await walkPath(walker, [{ x: to.x, z: to.z, tol: 0 }], { maxTicks: 60 }); };
    const loc = (test: (l: any) => boolean) => (st()?.nearbyLocs ?? []).filter(test).sort((a: any, b: any) => a.distance - b.distance)[0];
    const op = (l: any, re: RegExp) => s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: l.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
    for (; visits < Number(visitsArg); visits++) {
        while (points() < 28) {
            const dose = s.sdk.getInventory().find(i => POTIONS.includes(i.id));
            if (!dose) throw Error('no prayer potion left');
            const before = points();
            await s.direct({ type: 'useInventoryItem', slot: dose.slot, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => points() > before, { timeoutTicks: 4 });
            await waitTicks(s, 2);
        }
        const pebble = s.sdk.getInventory().find(i => i.id === PEBBLE);
        if (!pebble) throw Error('no pebble');
        for (let i = 0; i < 3 && !inTomb(); i++) {
            await s.direct({ type: 'useItemOnLoc', itemSlot: pebble.slot, x: TOMBSTONE.x, z: TOMBSTONE.z, locId: TOMBSTONE.id, reason: 'SDK' });
            await waitUntil(s, inTomb, { timeoutTicks: 15 });
        }
        if (!inTomb()) throw Error(`not in the tomb at ${pos()?.worldX},${pos()?.worldZ}`);
        const visit = new TombVisit(s), started = points();
        const go = async (to: Tile, stay: number) => { if (mode === 'direct') await direct(to); else if (!await visit.walk(to, stay)) throw Error('the walk took too long'); };
        await go(TOMB_CHEST_STAND, 5);
        const shut = loc(l => /chest/i.test(l.name) && l.x === 2530 && l.z === 9844);
        if (shut) await op(shut, /open/i);
        await waitTicks(s, 3);
        const open = loc(l => /chest/i.test(l.name) && l.x === 2530 && l.z === 9844);
        if (open) await op(open, /search/i);
        await waitTicks(s, 2);
        await go(TOMB_COFFIN_STAND, 0);
        await op(COFFIN, /search/i);
        await waitTicks(s, 6);
        await go(TOMB_LADDER_STAND, 0);
        for (let i = 0; i < 4 && inTomb(); i++) {
            const ladder = loc(l => /ladder/i.test(l.name));
            if (ladder) await op(ladder, /climb-up/i);
            await waitUntil(s, () => !inTomb(), { timeoutTicks: 12 });
        }
        if (inTomb()) throw Error('no way up the ladder');
        ticks.push(visit.ticks);
        console.log(`TOMB_VISIT ${JSON.stringify({ n: visits + 1, ticks: visit.ticks, points: started - points(), hp: hp(), attacks, ...visit.moves })}`);
        await waitTicks(s, 2);
    }
} catch (e) { console.log(`FAIL ${String(e)}`); }
const sorted = [...ticks].sort((a, b) => a - b);
const mean = Math.round(ticks.reduce((a, b) => a + b, 0) / Math.max(1, ticks.length));
console.log(`TOMB_VISITS mode=${mode} visits=${visits} attacks=${attacks} passed=${passed} damage=${damage} ticks=${mean} max=${sorted.at(-1) ?? 0}`);
await finish([s], visits === Number(visitsArg), `visits=${visits}/${visitsArg} attacks=${attacks}`);
