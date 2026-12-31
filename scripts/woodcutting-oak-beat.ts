// Woodcutting 1 to 99 at the oaks of the low Wilderness with a helper that throws knives (packages/workers/src/gather/oak-beat.ts).
// scripts/woodcutting-specialist.ts starts it with OAK_BEAT=1. One trade at Lumbridge, the glory to Edgeville and a walk. The gear goes on
// during the walk, and the bones go into the knife ticks of the first rolls.
// This process also plays the helper (THROWER or TANKS), because both accounts must act on one server tick. scripts/companion-thrower.ts
// prepares the helper: Prayer 40, Ranged 1, the knives, and a place beside the oaks.
import { existsSync } from 'node:fs';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { xpForLevel } from '../packages/planner/src/curve';
import { KnifeThrower, PRAYER_GEAR, readyChopper, readyThrower, runOakBeat, stopThrower } from '../packages/workers/src/gather/oak-beat';
import { OAK_ENTRY } from '../packages/workers/src/gather/oak-plan';
import { externalSupplierName, openHelperAndMain, receiveTradeFast, rubTeleport, settleHelper, skipTutorialFast, startHelperTradeArm, walkWaypointsSafe } from './gathering-specialist-lib';

const GLORY_IDS = [1712, 1710, 1708, 1706] as const;
const SHORTBOW = 841, GLOVES = 1059;

/** 24 slots in 11 kinds. The shortbow comes from the tutorial. 9 dragon bones give Prayer 40. */
export const OAK_BEAT_SUPPLIES: Readonly<Record<number, number>> = {
    1359: 1, 946: 1, 1511: 1, [GLORY_IDS[0]]: 1, 536: 9, 2434: 6, 544: 1, 542: 1, 1718: 1, [GLOVES]: 1, 1063: 1,
};

/** The helper account of a run: THROWER, or the last name of the companions. */
export function throwerName(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
    const named = (env.PRACTICE_TANKS ?? env.TANKS ?? '').split(',').map(n => n.trim()).filter(Boolean);
    return env.THROWER?.trim() || named.at(-1);
}

/** Puts the gear on while the player walks. An item click does not stop the steps that the server has. */
function dressOnTheWay(s: Session): () => void {
    const sentAt = new Map<number, number>();
    let last: { x: number; z: number } | undefined;
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player, n = s.tick();
        if (!p) return;
        const moved = !!last && (last.x !== p.worldX || last.z !== p.worldZ);
        last = { x: p.worldX, z: p.worldZ };
        if (!moved) return;
        const wear = s.sdk.getInventory().filter(i => [SHORTBOW, GLOVES, ...PRAYER_GEAR].includes(i.id) && n - (sentAt.get(i.id) ?? -9) >= 3).slice(0, 2);
        for (const i of wear) {
            sentAt.set(i.id, n);
            void s.direct({ type: 'useInventoryItem', slot: i.slot, optionIndex: i.optionsWithIndex?.find(q => /^(wear|wield)$/i.test(q.text))?.opIndex ?? 2, reason: 'SDK' });
        }
    });
    return typeof off === 'function' ? off : () => {};
}

export async function runOakRoute(account: string, helperName: string, cap: number): Promise<void> {
    // The prayer guard flicks prayers and sends the attack again, which takes the 5 inputs of a tick. This route holds one prayer
    // itself, and the helper throws only while that prayer is on. The eat guard and the floor of Hitpoints stay on.
    process.env.PRAYER_GUARD ??= '0';
    // The helper stands still until the woodcutter comes.
    process.env.STALL_TICKS ??= '3000';
    const helperAccount = throwerName();
    if (!helperAccount) throw Error('the oak route needs a helper that throws: name it in THROWER or TANKS');
    let halted = false;
    const second = await openBot(helperAccount, { onStop: async () => { halted = true; } });
    await readyThrower(second);
    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => halted || stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let ok = false, detail = '', canTrade = false;
    const arm = startHelperTradeArm(helper, main.name, isStopped, () => canTrade);
    let helperDone: Promise<void> | undefined;
    try {
        const tut = await skipTutorialFast(main, isStopped);
        for (let b = 0; b < 5 && !isStopped(); b++) {
            const junk = main.sdk.getInventory().filter(i => i.id !== SHORTBOW).slice(0, 5);
            if (!junk.length) break;
            await Promise.all(junk.map(i => main.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
            await waitTicks(main, 1);
        }
        canTrade = true;
        const trade = await receiveTradeFast(main, helper, OAK_BEAT_SUPPLIES, isStopped, arm, { [GLORY_IDS[0]]: GLORY_IDS }, helper?.name ?? externalSupplierName()?.split(',')[0]);
        helperDone = settleHelper(helper).catch(e => { console.log(`WARN helper settle: ${String(e)}`); });
        await rubTeleport(main, GLORY_IDS, 1, p => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515, isStopped);
        const teleport = main.tick() - t0, dressed = dressOnTheWay(main);
        try { await walkWaypointsSafe(main, [[OAK_ENTRY.x, OAK_ENTRY.z, 0]], isStopped); } finally { dressed(); }
        await readyChopper(main);
        const start = main.tick() - t0, thrower = new KnifeThrower(second, main.name);
        console.log(`OAK_START ${JSON.stringify({ tut, trade, teleport, start })}`);
        const res = await runOakBeat(main, { thrower, stop: isStopped, done: (_, xp) => xp >= xpForLevel(99), trace: Number(process.env.BEAT_TRACE ?? 0) });
        await stopThrower(second);
        const level = main.sdk.getSkill('Woodcutting')?.baseLevel ?? 0, ranged = second.sdk.getSkill('Ranged')?.baseLevel;
        ok = level >= 99;
        detail = `level=${level} xp=${main.sdk.getSkillXp('Woodcutting') ?? 0} ticks=${main.tick() - t0} tut=${tut} trade=${trade} teleport=${teleport} start=${start} throws=${thrower.throwsAt.length} helperRanged=${ranged} hp=${main.sdk.getState()?.player?.hp} beat=${JSON.stringify(res)}`;
        console.log(`WOODCUTTING_DONE ${detail}`);
        // A player in a fight cannot log out.
        await main.direct({ type: 'walkTo', x: 3024, z: 3524, running: true, reason: 'SDK' });
        await waitTicks(main, 18);
    } catch (e) {
        detail = String(e);
    } finally { arm.close(); }
    await helperDone;
    await finish([main, second, ...(helper ? [helper] : [])], ok, detail);
}
