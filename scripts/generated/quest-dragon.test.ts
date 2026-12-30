import {expect, test} from 'bun:test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import Module from 'node:module';
import {readFileSync} from 'node:fs';
import {elvargApproach, elvargBlocked} from '../../packages/workers/src/quest/sweep-plan';

test('Elvarg can switch off ranged breath from the gate-side contact despite the skull',()=>{
 const file=resolve('vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js');
 const m:any=new Module(file);m.filename=file;m._compile(readFileSync(file,'utf8'),file);
 const ray=m.exports;
 for(let x=2846;x<=2851;x++)for(let z=9633;z<=9637;z++){ray.allocateIfAbsent(x,z,0);ray.__set(x,z,0,0);}
 // m44_150.jm2, 736 animalskull_burnt. Elvarg tests the single SW tile, not the nearest edge.
 ray.changeLoc(2848,9634,0,1,1,true,false,true);
 const line=(x:number,z:number)=>ray.hasLineOfWalk(0,2847,9635,x,z,1,1,1,1,0);
 expect(line(2849,9634)).toBe(false);
 const contact=elvargApproach({x:2847,z:9635},{worldX:2847,worldZ:9636});
 expect(contact).toEqual({x:2847,z:9634});
 expect(line(contact!.x,contact!.z)).toBe(true);
 expect(elvargApproach({tileX:2847,tileZ:9635},{worldX:2849,worldZ:9634})).toEqual(contact);
 expect(elvargApproach({x:2847,z:9635},{worldX:2847,worldZ:9634})).toBeNull();
 expect(elvargApproach({x:2854,z:9638},{worldX:2847,worldZ:9636})).toBeNull();
 expect(elvargApproach(undefined,{worldX:2847,worldZ:9636})).toBeNull();
 // In the fight the skull blocks the ray to 2849,9634 from two stands of Elvarg, and the step east is clear for both.
 const ray2=(sx:number,x:number)=>ray.hasLineOfWalk(0,sx,9635,x,9634,1,1,1,1,0);
 for(const x of [2847,2848]){
  expect([ray2(x,2849),ray2(x,2850)]).toEqual([false,true]);
  expect(elvargBlocked({x,z:9635},{worldX:2849,worldZ:9634})).toEqual({x:2850,z:9634});
  expect(elvargBlocked({x,z:9635},{worldX:2850,worldZ:9634})).toBeNull();
 }
 expect(ray2(2849,2849)).toBe(true);
 expect(elvargBlocked({x:2849,z:9635},{worldX:2849,worldZ:9634})).toBeNull();
 expect(elvargBlocked(undefined,{worldX:2849,worldZ:9634})).toBeNull();
});

// Elvarg's lair, where the kill leaves the player, and a tile above ground.
const LAIR = {x: 2846, z: 9636}, SURFACE = {x: 3212, z: 3424};

function finishDragon(destination: string, runes = true, at = SURFACE) {
 const root=resolve(import.meta.dir,'../..');
 const library=pathToFileURL(resolve(root,'scripts/generated/quest-lib.ts')).href;
 const script=pathToFileURL(resolve(root,'scripts/generated/quest-dragon.ts')).href;
 const code=`import {mock} from 'bun:test';
 const calls=[];
 const q={s:{onTick:cb=>{cb();return()=>{};},direct:async()=>{}},msgCount:()=>1,stageFrom:env=>Number(process.env[env]??0),
  canCast:()=>${JSON.stringify(runes)},
  pos:()=>({worldX:${at.x},worldZ:${at.z},level:0}),st:()=>({}),T:()=>0,hp:()=>40,findLoc:()=>null,
  walk:async(label,points)=>{calls.push(['walk',label,points]);},
  climb:async(label)=>{calls.push(['climb',label]);},
  teleport:async(...args)=>{calls.push(['teleport',...args]);},
  end:async(...args)=>{calls.push(['end',...args]);console.log('DRAGON_FINISH '+JSON.stringify(calls));process.exit(0);},
  fail:async(message)=>{calls.push(['fail',message]);console.log('DRAGON_FINISH '+JSON.stringify(calls));process.exit(2);}};
 mock.module(${JSON.stringify(library)},()=>({openQuest:async()=>q}));
 await import(${JSON.stringify(script)});`;
 const result=Bun.spawnSync(['bun','-e',code],{cwd:root,env:{...process.env,DS_FROM:'16',DS_STOP:'99',DS_RETURN:destination},stdout:'pipe',stderr:'pipe',windowsHide:true,timeout:10000});
 const stdout=result.stdout.toString(),stderr=result.stderr.toString();
 const json=stdout.match(/^DRAGON_FINISH (.*)$/m)?.[1];
 if(!json)throw Error(stderr+stdout);
 return{code:result.exitCode,calls:JSON.parse(json) as unknown[][]};
}

