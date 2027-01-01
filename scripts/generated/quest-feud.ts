// The Feud from any state of the quest: 1 QP and 375,000 Thieving XP at the server rate. Thieving 30, no quest.
// %main_feud_var and %feud_var_multi (varps 435 and 436, transmitted) pick the next step. packages/workers/src/quest/feud.ts
// names the steps and the goods. Two one-to-one fights: a Tough Guy (level 75) and the Bandit champion (level 70).
// UNTIL=blackjack ends after the second pocket with the blackjack of the Operator in hand. From there the account can lure and knock out.
// UNTIL=pockets ends one step earlier, for a thief who has three beers, a pass and 560 coins in the pack: it buys and fetches nothing
// for the later stages. With ARMED=1 it also takes the blackjack of the Operator. A session that the caller hands over stays logged in.
// The snake, the basket and the camel dung have no stage of their own, so the town trips before the hag collect them.
import { initPathfinding } from '../../vendor/rs-sdk/sdk/pathfinding';
import { hasLineOfSight } from '../../vendor/rs-sdk/server/vendor/rsmod-pathfinder';
import { getWorld } from '../../packages/core/src/bot';
import { foodTotalHeal, totalAvailableHeal } from '../../packages/core/src/sustain';
import { prayBefore } from '../../packages/workers/src/quest/sweep-travel';
import { fightNeeds, mealTakes } from '../../packages/workers/src/quest/favour';
import type { Session } from '../../packages/core/src/inprocess';
import { openQuest } from './quest-lib';
import { mealsLeft, Table } from '../iron-thief-lib';
import { OWN_NPCS } from '../../packages/workers/src/quest/helpers';
import { BEERS, FEUD_BLACKJACK, FEUD_COMPLETE, FEUD_ITEM as I, FEUD_MULTI_VARP, FEUD_THIEVING, FEUD_VARP, ALI_COINS, LEATHER_GLOVES, feudArmed, feudNeeds, feudState, feudStep, feudWeak, openBandit, openThug, quietVillagers, urchinToHire, villagerLook, wantsDung as townDung, wantsSnake as townSnake, type FeudStep } from '../../packages/workers/src/quest/feud';
import { errandKit, TELEPORT_RUNES, type Spot } from '../route/errand-kit';
import { inKharidDesert } from '../../packages/workers/src/quest/sweep-plan';
import { buyFromNpcShop, coinsMissing } from '../../packages/workers/src/quest/prep-utils';
import { componentId } from '../../packages/core/src/logout';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';

