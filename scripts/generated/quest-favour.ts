// One Small Favour from any state of the quest, then both reward lamps on one skill (LAMP_SKILL, default slayer).
// Rune Mysteries, Druidic Ritual and Shilo Village must be complete; Crafting 25, Herblore 18, Agility 36, Smithing 30.
// Reward: 2 QP and two lamps of 10,000 XP before the server rate (favour_lamps.rs2 stat_advance 100000), in a skill of level
// 30 or more. A bank refuses the lamps, so the run uses them where it gets them.
// %onesmallfavour (varp 416, transmitted) picks the next errand, so a new login goes on where the last one stopped.
// packages/workers/src/quest/favour.ts names the states and the items that the rest of the quest uses.
// The supplies come first, on the way to the ship at Ardougne: pigeon cages, a second guam from the Chaos Druid Tower,
// the bowl beside the Ranging Guild, coal and iron south of the Legends' Guild; the steel is made in Shilo Village.
import { openQuest } from './quest-lib';
import {
    FAVOUR, FAVOUR_COMPLETE, FAVOUR_ITEM as ITEM, FAVOUR_LEVELS, FAVOUR_MULTI_VARP, FAVOUR_QUEST_ITEMS, FAVOUR_QUESTS, FAVOUR_VARP, LAMP_MIN_LEVEL, TEA_CUPS,
    bankedGoods, CAGE_COINS, coverNeeded, handItem, WATER_STAFFS, coinSource, coinTake, FARES, favourKit, favourUnpaid, fightLost, fightNeeds, LIGHT_GEM_COINS, lightGemGoal, mealTakes, SPARE_PART_COINS, kitShort, kitWithdraw, supplyStopDue, lampsLeft, lightsLeft, pickaxeTakes, teaHerbsLeft, vanePartsLeft, type KitNeed,
} from '../../packages/workers/src/quest/favour';
import { buyFromNpcShop, closeBankChecked, coinsMissing, depositAllExcept, openBankChecked, pickupGroundItem, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { fireMeleeWeapon } from '../../packages/workers/src/quest/sweep-plan';
import { druidCrowdWatch, liveDruidSiteCensus } from '../../packages/workers/src/bank-artisan/druid-site-census';
import { LEGENDS_DRUID_SITES, type LegendsDruidSite } from '../../packages/workers/src/quest/legends-helpers';
import { acquireHerbsAtArdyDruidTower, acquireHerbsAtBestPlace } from '../../packages/workers/src/quest/watchtower-prep';
import { accountServer } from '../../packages/core/src/quest-complete';
import { bankStock, itemName } from '../../packages/core/src/trip';
import { exitShiloVillage } from '../../packages/workers/src/quest/legends-prep';
import { runMiningSession } from '../../packages/workers/src/gather/mining';
import { KNIGHT_SPOT, pickKnightCoins } from '../../packages/workers/src/gather/thieving';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { MINING_PICKAXES_DESC, usablePickaxe } from '../../packages/workers/src/gather/tools';
import { questFlags } from '../../packages/core/src/quest-status';
import { rechargePrayerNearest } from '../../packages/core/src/altar';
import { PRAYER_ALTARS } from '../../packages/core/src/altar-catalog';
import { getWorld } from '../../packages/core/src/bot';
import { foodTotalHeal, totalAvailableHeal } from '../../packages/core/src/sustain';
import { componentId } from '../../packages/core/src/logout';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { smelt } from '../route/smith-unlock';

type Spot = { x: number; z: number; level?: number; tol?: number };
const YANNI: Spot = { x: 2835, z: 2985 };
const FORESTER: Spot = { x: 2871, z: 2942 };
const BRIAN: Spot = { x: 3028, z: 3250 };
const AGGIE: Spot = { x: 3086, z: 3259 };
const JOHANHUS: Spot = { x: 3171, z: 9620 };
const FRED: Spot = { x: 3189, z: 3273 };
// The main room of his house. His own tile is behind a second door, and the yard outside its wall is two tiles from it.
const SETH: Spot = { x: 3227, z: 3291, tol: 2 };
const HORVIK: Spot = { x: 3229, z: 3438 };
const APOTHECARY: Spot = { x: 3195, z: 3404 };
const TASSIE: Spot = { x: 3084, z: 3408 };
const HAMMERSPIKE: Spot = { x: 2965, z: 9811 };
const SANFEW: Spot = { x: 2897, z: 3426, level: 1 };
const PILOT: Spot = { x: 2847, z: 3499 };
const ARHEIN: Spot = { x: 2803, z: 3430 };
const PHANTUWTI: Spot = { x: 2705, z: 3474 };
const CROMPERTY: Spot = { x: 2683, z: 3326 };
const TINDEL: Spot = { x: 2678, z: 3153 };
const RANTZ: Spot = { x: 2630, z: 2981 };
// After Big Chompy Bird Hunting he first offers an account with no ogre bow a new one (rantz.rs2:7).
const NO_BOW = /^No thanks\.\.\.$/;
const GNORMADIUM: Spot = { x: 2544, z: 2972 };
const SCROLL_TILE: Spot = { x: 2616, z: 9835 };                 // favour_scroll_coord
const CAVES = [
    { to: HAMMERSPIKE, mouth: { x: 3019, z: 3449 }, hole: { x: 3019, z: 3450 }, name: /trapdoor/i },    // Ice Mountain
    { to: SCROLL_TILE, mouth: { x: 2624, z: 3392 }, hole: { x: 2622, z: 3392 }, name: /cave/i },        // beside the Fishing Guild
];
const SCULPTURE = { id: 5808, x: 2621, z: 9835 };
const VANE = { id: 5811, x: 2702, z: 3476 };                    // level 3
const SEERS_ANVIL = { id: 2783, x: 2712, z: 3495 };
const POTTERY_OVEN = { id: 2643, x: 3084, z: 3407 };
const POTTERS_WHEEL = { id: 2642, x: 3087, z: 3409 };
const VARROCK_FOUNTAIN = { id: 879, x: 3238, z: 3434 };
const VARROCK_RANGE = { id: 2728, x: 3237, z: 3403 };
const TAVERLEY_CUP: Spot = { x: 2903, z: 3441 };
const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 };
const ARDY_CHURCH = PRAYER_ALTARS.find(a => a.name === 'East Ardougne Church Altar')!;   // on the way from Cromperty to that bank
const HAM_TRAPDOOR = { id: 5492, x: 3166, z: 3252 };
const HAM_TRAPDOOR_SIDE: Spot = { x: 3166, z: 3251, tol: 1 };
const PIGEON_PEN: Spot = { x: 2618, z: 3324 };                  // three cages, 2618,3323-3325
const RANGING_BOWL: Spot = { x: 2667, z: 3387 };
const LEGENDS_MINE: Spot = { x: 2709, z: 3330 };                // 7 coal rocks and 6 iron rocks within 6 tiles
const VARROCK_MINE: Spot = { x: 3180, z: 3372 };                // the clay rocks southwest of Varrock
const SHILO_SMITHY_DOOR = { id: 1532, x: 2856, z: 2963 };
const SHILO_FURNACE = { x: 2856, z: 2965 };
const ARDY_FURNACE = { x: 2601, z: 3310 };
const CROMPERTY_TOOLS: Spot = { x: 2683, z: 3318 };             // a chisel, and a hammer one tile east

const RUNES = [554, 555, 556, 557, 563];
const PFM = 14;
const LOCKPICK = 1523;
const KNIGHT_LEVEL = 55;
const QUEST_IDS = new Set<number>(FAVOUR_QUEST_ITEMS);
const PICKS = new Set<number>(MINING_PICKAXES_DESC);

