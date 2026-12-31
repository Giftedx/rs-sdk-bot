// Thieving 1 to 99 for a new Iron Man who works alone and gets nothing from anybody: the men of Lumbridge to level 25, the warriors
// of Al Kharid to level 45 (their coins pay the camels), The Feud until the blackjack, the bandits of Pollnivneach to level 65 and
// the Menaphite Thugs to level 99, one at a time in a closed house (scripts/iron-thief-lib.ts).
// Usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs] [GOAL=99] [TICKS=<limit of a bench stage>] [CLOCK=<practice account>] [THIEF_TRACE=1]
// BUY=scimitar: no quest. The coins of the warriors buy Zeke's mithril scimitar, and the thief stops there (the first step of DefenceOnly and StrengthOnly).
// Bench: extra:iron-thief-route plays all of it, extra:iron-thief-row as the row of the live order, and extra:iron-thief-quest,
// extra:iron-thief-bandits, extra:iron-thief-thugs and extra:iron-thief-scimitar one stage each.
// CLOCK: an idle account of the practice server. Its world stands still while nobody is logged in, and the thief stays out after a failed blow.
import { existsSync } from 'node:fs';
import type { Session } from '../packages/core/src/inprocess';
import { finish, logoutSession, OBJ_COINS, openBot, skipTutorialFast } from './gathering-specialist-lib';
import { BREAD, buyKebabs, buyScimitar, buyTownKebabs, chooseStartStage, insidePalace, karimWay, KEBAB, knockOutAlone, mealsLeft, palaceWay, passTollGate, pickAwake, SHRIMPS, Table, thiefPlannedLowHp, thiefStats, walkCorners, type ThiefOwner } from './iron-thief-lib';
import { RELOG_GATE_WAIT, RELOG_REOPEN, relogSession } from '../packages/core/src/bot';
import { setLoginWait } from '../packages/core/src/relog-chain';
import { gateSoloWorker } from '../packages/core/src/ironman-ground';
import { holdSessionEater } from '../packages/core/src/sustain';
import { hpFloorOf } from '../packages/core/src/hp-floor';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { waitUntil } from '../packages/core/src/ticks';
import { offlineClock, type OfflineClock } from '../packages/core/src/wait-offline';
import { BANDIT_DEN, BLACKJACK_OAK, MENAPHITE_DEN } from './thieving-knockout-lib';
import { walkDirectNoDetour } from './thieving-specialist';
import { FEUD_ITEM, FEUD_THIEVING } from '../packages/workers/src/quest/feud';
import { waitTicks } from '../packages/core/src/ticks';

/** The coins of the way: the camels 500, a pass 5, three beers, the urchin and the wine for the failed blows. The gate of Al Kharid takes 10 before that. */
export const FEUD_COINS = 560;
export const GATE_COINS = 10;
const LEVEL_WARRIORS = 25, LEVEL_BANDITS = 45, LEVEL_THUGS = 65;
const RELOG_TICKS = 6;
/** A bandit whom he leads out goes with him to this tile. The helpers of scripts/thieving-knockout-lib.ts take a longer way. */
const HIS_BANDIT_DEN = { ...BANDIT_DEN, away: { x: 3359, z: 2995 } };
/** A man hits 1 at most, and a logout ends his attack, so a thief without meals still works among them down to this. */
const MEN_LINE = 2;
const TO_GATE = [[3222, 3219], [3235, 3225], [3254, 3226], [3267, 3227]] as const, TO_KARIM = [[3274, 3227], [3277, 3205], [3275, 3190], [3274, 3183]] as const;
/** About 20 picks of a warrior fail on the way to level 45, 2 hitpoints each, and a kebab gives 4 or 5. The desert takes some more. */
const KEBABS = 16, DESERT_MEALS = 7, TOWN_MEALS = 11, THUG_MEALS = 20;
/** The starter sword, the bow and its arrows, and the runes that Waterfall Quest takes: these stay in the pack. */
const QUEST_KIT: readonly number[] = [1277, 841, 882, 555, 556, 557];
/** Zeke takes 1,040, the gate 10 on the way back, and the rest buys the small things of Waterfall Quest. */
const SCIMITAR_COINS = 1_100;
/** A failure with a warrior costs 2. Without a meal he robs only above 6 hitpoints, so a failure leaves 5, above the 4 of the HP floor. */
const WARRIOR_DAMAGE = 2, PALACE_SPARE = 6;
/**
 * A production server refuses the 5th login of one device in a row with less than 15 seconds between them, unless its owner set another limit
 * (engine World.ts loginDeviceAttempts). The live server took 15 in a row, so the thief pauses after 12. Time offline costs nothing on the board.
 */
