// Strength or Defence to a goal level on the rock crabs north of Rellekka, for an account that has only what its quests gave it.
// A crab has 50 hitpoints, Defence 1 and hits 1 at most. It sleeps as "Rocks" without an Attack option until a player stands
// one tile away (horror_rockcrab.npc huntrange=1), and then stays awake for 1,000 ticks. The field is a multi-combat area.
// Usage: bun scripts/iron-crabs.ts <account> SKILL=strength|defence [GOAL=99] [CAP=9000] [TICKS=<limit of a bench stage>]
//   [DEFENCE=<level>]: with SKILL=strength, trains Defence to this level first. At 25 a crab hits a third as often as at 1.
// Bench: extra:iron-crabs-new (Defence 1 after Waterfall Quest), extra:iron-crabs-defence, extra:iron-crabs-strength, extra:iron-crabs-walk.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { accountOf, finish, getWorld, openBot } from '../packages/core/src/bot';
import { KEBAB } from './iron-thief-lib';
import { goTo } from '../packages/core/src/walk';
import { holdSessionPrayer } from '../packages/core/src/prayer-guard';
import { gateSoloWorker } from '../packages/core/src/ironman-ground';
import { holdSessionEater } from '../packages/core/src/sustain';
import { hpFloorOf } from '../packages/core/src/hp-floor';
import { mealIds } from '../packages/core/src/meals';
import { setCombatStyleSeen } from '../packages/core/src/open-board-style';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { prayAtAltar } from '../packages/workers/src/logistics/recover';
import { createCombatSwingTracker, equipBatchFastOrBot } from '../packages/workers/src/combat/tick-combat';
import { giantStyle } from '../packages/workers/src/combat/melee-gather';
import { AREA_SPOTS, Areas, attackOp, bestWeapon, cameIntoNewArea, DEAF_TICKS, fieldRocks, STRENGTH_PRAYERS, swingPrayer, weaponStrength, CRAB_EDGE, REST_SPOT, CRAB_FIELD, eatLine, inField, pickCrab, wakeTile, type CrabNpc } from './iron-crabs-lib';

/** The walk to a new area starts here at the first gap between two crabs, and here in any case (the rule: 1,000). */
const AREA_TICKS = 880, AREA_LAST = 960;
/** So long without a fight or a hit, beside rocks: they no longer wake, whatever the count of this script says. */
const STALL_TICKS = 25;
/** The road north of Seers' Village is open to a weak account only with prayer points for Protect from Melee. The altar lies on the way. */
const SEERS_ALTAR = { id: 409, x: 2694, z: 3462, level: 0, label: "altar of Seers' Village" }, ROAD_PRAYER = 8;

