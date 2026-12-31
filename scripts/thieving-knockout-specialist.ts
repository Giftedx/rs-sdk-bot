// Thieving 1 to 99 for a new account with helpers: Teleother to Camelot, the stalls of Ardougne to level 45 while two fighters hold the guards, The Feud until the second pocket, the
// bandits of Pollnivneach to level 65 and the Menaphite Thugs to level 99, both asleep under the blackjacks of the helpers
// (scripts/thieving-knockout-lib.ts).
// Usage: bun scripts/thieving-knockout-specialist.ts <thief> <supplier> GUARDS=<2 names> BANDITS=<4 names> THUGS=<4 names> [CAP=1900] [FROM=quest]
// The supplier has the kit of the thief, Magic 90 and the runes of one Teleother Camelot (SUPPLIER_CAST_KIT).
// FROM=quest starts a thief of level 45 at the Duel Arena with the kit in its pack.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { waitUntil } from '../packages/core/src/ticks';
import {
    closeWithin, drinkEnergyIfLow, dropTutorialJunk, finish, logoutSession, OBJ_COINS, OBJ_DUELING_8, OBJ_SHARK, openBot, receiveTradeFast, RING_OF_DUELING_IDS,
    rubTeleport, settleHelper, skipTutorialFast, startHelperTradeArm, waitTicks,
} from './gathering-specialist-lib';
import { BANDIT_DEN, KnockoutCrew, MENAPHITE_DEN, passCurtain, pickSleepers, type Den } from './thieving-knockout-lib';
import { completeTotem } from './generated/quest-totem';
import { openQuest } from './generated/quest-lib';
import { MarketWatch, robChest, stealMarket } from './thieving-market-lib';
import { runArdougneStunRelogThieving, walkDirectNoDetour } from './thieving-specialist';

const GLORY_4 = 1712, GLORY_IDS = [1712, 1710, 1708, 1706], EMPTY_VIAL = 229, SUPER_ENERGY_4 = 3016, RUN_ON = 153, RUN_VARP = 173, BEER = 1917, SHANTAY_PASS = 1854, WATERSKIN_4 = 1823;
/** The kit of the thief: 20 of the 28 places, because Tribal Totem needs five. The route runs for about 700 ticks, and one tick of it takes about 0.8% of the energy. A drink from a waterskin is the only thing that stops the thirst (up to 10 hitpoints a time). The camels cost 500, the rest of the quest under 60. */
export const KNOCKOUT_THIEF_KIT: Readonly<Record<number, number>> = {
    [OBJ_DUELING_8]: 1, [OBJ_COINS]: 1000, [SHANTAY_PASS]: 1, [BEER]: 3, [WATERSKIN_4]: 3, [OBJ_SHARK]: 3, [SUPER_ENERGY_4]: 6, [GLORY_4]: 1,
};
/** Two casts of Teleother Camelot: 2 soul runes and 1 law rune each. */
export const SUPPLIER_CAST_KIT: Readonly<Record<number, number>> = { 566: 4, 563: 2 };
const TELEOTHER_CAMELOT = 12455, TELEOTHER_OFFER = 12468, TELEOTHER_ACCEPT = 12566, ACCEPT_AID_ON = 12464, OPTION_AID_VARP = 427;
/** The corners of the shortest way from Camelot to the market of East Ardougne: 209 tiles. */
const CAMELOT_WAY: [number, number, number][] = ([[2753, 3473], [2752, 3472], [2752, 3461], [2749, 3458], [2742, 3458], [2735, 3451], [2735, 3443], [2723, 3431], [2723, 3420], [2720, 3413], [2720, 3402], [2718, 3395], [2718, 3372],
    [2714, 3369], [2710, 3363], [2706, 3358], [2705, 3347], [2704, 3330], [2703, 3325], [2694, 3315], [2693, 3309], [2690, 3306], [2677, 3306], [2668, 3305], [2666, 3308]] as [number, number][]).map(([x, z]) => [x, z, 2]);
const DEPOT_TO_MARKET: [number, number, number][] = [[2648, 3274, 2], [2656, 3274, 2], [2660, 3278, 2], [2660, 3288, 2], [2663, 3293, 2], [2662, 3306, 2], [2666, 3310, 1]];
const LEVEL_TOTEM = 21, LEVEL_BANDITS = 45, LEVEL_THUGS = 65;
/** The logged-in ticks that the board adds for one relog. */
const RELOG_TICKS = 6;

