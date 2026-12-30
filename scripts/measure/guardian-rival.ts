// Practice only: a quest beside a second account that has the same quest foe.
//
// demon, jungle: the second account calls its own foe (the black demon of Glough, the jungle demon of Monkey Madness) and
// stands beside it under the prayer that stops it, until the first account is done. Then the first account starts, and each
// client sees two foes of one name. `MILESTONE rival foe gone` before the kill of the first account means that the script
// waited for the foe of the other player.
//
// guardian: Priest in Peril when another player gets the kill of the temple guardian. The second account fights the
// guardian with bare hands from the start, so the first account comes into a fight of another player. After the kill the
// second account logs out. The first account runs scripts/aio-quester.ts priestperil as a child, and its lines pass through.
// Usage: bun scripts/measure/guardian-rival.ts <bot> <rival> [demon|jungle <arguments of aio-quester.ts>]
import { resolve } from 'node:path';
import { openBot, settle } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { disableAutoRetaliate } from '../../packages/workers/src/pvp/squad';

const [bot, rivalName, scene, ...questArgs] = process.argv.slice(2);
if (!bot || !rivalName || (scene && !['demon', 'jungle'].includes(scene))) { console.log('RESULT fail usage: bun scripts/measure/guardian-rival.ts <bot> <rival> [demon|jungle <arguments>]'); process.exit(2); }
/** A world tick can wait for the route planner of the other session (lockstep ROUTE_HOLD_MS, 45 s). */
const idleMs = 50_000;
const env = { ...process.env };
process.env.STALL_TICKS = '0';
const rival = await openBot(rivalName, { log: line => console.log(`MILESTONE rival ${line}`), onStop: async () => {} });
const root = resolve(import.meta.dir, '..', '..');
const quest = (args: string[]) => Bun.spawn(['bun', resolve(root, 'scripts/aio-quester.ts'), bot, ...args], { cwd: root, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
if (scene) process.exit(await besideOwnFoe(scene === 'jungle'));
const child = quest(['priestperil']);
const guardian = () => rival.sdk.getState()?.nearbyNpcs.find(n => /^temple guardian$/i.test(n.name));
let over = false;
void child.exited.then(() => { over = true; });
// A kill before the first account saw the fight does not count: the rival waits for the next guardian and takes it first.
for (let i = 0, shared = false, there = false; !over && !(shared && !guardian()) && i < 900; i++) {
    const dog = guardian(), appeared = !!dog && !there, option = dog?.optionsWithIndex.find(o => /attack/i.test(o.text));
    there = !!dog;
    shared ||= there && !!rival.sdk.getState()?.nearbyPlayers.length;
    if ((appeared || i % 5 === 0) && dog && option) await rival.direct({ type: 'interactNpc', npcIndex: dog.index, optionIndex: option.opIndex, reason: 'SDK' });
    await waitTicks(rival, 1, { idleMs });
}
console.log(`MILESTONE rival ${guardian() ? 'no kill' : 'kill'}`);
await settle([rival], true, 'the rival leaves');
process.exit(await child.exited);

async function besideOwnFoe(jungle: boolean): Promise<number> {
    const foeName = jungle ? /^jungle demon$/i : /^black demon$/i;
    /** Protect from Magic stops the waves of the jungle demon, Protect from Melee the blows of the black demon. */
    const protect = jungle ? 12 : 14;
    const st = () => rival.sdk.getState();
    const foes = () => (st()?.nearbyNpcs ?? []).filter(n => foeName.test(n.name));
    const say = (line: string) => console.log(`MILESTONE rival ${line}`);
    const at = () => ({ x: st()?.player?.worldX ?? 0, z: st()?.player?.worldZ ?? 0 });
    let used = -9;
    /** One tick of the stand: the prayer stays on, a page is answered, and a potion or a shark goes in when it is needed. */
    const stand = async () => {
        const prayers = st()?.prayers;
        if (prayers && !prayers.activePrayers[protect]) await rival.direct({ type: 'togglePrayer', prayerIndex: protect, reason: 'SDK' });
        const dialog = rival.sdk.getDialog();
        if (dialog?.isOpen && !dialog.isWaiting) void rival.sdk.sendClickDialog(0);
        const low = (prayers?.prayerPoints ?? 99) < 40 ? /^prayer potion/i : (rival.sdk.getSkill('Hitpoints')?.level ?? 99) < 60 ? /^shark$/i : undefined;
        const item = low && rival.tick() - used >= 3 ? st()?.inventory.find(i => low.test(i.name)) : undefined;
        if (item) { used = rival.tick(); await rival.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' }); }
        await waitTicks(rival, 1, { idleMs });
    };
    const until = async (done: () => boolean, ticks: number) => { for (let i = 0; i < ticks && !done(); i++) await stand(); return done(); };
    // With auto retaliate the account walks to its foe and fights it.
    await disableAutoRetaliate(rival);
    const sigil = st()?.inventory.find(i => i.id === 4035);
    if (jungle && sigil) await rival.direct({ type: 'useInventoryItem', slot: sigil.slot, optionIndex: 2, reason: 'SDK' });
    if (!jungle) {
        const trapdoor = () => st()?.nearbyLocs.find(l => /trapdoor/i.test(l.name) && Math.max(Math.abs(l.x - 2487), Math.abs(l.z - 3464)) <= 1);
        for (let i = 0; i < 4 && at().z < 6400; i++) {
            await until(() => !!trapdoor(), 10);
            const t = trapdoor();
            const reply = t && await rival.direct({ type: 'interactLoc', x: t.x, z: t.z, locId: t.id, optionIndex: t.optionsWithIndex.find(o => /open|climb/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
            if (!await until(() => at().z > 6400, 10)) {
                say(`trapdoor try ${i + 1}: ${JSON.stringify({ t, reply, messages: st()?.gameMessages.slice(0, 3).map(m => m.text) })}`);
            }
        }
    }
    if (!await until(() => foes().length > 0, 120)) {
        console.log(`RESULT fail the second account called no foe at ${JSON.stringify(at())}`);
        return 1;
    }
    const mine = foes()[0]!.index;
    if (jungle) {
        // mm_demon.rs2 sends a player to the corner with the fewest players within 9 tiles. More than 9 tiles off its corner
        // the second account does not count, so the first account lands in the same corner.
        const corner = at(), off = () => Math.max(Math.abs(at().x - corner.x), Math.abs(at().z - corner.z));
        for (const [x, z] of [[11, 4], [11, 0], [4, 11], [0, 11], [10, 10]] as const) {
            await rival.direct({ type: 'walkTo', x: corner.x + x, z: corner.z + z, running: true, reason: 'SDK' });
            if (await until(() => off() > 9, 12)) break;
        }
        say(`corner ${JSON.stringify(corner)}`);
    }
    say(`foe ${mine} stands, account at ${JSON.stringify(at())}`);
    const child = quest(questArgs);
    let over = false, met = false, gone = false, moved = -9;
    void child.exited.then(() => { over = true; });
    while (!over) {
        await stand();
        // The first account is in its corner now. From 5 tiles beside it the second account sees both foes, and so does the first.
        const near = st()?.nearbyPlayers[0];
        const own = foes().find(n => n.index === mine), me = at();
        // The jungle demon also hits an account within 2 tiles of it. The clamp is the battle zone (quest-mm.ts kiteDemon).
        const close = jungle && own && Math.max(Math.abs(own.x - me.x), Math.abs(own.z - me.z)) <= 4;
        const to = close ? { x: me.x + 6 * (Math.sign(me.x - own.x) || 1), z: me.z + 6 * (Math.sign(me.z - own.z) || 1) }
            : jungle && !met && near ? { x: near.x + 5, z: near.z + 1 } : undefined;
        if (to && rival.tick() - moved >= 5) {
            moved = rival.tick();
            await rival.direct({ type: 'walkTo', x: Math.min(2749, Math.max(2690, to.x)), z: Math.min(9213, Math.max(9154, to.z)), running: true, reason: 'SDK' });
        }
        if (!met && foes().length > 1) { met = true; say(`sees both foes at ${rival.tick()}`); }
        if (!gone && !foes().some(n => n.index === mine)) { gone = true; say(`foe gone at ${rival.tick()}`); }
    }
    await settle([rival], true, 'the rival leaves');
    return await child.exited;
}
