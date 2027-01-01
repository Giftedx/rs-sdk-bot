// One enchanted amulet for melee: a gem, a gold bar, a ball of wool, a cosmic rune and the element runes. The stops are the
// Lumbridge sheep and wheel, the Al Kharid gold rocks, Dommik and the Al Kharid furnace. A stop with its item in stock is skipped.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { componentId } from '../../../core/src/logout';
import { readShopSeenFor, type ShopSeen } from '../../../core/src/shop-seen';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { WOOLLY_SHEEP } from '../../../core/src/gather';
import { offlineWaitMs } from '../../../core/src/wait-offline';
import { dismissDialogs } from './burst';
import { jewelleryMenu, jewelleryRecipes, PVP_JEWELLERY_PIPELINES } from './crafting';

export type AmuletWalk = (to: { x: number; z: number; level: number }, label: string) => Promise<void>;
export type MeleeAmulet = 'amulet_of_strength' | 'amulet_of_power';
export type FurnaceJewel = MeleeAmulet | 'games_necklace';

export const DOMMIK_SHOP = { x: 3322, z: 3193, level: 0 };
export const AL_KHARID_FURNACE = { x: 3274, z: 3186, level: 0 };
const AL_KHARID_GOLD = { x: 3294, z: 3287, level: 0 };
const LUMBRIDGE_SHEEP_PEN = { x: 3211, z: 3262, level: 0 } as const;
const LUMBRIDGE_SPIN_WHEEL = { x: 3209, z: 3213, level: 1 } as const;
const LUMBRIDGE_SOUTH_STAIRS = { x: 3206, z: 3209 } as const;
const GOLD_ROCK_IDS: readonly number[] = [2098, 2099];
export const GOLD_ORE = 444, GOLD_BAR = 2357, AMULET_MOULD = 1595, SHEARS = 1735, WOOL = 1737, BALL_OF_WOOL = 1759;
export const CHISEL = 1755, COSMIC_RUNE = 564, NECKLACE_MOULD = 1597;
export const RUBY = 1603;
/** Aemad sells balls of wool (adventurershop.inv), 60 tiles from the gem merchant (npc 570). */
export const AEMAD_SHOP = { x: 2613, z: 3293, level: 0 }, AEMAD_NPC = /^(aemad|kortan)$/i;
export const ARDOUGNE_GEM_MERCHANT = { x: 2669, z: 3303, level: 0 }, ARDOUGNE_GEM_MERCHANT_NPC = /^gem merchant$/i;
/** The merchant keeps 1 cut ruby (ardougne_east.inv ardougnegemstall). */
export const ARDOUGNE_RUBY_RESTOCK_TICKS = 60_000;
/** True when the last open of the merchant's shop showed no ruby within one restock: the walk would find it empty. */
export const ardougneRubyGone = (last: ShopSeen | undefined, now: number) =>
    Boolean(last && (last.items.find(i => i.id === RUBY)?.count ?? 0) < 1 && now - last.at < offlineWaitMs(ARDOUGNE_RUBY_RESTOCK_TICKS));
/** The last open of the merchant's shop on the world of the account (core/src/shop-seen.ts records each open by its title). */
export const lastArdougneRubyOpen = (account: string, base?: string): ShopSeen | undefined =>
    readShopSeenFor(account, 'ardougne-gem-stall', base).at(-1);
export const FAMILY_CREST_EARTH_RESERVE = 15;
const LEGENDS_COSMIC_RESERVE = 3;
const RC_DUELING_COSMIC_RESERVE = 1;

/** magic_spells.dbrow: enchant level 1 takes 1 water rune, level 3 takes 5 fire runes, level 4 takes 10 earth runes. Each takes
 *  one cosmic rune. */
const ENCHANT = {
    amulet_of_strength: { spell: 'magic:enchant_lvl3', rune: 554, runes: 5 },
    amulet_of_power: { spell: 'magic:enchant_lvl4', rune: 557, runes: 10 },
} as const;

