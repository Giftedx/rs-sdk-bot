import {expect, test} from 'bun:test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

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

test('with no return, Dragon Slayer leaves the lair by the secret wall and the volcano rope',()=>{
 expect(finishDragon('',true,LAIR)).toEqual({code:0,calls:[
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
