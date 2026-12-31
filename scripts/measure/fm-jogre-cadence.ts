// Proof on practice: Jogre bone fires run between the log fires and do not slow the logs. The player lays its own floor
// items on a row north of Lumbridge, then lights 12 magic logs and 7 Jogre bones.
// Usage: bun scripts/measure/fm-jogre-cadence.ts <bot>
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { type FmOp, JOGRE_XP, OBJ_JOGRE_BONES, runFmOps } from '../firemaking-cadence';

const MAGIC = 1513, MAGIC_XP = 7595, Z = 3254, X0 = 3228;

if (import.meta.main) {
    const s = await openBot(process.argv[2]!);
    const xp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
    const pos = () => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    try {
        const lay: { x: number; id: number }[] = [], ops: FmOp[] = [];
        let x = X0;
        const packLog = () => { ops.push({ op: 'pack-log', id: MAGIC, x, z: Z }); x--; };
        const jogre = () => { ops.push({ op: 'jogre', x, z: Z }); lay.push({ x, id: OBJ_JOGRE_BONES }); x--; };
        const groundLog = () => { ops.push({ op: 'ground-log', id: MAGIC, x, z: Z }); lay.push({ x, id: MAGIC }); x--; };
        packLog();
        for (let k = 0; k < 3; k++) {
            ops.push({ op: 'arm', x, z: Z }); packLog(); jogre();
            ops.push({ op: 'arm', x, z: Z }); packLog(); jogre();
            groundLog();
        }
        ops.push({ op: 'take', id: OBJ_JOGRE_BONES, x, z: Z }); lay.push({ x, id: OBJ_JOGRE_BONES });
        ops.push({ op: 'arm', x, z: Z }); packLog(); jogre();
        groundLog();
        for (const l of [...lay].reverse()) {
            for (let n = 0; (pos().x !== l.x || pos().z !== Z) && n < 60; n++) {
                if (n % 8 === 0) await s.direct({ type: 'walkTo', x: l.x, z: Z, running: true, reason: 'SDK' });
                await waitTicks(s, 1);
            }
            const it = s.sdk.getInventory().find(q => q.id === l.id);
            if (!it) throw Error(`no ${l.id} to lay`);
            await s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await waitTicks(s, 2);
        }
        for (let n = 0; (pos().x !== X0 || pos().z !== Z) && n < 60; n++) {
            if (n % 8 === 0) await s.direct({ type: 'walkTo', x: X0, z: Z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        await waitTicks(s, 3);
        const before = xp();
        const r = await runFmOps(s, ops, { trace: line => console.log(`NOTE ${line}`) });
        await waitTicks(s, 2);
        const logs = r.fires.filter(f => f.op !== 'jogre'), bones = r.fires.length - logs.length;
        const gaps = logs.slice(1).map((f, k) => f.tick - logs[k]!.tick);
        const gain = xp() - before, want = logs.length * MAGIC_XP + bones * JOGRE_XP;
        const ticks = logs.length > 1 ? logs.at(-1)!.tick - logs[0]!.tick : 0;
        const ok = r.ok && logs.length === 12 && bones === 7 && gain === want && gaps.every(g => g === 4);
        await finish([s], ok, `${r.reason} logs=${logs.length} jogre=${bones} xp=${gain}/${want} gaps=${gaps.join('/')} ticks=${ticks}`);
    } catch (e) { await finish([s], false, String(e)); }
}
