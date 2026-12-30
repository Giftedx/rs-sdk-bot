import {expect,test} from 'bun:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {resolveBossStep} from './aio-boss';
import {importAioLoadout,resolveLogisticsStep} from './aio-logistics';
import {runAioMarket} from './aio-market';
import {buildGatherDeps,mergeSkillerEnv,resolveSkillerStep} from './aio-skiller';
import {cookingRecipes} from '../packages/workers/src/bank-artisan';
import {planAioPipeline,toSwarmChainJob} from './aio';
import {parseStep} from '../packages/core/src/chain-step';
import {workerEntries} from '../packages/core/src/worker-release';

const root=resolve(import.meta.dir,'..');

test('travel and prayer recovery workers dispatch through AIO with the worker argument contract',()=>{
 expect(resolveLogisticsStep('walk-edge')).toEqual({script:'scripts/aio-logistics.ts',args:['walk-edge'],env:{}});
 expect(resolveLogisticsStep('restore-prayer',['ALTAR=3243,3208'])).toEqual({script:'scripts/aio-logistics.ts',args:['restore-prayer'],env:{ALTAR: '3243,3208'}});
 expect(resolveLogisticsStep('cure-poison')).toEqual({script:'scripts/aio-logistics.ts',args:['cure-poison'],env:{}});
});

test('KBD positional limit reaches the fight worker environment and invalid limits fail before login',()=>{
 expect(resolveBossStep('kbd',['500'])).toEqual({script:'scripts/aio-boss.ts',args:['kbd'],env:{CAP:'500'}});
 expect(resolveBossStep('kbd',['500','CAP=700','TRIP_CAP=5000']).env).toEqual({CAP:'700',TRIP_CAP:'5000'});
 for(const args of [['0'],['1001'],['5000'],['not-a-cap'],['100','200']])expect(()=>resolveBossStep('kbd',args)).toThrow('1..1000');
});

test('offline loadout importer works through direct AIO, pipelines and generated swarm chains',()=>{
 const folder=mkdtempSync(join(tmpdir(),'aio loadout-')),source=join(folder,'source.json'),bindings=join(folder,'bindings.json');
 try{
  writeFileSync(source,JSON.stringify({inv:[{id:10003}],eq:[]}));
  writeFileSync(bindings,JSON.stringify({items:{10003:385},bank:{x:2655,z:3283,level:0},cap:600,maximumMoves:128,packPolicy:'exact-counts'}));
  const step=resolveLogisticsStep('loadout-import',[source,bindings]);
  expect(step).toEqual({script:'scripts/aio-logistics.ts',args:['loadout-import',source,bindings],env:{}});
  expect(importAioLoadout([source,bindings]).pack).toEqual([{id:385,count:1}]);
  const specs=[`logistics:loadout-import ${JSON.stringify(source)} ${JSON.stringify(bindings)}`];
  const chain=toSwarmChainJob('Offline','setup','Compile owned kit',[
   ...planAioPipeline(specs),...planAioPipeline(specs),
  ]);
  const commands=[
   ['scripts/aio-logistics.ts','Offline','loadout-import',source,bindings],
   ['scripts/aio.ts','pipeline','Offline',...specs],
   [chain.script,'Offline',...chain.args],
  ];
  for(const command of commands){
   const r=spawnSync(process.execPath,command,{cwd:root,encoding:'utf8',timeout:20000,windowsHide:true});
   expect(r.status,r.stderr).toBe(0);
   expect(r.stdout).toContain('"id": 385');
   expect(r.stdout).toMatch(/^RESULT ok/m);
   expect(r.stdout).not.toContain('RESULT fail');
  }
  expect(()=>resolveLogisticsStep('loadout-import',[source])).toThrow('requires');
  writeFileSync(source,JSON.stringify({inv:[{id:999}],eq:[]}));
  expect(()=>importAioLoadout([source,bindings])).toThrow('explicit native binding');
 }finally{rmSync(folder,{recursive:true,force:true});}
});

test('catalog route identifiers and literal worker options survive generated host and swarm chains',()=>{
 const specs=['skiller:fishing:harpoon CAP=500','pvp:roam LOOPS=3 ARMY_OPTS={"pace":2}','quester:mode:sweep cook'];
 const steps=planAioPipeline(specs);
 expect(steps[0]!.args).toEqual(['gather','fishing','harpoon','harpoon']);
 expect(steps[1]!.args).toEqual(['roam','LOOPS=3','ARMY_OPTS={"pace":2}']);
 expect(steps[2]!.args).toEqual(['sweep','cook']);
 const job=toSwarmChainJob('Example','mixed','Use exact routes',steps);
 expect(job.args.map(parseStep)).toEqual(steps);
 expect(workerEntries(job.script,job.args)).toEqual(expect.arrayContaining(['scripts/aio-pvp.ts','scripts/aio-skiller.ts','scripts/aio-quester.ts']));
 expect(()=>planAioPipeline([' '])).toThrow('requires');
});

