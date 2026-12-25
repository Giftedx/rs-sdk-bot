import {test,expect} from 'bun:test';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {gateSteps,statusBody,checkoutProblem,localSteps,partSteps,postScopeProblem,skipArgs,skipSteps,parallelCheckOrder,runParallelChecks} from './ci-gate';

test('a posted status needs the SDK patch and no changed or untracked files',()=>{
 expect(checkoutProblem('',true,true)).toBeNull();
 expect(checkoutProblem('?? scripts/new-helper.ts\n',true,true)).toContain('scripts/new-helper.ts');
 expect(checkoutProblem(' M scripts/a.ts\n',true,false)).toBeNull();
 expect(checkoutProblem('',false,false)).toContain('rs-sdk-working.patch');
});

test('the gate runs exactly the workflow\'s one-line bun checks from the linux job, with resolved env',()=>{
 const steps=gateSteps(readFileSync(join(import.meta.dir,'..','.github','workflows','ci.yml'),'utf8'));
 expect(steps.map(s=>s.cmd.join(' '))).toEqual([
  'bun run check-pin',
  'bun tools/check-no-diary.ts --list',
  'bun tools/check-doc-links.ts',
  'bun tools/check-architecture.ts',
  'bun tools/check-rev289-parity.ts --strict',
  'bun run typecheck',
  'bun test ./scripts ./packages ./tools',
  'bun test ./packages/dashboard',
 ]);
 expect(steps[5]!.env).toEqual({NODE_OPTIONS:'--max-old-space-size=6144'});
 expect(steps[6]!.env).toEqual({});
 expect(steps[0]!.env).toEqual({});
});

test('gateSteps ignores non-linux jobs and strips GitHub template env vars',()=>{
 const yml=[
  'jobs:',
  '  preparation-practice:',
  '    steps:',
  '      - run: bun run bench-only',
  '  linux:',
  '    steps:',
  '      - run: bun tools/test-shards.ts --part $TEST_PART ./scripts',
  '        env:',
  '          TEST_PART: ${{ matrix.part }}/2',
  '          CUSTOM_FLAG: 1',
  '  windows:',
  '    steps:',
  '      - run: bun run win-only',
 ].join('\n');
 expect(gateSteps(yml)).toEqual([{name:'bun tools/test-shards.ts --part $TEST_PART ./scripts',cmd:['bun','test','./scripts'],env:{CUSTOM_FLAG:'1'}}]);
 expect(gateSteps('jobs:\n  windows:\n    steps:\n      - run: bun run win-only\n')).toEqual([]);
});

test('setup steps and multi-line scripts are not gate checks',()=>{
 const yml=['    steps:','      - uses: actions/checkout@v4','        with:','          submodules: recursive','      - name: Install','        run: |','          bun install --no-save','      - run: bun test ./x  # comment','      - run: git -C vendor apply p.patch'].join('\n');
 expect(gateSteps(yml).map(s=>s.cmd)).toEqual([['bun','test','./x']]);
});

test('the posted status names the failed check, or the count and time',()=>{
 expect(statusBody(true,[{name:'a',ok:true,s:10.4},{name:'b',ok:true,s:20}])).toEqual({state:'success',context:'local-gate',description:'2 checks passed in 30 s'});
 expect(statusBody(false,[{name:'bun run typecheck',ok:false,s:5}]).description).toBe('failed: bun run typecheck');
});

