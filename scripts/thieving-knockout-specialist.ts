// Thieving 1 to 99 for a new account with helpers: men to level 5, Tribal Totem (level 55) with the bakers' stalls of East Ardougne in
// between, the bandits of Pollnivneach to level 65, The Feud until the second pocket and the Menaphite Thugs to level 99. Bandits and thugs
// sleep under the blackjacks of the helpers (scripts/thieving-knockout-lib.ts). A bandit has his pocket before the quest, a thug after it.
// Usage: bun scripts/thieving-knockout-specialist.ts <thief> <supplier> GUARDS=<4 names> CREW=<4 names> [CAP=1900] [FROM=quest] [UNTIL=totem]
// The supplier stands in Lumbridge with the kit of the thief. The four of GUARDS fight the guards of the market. The four of CREW strike the
// bandits and then the thugs. They log in after the five others logged out, so at most five helpers are online at one time (HELPERS_ONLINE).
// FROM=quest starts a thief of level 45 or more at the Duel Arena with the kit in its pack. UNTIL=totem ends at level 55.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import {
    closeWithin, dropTutorialJunk, finish, logoutSession, OBJ_COINS, OBJ_DUELING_8, OBJ_SHARK, openBot, receiveTradeFast, RING_OF_DUELING_IDS,
    rubTeleport, settle, skipTutorialFast, startHelperTradeArm, waitTicks,
} from './gathering-specialist-lib';
import { helperEnds, keepWayOut, BANDIT_DEN, KnockoutCrew, leadBanditSouth, MENAPHITE_DEN, openWhenFree, passCurtain, pickSleepers, supplierAsks } from './thieving-knockout-lib';
import { completeTotem } from './generated/quest-totem';
import { openQuest } from './generated/quest-lib';
import { warmQuestWalks } from './quest-warm';
import { MarketWatch, stealMarket } from './thieving-market-lib';
import { runArdougneStunRelogThieving, walkDirectNoDetour } from './thieving-specialist';

const GLORY_4 = 1712, GLORY_IDS = [1712, 1710, 1708, 1706], RUN_ON = 153, RUN_VARP = 173, BEER = 1917, SHANTAY_PASS = 1854, WATERSKIN_4 = 1823;
/** The kit of the thief: 13 of the 28 places. Run energy never goes down (Player.ts updateEnergy, NODE_INFINITE_RUN). A drink from a waterskin is the only thing that stops the thirst of the desert. */
export const KNOCKOUT_THIEF_KIT: Readonly<Record<number, number>> = {
    [OBJ_DUELING_8]: 1, [OBJ_COINS]: 1000, [SHANTAY_PASS]: 1, [BEER]: 3, [WATERSKIN_4]: 3, [OBJ_SHARK]: 3, [GLORY_4]: 1,
};
/** Kangai Mau. A walk of the quest to him first looks for a way with teleports, and that search can hold the thief for 1.5 seconds. */
const KANGAI: [number, number, number][] = [[2791, 3182, 3]];
const DEPOT_TO_MARKET: [number, number, number][] = [[2648, 3274, 2], [2656, 3274, 2], [2660, 3278, 2], [2660, 3288, 2], [2663, 3293, 2], [2662, 3306, 2], [2666, 3310, 1]];
/** KNOCKOUT_TRACE=1 prints the tile of the thief in each tick. */
const TRACE = process.env.KNOCKOUT_TRACE === '1' || process.argv.includes('KNOCKOUT_TRACE=1');
const LEVEL_TOTEM = 21, LEVEL_THUGS = 65;
/** The variable of The Feud: its stage is in the lowest five bits, and from this one on the thief talks with no thug any more (their receipt goes to the Operator). */
const FEUD_VARP = 435, FEUD_ASKED = 3, FEUD_PAID = 5;
/** The logged-in ticks that the board adds for one relog. */
const RELOG_TICKS = 6;

