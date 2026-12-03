// Imp Catcher's four beads for a strict solo account: wield the starter bronze sword and wooden shield, then kill imps
// until the pack holds one red, yellow, black and white bead (1470, 1472, 1474, 1476). Each kill rolls one of 128 with
// five faces for each colour (drop tables imp.rs2), so the four take about 53 kills on average. The kills train
// Attack, Strength, Defence and Hitpoints on the way; nothing is bought or traded.
// The quest hand-in is the next chain step (aio-quester sweep imp).
import { finish, getWorld, openBot } from '../../packages/core/src/bot';
import { gatherItems, type Gather } from '../../packages/core/src/gather';
import { waitUntil } from '../../packages/core/src/ticks';

const BEADS = [1470, 1472, 1474, 1476];
// Bronze sword and wooden shield from the tutorial skip (strict-start.ts pack).
const WIELD = [1277, 1171];

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/strict-imp-beads.ts <account>'); process.exit(2); }
    const s = await openBot(account);
    try {
        const t0 = s.tick();
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        for (const id of WIELD) {
            const item = (s.sdk.getInventory() ?? []).find((i: any) => i.id === id);
            if (!item || worn().includes(id)) continue;
            await s.bot.equipItem(item);
            await waitUntil(s, () => worn().includes(id), { timeoutTicks: 5 });
        }
        const held = (id: number) => (s.sdk.getInventory() ?? []).filter((i: any) => i.id === id).reduce((n: number, i: any) => n + i.count, 0);
        const gathers: Gather[] = BEADS.filter(id => held(id) < 1).map(id => ({ id, count: 1, how: 'kill' }));
        const why = gathers.length ? await gatherItems(s, await getWorld(), gathers) : null;
        const have = BEADS.map(held);
        const skills = ['Attack', 'Strength', 'Defence', 'Hitpoints'].map(k => `${k}=${s.sdk.getSkill(k)?.baseLevel ?? '?'}`).join(',');
        const ok = !why && have.every(n => n >= 1);
        await finish([s], ok, `strict-imp-beads ticks=${s.tick() - t0} beads=${have.join('/')} ${skills}${why ? ` why=${why}` : ''}`);
    } catch (e) { await finish([s], false, `strict-imp-beads ${String(e)}`); }
}
