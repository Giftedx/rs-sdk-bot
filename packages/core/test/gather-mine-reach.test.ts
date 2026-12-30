import {expect,test} from 'bun:test';
import {gatherItems,gemToDrop} from '../src/gather';
import type {Session} from '../src/inprocess';

const CLAY=434,BRONZE_PICKAXE=1265,EMERALD=1621,SAPPHIRE=1623;

// A rock that the client cannot path to: in sight from the walk's end, with no route (Rimmington clay rocks).
function mineSession(rock:{reachable?:boolean},reply:{success:boolean;reason?:string;message?:string}){
 let tick=0,interacts=0,at={x:2982,z:3241};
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

test('a full pack stops mining before another click; a gem gained mid-cycle is dropped and the mining goes on', async () => {
 for (const mode of ['full','knife','knife deadline','ordinary','last ore','gem held at start']) {
  const f=mineSession({}, {success:true});
  const ids:number[]=[BRONZE_PICKAXE,...(mode.startsWith('knife')?[946,1511]:[]),...(mode==='gem held at start'?[SAPPHIRE]:[])];
  while(ids.length<(mode==='full'?28:27))ids.push(453);
  const state=f.session.sdk.getState.bind(f.session.sdk);
  const s:any=f.session;
  s.sdk.getState=()=>({...state(),inventory:ids.map((id,slot)=>({id,slot,count:1}))});
  let swings=0;
  const drops:number[]=[];
  if(mode==='knife deadline'){
   const clock=s.tick;
   s.tick=()=>clock()+30*swings;
  }
  // The first swing at a 27-slot pack gives a gem (or the last ore); the next gives the clay.
  const gem=mode==='gem held at start'?SAPPHIRE:EMERALD;
  const swing=async()=>{ swings++;ids.push(mode==='last ore'||swings>1?CLAY:gem);return {success:true}; };
  s.direct=async(a:any)=>a.type==='interactLoc'?swing():{success:true};
  s.bot.interactLoc=swing;
  s.bot.dropItem=async(item:{id:number;slot:number})=>{drops.push(item.id);ids.splice(item.slot,1);return {success:true};};
  const run=await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk);
  if(mode==='full'){expect(run).toContain('inventory full mining');expect(swings).toBe(0);}
  else if(mode==='last ore'){expect(run).toBeNull();expect(swings).toBe(1);}
  else {
   // Only the gem that came during the run is dropped; a gem held at the start stays.
   expect(run).toBeNull();
   expect(swings).toBe(2);
   expect(drops).toEqual([gem]);
   expect(ids.filter(id=>id===gem)).toHaveLength(mode==='gem held at start'?1:0);
  }
  if(mode==='knife deadline')expect(s.tick()).toBe(60);
 }
});

