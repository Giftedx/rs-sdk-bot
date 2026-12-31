// The two ways of a new account that plays for the Herblore board alone (plan-stages.ts herb-board).
//   meats: the rat west of Lumbridge, the chicken and the cow south of Falador, the bear under the Ice Mountain, then
//          Kaqemeex in Taverley. The bear (level 19) beats an account of 10 Hitpoints, so the account shoots it from behind
//          a tree or steps away between the shots. It comes last, with the Ranged level of the three others.
//   coast: the runes that are left go to Betty for the boat, then by boat to Trufitus on Karamja.
// Usage: bun scripts/route/herb-board.ts <account> <meats|coast>
import { countById } from '../../packages/core/src/inventory-count';
import { componentId } from '../../packages/core/src/logout';
import { isOwnKillLootBlockedResult } from '../../packages/core/src/loot/own-kill';
import { targetsMe } from '../../packages/core/src/randomevents';
import { canStepLocal } from '../../packages/core/src/reach';
import { KARAMJA_SHIP_FARE } from '../../packages/core/src/walk';
import { inPurseCave } from '../../packages/workers/src/bank-artisan/purse';
import { kiteGap, kiteMove, kiteShotSafe, kiteTarget, type CanStep } from '../../packages/workers/src/quest/kite';
import { openQuest } from '../generated/quest-lib';

const BOW = 841, ARROWS = 882, COINS = 995, SCENE = 104;
/** A bow shoots every 3 ticks on Rapid, and a spell goes every 5. */
const BOW_TICKS = 3, SPELL_TICKS = 5, BOW_RANGE = 7;
const MIND = 558, AIR = 556, WATER = 555, EARTH = 557, FIRE = 554, BODY = 559;
/** The strike spells, best first. The level comes fast: a cast at Magic 1 gives 137 XP. */
export const STRIKES = [
    { spell: 'magic:fire_strike', level: 13, runes: { [MIND]: 1, [FIRE]: 3, [AIR]: 2 } },
    { spell: 'magic:earth_strike', level: 9, runes: { [MIND]: 1, [EARTH]: 2, [AIR]: 1 } },
    { spell: 'magic:water_strike', level: 5, runes: { [MIND]: 1, [WATER]: 1, [AIR]: 1 } },
    { spell: 'magic:wind_strike', level: 1, runes: { [MIND]: 1, [AIR]: 1 } },
] as const;
export const strikeFor = (magic: number, held: (id: number) => number) =>
    STRIKES.find(s => s.level <= magic && Object.entries(s.runes).every(([id, n]) => held(Number(id)) >= n));

interface Prey { drop: number; npcs: readonly number[]; at: { x: number; z: number }; kite?: true; cast?: true }
/** maps/m49_50.jm2 (rats), m47_51.jm2 (chickens and cows), m46_54.jm2 (bears): each stands beside the walk to Taverley. */
export const MEATS: readonly Prey[] = [
    { drop: 2134, npcs: [86, 87, 446], at: { x: 3197, z: 3205 }, kite: true },
    { drop: 2138, npcs: [41, 1017], at: { x: 3019, z: 3287 } },
    { drop: 2132, npcs: [81], at: { x: 3031, z: 3305 } },
    { drop: 2136, npcs: [105, 106], at: { x: 2967, z: 3462 }, kite: true, cast: true },
];
const KAQEMEEX = { x: 2924, z: 3484 }, BETTY = { x: 3012, z: 3259 }, TRUFITUS = { x: 2809, z: 3086 };
/** The way after the ritual casts no spell. */
const SPARE_RUNES = [AIR, WATER, EARTH, MIND, BODY];
/** The minds that stay for Betty: with all 15 cast, the runes that were left gave 22 to 28 coins, and the boat costs 30. */
const MINDS_FOR_BETTY = 4;
const HUNT_TICKS = 500;
/** The ticks for which a pile that the loot guard refused is left alone. An own kill can fall on the same tile later. */
export const REFUSED_REST = 30;
interface Pile { id: number; x: number; z: number }
/** The piles of other players: the hunt walks past them and shoots its own animal. */
export function refusedPiles() {
    const at = new Map<string, number>(), key = (g: Pile) => `${g.id},${g.x},${g.z}`;
    return {
        note: (g: Pile, tick: number) => { at.set(key(g), tick); },
        free: (g: Pile, tick: number) => tick - (at.get(key(g)) ?? -Infinity) >= REFUSED_REST,
    };
}

type Quest = Awaited<ReturnType<typeof openQuest>>;

