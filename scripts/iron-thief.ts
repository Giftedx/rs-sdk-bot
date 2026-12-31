// Thieving 1 to 99 for a new Iron Man who works alone and gets nothing from anybody: the men of Lumbridge to level 25, the warriors
// of Al Kharid to level 45 (their coins pay the camels), The Feud until the blackjack, the bandits of Pollnivneach to level 65 and
// the Menaphite Thugs to level 99, one at a time in a closed house (scripts/iron-thief-lib.ts).
// Usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs] [GOAL=99] [TICKS=<limit of a bench stage>] [CLOCK=<practice account>] [THIEF_TRACE=1]
// CLOCK: an idle account of the practice server. Its world stands still while nobody is logged in, and the thief stays out after a failed blow.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { closeWithin, finish, logoutSession, OBJ_COINS, openBot, skipTutorialFast } from './gathering-specialist-lib';
import { BREAD, buyKebabs, KEBAB, knockOutAlone, mealsLeft, passTollGate, pickAwake, SHRIMPS, Table, thiefStats, walkCorners, type ThiefOwner } from './iron-thief-lib';
import { hpFloorOf } from '../packages/core/src/hp-floor';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { waitUntil } from '../packages/core/src/ticks';
import { BANDIT_DEN, BLACKJACK_OAK, MENAPHITE_DEN } from './thieving-knockout-lib';
import { walkDirectNoDetour } from './thieving-specialist';
import { FEUD_ITEM, FEUD_THIEVING } from '../packages/workers/src/quest/feud';
import { waitTicks } from '../packages/core/src/ticks';

/** The coins of the way: the camels 500, a pass 5, three beers, the urchin and the wine for the failed blows. The gate of Al Kharid takes 10 before that. */
export const FEUD_COINS = 560;
export const GATE_COINS = 10;
const LEVEL_WARRIORS = 25, LEVEL_BANDITS = 45, LEVEL_THUGS = 65;
const RELOG_TICKS = 6;
const TO_GATE = [[3222, 3219], [3235, 3225], [3254, 3226], [3267, 3227]] as const, TO_KARIM = [[3274, 3227], [3277, 3205], [3275, 3190], [3274, 3183]] as const, TO_PALACE = [[3276, 3181], [3291, 3180], [3293, 3174]] as const;
/** About 20 picks of a warrior fail on the way to level 45, 2 hitpoints each, and a kebab gives 4 or 5. The desert takes some more. */
const KEBABS = 24, DESERT_MEALS = 4;
/** A warrior whose pocket was missed can hit once more before the logout. */
const WARRIOR_DAMAGE = 4;

export interface IronThiefArgs { account: string; cap: number; from: 'start' | 'quest' | 'bandits' | 'thugs'; goal: number; ticks: number; clock: string }
export function parseIronThiefArgs(argv: readonly string[]): IronThiefArgs {
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const account = argv.find(a => !a.includes('=') && !a.startsWith('-')) ?? '';
    const from = (opt('FROM') ?? 'start') as IronThiefArgs['from'];
    if (!account || !['start', 'quest', 'bandits', 'thugs'].includes(from)) throw Error('usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs]');
    return { account, cap: Number(opt('CAP') ?? 2700), from, goal: Number(opt('GOAL') ?? 99), ticks: Number(opt('TICKS') ?? Infinity), clock: opt('CLOCK') ?? '' };
}