export interface KnockoutArgs { account: string; supplier: string; guards: string[]; crew: string[]; cap: number; fromQuest: boolean; until: string }
/** The names come from the arguments, or from SUPPLIER, GUARDS and CREW. A rehearsal gives all helpers in PRACTICE_SUPPLIER and a live launch gives them in SUPPLIER: the supplier, the fighters and four helpers. */
export function parseKnockoutArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = {}): KnockoutArgs {
    const names = argv.filter(a => !a.includes('=') && !a.startsWith('-'));
    const made = (env.PRACTICE_SUPPLIER || env.SUPPLIER || '').split(',').map(n => n.trim()).filter(Boolean);
    const practice: Record<string, string> = made.length >= 7 ? { SUPPLIER: made[0]!, GUARDS: made.slice(1, -4).join(), CREW: made.slice(-4).join() } : {};
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? practice[key] ?? env[key];
    const list = (key: string) => (opt(key) ?? '').split(',').map(n => n.trim()).filter(Boolean);
    const args = { account: names[0] ?? '', supplier: names[1] ?? opt('SUPPLIER') ?? '', guards: list('GUARDS'), crew: list('CREW'), cap: Number(opt('CAP') ?? 1900), fromQuest: opt('FROM') === 'quest', until: opt('UNTIL') ?? '' };
    if (!args.account || args.crew.length < 4) throw Error('usage: <thief> <supplier> GUARDS=<4 names> CREW=<4 names>');
    const all = [args.account, args.supplier, ...args.guards, ...args.crew].filter(Boolean).map(n => n.toLowerCase());
    if (new Set(all).size !== all.length) throw Error('each account has one part');
    return args;
}

