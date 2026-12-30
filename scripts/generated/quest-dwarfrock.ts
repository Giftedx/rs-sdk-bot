// Between a Rock... from any state of the quest: 2 QP, a rune pickaxe and 125,000 XP each in Defence, Mining and Smithing.
// Fishing Contest and Dwarf Cannon; Defence 30, Mining 40 and Smithing 50. %dwarfrock_main (varp 433, transmitted) and the pack
// pick the next step (packages/workers/src/quest/dwarfrock.ts).
// Four trips from Camelot Teleport to Dondakan's rock: his offer, what the book says, the golden ball, the flight. Between them
// Falador Teleport leads to Rolad, the Dwarven Mine and a furnace. The gold is one ore from the vein beside the north bank on
// each trip and the rest from the Mining Guild. The rock takes all gold in the pack, so the 15 pieces for the fight come from
// its own veins. The avatar follows the style of the account and dies with that gold in the pack.
import { openQuest } from './quest-lib';
import { errandKit, shopFailure, TELEPORT_RUNES, type LocAt, type Spot } from '../route/errand-kit';
import {
    AVATAR_ORE, CENTRE_FLAMES, COPPER_ROCKS, DWARFROCK_LEVELS, DWARFROCK_QUESTS, DWARFROCK_VARP, GOLD_ROCKS, ROCK, ROCK_ITEM as I, ROCK_QUEST_ITEMS, avatarPrayer, bestPickaxe, chamberAt, goldLeft, goldTrips, inRock,
    pagesLeft, pickaxeToBuy, rockRunes, rockState, rockStep, schematicPresses, sheetOf, type RockStep,
} from '../../packages/workers/src/quest/dwarfrock';
import { groundSteps } from '../../packages/workers/src/quest/tirannwn-walk';
import { prayBefore } from '../../packages/workers/src/quest/sweep-travel';
import { mealTakes } from '../../packages/workers/src/quest/favour';
import { buyFromNpcShop } from '../../packages/workers/src/quest/prep-utils';
import { MINING_PICKAXES_DESC } from '../../packages/workers/src/gather/tools';
import { componentId } from '../../packages/core/src/logout';
import { getWorld } from '../../packages/core/src/bot';
import { questFlags } from '../../packages/core/src/quest-status';
import { foodTotalHeal, totalAvailableHeal } from '../../packages/core/src/sustain';

const CAMELOT = { x: 2757, z: 3478 }, FALADOR = { x: 2965, z: 3378 };
const SEERS_BANK = { x: 2725, z: 3492, level: 0 };
/** The cave of loc 5008 in the cliff east of Rellekka. */
const CAVE_MOUTH = { id: 5008, x: 2731, z: 3712 };
const FERRY_SOUTH: Spot = { x: 2838, z: 10126 }, FERRY_NORTH: Spot = { x: 2855, z: 10143 };
const DONDAKAN: Spot = { x: 2824, z: 10167 };
const VEIN: Spot = { x: 2820, z: 10157, tol: 3 };
const ENGINEER: Spot = { x: 2873, z: 10122 };
const ROLAD: Spot = { x: 3020, z: 3453 };
const NULODION: Spot = { x: 3012, z: 3453 };
const CART: LocAt = { id: 6045, x: 3017, z: 9846 }, CART_STAND: Spot = { x: 3018, z: 9846, tol: 1 };
const NURMOF: Spot = { x: 2998, z: 9845 };
const SCORPIONS: Spot = { x: 3040, z: 9783, tol: 3 };
const GUILD_ROCKS: Spot = { x: 3049, z: 9759, tol: 2 };
const FURNACE: LocAt = { id: 2781, x: 2975, z: 3368 }, FURNACE_STAND: Spot = { x: 2974, z: 3370, tol: 2 };
const ANVIL: LocAt = { id: 2783, x: 3012, z: 9811 }, ANVIL_STAND: Spot = { x: 3013, z: 9811, tol: 1 };
const FALADOR_STORE: Spot = { x: 2957, z: 3387, tol: 3 };
const KHORVAK: Spot = { x: 2864, z: 9877 };
const COPPER_ORE = 436;
const CHEAP_PICKAXES = [1265, 1267, 1269];  // bronze, iron, steel
const NPC = { dondakan: /^Dondakan the Dwarf$/i, engineer: /^Dwarven Engineer$/i, khorvak: /^Khorvak/i, rolad: /^Rolad$/i, ferryman: /ferryman/i, avatar: /^Arzinian Avatar/i, scorpion: /^Scorpion$/i, nurmof: /^Nurmof$/i, nulodion: /^Nulodion$/i };
/** Hitpoints of food for the fight: a flame costs 5, the ring 1 to 3 each 25 ticks, and the avatar hits up to 8 through a miss of the prayer. */
const FIGHT_HEAL = 90;
const SHEETS = [1, 2, 3].map(n => componentId(`dwarf_rock_schematics:dwarf_rock_schematic_${n}`));
const SELECTED = [261, 262, 263];           // %if1 to %if3: the sheets that a press moves

