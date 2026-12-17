import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadFullHiscoreBoards } from '../src/ironman-model';
import { loadIronmanActivities, simulateIronmanSchedule } from '../src/ironman-schedule';

const FROZEN_HISCORES = join(import.meta.dir, 'fixtures', 'hiscores-frozen.json');

// HaggisIron's first 30 played rows, in the order the live run played them.
const HAGGISIRON_PLAYED = [
    'cooks-assistant', 'restless-ghost', 'dorics-quest', 'waterfall', 'fight-arena', 'tree-gnome-village', 'knight-coins',
    'thieve-knights', 'imp-catcher', 'witchs-house', 'smith-15-unlock', 'knights-sword', 'druidic-ritual', 'fletch-10-unlock',
    'tourist-trap', 'dig-site', 'mine-zoo-iron', 'grand-tree', 'monkey-madness', 'merlins-crystal', 'holy-grail', 'dragon-slayer',
    'fm-30-unlock', 'wc-3t-draynor', 'fm-willows', 'wc-36-unlock', 'sea-slug', 'shilo-village', 'fish-3t-shilo', 'cook-catherby',
];

// Coins after each row in HaggisIron's live receipts (.practice/ironman-live-run/receipts/receipts.jsonl, state.items).
const LIVE_COINS_AFTER: Record<string, number> = { 'thieve-knights': 23229, 'holy-grail': 27683, 'dragon-slayer': 15631, 'shilo-village': 15529, 'cook-catherby': 9038 };

test('the coin model follows HaggisIron\'s live coins: Dragon Slayer and the Shilo fly fishing pay their shop costs', () => {
    const acts = loadIronmanActivities();
    const byId = new Map(acts.map(a => [a.id, a]));
    const seeds = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', 'ironman-seeds.json'), 'utf8')) as { accounts: Record<string, string[]> };
    const order = seeds.accounts.HaggisIron!;
    expect(order.slice(0, HAGGISIRON_PLAYED.length)).toEqual(HAGGISIRON_PLAYED);
    const r = simulateIronmanSchedule(order, acts, loadFullHiscoreBoards(FROZEN_HISCORES), 'realistic');
    const after = new Map(r.order.map(s => [s.id, s.coinsAfter]));
    const spent = (from: string, to: string) => after.get(from)! - after.get(to)!;
    // Wormbrain's map piece and Klarense's ship: 12,052 coins live.
    expect(spent('holy-grail', 'dragon-slayer')).toBeGreaterThanOrEqual(LIVE_COINS_AFTER['holy-grail']! - LIVE_COINS_AFTER['dragon-slayer']!);
    // The fly fishing rod and the feathers: 6,429 coins live.
    expect(spent('shilo-village', 'fish-3t-shilo')).toBeGreaterThanOrEqual(6429);
    expect(byId.get('dragon-slayer')!.coins?.cost).toBeGreaterThan(0);
    // The planner may hold fewer coins than the live account, never more: the knight trip earned 23,229 coins live
    // against the row's 11.95 coins a tick.
    const live = LIVE_COINS_AFTER['cook-catherby']!;
    expect(after.get('cook-catherby')!).toBeLessThanOrEqual(live);
    expect(after.get('cook-catherby')!).toBeGreaterThan(live - (LIVE_COINS_AFTER['thieve-knights']! - after.get('thieve-knights')!) - 500);
});

test('a coin farm runs at the farm step\'s farmPerTick: the knight farm at Thieving 99, not the training rate', () => {
    const acts = loadIronmanActivities();
    const seeds = JSON.parse(readFileSync(join(import.meta.dir, '..', 'src', 'ironman-seeds.json'), 'utf8')) as { accounts: Record<string, string[]> };
    const snapshot = loadFullHiscoreBoards(FROZEN_HISCORES);
    const farmTicks = (list: typeof acts) => simulateIronmanSchedule(seeds.accounts.HaggisIron!, list, snapshot, 'realistic').order
        .reduce((n, s) => n + s.coinFarmTicks, 0);
    const knights = acts.find(a => a.id === 'thieve-knights')!;
    expect(knights.coins).toMatchObject({ perTick: 11.95, farmPerTick: 20.38, farm: true });
    const atTrainingRate = acts.map(a => a !== knights ? a : { ...a, coins: { ...a.coins!, farmPerTick: undefined } });
    const measured = farmTicks(acts), old = farmTicks(atTrainingRate);
    expect(measured).toBeGreaterThan(0);
    expect(measured).toBeLessThan(old * 0.7);
});
