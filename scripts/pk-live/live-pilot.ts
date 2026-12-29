// Live PK run for one account: stage its best kit from the nearest bank, walk to Edgeville, hunt with the roamer
// (radar, cut-off, freeze, pk.ts tribrid fight, value loot, Edgeville banking), leave.
// usage: DEMO_OK=1 STANDING=1 bun scripts/pk-live/live-pilot.ts <account> [minutes=10] [maxWild=30]
// Stop: touch .practice/stop-<account> (or .practice/stop-pk-hunt for every PK run).
import { existsSync } from 'node:fs';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { goTo } from '../../packages/core/src/walk';
import { waitUntil } from '../../packages/core/src/ticks';
import { GOD_LOADOUTS, godCapeStaffConflict, type GodLoadoutSpec } from '../../packages/planner/src/pk-kits';
import { huntOnce, restockPlan } from '../../packages/workers/src/pvp/roam';
import {
    EDGEVILLE_BANK_TILE, escapeStep, hasVarrockTeleport, restockMarket, wearGlory, wildLevel,
} from '../../packages/workers/src/pvp/wild-rules';
import { countWhere } from '../../packages/core/src/inventory-count';

// Best first. Attack level each needs (content levelrequire); dragon weapons also need Lost City. The dragon scimitar is
// left out: it needs Monkey Madness (tier60.rs2), and this list checks no quest.
export const MELEE: [RegExp, number][] = [
    [/^dragon dagger(\(p\+*\))?$/i, 60], [/^dragon (longsword|mace)$/i, 60], [/^rune scimitar$/i, 40],
    [/^rune (longsword|sword|mace|battleaxe)$/i, 40], [/^adamant scimitar$/i, 30], [/^adamant (longsword|sword|mace)$/i, 30],
    [/^mithril scimitar$/i, 20], [/^black scimitar$/i, 10], [/^steel scimitar$/i, 5],
];
export const BOWS: [RegExp, number][] = [
    [/^magic shortbow$/i, 50], [/^yew shortbow$/i, 40], [/^maple shortbow$/i, 30], [/^willow shortbow$/i, 20],
    [/^oak shortbow$/i, 5], [/^shortbow$/i, 1],
];
export const ARROWS: [RegExp, number][] = [
    [/^rune arrow$/i, 40], [/^adamant arrow$/i, 30], [/^mithril arrow$/i, 20], [/^steel arrow$/i, 5],
    [/^iron arrow$/i, 1], [/^bronze arrow$/i, 1],
];
export const FOOD = [/^shark$/i, /^swordfish$/i, /^lobster$/i, /^tuna$/i, /^salmon$/i, /^trout$/i];
export const RUNES = /^(air|fire|earth|water|mind|chaos|death|blood|nature|law) rune$/i;
// Escape and prayer supplies: the best-charged glory, prayer potions (4 dose first), super restores.
export const GLORY = [/^amulet of glory\(4\)$/i, /^amulet of glory\(3\)$/i, /^amulet of glory\(2\)$/i, /^amulet of glory\(1\)$/i];
export const POTIONS = [/^prayer potion\(4\)$/i, /^prayer potion\(3\)$/i, /^super restore\(4\)$/i, /^prayer potion\(2\)$/i];
export const STAFF = /^(staff of fire|fire battlestaff|mystic fire staff)$/i;
// Antipoison(1-4) and Superantipoison(1-4). The restock buys the super one (item 2448, knowledge/items.json).
export const ANTIPOISON = /^(super)?antipoison\([1-4]\)$/i;

// Best armour per slot by Defence level (content levelrequire). The server refuses a quest item the account lacks
// (rune platebody needs Dragon Slayer); the next tier is tried then.
const tiers = (kind: string): [RegExp, number][] => [['rune', 40], ['adamant', 30], ['mithril', 20], ['black', 10], ['steel', 5], ['iron', 1], ['bronze', 1]]
    .map(([metal, need]) => [new RegExp(`^${metal} ${kind}$`, 'i'), need as number]);