/** A sapphire necklace takes no ball of wool, so its moulded item is the one that the spell takes. */
const GAMES_NECKLACE = { spell: 'magic:enchant_lvl1', rune: 555, runes: 1, gem: 1607, uncut: 1623, moulded: 1656, strung: 1656, product: 3853,
    recipe: 'sapphire_necklace', craftLevel: 20, magicLevel: 7 } as const;

export function amuletSpec(kind: FurnaceJewel) {
    if (kind === 'games_necklace') return GAMES_NECKLACE;
    const p = PVP_JEWELLERY_PIPELINES[kind];
    return { ...ENCHANT[kind], gem: p.cutGem, uncut: p.uncutGem, moulded: p.mouldedItem, strung: p.enchantTargetId, product: p.productId,
        recipe: p.jewelleryRecipe, craftLevel: p.craftLevel, magicLevel: p.magicLevel };
}

/** Make 1 on the gem's slot of crafting_jewelry:amulets_inv or necklaces_inv (jewellery.rs2:152-154). */
export function amuletMenu(kind: FurnaceJewel) {
    const recipe = jewelleryRecipes().find(r => r.name === amuletSpec(kind).recipe);
    if (!recipe) throw Error(`no ${amuletSpec(kind).recipe} jewellery recipe`);
    return jewelleryMenu(recipe, {}, true);
}

const inv = (s: Session) => s.sdk.getInventory();
const held = (s: Session, id: number) => countById(inv(s), id);
const clearDialogs = (s: Session, deadlineTick: number) => dismissDialogs(s, () => s.tick() >= deadlineTick, 64, { waitForClose: true });

export interface AmuletPlan {
    craft: boolean;
    goldBarsToWithdraw: number;
    goldOresToMine: number;
    needAmuletMould: boolean;
    needShearWool: boolean;
    reason: string;
}

/**
 * Whether the bank pays for one amulet and still leaves the items that later rows need: a gem of this kind, 3 cosmic runes
 * and 2 gold bars for Legends, 1 gold bar for Watch Tower, 15 earth runes for Family Crest and the Ring of Dueling cosmic.
 */
export function planAmulet(kind: MeleeAmulet, o: {
    needGoldRing: boolean;
    /** Amulets in stock that are at least as good. */
    ownedAsGood: number;
    craftingLevel: number;
    magicLevel: number;
    runecraftLevel: number;
    /** Gems of this kind, cut or uncut. */
    gems: number;
    cosmics: number;
    /** Fire runes for strength, earth runes for power. */
    runes: number;
    goldBars: number;
    amuletMoulds: number;
    ballsOfWool: number;
    shears: number;
    hasPickaxe: boolean;
    legendsDone: boolean;
    watchtowerDone: boolean;
    familyCrestDone: boolean;
}): AmuletPlan {
    const spec = amuletSpec(kind);
    const skip = (reason: string): AmuletPlan => {
        const ringBars = o.needGoldRing ? Math.min(1, o.goldBars) : 0;
        const ringOres = o.needGoldRing && ringBars === 0 ? 1 : 0;
        return { craft: false, goldBarsToWithdraw: ringBars, goldOresToMine: ringOres, needAmuletMould: false, needShearWool: false, reason };
    };
    if (o.ownedAsGood > 0) return skip('already-owned');
    if (o.craftingLevel < spec.craftLevel || o.magicLevel < spec.magicLevel) return skip('level');
    const needGems = 1 + (o.legendsDone ? 0 : 1);
    if (o.gems < needGems) return skip('gems');
    const needCosmics = 1 + (o.legendsDone ? 0 : LEGENDS_COSMIC_RESERVE) + (o.runecraftLevel >= 99 ? 0 : RC_DUELING_COSMIC_RESERVE);
    if (o.cosmics < needCosmics) return skip('cosmics');
    const needRunes = spec.runes + (kind === 'amulet_of_strength' || o.familyCrestDone ? 0 : FAMILY_CREST_EARTH_RESERVE);
    if (o.runes < needRunes) return skip('runes');
    if (o.ballsOfWool < 1 && o.shears < 1) return skip('wool-or-shears');
    const barsNeeded = (o.needGoldRing ? 1 : 0) + 1;
    const downstreamBars = (o.watchtowerDone ? 0 : 1) + (o.legendsDone ? 0 : 2);
    const spareBars = Math.max(0, o.goldBars - downstreamBars);
    const fromBank = Math.min(barsNeeded, spareBars);
    const toMine = barsNeeded - fromBank;
    if (toMine > 0 && !o.hasPickaxe) return skip('no-pickaxe');
    return {
        craft: true,
        goldBarsToWithdraw: fromBank,
        goldOresToMine: toMine,
        needAmuletMould: o.amuletMoulds < 1,
        needShearWool: o.ballsOfWool < 1,
        reason: 'ok',
    };
}

