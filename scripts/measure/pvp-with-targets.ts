// A PvP route of scripts/aio-pvp.ts with its targets in the world: logs in the target accounts of the run, holds them
// on their tiles (each waits on every tick, so a lockstep engine does not hold the tick for them; they hit back by
// auto-retaliate), and runs the route's own command as a child. The child's RESULT lines come out as ROUTE_RESULT, and
// this script prints one RESULT with the child's verdict and detail, so a bench case passes only when the route does.
// Usage: bun scripts/measure/pvp-with-targets.ts <bot> <target,target,...> <mode> [arg ...] [KEY=value ...]
// The mode and its arguments are those of scripts/aio-pvp.ts; `{targets}` in an argument becomes the first target.
// A mode that is a script (scripts/route/lundail-laws.ts) is a worker that the targets hunt (TARGET_PROFILE, TARGET_SIGHT).
// It runs by the rules of a plan row: a wait it asks for passes logged out, and the hunters go. After another failure it runs
// again, TARGET_TRIES=<n> times in all. TARGET_LANDS=<regex>: the targets log in when a line of the worker matches, as a
// player who teleports in, and run to TARGET_TO=<x,z>. HUNTED_LANDING gives the ticks from the landing to the logout of the worker, and to the first sight of him.
// HUNTED counts the kills, the failed tries, the waits and the logged-in ticks with 6 for each relog.
import { resolve } from 'node:path';
import { finish, openBot, settle } from '../../packages/core/src/bot';
import { isOwnDamage } from '../../packages/core/src/combat-event-cursor';
import { leaveCombat } from '../../packages/core/src/combat-leave';
import { parseStep } from '../../packages/core/src/chain-step';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { childResult, streamChildOutput } from '../../packages/core/src/run-child';
import { SITE_CLEARED_ENV } from '../../packages/core/src/site-census';
import { practiceOfflineWait, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { tickWaits } from '../../packages/core/src/tick-stream';
import { LIVE_TICK_MS } from '../../packages/core/src/websocket-proxy';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { nextTick } from '../../packages/workers/src/pvp/fight';
import { findLongPath } from '../../vendor/rs-sdk/sdk/pathfinding';

const [bot, targetList, mode, ...given] = process.argv.slice(2);
// TARGET_*=value arguments are this harness's settings (TARGET_PROFILE, TARGET_OPTS, TARGET_PRAYER_GUARD, TARGET_SIGHT), not the route's.
const rest = given.filter(a => { const m = a.match(/^(TARGET_[A-Z_]+)=(.*)$/); if (m) process.env[m[1]!] = m[2]!; return !m; });
if (!bot || !targetList || !mode) { console.log('RESULT fail usage: bun scripts/measure/pvp-with-targets.ts <bot> <target,...> <mode> [arg ...]'); process.exit(2); }
const names = targetList.split(',').filter(Boolean);
// The wait for the logins counts as a tick wait: a lockstep engine holds each tick for an account with no waiter.
// The targets stand with no prayer guard (TARGET_PRAYER_GUARD=1 keeps it): a maxed target whose guard switches its
// protection prayer is a duel that a route's short fight cap turns into a coin toss, and the case tests the route.
// The route's child keeps the environment of this process.
// The targets come later, so the site is empty at the first login. SITE_CLEARED=no plays a worker that must see that itself.
const childEnv: Record<string, string | undefined> = { [SITE_CLEARED_ENV]: 'wild-course', ...process.env };
if (process.env.TARGET_PRAYER_GUARD !== '1') process.env.PRAYER_GUARD = '0';
const landsAt = process.env.TARGET_LANDS ? new RegExp(process.env.TARGET_LANDS) : undefined;
const [toX, toZ] = (process.env.TARGET_TO ?? '').split(',').map(Number);
const logIn = async () => {
    tickWaits.active++;
    try { return await Promise.all(names.map(n => openBot(n, { onStop: async () => {} }))); } finally { tickWaits.active--; }
};
const targets = landsAt ? [] : await logIn();
let done = false, kills = 0;
// TARGET_PROFILE=<profile of scripts/pk-spar.ts>: a target that takes a hit from a player fights that player with the
// fight loop on that profile (its kit read from what it wears and carries), as a real target does: it eats, prays,
// hits back and leaves by its glory when the profile says so. With no TARGET_PROFILE a target stands and hits back by
// auto-retaliate. Each target prints `TARGET <name> <outcome>` when its fight ends.
const targetProfile = process.env.TARGET_PROFILE;
/** The tick in which a target first had another player in sight. */
const sawAt = new Map<typeof targets[number], number>();
const defend = targetProfile ? await (async () => {
    const { fightPlayer } = await import('../../packages/workers/src/pvp/fight');
    const { kitFrom } = await import('../../packages/workers/src/pvp/wild-rules');
    const { sparOptions } = await import('../../packages/workers/src/pvp/pk-spar');
    return async (t: typeof targets[number]) => {
        const st = t.sdk.getState();
        const hit = (st?.combatEvents ?? []).find(e => isOwnDamage(e) && e.sourceType === 'other_player');
        // TARGET_SIGHT=<tiles>: a target also takes the nearest other player within that many tiles for its attacker
        // before any hit (a wary target that leaves on sight, with TARGET_OPTS={"flee":true}).
        const sight = Number(process.env.TARGET_SIGHT ?? 0), mates = new Set(names.map(n => n.toLowerCase()));
        const near = sight > 0 ? (st?.nearbyPlayers ?? []).filter(p => !mates.has(p.name.toLowerCase()) && p.distance <= sight).sort((a, b) => a.distance - b.distance)[0] : undefined;
        // TARGET_SIGHT_DELAY=<ticks>: it leaves that many ticks after it first sees one (a human's reaction).
        if (near && !sawAt.has(t)) sawAt.set(t, t.tick());
        const seen = near && t.tick() - sawAt.get(t)! >= Number(process.env.TARGET_SIGHT_DELAY ?? 0) ? near : undefined;
        const by = (hit && st?.nearbyPlayers.find(p => p.index === hit.sourceIndex)) || seen;
        if (!by) return false;
        const o = sparOptions(targetProfile, process.env.TARGET_OPTS, kitFrom(t.sdk.getEquipment(), t.sdk.getInventory()), 900);
        const r = await fightPlayer(t, by.name, { ...o, stop: () => done, log: l => console.log(`[${t.name}] ${l}`) });
        console.log(`TARGET ${t.name} ${r.outcome}`);
        if (r.outcome === 'kill') kills++;
        return r.outcome === 'died' || r.outcome === 'escaped';
    };
})() : null;
/** The way of a target to TARGET_TO, which opens the gates on it. It ends when another player is in sight: `defend` takes over. */
const onWay = new Set<typeof targets[number]>();
const runOn = async (t: typeof targets[number]) => {
    const p = t.sdk.getState()?.player;
    if (!p || !toX || !toZ || onWay.has(t) || Math.max(Math.abs(p.worldX - toX), Math.abs(p.worldZ - toZ)) <= 1) return;
    onWay.add(t);
    const way = findLongPath(0, p.worldX, p.worldZ, toX, toZ).map(w => ({ x: w.x, z: w.z, tol: 2 }));
    void walkPath(await sessionWalker(t), way, { maxTicks: 200, stop: () => done || sawAt.has(t) })
        .then(r => console.log(`TARGET_WAY ${t.name} ${JSON.stringify({ tick: t.tick(), at: [t.sdk.getState()?.player?.worldX, t.sdk.getState()?.player?.worldZ], ...r })}`))
        .catch(e => console.log(`TARGET_WAY ${t.name} ${e}`))
        .finally(() => onWay.delete(t));
};
const standBy = (t: typeof targets[number]) => (async () => {
    while (!done && await nextTick(t)) { if (defend && await defend(t)) break; if (landsAt) await runOn(t); }
})();
const idle = targets.map(standBy);
const root = resolve(import.meta.dir, '..', '..');
if (mode.endsWith('.ts')) {
    const step = parseStep([mode, ...rest].join(' ')), port = Number(process.env.BENCH_SNAPSHOT_PORT), tries = Number(process.env.TARGET_TRIES ?? 1);
    let failed = 0, waits = 0, ticks = 0, result = '', previous: string | undefined;
    let landing: Promise<void> | undefined, landed: number[] = [], runnerOut: number[] = [];
    const land = async () => {
        targets.push(...await logIn());
        landed = targets.map(t => t.tick());
        console.log(`TARGET_LANDED ${targets.map(t => `${t.name} ${t.sdk.getState()?.player?.worldX},${t.sdk.getState()?.player?.worldZ}`).join(' ')}`);
        idle.push(...targets.map(standBy));
    };
    /** runChild, with a look at each piece of the output for the line that brings the targets in. */
    const runTry = async () => {
        const p = Bun.spawn(['bun', step.script, bot, ...step.args], { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...childEnv, ...step.env } });
        const [reported] = await Promise.all([streamChildOutput(p.stdout, text => {
            process.stdout.write(text);
            if (landsAt && !landing && landsAt.test(text)) landing = land();
            if (landed.length && !runnerOut.length && /LOGOUT logged-out/.test(text)) runnerOut = targets.map(t => t.tick());
        }, true), (async () => { for await (const chunk of p.stderr) process.stderr.write(chunk); })()]);
        return childResult(await p.exited, reported, undefined);
    };
    for (;;) {
        const before = landed.length;
        result = await runTry();
        await landing;
        if (landed.length && !before) console.log(`HUNTED_LANDING ${JSON.stringify(targets.map((t, i) => {
            const p = t.sdk.getState()?.player;
            return { ticks: (runnerOut[i] ?? t.tick()) - landed[i]!, at: [p?.worldX, p?.worldZ], sawAt: sawAt.has(t) ? sawAt.get(t)! - landed[i]! : null };
        }))}`);
        ticks += Number(/\bticks=(\d+)/.exec(result)?.[1] ?? 0);
        const wait = shouldWaitOffline(result, waits, previous);
        console.log(`HUNTED_TRY ${JSON.stringify({ kills, wait, result: result.slice(0, 400) })}`);
        previous = result;
        if (wait === null) {
            if (/^RESULT ok(?: |$)/.test(result) || ++failed >= tries) break;
            continue;
        }
        waits++;
        childEnv[SITE_CLEARED_ENV] = 'wild-course';
        if (!done && targets.length) {
            done = true;
            // Monsters of the Wilderness can hold the logout of a target. That is no result of the account under test.
            await Promise.all(targets.map(async t => {
                for (let i = 0; i < 4; i++) if ((await leaveCombat(t, { walkTicks: 60, quietTicks: 25, moves: 4 }).catch(() => undefined))?.quiet !== false) return;
            }));
            await settle(targets, true, 'the target logged out');
        }
        // A world in real time (--wall-clock) has no save port: the wait passes on the clock.
        await (port ? practiceOfflineWait(port, wait) : Bun.sleep(wait * LIVE_TICK_MS));
    }
    done = true;
    console.log(`HUNTED ${JSON.stringify({ kills, failed, waits, ticks: ticks + RELOG_PENALTY_TICKS * (Math.min(failed, tries - 1) + waits) })}`);
    await finish(targets, /^RESULT ok(?: |$)/.test(result), `hunted ${step.script} ${result.replace(/^RESULT (ok|fail) ?/, '')}`);
}
const child = Bun.spawn(['bun', resolve(root, 'scripts/aio-pvp.ts'), bot, mode, ...rest.map(a => a.replaceAll('{targets}', names[0]!))],
    { cwd: root, env: childEnv, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
let last: string | null = null;
const relay = async (stream: ReadableStream<Uint8Array>, write: (s: string) => void) => {
    let carry = '';
    for await (const chunk of stream) {
        const lines = (carry + new TextDecoder().decode(chunk)).split('\n');
        carry = lines.pop() ?? '';
        for (const l of lines) { if (/^RESULT /.test(l)) last = l; write(l.replace(/^RESULT /, 'ROUTE_RESULT ') + '\n'); }
    }
    if (carry) { if (/^RESULT /.test(carry)) last = carry; write(carry.replace(/^RESULT /, 'ROUTE_RESULT ') + '\n'); }
};
await Promise.all([relay(child.stdout, s => process.stdout.write(s)), relay(child.stderr, s => process.stderr.write(s)), child.exited]);
done = true;
await Promise.race([Promise.all(idle), new Promise(r => setTimeout(r, 2000))]);
const verdict = last as string | null;
const routeOk = child.exitCode === 0 && !!verdict && /^RESULT ok\b/.test(verdict);
await finish(targets, routeOk, `pvp ${mode} exit=${child.exitCode} ${verdict ? verdict.replace(/^RESULT (ok|fail) ?/, '') : 'no RESULT from the route'}`);