test('aio-boss exposes blue-dragon and aio-skiller preserves caller env precedence over route defaults',()=>{
 expect(resolveBossStep('blue-dragon',['CAP=2000'])).toEqual({script:'scripts/aio-boss.ts',args:['blue-dragon'],env:{CAP:'2000'}});
 const orbStep=resolveSkillerStep('magic','orbs',['air']);
 expect(orbStep.env.ORB_TRIP).toBe('1');
 const callerWins=mergeSkillerEnv(orbStep.env,{ORB_TRIP:'0',CAP:'900',EMPTY:undefined},['air']);
 expect(callerWins.ORB_TRIP).toBe('0');
 expect(callerWins.CAP).toBe('900');
 const cliWins=mergeSkillerEnv(orbStep.env,{ORB_TRIP:'0',CAP:'900'},['air','CAP=1200']);
 expect(cliWins.ORB_TRIP).toBe('0');
 expect(cliWins.CAP).toBe('1200');
 const gatherStep=resolveSkillerStep('thieving','knights-stable',[]);
 expect(gatherStep.script).toBe('scripts/aio-skiller.ts');
 expect(gatherStep.args[0]).toBe('gather');
});

test('aio-market earth-shop validates parameters before login and aio-skiller bank-job settles cleanly on openBot failure',async()=>{
 await expect(runAioMarket('NoLoginAcct',['earth-shop','aubury','badcap'],{})).rejects.toThrow('usage: bun scripts/aio-market.ts');
 const dir=mkdtempSync(join(tmpdir(),'aio-skiller-bank-'));
 const jobPath=join(dir,'bank.json');
 try{
  const validRecipe=cookingRecipes().recipes[0]!.name;
  writeFileSync(jobPath,JSON.stringify({family:'cooking',recipe:validRecipe,target:1,batch:1,cap:200,returnTicks:50,members:false}));
  // Unconfigured account should fail during openBot and settle with RESULT fail via finally rather than crashing before finish.
  const r=spawnSync(process.execPath,['scripts/aio-skiller.ts','NoSuchAcct99','bank-job',jobPath],{cwd:root,encoding:'utf8',timeout:20000,windowsHide:true});
  expect(r.status).toBe(1);
  expect(r.stdout).toMatch(/^RESULT fail /m);
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
});

test('runAioPipeline stops before spawning child steps when STOP_FILE or account stop exists in root',async()=>{
 const {mkdirSync}=await import('node:fs');
 const {runAioPipeline}=await import('./aio');
 const dir=mkdtempSync(join(tmpdir(),'aio-pipe-stop-'));
 try{
  mkdirSync(join(dir,'.practice'),{recursive:true});
  writeFileSync(join(dir,'.practice','stop-custom'),'1');
  const out=await runAioPipeline('MixedCaseAcct',['skiller:woodcutting:loop'],1,{STOP_FILE:'.practice/stop-custom'},dir);
  expect(out).toBe('RESULT fail stop file chain rounds=0 ok=0 failed=0');
 }finally{
  rmSync(dir,{recursive:true,force:true});
 }
});

function startTickPump(step: () => void): () => void {
    let active = true, handle: ReturnType<typeof setImmediate> | undefined;
    const run = () => { if (!active) return; step(); if (active) handle = setImmediate(run); };
    handle = setImmediate(run);
    return () => { active = false; if (handle) clearImmediate(handle); };
}

test('the walk that the skiller gives its workers: with no route out of the lighthouse it takes the way out of the quest first', async () => {
    const deps = await buildGatherDeps();
    const market = { x: 2654, z: 3283, level: 0 };
    // The rocks east of the lighthouse, the house, and the basement where the finished quest ends.
    for (const start of [{ worldX: 2556, worldZ: 3616, level: 0 }, { worldX: 2509, worldZ: 3640, level: 0 }, { worldX: 2515, worldZ: 9996, level: 1 }]) {
        const player = { ...start }, callbacks = new Set<() => void>();
        let tick = 0, walks = 0;
        const s = {
            tick: () => tick, ended: new Promise(() => {}),
            onTick: (cb: () => void) => { callbacks.add(cb); return () => callbacks.delete(cb); },
            sdk: { getState: () => ({ player: { ...player }, nearbyLocs: [], nearbyNpcs: [], nearbyPlayers: [], inventory: [],
                skills: [{ name: 'Hitpoints', level: 99, baseLevel: 99 }] }) },
            direct: async (action: any) => {
                if (action.type === 'walkTo') Object.assign(player, { worldX: action.x, worldZ: action.z });
                if (action.type === 'interactLoc') {
                    if (action.locId === 4412) Object.assign(player, { worldX: 2509, worldZ: 3637, level: 0 });
                    if (action.locId === 4577) player.worldZ = 3635;
                    if (action.locId === 4615) player.worldX = 2599;
                }
                return { success: true };
            },
        } as any;
        const walk = async () => {
            walks++;
            return player.worldX >= 2598 && player.level === 0 ? { ok: true } : { ok: false, reason: 'precondition', detail: 'no route to 2654,3283,0' };
        };
        const timer = startTickPump(() => { tick++; for (const cb of callbacks) cb(); });
        try {
            expect([start.worldX, await deps.walkTargetPersist!(s, market, 4, walk)]).toEqual([start.worldX, { ok: true }]);
            expect(walks).toBe(2);
        } finally { timer(); }
    }
});