export async function openShopNpc(s: Session, npcRe: RegExp, what: string) {
    for (let i = 0; i < 6 && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.findNearbyNpc(npcRe);
        if (!npc) {
            await waitTicks(s, 1);
            continue;
        }
        const op = npc.optionsWithIndex?.find(o => /trade/i.test(o.text))?.opIndex ?? 2;
        await s.sdk.sendInteractNpc(npc.index, op);
        await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 8 });
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error(`${what} shop did not open`);
}

export async function buyFromDommik(s: Session, items: readonly { id: number; label: string }[]) {
    if (items.length === 0) return;
    await openShopNpc(s, /^dommik$/i, items.map(i => i.label).join(' + '));
    for (const req of items) {
        if (held(s, req.id) > 0) continue;
        const item = s.sdk.getState()?.shop?.shopItems?.find((i: any) => i.id === req.id && i.count > 0);
        if (!item) throw Error(`${req.label} out of stock`);
        const before = held(s, req.id);
        const r = await s.bot.buyFromShop(item, 1);
        if (!r.success) throw Error(`${req.label} buy refused: ${r.message}`);
        await waitUntil(s, () => held(s, req.id) >= before + 1, { timeoutTicks: 6 });
    }
    await s.bot.closeInterface();
}

export async function climbLumbridgeSouthStairs(s: Session, to: AmuletWalk, targetLevel: 0 | 1) {
    const fromLevel = targetLevel === 1 ? 0 : 1;
    if (s.sdk.getState()?.player?.level !== fromLevel) return;
    const optionRe = targetLevel === 1 ? /^climb-up$/i : /^climb-down$/i;
    const tryClimb = async () => {
        const stairs = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => /staircase/i.test(l.name ?? '') && l.distance <= 8)
            .sort((a, b) => a.distance - b.distance)[0];
        const op = stairs?.optionsWithIndex?.find(o => optionRe.test(o.text))?.opIndex;
        if (!stairs || op === undefined) return false;
        const r = await s.sdk.sendInteractLoc(stairs.x, stairs.z, stairs.id, op);
        return r.success && await waitUntil(s, () => s.sdk.getState()?.player?.level === targetLevel, { timeoutTicks: Math.max(8, stairs.distance + 4) });
    };
    if (await tryClimb()) return;
    await to({ ...LUMBRIDGE_SOUTH_STAIRS, level: fromLevel }, 'Lumbridge south stairs');
    if (await tryClimb()) return;
    await to({ ...LUMBRIDGE_SOUTH_STAIRS, level: targetLevel }, 'Lumbridge south stairs fallback');
}