export interface KnockoutArgs { account: string; supplier: string; guards: string[]; bandits: string[]; thugs: string[]; cap: number; fromQuest: boolean; totem: boolean; until: string }
export function parseKnockoutArgs(argv: readonly string[]): KnockoutArgs {
    const names = argv.filter(a => !a.includes('=') && !a.startsWith('-'));
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const list = (key: string) => (opt(key) ?? '').split(',').map(n => n.trim()).filter(Boolean);
    const args = { account: names[0] ?? '', supplier: names[1] ?? '', guards: list('GUARDS'), bandits: list('BANDITS'), thugs: list('THUGS'), cap: Number(opt('CAP') ?? 1900), fromQuest: opt('FROM') === 'quest', totem: opt('WAY') === 'totem', until: opt('UNTIL') ?? '' };
    if (!args.account || args.bandits.length < 4 || args.thugs.length < 4) throw Error('usage: <thief> <supplier> BANDITS=<4 names> THUGS=<4 names>');
    const all = [args.account, ...args.guards, ...args.bandits, ...args.thugs].map(n => n.toLowerCase());
    if (new Set(all).size !== all.length) throw Error('each account has one part');
    return args;
}

if (import.meta.main) {
    process.env.EAT_GUARD ??= '0';
    process.env.FLEE_GUARD ??= '0';
    process.env.PRAYER_GUARD ??= '0';
    const { account, supplier: supplierName, guards, bandits, thugs, cap, fromQuest, totem, until } = parseKnockoutArgs(process.argv.slice(2));
    // A helper who waits or keeps a door gets no experience and no items. The cap of this script ends the run instead.
    process.env.STALL_TICKS ??= String(cap);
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
        // The bandit crew logs out while the thief goes on.
        for (const name of names) crew.push(await openBot(name, { onSessionEnd: async (_s, detail) => { if (!over) console.log(`HELPER_END ${detail}`); } }));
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

    /** Keeps the thief running, and drinks when a dose fits in. A page or a window comes first, because a drink closes it. */
    const keepRunning = (s: Session): (() => void) => {
        let drank = -99, clicked = -99;
        return s.onTick(() => {
            const p = s.sdk.getState()?.player, t = s.tick(), client = s.client as unknown as { mainModalId?: number; var?: number[] };
            if (!p) return;
            if (client.var?.[RUN_VARP] !== 1 && p.runEnergy >= 5 && t - clicked >= 3) { clicked = t; void s.direct({ type: 'clickComponent', componentId: RUN_ON, reason: 'SDK' }); }
            if (t - drank < 4 || s.sdk.getDialog()?.isOpen || (client.mainModalId ?? -1) !== -1) return;
            const vial = s.sdk.getInventory().find(i => i.id === EMPTY_VIAL);
            if (p.runEnergy > 78 && !vial) return;
            drank = t;
            if (vial) void s.direct({ type: 'dropItem', slot: vial.slot, reason: 'SDK' });
            else void drinkEnergyIfLow(s, 78);
        });
    };

    /** The supplier casts Teleother Camelot on the thief, who accepts it. */
    const teleotherCamelot = async (mage: Session) => {
        const there = () => { const p = main.sdk.getState()?.player; return !!p && p.worldX >= 2740 && p.worldX <= 2775 && p.worldZ >= 3465 && p.worldZ <= 3490; };
        const same = (n: string | undefined) => (n ?? '').replace(/[_\s\u00a0-]+/g, ' ').toLowerCase() === main.name.replace(/[_\s\u00a0-]+/g, ' ').toLowerCase();
        let cast = -99, casts = 0, answered = -99;
        await waitUntil(main, () => {
            if (stopped() || there()) return true;
            const t = main.tick(), modal = (main.client as unknown as { mainModalId?: number }).mainModalId;
            if (modal === TELEOTHER_OFFER && t - answered >= 3) { answered = t; void main.direct({ type: 'clickComponent', componentId: TELEOTHER_ACCEPT, reason: 'SDK' }); return false; }
            // The page of the new level makes the thief busy for the spell.
            if (main.sdk.getDialog()?.isOpen) { void main.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); void main.direct({ type: 'closeModal', reason: 'SDK' }); return false; }
            if (t - answered < 6 || t - cast < 11 || casts >= 2) return false;
            const seen = (mage.sdk.getState() as any)?.nearbyPlayers?.find((n: any) => same(n.name));
            if (seen) { cast = t; casts++; void mage.direct({ type: 'spellOnPlayer', playerIndex: seen.index, spellComponent: TELEOTHER_CAMELOT, reason: 'SDK' }); }
            return false;
        }, { timeoutTicks: 40 });
        if (!there()) {
            const said = (s: Session) => (s.sdk.getState() as any)?.gameMessages?.slice(-5).map((m: any) => m.text).join(' / ');
            throw Error(`no Teleother to Camelot: casts=${casts} aid=${(main.client as any)?.var?.[OPTION_AID_VARP]} modal=${(main.client as any)?.mainModalId} mage: ${said(mage)} thief: ${said(main)}`);
        }
    };

    /** Tribal Totem gives 44,375 experience: level 55. The bakers' stalls of the market bring the thief to the level that it needs. */
    const totemLeg = async () => {
        const karamja = () => rubTeleport(main, GLORY_IDS, /karamja/i, p => p.level === 0 && p.worldX >= 2905 && p.worldX <= 2930 && p.worldZ >= 3165 && p.worldZ <= 3185, stopped);
        void settleSupplier();
        await karamja();
        phase('karamja');
        const q = await openQuest({ session: main, cap: 1000, eatAt: 6, burst: true, keepAlive: true });
        try {
            await completeTotem(q, undefined, {
                stage: 0,
                train: async () => {
                    phase('depot');
                    banditCrewStart();
                    await walkDirectNoDetour(main, DEPOT_TO_MARKET, stopped);
                    console.log(`MARKET_DONE ${JSON.stringify(await stealMarket(main, LEVEL_TOTEM, stopped, !!process.env.KNOCKOUT_TRACE))}`);
                    marketDone();
                    phase('stalls');
                },
                home: async () => { phase('totem'); await karamja(); },
            });
        } finally { await q.dispose(); }
        phase('reward');
    };

    let ok = false, detail = '', banditCrewStart = () => {}, marketDone = () => {}, stopRunning = () => {};
    const inProcess = fromQuest ? undefined : await openBot(supplierName);
    let supplierDone: Promise<void> | undefined;
    const settleSupplier = () => supplierDone ??= settleHelper(inProcess).catch(err => { console.log(`WARN supplier settle: ${String(err)}`); });
    try {
        const fighters: Session[] = [];
        if (!fromQuest) for (const name of guards) fighters.push(await openBot(name));
        helpers.push(...fighters);
        for (const h of fighters) void waitUntil(h, () => over, { timeoutTicks: 2 * cap }).catch(() => {});
        const watch = new MarketWatch(fighters);
        watch.start();
        const banditCrew = await openCrew(BANDIT_DEN, bandits);
        const thugCrew = await openCrew(MENAPHITE_DEN, thugs);
        banditCrewStart = () => banditCrew.start();
        marketDone = () => watch.stop();
        main = await openMain();
        sessStart = main.tick();
        if (fromQuest) { stopRunning = keepRunning(main); banditCrew.start(); }
        else {
            let ready = false;
            const arm = startHelperTradeArm(inProcess, main.name, stopped, () => ready, new Set(Object.keys(KNOCKOUT_THIEF_KIT).map(Number)));
            try {
                await skipTutorialFast(main, stopped);
                await dropTutorialJunk(main, stopped, 18);
                ready = true;
                await receiveTradeFast(main, inProcess, KNOCKOUT_THIEF_KIT, stopped, arm);
            } finally { arm.close(); }
            void main.direct({ type: 'clickComponent', componentId: ACCEPT_AID_ON, reason: 'SDK' });
            phase('kit');
            const steal = async (goalLevel: number) => {
                const r = await runArdougneStunRelogThieving({ main, cap, initialTicks: elapsed(), goalLevel, dropLoot: true, isStopped: () => stopFlag, relogSession });
                main = r.session; past = r.totalTicks; relogs += r.relogs; sessStart = main.tick();
                if (!r.ok) throw Error(`level ${goalLevel} not reached`);
            };
            await steal(5);
            phase('men');
            stopRunning = keepRunning(main);
            if (totem) await totemLeg();
            else {
            await teleotherCamelot(inProcess!);
            void settleSupplier();
            phase('camelot');
            banditCrew.start();
            await walkDirectNoDetour(main, CAMELOT_WAY, stopped);
            check(); phase('ardougne');
            const market = await stealMarket(main, LEVEL_BANDITS, stopped, !!process.env.KNOCKOUT_TRACE);
            await robChest(main, LEVEL_BANDITS, stopped);
            watch.stop();
            console.log(`MARKET_DONE kills=${watch.kills} ${JSON.stringify(market)}`);
            if (level() < LEVEL_BANDITS) throw Error(`level ${LEVEL_BANDITS} not reached`);
            phase('stalls');
            }
            if (until === 'totem') { ok = true; throw Error('the part is done'); }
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
        void banditCrew.retire(s => logoutSession(s)).catch(err => { console.log(`WARN bandit crew: ${String(err)}`); });
        await walkDirectNoDetour(main, [[3350, 2960, 2]], stopped);
        if (!await passCurtain(main, thugCrew, 'in')) throw Error('no way into the house of the Menaphites');
        stopRunning();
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
    if (!fromQuest) await settleSupplier();
    await finish([main, ...helpers], ok, detail);
}
