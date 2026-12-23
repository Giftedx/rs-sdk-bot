// Strict Herblore 99 loop: Chaos Druids + strict secondaries + optional Wizards' Guild vials + 5/t identify & brew.
// Usage: bun scripts/route/herb-druids.ts <account> [targetLevel=99] [SLAYER_STRENGTH=<potions>]
// SLAYER_STRENGTH makes super strength for the Slayer row from kwuarm and the roots of the hobgoblins at the snape grass.
import { runHerbloreDruidsCli } from '../../packages/workers/src/bank-artisan/herblore-druids';
import { accountServer } from '../../packages/core/src/quest-complete';
import { HOBGOBLIN_SITES, hobgoblinCrowd } from './frem-ikov-misc-prep';

if (import.meta.main) {
    const { spot, box } = HOBGOBLIN_SITES.peninsula;
    await runHerbloreDruidsCli(99, process.argv.slice(2), { HERB_SHOP_SUPPLIES: '1', ...process.env }, account => ({
        spot, box, others: async () => (await hobgoblinCrowd(account, accountServer(account)))?.peninsula ?? null,
    }));
}
