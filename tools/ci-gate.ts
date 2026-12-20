// Runs the CI checks of .github/workflows/ci.yml on this PC and can post the result as the `local-gate` commit
// status, so a PR can merge when hosted runners are out of minutes or slow to start.
// Usage: bun tools/ci-gate.ts [--post] [--force] [--full]   (vendor/rs-sdk must carry patches/rs-sdk-working.patch, as in CI)
//   --full   run every test file, not only the files that the change since origin/master can reach
//   --part i/n  run part i of n of each test step; part 1 also runs the other checks (CI runs the parts on n runners; no --post)
//   --post   post `local-gate` success or failure on HEAD (needs gh, and no changed or untracked files)
//   --force  run while the local swarm reports running bots (tsc and the suites slow every bot client)
//   --skip <text>  leave out each step whose command holds the text (repeatable; no --post)
// The checks are the workflow's single-line `bun run` and `bun test` steps, read from ci.yml, so the two cannot drift.
// Setup steps (checkout, submodule patch, installs) are not run: this checkout needs vendor/rs-sdk and node_modules.
import {existsSync,readFileSync} from 'node:fs';
import {availableParallelism} from 'node:os';
import {join} from 'node:path';
import {isPortUnbound} from './now';
import {windowsDirectGitEnv} from './test-shards';

export type Step={name:string;cmd:string[];env:Record<string,string>};

