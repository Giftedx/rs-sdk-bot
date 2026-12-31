// Thieving 1 to 99 for a new account with eight helpers: the stalls of Ardougne to level 45, The Feud until the second pocket, the
// bandits of Pollnivneach to level 65 and the Menaphite Thugs to level 99, both asleep under the blackjacks of the helpers
// (scripts/thieving-knockout-lib.ts).
// Usage: bun scripts/thieving-knockout-specialist.ts <thief> <supplier> BANDITS=<4 names> THUGS=<4 names> [CAP=1900] [FROM=quest]
// FROM=quest starts a thief of level 45 at the Duel Arena with the kit in its pack.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import {
    closeWithin, dropTutorialJunk, externalSupplierName, finish, logoutSession, OBJ_COINS, OBJ_DUELING_8, OBJ_SHARK, openBot, receiveTradeFast, RING_OF_DUELING_IDS,
    rubTeleport, settleHelper, skipTutorialFast, startHelperTradeArm, waitTicks,
} from './gathering-specialist-lib';
import { BANDIT_DEN, KnockoutCrew, MENAPHITE_DEN, passCurtain, pickSleepers, type Den } from './thieving-knockout-lib';
import { runArdougneStunRelogThieving, THIEVING_DIRECT_CWARS_WAYPOINTS, walkDirectNoDetour } from './thieving-specialist';

const BEER = 1917, SHANTAY_PASS = 1854, WATERSKIN_4 = 1823;
/** The kit of the thief: 15 places. A drink from a waterskin is the only thing that stops the thirst (up to 10 hitpoints a time). The camels cost 500, the rest of the quest under 60. */
export const KNOCKOUT_THIEF_KIT: Readonly<Record<number, number>> = {
    [OBJ_DUELING_8]: 1, [OBJ_COINS]: 1000, [SHANTAY_PASS]: 1, [BEER]: 3, [WATERSKIN_4]: 3, [OBJ_SHARK]: 6,
};
const LEVEL_BANDITS = 45, LEVEL_THUGS = 65;
/** The logged-in ticks that the board adds for one relog. */
const RELOG_TICKS = 6;

export interface KnockoutArgs { account: string; supplier: string; bandits: string[]; thugs: string[]; cap: number; fromQuest: boolean }
export function parseKnockoutArgs(argv: readonly string[]): KnockoutArgs {
    const names = argv.filter(a => !a.includes('=') && !a.startsWith('-'));
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const list = (key: string) => (opt(key) ?? '').split(',').map(n => n.trim()).filter(Boolean);
    const args = { account: names[0] ?? '', supplier: names[1] ?? '', bandits: list('BANDITS'), thugs: list('THUGS'), cap: Number(opt('CAP') ?? 1900), fromQuest: opt('FROM') === 'quest' };
    if (!args.account || args.bandits.length < 4 || args.thugs.length < 4) throw Error('usage: <thief> <supplier> BANDITS=<4 names> THUGS=<4 names>');
    const all = [args.account, ...args.bandits, ...args.thugs].map(n => n.toLowerCase());
    if (new Set(all).size !== all.length) throw Error('each account has one part');
    return args;
}