/** Shears one sheep at Lumbridge and spins the wool upstairs in the castle. */
export async function spinOneWool(s: Session, to: AmuletWalk, deadlineTick: number) {
    if (held(s, BALL_OF_WOOL) > 0) return;
    if (held(s, WOOL) === 0) {
        await to(LUMBRIDGE_SHEEP_PEN, 'Lumbridge sheep pen');
        for (let attempt = 0; attempt < 15 && held(s, WOOL) === 0 && s.tick() < deadlineTick; attempt++) {
            await clearDialogs(s, deadlineTick);
            const shears = inv(s).find(i => i.id === SHEARS);
            if (!shears) throw Error('missing shears for the amulet');
            const sheep = (s.sdk.getState()?.nearbyNpcs ?? [])
                .filter(n => WOOLLY_SHEEP.includes(n.id) && n.reachable !== false)
                .sort((a, b) => a.distance - b.distance)[0]
                ?? (s.sdk.getState()?.nearbyNpcs ?? [])
                    .filter(n => WOOLLY_SHEEP.includes(n.id))
                    .sort((a, b) => a.distance - b.distance)[0];
            if (!sheep) {
                await waitTicks(s, 2);
                continue;
            }
            const msgTick = s.sdk.getState()?.gameMessages?.at(-1)?.tick ?? -1;
            await s.sdk.sendUseItemOnNpc(shears.slot, sheep.index);
            await waitUntil(
                s,
                st => held(s, WOOL) > 0 || (st.gameMessages ?? []).some((m: { tick: number; text: string }) => m.tick > msgTick && /get away|already been shorn/i.test(m.text)),
                { timeoutTicks: 10 },
            );
        }
        if (held(s, WOOL) === 0) throw Error('failed to shear sheep for the amulet');
        await clearDialogs(s, deadlineTick);
    }
    await climbLumbridgeSouthStairs(s, to, 1);
    // m50_50.jm2:8507: closed door 1536 at (3207,3214,1) gates the spinning wheel room (2644 at 3209,3212,1).
    const openSpinRoomDoor = async () => {
        const door = (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => /door/i.test(l.name ?? '') && l.x >= 3207 && l.x <= 3209 && l.z >= 3212 && l.z <= 3215 && l.optionsWithIndex?.some(o => /^open$/i.test(o.text)))
            .sort((a, b) => a.distance - b.distance)[0];
        const op = door?.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex;
        if (!door || op === undefined) return false;
        await s.sdk.sendInteractLoc(door.x, door.z, door.id, op);
        await waitUntil(
            s,
            () => !(s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === door.x && l.z === door.z && l.id === door.id && l.optionsWithIndex?.some(o => /^open$/i.test(o.text))),
            { timeoutTicks: 10 },
        );
        return true;
    };
    await openSpinRoomDoor();
    const wheel0 = s.sdk.findNearbyLoc(/^spinning wheel$/i);
    if (!wheel0 || wheel0.reachable !== true) {
        await to(LUMBRIDGE_SPIN_WHEEL, 'Lumbridge spinning wheel');
        if (s.sdk.findNearbyLoc(/^spinning wheel$/i)?.reachable !== true) await openSpinRoomDoor();
    }
    for (let attempt = 0; attempt < 5 && held(s, BALL_OF_WOOL) === 0 && s.tick() < deadlineTick; attempt++) {
        const wool = inv(s).find(i => i.id === WOOL);
        const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
        if (!wool || !wheel) break;
        if (wheel.reachable !== true) await openSpinRoomDoor();
        await s.sdk.sendUseItemOnLoc(wool.slot, wheel.x, wheel.z, wheel.id);
        await waitUntil(s, () => held(s, BALL_OF_WOOL) > 0, { timeoutTicks: 10 });
    }
    if (held(s, BALL_OF_WOOL) === 0) throw Error('failed to spin ball of wool for the amulet');
    // spinning.rs2:138 ends @craft_spinning with p_delay(2).
    await waitTicks(s, 2);
    await waitUntil(s, st => !st.player?.delayed, { timeoutTicks: 3 });
    await openSpinRoomDoor();
    await climbLumbridgeSouthStairs(s, to, 0);
}

export async function mineGoldOre(s: Session, to: AmuletWalk, oresNeeded: number, deadlineTick: number) {
    if (held(s, GOLD_ORE) < oresNeeded) {
        await to(AL_KHARID_GOLD, 'Al Kharid gold rock');
        for (let i = 0; i < 20 && held(s, GOLD_ORE) < oresNeeded && s.tick() < deadlineTick; i++) {
            const beforeOre = held(s, GOLD_ORE);
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => GOLD_ROCK_IDS.includes(l.id) && (l.optionsWithIndex ?? []).some(o => /^mine$/i.test(o.text)))
                .sort((a, b) => Math.max(Math.abs(a.x - AL_KHARID_GOLD.x), Math.abs(a.z - AL_KHARID_GOLD.z)) - Math.max(Math.abs(b.x - AL_KHARID_GOLD.x), Math.abs(b.z - AL_KHARID_GOLD.z)))[0];
            if (rock) await s.bot.interactLoc(rock, 1);
            await waitUntil(s, () => held(s, GOLD_ORE) > beforeOre, { timeoutTicks: 10 });
        }
    }

}