const LOGIN_CHAINS = [{ most: 12, gapMs: 15_500 }];

/** The starter sword, the bow and its arrows. */
const STARTER_WEAPONS: readonly number[] = [1277, 841, 882];
/** More kebabs than this fill the pack before the reward of Waterfall Quest, which needs 5 free places. */
const QUEST_MEALS = 6;
/** The kebabs for the picks that still pay `coins`: a pick pays 18, about one in three fails and costs 2 hitpoints, and a kebab heals 3 or 7. */
export const mealsToGo = (coins: number): number => Math.max(4, Math.ceil(coins / 18 * 0.35) + 3);

export interface IronThiefArgs { account: string; cap: number; from: 'start' | 'quest' | 'bandits' | 'thugs'; goal: number; ticks: number; clock: string; buy: boolean; meals: number }
export function parseIronThiefArgs(argv: readonly string[]): IronThiefArgs {
    const opt = (key: string) => argv.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const account = argv.find(a => !a.includes('=') && !a.startsWith('-')) ?? '';
    const from = (opt('FROM') ?? 'start') as IronThiefArgs['from'];
    if (!account || !['start', 'quest', 'bandits', 'thugs'].includes(from)) throw Error('usage: bun scripts/iron-thief.ts <account> [CAP=2700] [FROM=quest|bandits|thugs]');
    return { account, cap: Number(opt('CAP') ?? 2700), from, goal: Number(opt('GOAL') ?? 99), ticks: Number(opt('TICKS') ?? Infinity), clock: opt('CLOCK') ?? '', buy: opt('BUY') === 'scimitar', meals: Number(opt('MEALS') ?? KEBABS) };
}

