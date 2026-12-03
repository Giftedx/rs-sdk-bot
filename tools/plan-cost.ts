// The world planner's cost (packages/core/src/trip.ts planTrip; walking cost is in tiles, and a running account covers
// about 2 tiles a tick) of a chain of points, leg by leg, against one direct leg from the first point to the last. Use it
// to price a fixed waypoint chain before replacing it, or to compare visit orders.
//
// Usage: bun tools/plan-cost.ts <x,z[,level]> <x,z[,level]> [...] [--hp 10] [--combat 3] [--coins 0] [--avoid-harm]
//        bun tools/plan-cost.ts --orders <start> <end> <stop> [<stop> ...]   every order of the stops between start and end
import { getWorld } from '../packages/core/src/bot/open';
import type { Tile } from '../packages/core/src/world';
import { planTrip } from '../packages/core/src/trip';

export function parsePoint(text: string): Tile {
  const parts = text.split(',').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isInteger(n))) throw new Error(`bad point ${text}: use x,z or x,z,level`);
  return { x: parts[0]!, z: parts[1]!, level: parts[2] ?? 0 };
}

export function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((x, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [x, ...rest]));
}

export const tileText = (t: Tile) => `${t.x},${t.z}${t.level ? `,${t.level}` : ''}`;

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
  const hp = Number(value('--hp') ?? 10), combat = Number(value('--combat') ?? 3), coins = Number(value('--coins') ?? 0);
  const avoidHarm = has('--avoid-harm'), orders = has('--orders');
  const points = argv.map(parsePoint);
  if (points.length < 2) throw new Error('give at least two points');
  if (orders && points.length > 9) throw new Error('--orders: at most 7 stops');
  const acct = { skills: { Hitpoints: hp, Attack: 1, Strength: 1, Defence: 1 }, combatLevel: combat, varps: {}, items: [], coins, ...(avoidHarm ? { avoidHarm: true } : {}) };
  const world = await getWorld();
  const memo = new Map<string, { cost: number; kinds: string } | null>();
  const leg = (a: Tile, b: Tile) => {
    const k = `${tileText(a)}>${tileText(b)}`;
    if (!memo.has(k)) {
      const p = planTrip(world, a, b, acct, undefined, [], 3);
      memo.set(k, p ? { cost: p.cost, kinds: p.legs.map(l => l.kind).join(',') } : null);
    }
    return memo.get(k)!;
  };
  const chain = (ps: Tile[]) => {
    let total = 0;
    const parts = ps.slice(1).map((b, i) => { const l = leg(ps[i]!, b); total += l?.cost ?? NaN; return l; });
    return { total, parts };
  };
  if (orders) {
    const [start, end, ...stops] = points;
    const rows = permutations(stops).map(o => ({ order: [start!, ...o, end!], ...chain([start!, ...o, end!]) })).sort((a, b) => a.total - b.total);
    for (const r of rows) console.log(`${String(r.total).padStart(6)}  ${r.order.map(tileText).join(' > ')}`);
  } else {
    const c = chain(points);
    points.slice(1).forEach((b, i) => console.log(`${tileText(points[i]!).padEnd(14)} > ${tileText(b).padEnd(14)} ${c.parts[i] ? `${c.parts[i]!.cost}  (${c.parts[i]!.kinds})` : 'no route'}`));
    const direct = leg(points[0]!, points.at(-1)!);
    console.log(`chain ${c.total}  direct ${direct ? `${direct.cost} (${direct.kinds})` : 'no route'}${direct && Number.isFinite(c.total) ? `  saving ${c.total - direct.cost} tiles` : ''}`);
  }
  process.exit(0);
}
