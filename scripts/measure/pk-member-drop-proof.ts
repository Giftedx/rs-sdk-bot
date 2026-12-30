// Native practice proof: the nearest member of a squad with no fight fetches the kit of a dead member (squad.ts MemberDrops).
// The case starts after the death. The loser drops its pack on its tile and walks off, so its items are private for 100
// ticks and then public, as after a death (Obj.REVEAL). Gap: after a real death the killer, not the loser, sees them first.
//
// usage: bun scripts/measure/pk-member-drop-proof.ts <near member> <far member> <loser>
import {finish, openBot} from '../../packages/core/src/bot';
import type {Session} from '../../packages/core/src/inprocess';
import {tickWaits} from '../../packages/core/src/tick-stream';
import {nextTick} from '../../packages/workers/src/pvp/fight';
import {hold, MemberDrops} from '../../packages/workers/src/pvp/squad';

const names = process.argv.slice(2);
if (names.length !== 3) throw Error('near member, far member and loser required');
const CAP = 260;
const sessions: Session[] = [];
let proof: Record<string, unknown> & {ok: boolean} = {ok: false};
try {
    tickWaits.active++;
    try {sessions.push(...await Promise.all(names.map(name => openBot(name, {onStop: async () => {}}))));}
    finally {tickWaits.active--;}
    const [near, far, loser] = sessions as [Session, Session, Session];
    for (let n = 0; n < 5; n++) await Promise.all(sessions.map(nextTick));
    const drops = new MemberDrops(() => near.tick()), start = near.tick(), at = loser.sdk.getState()!.player!;
    const lost = loser.sdk.getInventory().map(i => ({id: i.id, slot: i.slot}));
    let done = false;
    const members = [near, far].map(s => {
        const p = s.sdk.getState()!.player!;
        return hold(s, {targets: new Set(['nobody here']), post: {x: p.worldX, z: p.worldZ}, options: {kit: {}}, allies: names, pickup: true, trips: 0, drops,
            deadline: s.tick() + CAP, stopped: () => done || s.tick() - start >= CAP, killsLeft: () => true, log: l => console.log(l)});
    });
    const leave = (async () => {
        for (const item of lost) {await loser.sdk.sendDropItem(item.slot); await nextTick(loser);}
        drops.died(loser.name, {x: at.worldX, z: at.worldZ}, lost.map(i => i.id));
        console.log(`DROP ${lost.length} items at ${at.worldX},${at.worldZ} tick ${near.tick() - start}, left in the pack ${loser.sdk.getInventory().length}`);
        void loser.sdk.sendWalk(at.worldX + 8, at.worldZ, true);
        while (!done && loser.tick() - start < CAP && await nextTick(loser)) { /* Keep the loser waiting in lockstep. */ }
    })();
    const stats = await Promise.all(members);
    done = true;
    await leave;
    const [a, b] = stats.map(s => s.picked);
    proof = {ok: lost.every(i => (a![i.id] ?? 0) > 0) && !Object.keys(b!).length, lost: lost.map(i => i.id), near: a, far: b, ticks: near.tick() - start};
} catch (error) {proof = {ok: false, failure: String(error)};}
console.log(`MEMBER_DROP ${JSON.stringify(proof)}`);
await finish(sessions, proof.ok, `pk-member-drop ${JSON.stringify(proof)}`);