/** Smelts the gold ore in the pack. The player stands at the Al Kharid furnace. */
export async function smeltGoldOre(s: Session, deadlineTick: number) {
    for (let i = 0; i < 4 && held(s, GOLD_ORE) > 0 && s.tick() < deadlineTick; i++) {
        const ore = inv(s).find(x => x.id === GOLD_ORE);
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!ore || !furnace) throw Error('Al Kharid furnace not found');
        const beforeBars = held(s, GOLD_BAR);
        await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => held(s, GOLD_BAR) > beforeBars, { timeoutTicks: 10 });
    }
}

/** Uses pack item `a` on `b` and waits for `made`. It does nothing when one of the two is missing or `made` is in the pack. */
export async function joinItems(s: Session, a: number, b: number, made: number): Promise<boolean> {
    const x = inv(s).find(i => i.id === a), y = inv(s).find(i => i.id === b);
    if (!x || !y || held(s, made) > 0) return held(s, made) > 0;
    await s.sdk.sendUseItemOnItem(x.slot, y.slot);
    return waitUntil(s, () => held(s, made) > 0, { timeoutTicks: 8 });
}

/** Moulds, strings and enchants one amulet at the furnace in view. The pack holds the gold bar, gem, mould, wool and runes.
 *  A games necklace needs no wool. */
export async function makeAmuletAtFurnace(s: Session, kind: FurnaceJewel, deadlineTick: number): Promise<boolean> {
    const spec = amuletSpec(kind);
    if (held(s, spec.gem) === 0) await joinItems(s, CHISEL, spec.uncut, spec.gem);
    if (held(s, spec.moulded) === 0 && held(s, spec.strung) === 0 && held(s, spec.gem) > 0) {
        const bar = inv(s).find(i => i.id === GOLD_BAR);
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!bar || !furnace) throw Error('no gold bar or furnace for the amulet');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
        const menu = amuletMenu(kind);
        await s.sdk.sendClickComponentWithOption(componentId(menu.component), menu.option!, menu.slot!);
        await waitUntil(s, () => held(s, spec.moulded) > 0, { timeoutTicks: 8 });
    }
    await joinItems(s, spec.moulded, BALL_OF_WOOL, spec.strung);
    for (let attempt = 0; attempt < 3 && held(s, spec.product) === 0 && s.tick() < deadlineTick; attempt++) {
        if (held(s, COSMIC_RUNE) < 1 || held(s, spec.rune) < spec.runes) break;
        await clearDialogs(s, deadlineTick);
        const strung = inv(s).find(i => i.id === spec.strung);
        if (!strung) break;
        await s.direct({ type: 'spellOnItem', slot: strung.slot, spellComponent: componentId(spec.spell), reason: 'SDK' });
        await waitUntil(s, () => held(s, spec.product) > 0, { timeoutTicks: 6 });
    }
    if (held(s, spec.product) === 0) return false;
    // enchant.rs2:41-53 ends @magic_spell_enchant with p_delay(1) after inv_setslot.
    await waitTicks(s, 1);
    await waitUntil(s, st => !st.player?.delayed, { timeoutTicks: 2 });
    return true;
}

/** The whole trip from a pack that holds the planned stock. True when the amulet is in the pack. */
export async function runAmuletTrip(s: Session, kind: MeleeAmulet, to: AmuletWalk, deadlineTick: number): Promise<boolean> {
    if (held(s, BALL_OF_WOOL) === 0) await spinOneWool(s, to, deadlineTick);
    if (held(s, GOLD_BAR) === 0) await mineGoldOre(s, to, 1, deadlineTick);
    if (held(s, AMULET_MOULD) === 0) {
        await to(DOMMIK_SHOP, 'Dommik crafting shop');
        await buyFromDommik(s, [{ id: AMULET_MOULD, label: 'amulet mould' }]);
    }
    await to(AL_KHARID_FURNACE, 'Al Kharid furnace');
    await smeltGoldOre(s, deadlineTick);
    return makeAmuletAtFurnace(s, kind, deadlineTick);
}
