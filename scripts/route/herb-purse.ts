// Train Herblore on the Rogue's Purse wall of the Pothole cave (packages/workers/src/bank-artisan/purse.ts): one herb a tick.
// It starts from any place and starts again from any stop: with a full pack, without the boat coins or without the runes
// for the way out it goes to the nearest bank first, then by boat to Karamja, into the cave and to the wall. It ends in
// Varrock or Falador by teleport, or outside the cave entrance when the bank has no runes.
// Needs: Druidic Ritual, Jungle Potion at the Rogue's Purse stage or complete, Herblore 3, 60 coins, two free pack slots.
// Usage: bun scripts/route/herb-purse.ts <account> [herblore level] [TARGET_LEVEL=<level>] [CAP=<ticks>] [EXIT=varrock|falador|walk|stay]
// EXIT=stay ends at the wall, for an account that has nothing left to do.
import { finish, openBot } from '../../packages/core/src/bot';
import { mealIds } from '../../packages/core/src/meals';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';
import { waitUntil } from '../../packages/core/src/ticks';
import { inKaramjaIsland, KARAMJA_SHIP_FARE } from '../../packages/core/src/walk';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import {
    CLEAN_PURSE, inPurseCave, JOGRE_IGNORES_ABOVE, PURSE_SLOTS, PURSE_XP, purseRefusal, purseSlots, purseStageOpen, purseWall,
    runPurseWall, UNID_PURSE, type PurseRun,
} from '../../packages/workers/src/bank-artisan/purse';
import { planFirstBankedStandardTeleport, type BankTownTeleport } from '../../packages/workers/src/bank-artisan/smithing';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { bankCounts, coinsMissing, depositAllExcept, fromBank, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { leaveJogreCave } from '../generated/jogre-cave';
import { quietWay } from '../generated/quiet-way';
import { openQuest } from '../generated/quest-lib';

const COINS = 995;
/** The boat to Brimhaven, and the boat back for an account that walks out. */
const BOAT_COINS = 2 * KARAMJA_SHIP_FARE;
/** The towns of the way out, best first. One teleport saves the climb and the 236 tiles back to the Brimhaven boat. */
const EXITS: Readonly<Record<string, readonly BankTownTeleport[]>> = { varrock: ['varrock', 'falador'], falador: ['falador', 'varrock'], walk: [], stay: [] };
/** pothole_cave_entrance: Search opens the dialogue that jumps into the cave (quest_junglepotion.rs2). */
const POTHOLE = { id: 2584, x: 2824, z: 3118 };
/** Food for a player that the jogres attack on the way through the cave. */
const LOW_COMBAT_FOOD = 10;
/** Ways to the wall in one run: a death, a teleport out of the cave or a full pack takes another. */
const MAX_WAYS = 4;

export function parsePurseArgs(rest: readonly string[], env: Record<string, string | undefined> = process.env): { level: number; cap: number; exits: readonly BankTownTeleport[]; stay?: true } {
    const given = new Map(rest.flatMap(a => { const m = /^([A-Z_]+)=(.*)$/.exec(a); return m ? [[m[1]!, m[2]!] as const] : []; }));
    const level = Number(rest.find(a => /^\d+$/.test(a)) ?? given.get('TARGET_LEVEL') ?? env.TARGET_LEVEL ?? 99);
    const cap = Number(given.get('CAP') ?? env.CAP ?? 20_000);
    const exit = given.get('EXIT') ?? env.EXIT ?? 'varrock', exits = EXITS[exit];
    if (!Number.isInteger(level) || level < 4 || level > 99 || !Number.isInteger(cap) || cap < 100 || !exits) throw Error('invalid herb-purse options (level 4..99, CAP >= 100, EXIT varrock, falador, walk or stay)');
    return { level, cap, exits, ...(exit === 'stay' ? { stay: true as const } : {}) };
}

/** The runes that the way to the cave leaves in the pack: those of the way out. The router would cast with the law rune before
 *  the boat, which saves 2 ticks there and costs about 160 behind the cave (hosted runs 51782305511 and 51782815084). */
export function purseExitKeep(exit: ReturnType<typeof planFirstBankedStandardTeleport>): ReadonlyMap<number, number> {
    return new Map(exit.ok ? Object.entries(exit.spell.runes).map(([id, n]) => [Number(id), n]) : []);
}

/** The quest state that keeps the wall shut, or undefined. A started Jungle Potion shows its stage in the journal. */
async function refusal(s: Session): Promise<string | undefined> {
    const state = (name: string) => questFlags(s.client)?.find(q => q.name === name)?.state;
    await waitUntil(s, () => ['Druidic Ritual', 'Jungle Potion'].every(n => !['unknown', undefined].includes(state(n))), { timeoutTicks: 20 });
    const why = purseRefusal({ herblore: s.sdk.getSkill('Herblore')?.baseLevel ?? 1, ritual: state('Druidic Ritual'), potion: state('Jungle Potion') });
    if (why || state('Jungle Potion') === 'complete') return why;
    const open = await readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, 'junglepotion', /Jungle Potion/i,
        body => { const text = journalText(body); return text.length > 40 ? purseStageOpen(text) : undefined; });
    return open ? undefined : "Jungle Potion has not reached the Rogue's Purse stage";
}