if (import.meta.main) {
    gateSoloWorker();
    const argv = process.argv.slice(2), opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const account = argv.find(a => !a.includes('=') && !a.startsWith('-')) ?? '';
    const skill = ({ strength: 'Strength', defence: 'Defence' } as Record<string, string>)[opt('SKILL') ?? ''];
    if (!account || !skill) throw Error('usage: bun scripts/iron-crabs.ts <account> SKILL=strength|defence [GOAL=99] [CAP=9000]');
    const goal = Number(opt('GOAL') ?? 99), cap = Number(opt('CAP') ?? 9000), limit = Number(opt('TICKS') ?? Infinity), guard = Number(opt('DEFENCE') ?? 1);

    let ended = '', lowest = 99, kills = 0, woken = 0, eaten = 0, clicks = 0, rests = 0;
    const s: Session = await openBot(account, {
        onStop: async () => { ended ||= 'stop'; },
        onSessionEnd: async (_s, detail) => { ended ||= `session ended: ${detail}`; },
    });
    const start = s.tick(), elapsed = () => s.tick() - start;
    const st = () => s.sdk.getState();
    const hp = () => st()?.player?.hp ?? 0;
    const maxHp = () => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const level = () => s.sdk.getSkill(skill)?.baseLevel ?? 1;
    const xp = () => s.sdk.getSkillXp(skill) ?? 0;
    // The kebabs that the thief has left count as well.
    const foods = new Set([...mealIds(), KEBAB]);
    const meals = () => s.sdk.getInventory().filter(i => foods.has(i.id));
    const stopRequested = () => existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all');
    const over = () => !!ended || stopRequested() || elapsed() >= cap;
    const crabs = () => (st()?.nearbyNpcs ?? []) as unknown as CrabNpc[];
    const at = () => ({ x: st()?.player?.worldX ?? 0, z: st()?.player?.worldZ ?? 0 });
    const run = (x: number, z: number) => s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} level=${level()} xp=${xp()} hp=${hp()} meals=${meals().length} kills=${kills}`);

    let ok = false, detail = '', stageStart = 0, stageXp = 0;
    try {
        // The loop eats before the crabs around the player could take the last hitpoint. Without a meal the guards act as usual.
        holdSessionEater(s.sdk);
        hpFloorOf(s)?.configure({ plannedLowHp: () => meals().length > 0 || hp() > 5 });
        const weapon = bestWeapon([...s.sdk.getInventory(), ...s.sdk.getEquipment()].map(i => i.id));
        if (weapon && !s.sdk.getEquipment().some(i => i.id === weapon)) await equipBatchFastOrBot(s, [weapon], { timeoutTicks: 6, stop: over });
        // For Strength the altar pays for its short stop: each point is 1 to 5 stronger swings.
        const roadPrayer = skill === 'Strength' ? (st()?.prayers?.prayerLevel ?? 1) - 10 : ROAD_PRAYER;
        if (!inField(at())) {
            if (!inField(at(), 60) && (st()?.prayers?.prayerPoints ?? 0) < roadPrayer) console.log(`CRAB_ALTAR ${JSON.stringify(await prayAtAltar(s, SEERS_ALTAR))} tick=${elapsed()}`);
            const there = await goTo(s, await getWorld(), { ...CRAB_EDGE, level: 0 }, accountOf(s));
            if (!there.ok && !inField(at(), 12)) throw Error(`no way to the crabs: ${JSON.stringify(there).slice(0, 200)}`);
        }
        await waitUntil(s, () => !!st()?.combatStyle?.known, { timeoutTicks: 10 });
        const train = async (name: string) => {
            const style = giantStyle(st()?.combatStyle as Parameters<typeof giantStyle>[0], name);
            if (!await setCombatStyleSeen(s, () => s.sdk.sendSetCombatStyle(style.index), () => st()?.combatStyle?.currentStyle === style.index)) throw Error(`the style for ${name} did not change`);
        };
        const guarded = () => skill === 'Defence' || (s.sdk.getSkill('Defence')?.baseLevel ?? 1) >= guard;
        let shielding = !guarded();
        await train(shielding ? 'Defence' : skill);
        phase('field');
        stageStart = elapsed(); stageXp = xp();
        // Hitpoints XP comes with each hit, also while the account trains Defence first.
        const hits = () => s.sdk.getSkillXp('Hitpoints') ?? 0;
        let target = -1, clickedAt = -99, struckAt = s.tick(), lastXp = hits(), nextLog = 500;
        const areas = new Areas(); areas.age(at(), s.tick());
        const offAreas = s.onTick(() => { areas.age(at(), s.tick()); });
        // The points left from the road buy a Strength prayer that is on for the tick of a swing. Crabs hit 1, so no prayer protects him here.
        const bonus = weaponStrength(bestWeapon(s.sdk.getEquipment().map(i => i.id)));
        const swings = createCombatSwingTracker(s);
        let prayed = 0, said = -2, sentAt = -99, sentOn: number | undefined;
        // The prayer guard answers each button with its own and spent 36 points in 170 ticks (hosted run 52936670224). So it stands back
        // while only crabs attack, and it is back at once for any other attacker.
        let hold: { release(): void } | undefined;
        const stranger = () => (st()?.nearbyNpcs ?? []).some(n => n.targetIndex === 32768 + ((s.client as unknown as { selfSlot?: number }).selfSlot ?? -1) && n.name !== 'Rock Crab');
        const pray = async (now: number, current: CrabNpc | undefined): Promise<void> => {
            const close = !!current && current.distance <= 2;
            if (skill !== 'Strength') return;
            if (stranger()) { hold?.release(); hold = undefined; return; }
            const prayers = st()?.prayers, points = prayers?.prayerPoints ?? 0;
            const on = STRENGTH_PRAYERS.find(p => prayers?.activePrayers?.[p.index])?.index;
            // A hit shows one tick after its swing (player_melee.rs2: npc_queue), and an input counts in the next tick. So the button for the
            // swing goes out 2 ticks before the tracker calls the weapon ready.
            const due = close && !shielding && points > 0 && swings.lastSwingTick() >= 0 && swings.cooldownRemaining(now) === 2;
            const want = due ? swingPrayer(level(), goal, points, prayers?.prayerLevel ?? 1, bonus) : undefined;
            if (due && (want ?? -1) !== said) { said = want ?? -1; console.log(`CRAB_PRAYER ${said} tick=${elapsed()} level=${level()} points=${points} swings=${prayed}`); }
            // The guard sends no button while this script sends its own.
            hold ??= holdSessionPrayer(s.sdk);
            const send = on ?? want;
            if (send === undefined || (on !== undefined && on === want)) return;
            // The state can be a tick late, and a second input for the same prayer would undo the first.
            if (now - sentAt < 2 && on === sentOn) return;
            sentAt = now; sentOn = on;
            if (on === undefined) prayed++;
            // A prayer button ends the attack. Without auto retaliate the account then stood still up to 9 ticks (hosted run 52939593749), so the
            // attack click goes with the button.
            await Promise.all([
                s.direct({ type: 'togglePrayer', prayerIndex: send, reason: 'SDK' }),
                ...(current ? [s.direct({ type: 'interactNpc', npcIndex: current.index, optionIndex: attackOp(current)!, reason: 'SDK' })] : []),
            ]);
        };
        let moves = 0, movedAt = s.tick(), stalls = 0, lost = 0, besideAt = -1;
        const done = () => level() >= goal || elapsed() - stageStart >= limit;
        while (!over() && !done()) {
            if (shielding && guarded()) { shielding = false; await train(skill); phase('guarded'); }
            const now = s.tick(), npcs = crabs(), me = at();
            lowest = Math.min(lowest, hp());
            if (hits() > lastXp) { lastXp = hits(); struckAt = now; }
            const age = areas.ticks(now);
            const current = npcs.find(n => n.index === target && attackOp(n) !== undefined && n.hp !== 0);
            await pray(now, current);
            if (target >= 0 && !current) { kills++; target = -1; }
            const near = npcs.filter(n => attackOp(n) !== undefined && n.hp !== 0 && n.distance <= 3).length;
            const food = hp() <= eatLine(near, maxHp()) ? meals()[0] : undefined;
            if (food) {
                eaten++;
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: food.optionsWithIndex?.find(o => /^eat/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                clickedAt = -99;
            } else if (hp() <= eatLine(near, maxHp()) && hp() < (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10)) {
                // No meal left: out of the reach of the crabs until some hitpoints are back.
                rests++; target = -1;
                await goTo(s, await getWorld(), { ...REST_SPOT, level: 0 }, accountOf(s));
                await waitUntil(s, () => over() || hp() >= Math.min(s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10, eatLine(3, maxHp()) + 6), { timeoutTicks: 1_500 });
                await goTo(s, await getWorld(), { ...CRAB_EDGE, level: 0 }, accountOf(s));
                continue;
            }
            // No rock wakes for a player who stays, so he takes a short walk out of the field between two crabs, or at the latest in time.
            // The count can be a tile off that of the server, so a stand-still ends the same way, at the next spot in turn.
            const deaf = !current && besideAt >= 0 && now - besideAt >= DEAF_TICKS;
            const stalled = deaf || (!current && now - Math.max(struckAt, movedAt) >= STALL_TICKS);
            if (stalled || (age >= AREA_TICKS && (!current || age >= AREA_LAST))) {
                const spot = stalled || lost > 0 ? AREA_SPOTS[stalls++ % AREA_SPOTS.length]! : areas.fresh(me);
                moves++; target = besideAt = -1;
                await goTo(s, await getWorld(), { ...spot, level: 0 }, accountOf(s));
                const fresh = stalled || await cameIntoNewArea({ age: (_at, tick) => areas.ticks(tick) }, at, () => s.tick(), () => waitTicks(s, 1), AREA_TICKS);
                clickedAt = -99; movedAt = s.tick();
                console.log(`CRAB_MOVE ${moves}${stalled ? ' stalled' : ''} at=${at().x},${at().z} age=${areas.ticks(s.tick())} ticks=${s.tick() - now} hp=${hp()}`);
                // The spot can lie in one of the two last areas. Then the next one follows, and only a full round without a new area is an error.
                lost = !fresh ? lost + 1 : 0;
                if (lost > AREA_SPOTS.length) throw Error('the walk to a new area went nowhere');
                continue;
            }
            const prey = current ?? pickCrab(npcs);
            if (prey) {
                besideAt = -1;
                // A level message or a random event can end the fight without a word, so a pause in the XP brings a new click.
                const idle = now - Math.max(struckAt, clickedAt) >= 9;
                if (prey.index !== target || clickedAt < 0 || idle) {
                    target = prey.index; clickedAt = now; clicks++;
                    await s.direct({ type: 'interactNpc', npcIndex: prey.index, optionIndex: attackOp(prey)!, reason: 'SDK' });
                }
            } else {
                const tile = wakeTile(fieldRocks(npcs), me);
                if (!tile || tile.x !== me.x || tile.z !== me.z) besideAt = -1; else if (besideAt < 0) besideAt = now;
                if (tile && (tile.x !== me.x || tile.z !== me.z)) { if (now - clickedAt >= 2 || clickedAt < 0) { woken++; clickedAt = now; await run(tile.x, tile.z); } }
                else if (!tile && now - clickedAt >= 6) { clickedAt = now; const next = CRAB_FIELD.stops[woken++ % CRAB_FIELD.stops.length]!; await run(next.x, next.z); }
            }
            if (elapsed() - stageStart >= nextLog) { nextLog += 500; phase('fight'); }
            await waitTicks(s, 1);
        }
        offAreas(); swings.dispose(); hold?.release();
        ok = done();
        phase('end');
        // A logout beside crabs waits for the fight to end, and with few hitpoints the flee guard then ran for 20 ticks (seed 11 of hosted run
        // 52944022046). So the walk out of their reach comes first.
        if (ok && skill === 'Strength') await goTo(s, await getWorld(), { ...REST_SPOT, level: 0 }, accountOf(s));
    } catch (error) { detail = `${String((error as Error)?.stack ?? error).slice(0, 500)} `; }
    const spent = elapsed() - stageStart, gained = xp() - stageXp;
    detail += `${skill} level=${level()} xp=${xp()} ticks=${elapsed()} fightTicks=${spent} xpPerTick=${(gained / Math.max(1, spent)).toFixed(1)} kills=${kills} woken=${woken} clicks=${clicks} eaten=${eaten} rests=${rests} lowestHp=${lowest} hp=${hp()}${ended ? ` ended=${ended}` : ''}`;
    await finish([s], ok, detail);
}