if (import.meta.main) {
    const { account, supplier: supplierName, guards, crew: crewNames, cap, fromQuest, until } = parseKnockoutArgs(process.argv.slice(2), process.env);
    // A helper who waits or keeps a door gets no experience and no items. The cap of this script ends the run instead.
    process.env.STALL_TICKS ??= String(cap);
    let opened = false, stopFlag = false, over = false, relogging = false, token = 0, relogs = 0, past = 0, sessStart = 0;
    /** Without a value until the thief is logged in. The login of a helper or of the thief itself can fail before that. */
    let main!: Session;
    const helpers: Session[] = [];
    const elapsed = () => past + (opened ? Math.max(0, main.tick() - sessStart) : 0);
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
    /** A helper logs out while the thief goes on. */
    let online = 0, peak = 0;
    const gone = new Set<Session>();
    const left = (s: Session) => { if (!gone.has(s)) { gone.add(s); online--; } };
    /** Waits for ticks until `done`, so that practice does not hold the ticks of this session for two seconds. The end of the session ends the wait. */
    const keepInStep = async (s: Session, done: () => boolean): Promise<void> => {
        try { await waitUntil(s, done, { timeoutTicks: 2 * cap }); } catch { /* the session is over */ }
    };
    const crews: KnockoutCrew[] = [], lost = new Set<Session>();
    let market: MarketWatch | undefined;
    const lostHelper = (s: Session): void => {
        left(s); lost.add(s);
        market?.lose(s);
        for (const c of crews) c.lose(s);
        // The run ends where nobody can do the work: without the kit, or without a crew.
        if ((s === inProcess && !supplierDone) || crews.at(-1)?.left === 0) stopFlag = true;
    };
    const newCrew = (...args: ConstructorParameters<typeof KnockoutCrew>): KnockoutCrew => {
        const c = new KnockoutCrew(...args);
        crews.push(c);
        for (const s of lost) c.lose(s);
        return c;
    };
    /** `inStep`: the session waits for ticks from its first one until this is true. */
    const openHelper = async (name: string, inStep: () => boolean = () => false): Promise<Session> => {
        const s = await openWhenFree(() => openBot(name, helperEnds({ lost: lostHelper, home: sendHome, over: () => over, log: line => console.log(line) })),
            { stopped: () => over || stopped(), log: line => console.log(line) });
        peak = Math.max(peak, ++online);
        void keepInStep(s, inStep);
        return s;
    };
    /** A helper leaves his fight and logs out. His lines get a mark, because the receipt of a run counts the lines LOGOUT and RESULT of the thief. */
    const sendHome = async (s: Session): Promise<void> => {
        try {
            if (!await settle([s], true, 'helper done', { log: line => console.log(`HELPER ${line}`) })) console.log(`WARN helper ${s.name} did not log out`);
        } catch (err) { console.log(`WARN helper ${s.name}: ${String(err)}`); }
        left(s);
    };
    let banditsIn: Promise<KnockoutCrew> | undefined;
    const openBandits = (): Promise<KnockoutCrew> => {
        if (!banditsIn) {
            banditsIn = (async () => {
                const sessions: Session[] = [];
                for (const name of crewNames) {
                    if (over) throw Error('the run is over');
                    const h = await openHelper(name).catch(err => { console.log(`WARN no login of helper ${name}: ${String(err)}`); });
                    if (h) { sessions.push(h); helpers.push(h); }
                }
                if (!sessions.length) throw Error('no helper for the bandits');
                const crew = newCrew(BANDIT_DEN, sessions, [], sendHome);
                crew.start();
                return crew;
            })();
            // A failure shows where the thief needs the crew.
            banditsIn.catch(() => {});
        }
        return banditsIn;
    };
    const pickUntil = async (crew: KnockoutCrew, goal: number) => {
        const thief = pickSleepers(main, crew);
        try {
            while (level() < goal) { check(); await waitTicks(main, 1); }
        } finally { thief.stop(); }
        console.log(`CREW ${JSON.stringify(crew.stats)}`);
    };

    /** Keeps the thief running. */
    const keepRunning = (s: Session): (() => void) => {
        let clicked = -99;
        return s.onTick(() => {
            const p = s.sdk.getState()?.player, t = s.tick(), client = s.client as unknown as { var?: number[] };
            if (!p) return;
            if (TRACE) console.log(`THIEF ${elapsed()} ${p.worldX},${p.worldZ},${p.level} run=${client.var?.[RUN_VARP]}/${p.runEnergy} hp=${p.hp}${s.sdk.getDialog()?.isOpen ? ' dialog' : ''}`);
            if (client.var?.[RUN_VARP] !== 1 && p.runEnergy >= 5 && t - clicked >= 3) { clicked = t; void s.direct({ type: 'clickComponent', componentId: RUN_ON, reason: 'SDK' }); }
        });
    };

    /** Tribal Totem gives 44,375 experience: level 55. The bakers' stalls of the market bring the thief to the level that it needs. */
    const totemLeg = async () => {
        const karamja = () => rubTeleport(main, GLORY_IDS, /karamja/i, p => p.level === 0 && p.worldX >= 2905 && p.worldX <= 2930 && p.worldZ >= 3165 && p.worldZ <= 3185, stopped);
        void settleSupplier();
        await karamja();
        phase('karamja');
        const q = await openQuest({ session: main, cap: 1000, eatAt: 6, burst: true, keepAlive: true });
        try {
            await walkDirectNoDetour(main, KANGAI, stopped);
            await completeTotem(q, undefined, {
                stage: 0,
                train: async () => {
                    phase('depot');
                    await walkDirectNoDetour(main, DEPOT_TO_MARKET, stopped);
                    console.log(`MARKET_DONE ${JSON.stringify(await stealMarket(main, LEVEL_TOTEM, stopped, !!process.env.KNOCKOUT_TRACE))}`);
                    marketDone();
                    check();
                    phase('stalls');
                },
                home: async () => { phase('totem'); await karamja(); await walkDirectNoDetour(main, KANGAI, stopped); },
            });
        } finally { await q.dispose(); }
        phase('reward');
    };

    await warmQuestWalks({ x: 2918, z: 3176 }, { x: 2791, z: 3182 });
    let ok = false, detail = '', marketDone = () => {}, stopRunning = () => {}, closeThugs = async () => {};
    let inProcess: Session | undefined;
    let supplierDone: Promise<void> | undefined;
    const settleSupplier = () => supplierDone ??= inProcess ? sendHome(inProcess) : Promise.resolve();
    try {
        if (!fromQuest) inProcess = await openHelper(supplierName, () => opened);
        const fighters: Session[] = [];
        if (!fromQuest) for (const name of guards) fighters.push(await openHelper(name));
        helpers.push(...fighters);
        const watch = new MarketWatch(fighters);
        market = watch;
        watch.start();
        marketDone = () => {
            watch.stop();
            void Promise.all([settleSupplier(), ...fighters.map(sendHome)]).then(() => { if (until !== 'totem') void openBandits(); });
        };
        main = await openMain();
        sessStart = main.tick();
        opened = true;
        if (fromQuest) stopRunning = keepRunning(main);
        else {
            const supplier = inProcess!;
            let readyAt = Infinity;
            const arm = startHelperTradeArm(inProcess, main.name, stopped, () => supplierAsks(supplier.tick() - readyAt), new Set(Object.keys(KNOCKOUT_THIEF_KIT).map(Number)));
            try {
                await skipTutorialFast(main, stopped);
                await dropTutorialJunk(main, stopped, 18);
                readyAt = supplier.tick();
                await receiveTradeFast(main, inProcess, KNOCKOUT_THIEF_KIT, stopped, arm);
            } finally { arm.close(); }
            phase('kit');
            const steal = async (goalLevel: number) => {
                const r = await runArdougneStunRelogThieving({ main, cap, initialTicks: elapsed(), goalLevel, dropLoot: true, isStopped: () => stopFlag, relogSession });
                main = r.session; past = r.totalTicks; relogs += r.relogs; sessStart = main.tick();
                if (!r.ok) throw Error(`level ${goalLevel} not reached`);
            };
            await steal(5);
            phase('men');
            stopRunning = keepRunning(main);
            await totemLeg();
            check();
            if (until === 'totem') { ok = true; throw Error('the part is done'); }
            await rubTeleport(main, RING_OF_DUELING_IDS, /duel arena/i, p => p.level === 0 && p.worldX >= 3300 && p.worldX <= 3330 && p.worldZ >= 3220 && p.worldZ <= 3250, stopped);
        }
        check();
        const feudStage = () => ((main.client as unknown as { var?: number[] }).var?.[FEUD_VARP] ?? 0) & 31;
        openBandits();
        let wayOut = (): void => {};
        let thugCrew: KnockoutCrew | undefined, atThugs: Promise<void> | undefined;
        // The quest keeps this session logged in and hands it back (quest-feud.ts, UNTIL=pockets).
        const handoff = globalThis as { QUEST_SESSION?: Session; FEUD_ON_ARRIVAL?: () => Promise<void>; FEUD_BANDIT?: () => { x: number; z: number } | undefined };
        handoff.QUEST_SESSION = main;
        handoff.FEUD_ON_ARRIVAL = async () => {
            phase('desert');
            const crew = await openBandits();
            await walkDirectNoDetour(main, [[3357, 2997, 1]], stopped);
            if (!await passCurtain(main, crew, 'in')) throw Error('no way into the house of the bandits');
            phase('bandits');
            await pickUntil(crew, LEVEL_THUGS);
            phase('bandits done');
            await passCurtain(main, crew, 'out');
            // The same four go on to the thugs. The last one first leads a bandit to the thief, until the bandits have their receipt.
            const next = newCrew(MENAPHITE_DEN, crew.helpers, crew.helpers.map((_, i) => i), sendHome), last = crew.helpers.length - 1;
            thugCrew = next;
            closeThugs = () => next.retire(sendHome);
            next.start();
            wayOut = keepWayOut(main, next);
            atThugs = crew.retire(async (s, i) => {
                if (i === last) {
                    const lead = leadBanditSouth(s);
                    handoff.FEUD_BANDIT = lead.at;
                    await waitUntil(main, () => feudStage() >= FEUD_PAID || over, { timeoutTicks: cap });
                    lead.stop();
                    handoff.FEUD_BANDIT = undefined;
                }
                await walkDirectNoDetour(s, [[MENAPHITE_DEN.away.x, MENAPHITE_DEN.away.z, 2]], () => over);
                // The thugs go to sleep when the thief needs no talk with them.
                await waitUntil(main, () => feudStage() >= FEUD_ASKED || over, { timeoutTicks: cap });
                next.join(i);
            }).catch(err => { console.log(`WARN way to the thugs: ${String(err)}`); });
        };
        process.argv.push('UNTIL=pockets');
        await import('./generated/quest-feud');
        handoff.QUEST_SESSION = undefined;
        check(); phase('quest');
        await atThugs;
        if (!thugCrew) throw Error('no crew for the thugs');
        await walkDirectNoDetour(main, [[3350, 2960, 2]], stopped);
        wayOut();
        if (!await passCurtain(main, thugCrew, 'in')) throw Error('no way into the house of the Menaphites');
        stopRunning();
        phase('thugs');
        await pickUntil(thugCrew, 99);
        ok = level() >= 99;
        phase('end');
    } catch (error) {
        detail = `${String((error as Error)?.stack ?? error).slice(0, 600)} `;
    }
    over = true;
    if (!opened) {
        // The clock of the thief did not start here, so the error is all that this run has to tell.
        console.log(`WARN the thief did not log in: ${detail}`);
        if (inProcess) await settleSupplier();
        await Promise.all(helpers.map(sendHome));
        await finish([], false, detail);
    }
    const totalTicks = elapsed();
    detail += `level=${level()} xp=${main.sdk.getSkillXp('Thieving') ?? 0} totalTicks=${totalTicks} relogs=${relogs} scored=${totalTicks + RELOG_TICKS * relogs} food=${main.sdk.getInventory().filter(i => i.id === OBJ_SHARK).length}`;
    const out = await logoutSession(main).catch(String);
    console.log(`THIEF_LOGOUT ${out}`);
    if (!fromQuest) await settleSupplier();
    await closeThugs().catch(err => { console.log(`WARN thug crew: ${String(err)}`); });
    console.log(`HELPERS_ONLINE peak=${peak}`);
    // A login of the crew that still goes on ends first, so that no helper stays online.
    await banditsIn?.catch(() => {});
    await Promise.all(helpers.map(sendHome));
    await finish([main], ok, detail);
}