async function hunt(q: Quest, prey: Prey): Promise<void> {
    const s = q.s, held = (id: number) => countById(s.sdk.getInventory(), id);
    if (held(prey.drop)) return;
    const start = s.tick(), level = (name: string) => s.sdk.getSkill(name)?.level ?? 1;
    const canStep: CanStep = (x, z, dx, dz) => {
        const c = s.client as any, map = c?.collision?.[c.minusedlevel ?? 0];
        const flags = (lx: number, lz: number): number | null => lx >= 0 && lz >= 0 && lx < SCENE && lz < SCENE ? map?.flags?.[lx * SCENE + lz] ?? null : null;
        return canStepLocal(flags, x - c.mapBuildBaseX, z - c.mapBuildBaseZ, dx, dz);
    };
    const npcs = () => (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => prey.npcs.includes(n.id) && n.healthPercent !== 0);
    const tile = (n: { x: number; z: number; tileX?: number; tileZ?: number }) => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
    const me = () => { const p = q.pos()!; return { x: p.worldX, z: p.worldZ }; };
    const refused = refusedPiles();
    const take = async (g: Pile) => {
        const r = await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
        if (isOwnKillLootBlockedResult(r)) refused.note(g, s.tick());
    };
    const arrowsNear = () => (s.sdk.getState()?.groundItems ?? []).filter(g => g.id === ARROWS && g.distance <= 9 && refused.free(g, s.tick())).sort((g, h) => g.distance - h.distance)[0];
    const quiver = async () => { const a = s.sdk.getInventory().find(i => i.id === ARROWS); if (a) await s.bot.equipItem(a); };
    await quiver();
    const ammo = () => (s.sdk.getEquipment?.() ?? []).filter(Boolean).find(i => i.id === ARROWS)?.count ?? 0;
    await q.walk(`to ${prey.drop}`, [{ ...prey.at, tol: 6 }]);
    let target = -1, chosen = -99, lastShot = -99, speed = BOW_TICKS, arrows = ammo(), minds = held(MIND), clicked = -99, shots = 0, hpMin = 99;
    let moves = 0;
    while (!held(prey.drop)) {
        const now = s.tick();
        if (now - start > HUNT_TICKS) await q.fail(`no ${prey.drop} in ${HUNT_TICKS} ticks`);
        hpMin = Math.min(hpMin, level('Hitpoints'));
        // The page of a new level holds the next shot back, and the click then walks up to the animal.
        if (q.dialogOpen()) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const a = ammo(), m = held(MIND);
        if (a < arrows || m < minds) { lastShot = now; speed = m < minds ? SPELL_TICKS : BOW_TICKS; shots++; }
        arrows = a; minds = m;
        const meat = (s.sdk.getState()?.groundItems ?? []).filter(g => g.id === prey.drop && refused.free(g, now)).sort((g, h) => g.distance - h.distance)[0];
        if (meat) {
            if (now - clicked >= 3) { clicked = now; await take(meat); }
            await q.waitTicks(1);
            continue;
        }
        const seen = npcs(), here = me();
        const slot = (s.client as { selfSlot?: unknown } | undefined)?.selfSlot;
        const foe = kiteTarget({ current: target, foes: seen, hunts: n => targetsMe(s.sdk.getState(), n, slot), sinceShot: now - Math.max(lastShot, chosen) })
            ?? seen.filter(n => !n.inCombat).sort((n, o) => n.distance - o.distance)[0];
        if (!foe) {
            if (!q.near(prey.at.x, prey.at.z, 3) && now - clicked >= 3) { clicked = now; await s.direct({ type: 'walkTo', x: prey.at.x, z: prey.at.z, running: true, reason: 'SDK' }); }
            await q.waitTicks(1);
            continue;
        }
        if (foe.index !== target) { target = foe.index; chosen = now; clicked = -99; }
        const at = tile(foe), size = foe.size ?? 1, ready = Math.max(0, lastShot + speed - 1 - now);
        const pile = (s.sdk.getState()?.groundItems ?? []).filter(g => g.id === ARROWS && g.distance <= 10 && refused.free(g, now)).sort((g, h) => g.distance - h.distance)[0];
        const strike = prey.cast && (held(MIND) > MINDS_FOR_BETTY || (a === 0 && !held(ARROWS) && !pile)) ? strikeFor(level('Magic'), held) : undefined;
        // An empty quiver turns the next click into a punch beside the animal. The arrows of the pack go on first, then
        // those on the ground: the bear stands on most of them.
        if (!strike && a === 0) {
            const own = s.sdk.getInventory().find(i => i.id === ARROWS), wield = own?.optionsWithIndex.find(o => /wield|wear|equip/i.test(o.text));
            if (own && wield) {
                await s.direct({ type: 'useInventoryItem', slot: own.slot, optionIndex: wield.opIndex, reason: 'SDK' });
                await q.waitTicks(1);
                continue;
            }
            if (pile) {
                if (now - clicked >= 3) { clicked = now; await take(pile); }
                await q.waitTicks(1);
                continue;
            }
        }
        const shoot = async () => {
            if (strike) await s.direct({ type: 'spellOnNpc', npcIndex: foe.index, spellComponent: componentId(strike.spell), reason: 'SDK' });
            else await s.direct({ type: 'interactNpc', npcIndex: foe.index, optionIndex: (foe.optionsWithIndex ?? []).find(o => /^attack$/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
        };
        // The rat is kept off too: a long fight at Ranged 1 costs the food that must last to the bear. The chicken and the
        // cow stand behind fences, where a step away loses the shot, so the account keeps off them only at 7 Hitpoints.
        if (!prey.kite && level('Hitpoints') > 7) {
            if (ready <= 0 && now - Math.max(clicked, lastShot) >= BOW_TICKS + 1) { clicked = now; await shoot(); }
        } else if (ready <= 0 && (shots === 0 || kiteShotSafe({ me: here, foe: at, size, canStep }) || kiteGap(here, at, size) > BOW_RANGE)) {
            await shoot();
        } else {
            const to = kiteMove({ me: here, foe: at, size, ready, range: BOW_RANGE - 1, canStep });
            if (to.x !== here.x || to.z !== here.z) await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            moves++;
        }
        if (process.env.HUNT_TRACE) console.log(`HUNT_T ${now} me=${here.x},${here.z} foe=${foe.index}@${at.x},${at.z} gap=${kiteGap(here, at, size)} ready=${ready} hp=${level('Hitpoints')} foeHp=${foe.hp} ${strike?.spell ?? 'bow'} shots=${shots}`);
        await q.waitTicks(1);
    }
    // Four of five arrows lie where the animal stood. The next fight needs them, and the bear takes 10 to 25.
    for (let t = 0; t < (ammo() + held(ARROWS) < 16 ? 30 : 12); t++) {
        const pile = arrowsNear();
        if (!pile || prey === MEATS.at(-1)) break;
        if (t % 3 === 0) await take(pile);
        await q.waitTicks(1);
    }
    console.log(`HUNT ${JSON.stringify({ drop: prey.drop, ticks: s.tick() - start, shots, moves, arrows: ammo() + held(ARROWS), hpMin, ranged: level('Ranged'), magic: level('Magic'), hitpoints: level('Hitpoints') })}`);
}

if (import.meta.main) {
    const part = process.argv[3];
    if (part !== 'meats' && part !== 'coast') { console.log('RESULT fail usage: bun scripts/route/herb-board.ts <account> <meats|coast>'); process.exit(2); }
    const q = await openQuest({ cap: 2_500, burst: true });
    try {
        const s = q.s, held = (id: number) => countById(s.sdk.getInventory(), id);
        if (part === 'meats') {
            for (const id of [BOW, ARROWS]) {
                const item = s.sdk.getInventory().find(i => i.id === id);
                if (item) await s.bot.equipItem(item);
            }
            await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
            for (const prey of MEATS) await hunt(q, prey);
            await q.travel('to Kaqemeex', { ...KAQEMEEX, tol: 3 });
            await q.end(MEATS.every(m => held(m.drop) > 0), 'meats');
        } else if (inPurseCave(q.pos())) {
            // A second start at the wall: the way is done.
            await q.end(true, 'in the cave');
        } else {
            if (held(COINS) < KARAMJA_SHIP_FARE) {
                await q.travel('to Betty', { ...BETTY, tol: 3 });
                const open = await s.bot.openShop(/^betty$/i);
                if (open.success) for (const id of SPARE_RUNES) for (let left = held(id); left > 0;) {
                    const before = left;
                    if (!(await s.bot.sellToShop(s.sdk.getInventory().find(i => i.id === id)!, left >= 10 ? 10 : left >= 5 ? 5 : 1)).success) break;
                    left = held(id);
                    if (left >= before) break;
                }
                await s.bot.closeShop();
                console.log(`COAST_COINS ${held(COINS)}`);
                if (held(COINS) < KARAMJA_SHIP_FARE) await q.fail(`the boat costs ${KARAMJA_SHIP_FARE} coins, the runes gave ${held(COINS)}`);
            }
            await q.travel('to Trufitus', { ...TRUFITUS, tol: 5 });
            await q.end(q.near(TRUFITUS.x, TRUFITUS.z, 8), `coins=${held(COINS)}`);
        }
    } catch (e) { await q.fail(String(e)); }
}
