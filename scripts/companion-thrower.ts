// Usage: bun scripts/companion-thrower.ts <helper> --prepare   or   bun scripts/companion-thrower.ts <helper> --check
// The helper of the Woodcutting run at the oaks (scripts/woodcutting-oak-beat.ts). That run logs the helper in itself.
// --prepare: a new account takes the kit oak-thrower from SUPPLIER=<holder> in Lumbridge (scripts/aio-logistics.ts specialist-supplier),
// buries the bones to Prayer 40, runs to the oaks and logs out there.
// --check: the helper logs in, shows that it is ready, and logs out. A rehearsal starts it this way.
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { MISSILES_LEVEL, OAK_THROWER_POST, throwerFault } from '../packages/workers/src/gather/oak-plan';
import { OAK_THROWER_KIT } from '../packages/workers/src/logistics/specialist-supply';
import { dropTutorialJunk, externalSupplierName, itemQty, receiveTradeFast, rubTeleport, skipTutorialFast } from './gathering-specialist-lib';
import { GLORY_IDS, inEdgeville, oakPath, runToOaks } from './woodcutting-oak-beat';

const BONES = 536, KNIVES = 864;

const faultOf = (s: Session) => {
    const st = s.sdk.getState(), p = st?.player;
    return throwerFault({
        skills: Object.fromEntries(['Ranged', 'Attack', 'Strength', 'Defence', 'Magic', 'Prayer'].map(k => [k, s.sdk.getSkill(k)?.baseLevel ?? 1])),
        knives: itemQty(s, KNIVES) + (st?.equipment.find(i => i?.id === KNIVES)?.count ?? 0), at: p ? { x: p.worldX, z: p.worldZ } : undefined,
    });
};

async function prepare(s: Session, stop: () => boolean): Promise<void> {
    if (itemQty(s, KNIVES) === 0) {
        if (!externalSupplierName()) throw Error('SUPPLIER=<holder> is missing: it hands over the kit oak-thrower');
        await skipTutorialFast(s, stop);
        await dropTutorialJunk(s, stop, 15);
        await receiveTradeFast(s, undefined, Object.fromEntries(OAK_THROWER_KIT.map(i => [i.id, i.count])), stop, undefined, { [GLORY_IDS[0]]: GLORY_IDS });
    }
    for (let i = 0; i < 20 && !stop() && (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < MISSILES_LEVEL; i++) {
        const bone = s.sdk.getInventory().find(q => q.id === BONES);
        if (!bone) break;
        if (s.sdk.getState()?.dialog?.isOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
        await waitTicks(s, 2);
    }
    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3520) {
        const path = oakPath();
        await rubTeleport(s, GLORY_IDS, 1, inEdgeville, stop);
        await runToOaks(s, path, stop);
    }
    const there = () => { const p = s.sdk.getState()?.player; return p?.worldX === OAK_THROWER_POST.x && p.worldZ === OAK_THROWER_POST.z; };
    for (let i = 0; i < 6 && !stop() && !there(); i++) {
        await s.direct({ type: 'walkTo', x: OAK_THROWER_POST.x, z: OAK_THROWER_POST.z, running: true, reason: 'SDK' });
        await waitUntil(s, there, { timeoutTicks: 12 });
    }
}

if (import.meta.main) {
    const [helper, ...rest] = process.argv.slice(2), mode = rest.find(a => a.startsWith('--'));
    if (!helper || (mode !== '--prepare' && mode !== '--check')) throw Error('usage: bun scripts/companion-thrower.ts <helper> --prepare|--check');
    let stopped = false, detail = '';
    const s = await openBot(helper, { onStop: async () => { stopped = true; } });
    const t0 = s.tick(), stop = () => stopped || s.tick() - t0 > 600;
    try { if (mode === '--prepare') await prepare(s, stop); } catch (e) { detail = String(e); }
    const fault = detail || faultOf(s);
    if (mode === '--check') console.log(`COMPANION_READY ${JSON.stringify({ role: 'thrower', name: s.name, fault })}`);
    await finish([s], !fault, fault ?? 'helper ready beside the oaks');
    // A rehearsal takes the exit of a companion before the start of the run as a failure.
    if (mode === '--check' && process.env.HOLD_MS) await Bun.sleep(Number(process.env.HOLD_MS));
}