if (import.meta.main) {
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, cap, from, goal, ticks, clock: clockName } = parseIronThiefArgs(process.argv.slice(2));
    let stopFlag = false, over = false, relogging = false, token = 0, relogs = 0, past = 0, sessStart = 0, lowest = 99, planned = false;
    let main!: Session, clock: Session | undefined;
    const elapsed = () => past + Math.max(0, main.tick() - sessStart);
    const stopped = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;
    const hp = () => main.sdk.getState()?.player?.hp ?? 99;
    const check = () => { lowest = Math.min(lowest, hp()); if (stopped()) throw Error('stopped'); };
    const level = () => main.sdk.getSkill('Thieving')?.baseLevel ?? 1;
    const xp = () => main.sdk.getSkillXp('Thieving') ?? 0;
    const coins = () => main.sdk.getInventory().find(i => i.id === OBJ_COINS)?.count ?? 0;
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} level=${level()} xp=${xp()} hp=${hp()} coins=${coins()} relogs=${relogs}`);
    const guardFloor = (s: Session) => hpFloorOf(s)?.configure({ plannedLowHp: () => planned && mealsLeft(s) > 0 });
    const openMain = async () => {
        const mine = ++token;
        const s = await openBot(account, {
            onStop: async () => { if (mine === token) stopFlag = true; },
            onSessionEnd: async (_s, detail) => { if (!relogging && !over) { stopFlag = true; console.log(`WARN thief session ended: ${detail}`); } },
        });
        // The loops eat before the next failure could end the hitpoints. Without a meal the floor of the session guards them as usual.
        guardFloor(s);
        return s;
    };
    const owner: ThiefOwner = {
        session: () => main, check, level,
        relog: async (away = 0) => {
            relogging = true;
            try {
                const out = await logoutSession(main);
                if (out !== 'logged-out' && out !== 'disconnected') throw Error(`relog logout failed: ${out}`);
                past += Math.max(1, main.tick() - sessStart);
                relogs++;
                await closeWithin([main], 5000);
                if (away > 0) { if (clock) await waitTicks(clock, away); else await Bun.sleep(away * LIVE_TICK_MS); }
                for (let attempt = 0; ; attempt++) {
                    try { main = await openMain(); break; } catch (err) {
                        if (attempt >= 3 || !/already logged in|try again|econnreset|timeout/i.test(String(err))) throw err;
                        await Bun.sleep(100);
                    }
                }
                sessStart = main.tick();
                return main;
            } finally { relogging = false; }
        },
    };
    /** An idle account ends after 900 ticks without a journey, so this one walks up and down the road now and then. */
    const keepClock = async (c: Session) => {
        for (let leg = 0; !over; leg++) {
            await waitUntil(c, () => over, { timeoutTicks: 300 });
            for (const [x, z] of leg % 2 ? [[3231, 3219], [3222, 3218]] : [[3231, 3219], [3254, 3226]]) {
                if (!over) await c.direct({ type: 'walkTo', x: x!, z: z!, running: true, reason: 'SDK' });
                await waitTicks(c, 25);
            }
        }
    };
    const wear = async (id: number) => {
        for (let i = 0; i < 6; i++) {
            const item = main.sdk.getInventory().find(x => x.id === id);
            if (!item) return;
            const op = item.optionsWithIndex?.find(o => /^wield|^wear/i.test(o.text))?.opIndex ?? 2;
            await main.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
            await waitTicks(main, 1);
        }
    };

    let ok = false, detail = '', stageTicks = 0, stageXp = 0;
    const stats = { men: thiefStats(), warriors: thiefStats(), bandits: thiefStats(), thugs: thiefStats() };
    try {
        if (clockName) { clock = await openBot(clockName); void keepClock(clock).catch(() => {}); }
        main = await openMain();
        sessStart = main.tick();
        if (from === 'start') {
            await skipTutorialFast(main, stopped);
            const starved = () => !mealsLeft(main) && hp() <= 2;
            phase('tutorial');
            planned = true;
            await pickAwake(owner, /^(man|woman)$/i, 1, () => (level() >= LEVEL_WARRIORS && coins() >= GATE_COINS + KEBABS) || (starved() && coins() >= GATE_COINS + 8), stats.men);
            planned = false;
            phase('men');
            for (let i = 0; i < 6; i++) {
                const junk = main.sdk.getInventory().filter(x => ![OBJ_COINS, BREAD, SHRIMPS, KEBAB].includes(x.id)).slice(0, 5);
                if (!junk.length) break;
                await Promise.all(junk.map(x => main.direct({ type: 'dropItem', slot: x.slot, reason: 'SDK' })));
                await waitTicks(main, 1);
            }
            await walkCorners(main, TO_GATE, 2, stopped);
            await passTollGate(main, check);
            await walkCorners(main, TO_KARIM, 2, stopped);
            await buyKebabs(main, Math.min(KEBABS, coins()), check);
            // Bad luck with the first men: those of Al Kharid give the rest, beside the kebabs.
            if (level() < LEVEL_WARRIORS) {
                planned = true;
                await pickAwake(owner, /^man$/i, 1, () => level() >= LEVEL_WARRIORS && coins() >= KEBABS, stats.men);
                planned = false;
                await walkCorners(main, [[3274, 3183]], 2, stopped);
                await buyKebabs(main, KEBABS, check);
            }
            const table = new Table(main), offTable = main.onTick(() => table.keep(6));
            await walkCorners(main, TO_PALACE, 2, stopped);
            await waitUntil(main, () => (main.sdk.getState()?.player?.hp ?? 0) > 6 || !mealsLeft(main), { timeoutTicks: 9 });
            offTable();
            phase('palace');
            planned = true;
            await pickAwake(owner, /^al-kharid warrior$/i, WARRIOR_DAMAGE, () => level() >= LEVEL_BANDITS && coins() >= FEUD_COINS, stats.warriors);
            planned = false;
            if (mealsLeft(main) < DESERT_MEALS) {
                await walkCorners(main, [...[...TO_PALACE].reverse(), [3274, 3183]], 2, stopped);
                await buyKebabs(main, 2 * DESERT_MEALS, check);
            }
            phase('warriors');
        }
        check();
        if (from === 'start' || from === 'quest') {
            if (level() < FEUD_THIEVING) throw Error(`The Feud needs Thieving ${FEUD_THIEVING}`);
            const handoff = globalThis as { QUEST_SESSION?: Session };
            handoff.QUEST_SESSION = main;
            process.argv.push('UNTIL=pockets', 'ARMED=1');
            await import('./generated/quest-feud');
            handoff.QUEST_SESSION = undefined;
            guardFloor(main);
            check(); phase('quest');
        }
        const t0 = elapsed(), x0 = xp();
        const limit = () => elapsed() - t0 >= ticks;
        await wear(FEUD_ITEM.oakBlackjack ?? BLACKJACK_OAK);
        if (from !== 'thugs' && level() < LEVEL_THUGS) {
            await walkDirectNoDetour(main, [[3357, 2997, 2]], stopped);
            phase('bandits');
            planned = true;
            await knockOutAlone(owner, BANDIT_DEN, () => level() >= Math.min(goal, LEVEL_THUGS) || limit(), stats.bandits);
            planned = false;
            phase('bandits done');
        }
        if (from !== 'bandits') {
            await walkDirectNoDetour(main, [[3351, 2960, 2]], stopped);
            phase('thugs');
            planned = true;
            await knockOutAlone(owner, MENAPHITE_DEN, () => level() >= goal || limit(), stats.thugs);
        }
        stageTicks = elapsed() - t0; stageXp = xp() - x0;
        ok = level() >= goal || limit();
        phase('end');
    } catch (error) {
        detail = `${String((error as Error)?.stack ?? error).slice(0, 600)} `;
    }
    over = true;
    const totalTicks = elapsed(), scored = totalTicks + RELOG_TICKS * relogs;
    console.log(`THIEF_STATS ${JSON.stringify(stats)}`);
    detail += `level=${level()} xp=${xp()} totalTicks=${totalTicks} relogs=${relogs} scored=${scored} lowestHp=${lowest} meals=${mealsLeft(main)} stageXp=${stageXp} stageTicks=${stageTicks} perTick=${(stageXp / Math.max(1, stageTicks + (from === 'start' || from === 'quest' ? 0 : RELOG_TICKS * relogs))).toFixed(1)}`;
    const out = await logoutSession(main).catch(String);
    console.log(`THIEF_LOGOUT ${out}`);
    await finish(clock ? [main, clock] : [main], ok, detail);
}
