// Woodcutting 1 to 99 at the oaks of the low Wilderness with a helper that throws knives (packages/workers/src/gather/oak-beat.ts).
// scripts/woodcutting-specialist.ts starts it with OAK_BEAT=1. One trade at Lumbridge, the glory to Edgeville and a walk. The gear goes on
// during the walk, and the bones go into the knife ticks of the first rolls.
// This process also plays the helper (THROWER or TANKS), because both accounts must act on one server tick. scripts/companion-thrower.ts
// prepares the helper: Prayer 40, Ranged 1, the knives, and a place beside the oaks.
import { existsSync } from 'node:fs';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { expandPath, type PathTile } from '../packages/core/src/walk';
import { xpForLevel } from '../packages/planner/src/curve';
import { KnifeThrower, PRAYER_GEAR, readyChopper, readyThrower, runOakBeat, stopThrower } from '../packages/workers/src/gather/oak-beat';
import { OAK_START, onOakGround } from '../packages/workers/src/gather/oak-plan';
import { WOODCUTTING_OAK_KIT } from '../packages/workers/src/logistics/specialist-supply';
import { findLongPath, initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { externalSupplierName, openHelperAndMain, receiveTradeFast, rubTeleport, settleHelper, skipTutorialFast, startHelperTradeArm } from './gathering-specialist-lib';

export const GLORY_IDS = [1712, 1710, 1708, 1706] as const;
const EDGEVILLE: PathTile = { x: 3087, z: 3496 };
const SHORTBOW = 841, GLOVES = 1059;

export const OAK_BEAT_SUPPLIES: Readonly<Record<number, number>> = Object.fromEntries(WOODCUTTING_OAK_KIT.map(i => [i.id, i.count]));
export const inEdgeville = (p: { worldX: number; worldZ: number }): boolean => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515;

/** The helper account of a run: THROWER, or the last name of the companions. */
export function throwerName(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
    const named = (env.PRACTICE_TANKS ?? env.TANKS ?? '').split(',').map(n => n.trim()).filter(Boolean);
    return env.THROWER?.trim() || named.at(-1);
}

const d8 = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** The way from the glory's tile in Edgeville to the oaks: 59 ticks at a run. It stays 8 tiles south of the scorpions. */
export function oakPath(): PathTile[] {
    initPathfinding();
    const path = expandPath(EDGEVILLE, findLongPath(0, EDGEVILLE.x, EDGEVILLE.z, OAK_START.x, OAK_START.z, 5000));
    if (d8(path.at(-1) ?? EDGEVILLE, OAK_START) > 1) throw Error('no path from Edgeville to the oaks');
    return path;
}

/** The next click that dresses the woodcutter. An item click or a button does not stop the steps that the server has. */
function dress(s: Session, sentAt: Map<string, number>): Record<string, unknown>[] {
    const n = s.tick(), due = (key: string) => { if (n - (sentAt.get(key) ?? -9) < 3) return false; sentAt.set(key, n); return true; };
    // The second pair of gloves stays in the pack.
    const gloved = s.sdk.getState()?.equipment.some(i => i?.id === GLOVES);
    const gear = s.sdk.getInventory().filter(i => !(gloved && i.id === GLOVES) && [SHORTBOW, GLOVES, ...PRAYER_GEAR].includes(i.id) && due(String(i.id))).slice(0, 3);
    const acts: Record<string, unknown>[] = gear.map(i => ({
        type: 'useInventoryItem', slot: i.slot, optionIndex: i.optionsWithIndex?.find(q => /^(wear|wield)$/i.test(q.text))?.opIndex ?? 2,
    }));
    const style = s.sdk.getState()?.combatStyle;
    if (/shortbow/i.test(style?.weaponName ?? '') && style?.currentStyle !== 1 && due('style')) acts.push({ type: 'setCombatStyle', style: 1 });
    return acts;
}

/** Runs along `path` until the planner of the oaks knows the way. A click is one tick ahead of the end of the last one, so no step is lost. */
export async function runToOaks(s: Session, path: readonly PathTile[], stop: () => boolean): Promise<void> {
    const sentAt = new Map<string, number>(), end = path.length - 1;
    let at = 0, sent = 0, still = 0, last: PathTile | undefined;
    for (let i = 0; i < 200 && !stop(); i++) {
        const p = s.sdk.getState()?.player;
        if (p) {
            const here = { x: p.worldX, z: p.worldZ };
            if (onOakGround(here)) return;
            for (let k = Math.min(end, at + 16); k > at; k--) if (d8(path[k]!, here) <= d8(path[at]!, here)) { at = k; break; }
            still = last && d8(last, here) === 0 ? still + 1 : 0;
            last = here;
            if (sent === 0 || (sent < end && sent - at <= 6) || still >= 3) {
                still = 0;
                // The client refuses a target that is not in its loaded area.
                for (const look of [40, 28, 18, 10]) {
                    sent = Math.min(end, at + look);
                    const r = await s.direct({ type: 'walkTo', x: path[sent]!.x, z: path[sent]!.z, running: true, reason: 'SDK' }) as { success?: boolean; data?: { outOfRange?: boolean } } | undefined;
                    if (r?.success !== false && !r?.data?.outOfRange) break;
                }
            } else for (const a of dress(s, sentAt)) void s.direct({ ...a, reason: 'SDK' } as never);
        }
        await waitTicks(s, 1);
    }
    throw Error(`the way to the oaks ended at ${last?.x},${last?.z}`);
}

/** In a rehearsal the helper shows itself first (companion-thrower.ts --check), so its last logout can still run. */
async function openThrower(name: string, halt: () => void): Promise<Session> {
    for (let tries = 0; ; tries++) {
        try { return await openBot(name, { onStop: async () => halt() }); } catch (e) {
            if (tries >= 5) throw e;
            console.log(`WARN helper login ${tries + 1}: ${String(e)}`);
            await Bun.sleep(3_000);
        }
    }
}

export async function runOakRoute(account: string, helperName: string, cap: number): Promise<void> {
    // The prayer guard flicks prayers and sends the attack again, which takes the 5 inputs of a tick. This route holds one prayer
    // itself, and the helper throws only while that prayer is on. The eat guard and the floor of Hitpoints stay on.
    process.env.PRAYER_GUARD ??= '0';
    // The helper stands still until the woodcutter comes.
    process.env.STALL_TICKS ??= '3000';
    const helperAccount = throwerName();
    if (!helperAccount) throw Error('the oak route needs a helper that throws: name it in THROWER or TANKS');
    const path = oakPath();
    let halted = false;
    const second = await openThrower(helperAccount, () => { halted = true; });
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
        await rubTeleport(main, GLORY_IDS, 1, inEdgeville, isStopped);
        const teleport = main.tick() - t0;
        await runToOaks(main, path, isStopped);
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
