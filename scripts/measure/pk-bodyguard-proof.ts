// Native practice measure of a bodyguard in single-way land. In each group a walker runs south out of the Wilderness, a
// hunter who freezes a runner attacks it, and a guard attacks the hunter. A player who was hit in the last 8 ticks can attack only the player
// who hit him last (pvp_combat.rs2 pvp_in_combat_check), so a guard that keeps hitting the hunter keeps him off the walker.
// The idea is the strike rule of UberMouse conductor/lib/strike-rule.ts (MIT); this code is ours.
// GUARD=0 leaves the guard standing, for the comparison. A helper trip only: help breaks the rules of a strict solo run.
//
// usage: bun scripts/measure/pk-bodyguard-proof.ts <walker> <hunter> <guard> [<walker> <hunter> <guard> ...] PROFILE=<fight profile of the hunter> [GUARD=0|1]
import {finish, openBot, sessionDied} from '../../packages/core/src/bot';
import type {Session} from '../../packages/core/src/inprocess';
import {kitSwitches} from '../../packages/core/src/pk-kits/kits';
import {tickWaits} from '../../packages/core/src/tick-stream';
import {fightPlayer, nextTick, wildernessLevel} from '../../packages/workers/src/pvp/fight';
import {sparOptions} from '../../packages/workers/src/pvp/pk-spar';

const args = process.argv.slice(2).filter(a => !a.includes('='));
const guardOn = (process.argv.find(a => a.startsWith('GUARD='))?.slice(6) ?? process.env.GUARD ?? '1') !== '0';
const profile = process.argv.find(a => a.startsWith('PROFILE='))?.slice(8) ?? '';
if (!profile) throw Error('PROFILE=<fight profile of the hunter> required');
if (!args.length || args.length % 3) throw Error('groups of walker, hunter and guard required');
const CAP = 400;
const level = (s: Session) => wildernessLevel(s.sdk.getState()?.player?.worldZ ?? 0);

async function group(walker: Session, hunter: Session, guard: Session) {
    const start = walker.tick(), born = walker.sdk.getState()?.player;
    let taken = 0, guardTaken = 0, hp = walker.sdk.getState()?.player?.hp ?? 0, guardHp = guard.sdk.getState()?.player?.hp ?? 0;
    const offs = [
        walker.onTick(() => {const now = walker.sdk.getState()?.player?.hp ?? hp; taken += Math.max(0, hp - now); hp = now;}),
        guard.onTick(() => {const now = guard.sdk.getState()?.player?.hp ?? guardHp; guardTaken += Math.max(0, guardHp - now); guardHp = now;}),
    ];
    let over = false;
    const died = () => sessionDied(born, walker.sdk.getState()?.player);
    const stop = () => over || walker.tick() - start >= CAP;
    const log = (s: Session) => (line: string) => console.log(`[${s.name}] ${line}`);
    const kit = kitSwitches('tribrid');
    const until = async (s: Session, run: () => Promise<{outcome: string}>) => {
        let last = '';
        while (!stop()) {
            const tick = s.tick();
            last = (await run()).outcome;
            if (last === 'session ended' || last === 'died' || s.tick() === tick && !await nextTick(s)) break;
        }
        while (!over && await nextTick(s)) { /* Keep the account waiting in lockstep. */ }
        return last;
    };
    const runs = Promise.all([
        until(hunter, () => fightPlayer(hunter, walker.name, {...sparOptions(profile, undefined, kit, CAP), stop, log: log(hunter)})),
        guardOn ? until(guard, () => fightPlayer(guard, hunter.name, {...sparOptions('champion', undefined, kit, CAP), stop, log: log(guard)}))
            : until(guard, async () => ({outcome: 'stood'})),
    ]);
    let ticks = CAP;
    let eaten = 0;
    // The escape of the fight loop: food, protect prayer and the walk south. With no hunter in view it goes on south.
    const escape = until(walker, async () => {
        const p = walker.sdk.getState()?.player;
        if (p && !died() && walker.sdk.getState()?.nearbyPlayers.some(q => q.name.toLowerCase() === hunter.name.toLowerCase())) {
            const r = await fightPlayer(walker, hunter.name, {kit: {}, flee: true, cap: CAP, stop, log: log(walker)});
            eaten += r.eaten;
            return r;
        }
        if (p && !died()) void walker.sdk.sendWalk(p.worldX, p.worldZ - 12, true);
        return {outcome: 'walked'};
    });
    for (;;) {
        if (died() || level(walker) === 0 || stop()) {ticks = walker.tick() - start; break;}
        if (!await nextTick(walker)) break;
    }
    over = true;
    const [, [hunted, guarded]] = await Promise.all([escape, runs]);
    for (const off of offs) off();
    return {guard: guardOn, died: died(), out: !died() && level(walker) === 0, ticks, taken, guardTaken, eaten, hunter: hunted, guarded};
}

const sessions: Session[] = [];
let ok = false;
try {
    tickWaits.active++;
    try {sessions.push(...await Promise.all(args.map(name => openBot(name, {onStop: async () => {}}))));}
    finally {tickWaits.active--;}
    // New practice worlds refuse PvP during the first eight ticks.
    for (let n = 0; n < 10; n++) await Promise.all(sessions.map(nextTick));
    const results = await Promise.all(Array.from({length: args.length / 3}, (_, i) => group(sessions[i * 3]!, sessions[i * 3 + 1]!, sessions[i * 3 + 2]!)));
    for (const r of results) console.log(`BODYGUARD ${JSON.stringify(r)}`);
    ok = results.every(r => r.died || r.out);
    const sum = (f: (r: typeof results[number]) => number) => results.reduce((n, r) => n + f(r), 0);
    console.log(`BODYGUARD_SUM ok=${ok} guard=${guardOn} groups=${results.length} died=${sum(r => Number(r.died))} out=${sum(r => Number(r.out))} taken=${sum(r => r.taken)} guardTaken=${sum(r => r.guardTaken)}`);
} catch (error) {console.log(`BODYGUARD_FAIL ${String(error)}`);}
await finish(sessions, ok, `pk-bodyguard guard=${guardOn}`);