// riskDsq: wear the dragon sq shield (Defence 60, Legends' Quest; shields.obj [dragon_sq_shield]) in the shield slot.
export const buildArmourTiers = (riskDsq = false): [RegExp, number][][] => {
    const slots: [RegExp, number][][] = [
        tiers('full helm'), [...tiers('platebody'), ...tiers('chainbody')].sort((a, b) => b[1] - a[1]),
        [...tiers('platelegs'), ...tiers('plateskirt')].sort((a, b) => b[1] - a[1]), [...tiers('kiteshield'), ...tiers('sq shield')].sort((a, b) => b[1] - a[1]),
    ];
    if (riskDsq) slots[3]!.unshift([/^dragon sq shield$/i, 60]);
    return slots;
};

export type PilotItem = { id: number; name: string; count: number; slot?: number };
export type PilotGodSelection = {
    spec: GodLoadoutSpec;
    capeRe: RegExp;
    staffRe: RegExp;
    chargeEligible: boolean;
    maxCasts: number;
};

const matchesGodPiece = (item: Pick<PilotItem, 'id' | 'name'>, id: number, debugName: string) =>
    item.id === id || item.name.toLowerCase() === debugName.replace(/_/g, ' ');

// Select a matching Mage Arena god staff + cape pair (never conflicting per god_gear.rs2) when Magic 60+ and runes suffice.
export function detectGodGearForPilot(items: readonly PilotItem[], magicLevel: number): PilotGodSelection | null {
    if (magicLevel < 60) return null;
    const countRune = (re: RegExp) => countWhere(items, i => re.test(i.name));
    const blood = countRune(/^blood rune$/i), fire = countRune(/^fire rune$/i), air = countRune(/^air rune$/i);
    for (const spec of Object.values(GOD_LOADOUTS)) {
        const hasStaff = items.some(i => matchesGodPiece(i, spec.staffId, spec.staff));
        const hasCape = items.some(i => matchesGodPiece(i, spec.capeId, spec.cape));
        if (!hasStaff || !hasCape) continue;
        const maxCasts = Math.min(
            Math.floor(blood / spec.runes.blood),
            Math.floor(fire / spec.runes.fire),
            Math.floor(air / spec.runes.air),
        );
        if (maxCasts < 5) continue;
        const chargeEligible = magicLevel >= 80 && blood >= spec.runes.blood * 5 + 3 && fire >= spec.runes.fire * 5 + 3 && air >= spec.runes.air * 5 + 3;
        return {
            spec,
            capeRe: new RegExp(`^${spec.cape.replace(/_/g, ' ')}$`, 'i'),
            staffRe: new RegExp(`^${spec.staff.replace(/_/g, ' ')}$`, 'i'),
            chargeEligible,
            maxCasts,
        };
    }
    return null;
}

// Compute restockPlan parameters including glory, prayer potions, super pots, and antipoison.
export function buildPilotRestockInput(
    stock: readonly PilotItem[],
    worn: readonly Pick<PilotItem, 'id' | 'name'>[],
    skills: { magic: number; ranged: number; defence: number; attack?: number },
    poisoned = false,
) {
    const held = (re: RegExp) => countWhere(stock, i => re.test(i.name));
    const hasGlory = GLORY.some(re => stock.some(i => re.test(i.name)) || worn.some(i => re.test(i.name)));
    // Potions, not stacks: a bank holds the potions of one kind in one row with a count.
    const prayerPots = POTIONS.reduce((n, re) => n + held(re), 0);
    const hasAntipoison = held(ANTIPOISON) > 0;
    return {
        law: hasGlory ? 99 : held(/^law rune$/i),
        nature: held(/^nature rune$/i),
        water: held(/^water rune$/i),
        coins: held(/^coins$/i),
        magic: skills.magic,
        food: FOOD.reduce((n, re) => n + held(re), 0),
        sharks: held(/^shark$/i),
        ranged: skills.ranged,
        defence: skills.defence,
        magicShortbow: held(/^magic shortbow$/i) + worn.filter(i => /^magic shortbow$/i.test(i.name)).length > 0,
        runeBody: held(/^rune (platebody|chainbody)$/i) + worn.filter(i => /^rune (platebody|chainbody)$/i.test(i.name)).length > 0,
        glory: hasGlory,
        prayerPots,
        // Staging withdraws no boost potion, and three sharks beat three boosts in a one-on-one
        // (research/pvp-fight-loop.md, Food, boosts and the freeze runes), so buy none.
        superPots: false,
        antipoison: poisoned || !hasAntipoison,
    };
}