test('a rock with no route is never clicked, and its cluster is left at once',async()=>{
 const f=mineSession({reachable:false},{success:true});
 const result=await gatherItems(f.session,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk);
 expect(result).toContain('gathered 0 of 1 item 434 (mine)');
 const {interacts,walks}=f.counts();
 expect(interacts).toBe(0);
 // One walk to each cluster, the Rimmington rocks first, and at most six walks.
 expect(walks.length).toBeGreaterThan(1);
 expect(walks.length).toBeLessThanOrEqual(6);
 expect(near(walks[0]!,{x:2986,z:3239})).toBe(true);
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

test('gemToDrop picks the cheapest gem that came during the run and that no gather asks for',()=>{
 const pack=(...ids:number[])=>ids.map((id,slot)=>({id,slot,count:1}));
 const none=new Map<number,number>();
 expect(gemToDrop(pack(BRONZE_PICKAXE,EMERALD,SAPPHIRE),none,new Map([[CLAY,1]]))?.id).toBe(SAPPHIRE);
 // A gem held when the run started stays: only a count above the start counts.
 expect(gemToDrop(pack(BRONZE_PICKAXE,SAPPHIRE),new Map([[SAPPHIRE,1]]),none)).toBeUndefined();
 expect(gemToDrop(pack(SAPPHIRE,SAPPHIRE,EMERALD),new Map([[SAPPHIRE,1]]),none)?.id).toBe(SAPPHIRE);
 // A gem that a gather of the run asks for stays.
 expect(gemToDrop(pack(EMERALD),none,new Map([[EMERALD,2]]))).toBeUndefined();
 expect(gemToDrop(pack(EMERALD,SAPPHIRE),none,new Map([[SAPPHIRE,2]]))?.id).toBe(EMERALD);
 // Items other than the mining gems are never chosen.
 expect(gemToDrop(pack(BRONZE_PICKAXE,453,CLAY),none,none)).toBeUndefined();
});

test('knife mining skips only a guaranteed award or a delay confirmed by the server', async () => {
 for(const [level,ore,rock,gem,expected,swing=1,delay=false] of [
  [47,CLAY,2108,false,[0,3]], [48,CLAY,2108,false,[0]], [51,436,2090,false,[0]],
  [51,438,2094,false,[0]], [51,440,2092,false,[0,3]], [51,436,2090,true,[0,3]],
  [51,438,2094,false,[0,3],0],
  [62,440,2092,false,[0,3]], [63,440,2092,false,[0]], [99,440,2093,false,[0]],
  [99,440,2092,true,[0,3]], [99,440,2092,false,[0,3],0], [99,453,2096,false,[0,3]],
  [99,453,2096,false,[0],1,true], [99,447,2102,false,[0],1,true],
 ] as const){
  const f=mineSession({}, {success:true});
  const s:any=f.session;
  const base=s.sdk.getState;
  s.sdk.getSkill=()=>({level});
  s.sdk.getState=()=>{
   const state=base();
   const ids=[BRONZE_PICKAXE,946,1511,...(gem && s.tick()>=3?[SAPPHIRE]:[]),...(s.tick()>=4?[ore]:[])];
   const gameMessages=[{type:0,text:'You swing your pick at the rock.',tick:swing}];
   return {...state,player:{...state.player,delayed:delay && s.tick()===3},gameMessages,nearbyLocs:[{...state.nearbyLocs[0],id:rock,distance:1}],inventory:ids.map((id,slot)=>({id,slot,count:1}))};
  };
  const clicks:number[]=[];
  s.direct=async(a:any)=>{if(a.type==='interactLoc')clicks.push(s.tick());return {success:true};};
  expect(await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:ore,count:1,how:'mine'}],f.walk)).toBeNull();
  expect(clicks).toEqual([...expected]);
 }
});

test('each knife reset closes the queued cut before the click on the rock, which another player can take in that tick', async () => {
 const f=mineSession({}, {success:true});
 const ids:number[]=[BRONZE_PICKAXE,946,1511];
 const state=f.session.sdk.getState.bind(f.session.sdk);
 const s:any=f.session;
 s.sdk.getState=()=>({...state(),inventory:ids.map((id,slot)=>({id,slot,count:1}))});
 const sent=new Map<number,string[]>();
 s.direct=async(a:any)=>{
  sent.set(s.tick(),[...sent.get(s.tick())??[],a.type]);
  if(a.type==='interactLoc'&&s.tick()>=6)ids.push(CLAY);
  return {success:true};
 };
 expect(await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk)).toBeNull();
 const resets=[...sent.values()].filter(types=>types.includes('clickComponent'));
 expect(resets.length).toBeGreaterThan(1);
 for(const types of resets)expect(types).toEqual(['closeModal','useItemOnItem','clickComponent','interactLoc']);
});

