// Fresh-account 1-to-99 Smithing specialist at the Seers' Village anvil. One helper sends the smith there with
// Teleother Camelot. Two helpers bring 25 bars for each load. The item order and both trade sides are in smithing-relay.ts.
// SMITH_STOCK=steel,mithril,adamantite plans for the bars that are there. The suppliers need the same --stock.
import type { Session } from '../packages/core/src/inprocess';
import { smithRecipe } from '../packages/workers/src/bank-artisan';
import { withdrawExactKit } from '../packages/workers/src/logistics';
import {
 acceptTeleother,
 CASTER_RUNES,
 giverOfLoad,
 parseSmithStock,
 preloadRelay,
 RELAY_BARS,
 relayTotals,
 runRelayHelper,
 SEERS_BANK_SPOT,
 SMITH_GIVERS,
 type SmithLoad,
 smithLoads,
 type SmithRun,
 takeLoad,
 useBar,
 walkCamelotToAnvil,
} from '../packages/workers/src/logistics/smithing-relay';
import {
 assertCatalogItems,
 countItem,
 goalXp,
 ITEM_IDS,
 logPhase,
 parseExternalSuppliers,
 parseSpecialistArgs,
 skipTutorialFast,
 skillLevel,
 skillXp,
 type SupplyEntry,
 waitTicks,
 withSingleSpecialist,
 withSpecialistFleet,
} from './fast-skills-lib';

export const SMITHING_INTERFACE = 994;

const SUPPLY_NAMES: Record<number, string> = {
 [ITEM_IDS.hammer]: 'Hammer',
 [RELAY_BARS.bronze]: 'Bronze bar',
 [RELAY_BARS.iron]: 'Iron bar',
 [RELAY_BARS.steel]: 'Steel bar',
 [RELAY_BARS.mithril]: 'Mithril bar',
 [RELAY_BARS.adamantite]: 'Adamantite bar',
};

/** What the smith receives in the trades of the full plan. The caster's runes are not in it. */
export const SMITHING_SUPPLY_BILL: readonly SupplyEntry[] = relayTotals(smithLoads()).map(b => ({ item: SUPPLY_NAMES[b.id]!, count: b.count, itemId: b.id }));

export interface SmithingResult { ok: boolean; detail: string; ticks: number; level: number; xp: number }
interface SmithingOptions { cap: number; target: number; loads: readonly SmithLoad[] }

/** Make one run of equal items. The server drops a click that arrives while the player is delayed, so each click is
 *  repeated in every tick until it shows its effect. The first free tick takes it. */
async function makeRun(s: Session, r: SmithRun, anvil: { x: number; z: number; id: number }, target: number, deadline: number): Promise<void> {
 const recipe = smithRecipe(r.product);
 const open = () => { const i = s.sdk.getState()?.interface; return !!i?.isOpen && i.interfaceId === SMITHING_INTERFACE; };
 const bars = () => countItem(s.sdk.getInventory(), r.bar);
 const before = bars(), after = before - r.bars * r.count;
 while (bars() > after && skillLevel(s, 'Smithing') < target) {
  if (s.tick() >= deadline) throw Error(`smithing stopped at ${bars()} bars of ${r.bar}`);
  if (bars() === before) {
   if (open()) {
    await s.direct({ type: 'clickComponentWithOption', componentId: recipe.component, optionIndex: r.count === 1 ? 1 : 2, slot: recipe.slot, reason: 'SDK' });
   } else {
    const bar = s.sdk.getInventory().find(i => i.id === r.bar);
    if (bar) useBar(s, bar.slot, anvil);
   }
  }
  await waitTicks(s, 1);
 }
}

/** The smith. It reads only its own client, so its helpers can be in this process or in others. */
export async function runSmith(spec: Session, givers: readonly string[], opts: SmithingOptions): Promise<SmithingResult> {
 assertCatalogItems(SMITHING_SUPPLY_BILL);
 if (givers.length !== SMITH_GIVERS) throw Error(`smithing needs ${SMITH_GIVERS} helpers, got ${givers.length}`);
 const { target, loads } = opts;
 const start = spec.tick();
 const deadline = start + opts.cap;

 await skipTutorialFast(spec, deadline);
 logPhase(spec, start, 'smithing_mainland');
 await acceptTeleother(spec, Math.min(deadline, spec.tick() + 60));
 logPhase(spec, start, 'smithing_camelot');
 await walkCamelotToAnvil(spec, () => spec.tick() >= deadline);
 logPhase(spec, start, 'smithing_at_anvil');

 const anvil = spec.sdk.findNearbyLoc(/^anvil$/i);
 if (!anvil) throw Error('smithing anvil not found');
 for (let li = 0; li < loads.length && skillLevel(spec, 'Smithing') < target; li++) {
  await takeLoad(spec, givers[giverOfLoad(li)]!, loads, li, anvil, deadline);
  const traded = spec.tick() - start;
  for (const r of loads[li]!) {
   if (skillLevel(spec, 'Smithing') >= target) break;
   await makeRun(spec, r, anvil, target, deadline);
  }
  console.log(`SMITH_LOAD ${li + 1} traded=${traded} done=${spec.tick() - start} level=${skillLevel(spec, 'Smithing')}`);
 }

 const level = skillLevel(spec, 'Smithing');
 const xp = skillXp(spec, 'Smithing');
 const ticks = spec.tick() - start;
 return { ok: level >= target && xp >= (target === 99 ? goalXp() : 0), detail: `skill=smithing level=${level} xp=${xp} ticks=${ticks}`, ticks, level, xp };
}

const helperKit = (items: readonly { id: number; count: number }[]) =>
 items.map(i => ({ id: i.id, name: SUPPLY_NAMES[i.id] ?? String(i.id), count: i.count, stackable: CASTER_RUNES.some(r => r.id === i.id) }));

async function runSmithingFleet(spec: Session, helpers: readonly Session[], opts: SmithingOptions): Promise<SmithingResult> {
 let done = false;
 const stop = () => done;
 const nameOf = (s: Session) => s.sdk.getState()?.player?.name ?? '';
 const team = helpers.slice(0, SMITH_GIVERS);
 const tasks = team.map((h, index) =>
  runRelayHelper(h, { index, smith: nameOf(spec), loads: opts.loads, stop, withdraw: async items => void await withdrawExactKit(h, helperKit(items), SEERS_BANK_SPOT, stop) })
   .catch(e => { console.log(`WARN smithing helper ${index}: ${e instanceof Error ? e.message : String(e)}`); }));
 try {
  return await runSmith(spec, team.map(nameOf), opts);
 } finally {
  done = true;
  await Promise.allSettled(tasks);
 }
}

if (import.meta.main) {
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, { cap: 1350, target: 99, defaultHelpers: SMITH_GIVERS });
 const suppliers = parseExternalSuppliers(cfg.env);
 const opts = { cap: cfg.cap, target: cfg.target, loads: smithLoads(parseSmithStock(cfg.env.SMITH_STOCK)) };
 await preloadRelay();
 if (suppliers.length > 0) await withSingleSpecialist(cfg.account, spec => runSmith(spec, suppliers, opts));
 else await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) => runSmithingFleet(spec, helpers, opts));
}