// Extract the `linux:` job block when parsing a full workflow (or `jobs:` section); bare step snippets pass through.
function linuxJobLines(yml:string):string[]{
    const lines=yml.split(/\r?\n/);
    const hasJobs=lines.some(l=>/^jobs:\s*(?:#.*)?$/.test(l))||lines.some(l=>/^  [A-Za-z0-9_-]+:\s*(?:#.*)?$/.test(l));
    if(!hasJobs)return lines;
    const start=lines.findIndex(l=>/^  linux:\s*(?:#.*)?$/.test(l));
    if(start<0)return [];
    const out:string[]=[];
    for(let i=start+1;i<lines.length;i++){
        const l=lines[i]!;
        if(/^(?:[A-Za-z0-9_-]+:|  [A-Za-z0-9_-]+:)\s*(?:#.*)?$/.test(l))break;
        out.push(l);
    }
    return out;
}

// Each `- run: bun ...` or `- name:` + `run: bun ...` step in the `linux` job with a one-line command, with its `env:` block.
export function gateSteps(yml:string):Step[]{
    const raw:{name?:string;run?:string;env:Record<string,string>}[]=[];let inEnv=false;
    for(const full of linuxJobLines(yml)){
        const line=full.replace(/\s+#.*$/,''),item=/^\s*-\s+(\w+):\s*(.*)$/.exec(line),key=/^\s+(\w+):\s*(.*)$/.exec(line);
        if(item){raw.push({env:{}});inEnv=false;}
        const step=raw.at(-1),[k,v]=item?[item[1],item[2]]:key?[key[1],key[2]]:[null,null];
        if(!step||k===null)continue;
        if(inEnv&&!item&&/^[A-Z_][A-Z0-9_]*$/.test(k)){
            const val=v!.trim();
            if(!val.includes('${{'))step.env[k]=val;
            continue;
        }
        inEnv=k==='env';
        if(k==='name')step.name=v!.trim();
        if(k==='run')step.run=v!.trim();
    }
    return raw.filter(s=>/^bun (?:run \S|test \S|tools\/(?:test-shards|check-no-diary|check-doc-links|check-architecture|check-rev289-parity)\.ts(?:\s|$))/.test(s.run??'')).map(s=>({name:s.name??s.run!,cmd:testCmd(s.run!.split(/\s+/)),env:s.env}));
}
// A CI step `bun tools/test-shards.ts [--part <i/n>] [--shards n] <folder>...` is the `bun test <folder>...` that it splits: the
// gate runs every file of it, and `--part` of the gate (partSteps) splits it again.
export function testCmd(cmd:string[]):string[]{
    if(cmd[1]!=='tools/test-shards.ts')return cmd;
    const folders:string[]=[];
    for(let i=2;i<cmd.length;i++){if(/^--(part|shards|changed)$/.test(cmd[i]!)){i++;continue;}folders.push(cmd[i]!);}
    return ['bun','test',...folders];
}
// `--part i/n` of the gate: runner i of n runs part i of every test step, and only runner 1 runs the other checks.
// checks 'only' (--checks) runs the other checks and no test step; 'none' (--no-checks) runs only the test steps, so a
// CI runner can take the checks (tsc among them) and n others the test parts, and no test runner waits on tsc.
export type ChecksMode='all'|'only'|'none';
export function partSteps<T extends {cmd:string[]}>(steps:T[],part:string|undefined,checks:ChecksMode='all'):T[]{
    const isTest=(s:T)=>s.cmd[1]==='tools/test-shards.ts';
    if(checks==='only')return steps.filter(s=>!isTest(s));
    const index=part?Number(/^(\d+)\/\d+$/.exec(part)?.[1]):undefined;
    return steps.flatMap(s=>isTest(s)?[part?{...s,cmd:[...s.cmd.slice(0,2),'--part',part,...s.cmd.slice(2)]}:s]:checks==='all'&&(index===undefined||index===1)?[s]:[]);
}

// `--skip <text>` (repeatable) drops each step whose command holds the text. The Windows checks runner skips tsc: its
// output does not depend on the OS, and linux (1) runs it on its own runner.
export const skipArgs=(argv:string[]):string[]=>argv.flatMap((a,i)=>a==='--skip'&&argv[i+1]?[argv[i+1]!]:[]);
export function skipSteps<T extends {cmd:string[]}>(steps:T[],skips:string[]):T[]{
    return steps.filter(s=>!skips.some(k=>s.cmd.join(' ').includes(k)));
}

// The local form of the workflow's test steps. One `bun test` process for every file takes about 520 s on the PC.
// test-shards.ts runs the files in up to 12 processes within CPU and memory limits. With --changed it runs only the files that the change since
// origin/master can reach. `--full` keeps the shards and runs every file. A standalone `bun test` step on a strict
// subfolder of an earlier step (such as `./packages/dashboard` after `./packages`) stays intact on `--full` so
// isolated-process checks still run on part 1 without cross-package global pollution.
export function localSteps<T extends {cmd:string[]}>(steps:T[],full:boolean):T[]{
    const out:T[]=[],seen:string[]=[];
    for(const step of steps){
        if(step.cmd[0]!=='bun'||step.cmd[1]!=='test'){out.push(step);continue;}
        const rawFolders=step.cmd.slice(2);
        const folders=rawFolders.filter(f=>!seen.some(s=>f===s||f.startsWith(s.replace(/\/$/,'')+'/')));
        seen.push(...folders);
        if(folders.length){
            out.push({...step,cmd:['bun','tools/test-shards.ts',...(full?[]:['--changed','origin/master']),...folders]});
        }else if(full&&rawFolders.length===1&&seen.some(s=>rawFolders[0]!==s&&rawFolders[0]!.startsWith(s.replace(/\/$/,'')+'/'))){
            out.push(step);
        }
    }
    return out;
}

export function statusBody(ok:boolean,results:{name:string;ok:boolean;s:number}[]){
    const failed=results.filter(r=>!r.ok).map(r=>r.name);
    const total=results.reduce((a,r)=>a+r.s,0);
    return {state:ok?'success':'failure',context:'local-gate',description:(ok?`${results.length} checks passed in ${Math.round(total)} s`:`failed: ${failed.join(', ')}`).slice(0,140)};
}

// Why this checkout cannot stand for HEAD, or null. `porcelain` is `git status --porcelain --untracked-files=normal
// --ignore-submodules=dirty`: an untracked file could be imported by committed code, so it counts. The SDK patch edits
// files inside vendor/rs-sdk, which that flag leaves out; check-pin proves the SDK commit and `patched` the patch.
export function checkoutProblem(porcelain:string,patched:boolean,post:boolean):string|null{
    if(!patched)return 'vendor/rs-sdk lacks patches/rs-sdk-working.patch (CI applies it): git -C vendor/rs-sdk apply ../../patches/rs-sdk-working.patch';
    if(post&&porcelain.trim())return '--post needs a tree with no changed or untracked files, so the status describes HEAD:\n'+porcelain.trim();
    return null;
}

// Why this run cannot post `local-gate`, or null. A `--part` run holds one part of the test files and, past part 1, none
// of the other checks, so its success does not stand for HEAD, and parts posted one after another overwrite each other.
export function postScopeProblem(post:boolean,part:string|undefined):string|null{
    if(post&&part!==undefined)return `--post needs every check on this PC, so it cannot run with --part ${part}: drop --part, or leave --post out`;
    return null;
}

const baseEnv=()=>process.platform==='win32'&&process.arch==='x64'?windowsDirectGitEnv(process.env,Bun.which('git')):process.env;
const sh=(cmd:string[],env?:Record<string,string>)=>Bun.spawnSync(cmd,{stdout:'pipe',stderr:'pipe',env:{...baseEnv(),...env},windowsHide:true});

export type StepResult={name:string;ok:boolean;s:number;stdout?:string;stderr?:string};

// Order independent `--checks` steps so slower checks (isolated tests, architecture/parity scans) launch in wave 1
// rather than starting behind faster ones, while preserving original step order in logs and results.
export function parallelCheckOrder<T extends {cmd:string[]}>(steps:readonly T[]):number[]{
    const weight=(s:T)=>{
        const joined=s.cmd.join(' ');
        if(s.cmd[1]==='test')return 3;
        if(joined.includes('check-architecture')||joined.includes('check-rev289-parity'))return 2;
        if(joined.includes('check-doc-links'))return 1;
        return 0;
    };
    return steps.map((_,i)=>i).sort((a,b)=>weight(steps[b]!)-weight(steps[a]!)||a-b);
}

export async function runParallelChecks(
    steps:readonly Step[],
    runner:(step:Step)=>Promise<StepResult>,
    concurrency=Math.min(steps.length,Math.max(2,Math.min(4,availableParallelism()))),
):Promise<StepResult[]>{
    const order=parallelCheckOrder(steps);
    const results:StepResult[]=new Array(steps.length);
    let cursor=0;
    const worker=async()=>{
        while(cursor<order.length){
            const idx=order[cursor++]!;
            results[idx]=await runner(steps[idx]!);
        }
    };
    await Promise.all(Array.from({length:Math.max(1,Math.min(concurrency,steps.length))},worker));
    return results;
}

if(import.meta.main){
    if(process.argv.slice(2).some(a=>a==='--help'||a==='-h')){console.log('Usage: bun tools/ci-gate.ts [--post] [--force] [--full] [--part i/n] [--checks | --no-checks] [--skip <text>]');process.exit(0);}
    const root=join(import.meta.dir,'..'),post=process.argv.includes('--post'),force=process.argv.includes('--force');
    for(const need of ['vendor/rs-sdk/package.json','node_modules'])if(!existsSync(join(root,need))){console.error(`gate: ${need} is missing in ${root}. Init the submodule and install, or link them from the main checkout.`);process.exit(2);}
    const porcelain=post?sh(['git','-C',root,'status','--porcelain','--untracked-files=normal','--ignore-submodules=dirty']).stdout.toString():'';
    const patched=sh(['git','-C',join(root,'vendor','rs-sdk'),'apply','--check','-R',join(root,'patches','rs-sdk-working.patch')]).exitCode===0;
    const partAt=process.argv.indexOf('--part'),part=partAt>=0?process.argv[partAt+1]:undefined;
    if(partAt>=0&&!/^\d+\/\d+$/.test(part??'')){console.error(`gate: --part needs i/n, not ${part}`);process.exit(2);}
    const checks:ChecksMode=process.argv.includes('--checks')?'only':process.argv.includes('--no-checks')?'none':'all';
    if(post&&(checks!=='all'||skipArgs(process.argv.slice(2)).length)){console.error('gate: --post needs every check on this PC, so it cannot run with --checks, --no-checks or --skip');process.exit(2);}
    const problem=postScopeProblem(post,part)??checkoutProblem(porcelain,patched,post);
    if(problem){console.error('gate: '+problem);process.exit(2);}
    if(!force&&process.env.CI!=='true'&&!isPortUnbound(3100))try{const s=await (await fetch('http://127.0.0.1:3100/api/state',{signal:AbortSignal.timeout(3000)})).json() as any;const active=s?.capacity?.active;
        if(active>0&&!force){console.error(`gate: ${active} bots run now; tsc and the suites slow their clients. Rerun with --force to run anyway.`);process.exit(2);}}catch{/* no local dashboard: no swarm load to read */}
    const steps=skipSteps(partSteps(localSteps(gateSteps(readFileSync(join(root,'.github','workflows','ci.yml'),'utf8')),process.argv.includes('--full')),part,checks),skipArgs(process.argv.slice(2)));
    const stepEnv=baseEnv();
    let results:StepResult[]=[];
    if(checks==='only'&&steps.length>1){
        const wallStart=performance.now();
        results=await runParallelChecks(steps,async step=>{
            const t=performance.now();
            const proc=Bun.spawn(step.cmd,{cwd:root,stdout:'pipe',stderr:'pipe',env:{...stepEnv,...step.env},windowsHide:true});
            const [stdout,stderr,code]=await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited]);
            return {name:step.cmd.join(' '),ok:code===0,s:(performance.now()-t)/1000,stdout,stderr};
        });
        for(let i=0;i<steps.length;i++){
            const step=steps[i]!,r=results[i]!;
            console.log(`gate: ${step.name}`);
            if(r.stdout)process.stdout.write(r.stdout);
            if(r.stderr)process.stderr.write(r.stderr);
            console.log(`gate: ${r.ok?'ok':'FAIL'} ${r.name} ${r.s.toFixed(0)} s`);
        }
        console.log(`gate: parallel checks wall ${((performance.now()-wallStart)/1000).toFixed(1)} s`);
    }else{
        for(const step of steps){
            const t=performance.now();console.log(`gate: ${step.name}`);
            const p=Bun.spawnSync(step.cmd,{cwd:root,stdout:'inherit',stderr:'inherit',env:{...stepEnv,...step.env},windowsHide:true});
            results.push({name:step.cmd.join(' '),ok:p.exitCode===0,s:(performance.now()-t)/1000});
            console.log(`gate: ${p.exitCode===0?'ok':'FAIL'} ${step.cmd.join(' ')} ${results.at(-1)!.s.toFixed(0)} s`);
            if(p.exitCode!==0)break;
        }
    }
    const ok=results.length===steps.length&&results.every(r=>r.ok),body=statusBody(ok,results);
    console.log(`gate: ${body.state} · ${body.description}`);
    if(post){
        const sha=sh(['git','-C',root,'rev-parse','HEAD']).stdout.toString().trim(),repo=sh(['gh','repo','view','--json','nameWithOwner','-q','.nameWithOwner'],{}).stdout.toString().trim();
        const r=sh(['gh','api',`repos/${repo}/statuses/${sha}`,'-f',`state=${body.state}`,'-f',`context=${body.context}`,'-f',`description=${body.description}`]);
        console.log(r.exitCode===0?`gate: posted ${body.context}=${body.state} on ${sha.slice(0,8)}`:`gate: post failed: ${r.stderr.toString().trim()}`);
        if(r.exitCode!==0)process.exit(3);
    }
    process.exit(ok?0:1);
}