const LUMBRIDGE = { x: 3222, z: 3218 };
/** The pack slots for meals. The goods of the quest need the others. */
const MEAL_SLOTS = 6;
/** The free slots for the goods of the shops, the drinks and the snake. */
const PACK_ROOM = 11;
const ALI: Spot = { x: 3304, z: 3209 };
const SHANTAY: Spot = { x: 3304, z: 3123 };
const SHANTAY_CHEST = { x: 3309, z: 3120, level: 0 };
const DRUNK: Spot = { x: 3359, z: 2957 }, BARMAN: Spot = { x: 3360, z: 2956 }, BOWL = { id: 6230, x: 3355, z: 2953 };
const THUG: Spot = { x: 3350, z: 2952 }, OPERATOR: Spot = { x: 3335, z: 2950 }, THUG_LEADER: Spot = { x: 3335, z: 2955 };
const BANDIT_LEADER: Spot = { x: 3354, z: 3000 };
const CAMEL_MAN: Spot = { x: 3350, z: 2966 }, KEBAB: Spot = { x: 3353, z: 2974 }, MARKET: Spot = { x: 3359, z: 2986 };
const TROUGH = { id: 6256, x: 3342, z: 2960 }, HEAP: Spot = { x: 3343, z: 2964 }, SNAKES: Spot = { x: 3331, z: 2957 };
const HAG: Spot = { x: 3346, z: 2986 }, MAYOR: Spot = { x: 3360, z: 2970 };
const URCHINS: Spot[] = [{ x: 3355, z: 2972 }, { x: 3352, z: 2958 }, { x: 3364, z: 2980 }];
const VILLAGERS: Spot[] = [{ x: 3358, z: 2969 }, { x: 3363, z: 2963 }, { x: 3355, z: 2957 }, { x: 3361, z: 2975 }, { x: 3365, z: 2985 }, { x: 3366, z: 2991 }, { x: 3349, z: 2954 }, { x: 3342, z: 2954 }];
const CACTUS = { id: 6277, x: 3363, z: 2967 };
const DOOR = { id: 6240, x: 3370, z: 2970 }, STAIRS_UP = { id: 6244, x: 3373, z: 2978 }, STAIRS_DOWN = { id: 6245, x: 3373, z: 2978, level: 1 };
const PICTURE = { id: 6276, x: 3374, z: 2974, level: 1 };
const TABLE = { id: 6246, x: 3356, z: 2957 };
const FRESH_HEAP = 6257;
const SAFE = 'the_feud_safe', CODE = ['over_model1', 'over_model1', 'overstate_model2', 'overstate_model3', 'overstate_model5', 'overstate_model8'];
const HANDS = 9;
const PASS_GATE = { id: 4031, x: 3302, z: 3116, name: '' };
/** The corners of the shortest way from the gate of Shantay to the north of Pollnivneach: 158 tiles. */
const DESERT_WAY = [[3302, 3109], [3299, 3106], [3299, 3071], [3298, 3070], [3298, 3060], [3316, 3042], [3317, 3040], [3321, 3035], [3321, 3033], [3349, 3005], [3353, 3000], [3353, 2998], [3356, 2995], [3356, 2987], [3354, 2985], [3354, 2979], [3356, 2977], [3356, 2972], [3361, 2967], [3360, 2962], [3359, 2959]] as const;
/** A script that hands its session over gives its flags in QUEST_FLAGS: in a hosted row this file cannot see its arguments. */
const FLAGS = [...process.argv, ...((globalThis as { QUEST_FLAGS?: string[] }).QUEST_FLAGS ?? [])];
const UNTIL_BLACKJACK = FLAGS.includes('UNTIL=blackjack'), UNTIL_POCKETS = FLAGS.includes('UNTIL=pockets'), ARMED = FLAGS.includes('ARMED=1');
/** The meals of the thief for the failed blows after the quest: 11 hitpoints for a coin, and the bar holds 13. */
const WINE = 1993, WINES = 13;
const NPC = {
    ali: /^Ali Morrisane$/i, shantay: /^Shantay$/i, drunk: /^Drunken Ali$/i, barman: /^Ali The barman$/i, thug: /^Menaphite Thug$/i, operator: /^Ali the Operator$/i, bandit: /^Bandit$/i,
    camel: /^Ali the Camel Man$/i, kebab: /^Ali the Kebab seller$/i, market: /^Market seller$/i, urchin: /^Street urchin$/i, villager: /^Villager$/i, hag: /^Ali the Hag$/i, snake: /^Desert snake$/i,
    thugLeader: /^Menaphite Leader$/i, toughGuy: /^Tough Guy$/i, banditLeader: /^Bandit Leader$/i, champion: /^Bandit champion$/i, mayor: /^Ali the Mayor$/i,
};
const BLADE = /scimitar|dagger|sword|whip|axe|mace|maul|spear/i;
const PROTECT_FROM_MELEE = 14;

/** FEUD_ON_ARRIVAL runs once where the desert way passes the house of the bandits. A thief empties their pockets there before the town part. */
const handoff = globalThis as { QUEST_SCRIPT_ID?: string; QUEST_SESSION?: Session; FEUD_ON_ARRIVAL?: () => Promise<void>; FEUD_BANDIT?: () => { x: number; z: number } | undefined };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-feud';
// A thief can have 10 hitpoints, and the line of the later fights would make it eat all its food.
const q = await openQuest({ cap: 8000, eatAt: UNTIL_POCKETS ? 6 : 45, burst: true, keepAlive: UNTIL_POCKETS && !!handoff.QUEST_SESSION, lowHpPlanned: ARMED });
const k = errandKit(q, 'FEUD');
/** The thief carries kebabs, which heal by chance, so no food table holds them. It eats them itself: in the desert at the line of the
 *  hitpoint floor there (twice the 4 of a camel), else before a missed pocket. Without a meal the floor and the retreat guard it as usual. */
