import {expect,test} from 'bun:test';
import {gatherItems} from '../src/gather';
import type {Session} from '../src/inprocess';

const CLAY=434,BRONZE_PICKAXE=1265;

// A clay rock that the client cannot path to: in sight from the walk's end, with no route (the Rellekka rocks).
function mineSession(rock:{reachable?:boolean},reply:{success:boolean;reason?:string;message?:string}){
 let tick=0,interacts=0,at={x:2676,z:3709};
 const session={
  sdk:{
   getState:()=>({inventory:[{id:BRONZE_PICKAXE,count:1,slot:0}],player:{worldX:at.x,worldZ:at.z,level:0},
    nearbyLocs:[{id:2108,x:at.x+4,z:at.z,distance:4,optionsWithIndex:[{text:'Mine',opIndex:1}],...rock}]}),
   getEquipment:()=>[],
   getSkill:()=>({level:30}),
  },
  tick:()=>tick,
  onTick:(fn:()=>void)=>{const timer=setInterval(()=>{tick++;fn();},1);return()=>clearInterval(timer);},
  bot:{interactLoc:async()=>{interacts++;return reply;}},
 } as unknown as Session;
 const walks:{x:number;z:number}[]=[];
 const walk=async(to:{x:number;z:number})=>{walks.push(to);at={x:to.x,z:to.z};return {ok:true};};
 return {session,walk,counts:()=>({interacts,walks})};
}

const near=(a:{x:number;z:number},b:{x:number;z:number})=>Math.max(Math.abs(a.x-b.x),Math.abs(a.z-b.z))<=20;

test('a rock with no route is never clicked, and its cluster is left at once',async()=>{
 const f=mineSession({reachable:false},{success:true});
 const result=await gatherItems(f.session,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk);
 expect(result).toContain('gathered 0 of 1 item 434 (mine)');
 const {interacts,walks}=f.counts();
 expect(interacts).toBe(0);
 // One walk to each cluster, the four Rellekka rocks first, and at most six walks.
 expect(walks.length).toBeGreaterThan(1);
 expect(walks.length).toBeLessThanOrEqual(6);
 expect(near(walks[0]!,{x:2680,z:3707})).toBe(true);
 walks.forEach((w,i)=>walks.slice(0,i).forEach(v=>expect(near(w,v)).toBe(false)));
});

test('a cant_reach reply ends the series at that rock',async()=>{
 const f=mineSession({},{success:false,reason:'cant_reach',message:'Cannot reach Rocks: no route'});
 const result=await gatherItems(f.session,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk);
 expect(result).toContain('gathered 0 of 1 item 434 (mine)');
 // One click at each cluster's rock: the cant_reach reply leaves the cluster.
 const {interacts,walks}=f.counts();
 expect(walks.length).toBeGreaterThan(1);
 expect(walks.length).toBeLessThanOrEqual(6);
 expect(interacts).toBe(walks.length);
});