test('a 3-tick mining series with no ore by its 30-tick bound clicks the rock again at once', async () => {
 const f=mineSession({}, {success:true});
 const ids:number[]=[BRONZE_PICKAXE,946,1511];
 const state=f.session.sdk.getState.bind(f.session.sdk);
 const s:any=f.session;
 s.sdk.getState=()=>({...state(),inventory:ids.map((id,slot)=>({id,slot,count:1}))});
 // Dragon Slayer coal, route chain 50247987017 seed 7: the series ran 30 ticks with no ore, and the next click came 15
 // ticks later (the gather loop waited for an ore that no swing could bring).
 const clicks:number[]=[];
 s.direct=async(a:any)=>{
  if(a.type!=='interactLoc')return {success:true};
  clicks.push(s.tick());
  if(s.tick()>=40)ids.push(CLAY);
  return {success:true};
 };
 const run=await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk);
 expect(run).toBeNull();
 const gaps=clicks.slice(1).map((t,i)=>t-clicks[i]!);
 expect(Math.max(...gaps)).toBeLessThanOrEqual(4);
});

test('stepUse opens multi-door vestibules (East Ardougne 2648,3297) and doors up to 8 tiles away (Seers 2715,3476) without retrying locked doors', async () => {
 const SEAWEED = 401, SODA_ASH = 1781;
 for (const scenario of ['two-door-ardy', 'radius7-seers', 'locked-door'] as const) {
  let tick = 0;
  let at = scenario === 'radius7-seers' ? { x: 2717, z: 3474 } : { x: 2649, z: 3297 };
  const range = scenario === 'radius7-seers' ? { x: 2715, z: 3476 } : { x: 2648, z: 3297 };
  const openSet = new Set<string>();
  const opened: string[] = [];
  const walks: { x: number; z: number }[] = [];
  const inv: { id: number; count: number; slot: number }[] = [{ id: SEAWEED, count: 1, slot: 0 }];
  const required = scenario === 'two-door-ardy' ? ['2650,3297', '2648,3299']
   : scenario === 'radius7-seers' ? ['2713,3483']
   : ['never'];
  const doors = scenario === 'two-door-ardy'
   ? [{ id: 1530, name: 'Door', x: 2650, z: 3297, reachable: true }, { id: 1530, name: 'Door', x: 2648, z: 3299, reachable: true }]
   : scenario === 'radius7-seers'
   ? [{ id: 1530, name: 'Door', x: 2716, z: 3472, reachable: true }, { id: 1530, name: 'Door', x: 2713, z: 3483, reachable: true }]
   : [{ id: 1530, name: 'Door', x: 2648, z: 3299, reachable: true }];
  const rangeReachable = () => required.every(k => openSet.has(k));
  const s = {
   sdk: {
    getState: () => ({
     inventory: inv,
     player: { worldX: at.x, worldZ: at.z, level: 0 },
     interface: { isOpen: false },
     nearbyLocs: [
      { id: 2728, name: 'Range', x: range.x, z: range.z, reachable: rangeReachable(), optionsWithIndex: [{ text: 'Cook', opIndex: 1 }] },
      ...doors.filter(d => !openSet.has(`${d.x},${d.z}`)).map(d => ({ ...d, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] })),
     ],
    }),
    getDialog: () => ({ isOpen: false }),
    getEquipment: () => [],
    getSkill: () => ({ level: 99 }),
   },
   tick: () => tick,
   onTick: (fn: () => void) => { const timer = setInterval(() => { tick++; fn(); }, 1); return () => clearInterval(timer); },
   bot: {
    interactLoc: async (loc: { x: number; z: number }) => {
     const k = `${loc.x},${loc.z}`;
     opened.push(k);
     if (scenario !== 'locked-door') openSet.add(k);
     return { success: true };
    },
    useItemOnLoc: async (_item: unknown, loc: { x: number; z: number }) => {
     if (loc.x !== range.x || loc.z !== range.z || !rangeReachable()) {
      return { success: false, reason: 'cant_reach', message: 'Cannot reach Range' };
     }
     inv.splice(0, inv.length, { id: SODA_ASH, count: 1, slot: 0 });
     return { success: true };
    },
   },
  } as unknown as Session;
  const walk = async (to: { x: number; z: number }) => { walks.push(to); at = { x: to.x, z: to.z }; return { ok: true }; };
  const res = await gatherItems(s, {} as Parameters<typeof gatherItems>[1], [{ id: SODA_ASH, count: 1, how: 'use' }], walk);
  if (scenario === 'two-door-ardy') {
   expect(res).toBeNull();
   expect(walks).toHaveLength(1);
   expect(opened).toEqual(['2650,3297', '2648,3299']);
  } else if (scenario === 'radius7-seers') {
   expect(res).toBeNull();
   expect(walks).toHaveLength(1);
   expect(opened).toEqual(['2716,3472', '2713,3483']);
  } else {
   expect(res).toContain('gathered 0 of 1 item 1781 (use)');
   // Locked door is tried at most once at the range before breaking to the next range.
   expect(opened.filter(k => k === '2648,3299')).toHaveLength(1);
  }
 }
});

