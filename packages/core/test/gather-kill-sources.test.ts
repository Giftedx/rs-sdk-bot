import {expect,test} from 'bun:test';
import {gatherItems} from '../src/gather';
import type {Session} from '../src/inprocess';

const RAW_RAT_MEAT=2134,PEN={x:2935,z:3248};
const near=(a:{x:number;z:number},b:{x:number;z:number})=>Math.max(Math.abs(a.x-b.x),Math.abs(a.z-b.z))<=20;

// The Falador cow field (3031,3301): the nearest giant rat spawns are in the pen south-west of Falador, which has no
// route. The rat rule walks to the 2999,3194 rats first; when that walk fails too, the pen takes one walk for its cluster.
test('a kill gather walks past a whole cluster with no route to the next place',async()=>{
 let tick=0;
 const session={
  sdk:{getState:()=>({inventory:[],player:{worldX:3031,worldZ:3301,level:0},nearbyNpcs:[],skills:[]}),getEquipment:()=>[],getSkill:()=>({level:1})},
  tick:()=>tick,
  onTick:(fn:()=>void)=>{const timer=setInterval(()=>{tick++;fn();},1);return()=>clearInterval(timer);},
 } as unknown as Session;
 const walks:{x:number;z:number}[]=[];
 const walk=async(to:{x:number;z:number})=>{walks.push(to);return {ok:false,detail:'no route'};};
 const result=await gatherItems(session,{} as Parameters<typeof gatherItems>[1],[{id:RAW_RAT_MEAT,count:1,how:'kill'}],walk);
 expect(result).toContain('gathered 0 of 1 item 2134 (kill)');
 expect(walks[0]).toMatchObject({x:2999,z:3194});
 expect(walks.filter(w=>near(w,PEN)).length).toBe(1);
 expect(walks.some(w=>!near(w,PEN)&&!(w.x===2999&&w.z===3194))).toBe(true);
 expect(walks.length).toBeLessThanOrEqual(6);
});

test('clean ranarr weed plans a Taverley Chaos Druid kill (207) and identify (257) at Herblore 25+', async () => {
 const { MINE_SOURCES, gatherPlan, killSpawns, openTiles } = await import('../src/gather');
 const plan = gatherPlan([{ id: 257, count: 1 }], { x: 2890, z: 3450, level: 0 }, () => [], () => Infinity, killSpawns, 99, 1, () => [], 1, 99, (s) => (s === 'Herblore' ? 40 : 99));
 expect(plan.still).toEqual([]);
 expect(plan.gathers).toEqual([
  { id: 207, count: 1, how: 'kill' },
  { id: 257, count: 1, how: 'identify' },
 ]);
 const openDruids = openTiles(killSpawns(207));
 expect(openDruids.some(t => t.x >= 2925 && t.z >= 9840)).toBe(true);
 expect(openDruids.some(t => t.x === 2561 && t.z === 3355)).toBe(true);
 expect(openTiles(killSpawns(207), s => (s === 'Thieving' ? 45 : 99)).some(t => t.x === 2561 && t.z === 3355)).toBe(false);
 expect(openDruids.some(t => t.x === 2611 && t.z === 9483)).toBe(false);
 expect(MINE_SOURCES[434]!.tiles.some(t => t.x === 2680 && t.z === 3707)).toBe(false);
});