const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-dwarfrock';
const q = await openQuest({ cap: 7000, eatAt: 45, burst: true });
const k = errandKit(q, 'DWARFROCK');
const { go, talk, shut } = k;
try {
    const held = (id: number): number => k.held(id) + (id === I.helmet && k.wearing(id) ? 1 : 0);
    const state = () => rockState(k.word(DWARFROCK_VARP));
    const step = (): RockStep => rockStep(state(), held);
    const at = () => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0 });
    const inside = () => q.lvl() === 0 && inRock(at());
    /** The bank of the river: 'tunnel' is the passage from Rellekka, 'out' the rest of the world. */
    const river = (): 'out' | 'tunnel' | 'south' | 'north' => {
        const { x, z } = at();
        return x < 2768 || x > 2900 || z < 10100 || z > 10190 ? 'out' : x < 2800 && z > 10140 ? 'tunnel' : z >= 10138 ? 'north' : 'south';
    };
    const packHeal = () => totalAvailableHeal(q.inv() as { id: number; count: number }[], q.food);
    const pickRate = () => bestPickaxe(id => held(id) + Number(k.wearing(id)));

    // The kit: everything that the quest uses is in one stop at Seers' Village, beside the landing of Camelot Teleport.
    let stops = 0;
    const keep = new Set<number>([...ROCK_QUEST_ITEMS, ...TELEPORT_RUNES, ...MINING_PICKAXES_DESC, ...q.food, I.coins, I.mould, I.hammer, I.ore, I.bar]);
    const shopping = () => state().stage < ROCK.givenBook;
    const lacks = (): string[] => {
        const s = state(), out: string[] = [], bankHas = (id: number) => (k.banked(id) ?? 1) > 0;
        if (ROCK_QUEST_ITEMS.some(id => !held(id) && (k.banked(id) ?? 0) > 0)) out.push('quest item');
        for (const [id, n] of rockRunes(s, held)) if (held(id) < n && bankHas(id)) out.push(`rune ${id}`);
        if (held(I.coins) < (shopping() ? 3_600 : 20) && bankHas(I.coins)) out.push('coins');
        if (!held(I.hammer) && !held(I.helmet) && s.stage < ROCK.defeated && bankHas(I.hammer)) out.push('hammer');
        if (pickRate() === undefined && s.stage < ROCK.defeated && MINING_PICKAXES_DESC.some(bankHas)) out.push('pickaxe');
        if (goldLeft(s, held) && ((k.banked(I.bar) ?? 0) || (k.banked(I.ore) ?? 0))) out.push('gold');
        if (s.stage < ROCK.defeated && packHeal() < FIGHT_HEAL / 2) out.push('food');
        if (s.stage < ROCK.defeated && q.inv().filter((i: any) => !keep.has(i.id) && i.id !== COPPER_ORE).length > 2) out.push('room');
        return out;
    };
    const supplies = async () => {
        const why = lacks();
        if (!why.length || stops >= 1 || river() !== 'out' || inside()) return;
        stops++;
        console.log(`DWARFROCK_STOP ${JSON.stringify({ why })}`);
        await k.bankStop('dwarfrock kit', keep, stock => {
            const s = state(), have = (id: number) => held(id) + stock(id), gold = goldLeft(s, held);
            const bars = Math.min(stock(I.bar), gold), ores = Math.min(stock(I.ore), gold - bars);
            const pick = pickRate() === undefined || pickaxeToBuy(held, 1e6) !== undefined ? bestPickaxe(have) : undefined;
            const meals = q.food.map(id => ({ id, heal: foodTotalHeal(id) ?? 0 })).filter(f => f.heal > 0);
            return [
                ...ROCK_QUEST_ITEMS.filter(id => !held(id) && stock(id)).map(id => [id, 1] as const),
                [I.coins, shopping() ? 4_000 : 100], [I.mould, s.stage < ROCK.firedBall ? 1 : 0], [I.hammer, held(I.helmet) ? 0 : 1],
                [I.bar, held(I.bar) + bars], [I.ore, held(I.ore) + ores], ...rockRunes(s, held), ...(pick === undefined ? [] : [[pick, 1] as const]),
                ...mealTakes(FIGHT_HEAL - packHeal(), 6, meals, stock).map(m => [m.id, held(m.id) + m.amount] as const),
            ];
        }, SEERS_BANK);
        // Every cast from here on is one of the script: the router must not spend its law runes on a shorter way.
        q.keepForQuest(new Map([[563, 99]]));
    };
    // These points last from the first trip to the end of the avatar, and the altar of Seers' Village stands beside the bank.
    let prayed = false;
    const pray = async () => {
        if (prayed || river() !== 'out' || state().stage >= ROCK.defeated) return;
        prayed = true;
        await shut();
        const problem = await prayBefore(q.s, await getWorld(), 'dwarfrock', new Map([[563, 99]]), { x: CAVE_MOUTH.x, z: CAVE_MOUTH.z, level: 0 });
        if (problem) console.log(`DWARFROCK_PRAY ${JSON.stringify({ problem })}`);
    };
    /** City Teleport. Without its runes the way out is the ferry south, which no router knows. From there and from the
     *  hills of Rellekka the way to Falador passes Seers' Village: the direct one goes over Death Plateau, where the house behind the stile can be shut. */
    const cityOr = async (label: string, comp: string, to: Spot) => {
        await k.teleportNear(label, comp, to);
        const { x, z } = at(), hills = river() !== 'out' || (x < 2880 && z > 3500 && z < 3800);
        if (q.near(to.x, to.z, 100) || (to === FALADOR && !hills)) return;
        if (river() === 'north') await ferry('south');
        await go(`${label} on foot`, { ...SEERS_BANK, tol: 6 });
    };
    const toCamelot = async () => { await cityOr('to Camelot', 'magic:camelot_teleport', CAMELOT); await supplies(); await pray(); };
    /** An account that arrives hurt, without food or prayer points, goes to the bank and the altar before the flight. */
    const fit = async () => {
        const points = q.st()?.prayers?.prayerPoints ?? 0, left = q.hp() + packHeal();
        if (inside() || (left >= 70 && points >= 20) || left >= 120 || stops >= 1 || !held(563)) return;
        console.log(`DWARFROCK_WEAK ${JSON.stringify({ hp: q.hp(), heal: packHeal(), points })}`);
        await toCamelot();
    };
    const toFalador = () => cityOr('to Falador', 'magic:falador_teleport', FALADOR);

    // The router walks to the tile above the river, in the Troll country, before it turns to the cave mouth beside Rellekka: 400 ticks a trip.
    const toRiver = async () => {
        await toCamelot();
        await go('cave mouth', { ...CAVE_MOUTH, tol: 3 });
        await k.useLoc('into the cave', CAVE_MOUTH, 1, () => river() !== 'out');
    };
    // No router knows the two ferries.
    const ferry = async (to: 'north' | 'south') => {
        const from = to === 'north' ? FERRY_SOUTH : FERRY_NORTH;
        await go(`ferry ${to}`, { ...from, tol: 3 });
        if (held(I.coins) < 2 && to === 'north') await q.fail(shopFailure('the ferry', held(I.coins), 20));
        await talk(`ferry ${to}`, NPC.ferryman, from, [/^Yes please\.$/i], () => river() === to, 40);
        await q.waitUntil(() => !q.dialogOpen(), 2);
    };
    const toNorth = async () => {
        if (river() === 'out') await toRiver();
        if (river() !== 'north') await ferry('north');
    };
    const toEngineer = async () => {
        if (river() === 'out') await toRiver();
        if (river() === 'north') await ferry('south');
        await go('engineer', { ...ENGINEER, tol: 3 });
    };

    /** Mine a rock of `ids` until `ok`. The chat of the being ends with the next click. */
    const mine = async (label: string, ids: readonly number[], ok: () => boolean, max = 400) => {
        const t0 = q.T(), rock = () => q.findLoc((l: any) => ids.includes(l.id) && l.reachable !== false && l.optionsWithIndex?.some((o: any) => /^mine$/i.test(o.text)));
        while (!ok() && q.T() - t0 < max) {
            await q.guard(label);
            // The page behind a rock comes with the ore.
            if (k.free() < 2) await room(2, 7);
            const r = rock();
            if (!r) { await q.waitTicks(1); continue; }
            const ore = q.inv().length;
            await q.opLoc(r, 1);
            await q.waitTicks(1);
            await q.waitUntil(() => ok() || q.inv().length !== ore || !q.findLoc((l: any) => l.id === r.id && l.x === r.x && l.z === r.z), 60);
        }
    };
    /** Slots for what comes: copper ore, the hammer and the cheap pickaxe that no step uses any more go first, then the food of the lowest
     *  value. No other goods of the account are dropped. A gift into a full pack falls on the ground, and the engineer gives none.
     *  `wish`: the slots to clear while there is copper ore. */
    const room = async (slots: number, wish = slots) => {
        const spare = (): { id: number; slot: number }[] => {
            const inv = q.inv() as { id: number; slot: number }[], best = pickRate();
            const junk = inv.filter(i => (i.id === I.hammer && held(I.helmet)) || (i.id !== best && CHEAP_PICKAXES.includes(i.id)));
            const food = inv.filter(i => q.food.includes(i.id)).sort((a, b) => (foodTotalHeal(a.id) ?? 0) - (foodTotalHeal(b.id) ?? 0));
            const ore = inv.filter(i => i.id === COPPER_ORE);
            return [...ore, ...[...junk, ...food].slice(0, Math.max(0, slots - k.free() - ore.length))];
        };
        if (k.free() >= slots) return;
        await shut();
        for (let i = 0; i < 12 && k.free() < slots; i++) {
            const drops = spare().slice(0, Math.min(5, Math.max(slots, wish) - k.free())), n = k.free();
            if (!drops.length) await q.fail(`no room for ${slots} items`);
            for (const d of drops) void q.s.direct({ type: 'dropItem', slot: d.slot, reason: 'SDK' });
            await q.waitUntil(() => k.free() >= Math.min(slots, n + drops.length), 3);
        }
        if (k.free() < slots) await q.fail(`no room for ${slots} items`);
    };
    const vein = async () => {
        if (!goldLeft(state(), held) || pickRate() === undefined) return;
        await go('gold vein', VEIN);
        const n = held(I.ore);
        await mine('vein beside the river', GOLD_ROCKS, () => held(I.ore) > n, 260);
    };
    const guildGold = async (left: number) => {
        if (goldLeft(state(), held) <= left || pickRate() === undefined || (q.s.sdk.getSkill('Mining')?.level ?? 0) < 60) return;
        await go('Mining Guild gold', GUILD_ROCKS);
        await mine('guild gold', GOLD_ROCKS, () => goldLeft(state(), held) <= left);
    };
    const smelt = async () => {
        if (!held(I.ore)) return;
        await toFalador();
        await go('furnace', FURNACE_STAND);
        while (held(I.ore)) {
            const n = held(I.bar);
            await k.itemOnLoc('smelt the gold', I.ore, FURNACE, () => held(I.bar) > n, 10);
        }
    };
    /** Gold for `bars` bars, from the Mining Guild when the trips to the rock have not given it. */
    const gold = async (bars: number) => {
        const short = () => held(I.bar) + held(I.ore) < bars;
        // A trip without a pickaxe gives no gold. Nurmof sells one, and no router leaves the north bank for him.
        if (short() && pickRate() === undefined) {
            await toFalador();
            await pickaxe();
            if (pickRate() === undefined) await q.fail(shopFailure('no pickaxe for the gold', held(I.coins), 50));
        }
        if (short()) await guildGold(0);
        if (short()) {
            await toNorth();
            if (!await goldTrips(short, () => held(I.ore), vein)) await q.fail('the vein beside the river gives no gold');
        }
        if (held(I.bar) < bars) await smelt();
    };
    const pickaxe = async () => {
        const buy = pickaxeToBuy(id => held(id) + Number(k.wearing(id)), held(I.coins));
        if (buy === undefined) return;
        await go('Nurmof', NURMOF);
        const old = MINING_PICKAXES_DESC.filter(id => held(id));
        await buyFromNpcShop(k.p, NPC.nurmof, [{ id: buy, pattern: { 1271: /^adamant pickaxe$/i, 1273: /^mithril pickaxe$/i, 1269: /^steel pickaxe$/i, 1267: /^iron pickaxe$/i, 1265: /^bronze pickaxe$/i }[buy]!, wantTotal: 1 }]);
        console.log(`DWARFROCK_PICKAXE ${JSON.stringify({ old, bought: held(buy) > 0 ? buy : null, coins: held(I.coins) })}`);
        await shut();
    };
    const mould = async () => {
        if (held(I.mould) || held(I.ball)) return;
        await go('Nulodion', { ...NULODION, tol: 3 });
        await buyFromNpcShop(k.p, NPC.nulodion, [{ id: I.mould, pattern: /^ammo mould$/i, wantTotal: 1 }]);
        if (!held(I.mould)) await q.fail(shopFailure('no ammo mould at Nulodion', held(I.coins), 20));
        await shut();
    };
    // Rolad shuts the page for three ticks while he searches his papers. A new click then starts the talk again.
    const rolad = (label: string, pats: RegExp[], ok: () => boolean) => talk(label, NPC.rolad, ROLAD, pats, ok, 60, true);
    const dondakan = async (label: string, pats: RegExp[], ok: () => boolean, max = 80, hold = false) => {
        await toNorth();
        await talk(label, NPC.dondakan, DONDAKAN, pats, ok, max, hold);
    };
    const FIRE = [/^Yes, I'm sure this will crack/i, /^So you want to\.\.\. fire me/i, /^I can't argue with that/i];
    const readBook = async () => {
        await k.itemOp('read the book', I.book, 1, () => (q.s.client as any)?.mainModalId !== -1);
        await q.waitUntil(() => state().stage !== ROCK.givenBook, 3);
    };
    const press = (name: string) => q.s.direct({ type: 'clickComponent', componentId: componentId(name), reason: 'SDK' });

    // Each tick sends up to five presses, then the sheets are read again.
    const assemble = async () => {
        const board = () => (q.s.client as any)?.mainModalId !== -1;
        await k.itemOp('lay out the schematics', I.base, 1, board, 5);
        await q.waitTicks(1);
        const sheet = (i: number) => sheetOf(i, (q.s.client as any).ifType(SHEETS[i]));
        let n = 0;
        for (const t0 = q.T(); !held(I.assembled) && q.T() - t0 < 60;) {
            const sheets = [0, 1, 2].map(sheet), row = schematicPresses(sheets, SELECTED.map(v => k.word(v) === 1));
            if (!n) console.log(`DWARFROCK_SHEETS ${JSON.stringify({ sheets, presses: row.length })}`);
            for (const b of row.slice(0, 5)) { void press(`dwarf_rock_schematics_control:${b}`); n++; }
            await q.waitTicks(row.length ? 2 : 1);
        }
        if (!held(I.assembled)) await q.fail('the schematics do not fit');
        await q.waitUntil(() => !board(), 8);
    };

    const helmetOn = async () => {
        await k.wear(I.helmet);
        if (!k.wearing(I.helmet)) await q.fail('the golden helmet is not on');
        await room(AVATAR_ORE);
    };
    let can: Awaited<ReturnType<typeof groundSteps>> | undefined;
    const avatar = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => NPC.avatar.test(n.name ?? '') && n.hp !== 0);
    const gone = () => state().stage >= ROCK.defeated || !inside();
    const fightInside = async () => {
        const t0 = q.T(), left = (label: string) => { console.log(`DWARFROCK_INSIDE ${JSON.stringify({ label, t: q.T() - t0, ore: held(I.ore), hp: q.hp(), heal: packHeal(), at: at() })}`); };
        can ??= await groundSteps();
        await shut();
        if (!avatar()) {
            await mine('gold inside the rock', GOLD_ROCKS, () => held(I.ore) >= AVATAR_ORE || gone(), 620);
            left('mined');
            const c = gone() ? undefined : chamberAt(can, at());
            if (c) {
                await q.walk('to the wall of flame', [{ ...c.stand, tol: 0 }]);
                await k.useLoc('through the flames', c.flame, 1, () => gone() || !chamberAt(can!, at()), 30);
                left('leapt');
            }
            const flame = () => q.findLoc((l: any) => CENTRE_FLAMES.includes(l.id) && l.reachable !== false);
            await q.step('call the being', () => { const f = flame(); return f ? q.opLoc(f, 2) : q.s.direct({ type: 'walkTo', x: 2376, z: 4960, running: true, reason: 'SDK' }); }, () => gone() || q.dialogOpen() || !!avatar(), 25, 4);
            await q.converse([], () => gone() || !!avatar(), 40);
        }
        const foe = avatar();
        if (!foe) return;
        await shut();
        await q.strengthStyle('avatar');
        const cover = q.protectPrayer(avatarPrayer(foe.name));
        try {
            let blow = -9;
            for (let i = 0; i < 400 && !gone(); i++) {
                await q.guard('avatar');
                const n = avatar();
                if (n && !q.engaged(n) && q.s.tick() - blow > 3) { blow = q.s.tick(); await q.attack(n); }
                await q.waitTicks(1);
            }
        } finally { cover.release(); }
        left(foe.name);
        await q.waitUntil(() => !inside(), 15);
        await q.waitTicks(2);
    };
    const scorpion = async () => {
        await go('scorpions', SCORPIONS);
        const foe = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => NPC.scorpion.test(n.name ?? '') && n.hp !== 0 && n.reachable !== false).sort((a: any, b: any) => a.distance - b.distance)[0];
        const found = () => !pagesLeft(held).scorpion;
        let target = -1, blow = -9;
        for (let i = 0; i < 400 && !found(); i++) {
            await q.guard('scorpion');
            const n = (q.st()?.nearbyNpcs ?? []).find((g: any) => g.index === target && g.hp !== 0) ?? foe();
            if (n && (n.index !== target || (!q.engaged(n) && q.s.tick() - blow > 3))) { target = n.index; blow = q.s.tick(); await shut(); await q.attack(n); }
            await q.waitTicks(1);
        }
    };

    const errands: Record<Exclude<RockStep, 'done'>, () => Promise<void>> = {
        offer: async () => {
            await toNorth();
            // A slow pickaxe leaves the vein to the later trips.
            if ([1275, 1271, 1273].includes(pickRate() ?? 0)) await vein();
            await dondakan('Dondakan offer', [/^Why are you firing a cannon/i, /^So why were you trying/i, /^Sounds interesting!/i], () => state().stage >= ROCK.toldOfRock, 120);
        },
        engineer: async () => { await toEngineer(); await talk('engineer', NPC.engineer, ENGINEER, [], () => state().stage >= ROCK.metEngineer); },
        scholar: async () => {
            await toFalador();
            await rolad('Rolad', [], () => state().stage >= ROCK.pages);
            await mould();
        },
        cart: async () => {
            await go('book cart', CART_STAND);
            for (let i = 0; i < 40 && pagesLeft(held).cart; i++) {
                const n = q.msgCount(/^You search the cart but find nothing/i);
                await q.opLoc(k.locOf(CART), 1);
                await q.waitUntil(() => q.msgCount(/^You search the cart but find nothing/i) > n || !pagesLeft(held).cart, 5);
            }
        },
        scorpion: async () => { await pickaxe(); await scorpion(); },
        rock: async () => {
            await pickaxe();
            // Any ore of the mine can hide the page, so the gold of the quest comes first when the guild is open.
            await go('copper rocks', SCORPIONS);
            await mine('page behind a rock', COPPER_ROCKS, () => !pagesLeft(held).rock);
        },
        'return pages': async () => {
            await guildGold(2);         // two more trips pass the vein beside the river before the helmet
            await rolad('Rolad pages', [/^Of course\.$/i], () => state().stage >= ROCK.givenBook);
            await mould();
        },
        read: readBook,
        'another book': () => rolad('another copy', [], () => held(I.book) > 0),
        tell: async () => {
            await toNorth();
            await vein();
            await dondakan('Dondakan book', [/^I'll be back later/i], () => state().stage >= ROCK.toldDondakan);
        },
        'cast ball': async () => {
            await toFalador();         // no router leaves the north bank for Nulodion
            await mould();
            await gold(1);
            await smelt();
            await go('furnace', FURNACE_STAND);
            await shut();
            await k.itemOnLoc('gold on the furnace', I.bar, FURNACE, () => q.dialogOpen(), 8);
            await q.converse([/^Yes\.$/i], () => held(I.ball) > 0, 20);
        },
        'fire ball': async () => {
            await toNorth();
            await vein();
            await go('Dondakan', { ...DONDAKAN, tol: 4 });
            await shut();
            await k.itemOnNpc('the golden ball', I.ball, NPC.dondakan, () => q.dialogOpen(), 12);
            await q.converse(FIRE, () => held(I.part1) > 0, 90);
        },
        'fire me': () => dondakan('Dondakan idea', FIRE, () => held(I.part1) > 0),
        'part 1': () => dondakan('Dondakan schematic', [], () => held(I.part1) > 0),
        'part 2': async () => { await toEngineer(); await talk('engineer schematic', NPC.engineer, ENGINEER, [], () => held(I.part2) > 0); },
        'ask schematics': async () => {
            await toFalador();
            await smelt();
            await rolad('Rolad schematics', [/^I'd better look for them/i], () => state().heard);
        },
        tear: async () => {
            await readBook();
            for (let i = 0; i < 2; i++) { await press('dwarf_rock_schematics_side:com_88'); await q.waitTicks(1); }
            await q.converse([/^Yes\.$/i], () => held(I.base) > 0, 15);
        },
        helmet: async () => {
            await gold(3);
            if (!held(I.hammer)) {
                await go('Falador store', FALADOR_STORE);
                await buyFromNpcShop(k.p, /^shop (keeper|assistant)$/i, [{ id: I.hammer, pattern: /^hammer$/i, wantTotal: 1 }]);
                await shut();
            }
            await go('anvil', ANVIL_STAND);
            await shut();
            await k.itemOnLoc('gold on the anvil', I.bar, ANVIL, () => q.dialogOpen(), 8);
            await q.converse([/^Golden helmet\.$/i, /^Yes\.$/i], () => held(I.helmet) > 0, 20);
        },
        'part 3': async () => { await toCamelot(); await talk('Khorvak', NPC.khorvak, KHORVAK, [/^No, I've had enough/i], () => held(I.part3) > 0, 90); },
        assemble,
        launch: async () => {
            await fit();
            await toNorth();
            await go('Dondakan', { ...DONDAKAN, tol: 4 });
            await helmetOn();
            await dondakan('fly', [/^You may fire when ready/i], () => q.lvl() >= 2 || inside() || state().stage >= ROCK.inside, 80, true);
            // The scene and the first words inside take about 150 ticks. The last page can be shut.
            await q.waitUntil(() => inside() && q.sawText(/about eight more minutes/i), 260);
        },
        inside: async () => {
            if (!inside()) {
                await fit();
                await toNorth();
                await go('Dondakan', { ...DONDAKAN, tol: 4 });
                await helmetOn();
                await dondakan('fly again', [/^Ready as I'll ever be/i], inside);
                await q.waitUntil(() => q.sawText(/about eight more minutes/i), 20);
            }
            await fightInside();
        },
        reward: async () => {
            await q.waitUntil(() => !inside(), 15);
            await room(1);
            await dondakan('Dondakan reward', [], () => state().stage >= ROCK.complete);
        },
    };

    if (k.word(DWARFROCK_VARP) === 0) await q.waitUntil(() => k.word(DWARFROCK_VARP) > 0, 1);
    const flags = questFlags(q.s.client) ?? [];
    const low = [...Object.entries(DWARFROCK_LEVELS).filter(([skill, level]) => (q.s.sdk.getSkill(skill)?.baseLevel ?? 0) < level).map(([skill, level]) => `${skill} ${level}`),
        ...DWARFROCK_QUESTS.filter(name => flags.length && !flags.some((f: any) => f.name === name && f.state === 'complete'))];
    if (step() !== 'done' && low.length) await q.fail(`Between a Rock needs ${low.join(', ')}`);
    console.log(`DWARFROCK_START ${JSON.stringify({ step: step(), ...state(), river: river(), gold: goldLeft(state(), held), lacks: lacks() })}`);
    if (!lacks().length) q.keepForQuest(new Map([[563, 99]]));
    await k.run(() => `${step()} ${state().stage}${state().heard ? '+' : ''} gold${goldLeft(state(), held)} ore${held(I.ore)}`, () => step() === 'done', async () => {
        const next = step() as Exclude<RockStep, 'done'>;
        // A pack full of other goods goes to the bank first.
        const bankDue = () => stops < 1 && lacks().includes('room');
        if (k.free() < 2 && bankDue() && river() === 'out') await toCamelot();
        if (!inside() && !bankDue()) await room(2);
        await errands[next]();
        q.milestone(next);
    });
    await shut();
    // No router leaves the north bank.
    if (river() === 'north') await cityOr('home', 'magic:camelot_teleport', CAMELOT);
    await q.end(state().stage >= ROCK.complete, `Between a Rock ${state().stage} pickaxe=${held(I.runePickaxe)}`);
} finally {
    if (prevQuestId === undefined) delete handoff.QUEST_SCRIPT_ID; else handoff.QUEST_SCRIPT_ID = prevQuestId;
    await q.dispose();
}