test('a rock that a rival empties is left for the next rock within two ticks, and it takes no try from the series', async () => {
 const IRON=440,FULL=2092,BARE=450;
 const f=mineSession({}, {success:true});
 const s:any=f.session;
 const base=s.sdk.getState;
 const ids:number[]=[BRONZE_PICKAXE];
 // Two rocks at the mine west of Falador. A rival empties the clicked rock four ticks after each of the first twelve clicks,
 // and the other rock is then full again. The series of one ore has seven tries.
 const spots=[{x:2903,z:3353},{x:2904,z:3354}];
 const clicks:{tick:number;spot:number}[]=[];
 const bare=(spot:number)=>{const last=clicks.at(-1);return !!last && last.spot===spot && clicks.length<=12 && s.tick()>=last.tick+4;};
 s.sdk.getState=()=>({...base(),inventory:ids.map((id,slot)=>({id,slot,count:1})),
  nearbyLocs:spots.map((p,i)=>({...p,distance:1,id:bare(i)?BARE:FULL,optionsWithIndex:bare(i)?[]:[{text:'Mine',opIndex:1}]}))});
 s.bot.interactLoc=async(rock:{x:number})=>{
  clicks.push({tick:s.tick(),spot:spots.findIndex(p=>p.x===rock.x)});
  if(clicks.length>12)ids.push(IRON);
  return {success:true};
 };
 // A stop on another walk gives the mine up after three taken rocks, also when the next rock group is in reach.
 expect(await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:IRON,count:1,how:'mine'}],f.walk,{passing:true})).toBeString();
 expect(clicks).toHaveLength(3);
 clicks.length=0;
 expect(await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:IRON,count:1,how:'mine'}],f.walk)).toBeNull();
 expect(clicks).toHaveLength(13);
 clicks.slice(1).forEach((c,i)=>expect(c.tick-clicks[i]!.tick).toBeLessThanOrEqual(8));
});

test('an open level-up window does not hold the next rock click; another window keeps the SDK click', async () => {
 for (const [text,direct] of [['@dbl@Congratulations, you just advanced a mining level.',1],['Doric hands you 180 coins.',0]] as const) {
  const f=mineSession({distance:1} as any, {success:true});
  const s:any=f.session;
  const base=s.sdk.getState;
  const ids:number[]=[BRONZE_PICKAXE];
  let sdk=0,sent=0;
  s.sdk.getState=()=>({...base(),inventory:ids.map((id,slot)=>({id,slot,count:1})),dialog:{isOpen:true,options:[{index:1,text:'Click here to continue'}],allComponents:[{text}]}});
  s.bot.interactLoc=async()=>{sdk++;ids.push(CLAY);return {success:true};};
  s.direct=async(a:any)=>{expect(a).toMatchObject({type:'interactLoc',locId:2108,optionIndex:1});sent++;ids.push(CLAY);return {success:true};};
  expect(await gatherItems(s,{} as Parameters<typeof gatherItems>[1],[{id:CLAY,count:1,how:'mine'}],f.walk)).toBeNull();
  expect([sent,sdk]).toEqual([direct,1-direct]);
 }
});
