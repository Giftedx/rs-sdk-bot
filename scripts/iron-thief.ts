// Thieving 1 to 99 for a new Iron Man who works alone and gets nothing from anybody: the men of Lumbridge to level 25, the warriors
// of Al Kharid to level 45 (their coins pay the camels), The Feud until the blackjack, the bandits of Pollnivneach to level 65 and
// the Menaphite Thugs to level 99, one at a time in a closed house (scripts/iron-thief-lib.ts).
// Usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs] [GOAL=99] [TICKS=<limit of a bench stage>] [THIEF_TRACE=1]
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { closeWithin, dropTutorialJunk, finish, logoutSession, OBJ_COINS, openBot, skipTutorialFast } from './gathering-specialist-lib';
import { knockOutAlone, pickAwake, thiefStats, type ThiefOwner } from './iron-thief-lib';
import { BANDIT_DEN, BLACKJACK_OAK, MENAPHITE_DEN } from './thieving-knockout-lib';
import { walkDirectNoDetour } from './thieving-specialist';
import { FEUD_ITEM, FEUD_THIEVING } from '../packages/workers/src/quest/feud';
import { waitTicks } from '../packages/core/src/ticks';

/** The coins of the way: the camels 500, a pass 5, three beers, the charmer and the urchin. The gate of Al Kharid takes 10 before that. */
export const FEUD_COINS = 535;
export const GATE_COINS = 10;
const LEVEL_WARRIORS = 25, LEVEL_BANDITS = 45, LEVEL_THUGS = 65;
const RELOG_TICKS = 6;
type Way = [number, number, number][];
const TO_PALACE: Way = [[3258, 3228, 3], [3267, 3228, 1], [3277, 3227, 3], [3292, 3190, 3], [3293, 3174, 2]];

export interface IronThiefArgs { account: string; cap: number; from: 'start' | 'quest' | 'bandits' | 'thugs'; goal: number; ticks: number }
export function parseIronThiefArgs(argv: readonly string[]): IronThiefArgs {
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const account = argv.find(a => !a.includes('=') && !a.startsWith('-')) ?? '';
    const from = (opt('FROM') ?? 'start') as IronThiefArgs['from'];
    if (!account || !['start', 'quest', 'bandits', 'thugs'].includes(from)) throw Error('usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs]');
    return { account, cap: Number(opt('CAP') ?? 2700), from, goal: Number(opt('GOAL') ?? 99), ticks: Number(opt('TICKS') ?? Infinity) };
}

if (import.meta.main) {
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, cap, from, goal, ticks } = parseIronThiefArgs(process.argv.slice(2));
    let stopFlag = false, over = false, relogging = false, token = 0, relogs = 0, past = 0, sessStart = 0, lowest = 99;
    let main!: Session;
    const elapsed = () => past + Math.max(0, main.tick() - sessStart);
    const stopped = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;
    const hp = () => main.sdk.getState()?.player?.hp ?? 99;
    const check = () => { lowest = Math.min(lowest, hp()); if (stopped()) throw Error('stopped'); };
    const level = () => main.sdk.getSkill('Thieving')?.baseLevel ?? 1;
    const xp = () => main.sdk.getSkillXp('Thieving') ?? 0;
    const coins = () => main.sdk.getInventory().find(i => i.id === OBJ_COINS)?.count ?? 0;
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} level=${level()} xp=${xp()} hp=${hp()} coins=${coins()} relogs=${relogs}`);
    const openMain = async () => {
        const mine = ++token;
        return openBot(account, {
            onStop: async () => { if (mine === token) stopFlag = true; },
            onSessionEnd: async (_s, detail) => { if (!relogging && !over) { stopFlag = true; console.log(`WARN thief session ended: ${detail}`); } },
        });
    };
    const owner: ThiefOwner = {
        session: () => main, check, level,
        relog: async () => {
            relogging = true;
            try {
                const out = await logoutSession(main);
                if (out !== 'logged-out' && out !== 'disconnected') throw Error(`relog logout failed: ${out}`);
                past += Math.max(1, main.tick() - sessStart);
                relogs++;
                await closeWithin([main], 5000);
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
        main = await openMain();
        sessStart = main.tick();
        if (from === 'start') {
            await skipTutorialFast(main, stopped);
            await dropTutorialJunk(main, stopped, 18);
            phase('tutorial');
            await pickAwake(owner, /^(man|woman)$/i, () => level() >= LEVEL_WARRIORS && coins() >= GATE_COINS, stats.men);
            phase('men');
            await walkDirectNoDetour(main, TO_PALACE, stopped);
            phase('palace');
            await pickAwake(owner, /^al-kharid warrior$/i, () => level() >= LEVEL_BANDITS && coins() >= FEUD_COINS, stats.warriors);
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
            check(); phase('quest');
        }
        const t0 = elapsed(), x0 = xp();
        const limit = () => elapsed() - t0 >= ticks;
        await wear(FEUD_ITEM.oakBlackjack ?? BLACKJACK_OAK);
        if (from !== 'thugs' && level() < LEVEL_THUGS) {
            await walkDirectNoDetour(main, [[3357, 2997, 2]], stopped);
            phase('bandits');
            await knockOutAlone(owner, BANDIT_DEN, () => level() >= Math.min(goal, LEVEL_THUGS) || limit(), stats.bandits);
            phase('bandits done');
        }
        if (from !== 'bandits') {
            await walkDirectNoDetour(main, [[3351, 2960, 2]], stopped);
            phase('thugs');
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
    detail += `level=${level()} xp=${xp()} totalTicks=${totalTicks} relogs=${relogs} scored=${scored} lowestHp=${lowest} stageXp=${stageXp} stageTicks=${stageTicks} perTick=${(stageXp / Math.max(1, stageTicks + (from === 'start' || from === 'quest' ? 0 : RELOG_TICKS * relogs))).toFixed(1)}`;
    const out = await logoutSession(main).catch(String);
    console.log(`THIEF_LOGOUT ${out}`);
    await finish([main], ok, detail);
}
