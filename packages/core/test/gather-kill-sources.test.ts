import {expect,test} from 'bun:test';
import {gatherItems} from '../src/gather';
import type {Session} from '../src/inprocess';

const RAW_RAT_MEAT=2134,PEN={x:2935,z:3248};
const near=(a:{x:number;z:number},b:{x:number;z:number})=>Math.max(Math.abs(a.x-b.x),Math.abs(a.z-b.z))<=20;

// The Falador cow field (3031,3301): the nearest giant rat spawns are in the Taverley pen, which has no route.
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
 expect(near(walks[0]!,PEN)).toBe(true);
 expect(walks.some(w=>!near(w,PEN))).toBe(true);
 expect(walks.length).toBeLessThanOrEqual(6);
});