test('Dragon Slayer keeps its quest endpoint when no return is requested and the player is above ground',()=>{
 expect(finishDragon('')).toEqual({code:0,calls:[['end',true,'qp=2 questMsg=true']]});
});

test('with Camelot Teleport runes, Dragon Slayer casts from the lair',()=>{
 expect(finishDragon('',true,LAIR)).toEqual({code:0,calls:[['teleport','dragon exit camelot','magic:camelot_teleport',2757,3478],['end',true,'qp=2 questMsg=true']]});
});

test('with no runes, Dragon Slayer leaves the lair by the secret wall and the volcano rope',()=>{
 expect(finishDragon('',false,LAIR)).toEqual({code:0,calls:[
  ['walk','lair to secret wall',[{x:2836,z:9600,tol:0}]],
  ['climb','secret wall'],
  ['walk','secret wall to volcano rope',[{x:2855,z:9569,tol:1}]],
  ['climb','volcano rope'],
  ['end',true,'qp=2 questMsg=true'],
 ]});
});

test('an explicit Varrock return uses the existing teleport before settlement',()=>{
 const result=finishDragon('varrock',true,LAIR);
 expect(result.code).toBe(0);
 expect(result.calls).toEqual([['teleport','dragon return varrock','magic:varrock_teleport',3212,3424],['end',true,'qp=2 questMsg=true']]);
});

test('an explicit return without its runes fails instead of walking from Crandor',()=>{
 const result=finishDragon('varrock',false,LAIR);
 expect(result.code).toBe(2);
 expect(result.calls).toHaveLength(1);
 expect(result.calls[0]![0]).toBe('fail');
 expect(String(result.calls[0]![1])).toContain('DS_RETURN varrock needs its teleport runes and Magic level');
});

test('an unknown return destination fails clearly',()=>{
 const result=finishDragon('unknown');
 expect(result.code).toBe(2);
 expect(String(result.calls[0]![1])).toContain('DS_RETURN must be varrock or empty');
});

test('a planned stop waits from the landing on Crandor to the way out of the lair',()=>{
 // The sail takes the ship and the 12 nails, so an escape from Crandor plays the way there again.
 const source=readFileSync(resolve(import.meta.dir,'quest-dragon.ts'),'utf8');
 const order=['if (FROM < 16) {','stop = await q.holdStop({ closed: true })',"q.walk('to crandor hole'","await kill('elvarg'","tele('dragon exit camelot'",'stop?.release()'].map(part=>source.indexOf(part));
 expect(order.every(i=>i>0)).toBe(true);
 expect(order).toEqual(order.toSorted((a,b)=>a-b));
});

test('inline Oziach and Crandor crash burst plans and Melzar flick match RS2 scripts',()=>{
 const source=readFileSync(resolve(import.meta.dir,'quest-dragon.ts'),'utf8');
 const parsePlan=(name:string):(string|number)[]=>{
  const m=source.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\] as const;`));
  expect(m).toBeTruthy();
  return m![1]!.split(',').map(s=>s.trim()).filter(Boolean).map(t=>t==="'R'"?'R':Number(t));
 };
 const oziach=parsePlan('DRAGON_OZIACH_PLAN');
 expect(oziach).toHaveLength(40);
 expect(oziach.filter(t=>t==='R')).toHaveLength(30);
 expect(oziach.filter(t=>typeof t==='number')).toEqual([2471,2461,2461,2471,2462,2461,2482,2483,2484,2485]);
 expect(parsePlan('DRAGON_CRASH_PLAN')).toEqual(['R','R','R']);
 expect(source).toContain('/fair day my friend/i.test(dlgText())');
 expect(source).toContain("await kill('melzar', NPC.melzar, ITEM.magenta, 200, true);");
 expect(source).toContain('/loud crack/i.test(crashText) ? DRAGON_CRASH_PLAN : undefined');
});