export async function runHerbPurse(account: string, level: number, cap: number, exits: readonly BankTownTeleport[], stay = false): Promise<void> {
    const s = await openBot(account);
    const xp = () => s.sdk.getSkillXp('Herblore') ?? 0;
    const start = s.tick(), startXp = xp(), targetXp = xpForLevel(level);
    let wallTicks = 0, wallXp = 0, idle = 0, hpMin = 999;
    const end = (ok: boolean, stop: string) => {
        const ticks = s.tick() - start, gained = xp() - startXp;
        const rate = (x: number, t: number) => Number((x / Math.max(1, t)).toFixed(1));
        return finish([s], ok, `herb-purse ${JSON.stringify({ ticks, xp: gained, xpPerTick: rate(gained, ticks), herbs: Math.round(gained / PURSE_XP), wallTicks, wallXpPerTick: rate(wallXp, wallTicks), idle, hpMin, stop })}`);
    };
    if (startXp >= targetXp) return end(true, 'target');
    const why = await refusal(s);
    if (why) return end(false, why);

    const q = await openQuest({ session: s, ownsSession: false, name: account, cap: cap + 1000, burst: true, food: [...mealIds()] });
    const prep = prepHandle(q);
    const pack = () => s.sdk.getInventory();
    const inCave = () => inPurseCave(q.pos());
    const combat = Number(q.pos()?.combatLevel ?? 0);
    const wall = purseWall(combat);
    if (combat <= JOGRE_IGNORES_ABOVE) console.log(`PURSE_LOW_COMBAT ${JSON.stringify({ combat, ignoredAbove: JOGRE_IGNORES_ABOVE, wall: `${wall.x},${wall.z}`, needs: `food for level 53 jogres on the way, ${LOW_COMBAT_FOOD} taken from the bank` })}`);

    const inKaramja = () => { const p = q.pos(); return !!p && inKaramjaIsland({ x: p.worldX, z: p.worldZ, level: p.level }); };
    const exitPlan = (owned: Readonly<Record<number, number>>) => planFirstBankedStandardTeleport(exits, {
        magicLevel: s.sdk.getSkill('Magic')?.level ?? 1, members: true, worn: (s.sdk.getEquipment?.() ?? []).filter(Boolean).map(e => ({ id: e.id, slot: e.slot })),
        inv: pack(), bank: Object.entries(owned).map(([id, count]) => ({ id: Number(id), count })),
    });
    // The wall loop ended on low Hitpoints with no food in the pack: the next way takes food first.
    let wantFood = false, banked = false;
    const kitReady = () => purseSlots(pack()) >= PURSE_SLOTS && (!wantFood || !!q.meal())
        && (inCave() || (stay && inKaramja()) || (inKaramja() ? countById(pack(), COINS) >= KARAMJA_SHIP_FARE : countById(pack(), COINS) >= BOAT_COINS && (banked || !exits.length || exitPlan({}).ok)));
    const toPothole = () => q.travel('to the Pothole', { x: POTHOLE.x, z: POTHOLE.z + 2, tol: 2 }, { reserve: purseExitKeep(exitPlan({})) });
    const way = async (): Promise<PurseRun> => {
        if (!kitReady()) {
            if (inCave()) await leaveJogreCave(q);
            await openBankChecked(prep, 'purse bank');
            await depositAllExcept(prep, new Set([COINS]));
            const owned = bankCounts(s), held = countById(pack(), COINS), exit = exitPlan(owned);
            banked = true;
            if (held + (owned[COINS] ?? 0) < BOAT_COINS) await q.fail(coinsMissing('The boat to Karamja', held + (owned[COINS] ?? 0), BOAT_COINS));
            const food = combat > JOGRE_IGNORES_ABOVE && !wantFood ? undefined : mealIds().find(id => (owned[id] ?? 0) > 0);
            if (wantFood && food === undefined) await q.fail(`the cave needs food at ${s.sdk.getSkill('Hitpoints')?.level} Hitpoints, the bank holds none`);
            await withdrawIdsChecked(prep, [
                { id: COINS, amount: Math.max(0, BOAT_COINS - held) },
                ...(food === undefined ? [] : [{ id: food, amount: Math.min(LOW_COMBAT_FOOD, owned[food]!) }]),
                ...(exit.ok ? exit.withdraw : []),
            ]);
            await fromBank(prep, toPothole);
        } else if (!inCave()) await toPothole();
        if (!inCave()) {
            await q.step('enter the cave', () => q.opLoc(POTHOLE, 2), () => q.dialogOpen() || inCave(), 8, 4);
            await q.converse([/yes, i'll enter the cave/i], inCave, 20);
            if (!inCave()) await q.fail('the cave entrance did not open');
        }
        if (combat <= JOGRE_IGNORES_ABOVE) await quietWay(q, 'to the wall', [wall]);
        console.log(`PURSE_START ${JSON.stringify({ ticks: s.tick() - start, herblore: xp(), wall: `${wall.x},${wall.z}`, slots: purseSlots(pack()) })}`);
        return runPurseWall(s, { wall, targetXp, deadline: start + cap, food: () => !!q.meal() });
    };

    let stop = '';
    for (let n = 0; n < MAX_WAYS && !stop; n++) {
        try {
            const run = await way();
            wallTicks += run.ticks; wallXp += run.xp; idle += run.idle; hpMin = Math.min(hpMin, run.hpMin);
            wantFood = run.end === 'hp';
            if (!['room', 'left', 'hp'].includes(run.end)) stop = run.end;
        } catch (e) {
            stop = String(e).slice(0, 300);
        }
    }
    const ok = stop === 'target' || stop === 'cap';
    if (ok && inCave() && !stay) {
        // The drops go out on the tick of the cast or of the first step: a drop stops neither.
        await dropSlotsBurst(a => s.direct(a), pack().filter(i => i.id === UNID_PURSE || i.id === CLEAN_PURSE).map(i => i.slot));
        const exit = exitPlan({}), from = s.tick();
        if (exit.ok) await q.teleport('out of the cave', exit.spell.component, exit.spell.to.x, exit.spell.to.z, { noWalkFallback: true });
        if (inCave()) await leaveJogreCave(q);
        console.log(`PURSE_EXIT ${JSON.stringify({ by: exit.ok ? exit.spell.name : 'walk', ticks: s.tick() - from, at: [q.pos()?.worldX, q.pos()?.worldZ] })}`);
    }
    await q.dispose();
    return end(ok, stop || 'no way to the wall');
}

if (import.meta.main) {
    const [account, ...rest] = process.argv.slice(2);
    if (!account) {
        console.error('RESULT fail usage: bun scripts/route/herb-purse.ts <account> [herblore level] [TARGET_LEVEL=<level>] [CAP=<ticks>] [EXIT=varrock|falador|walk|stay]');
        process.exit(2);
    }
    const { level, cap, exits, stay } = parsePurseArgs(rest);
    await runHerbPurse(account, level, cap, exits, stay);
}