const table = ARMED ? new Table(q.s) : undefined;
const offTable = table && q.s.onTick(() => {
    const at = q.pos();
    q.planLowHp(mealsLeft(q.s) > 0);
    if (!q.dialogOpen() && !q.st()?.shop?.isOpen) table.keep(at && at.worldZ < 3116 && at.worldZ > 3000 ? 8 : 4);
});
const { held, go, talk, shut } = k;
try {
    const state = () => feudState(k.word(FEUD_VARP), k.word(FEUD_MULTI_VARP));
    const stage = () => state().stage;
    const step = (): FeudStep => feudStep(state(), held);
    const inDesert = () => { const at = q.pos(); return !!at && (at.level > 0 || inKharidDesert({ x: at.worldX, z: at.worldZ, level: 0 })) && at.worldZ < 3116; };
    const needs = () => ({ ...feudNeeds(state(), held, k.wearing(I.disguise), inDesert()), ...(UNTIL_POCKETS ? { disguise: false, bucket: false } : {}) });
    const wantsSnake = () => !UNTIL_POCKETS && townSnake(state(), held), wantsDung = () => !UNTIL_POCKETS && townDung(state(), held);
    const shopOpen = () => !!q.st()?.shop?.isOpen;
    const gloved = () => k.worn().some(i => i.slot === HANDS && /glove|gauntlet/i.test((i as { name?: string }).name ?? ''));
    const npcs = (re: RegExp): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name ?? '')).sort((a: any, b: any) => a.distance - b.distance);
    // The helpers of a thief shut the curtain of this house (thieving-knockout-lib.ts MENAPHITE_DEN), and he must not be in there then.
    const inThugHouse = (n: { x: number; z: number }) => UNTIL_POCKETS && n.x >= 3348 && n.x <= 3351 && n.z >= 2947 && n.z <= 2957;
    // Some villagers stand behind a closed door, and a click on such a one sends nothing.
    const villagers = (look = 0) => npcs(NPC.villager).filter(n => n.reachable !== false && !inThugHouse(n)).filter(n => !look || villagerLook(n.id) === look);

    const meals = q.food.map(id => ({ id, heal: foodTotalHeal(id) ?? 0 })).filter(f => f.heal > 0);
    const maxHp = () => q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const strength = () => ({ points: q.st()?.prayers?.prayerPoints ?? 0, level: q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1, hp: q.hp(), maxHp: maxHp(), heal: totalAvailableHeal(q.inv() as { id: number; count: number }[], q.food) });
    /** The shared altar stop of the quests on the way to Ali Morrisane. Without the runes of the cast it starts where the account stands. */
    const pray = async () => {
        await shut();
        const problem = await prayBefore(q.s, await getWorld(), 'feud', undefined, { ...ALI, level: 0 });
        if (problem) console.log(`FEUD_PRAY ${JSON.stringify({ problem })}`);
    };

    const lacksGloves = () => !UNTIL_POCKETS && stage() < 14 && !gloved() && !held(LEATHER_GLOVES);
    /** Coins, gloves, water, the runes and the meals of the fights. A pack without room gives all other food back. */
    const kitStop = (label: string, at?: { x: number; z: number; level: number }) => {
        const tight = k.free() < PACK_ROOM;
        const kept = (id: number) => tight ? 0 : held(id);
        const heal = fightNeeds({ ...strength(), ...(tight ? { heal: 0 } : {}) }).heal;
        return k.bankStop(label, [...Object.values(I), ...TELEPORT_RUNES, ...q.food, LEATHER_GLOVES, 1823, 1825, 1827, 1829],
            stock => [[I.coins, 1000], [LEATHER_GLOVES, lacksGloves() ? 1 : 0], [1823, 1], [556, 30], [557, 20], [563, 6],
                ...mealTakes(heal, MEAL_SLOTS, meals, id => stock(id) + (tight ? held(id) : 0)).map(m => [m.id, kept(m.id) + m.amount] as const)], at, tight ? q.food : []);
    };

    /** The gate of Shantay and the way to the town. The route planner knows no way through the desert for an account of combat level 3. */
    const toTown = async () => {
        await go('Shantay pass', { x: 3303, z: 3119, tol: 1 });
        for (let i = 0; i < 4 && !inDesert(); i++) {
            await shut();
            await q.opLoc(q.findLoc((l: any) => l.id === PASS_GATE.id) ?? PASS_GATE);
            await q.converse([/^Yeah, that poster/i], inDesert, 40);
        }
        q.milestone('gate');
        if (!inDesert()) await q.fail('the gate of Shantay stays shut');
        // The way round the wolves and the scorpions of the desert led to and fro for 2,000 ticks: this walk goes straight on, corner by corner.
        const deps = { ...await sessionWalker(q.s), hunters: () => [], danger: undefined, dangerAsync: undefined, prepare: undefined, planAsync: undefined, plan: (_level: number, _from: { x: number; z: number }, to: { x: number; z: number }) => [to] };
        const along = async (way: readonly (readonly [number, number])[]) => console.log(`DESERT ${JSON.stringify(await walkPath(deps, way.map(([x, z]) => ({ x, z, tol: 3 })), { maxTicks: 200, reclickAt: 10, look: 22 }))}`);
        const stop = handoff.FEUD_ON_ARRIVAL ? DESERT_WAY.findIndex(([x, z]) => x === 3353 && z === 2998) + 1 : 0;
        if (stop) { await along(DESERT_WAY.slice(0, stop)); await handoff.FEUD_ON_ARRIVAL!(); }
        await along(DESERT_WAY.slice(stop));
        q.milestone('town');
    };

    // On the way south: the disguise and a bucket from Ali Morrisane, coins and gloves from the chest of Shantay, one pass.
    const supplies = async () => {
        const n = needs();
        if (inDesert() || (stage() > 0 && !n.disguise && !n.pass)) return;
        // The nearest bank first with a pack that has no room for the shops, and when only the walk leads to Lumbridge.
        const shops = stage() === 0 || n.disguise;
        if (shops && !UNTIL_POCKETS && (k.free() < PACK_ROOM || held(I.coins) < ALI_COINS || (!q.near(LUMBRIDGE.x, LUMBRIDGE.z, 100) && !q.near(ALI.x, ALI.z, 100) && !q.canCast('magic:lumbridge_teleport')))) {
            await kitStop('feud start');
            // That stop takes all coins that the quest needs, so a lack of them shows here and not behind the desert.
            if (held(I.coins) < n.coins) await q.fail(coinsMissing('The Feud', held(I.coins), n.coins));
        }
        if (shops) {
            if (!UNTIL_POCKETS) {
                await k.teleportNear('to Lumbridge', 'magic:lumbridge_teleport', LUMBRIDGE);
                await pray();
            }
            await go('Ali Morrisane', { ...ALI, tol: 3 });
            const pats = stage() === 0
                ? [/^If you are, then why are you still selling/i, /^I'd like to help you but/i, /^I'll find you your help/i, /^Okay\.$/i]
                : [/^So what are you selling then/i, /^Okay\.$/i];
            await talk('Ali Morrisane', NPC.ali, ALI, pats, () => stage() > 0 && (UNTIL_POCKETS || shopOpen()), 80);
            if (!UNTIL_POCKETS) await buyFromNpcShop(k.p, NPC.ali, [
                ...(n.disguise ? [{ id: I.beard, pattern: /^fake beard$/i, wantTotal: 1 }, { id: I.headpiece, pattern: /headpiece/i, wantTotal: 1 }] : []),
                ...(n.bucket ? [{ id: I.bucket, pattern: /^bucket$/i, wantTotal: 1 }] : []),
            ]);
        }
        if (!UNTIL_POCKETS && (lacksGloves() || held(I.coins) < needs().coins || k.free() < PACK_ROOM || feudWeak(strength()))) {
            await kitStop('feud kit', SHANTAY_CHEST);
            if (held(I.coins) < needs().coins) await q.fail(coinsMissing('The Feud', held(I.coins), needs().coins));
        }
        if (needs().pass) {
            await go('Shantay', { ...SHANTAY, tol: 3 });
            await shut();
            await buyFromNpcShop(k.p, NPC.shantay, [{ id: I.pass, pattern: /^shantay pass$/i, wantTotal: 1 }]);
        }
        q.milestone('supplies');
        if (UNTIL_POCKETS) await toTown();
    };

    const charmKit = async () => {
        if (!wantsSnake() || (held(I.flute) && held(I.basket))) return;
        await go('snake charmer', { x: 3356, z: 2953, tol: 3 });
        await k.itemOnLoc('coin for the charmer', I.coins, BOWL, () => held(I.flute) > 0 && held(I.basket) > 0, 24);
    };
    const snake = async () => {
        if (!wantsSnake()) return;
        await charmKit();
        await go('snakes', { ...SNAKES, tol: 6 });
        await shut();
        await k.itemOnNpc('charm a snake', I.flute, NPC.snake, () => held(I.snake) > 0, 22, 12);
        await shut();
    };
    // The sauce makes a camel leave a heap 22 ticks later at one tile, and the heap lies there 100 ticks.
    const heap = () => q.findLoc((l: any) => l.id === FRESH_HEAP && l.x === HEAP.x && l.z === HEAP.z);
    let pouredAt = -1000;
    const pour = async () => {
        if (!wantsDung() || heap() || q.T() - pouredAt < 40) return;
        if (!held(I.sauce)) await talk('kebab seller', NPC.kebab, KEBAB, [/^Would you sell me that bottle/i, /^Yes, thanks/i], () => held(I.sauce) > 0);
        await go('trough', { x: 3343, z: 2961, tol: 2 });
        await shut();
        const poured = q.msgCount(/hot kebab sauce in the trough/i);
        await k.itemOnLoc('sauce in the trough', I.sauce, TROUGH, () => q.msgCount(/hot kebab sauce in the trough/i) > poured);
        pouredAt = q.T();
    };
    const bucket = async () => {
        if (held(I.bucket)) return;
        await talk('market seller', NPC.market, MARKET, [/^Yes thank you/i], shopOpen);
        await buyFromNpcShop(k.p, NPC.market, [{ id: I.bucket, pattern: /^bucket$/i, wantTotal: 1 }]);
        if (!held(I.bucket)) await q.fail('no bucket for the dung');
    };
    const dung = async () => {
        for (let i = 0; i < 8 && wantsDung(); i++) {
            await bucket();
            await pour();
            await go('camel heap', { ...HEAP, tol: 3 });
            if (!await q.waitUntil(() => !!heap(), Math.max(1, pouredAt + 30 - q.T()))) { pouredAt = -1000; continue; }
            await q.step('scoop the dung', () => { const at = heap(); return at ? q.useOnLoc(I.bucket, at) : q.waitTicks(1); }, () => held(I.dung) > 0 || !heap(), 10, 3);
        }
        if (wantsDung()) await q.fail('no camel dung');
    };

    const operator = (label: string, ok: () => boolean, pats: RegExp[] = []) => talk(label, NPC.operator, OPERATOR, pats, ok);
    /** Beside the bandit whom a helper leads (FEUD_BANDIT), else beside the nearest one. */
    const bandit = (): Spot => { const led = handoff.FEUD_BANDIT?.(); return led ? { ...led, tol: 1 } : openBandit(npcs(NPC.bandit)); };
    /** A villager of this look (0: any), walking his town to find one. */
    const findVillager = async (look = 0) => {
        for (const at of [undefined, ...VILLAGERS]) {
            if (villagers(look).length) return;
            if (at) await go('look for a villager', { ...at, tol: 3 });
        }
        if (!villagers(look).length) await q.fail('no villager in the town');
    };
    const pocket = async (label: string, look: number, ok: () => boolean) => {
        await findVillager(look);
        // The map knows no curtain, so a villager behind one looks near. The next click then goes to another villager.
        const clicks = new Map<number, number>(), tries = (n: any) => clicks.get(n.index) ?? 0;
        await q.step(label, () => {
            const n = villagers(look).sort((a, b) => tries(a) - tries(b) || a.distance - b.distance)[0], op = n?.optionsWithIndex?.find((o: any) => /^pickpocket$/i.test(o.text));
            if (!op) return { success: false, message: 'no villager in reach' };
            clicks.set(n.index, tries(n) + 1);
            return q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op.opIndex, reason: 'SDK' });
        }, ok, 14, 10);
    };

    let blade: number | undefined;
    const holdBlackjack = async () => {
        const jack = [I.oakBlackjack, I.willowBlackjack].find(id => held(id) || k.wearing(id));
        if (jack === undefined) await operator('blackjack', () => held(I.oakBlackjack) > 0, [/^Yeah, I could do with a bit/i, /^No thanks/i]);
        const own = jack ?? I.oakBlackjack;
        if (!k.wearing(own)) blade = k.worn().find(i => i.slot === 3)?.id;
        await k.wear(own);
    };
    const holdBlade = async () => {
        if (!k.wearing(I.oakBlackjack) && !k.wearing(I.willowBlackjack)) return;
        const id = blade !== undefined && held(blade) ? blade : q.inv().find((i: any) => BLADE.test(i.name ?? ''))?.id;
        if (id !== undefined) await k.wear(id);
    };
    // Any npc but a camel or a snake that sees him within five tiles stops the blow, and the ones who wander clear the view.
    const inSight = (from: { x: number; z: number }, to: { x: number; z: number }) => hasLineOfSight(0, from.x, from.z, to.x, to.z, 1, 1, 1, 1, 0);
    const knockOut = async () => {
        await holdBlackjack();
        await shut();
        initPathfinding();
        const seen = new Map<number, number>();
        let waited = 0, next = 0;
        const victim = () => {
            const known = (q.st()?.nearbyNpcs ?? []).map((n: any) => ({ index: n.index, x: n.x, z: n.z, name: n.name ?? '', live: n }));
            const at = q.pos()!, open = known.filter((n: any) => NPC.villager.test(n.name) && n.live.reachable !== false && n.live.distance <= 14 && q.T() - (seen.get(n.index) ?? -99) > 2);
            return quietVillagers(open, known, { x: at.worldX, z: at.worldZ }, inSight)[0] as { npc: any; crowd: number } | undefined;
        };
        const crowdOf = (index: number) => {
            const known = (q.st()?.nearbyNpcs ?? []).map((n: any) => ({ index: n.index, x: n.x, z: n.z, name: n.name ?? '' }));
            return quietVillagers(known.filter((n: any) => n.index === index), known, { x: 0, z: 0 }, inSight)[0]?.crowd ?? 0;
        };
        for (const from = q.T(); stage() < 12;) {
            if (q.T() - from > 600) await q.fail('no villager alone for the blackjack');
            const best = victim();
            if (!best || best.crowd > 0) {
                // A crowd near him clears in a few ticks. Without a villager near, the next place of theirs is the better wait.
                if (best && ++waited % 10) await q.waitTicks(1);
                else await go('look for a villager', { ...VILLAGERS[next++ % VILLAGERS.length]!, tol: 3 });
                continue;
            }
            const me = q.pos()!;
            const op = best.npc.live.optionsWithIndex?.find((o: any) => /^knock-out$/i.test(o.text));
            if (!op) { await q.waitTicks(1); continue; }
            const out = q.msgCount(/render them unconscious/i), miss = q.msgCount(/only glances off/i), no = q.msgCount(/someone will see me|during combat/i);
            await q.s.direct({ type: 'interactNpc', npcIndex: best.npc.index, optionIndex: op.opIndex, reason: 'SDK' });
            // Another villager who is alone is the better one as soon as somebody joins this one on the way.
            const lost = () => { const now = victim(); return !!now && now.crowd === 0 && now.npc.index !== best.npc.index && (npcs(NPC.villager).find(n => n.index === best.npc.index)?.distance ?? 99) > 2 && crowdOf(best.npc.index) > 0; };
            await q.waitUntil(() => q.msgCount(/render them unconscious/i) > out || q.msgCount(/only glances off/i) > miss || q.msgCount(/someone will see me|during combat/i) > no || lost(), 12);
            console.log(`FEUD_BLOW ${JSON.stringify({ t: q.T(), at: [me.worldX, me.worldZ], villager: [best.npc.x, best.npc.z], crowd: best.crowd, out: q.msgCount(/render them unconscious/i) - out, miss: q.msgCount(/only glances off/i) - miss, seen: q.msgCount(/someone will see me|during combat/i) - no })}`);
            if (q.msgCount(/only glances off/i) > miss) { await q.waitTicks(9); continue; }
            if (q.msgCount(/render them unconscious/i) === out) { seen.set(best.npc.index, q.T()); continue; }
            const pick = best.npc.live.optionsWithIndex?.find((o: any) => /^pickpocket$/i.test(o.text))?.opIndex ?? 3;
            await q.s.direct({ type: 'interactNpc', npcIndex: best.npc.index, optionIndex: pick, reason: 'SDK' });
            await q.waitUntil(() => stage() >= 12, 8);
        }
    };

    const inVilla = () => { const at = q.pos(); return !!at && at.worldX >= 3371 && at.worldX <= 3380 && at.worldZ >= 2964 && at.worldZ <= 2981; };
    const leaveVilla = async () => {
        if (!inVilla()) return;
        await shut();
        if (q.lvl() === 1) await k.useLoc('down the stairs', STAIRS_DOWN, 1, () => q.lvl() === 0);
        await k.useLoc('out of the villa', DOOR, 1, () => !inVilla());
    };
    const disguise = async () => {
        if (!k.wearing(I.disguise) && !held(I.disguise)) await k.itemOnItem('beard on the headpiece', I.beard, I.headpiece, () => held(I.disguise) > 0);
        await k.wear(I.disguise);
        if (!gloved()) await k.wear(LEATHER_GLOVES);
        if (!k.wearing(I.disguise) || !gloved()) await q.fail('no disguise or no gloves for the stake-out');
    };
    const safe = async () => {
        if (!inVilla()) {
            await go('villa door', { x: 3369, z: 2970, tol: 2 });
            if (state().doorOpen) await k.useLoc('into the villa', DOOR, 1, inVilla);
            else await k.itemOnLoc('unlock the villa', I.keys, DOOR, inVilla);
        }
        if (q.lvl() === 0) await k.useLoc('up the stairs', STAIRS_UP, 1, () => q.lvl() === 1);
        const dial = () => (q.s.client as any)?.mainModalId === componentId(SAFE);
        for (let i = 0; i < 4 && !held(I.jewels); i++) {
            await k.useLoc('open the picture', PICTURE, 1, dial, 14);
            for (const digit of CODE) {
                await q.s.direct({ type: 'clickComponent', componentId: componentId(`${SAFE}:feud_${digit}`), reason: 'SDK' });
                if (i > 0) await q.waitTicks(1);
            }
            await q.waitUntil(() => held(I.jewels) > 0 || !dial(), 20);
            await q.waitUntil(() => held(I.jewels) > 0, 3);
        }
        if (!held(I.jewels)) await q.fail('the safe gives no jewels');
        await leaveVilla();
    };

    /** The leader calls his fighter, who follows one player and leaves after 500 ticks or 17 tiles. */
    const duel = async (leader: RegExp, at: Spot, foe: RegExp, after: number) => {
        await shut();
        if (feudWeak(strength()) && q.canCast('magic:lumbridge_teleport')) {
            await k.teleportNear('to Lumbridge', 'magic:lumbridge_teleport', LUMBRIDGE);
            await pray();
            await supplies();
        }
        // A stop leaves the account alive, and the next start tries the altar and the bank again.
        if (feudWeak(strength())) await q.fail(`too weak for ${foe.source}: ${JSON.stringify(strength())}`);
        await holdBlade();
        // The guard lets a blow under a tenth of the hitpoints through (choice.ts WORTH_PART), and the Tough Guy hits 7. The
        // prayer stays on instead: the row takes the same ticks and Roving Elves, which comes later, starts with more hitpoints.
        const protect = q.protectPrayer as (prayer: number, mode?: 'steady') => { release(): void };
        const guard = protect(PROTECT_FROM_MELEE, 'steady');
        const fighter = q.ownNpc(OWN_NPCS.feudFighter).find;
        try {
            while (stage() < after) {
                const n = fighter();
                if (!n) { await talk(`${foe.source}`, leader, at, [], () => !!fighter() || stage() >= after); await shut(); continue; }
                await q.attackNpc(n, { keepTarget: true });
                await q.waitTicks(1);
            }
        } finally { guard.release(); }
    };

    const errands: Record<Exclude<FeudStep, 'done'>, () => Promise<void>> = {
        start: supplies,
        drinks: async () => {
            await supplies();
            const left = BEERS - state().drinks;
            if (held(I.beer) < left) {
                await talk('barman', NPC.barman, BARMAN, [/I'd like a drink please/i], shopOpen);
                await buyFromNpcShop(k.p, NPC.barman, [{ id: I.beer, pattern: /^beer$/i, wantTotal: left },
                    ...(ARMED ? [{ id: WINE, pattern: /^jug of wine$/i, wantTotal: WINES }] : [])]);
            }
            await go('Drunken Ali', { ...DRUNK, tol: 4 });
            await shut();
            while (stage() === 1 && held(I.beer)) {
                const n = state().drinks;
                await k.itemOnNpc(`beer ${n + 1}`, I.beer, NPC.drunk, () => q.dialogOpen(), 12);
                // The next beer goes in as soon as the varp counts this one, and that ends the talk.
                await q.converse([], () => state().drinks !== n || stage() > 1, 40);
                await shut();
            }
            await charmKit();
        },
        'ask menaphite': () => talk('ask a Menaphite', NPC.thug, openThug(npcs(NPC.thug), THUG), [], () => (state().asked & 2) > 0 || stage() > 2),
        'ask bandit': () => talk('ask a bandit', NPC.bandit, bandit(), [], () => stage() > 2),
        camels: () => talk('camel man', NPC.camel, CAMEL_MAN, [/^Are those camels around the side/i, /^What price do you want/i, /^Would 500 gold/i], () => stage() > 3),
        // Its own label: the recorded clicks of 'camel man' (talk-plans.json) buy the camels, and here they answer "I decided to get rid of the camels".
        'lost receipt': () => talk('camel man, lost receipt', NPC.camel, CAMEL_MAN, [/I've lost the receipt/i], () => held(I.receipt) > 0),
        'receipt bandit': () => talk('receipt for the bandits', NPC.bandit, bandit(), [], () => (state().paid & 1) > 0 || stage() > 4),
        'receipt menaphite': async () => { await pour(); await operator('receipt for the Menaphites', () => stage() > 4, [/^Yes, of course, those bandits/i]); },
        join: async () => { await operator('join', () => stage() > 5, [/^Yes, of course, those bandits/i]); await snake(); await dung(); },
        'first pocket': () => pocket('first pocket', 0, () => stage() > 6),
        urchin: async () => {
            // An urchin looks 10 tiles around for a villager in his sight, and refuses the job without one.
            const refused = new Set<number>();
            initPathfinding();
            const hire = () => urchinToHire(npcs(NPC.urchin).filter(n => !inThugHouse(n)), npcs(NPC.villager), refused, inSight);
            for (let i = 0; i < 3 * URCHINS.length && stage() === 7; i++) {
                if (!hire()) {
                    refused.clear();
                    await go('street urchin', { ...URCHINS[i % URCHINS.length]!, tol: 4 });
                    await q.waitUntil(() => !!hire(), 10);
                }
                const urchin = hire();
                if (!urchin) continue;
                // One who walks into the house of the thugs on the way there is no longer the one to talk to.
                const gone = () => npcs(NPC.urchin).some(n => n.index === urchin.index && inThugHouse(n));
                await k.npcOp('street urchin', n => n.index === urchin.index, /^talk/i, () => q.dialogOpen() || gone(), 12);
                if (!q.dialogOpen()) continue;
                // A refusal ends the talk without a new stage: five ticks without a page say so.
                let spoke = q.T();
                const over = () => { if (q.dialogOpen()) spoke = q.T(); return stage() > 7 || q.T() - spoke > 5; };
                await q.converse([], over, 40, true, refused.size ? undefined : q.planFor('street urchin'));
                await shut();
                if (stage() === 7) refused.add(urchin.index);
            }
            if (stage() === 7) await q.fail('no street urchin sees a villager');
        },
        'second pocket': () => pocket('second pocket', state().look, () => stage() > 8),
        'knock out': knockOut,
        keys: async () => { await leaveVilla(); await operator('keys', () => held(I.keys) > 0 && stage() > 12); },
        'stake out': async () => {
            if (needs().disguise || (!gloved() && !held(LEATHER_GLOVES))) {
                await k.teleportNear('back for the disguise', 'magic:lumbridge_teleport', LUMBRIDGE, 60);
                if (inDesert()) await go('back for the disguise', { ...SHANTAY, tol: 3 });
                await supplies();
            }
            await disguise();
            await go('cactus', { x: 3362, z: 2967, tol: 2 });
            await k.useLoc('behind the cactus', CACTUS, 1, () => stage() > 13, 16);
        },
        safe,
        jewels: async () => { await leaveVilla(); await operator('jewels', () => stage() > 15); },
        thug: () => talk('who betrays them', NPC.thug, THUG, [], () => state().traitorKnown),
        traitor: () => operator('the traitor', () => stage() > 16),
        'hag snake': async () => { await snake(); await dung(); await talk('hag, the snake', NPC.hag, HAG, [], () => stage() > 17); },
        'hag dung': async () => { await dung(); await talk('hag, the dung', NPC.hag, HAG, [], () => stage() > 18); },
        'hag again': () => talk('hag, more poison', NPC.hag, HAG, [], () => held(I.poison) > 0),
        poison: async () => { await go('beer table', { x: 3356, z: 2959, tol: 3 }); await shut(); await k.itemOnLoc('poison the beer', I.poison, TABLE, () => stage() > 22, 16); },
        report: () => operator('the poison worked', () => stage() > 23),
        leader: () => duel(NPC.thugLeader, THUG_LEADER, NPC.toughGuy, 25),
        villager: async () => { await findVillager(); await talk('villager', NPC.villager, VILLAGERS[0]!, [/^Ok I'll get to it/i], () => state().villager > 0); },
        champion: () => duel(NPC.banditLeader, BANDIT_LEADER, NPC.champion, 26),
        'villager thanks': async () => { await findVillager(); await talk('villager thanks', NPC.villager, VILLAGERS[0]!, [], () => state().villager > 1); },
        mayor: () => talk('mayor', NPC.mayor, MAYOR, [], () => stage() > 26),
        finish: async () => {
            await k.teleportNear('to Lumbridge', 'magic:lumbridge_teleport', LUMBRIDGE);
            await talk('Ali Morrisane, the end', NPC.ali, ALI, [], () => stage() >= FEUD_COMPLETE, 90);
        },
    };

    // The short walk of the SDK opens doors and gates and not this curtain (PASSAGE_LOC_RE in sdk/actions-helpers.ts), so it
    // stands in front of it. The house has an open side to the west.
    q.s.sdk.blockDoorTemporarily?.(0, 3345, 2955, 3_600_000);
    if (k.word(FEUD_VARP) === 0) await q.waitUntil(() => k.word(FEUD_VARP) > 0, 1);
    if (step() !== 'done' && (q.s.sdk.getSkill('Thieving')?.level ?? 0) < FEUD_THIEVING) await q.fail(`The Feud needs Thieving ${FEUD_THIEVING}`);
    console.log(`FEUD_START ${JSON.stringify({ step: step(), ...state(), needs: needs() })}`);
    const key = () => { const s = state(); return `${step()} s${s.stage} g${s.asked}${s.paid} d${s.drinks} v${s.villager}`; };
    const pocketed = () => UNTIL_POCKETS && stage() >= FEUD_BLACKJACK && (!ARMED || feudArmed(state(), id => k.wearing(id)));
    const armed = () => UNTIL_BLACKJACK && feudArmed(state(), id => k.wearing(id));
    await k.run(key, () => step() === 'done' && !UNTIL_BLACKJACK || armed() || pocketed(), async () => {
        if ((UNTIL_BLACKJACK || ARMED) && stage() >= FEUD_BLACKJACK) { await holdBlackjack(); q.milestone('blackjack'); return; }
        const next = step() as Exclude<FeudStep, 'done'>;
        if (next !== 'finish') await supplies();
        await errands[next]();
        q.milestone(next);
    });
    await shut();
    await q.end(UNTIL_POCKETS ? pocketed() : UNTIL_BLACKJACK ? armed() : stage() >= FEUD_COMPLETE, `The Feud ${stage()}${UNTIL_BLACKJACK ? ` blackjack=${armed()}` : ''}`);
} finally {
    offTable?.();
    if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
    await q.dispose();
}