test('the local gate runs the test steps in shards, keeps isolated dashboard tests on --full part 1, and skips exact duplicates',()=>{
 const steps=[{cmd:['bun','run','typecheck']},{cmd:['bun','test','./scripts','./packages','./tools']},{cmd:['bun','test','./packages/dashboard']},{cmd:['bun','test','./scripts']}];
 expect(localSteps(steps,false).map(s=>s.cmd.join(' '))).toEqual(['bun run typecheck','bun tools/test-shards.ts --changed origin/master ./scripts ./packages ./tools']);
 const full=localSteps(steps,true);
 expect(full.map(s=>s.cmd.join(' '))).toEqual(['bun run typecheck','bun tools/test-shards.ts ./scripts ./packages ./tools','bun test ./packages/dashboard']);
 expect(partSteps(full,'1/6').map(s=>s.cmd.join(' '))).toEqual(['bun run typecheck','bun tools/test-shards.ts --part 1/6 ./scripts ./packages ./tools','bun test ./packages/dashboard']);
 expect(partSteps(full,'2/6').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts --part 2/6 ./scripts ./packages ./tools']);
});

test('--skip drops each step whose command holds the text; the Windows checks runner skips tsc, which linux (1) runs',()=>{
 const steps=[{cmd:['bun','run','typecheck']},{cmd:['bun','run','check-pin']},{cmd:['bun','test','./packages/dashboard']}];
 expect(skipSteps(steps,['typecheck']).map(s=>s.cmd.join(' '))).toEqual(['bun run check-pin','bun test ./packages/dashboard']);
 expect(skipSteps(steps,[])).toEqual(steps);
 expect(skipArgs(['--full','--skip','typecheck','--checks','--skip','dashboard'])).toEqual(['typecheck','dashboard']);
 const yml=readFileSync(join(import.meta.dir,'..','.github','workflows','ci.yml'),'utf8');
 expect(yml).toContain('gate: --checks --skip typecheck');
 // The linux job still runs tsc.
 expect(yml).toContain('run: bun run typecheck');
});

test('a CI test-shards step is the bun test step that it splits, and --part splits the gate the same way',()=>{
 const yml=['      - run: bun tools/test-shards.ts --part $TEST_PART ./scripts ./packages ./tools','        env:','          TEST_PART: ${{ matrix.part }}/2','      - run: bun run typecheck'].join('\n');
 expect(gateSteps(yml).map(s=>s.cmd.join(' '))).toEqual(['bun test ./scripts ./packages ./tools','bun run typecheck']);
 const local=localSteps(gateSteps(yml),true);
 expect(partSteps(local,'1/3').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts --part 1/3 ./scripts ./packages ./tools','bun run typecheck']);
 expect(partSteps(local,'2/3').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts --part 2/3 ./scripts ./packages ./tools']);
 expect(partSteps(local,undefined)).toEqual(local);
});

test('every repo file referenced by sha256sum or bun in ci.yml and setup-practice exists on disk',()=>{
 const root=join(import.meta.dir,'..');
 const files=[
  readFileSync(join(root,'.github','workflows','ci.yml'),'utf8'),
  readFileSync(join(root,'.github','actions','setup-practice','action.yml'),'utf8'),
 ];
 const refs=new Set<string>();
 for(const yml of files){
  for(const raw of yml.split(/\r?\n/)){
   const line=raw.replace(/#.*$/,'').trim();
   if(!line)continue;
   for(const m of line.matchAll(/\bsha256sum\s+([^>|&;]+)/g)){
    for(const tok of m[1]!.trim().split(/\s+/)){
     if(/^(?:scripts|packages|tools|patches|knowledge|docs|\.gitmodules)\b/.test(tok))refs.add(tok);
    }
   }
   for(const m of line.matchAll(/\bbun\s+((?:scripts|packages|tools)\/[^\s'"]+\.ts)\b/g)){
    refs.add(m[1]!);
   }
  }
 }
 expect(refs.size).toBeGreaterThan(5);
 const missing=[...refs].sort().filter(p=>!existsSync(join(root,p)));
 expect(missing).toEqual([]);
});

test('a posted status needs every check on this PC, so --post refuses a single --part',()=>{
 expect(postScopeProblem(true,'2/6')).toContain('--part');
 expect(postScopeProblem(true,'1/6')).toContain('--part');
 expect(postScopeProblem(true,undefined)).toBeNull();
 expect(postScopeProblem(false,'2/6')).toBeNull();
});

test('--checks runs the checks and no test step; --no-checks runs only the test part',()=>{
 const steps=[{cmd:['bun','run','typecheck']},{cmd:['bun','tools/test-shards.ts','./scripts']},{cmd:['bun','test','./packages/dashboard']}];
 expect(partSteps(steps,undefined,'only').map(s=>s.cmd.join(' '))).toEqual(['bun run typecheck','bun test ./packages/dashboard']);
 expect(partSteps(steps,'1/6','none').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts --part 1/6 ./scripts']);
 expect(partSteps(steps,'3/6','none').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts --part 3/6 ./scripts']);
 expect(partSteps(steps,undefined,'none').map(s=>s.cmd.join(' '))).toEqual(['bun tools/test-shards.ts ./scripts']);
 // Every step runs exactly once across the CI layout: one --checks runner and the --no-checks parts.
 const all=[...partSteps(steps,undefined,'only'),...[1,2,3,4,5,6].flatMap(i=>partSteps(steps,`${i}/6`,'none'))];
 expect(all.filter(s=>s.cmd[1]!=='tools/test-shards.ts').length).toBe(2);
 expect(all.filter(s=>s.cmd[1]==='tools/test-shards.ts').length).toBe(6);
});

test('runParallelChecks schedules heavier checks first, caps concurrency, and returns results in original step order',async()=>{
 const steps=[
  {name:'pin',cmd:['bun','run','check-pin'],env:{}},
  {name:'diary',cmd:['bun','tools/check-no-diary.ts','--list'],env:{}},
  {name:'arch',cmd:['bun','tools/check-architecture.ts'],env:{}},
  {name:'dash',cmd:['bun','test','./packages/dashboard'],env:{}},
 ];
 expect(parallelCheckOrder(steps)).toEqual([3,2,0,1]);
 const started:string[]=[];
 let active=0,maxActive=0;
 const results=await runParallelChecks(steps,async step=>{
  started.push(step.name);
  active++;
  maxActive=Math.max(maxActive,active);
  await new Promise(r=>setTimeout(r,step.name==='dash'?25:5));
  active--;
  return {name:step.name,ok:step.name!=='diary',s:0.01};
 },2);
 expect(started.slice(0,2)).toEqual(['dash','arch']);
 expect(maxActive).toBe(2);
 expect(results.map(r=>[r.name,r.ok])).toEqual([['pin',true],['diary',false],['arch',true],['dash',true]]);
});