if (import.meta.main) {
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, supplier: supplierName, bandits, thugs, cap, fromQuest } = parseKnockoutArgs(process.argv.slice(2));
    let stopFlag = false, over = false, relogging = false, token = 0, relogs = 0, past = 0, sessStart = 0;
    let main!: Session;
    const helpers: Session[] = [];
    const elapsed = () => past + Math.max(0, main.tick() - sessStart);
    const stopped = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || elapsed() >= cap;
    const check = () => { if (stopped()) throw Error('stopped'); };
    const level = () => main.sdk.getSkill('Thieving')?.baseLevel ?? 1;
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} level=${level()} xp=${main.sdk.getSkillXp('Thieving') ?? 0} hp=${main.sdk.getState()?.player?.hp ?? '-'} relogs=${relogs}`);

    const openMain = async () => {
        const mine = ++token;
        return openBot(account, {
            onStop: async () => { if (mine === token) stopFlag = true; },
            onSessionEnd: async (_s, detail) => { if (!relogging && !over) { stopFlag = true; console.log(`WARN thief session ended: ${detail}`); } },
        });
    };
    const relogSession = async (current: Session): Promise<Session> => {
        relogging = true;
        try {
            const out = await logoutSession(current);
            if (out !== 'logged-out' && out !== 'disconnected') throw Error(`relog logout failed: ${out}`);
            await closeWithin([current], 5000);
            for (let attempt = 0; ; attempt++) {
                try { return await openMain(); } catch (err) {
                    if (attempt >= 3 || !/already logged in|try again|econnreset|timeout/i.test(String(err))) throw err;
                    await Bun.sleep(100);
                }
            }
        } finally { relogging = false; }
    };
    /** Opens the helpers of one house and keeps their sessions in step until the end. */
    const openCrew = async (den: Den, names: readonly string[]): Promise<KnockoutCrew> => {
        const crew: Session[] = [];
        for (const name of names) crew.push(await openBot(name));
        helpers.push(...crew);
        for (const h of crew) void waitUntil(h, () => over, { timeoutTicks: 2 * cap }).catch(() => {});
        return new KnockoutCrew(den, crew);
    };
    const pickUntil = async (crew: KnockoutCrew, goal: number) => {
        const thief = pickSleepers(main, crew);
        try {
            while (level() < goal) { check(); await waitTicks(main, 1); }
        } finally { thief.stop(); }
        console.log(`CREW ${JSON.stringify(crew.stats)}`);
    };

    let ok = false, detail = '';
    const inProcess = fromQuest || externalSupplierName() ? undefined : await openBot(supplierName);
    let supplierDone: Promise<void> | undefined;
    try {
        const banditCrew = await openCrew(BANDIT_DEN, bandits);
        const thugCrew = await openCrew(MENAPHITE_DEN, thugs);
        main = await openMain();
        sessStart = main.tick();
        if (fromQuest) { banditCrew.start(); }
        else {
            let ready = false;
            const arm = startHelperTradeArm(inProcess, main.name, stopped, () => ready);
            try {
                await skipTutorialFast(main, stopped);
                await dropTutorialJunk(main, stopped, 18);
                ready = true;
                await receiveTradeFast(main, inProcess, KNOCKOUT_THIEF_KIT, stopped, arm);
            } finally { arm.close(); }
            supplierDone = settleHelper(inProcess).catch(err => { console.log(`WARN supplier settle: ${String(err)}`); });
            phase('kit');
            const steal = async (goalLevel: number) => {
                const r = await runArdougneStunRelogThieving({ main, cap, initialTicks: elapsed(), goalLevel, dropLoot: true, isStopped: () => stopFlag, relogSession });
                main = r.session; past = r.totalTicks; relogs += r.relogs; sessStart = main.tick();
                if (!r.ok) throw Error(`level ${goalLevel} not reached`);
            };
            await steal(5);
            phase('men');
            await rubTeleport(main, RING_OF_DUELING_IDS, /castle wars/i, p => p.level === 0 && p.worldX >= 2430 && p.worldX <= 2455 && p.worldZ >= 3075 && p.worldZ <= 3105, stopped);
            banditCrew.start();
            await walkDirectNoDetour(main, THIEVING_DIRECT_CWARS_WAYPOINTS, stopped);
            check(); phase('ardougne');
            await steal(LEVEL_BANDITS);
            phase('stalls');
            await rubTeleport(main, RING_OF_DUELING_IDS, /duel arena/i, p => p.level === 0 && p.worldX >= 3300 && p.worldX <= 3330 && p.worldZ >= 3220 && p.worldZ <= 3250, stopped);
        }
        check();
        // The quest keeps this session logged in and hands it back (quest-feud.ts, UNTIL=pockets).
        const handoff = globalThis as { QUEST_SESSION?: Session };
        handoff.QUEST_SESSION = main;
        process.argv.push('UNTIL=pockets');
        await import('./generated/quest-feud');
        handoff.QUEST_SESSION = undefined;
        check(); phase('quest');
        thugCrew.start();
        await walkDirectNoDetour(main, [[3358, 2997, 2]], stopped);
        if (!await passCurtain(main, banditCrew, 'in')) throw Error('no way into the house of the bandits');
        phase('bandits');
        await pickUntil(banditCrew, LEVEL_THUGS);
        phase('bandits done');
        await passCurtain(main, banditCrew, 'out');
        banditCrew.stop();
        await walkDirectNoDetour(main, [[3350, 2960, 2]], stopped);
        if (!await passCurtain(main, thugCrew, 'in')) throw Error('no way into the house of the Menaphites');
        phase('thugs');
        await pickUntil(thugCrew, 99);
        thugCrew.stop();
        ok = level() >= 99;
        phase('end');
    } catch (error) {
        detail = `${String((error as Error)?.stack ?? error).slice(0, 600)} `;
    }
    over = true;
    const totalTicks = elapsed();
    detail += `level=${level()} xp=${main.sdk.getSkillXp('Thieving') ?? 0} totalTicks=${totalTicks} relogs=${relogs} scored=${totalTicks + RELOG_TICKS * relogs} food=${main.sdk.getInventory().filter(i => i.id === OBJ_SHARK).length}`;
    const out = await logoutSession(main).catch(String);
    console.log(`THIEF_LOGOUT ${out}`);
    await supplierDone;
    await finish([main, ...helpers], ok, detail);
}