if (import.meta.main) {
    gateSoloWorker();
    const { account, cap, from, goal, ticks, clock: clockName, buy, meals } = parseIronThiefArgs(process.argv.slice(2));
    let stopFlag = false, over = false, relogging = false, relogs = 0, past = 0, sessStart = 0, lowest = 99, planned = false, leaving = false, paused = 0, failedAt = -Infinity, offlineTicks = 0, enough = Infinity;
    let main!: Session, clock: Session | undefined;
    const elapsed = () => past + Math.max(0, main.tick() - sessStart);
    const stopRequested = () => stopFlag || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all');
    const stopped = () => stopRequested() || elapsed() >= cap;
    const hp = () => main.sdk.getState()?.player?.hp ?? 99;
    const check = () => { lowest = Math.min(lowest, hp()); if (stopped()) throw Error('stopped'); };
    const level = () => main.sdk.getSkill('Thieving')?.baseLevel ?? 1;
    const xp = () => main.sdk.getSkillXp('Thieving') ?? 0;
    const coins = () => main.sdk.getInventory().find(i => i.id === OBJ_COINS)?.count ?? 0;
    const phase = (name: string) => console.log(`PHASE ${name} tick=${elapsed()} level=${level()} xp=${xp()} hp=${hp()} coins=${coins()} relogs=${relogs}`);
    /**
     * The loops eat before the next failure could take the last hitpoint. Without a meal the plan still covers the damage of the
     * thief's own failure, until his logout or his next step. After that the guards of the session act as usual.
     */
    const guardFloor = (s: Session) => {
        holdSessionEater(s.sdk);
        hpFloorOf(s)?.configure({ plannedLowHp: () => thiefPlannedLowHp({ session: s, leaving, planned, failedAt, hp: hp(), enough }) });
    };
    const openMain = async () => {
        const s = await openBot(account, {
            onStop: async () => { stopFlag = true; },
            onSessionEnd: async (_s, detail) => { if (!relogging && !over) { stopFlag = true; console.log(`WARN thief session ended: ${detail}`); } },
        });
        guardFloor(s);
        return s;
    };
    /** The login of a relog again, after a refusal that ends by itself. */
    const reopen = async (old: Session, beforeLogin: () => Promise<void>): Promise<Session> => {
        setLoginWait(account, beforeLogin);
        try { return await (old as unknown as { [RELOG_REOPEN]: () => Promise<Session> })[RELOG_REOPEN](); } finally { setLoginWait(account, null); }
    };
    /** A practice world stands still with nobody logged in, so there an offline wait runs it through the save port. */
    let offline: OfflineClock | null = null;
    const practice = process.env.SIM_LOCKSTEP === '1';
    const now = () => clock ? clock.tick() * LIVE_TICK_MS : offline ? (elapsed() + offlineTicks) * LIVE_TICK_MS : Date.now();
    const chains = LOGIN_CHAINS.map(() => ({ n: 0, last: -Infinity }));
    const pauseOffline = async (ms: number) => {
        if (!(ms > 0)) return;
        const ticks = Math.ceil(ms / LIVE_TICK_MS);
        if (clock) await waitTicks(clock, ticks);
        else if (offline) { await offline.wait(ticks); offlineTicks += ticks; }
        else await Bun.sleep(ms);
    };
    /** Waits until the login limits of the server take one more login, and counts it. */
    const paceLogin = async (): Promise<void> => {
        const pause = Math.max(0, ...chains.map((c, i) => c.n >= LOGIN_CHAINS[i]!.most ? c.last + LOGIN_CHAINS[i]!.gapMs - now() : 0));
        if (pause > 0) { paused += pause; await pauseOffline(pause); }
        chains.forEach((c, i) => { c.n = now() - c.last >= LOGIN_CHAINS[i]!.gapMs - 100 ? 1 : c.n + 1; c.last = now(); });
    };
    const owner: ThiefOwner = {
        lateMeals: buy,
        session: () => main, check, level,
        failed: () => { failedAt = main.tick(); },
        relog: async (away = 0) => {
            relogging = true;
            const old = main;
            let until = 0;
            setLoginWait(account, null);
            // It runs after the fleet's claim and straight before the connection, so the gaps are those that the server sees.
            const beforeLogin = async () => { until ||= now() + away * LIVE_TICK_MS; await pauseOffline(until - now()); await paceLogin(); };
            try {
                for (let attempt = 0; ; attempt++) {
                    try { main = attempt === 0 ? await relogSession(old, { beforeLogin }) : await reopen(old, beforeLogin); break; } catch (err) {
                        // The thief is offline, so a wait costs no tick: for the server's login limit and for a place under the
                        // fleet's cap that another login took.
                        const text = String(err), limit = /attempts exceeded/i.test(text), place = /fleet accounts are online/i.test(text) || RELOG_GATE_WAIT.test(text);
                        if (attempt >= 36 || stopRequested() || !(limit || place)) throw err;
                        console.log(`WARN login ${attempt + 1} waits: ${text.slice(0, 160)}`);
                        await Bun.sleep(limit ? (attempt < 2 ? 16_000 : 61_000) : 5_000);
                    }
                }
                past += Math.max(1, old.tick() - sessStart);
                relogs++;
                guardFloor(main);
                sessStart = main.tick(); failedAt = -Infinity;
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

    setLoginWait(account, paceLogin);
    let ok = false, detail = '', stageTicks = 0, stageXp = 0;
    const stats = { men: thiefStats(), warriors: thiefStats(), bandits: thiefStats(), thugs: thiefStats() };
    try {
        if (clockName) { clock = await openBot(clockName); void keepClock(clock).catch(() => {}); }
        main = await openMain();
        sessStart = main.tick();
        if (practice && !clock && !(offline = offlineClock({ live: false, tick: () => main.tick() }))) throw Error('this practice world has no save port, so nothing runs it while the thief is offline: give CLOCK=<account>');
        if (from === 'start') {
            await skipTutorialFast(main, stopped);
            const pos = () => { const p = main.sdk.getState()?.player; return p ? { x: p.worldX, z: p.worldZ } : null; };
            const toKarim = () => walkCorners(main, karimWay(pos()), 2, stopped);
            const toPalace = async () => {
                if (await walkCorners(main, palaceWay(pos()), 2, stopped) || insidePalace(pos()) || stopped()) return;
                if (hpFloorOf(main)?.escaping()) throw Error('hp floor: the session escapes on the way to Al Kharid palace');
                throw Error('could not reach Al Kharid palace');
            };
            const starved = () => !mealsLeft(main) && hp() <= 2;
            const stage = chooseStartStage({ pos: pos(), buy, level: level(), coins: coins(), meals: mealsLeft(main), warriorLevel: LEVEL_WARRIORS, banditLevel: LEVEL_BANDITS, scimitarCoins: SCIMITAR_COINS, feudCoins: FEUD_COINS });
            phase('tutorial');
            if (stage === 'lumbridge') {
                planned = true; enough = MEN_LINE;
                await pickAwake(owner, /^(man|woman)$/i, 1, () => (level() >= LEVEL_WARRIORS && coins() >= GATE_COINS + meals) || (starved() && coins() >= GATE_COINS + 8), stats.men);
                if (coins() < GATE_COINS) throw Error('no meal left, and no coins for the gate');
                planned = false; enough = Infinity;
                // Out of meals after many failures: nobody of Lumbridge attacks him, and the kebabs stand 80 tiles away.
                leaving = starved();
                phase('men');
                for (let i = 0; i < 6; i++) {
                    const junk = main.sdk.getInventory().filter(x => ![OBJ_COINS, BREAD, SHRIMPS, KEBAB, ...(buy ? QUEST_KIT : [])].includes(x.id)).slice(0, 5);
                    if (!junk.length) break;
                    await Promise.all(junk.map(x => main.direct({ type: 'dropItem', slot: x.slot, reason: 'SDK' })));
                    await waitTicks(main, 1);
                }
                await walkCorners(main, TO_GATE, 2, stopped);
                await passTollGate(main, check);
                // With a full pack of kebabs most plays need no second walk to Karim. So the bread and the shrimps go first and leave their places.
                const snack = new Table(main), offSnack = meals > KEBABS ? main.onTick(() => { snack.keep(6); }) : () => {};
                try { await walkCorners(main, TO_KARIM, 2, stopped); } finally { offSnack(); }
                await buyKebabs(main, Math.min(meals, coins(), 28 - main.sdk.getInventory().length), check);
                leaving = false;
            } else if (stage === 'karim') {
                leaving = true;
                await toKarim();
                const need = buy && meals > KEBABS && level() >= LEVEL_WARRIORS ? mealsToGo(SCIMITAR_COINS - coins()) : meals;
                await buyKebabs(main, Math.min(meals, need, coins(), 28 - main.sdk.getInventory().length), check);
                leaving = false;
            }
            if (stage !== 'after-warriors') {
                // Bad luck with the first men: those of Al Kharid give the rest, beside the kebabs.
                if (level() < LEVEL_WARRIORS) {
                    planned = true; enough = MEN_LINE;
                    await pickAwake(owner, /^man$/i, 1, () => level() >= LEVEL_WARRIORS && coins() >= KEBABS, stats.men);
                    planned = false; enough = Infinity;
                    await toKarim();
                    await buyKebabs(main, KEBABS, check);
                }
                const table = new Table(main), offTable = main.onTick(() => table.keep(6));
                try {
                    await toPalace();
                    await waitUntil(main, () => (main.sdk.getState()?.player?.hp ?? 0) > 6 || !mealsLeft(main), { timeoutTicks: 9 });
                } finally { offTable(); }
                phase('palace');
                planned = true;
                while (!await pickAwake(owner, /^al-kharid warrior$/i, WARRIOR_DAMAGE, () => buy ? coins() >= SCIMITAR_COINS : level() >= LEVEL_BANDITS && coins() >= FEUD_COINS, stats.warriors, PALACE_SPARE)) {
                    // Nobody attacks him on the way to the kebabs, and without them he cannot go on.
                    leaving = true;
                    await toKarim();
                    await buyKebabs(main, Math.min(TOWN_MEALS, coins(), meals > KEBABS ? mealsToGo(SCIMITAR_COINS - coins()) : TOWN_MEALS), check);
                    leaving = false;
                    if (!mealsLeft(main)) throw Error('no coins for a meal');
                    await toPalace();
                }
                planned = false;
            }
            if (!buy && mealsLeft(main) < DESERT_MEALS) {
                leaving = true;
                await toKarim();
                await buyKebabs(main, TOWN_MEALS, check);
                leaving = false;
            }
            phase('warriors');
            if (buy) {
                // The quest after this stage starts with full hitpoints, because its guards do not count a kebab as food.
                const full = main.sdk.getState()?.player?.maxHp ?? 10;
                leaving = true;
                if (hp() < full - 2 && mealsLeft(main) < 2) { await toKarim(); await buyKebabs(main, 3, check); }
                else if (insidePalace(pos())) await walkCorners(main, [[3291, 3180]], 1, stopped);
                const plate = new Table(main), offPlate = main.onTick(() => plate.keep(full - 1));
                try {
                    await walkCorners(main, [[3288, 3189]], 2, stopped);
                    await waitUntil(main, () => hp() >= full || !mealsLeft(main), { timeoutTicks: 24 });
                } finally { offPlate(); }
                leaving = false;
                if (!await buyScimitar(main, check)) console.log('WARN Zeke sold no scimitar, so the starter sword stays');
                else if (meals > KEBABS) {
                    // The scimitar takes the place of the starter weapons, and each of them costs a drop and a take at the tomb of Glarial.
                    const pack = main.sdk.getInventory(), spare = [...pack.filter(i => STARTER_WEAPONS.includes(i.id)), ...pack.filter(i => i.id === KEBAB).slice(QUEST_MEALS)];
                    for (let i = 0; i < spare.length; i += 5) {
                        await Promise.all(spare.slice(i, i + 5).map(x => main.direct({ type: 'dropItem', slot: x.slot, reason: 'SDK' })));
                        if (i + 5 < spare.length) await waitTicks(main, 1);
                    }
                }
                phase('scimitar');
            }
        }
        check();
        if (!buy && (from === 'start' || from === 'quest')) {
            if (level() < FEUD_THIEVING) throw Error(`The Feud needs Thieving ${FEUD_THIEVING}`);
            const handoff = globalThis as { QUEST_SESSION?: Session; QUEST_FLAGS?: string[] };
            handoff.QUEST_SESSION = main;
            handoff.QUEST_FLAGS = ['UNTIL=pockets', 'ARMED=1'];
            await import('./generated/quest-feud');
            handoff.QUEST_SESSION = undefined;
            handoff.QUEST_FLAGS = undefined;
            guardFloor(main);
            check(); phase('quest');
        }
        const t0 = elapsed(), x0 = xp();
        const limit = () => elapsed() - t0 >= ticks;
        if (!buy) await wear(FEUD_ITEM.oakBlackjack ?? BLACKJACK_OAK);
        if (!buy && from !== 'thugs' && level() < LEVEL_THUGS) {
            await walkDirectNoDetour(main, [[3357, 2997, 2]], stopped);
            phase('bandits');
            planned = true;
            await knockOutAlone(owner, HIS_BANDIT_DEN, () => level() >= Math.min(goal, LEVEL_THUGS) || limit(), stats.bandits);
            planned = false;
            phase('bandits done');
        }
        if (!buy && from !== 'bandits') {
            await walkDirectNoDetour(main, [[3351, 2960, 2]], stopped);
            // Ali sells kebabs between the two houses. The thugs take about 20 blows that fail, and a meal pays for one or two.
            if (from !== 'thugs') await buyTownKebabs(main, undefined, Math.min(THUG_MEALS - mealsLeft(main), Math.floor(coins() / 3)), check);
            phase('thugs');
            planned = true;
            await knockOutAlone(owner, MENAPHITE_DEN, () => level() >= goal || limit(), stats.thugs);
        }
        stageTicks = elapsed() - t0; stageXp = xp() - x0;
        ok = buy || level() >= goal || limit();
        phase('end');
    } catch (error) {
        // Without a login the lines below have no session to read, and their own error would hide this one.
        if (!main) throw error;
        detail = `${String((error as Error)?.stack ?? error).slice(0, 600)} `;
    }
    over = true;
    const totalTicks = elapsed(), scored = totalTicks + RELOG_TICKS * relogs;
    console.log(`THIEF_STATS ${JSON.stringify(stats)}`);
    detail += `level=${level()} xp=${xp()} totalTicks=${totalTicks} relogs=${relogs} scored=${scored} lowestHp=${lowest} meals=${mealsLeft(main)} loginPauseS=${Math.round(paused / 1000)} stageXp=${stageXp} stageTicks=${stageTicks} perTick=${(stageXp / Math.max(1, stageTicks + (from === 'start' || from === 'quest' ? 0 : RELOG_TICKS * relogs))).toFixed(1)}`;
    const out = await logoutSession(main).catch(String);
    console.log(`THIEF_LOGOUT ${out}`);
    await finish(clock ? [main, clock] : [main], ok, detail);
}