// Verify either a charged amulet of glory (<30 wild) or full Varrock Teleport runes (Magic 25+, 1 law, 3 air/staff, 1 fire/staff).
export function assessPilotEscapePreflight(input: {
    magicLevel: number;
    inventory: readonly { name: string; count: number }[];
    equipment: readonly { name: string }[];
}): { ok: boolean; glory: boolean; teleport: boolean } {
    const glory = GLORY.some(re => input.inventory.some(i => re.test(i.name)) || input.equipment.some(i => re.test(i.name)));
    const teleport = hasVarrockTeleport(input.magicLevel, input.inventory, input.equipment);
    return { ok: glory || teleport, glory, teleport };
}

export function selectLivePilotLoadout(input: {
    skills: { attack: number; ranged: number; magic: number; defence: number };
    bank: readonly PilotItem[];
    worn: readonly PilotItem[];
    riskDsq?: boolean;
}) {
    const { skills, bank, worn, riskDsq = false } = input;
    const best = (list: [RegExp, number][], lvl: number) => list.find(([re, need]) => lvl >= need && bank.some(b => re.test(b.name)))?.[0];
    const rank = (name: string | undefined) => name === undefined ? MELEE.length : MELEE.findIndex(([re, need]) => skills.attack >= need && re.test(name));
    const wornWeapon = worn.find(i => i.slot === 3)?.name;
    const wornRank = rank(wornWeapon) < 0 ? MELEE.length : rank(wornWeapon);
    const bankMelee = best(MELEE, skills.attack);
    const bankRank = bankMelee ? MELEE.findIndex(([re]) => re === bankMelee) : MELEE.length;
    const keepWorn = wornRank < MELEE.length && wornRank <= bankRank;
    const melee = keepWorn ? MELEE[wornRank]![0] : bankMelee;
    const bow = best(BOWS, skills.ranged);
    const arrows = bow ? best(ARROWS, skills.ranged) : undefined;
    const godGear = detectGodGearForPilot([...bank, ...worn], skills.magic);
    const staffRe = godGear ? godGear.staffRe : (skills.magic >= 35 && bank.some(b => STAFF.test(b.name)) ? STAFF : undefined);
    const armourTiers = buildArmourTiers(riskDsq);
    const conflict = godCapeStaffConflict([...bank.map(i => i.id), ...worn.map(i => i.id)]);
    return { melee, keepWorn, bow, arrows, mage: skills.magic >= 35, godGear, staffRe, armourTiers, conflict };
}

