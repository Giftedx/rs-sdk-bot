// A bench run of the druid Herblore row from a restart, to its trip limit (MAX_DRUID_TRIPS). Before the login it writes
// `SEEN_OPENS` practice shop-seen opens of Aemad's shop, a minute apart, with 0 vials of water: the live shelf is
// camped, and a practice world keeps it stocked. RESULT ok when the run reached its trip limit.
// Usage: bun scripts/measure/herb-druids-restart.ts <bot> [targetLevel=99] [KEY=value ...]
import { finish, openBot } from '../../packages/core/src/bot';
import { appendShopSeen } from '../../packages/core/src/shop-seen';
import { VIAL_WATER_ID, herbloreDruidsCliArgs, parseHerbloreDruidsOptions, runHerbloreDruids } from '../../packages/workers/src/bank-artisan/herblore-druids';

const [bot, ...rest] = process.argv.slice(2);
if (!bot) throw Error('Usage: bun scripts/measure/herb-druids-restart.ts <bot> [targetLevel=99] [KEY=value ...]');
const env: Record<string, string | undefined> = { HERB_SHOP_SUPPLIES: '1', ...process.env };
const opts = parseHerbloreDruidsOptions(herbloreDruidsCliArgs(99, rest, env), env);
const opens = Number(env.SEEN_OPENS ?? 3);
const now = Date.now();
for (let i = opens - 1; i >= 0; i--) {
    appendShopSeen('localhost:8888', { at: now - i * 60_000, tick: 0, bot, shop: 'aemads-adventuring-supplies', items: [{ id: VIAL_WATER_ID, name: 'Vial of water', count: 0 }] });
}
const s = await openBot(bot);
const r = await runHerbloreDruids(s, opts);
console.log('HERBLORE_DRUIDS_RESULT ' + JSON.stringify(r));
const atLimit = r.druidTrips === opts.maxDruidTrips && r.failure.includes('reached maxDruidTrips');
await finish([s], atLimit, `herb-druids-restart trips=${r.druidTrips} identified=${r.identified} brewed=${r.brewed} ticks=${r.ticks}${atLimit ? '' : ` fail=${r.failure}`}`);