const lampSkill = (process.argv.find(a => a.startsWith('LAMP_SKILL='))?.slice(11) ?? process.env.LAMP_SKILL ?? 'slayer').toLowerCase();
const lampStat = lampSkill[0]!.toUpperCase() + lampSkill.slice(1);
// quest-lib finds the recorded talk plans by this name. Inside the row runner the process has another script name.
const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-favour';
// The players at the druids, for the tea herbs. The world feed needs no login, so the first look starts before it.
const account = (globalThis as { QUEST_SESSION?: { name: string } }).QUEST_SESSION?.name ?? process.argv[2]!;
const druidCrowd = druidCrowdWatch<LegendsDruidSite>(() => liveDruidSiteCensus(account, LEGENDS_DRUID_SITES, accountServer(account)));
druidCrowd.refresh();
// An account that logs in under the retreat floor with no meal first walks to an altar and a bank.
const q = await openQuest({ cap: 9000, eatAt: 45, burst: true, lowHpPlanned: true });
const p = prepHandle(q);
try {
    const maxHp = () => q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const hurt = () => q.hp() < Math.ceil(maxHp() / 2) && !q.meal();
    if (!hurt()) q.planLowHp(false);
    const word = (n: number): number => (q.s.client as { var?: number[] } | undefined)?.var?.[n] ?? 0;
    const fav = () => word(FAVOUR_VARP);
    const multi = () => word(FAVOUR_MULTI_VARP);
    const held = (id: number) => q.cnt(id);
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const worn = () => q.s.sdk.getEquipment().filter((i: any) => i.count > 0);
    const worked = (from: number) => () => fav() > from;
    // The bank of the last login (the status file), so a restart walks to no bank that has nothing for it.
    const seenBank = bankStock(q.s.name, { server: accountServer(q.s.name) });
    let bank: Record<number, number> | undefined = seenBank && Object.fromEntries([...Object.values(ITEM), ...RUNES, ...PICKS, ...q.food, LOCKPICK]
        .map(id => [id, id === ITEM.coins ? seenBank.coins : seenBank.items?.[itemName(id) ?? ''] ?? 0]));

    // An open chat page or window ends with the next click in the world, but a spell or an item click needs it shut.
    const shut = async () => {
        if (!q.dialogOpen() && ((q.s.client as any)?.mainModalId ?? -1) === -1) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !q.dialogOpen() && ((q.s.client as any)?.mainModalId ?? -1) === -1, 3);
    };
    const go = async (label: string, to: Spot) => {
        await shut();
        if (q.lvl() === (to.level ?? 0) && q.near(to.x, to.z, to.tol ?? 2)) return;
        // The far walk makes for an entrance by distance alone, and two of these caves lie far from the one that it takes.
        const cave = z() < 6400 && to.z > 9000 ? CAVES.find(c => Math.abs(c.to.x - to.x) <= 12 && Math.abs(c.to.z - to.z) <= 12) : undefined;
        for (let k = 0; cave && k < 5 && z() < 6400; k++) {
            await q.travel(`${label} entrance`, { ...cave.mouth, tol: 1 });
            const hole = q.locAt(cave.hole.x, cave.hole.z, cave.name) ?? q.findLoc((l: any) => l.x === cave.hole.x && l.z === cave.hole.z && cave.name.test(l.name ?? ''));
            if (hole) await q.opLoc(hole, 1);
            await q.waitUntil(() => z() > 9000, 5);
        }
        await q.travel(label, { x: to.x, z: to.z, level: to.level ?? 0, tol: to.tol ?? 2 });
    };
    // A menu keeps the questions that were asked, and the talk takes the first option that a pattern fits. So a question that
    // stands above the answer counts only while the answer is not on the page.
    const until = (re: RegExp, answer: RegExp): RegExp => Object.assign(new RegExp(re), {
        test: (text: string) => re.test(text) && !((q.s.sdk.getDialog()?.options ?? []) as { text: string }[]).some(o => answer.test(o.text)),
    });
    const attacker = () => {
        const self = (q.s.client as any)?.selfSlot;
        if (typeof self !== 'number') return undefined;
        return ((q.st()?.nearbyNpcs ?? []) as any[]).filter(n => n.targetIndex === 32768 + self && n.hp !== 0 && n.distance <= 10 && n.reachable !== false && n.optionsWithIndex?.some((o: any) => /^attack$/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
    };
    const clearAttackers = async (go = () => true) => {
        let target = -1, blow = 0;
        let cover: { release(): void } | undefined;
        try {
            for (let k = 0; k < 120 && go(); k++) {
                const n = attacker();
                if (!n) return;
                await q.guard('attacker');
                if (!cover && coverNeeded(n.combatLevel, points())) cover = q.protectPrayer(PFM);
                if (n.index !== target || (!q.engaged(n) && q.s.tick() - blow > 3)) { target = n.index; blow = q.s.tick(); await q.attack(n); }
                await q.waitTicks(1);
            }
        } finally { cover?.release(); }
    };
    const talk = async (label: string, re: RegExp, at: Spot, pats: RegExp[], ok: () => boolean, max = 60, hold = false) => {
        const n = q.npc(re);
        if (!n || q.lvl() !== (at.level ?? 0) || n.distance > 7 || n.reachable === false) await go(label, { ...at, tol: at.tol ?? 3 });
        // A hit shuts the page (a big wolf beside the glider, a gangster in the mine), so an attacker dies before the talk goes on.
        for (let k = 0; k < 5 && !ok(); k++) {
            await clearAttackers();
            await q.talk(label, re, pats, () => ok() || !!attacker(), { x: at.x, z: at.z }, max, true, undefined, undefined, hold ? () => true : undefined);
        }
    };
    const loc = (l: { id: number; x: number; z: number }, re: RegExp) => q.locAt(l.x, l.z, re) ?? q.findLoc((k: any) => k.x === l.x && k.z === l.z && k.id === l.id) ?? l;
    const wear = async (id: number | undefined) => {
        const item = id === undefined ? undefined : q.inv().find((i: any) => i.id === id);
        if (!item) return;
        await shut();
        await q.s.bot.equipItem(item as any);
        await q.waitUntil(() => worn().some((i: any) => i.id === id), 4);
    };
    const ownPick = (id: number) => held(id) + Number(worn().some((i: any) => i.id === id));
    const skillLevel = (name: string) => q.s.sdk.getSkill(name)?.baseLevel ?? 1;
    const miningPick = () => usablePickaxe(ownPick, { mining: skillLevel('Mining') });
    const fightPick = () => usablePickaxe(ownPick, { attack: skillLevel('Attack') });

    // Bank stops. The kit is what favourKit says is left to use, the runes, the coins, a pickaxe for the Slagilith (it takes a
    // third of the damage of any other weapon, favour_petra.rs2) and with 'meals' the food for that fight.
    const kit = (): KitNeed[] => favourKit(fav(), multi(), held);
    const short = (...keys: string[]): KitNeed[] => kit().filter(n => (!keys.length || keys.includes(n.key)) && kitShort(n, held) > 0);
    const steelWork = () => short('steel').length > 0;
    const bankStop = async (label: string, keys: readonly string[], at?: { x: number; z: number; level: number }) => {
        await shut();
        bank = await openBankChecked(p, label, at);
        const keep = new Set<number>([...RUNES, ...QUEST_IDS, ...PICKS, ...worn().map((i: any) => i.id), ITEM.coins, ...kit().filter(n => fav() > 0 || n.key !== 'cages').flatMap(n => n.ids),
            ...(steelWork() ? [ITEM.coal, ITEM.ironOre, ITEM.knife, ITEM.logs] : []), ...(keys.includes('meals') ? q.food : [])]);
        const weapon = worn().find((i: any) => i.slot === 3)?.id;
        if (weapon !== undefined && !PICKS.has(weapon)) mainHand = weapon;
        // The staff of water takes about 100 ticks for the Big Wolf beside the glider and 80 for a gang member.
        const best = fireMeleeWeapon([...q.inv(), ...Object.entries(bank).map(([id, count]) => ({ id: Number(id), count }))].filter((i: any) => !PICKS.has(i.id)), skillLevel, { oneHanded: true });
        const next = handItem({ hand: weapon, best, staff: WATER_STAFFS.find(id => held(id) || bank![id]), water: held(555) + (bank[555] ?? 0) });
        if (next !== undefined) mainHand = next;
        if (mainHand !== undefined) keep.add(mainHand);
        await depositAllExcept(p, keep);
        const take = bankTakes(keys);
        if (next !== undefined && !held(next)) take.push({ id: next, amount: 1 });
        if (keys.includes('meals')) {
            // Three slots stay free for the parts of the weather vane.
            const free = 25 - q.inv().length - take.filter(t => !RUNES.includes(t.id) || !held(t.id)).reduce((n, t) => n + (RUNES.includes(t.id) || t.id === ITEM.coins ? 1 : t.amount), 0);
            take.push(...mealTakes(fightState().heal, free, meals, id => bank?.[id] ?? 0));
        }
        await withdrawIdsChecked(p, take);
        for (const t of take) bank[t.id] = (bank[t.id] ?? 0) - t.amount;
        console.log(`FAVOUR_BANK ${JSON.stringify({ label, stage: fav(), took: take, short: short().map(n => n.key) })}`);
        await closeBankChecked(p);
        if (next !== undefined) {
            await wear(next);
            if (weapon !== undefined && held(weapon)) {
                await openBankChecked(p, label, at);
                await depositAllExcept(p, new Set(q.inv().map((i: any) => i.id).filter((id: number) => id !== weapon)));
                await closeBankChecked(p);
            }
        }
        q.planLowHp(false);
    };
    const meals = q.food.map(id => ({ id, heal: foodTotalHeal(id) ?? 0 })).filter(f => f.heal > 0);
    const points = () => q.st()?.prayers?.prayerPoints ?? 0;
    const packHeal = () => totalAvailableHeal(q.inv() as { id: number; count: number }[], q.food);
    const fightState = () => fightNeeds({ points: points(), level: q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1, hp: q.hp(), maxHp: maxHp(), heal: packHeal() });
    const pray = async () => {
        if (!fightState().pray) return;
        await go('Ardougne church', { ...ARDY_CHURCH.stand, tol: 3 });
        const done = await rechargePrayerNearest(q.s, await getWorld(), { altars: [ARDY_CHURCH], legTimeoutTicks: 150 });
        console.log(`FAVOUR_PRAY ${JSON.stringify({ stage: fav(), ok: done.ok, before: done.before, after: done.after, ticks: done.ticks, detail: done.detail })}`);
    };
    /** What the pack takes from the bank as last seen. */
    const bankTakes = (keys: readonly string[]): { id: number; amount: number }[] => {
        const stock = (id: number) => bank?.[id] ?? 0;
        const take = [...bankedGoods(fav(), stock), ...kit().filter(n => keys.includes(n.key)).flatMap(n => kitWithdraw(n, held, stock))];
        for (const id of RUNES) if (held(id) < 60 && stock(id) > 0) take.push({ id, amount: Math.min(stock(id), 100) });
        const coins = coinTake(held(ITEM.coins), stock(ITEM.coins));
        if (coins > 0) take.push({ id: ITEM.coins, amount: coins });
        for (const id of pickaxeTakes({ held: ownPick, stock, mine: steelWork() || clayDue, fight: fav() < FAVOUR.slagilithDead, mining: skillLevel('Mining'), attack: skillLevel('Attack') })) {
            take.push({ id, amount: 1 });
        }
        if (keys.includes('steel') && steelWork()) {
            const ore = Math.min(stock(ITEM.ironOre), steelShort()), coal = Math.min(stock(ITEM.coal), 2 * steelShort());
            if (ore > held(ITEM.ironOre)) take.push({ id: ITEM.ironOre, amount: ore - held(ITEM.ironOre) });
            if (coal > held(ITEM.coal)) take.push({ id: ITEM.coal, amount: coal - held(ITEM.coal) });
            if (stock(ITEM.knife) && stock(ITEM.logs)) for (const id of [ITEM.knife, ITEM.logs]) if (!held(id)) take.push({ id, amount: 1 });
        }
        return take;
    };
    let clayDue = false;
    let mainHand: number | undefined = worn().find((i: any) => i.slot === 3 && !PICKS.has(i.id))?.id;
    const banked = (key: string): number => {
        const need = kit().find(n => n.key === key);
        return need && bank ? need.ids.reduce((n, id) => n + (bank![id] ?? 0), 0) : 0;
    };
    // The stop that a missing item makes when no planned stop took it: the nearest bank, once for each state of the quest.
    let bankedAt = -1;
    const fromBank = async (...keys: string[]) => {
        if (!short(...keys).length || bankedAt === fav() || (bank && short(...keys).every(n => banked(n.key) === 0))) return;
        bankedAt = fav();
        await bankStop(`favour ${keys.join(' ')}`, keys);
    };

    const steelShort = () => { const n = kit().find(k => k.key === 'steel'); return n ? kitShort(n, held) : 0; };
    const mineOre = async (profile: string, id: number, want: number, mine: Spot = LEGENDS_MINE) => {
        if (held(id) >= want) return;
        await go(`favour ${profile}`, { ...mine, tol: 3 });
        const knife = held(ITEM.knife) > 0 && held(ITEM.logs) > 0;
        await runMiningSession(q.s, normalizeGatherConfig({
            skill: 'mining', method: 'at-site', args: [profile, String(want - held(id)), '900'],
            env: { MINING_ROTATE: '1', MINING_KNIFE: knife ? '1' : '0', MINING_DROP: '0', IDLE_TICKS: '400', MINING_KEEP: q.inv().map((i: any) => i.id).join(',') },
        }), () => false);
    };
    const oreForSteel = async () => {
        const bars = steelShort();
        if (!bars) return;
        if (miningPick() === undefined && (held(ITEM.coal) < 2 * bars || held(ITEM.ironOre) < bars)) await q.fail('no pickaxe for the steel bars');
        await mineOre('coal_rock_table', ITEM.coal, 2 * bars);
        await mineOre('iron_rock_table', ITEM.ironOre, bars);
        await wear(mainHand);
    };
    const smeltSteel = async (at: { x: number; z: number }) => {
        const bars = steelShort();
        if (!bars) return;
        if (at === SHILO_FURNACE) {
            // Yohnus opens the smithy for 20 coins (yohnus.rs2). The way out is free.
            const inside = () => q.near(2856, 2965, 2) && z() >= 2964;
            await go('Shilo smithy', { x: 2856, z: 2962, tol: 1 });
            for (let k = 0; k < 4 && !inside(); k++) {
                await q.step('smithy door', () => q.opLoc(loc(SHILO_SMITHY_DOOR, /door/i), 1), () => q.dialogOpen() || inside(), 8);
                await q.converse([/^Use Furnace - 20 Gold/i], inside, 20);
            }
        } else await go('favour furnace', { ...at, tol: 1 });
        await smelt(q.s, 'steel', ITEM.coal, bars, ITEM.steel);
        if (steelShort()) await q.fail(`steel bars short by ${steelShort()}`);
    };
    const pigeons = async (want: number, wait: number) => {
        const cages = () => held(ITEM.pigeonCage) + held(ITEM.pigeons);
        if (cages() >= want) return;
        await go('pigeon pen', { ...PIGEON_PEN, tol: 1 });
        for (let until = q.s.tick() + wait; cages() < want;) {
            await q.guard('pigeon cages');
            const seen = (q.st()?.groundItems ?? []).find((g: any) => (g.id === ITEM.pigeonCage || g.id === ITEM.pigeons)
                && Math.abs(g.x - PIGEON_PEN.x) <= 3 && Math.abs(g.z - PIGEON_PEN.z) <= 3 && canSessionLootGroundItem(q.s, g));
            if (seen) {
                // The food of a coin row fills the pack, and a click then does nothing: the bank stop comes first.
                if (q.inv().length >= 28) break;
                const n = cages();
                await q.s.bot.pickupItem(seen);
                if (await q.waitUntil(() => cages() > n, 6)) until = Math.max(until, q.s.tick());
            } else if (q.s.tick() >= until) break;
            else await q.waitTicks(1);
        }
    };
    const bringCages = async (want: number) => {
        await fromBank('cages');
        if (!short('cages').length) return;
        if (28 - q.inv().length < want - held(ITEM.pigeonCage) - held(ITEM.pigeons)) await bankStop('favour cage room', ['cages']);
        await pigeons(want, 400);
        if (short('cages').length) await q.fail('pigeon cages short');
    };
    // The parts of the herb drops (shared_droptables.rs2 randomherb, of 128) price a herb at the druids.
    const teaHerbs = () => {
        const want = (key: string) => kit().find(n => n.key === key)?.count ?? 0;
        return [
            { clean: ITEM.guam, grimy: ITEM.grimyGuam, count: want('guam'), share: 32 },
            { clean: ITEM.marentill, grimy: ITEM.grimyMarentill, count: want('marentill'), share: 24 },
            { clean: ITEM.harralander, grimy: ITEM.grimyHarralander, count: want('harralander'), share: 14 },
        ];
    };
    // The tower of Ardougne lies beside the way to the supplies. When other players hold it, the tea step gets the
    // missing herbs from the place that costs least then. HERBS=taverley leaves the tower out.
    const towerHerbs = async () => {
        if (process.argv.includes('HERBS=taverley') || !short('guam', 'marentill', 'harralander').length) return;
        const end = await acquireHerbsAtArdyDruidTower(p, teaHerbs());
        if (end !== 'done') console.log(`FAVOUR_HERBS_LATER ${JSON.stringify({ end, short: short('guam', 'marentill', 'harralander').map(n => n.key) })}`);
    };
    const cleanHerbs = async () => {
        for (const id of [ITEM.grimyGuam, ITEM.grimyMarentill, ITEM.grimyHarralander]) {
            for (let k = 0; k < 4 && held(id) > 0; k++) {
                const n = held(id);
                await q.step('clean herb', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 1, reason: 'SDK' }), () => held(id) < n, 4);
            }
        }
    };
    const bowl = async () => {
        if (short('bowl').length) await pickupGroundItem(p, 'bowl', ITEM.bowl, { ...RANGING_BOWL, tol: 1 }, 1, 120);
    };
    // Everything that Horvik (steel) and the tea ask for, in the order of the way from the Ardougne landing to the ship.
    const supplies = async () => {
        if (!short('steel', 'guam', 'marentill', 'harralander', 'bowl').length) return;
        // The pen beside the bank holds three cages. The way to the Slagilith passes both again and brings the rest of the
        // kit: twelve ores, two tools for the mine and the tea herbs fill the pack of this trip.
        const keys = ['steel', 'guam', 'marentill', 'harralander', 'bowl', 'chisel'];
        let wanted = Math.max(0, 3 * steelShort() - held(ITEM.ironOre) - held(ITEM.coal));
        for (const n of short('guam', 'marentill', 'harralander', 'bowl')) wanted += kitShort(n, held);
        if (supplyStopDue({ bankKnown: !!bank, takes: bankTakes(keys).length, free: 28 - q.inv().length, wanted })) {
            if (fav() === 0 && q.cheb(PIGEON_PEN.x, PIGEON_PEN.z) > 60) await go('pigeon pen', { ...PIGEON_PEN, tol: 1 });
            if (fav() === 0) await pigeons(2, 40);
            await bankStop('favour kit', keys, fav() === 0 ? ARDY_NORTH_BANK : undefined);
        }
        const unpaid = bank ? favourUnpaid(fav(), held(ITEM.coins) + (bank[ITEM.coins] ?? 0)) : null;
        if (unpaid) await q.fail(unpaid);
        await cleanHerbs();
        await towerHerbs();
        await bowl();
        await oreForSteel();
    };
    // The trapdoor of the H.A.M. hideout is locked: Pick-Lock tries once in 7 ticks until it gives, then it opens for one
    // descent (ham_hideout.rs2). The router knows the descent only.
    const inHideout = () => z() > 9600 && z() < 9664 && x() > 3130 && x() < 3200;
    const toJohanhus = async () => {
        for (let k = 0; k < 4 && !inHideout(); k++) {
            await go('H.A.M. trapdoor', HAM_TRAPDOOR_SIDE);
            const trap = () => loc(HAM_TRAPDOOR, /trapdoor/i);
            const picked = q.msgCount(/You pick the lock on the trapdoor/i), opened = () => q.msgCount(/You pick the lock on the trapdoor/i) > picked;
            await q.opLoc(trap(), 5);
            for (let from = q.s.tick(); q.s.tick() - from < 90 && !opened();) { await q.guard('pick the trapdoor'); await q.waitTicks(1); }
            await q.waitTicks(1);
            if (opened()) { await q.opLoc(trap(), 1); await q.waitUntil(inHideout, 8); }
        }
    };
    const pages = async (ok: () => boolean, ticks = 8) => { if (!ok()) await q.converse([], ok, ticks); };

    const hotWater = async () => {
        if (!short('bowl').length && held(ITEM.bowlHot)) return;
        await bowl();
        if (held(ITEM.bowl)) {
            await go('fountain', { x: VARROCK_FOUNTAIN.x, z: VARROCK_FOUNTAIN.z - 1, tol: 1 });
            await q.step('fill the bowl', () => q.useOnLoc(ITEM.bowl, loc(VARROCK_FOUNTAIN, /fountain/i)), () => held(ITEM.bowlWater) > 0, 10);
        }
        if (held(ITEM.bowlWater)) {
            await go('range', { x: 3236, z: 3404, tol: 1 });
            await q.step('heat the water', () => q.useOnLoc(ITEM.bowlWater, loc(VARROCK_RANGE, /range/i)), () => held(ITEM.bowlHot) > 0, 10);
        }
    };
    const tea = async () => {
        if (held(ITEM.tea)) return;
        await cleanHerbs();
        if (short('guam', 'marentill', 'harralander').length) {
            await fromBank('guam', 'marentill', 'harralander');
            await cleanHerbs();
            await acquireHerbsAtBestPlace(p, teaHerbs(), { x: SANFEW.x, z: SANFEW.z, level: SANFEW.level! }, { crowd: druidCrowd, lockpickBanked: (bank?.[LOCKPICK] ?? 0) > 0 });
        }
        const cup = () => TEA_CUPS.find(id => held(id) > 0);
        if (cup() === undefined) {
            if (!held(ITEM.bowlHot)) await hotWater();
            if (!held(ITEM.cup) && !held(ITEM.cupTea)) await pickupGroundItem(p, 'cup of tea', ITEM.cupTea, { ...TAVERLEY_CUP, tol: 1 }, 1, 120);
            if (!held(ITEM.cup)) await q.step('drink the tea', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.cupTea)!, optionIndex: 1, reason: 'SDK' }), () => held(ITEM.cup) > 0, 5);
            await q.step('pour the water', () => q.useOnItem(ITEM.bowlHot, ITEM.cup), () => held(ITEM.cupHot) > 0, 5);
        }
        for (let k = 0; k < 6 && !held(ITEM.tea); k++) {
            const at = cup();
            if (at === undefined) await q.fail('the tea cup is gone');
            const herb = teaHerbsLeft(at!)![0]!;
            await q.step(`tea herb ${herb}`, () => q.useOnItem(herb, at!), () => held(at!) === 0, 5);
        }
        await q.waitUntil(() => fav() >= FAVOUR.teaMade, 3);
    };

    /** Fills the pack to `goal` coins when it cannot pay `price`: a death takes the coins too. */
    const coinsFor = async (what: string, price: number, goal = price + FARES) => {
        for (let k = 0; k < 2; k++) {
            const from = coinSource({ held: held(ITEM.coins), price, bank: bank?.[ITEM.coins], knights: k === 0 && skillLevel('Thieving') >= KNIGHT_LEVEL });
            if (from === null) return;
            if (from === 'missing') break;
            if (from === 'bank') await bankStop('favour coins', []);
            else {
                await go('knights of Ardougne', { ...KNIGHT_SPOT, tol: 3 });
                await pickKnightCoins(q.s, goal, to => go('knight', { ...to, tol: 2 }), () => false);
            }
        }
        if (held(ITEM.coins) < price) await q.fail(coinsMissing(what, held(ITEM.coins), goal));
    };
    // The chisel can smash an opal, a jade or a red topaz (uncut_gem.rs2), and Gnormadium sells a new one for coins only. The
    // first bank stop took all coins of an account with few, so they come from the knights of Ardougne, one teleport away.
    const gemCoins = async () => {
        const goal = lightGemGoal(multi(), held(ITEM.coins));
        if (goal === null) return;
        const from = held(ITEM.coins), t0 = q.T();
        await coinsFor('The new gem of the landing lights', LIGHT_GEM_COINS, goal);
        console.log(`FAVOUR_GEM_COINS ${JSON.stringify({ lost: lightsLeft(multi()).length, from, to: held(ITEM.coins), goal, ticks: q.T() - t0 })}`);
    };
    const lights = async () => {
        await fromBank('chisel');
        if (short('chisel').length) await pickupGroundItem(p, 'chisel', ITEM.chisel, CROMPERTY_TOOLS, 1, 60);
        for (let k = 0; k < 48 && fav() === FAVOUR.lights; k++) {
            const left = lightsLeft(multi());
            const light = left.find(l => !l.searched || held(l.cut) > 0 || held(l.uncut) > 0);
            if (!light) {
                await gemCoins();
                await talk('Gnormadium gem', /^Gnormadium/i, GNORMADIUM, [/^I need a new gem/i, /^Ok, here's 500 gold/i], () => left.some(l => held(l.uncut) > 0));
                continue;
            }
            const at = () => q.locAt(light.x, light.z, /light/i) ?? { id: [5823, 5821, 5822, 5820][light.index % 4]!, x: light.x, z: light.z };
            if (!q.near(light.x, light.z, 12)) await go('landing lights', { x: 2549, z: 2972, tol: 3 });
            if (!held(light.cut) && !held(light.uncut)) {
                await q.step(`search light ${light.index}`, () => { const l = at(); return q.opLoc(l, q.opIndex(l, /search/i) === 1 ? 5 : q.opIndex(l, /search/i)); },
                    () => held(light.uncut) > 0 || held(light.cut) > 0, 12);
            }
            if (!held(light.cut)) {
                await q.step(`cut gem ${light.uncut}`, () => q.useOnItem(ITEM.chisel, light.uncut), () => held(light.uncut) === 0, 4);
            }
            if (held(light.cut)) {
                await q.step(`fix light ${light.index}`, () => q.useOnLoc(light.cut, at()), () => !lightsLeft(multi()).some(l => l.index === light.index), 10);
            }
        }
        await shut();
    };

    const inScrollBox = () => q.lvl() === 0 && x() >= 2612 && x() <= 2621 && z() >= 9828 && z() <= 9842;   // 0_40_153_52_36 to 61_50
    const scrollRead = async (label: string, ok: () => boolean, ticks: number) => {
        // The spell wants the reader in the box and no monster within 8 tiles (favour_petra.rs2). The bats live in the west, so
        // the east wall is free of them most of the time, and the spell itself walks the reader to its place.
        const enemies = () => ((q.st()?.nearbyNpcs ?? []) as any[]).filter(n => n.distance <= 20 && n.hp !== 0 && !/slagilith/i.test(n.name ?? '') && n.optionsWithIndex?.some((o: any) => /^attack$/i.test(o.text)));
        const free = (px: number, pz: number, reach: number) => enemies().every(n => Math.max(Math.abs(n.x - px), Math.abs(n.z - pz)) > reach);
        if (!inScrollBox()) await go('scroll place', { ...SCROLL_TILE, x: 2619, tol: 1 });
        for (let k = 0, sent = 0; k < 200 && !ok(); k++) {
            await q.guard(label);
            if (inScrollBox() && free(x(), z(), 8) && !q.st()?.player?.delayed) {
                if (++sent > 6) break;
                await shut();
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.scroll)!, optionIndex: 1, reason: 'SDK' });
                await q.waitUntil(() => ok() || !!q.st()?.player?.delayed, 3);
                if (q.st()?.player?.delayed) await q.waitUntil(ok, ticks);
                continue;
            }
            const near = attacker() ?? enemies().sort((m, n) => m.distance - n.distance)[0];
            if (near && x() >= 2620 && near.distance <= 8 && near.reachable !== false) { if (!q.engaged(near)) await q.attack(near); }
            else if (x() !== 2620 || z() !== 9835) await q.s.sdk.sendWalk(2620, 9835);
            await q.waitTicks(1);
        }
        if (!ok()) await q.fail(`${label}: the scroll does not work`);
    };
    const smash = () => ((q.st()?.combatStyle?.styles ?? []) as { index: number; name: string }[]).find(i => /^smash$/i.test(i.name));
    const smashStyle = async () => {
        const style = smash();
        if (style && q.st()?.combatStyle?.currentStyle !== style.index) await q.s.sdk.sendSetCombatStyle(style.index);
    };
    // Ends as 'lost' with no prayer, no meal and few hitpoints left, for as long as another try is allowed.
    const slagilithFight = async (mayLeave: boolean): Promise<'done' | 'lost'> => {
        const foe = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => /^slagilith$/i.test(n.name ?? ''));
        const cover = q.protectPrayer(PFM);
        try {
            if (fightPick() === undefined) await fromPickaxe();
            if (!inScrollBox()) await go('scroll place', { ...SCROLL_TILE, x: 2619, tol: 1 });
            if (!attacker()) await wear(fightPick());
            await q.waitUntil(() => !!smash(), 3);
            await smashStyle();
            if (fav() < FAVOUR.slagilith || !foe()) await scrollRead('wake the Slagilith', () => fav() >= FAVOUR.slagilith && !!foe(), 14);
            // A click on the pack does nothing while the spell holds the player.
            await q.waitUntil(() => !q.st()?.player?.delayed, 24);
            for (let k = 0; k < 4 && fightPick() !== undefined && !worn().some((i: any) => PICKS.has(i.id)); k++) await wear(fightPick());
            let blow = -9;
            for (let k = 0; k < 480 && fav() === FAVOUR.slagilith; k++) {
                await q.guard('slagilith');
                if (mayLeave && fightLost({ points: points(), hp: q.hp(), maxHp: maxHp(), heal: packHeal() })) return 'lost';
                // The server drops a style click while a spell or a page holds the player. Any style but Smash meets ten times the defence.
                if (k % 3 === 0) await smashStyle();
                const n = foe();
                if (!n) { if (k > 8) break; }
                else if (n.hp !== 0 && n.optionsWithIndex?.some((o: any) => /^attack$/i.test(o.text)) && (!q.engaged(n) || q.s.tick() - blow > 10)) { blow = q.s.tick(); await q.attack(n); }
                await q.waitTicks(1);
            }
        } finally { cover.release(); }
        return 'done';
    };
    const slagilith = async () => {
        for (let left = 2; await slagilithFight(left > 0) === 'lost'; left--) {
            console.log(`FAVOUR_FIGHT_LEFT ${JSON.stringify({ hp: q.hp(), left, t: q.T() })}`);
            await q.teleport('leave the Slagilith', 'magic:ardougne_teleport', 2661, 3301);
            await readyForFight();
        }
    };
    // The altar and the bank of Ardougne lie on the way to the cave.
    const readyForFight = async () => {
        if (fav() > FAVOUR.slagilith) return;
        const kitDue = fav() < FAVOUR.slagilith && short('cages', 'bronze', 'iron', 'pot').length > 0;
        const need = fightState();
        if (inScrollBox() && !need.pray && !hurt()) return;
        await pray();
        if (kitDue) await pigeons(Math.min(5, held(ITEM.pigeonCage) + held(ITEM.pigeons) + 3), 1);
        const food = need.heal > 0 && (!bank || meals.some(f => (bank![f.id] ?? 0) > 0));
        if (kitDue || food) await bankStop('favour second kit', ['cages', 'bronze', 'iron', 'pot', 'steel', 'hammer', 'meals'], ARDY_NORTH_BANK);
        q.planLowHp(false);
    };
    const fromPickaxe = async () => {
        await bankStop('favour pickaxe', []);
        if (fightPick() === undefined) console.log('FAVOUR_NO_PICKAXE the Slagilith takes a third of the damage');
    };

    const vane = async () => {
        const vaneLoc = () => loc(VANE, /vane/i);
        if (fav() <= FAVOUR.vaneParts && vanePartsLeft(multi()).some(part => !held(part.fixed))) {
            await fromBank('hammer', 'bronze', 'iron', 'steel');
            if (steelWork()) { await supplies(); await smeltSteel(ARDY_FURNACE); }
            if (short('hammer').length) await pickupGroundItem(p, 'hammer', ITEM.hammer, CROMPERTY_TOOLS, 1, 60);
        }
        if (fav() < FAVOUR.vaneParts) {
            await go('weather vane', { x: 2702, z: 3475, level: 3, tol: 1 });
            if (fav() === FAVOUR.vane) await q.step('search the vane', () => q.opLoc(vaneLoc(), 5), () => fav() >= FAVOUR.vaneSearched, 8);
            if (fav() === FAVOUR.vaneSearched) await q.step('hit the vane', () => q.useOnLoc(ITEM.hammer, vaneLoc()), () => fav() >= FAVOUR.vaneLoosened, 8);
            // The search gives nothing to a pack with less than three free slots (favour_vane.rs2). A pack with no meal to spare goes to the bank.
            if (!await q.overflow.makeRoom('vane parts', 3)) {
                await bankStop('favour vane room', []);
                if (28 - q.inv().length < 3) await q.fail(`${28 - q.inv().length} free slots for the three vane parts`);
                await go('weather vane', { x: 2702, z: 3475, level: 3, tol: 1 });
            }
            await q.step('take the vane parts', () => q.opLoc(vaneLoc(), 5), () => fav() >= FAVOUR.vaneParts, 8);
        }
        const broken = () => vanePartsLeft(multi()).filter(part => held(part.broken) > 0);
        const lostParts = () => vanePartsLeft(multi()).filter(part => !held(part.broken) && !held(part.fixed)).length;
        if (fav() === FAVOUR.vaneParts && lostParts() > 0) await coinsFor('The spare parts of the weather vane', SPARE_PART_COINS[lostParts() - 1]!);
        if (fav() === FAVOUR.vaneParts && lostParts() > 0) {
            await talk('Phantuwti spare parts', /^Phantuwti/i, PHANTUWTI, [/spare parts/i, /^Ok, I'll pay for them/i], () => vanePartsLeft(multi()).every(part => held(part.broken) > 0 || held(part.fixed) > 0));
        }
        if (broken().length) {
            await go('Seers anvil', { x: 2712, z: 3494, tol: 1 });
            for (const part of broken()) {
                await q.step(`mend the ${part.name}`, () => q.useOnLoc(part.broken, loc(SEERS_ANVIL, /anvil/i)), () => held(part.fixed) > 0, 9);
            }
        }
        await go('weather vane back', { x: 2702, z: 3475, level: 3, tol: 1 });
        for (const part of vanePartsLeft(multi())) {
            await q.step(`put back the ${part.name}`, () => q.useOnLoc(part.fixed, vaneLoc()), () => !vanePartsLeft(multi()).some(l => l.fixed === part.fixed), 8);
        }
        await shut();
    };

    const gang = async () => {
        if (points() < 10 && !q.meal() && q.hp() < Math.ceil(maxHp() * 0.7)) await bankStop('favour gang meals', ['meals']);
        await wear(mainHand);
        const cover = q.protectPrayer(PFM);
        try {
            for (let k = 0; k < 6 && fav() < FAVOUR.gangBeaten; k++) {
                if (!attacker()) {
                    await go('Hammerspike', { ...HAMMERSPIKE, tol: 2 });
                    await q.talk('Hammerspike gang', /^Hammerspike/i, [], () => !!attacker(), HAMMERSPIKE, 20, true, undefined, undefined, () => true);
                }
                await clearAttackers();
                await q.waitUntil(() => fav() >= FAVOUR.gangBeaten || !!attacker(), 6);
            }
        } finally { cover.release(); }
        if (fav() < FAVOUR.gangBeaten) await q.fail('the gang of Hammerspike still stands');
    };

    /** Tassie gives her clay only with the lesson. A death after it takes the clay or the lid, so the quest makes its own. */
    const softClay = async () => {
        if (held(ITEM.softClay)) return;
        clayDue = true;
        await coinsFor('The bucket and the pot of the general store', 10);
        if (miningPick() === undefined) await bankStop('favour clay', ['pot']);
        if (miningPick() === undefined) await q.fail('no pickaxe for the clay of the pot lid');
        if (!held(ITEM.bucketWater)) {
            const wants = [{ id: ITEM.bucket, pattern: /^bucket$/i, wantTotal: 1 }, { id: ITEM.pot, pattern: /^pot$/i, wantTotal: 1 }].filter(w => !held(w.id));
            if (wants.length) {
                await go('Varrock general store', { x: 3217, z: 3414, tol: 3 });
                await buyFromNpcShop(p, /^shop (keeper|assistant)$/i, wants);
                await shut();
            }
            await go('fountain', { x: VARROCK_FOUNTAIN.x, z: VARROCK_FOUNTAIN.z - 1, tol: 1 });
            await q.step('fill the bucket', () => q.useOnLoc(ITEM.bucket, loc(VARROCK_FOUNTAIN, /fountain/i)), () => held(ITEM.bucketWater) > 0, 10);
        }
        await mineOre('clay_rock_table', ITEM.clay, 1, VARROCK_MINE);
        await wear(mainHand);
        await q.step('soften the clay', () => q.useOnItem(ITEM.clay, ITEM.bucketWater), () => held(ITEM.softClay) > 0, 5);
        clayDue = false;
    };
    const airtightPot = async () => {
        if (held(ITEM.airtightPot) || (held(ITEM.lid) && held(ITEM.pot))) return;
        if (!held(ITEM.lid)) {
            if (!held(ITEM.lidUnfired)) {
                await softClay();
                await go('potters wheel', { x: 3086, z: 3408, tol: 1 });
                const lid = componentId('skill_multi4:make1_d');
                await q.step('shape the lid', async () => {
                    if (!q.s.sdk.getDialog()?.options?.some((o: any) => o.componentId === lid)) {
                        await q.useOnLoc(ITEM.softClay, loc(POTTERS_WHEEL, /wheel/i));
                        await q.waitUntil(() => !!q.s.sdk.getDialog()?.options?.some((o: any) => o.componentId === lid), 8);
                    }
                    return q.s.sdk.sendClickComponent(lid);
                }, () => held(ITEM.lidUnfired) > 0, 14);
            }
            await q.step('fire the lid', () => q.useOnLoc(ITEM.lidUnfired, loc(POTTERY_OVEN, /oven/i)), () => held(ITEM.lid) > 0, 14);
        }
        if (!held(ITEM.pot)) {
            await fromBank('pot');
            if (!held(ITEM.pot)) {
                await go('Varrock general store', { x: 3217, z: 3414, tol: 3 });
                await buyFromNpcShop(p, /^shop (keeper|assistant)$/i, [{ id: ITEM.pot, pattern: /^pot$/i, wantTotal: 1 }]);
            }
        }
    };

    // The quest items that a death or a drop took: their owners sell or give another (favour_*.rs2 `lost`).
    const again = async (label: string, id: number, re: RegExp, at: Spot, pats: RegExp[], price = 0, has = () => held(id) > 0) => {
        if (has()) return;
        console.log(`FAVOUR_LOST ${JSON.stringify({ item: id, stage: fav(), from: label })}`);
        if (price) await coinsFor(`${label} again`, price);
        // The bank stop for the coins gives back the goods that lay there.
        if (has()) return;
        await talk(`${label} again`, re, at, pats, () => held(id) > 0);
        await shut();
    };
    const NPC = {
        yanni: /^Yanni/i, forester: /^Jungle forester$/i, brian: /^Brian$/i, aggie: /^Aggie$/i, johanhus: /^Johanhus/i, fred: /^Fred the Farmer$/i,
        seth: /^Seth/i, horvik: /^Horvik$/i, apothecary: /^Apothecary$/i, tassie: /^Tassie/i, hammerspike: /^Hammerspike/i, sanfew: /^Sanfew$/i,
        pilot: /^Gnome pilot$/i, arhein: /^Arhein$/i, phantuwti: /^Phantuwti/i, cromperty: /Cromperty$/i, tindel: /^Tindel/i, rantz: /^Rantz$/i,
        gnormadium: /^Gnormadium/i, petra: /^Petra/i,
    };
    const toForester = async () => {
        await shut();
        const p0 = q.pos();
        if (p0 && p0.worldX >= 2815 && p0.worldX < 2880 && p0.worldZ >= 2946 && p0.worldZ <= 3010) await exitShiloVillage(p);
        else if (q.cheb(FORESTER.x, FORESTER.z) > 40) { await go('Shilo Village', { x: 2866, z: 2952, tol: 1 }); await exitShiloVillage(p); }
    };

    const at = fav;
    const F = FAVOUR;
    const run: [number, string, () => Promise<void>][] = [
        [F.notStarted, 'start', async () => {
            await supplies();
            if (steelWork()) await smeltSteel(SHILO_FURNACE);
            await talk('Yanni start', NPC.yanni, YANNI, [/anything else interesting/i, /^Ok, see you in a tick/i], worked(0));
        }],
        [F.started, 'forester', async () => { await toForester(); await talk('forester start', NPC.forester, FORESTER, [/red mahogany/i, /^Ok, I'll take your axe/i], worked(F.started)); }],
        [F.brian, 'brian', async () => {
            if (!held(ITEM.axeBlunt)) { await toForester(); await again('forester', ITEM.axeBlunt, NPC.forester, FORESTER, [/lost your unsharpened axe/i]); }
            await talk('Brian start', NPC.brian, BRIAN, [/^Do you sharpen axes/i, until(/^Look, can you sharpen/i, /^Ok, ok, I'll do it/i), /^Ok, ok, I'll do it/i], () => at() >= F.aggie);
        }],
        [F.aggie, 'aggie', () => talk('Aggie start', NPC.aggie, AGGIE, [/character witness/i, /^Let me guess/i, /^Oh, Ok, I'll see if I can find Jimmy/i], worked(F.aggie))],
        [F.johanhus, 'johanhus', async () => { await toJohanhus(); await talk('Johanhus start', NPC.johanhus, JOHANHUS, [/looking for Jimmy/i, /^And I suppose you need me/i, /^Ok, Jimmy has to be worth/i], () => at() >= F.fred); }],
        [F.fred, 'fred', () => talk('Fred', NPC.fred, FRED, [/talk to you about Jimmy/i], worked(F.fred))],
        [F.seth, 'seth', () => talk('Seth start', NPC.seth, SETH, [/^Oh, ok! I guess it's not that much further/i], worked(F.seth))],
        [F.horvik, 'horvik', async () => {
            await fromBank('steel');
            if (steelWork()) { await supplies(); await smeltSteel(ARDY_FURNACE); }
            await talk('Horvik start', NPC.horvik, HORVIK, [/chicken cages!$/i, /^Ok, I guess one good turn/i], worked(F.horvik));
        }],
        [F.potSmashed, 'apothecary', async () => {
            if (held(ITEM.bowl) || held(ITEM.bowlWater)) await hotWater();
            await talk('Apothecary start', NPC.apothecary, APOTHECARY, [/^Horvik is ill/i, /^Oh, ok, I guess it's not that far/i], () => at() >= F.tassie);
        }],
        [F.tassie, 'tassie', () => talk('Tassie start', NPC.tassie, TASSIE, [/^Ok, I'll deal with Hammerspike/i], worked(F.tassie))],
        [F.hammerspike, 'hammerspike', () => talk('Hammerspike start', NPC.hammerspike, HAMMERSPIKE, [/always been a gangster/i, /^Ok, another favour/i], worked(F.hammerspike))],
        [F.sanfew, 'sanfew', () => { if (short('guam', 'marentill', 'harralander').length) druidCrowd.refresh(); return talk('Sanfew start', NPC.sanfew, SANFEW, [/taking any new initiates/i, until(/^Do you accept dwarves/i, /^A dwarf I know/i), /^A dwarf I know/i, /^Yep, it's a deal/i], worked(F.sanfew)); }],
        [F.tea, 'tea', tea],
        [F.pilot, 'pilot', async () => {
            if (at() === F.teaMade && !held(ITEM.tea)) {
                console.log(`FAVOUR_LOST ${JSON.stringify({ item: ITEM.tea, stage: at(), from: 'the brewer' })}`);
                // A death took the runes, the coins and the bowl too.
                await bankStop('favour tea again', ['guam', 'marentill', 'harralander', 'bowl', 'cup']);
                await tea();
            }
            // A big wolf stands beside the glider, and the herb fights of the tea can leave the account at half its Hitpoints: seed 12 of
            // hosted run 52927596465 came at 36 of 64 with no meal and fled twice.
            if (q.hp() < Math.ceil(maxHp() * 0.8) && !q.meal() && meals.some(f => (bank?.[f.id] ?? 0) > 0)) await bankStop('favour wolf meals', ['meals']);
            await talk('pilot start', NPC.pilot, PILOT, [/special tea here/i, /^How was that tea/i, /^Ok, I'll go and get you some/i], () => at() >= F.arhein, 80);
        }],
        [F.arhein, 'arhein', () => talk('Arhein start', NPC.arhein, ARHEIN, [/talk T\.R\.A\.S\.H/i, /^Yes, Ok, I'll do it/i], worked(F.arhein), 80)],
        [F.phantuwti, 'phantuwti', () => talk('Phantuwti start', NPC.phantuwti, PHANTUWTI, [/weather forecast/i, /^What can I do to help/i, /^Yes, Ok, I'll do it/i], worked(F.phantuwti))],
        [F.sculpture, 'sculpture', async () => {
            await go('sculpture', { x: 2620, z: 9835, tol: 1 });
            // The first steps near her start a short film, and the server drops each click until it ends.
            await q.waitUntil(() => !q.st()?.player?.delayed, 16);
            await q.step('search the sculpture', () => q.opLoc(loc(SCULPTURE, /./), 5), worked(F.sculpture), 4, 6);
        }],
        [F.cromperty, 'cromperty', async () => {
            await talk('Cromperty start', NPC.cromperty, CROMPERTY, [/girl stuck in some rock/i, /^Oh! Ok, one more/i], worked(F.cromperty));
            if (short('chisel').length) { await shut(); await pickupGroundItem(p, 'chisel', ITEM.chisel, CROMPERTY_TOOLS, 1, 8); }
            if (short('hammer').length) { await shut(); await pickupGroundItem(p, 'hammer', ITEM.hammer, CROMPERTY_TOOLS, 1, 8); }
        }],
        [F.tindel, 'tindel', () => talk('Tindel start', NPC.tindel, TINDEL, [/^Ask about iron oxide/i, /^Ok, I'll do it/i], worked(F.tindel))],
        [F.rantz, 'rantz', () => talk('Rantz start', NPC.rantz, RANTZ, [NO_BOW, /about a mattress/i, /^Ok, I'll see what I can do/i], worked(F.rantz))],
        [F.gnormadium, 'gnormadium', () => talk('Gnormadium start', NPC.gnormadium, GNORMADIUM, [/^Rantz said I should come/i, /^Yes, I'll take a look/i], worked(F.gnormadium))],
        [F.lights, 'lights', lights],
        [F.lightsFixed, 'switch', () => talk('Gnormadium switch', NPC.gnormadium, GNORMADIUM, [/fixed all the lights/i], worked(F.lightsFixed))],
        [F.backRantz, 'back rantz', async () => {
            await q.waitUntil(() => !q.st()?.player?.delayed, 12);
            if (!held(ITEM.stodgy)) await again('Tindel', ITEM.stodgy, NPC.tindel, TINDEL, [/^Ask about mattress/i, /^Ok, here's 100 coins/i], 100);
            await talk('Rantz feathers', NPC.rantz, RANTZ, [NO_BOW, /helped that Gnome/i], worked(F.backRantz));
        }],
        [F.backTindel, 'back tindel', async () => {
            if (!held(ITEM.comfy)) {
                await again('Tindel', ITEM.stodgy, NPC.tindel, TINDEL, [/^Ask about mattress/i, /^Ok, here's 100 coins/i], 100, () => held(ITEM.stodgy) + held(ITEM.comfy) > 0);
                await again('Rantz', ITEM.comfy, NPC.rantz, RANTZ, [NO_BOW, /lost that filled mattress/i, /^Ok, I'll give you 200/i], 200);
            }
            await talk('Tindel mattress', NPC.tindel, TINDEL, [/^I have the mattress/i], worked(F.backTindel));
        }],
        [F.backCromperty, 'back cromperty', async () => {
            await again('Tindel', ITEM.ironOxide, NPC.tindel, TINDEL, [/lost the iron oxide/i, /^Ok, I'll buy it/i], 200);
            await talk('Cromperty oxide', NPC.cromperty, CROMPERTY, [/have that iron oxide/i], worked(F.backCromperty));
        }],
        [F.slagilith, 'slagilith', async () => {
            await again('Cromperty', ITEM.scroll, NPC.cromperty, CROMPERTY, [/another animate rock spell/i, /^Ok, here you go/i], 100);
            // FIGHT=raw goes in as the account stands: the case that makes it leave and come back.
            if (!process.argv.includes('FIGHT=raw')) await readyForFight();
            await slagilith();
        }],
        [F.slagilithDead, 'petra', async () => {
            await again('Cromperty', ITEM.scroll, NPC.cromperty, CROMPERTY, [/another animate rock spell/i, /^Ok, here you go/i], 100);
            await scrollRead('free Petra', () => at() >= F.petraFreed, 14);
        }],
        [F.petraFreed, 'petra talk', async () => {
            await q.waitUntil(() => q.dialogOpen() || !!q.npc(NPC.petra), 8);
            if (!q.dialogOpen() && !q.npc(NPC.petra)) {
                await again('Cromperty', ITEM.scroll, NPC.cromperty, CROMPERTY, [/another animate rock spell/i, /^Ok, here you go/i], 100);
                await scrollRead('call Petra', () => q.dialogOpen() || at() > F.petraFreed, 14);
            }
            if (q.dialogOpen()) await pages(worked(F.petraFreed), 20);
            if (at() === F.petraFreed) await q.talk('Petra', NPC.petra, [], worked(F.petraFreed), SCROLL_TILE, 30, true);
            await wear(mainHand);
        }],
        [F.seerTools, 'phantuwti tools', () => talk('Phantuwti tools', NPC.phantuwti, PHANTUWTI, [
            /^I've released Petra/i, /^I'll run you through/i, until(/^Why can't you get a clear picture/i, /^I'll run you through/i),
            /^Which special Seers tools/i, /^What do you mean, 'special combination/i,
        ], () => at() >= F.vane, 80)],
        [F.vaneParts, 'vane', vane],
        [F.vaneFixed, 'report', () => talk('Phantuwti report', NPC.phantuwti, PHANTUWTI, [/fixed the weather vane/i], worked(F.vaneFixed))],
        [F.backArhein, 'back arhein', async () => {
            await again('Phantuwti', ITEM.weatherReport, NPC.phantuwti, PHANTUWTI, [/lost the weather report/i]);
            await talk('Arhein report', NPC.arhein, ARHEIN, [/have the weather report/i], worked(F.backArhein));
        }],
        [F.backPilot, 'back pilot', () => talk('pilot trash', NPC.pilot, PILOT, [/did you get your T\.R\.A\.S\.H/i], worked(F.backPilot))],
        [F.backSanfew, 'back sanfew', () => talk('Sanfew ogres', NPC.sanfew, SANFEW, [/agreed to take you to see the ogres/i], worked(F.backSanfew))],
        [F.backHammerspike, 'back hammerspike', () => talk('Hammerspike news', NPC.hammerspike, HAMMERSPIKE, [], worked(F.backHammerspike))],
        [F.gangBeaten - 1, 'gang', gang],
        [F.gangBeaten, 'gang beaten', () => talk('Hammerspike beaten', NPC.hammerspike, HAMMERSPIKE, [], worked(F.gangBeaten))],
        [F.backTassie, 'back tassie', () => talk('Tassie lesson', NPC.tassie, TASSIE, [], worked(F.backTassie))],
        [F.backApothecary, 'salts', async () => {
            await shut();
            await airtightPot();
            await again('Apothecary tincture', ITEM.tincture, NPC.apothecary, APOTHECARY, [/lost that herbal tincture/i]);
            await talk('Apothecary pot', NPC.apothecary, APOTHECARY, [/air-tight pot/i], worked(F.backApothecary));
        }],
        [F.backHorvik, 'back horvik', async () => {
            await again('Apothecary tincture', ITEM.tincture, NPC.apothecary, APOTHECARY, [/lost that herbal tincture/i]);
            if (!held(ITEM.salts)) await coinsFor('The breathing salts', 200);
            if (!held(ITEM.salts)) {
                await airtightPot();
                if (!held(ITEM.airtightPot)) await q.step('close the pot', () => q.useOnItem(ITEM.lid, ITEM.pot), () => held(ITEM.airtightPot) > 0, 5);
                await again('Apothecary salts', ITEM.salts, NPC.apothecary, APOTHECARY, [/more breathing salts/i, /^Ok, I'll buy it/i], 200);
            }
            await talk('Horvik medicine', NPC.horvik, HORVIK, [/tincture and the breathing salts/i], worked(F.backHorvik));
        }],
        [F.horvikCages, 'cages', async () => {
            await bringCages(5);
            await talk('Horvik cages', NPC.horvik, HORVIK, [/five pigeon cages/i], worked(F.horvikCages));
        }],
        [F.backSeth, 'back seth', async () => {
            // Each bank stop gives back the cages that lay there.
            const lost = () => 5 - held(ITEM.chickenCage);
            if (lost() > 0) await bringCages(lost());
            if (lost() > 0) await coinsFor('The lost chicken cages', lost() * CAGE_COINS);
            if (lost() > 0) await talk('Horvik lost cages', NPC.horvik, HORVIK, [/^I've lost/i, /^Ok/i], () => held(ITEM.chickenCage) >= 5);
            await talk('Seth cages', NPC.seth, SETH, [], worked(F.backSeth));
        }],
        [F.backJohanhus, 'back johanhus', async () => { await toJohanhus(); await talk('Johanhus deal', NPC.johanhus, JOHANHUS, [/swing that chicken deal/i], worked(F.backJohanhus)); }],
        [F.backAggie, 'back aggie', () => talk('Aggie news', NPC.aggie, AGGIE, [/^Good news! Jimmy/i], worked(F.backAggie))],
        [F.backBrian, 'back brian', () => talk('Brian news', NPC.brian, BRIAN, [/returned with good news/i], worked(F.backBrian))],
        [F.backForester, 'back forester', async () => {
            await again('Brian', ITEM.axeSharp, NPC.brian, BRIAN, [/lost that sharpened axe/i]);
            await toForester();
            await talk('forester axe', NPC.forester, FORESTER, [/have your sharpened axe/i], worked(F.backForester));
        }],
        [F.backYanni, 'finish', async () => {
            if (!held(ITEM.mahogany)) await coinsFor('The red mahogany log', 200);
            if (!held(ITEM.mahogany)) { await toForester(); await again('forester log', ITEM.mahogany, NPC.forester, FORESTER, [/lost that red mahogany/i, /^Ok, here's 200 gold/i]); }
            await talk('Yanni finish', NPC.yanni, YANNI, [/red mahogany you asked for/i], () => at() >= FAVOUR_COMPLETE, 90, true);
        }],
    ];

    const useLamps = async (): Promise<number> => {
        const xp0 = q.xp(lampStat);
        for (let k = 0; k < 4 && lampsLeft(at(), multi()) > 0; k++) {
            if (!held(ITEM.lamp)) {
                await q.waitUntil(() => held(ITEM.lamp) > 0, 3);
                if (!held(ITEM.lamp)) await talk('Yanni lamps', NPC.yanni, YANNI, [/^I've lost (one of|my two) lamps|^I've lost one of my lamps/i], () => held(ITEM.lamp) > 0);
            }
            await shut();
            const left = lampsLeft(at(), multi()), root = componentId('xplamp');
            await q.step(`lamp ${3 - left}`, async () => {
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.lamp)!, optionIndex: 1, reason: 'SDK' });
                if (!await q.waitUntil(() => (q.s.client as any)?.mainModalId === root, 4)) return { success: false };
                await q.s.direct({ type: 'clickComponent', componentId: componentId(`xplamp:${lampSkill}`), reason: 'SDK' });
                return q.s.direct({ type: 'clickComponent', componentId: componentId('xplamp:confirm'), reason: 'SDK' });
            }, () => lampsLeft(at(), multi()) < left, 8);
        }
        return q.xp(lampStat) - xp0;
    };

    // The varps come with the login.
    if (at() === 0) await q.waitUntil(() => at() > 0, 1);
    const lampLevel = q.s.sdk.getSkill(lampStat)?.baseLevel ?? 0;
    if (lampLevel < LAMP_MIN_LEVEL) await q.fail(`${lampStat} ${lampLevel} is under the lamp level ${LAMP_MIN_LEVEL}`);
    if (at() < FAVOUR_COMPLETE) {
        const flags = questFlags(q.s.client) ?? [];
        const open = FAVOUR_QUESTS.filter(name => flags.length && !flags.some((f: any) => f.name === name && f.state === 'complete'));
        const low = Object.entries(FAVOUR_LEVELS).filter(([skill, level]) => (q.s.sdk.getSkill(skill)?.baseLevel ?? 0) < level).map(([skill, level]) => `${skill} ${level}`);
        if (open.length || low.length) await q.fail(`One Small Favour needs ${[...open, ...low].join(', ')}`);
    }
    console.log(`FAVOUR_START ${JSON.stringify({ stage: at(), multi: multi(), lamps: lampsLeft(at(), multi()), skill: lampStat })}`);
    // The errand of the Slagilith makes its own stop. Any other state with few hitpoints and no meal starts at the nearest bank.
    const fightNext = at() > F.backCromperty && at() <= F.slagilith;
    if (hurt() && !fightNext && at() < FAVOUR_COMPLETE) await bankStop('favour meals', ['meals']);
    if (bankedGoods(at(), id => bank?.[id] ?? 0).length) await bankStop('favour own goods', []);
    if (!fightNext) q.planLowHp(false);
    let stuck = 0;
    while (at() < FAVOUR_COMPLETE) {
        const stage = at(), t0 = q.T();
        const errand = run.find(([last]) => stage <= last)!;
        await errand[2]();
        console.log(`FAVOUR ${JSON.stringify({ errand: errand[1], from: stage, to: at(), ticks: q.T() - t0, t: q.T() })}`);
        q.milestone(errand[1]);
        stuck = at() === stage ? stuck + 1 : 0;
        if (stuck >= 4) await q.fail(`stage ${stage} does not move (${errand[1]})`);
    }
    const gained = await useLamps();
    await shut();
    const left = lampsLeft(at(), multi());
    console.log(`FAVOUR_LAMPS ${JSON.stringify({ skill: lampStat, xp: gained, left })}`);
    await q.end(left === 0, `One Small Favour ${at()} lamps left ${left} ${lampStat.toLowerCase()}=${gained}`);
} finally {
    if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
    await q.dispose();
}