export async function runLivePilot(name: string, minutes = '10', maxWild = '30'): Promise<number> {
    const stopped = () => existsSync('.practice/stop-' + name) || existsSync('.practice/stop-pk-hunt');
    if (stopped()) throw Error('PK stop file present');

    const s = await openBot(name);
    const log = (e: object) => console.log('PK_EVENT ' + JSON.stringify({ t: s.tick(), ...e }));
    const inv = () => s.sdk.getInventory();
    const worn = () => s.sdk.getEquipment();
    const level = (n: string) => s.sdk.getSkill(n)?.baseLevel ?? 1;
    let ok = false, failure: string | undefined, result: unknown;
    try {
        const p = s.sdk.getState()!.player!;
        log({ e: 'start', at: [p.worldX, p.worldZ], hp: p.hp, combat: p.combatLevel, worn: worn().map(i => i.name), carried: inv().map(i => i.name + 'x' + i.count) });
        const openBankHere = async () => (await s.bot.openBank()).success && await waitUntil(s, () => !!s.bankObservation?.(), { timeoutTicks: 20 });
        if (!(await openBankHere())) {
            const r = await goTo(s, await getWorld(), { ...EDGEVILLE_BANK_TILE, level: 0 }, accountOf(s), { legTimeoutTicks: 150, planBudgetMs: 180_000 });
            log({ e: 'bank-walk', ok: r.ok, at: [s.sdk.getState()?.player?.worldX, s.sdk.getState()?.player?.worldZ] });
            if (!(await openBankHere())) throw Error('bank did not open');
        }
        const hpNow = () => s.sdk.getState()?.player?.hp ?? 0, hpMax = () => s.sdk.getState()?.player?.maxHp ?? 99;
        const edible = () => inv().filter(i => FOOD.some(re => re.test(i.name)));
        let poisoned = false;
        {
            const bankItems = () => s.bankObservation?.()?.items ?? [];
            if (hpNow() < hpMax() * 0.9) {
                for (const re of FOOD) {
                    const want = 8 - edible().length;
                    if (want <= 0) break;
                    if (bankItems().some(b => re.test(b.name))) { await s.bot.withdrawItem(re, want); await s.sdk.waitForTicks(1); }
                }
            }
            if (bankItems().some(b => ANTIPOISON.test(b.name)) && !inv().some(i => ANTIPOISON.test(i.name))) await s.bot.withdrawItem(ANTIPOISON, 1);
            await s.bot.closeBank();
            for (let i = 0; i < 20 && hpNow() < hpMax() * 0.9 && edible().length; i++) { await s.bot.eatFood(edible()[0]!); await s.sdk.waitForTicks(2); }
            const before = hpNow();
            await s.sdk.waitForTicks(15);
            if (hpNow() < before) {
                const potion = inv().find(i => ANTIPOISON.test(i.name));
                if (potion) {
                    const op = potion.optionsWithIndex?.find((o: any) => /^drink$/i.test(o.text));
                    await s.sdk.sendUseItem(potion.slot, op?.opIndex ?? 1);
                    await s.sdk.waitForTicks(3);
                    log({ e: 'antipoison', hp: hpNow() });
                } else poisoned = true;
            }
            log({ e: 'healed', hp: hpNow(), max: hpMax(), poisoned });
            if (!(await openBankHere())) throw Error('bank did not reopen after healing');
        }
        if (!poisoned) {
            const all: PilotItem[] = [...(s.bankObservation?.()?.items ?? []), ...inv()];
            // The limits of a buy come from the market cache (at most 30 minutes old). With no fresh cache the plan has no GE step.
            const { market, at: marketAt } = restockMarket();
            log({ e: 'restock-market', quotes: Object.keys(market).length, at: marketAt, ...(marketAt === null ? { gap: 'market cache missing or older than 30 minutes: no GE step' } : {}) });
            const plan = restockPlan(buildPilotRestockInput(
                all, worn(),
                { magic: level('Magic'), ranged: level('Ranged'), defence: level('Defence'), attack: level('Attack') },
                poisoned,
            ), market);
            if (plan.length && process.env.PK_NO_RESTOCK !== '1') {
                log({ e: 'restock', plan });
                await s.bot.closeBank();
                const out = await settle([s], true, 'restock: ' + JSON.stringify(plan));
                const steps: { step: unknown; code: number | null }[] = [];
                for (const step of plan) {
                    const [cmd, env] = step.kind === 'ge'
                        ? [['scripts/aio-market.ts', name, 'ge-buy'], { ITEM_ID: String(step.item), QUANTITY: String(step.quantity), LIMIT_PRICE: String(step.limit),
                            CASH_RESERVE: '1000', EXPECTED_OWNED: String(step.owned), ORDER_KEY: `${name.toLowerCase()}-pk-${step.item}-${Date.now()}` }]
                        : [['scripts/aio-market.ts', name, 'shop-buy', step.profile, '3000'], { MAX_SPEND: String(step.maxSpend), COIN_RESERVE: '1000', NO_BUY_TICKS: '25' }];
                    const child = Bun.spawn([process.execPath, ...cmd], { env: { ...process.env, ...env }, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
                    const code = await child.exited;
                    steps.push({ step, code });
                    if (code !== 0) break;
                }
                const restockOk = steps.length === plan.length && steps.every(x => x.code === 0);
                console.log('PK_PILOT ' + JSON.stringify({ ok: restockOk, restocked: steps, loggedOut: out }));
                return restockOk ? 0 : 1;
            }
        }
        // Start clean: deposit the whole pack (worn gear stays).
        for (const item of [...inv()]) if (inv().some(i => i.id === item.id)) await s.bot.depositItem(item, -1);
        await s.sdk.waitForTicks(2);
        const bank = () => s.bankObservation?.()?.items ?? [];
        const take = async (re: RegExp, n: number) => {
            const b = bank().find(x => re.test(x.name));
            if (!b) return false;
            const r = await s.bot.withdrawItem(re, n < 0 ? b.count : Math.min(n, b.count));
            await s.sdk.waitForTicks(1);
            return r.success;
        };
        const loadout = selectLivePilotLoadout({
            skills: { attack: level('Attack'), ranged: level('Ranged'), magic: level('Magic'), defence: level('Defence') },
            bank: bank(),
            worn: worn(),
            riskDsq: process.env.PK_RISK_DSQ === '1',
        });
        if (loadout.melee && !loadout.keepWorn) await take(loadout.melee, 1);
        if (loadout.bow) await take(loadout.bow, 1);
        if (loadout.arrows) await take(loadout.arrows, -1);
        if (loadout.godGear) {
            if (!worn().some(w => loadout.godGear!.capeRe.test(w.name))) await take(loadout.godGear.capeRe, 1);
            if (!worn().some(w => loadout.godGear!.staffRe.test(w.name))) await take(loadout.godGear.staffRe, 1);
        } else if (loadout.mage) {
            await take(STAFF, 1);
        }
        for (const b of [...bank()]) if (RUNES.test(b.name)) await take(new RegExp('^' + b.name + '$', 'i'), -1);
        const glory = GLORY.find(re => bank().some(b => re.test(b.name)));
        if (glory) await take(glory, 1);
        let pots = 0;
        for (const re of POTIONS) while (pots < 3 && bank().some(b => re.test(b.name)) && await take(re, 1)) pots++;
        if (bank().some(b => ANTIPOISON.test(b.name)) && !inv().some(i => ANTIPOISON.test(i.name))) await take(ANTIPOISON, 1);
        const escapeCheck = assessPilotEscapePreflight({ magicLevel: level('Magic'), inventory: inv(), equipment: worn() });
        if (!escapeCheck.ok) {
            await s.bot.closeBank();
            throw Error('no escape item: bank a charged glory or Varrock Teleport runes (1 law, 3 air, 1 fire with Magic 25+)');
        }
        const armour: RegExp[][] = [];
        for (const slot of loadout.armourTiers) {
            const options = slot.filter(([re, need]) => level('Defence') >= need && bank().some(b => re.test(b.name))).map(([re]) => re);
            const taken: RegExp[] = [];
            for (const re of options) if (inv().length < 27 && await take(re, 1)) taken.push(re);
            if (taken.length) armour.push(taken);
        }
        for (const re of FOOD) {
            const room = 28 - inv().length - 1;
            if (room <= 0) break;
            await take(re, room);
        }
        await s.bot.closeBank();
        for (const options of armour) {
            for (const re of options) {
                if (!inv().some(i => re.test(i.name))) continue;
                const r = await s.bot.equipItem(re);
                log({ e: 'wear', item: re.source, ok: r.success, msg: r.success ? undefined : r.message });
                if (r.success) break;
            }
        }
        if (loadout.godGear && inv().some(i => loadout.godGear!.capeRe.test(i.name))) {
            await s.bot.equipItem(loadout.godGear.capeRe);
        }
        if (loadout.melee && !loadout.keepWorn) await s.bot.equipItem(loadout.melee);
        else if (loadout.staffRe && inv().some(i => loadout.staffRe!.test(i.name))) await s.bot.equipItem(loadout.staffRe);
        else if (loadout.bow) await s.bot.equipItem(loadout.bow);
        if (loadout.arrows) await s.bot.equipItem(loadout.arrows);
        await s.sdk.waitForTicks(2);
        const keepExtra = loadout.godGear ? [loadout.godGear.staffRe, loadout.godGear.capeRe] : [];
        const spare = inv().filter(i => ![
            loadout.melee, loadout.bow, loadout.arrows, loadout.mage ? STAFF : undefined,
            ...keepExtra, ...FOOD, RUNES, ...GLORY, ...POTIONS, ANTIPOISON,
        ].some(re => re && (re as RegExp).test(i.name)));
        if (spare.length && (await s.bot.openBank()).success) {
            for (const item of spare) if (inv().some(i => i.id === item.id)) await s.bot.depositItem(item, -1);
            await s.bot.closeBank();
        }
        const kit = { worn: worn().map(i => i.name), carried: inv().map(i => i.name + 'x' + i.count) };
        log({ e: 'kit', ...kit, god: loadout.godGear?.spec.god ?? null, chargeEligible: loadout.godGear?.chargeEligible ?? false });
        const foodCount = inv().filter(i => FOOD.some(re => re.test(i.name))).length;
        if (!foodCount) throw Error('no food in bank: buy or bank food first');
        if (stopped()) throw Error('stopped before travel');
        let walk: any = { ok: false };
        for (let attempt = 1; attempt <= 2 && !walk.ok && !stopped(); attempt++) {
            walk = await goTo(s, await getWorld(), { x: 3094, z: 3503, level: 0 }, accountOf(s), { legTimeoutTicks: 150, planBudgetMs: 180_000 });
            log({ e: 'walked', attempt, ok: walk.ok, outcome: walk, at: [s.sdk.getState()?.player?.worldX, s.sdk.getState()?.player?.worldZ] });
        }
        if (!walk.ok) throw Error('walk to Edgeville failed: ' + JSON.stringify(walk).slice(0, 300));
        result = await huntOnce(s, { maxMs: Number(minutes) * 60_000, maxWild: Number(maxWild), eatAt: 50, fleeAt: 35, spell: 'AUTO', loot: true, freeze: true,
            ranged: loadout.bow }, stopped, log);
        ok = true;
    } catch (error) {
        failure = String(error);
    } finally {
        // Never attempt settle/logout while still deep inside the Wilderness if we caught an error or stop file.
        const pos = s.sdk.getState()?.player;
        if (pos && pos.worldZ >= 3520) {
            const wild = wildLevel(pos.worldX, pos.worldZ);
            const esc = assessPilotEscapePreflight({ magicLevel: level('Magic'), inventory: inv(), equipment: worn() });
            const step = escapeStep(wild, { glory: esc.glory, teleport: esc.teleport });
            log({ e: 'safe-retreat', wild, step, at: [pos.worldX, pos.worldZ] });
            const emergencyFood = inv().find(i => FOOD.some(re => re.test(i.name)));
            if ((pos.hp ?? 0) < (pos.maxHp ?? 99) && emergencyFood) await s.bot.eatFood(emergencyFood);
            if (step === 'glory') await wearGlory(s).catch(() => {});
            if ((s.sdk.getState()?.player?.worldZ ?? 0) >= 3520) {
                await goTo(s, await getWorld(), { ...EDGEVILLE_BANK_TILE, level: 0 }, accountOf(s), { legTimeoutTicks: 60, planBudgetMs: 45_000 }).catch(() => {});
            }
        }
    }
    const loggedOut = await settle([s], ok, failure ?? 'PK run ' + JSON.stringify(result));
    console.log('PK_PILOT ' + JSON.stringify({ ok, failure, result, loggedOut }));
    return ok && loggedOut ? 0 : 1;
}

if (import.meta.main) {
    const [name, minutes = '10', maxWild = '30'] = process.argv.slice(2);
    if (!name) throw Error('usage: live-pilot.ts <account> [minutes] [maxWild]');
    process.exit(await runLivePilot(name, minutes, maxWild));
}
