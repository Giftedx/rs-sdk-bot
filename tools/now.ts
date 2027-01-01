// Says what needs a hand now, then the state in one line for each subject: the live Iron Man runs, the controllers, this
// PC, the swarm, Fleet Brain, the last 24 h, the open pull requests and the main checkout. A session reads it first.
// tools/now-short.ts writes that text, and packages/core/src/needs.ts has the rules of its first lines. `--all` adds every
// detail (nowLines): each run, the hiscore boards, alerts, leases, fleet sides, fast-fail loops, loop lags and the owner
// ideas with places not served (tools/capabilities.ts).
// It reads the files of the main checkout, the process list, git, one answer of GitHub, and the race of tools/race-read.ts,
// so that this text, tools/race.ts and the dashboard give one forecast. It changes nothing: it only keeps the age of the
// proofs of the next rows (tools/ready-proof.ts), which takes 2 s to work out, for the next call.
// Usage: bun tools/now.ts [--all]
// No worker imports this file, so an edit changes no worker release (packages/core/src/worker-release.ts).
import { LIVE_SERVER } from '../packages/core/src/websocket-proxy';
import {existsSync,readdirSync,readFileSync,statSync} from 'node:fs';
import {cpus,freemem,uptime} from 'node:os';
import {join,resolve} from 'node:path';
import {crossAccountFaults,crossAccountLines,failLoops,loopLines,LOOP_WINDOW_MS,type CrossAccountFault,type FailLoop,type ResultRow} from './fail-loops';
import {progressLine,readProgress,readResultsSince,sharedIdleBlockers,SHARED_IDLE_MIN,type ProgressReport} from './progress';
import {LEASE_MAX_AGE_MS,SIDE_NAME} from '../packages/core/src/fleet';
import {findStopFile,fleetStateFile,resolveFleetDataDir} from '../packages/core/src/practice-paths';
import {loginBlockers,SILENT_SESSION_DROP_MS,type LoginBlocker} from '../packages/core/src/worker-release';
import {noOpLines,noOpRunsFile,readNoOpRuns,NOOP_RUN_LIMIT,type NoOpRecord} from '../packages/core/src/noop-runs';
import {readStageAudits,stageAuditAlert,stageAuditDir,type StageAuditSummary} from './ironman-stage-audit';
import {age,CPU_HIGH,isOwnPr,needs,needsTitle,PAGE_WAIT_MS,type NeedFacts,type NeedRun} from '../packages/core/src/needs';
import {mainCheckout} from '../packages/core/src/heavy-admission';
import {FREE_FLOOR_GB,freeCommitGB} from '../packages/core/src/memory';
import {agentWords,driveFact,idleNow,liveFolders,ownerHold,recentDeaths,unsavedLogins} from '../packages/core/src/need-facts';
import {isAutoStopText} from '../packages/core/src/stop-text';
import type {Race} from '../packages/planner/src/race-splits';
import {coordinationView} from '../packages/dashboard/coordination';
import {ideaLines,repoReader} from './capabilities';

type BrainChain = { account: string; goal?: string; step?: string };
type Bot={name:string;job?:{enabled?:boolean;state?:string}|null};
// The parts of the dashboard state that this file reads (packages/dashboard/server.ts builds the whole state).
// A projection with no source file comes as `{available:false}` with no other field.
export type DashState={
    now:number;
    capacity?:{freeGB:number|null;floorGB:number|null;pendingReserveGB:number|null;headroomGB:number|null}|null;
    swarm?:{at:number;running:number;maxBots:number;pendingStartup:number;pendingStarts?:number;pendingReserveGB?:number;jobs:number}|null;
    sys?:{cpu:number}|null;
    brain?:{available:boolean;at:number|null;fresh?:boolean;paused?:boolean;activeChains?:number;goals?:number;defects?:number;infraOpen?:boolean;chains?:BrainChain[]}|null;
    coordination?:DashState['brain'];
    bots?:Bot[];
    alerts?:{name:string;kind:string;practice:boolean}[];
    tickHealth?:{
        liveBots:number;
        standingStillNow:{name:string;streak:number;at:string|null;why:string|null;standStillPct:number;script:string|null}[];
        dialogStalls?:{name:string;ticks:number;script:string|null}[];
        windowStalls?:{name:string;ticks:number;kind:string;script:string|null}[];
        moveStalls?:{name:string;ticks:number;script:string|null}[];
        highWaste:{name:string;standStillPct:number;windowStandStillPct:number;windowTicks:number;maxStandStill:number;why:string|null;script:string|null;combatWastePct?:number}[];
    }|null;
    scoreboard?:{available:boolean;at?:number|null;skills99?:number|null;remaining?:string[];goals?:{version:number;main:{rank:number|null;gapTicks:number|null};specialists:{rank1s:unknown[]};quests:{complete:number;total:number};collection:{scopeKnown:boolean};army:{maxed:number;roster:string[]}}|null}|null;
    fleetSides?:{sides:{side:string;at:number|null;late:boolean}[]}|null;
    prs?:{number:number;branch:string;draft:boolean;state:string;author?:string;url?:string}[];
};
// One bun or node process: the script files that its command line names, how long it has run, and the value of its
// `--account` argument when it has one.
export type Proc={scripts:string[];up:number;account?:string};
export type Checkout={path:string;branch:string;head:string;dirty:number;behind:number|null;ahead:number|null;fetchedAt:number|null;sdk:'at its pin'|'not at its pin'|'missing'};
// `procs` is null when the process scan failed. Then the heavy jobs and the controllers are not known.
// `loops`: the fast-fail loops of the main checkout's results (tools/fail-loops.ts); null when they were not read.
// `progress`: the game progress of the main checkout's records (tools/progress.ts); null when it was not read.
export type SyncedLease={side:string;pid:number|null;at:number|null};
// `logins`: the status rows that make every live login fail "release peer state unknown" (worker-release/peers.ts
// loginBlockers); null when they were not readable.
export type LoopStallSummary={count:number;accounts:string[]};
export type LoopLagSummary={count:number;maxLagMs:number;tiers:Record<string,number>;phases:string[]};
export type DeadSummary={total:number;helpers:number;protectedCount:number;lumbridgeHelpers:string[];otherHelpers:string[]};
// `ironman`: the lines and alerts of the live Ironman runs (tools/ironman-now.ts); null when they could not be read.
// `ironmanBoards`: the Iron Man hiscore lines and alerts (tools/ironman-boards.ts); null when they could not be read.
export type Local={uptimeSec:number;procs:Proc[]|null;stops:{file:string;text:string}[];here:Checkout;main:Checkout|null;loops?:FailLoop[]|null;repeats?:CrossAccountFault[]|null;noops?:NoOpRecord[]|null;syncedLeases?:SyncedLease[]|null;progress?:ProgressReport|null;logins?:LoginBlocker[]|null;loopStalls?:LoopStallSummary|null;loopLag?:LoopLagSummary|null;dead?:DeadSummary|null;ironman?:{lines:string[];alerts:string[]}|null;ironmanBoards?:{lines:string[];alerts:string[]}|null;audits?:StageAuditSummary[]|null};

// Fleet-data mirrors are a saved observation, not a remote process or network health check.
export function readSyncedLeases(dir:string):SyncedLease[]|null{
    if(!existsSync(dir))return [];
    try{return readdirSync(dir).filter(f=>f.endsWith('.json')&&SIDE_NAME.test(f.slice(0,-5))).map(file=>{
        const side=file.slice(0,-5);
        try{const row=JSON.parse(readFileSync(join(dir,file),'utf8'));
            if(row.side!==side)return{side,pid:null,at:null};
            return{side,pid:Number.isSafeInteger(row.pid)&&row.pid>0?row.pid:null,at:Number.isSafeInteger(row.at)&&row.at>0?row.at:null};
        }catch{return{side,pid:null,at:null};}
    });}catch{return null;}
}

export {age};
const gb=(n:number|null|undefined)=>n==null?'?':n.toFixed(1);
// Counts the values and names the owners of each value that is not `quiet`: "running 24, exit orphaned 2 (A, B)".
function tally(rows:{key:string;name:string}[],quiet:string[]=[]):string{
    const groups=new Map<string,string[]>();
    for(const r of rows)groups.set(r.key,[...(groups.get(r.key)??[]),r.name]);
    return [...groups.entries()].sort((a,b)=>b[1].length-a[1].length)
        .map(([key,names])=>`${key} ${names.length}`+(quiet.includes(key)?'':` (${names.slice(0,6).join(', ')}${names.length>6?', ...':''})`)).join(', ');
}
// The controllers that the main checkout runs.
export const CONTROLLERS=['swarm.ts','fleet-agent.ts'] as const;
// The name that `scriptsOf` gives a test run: `bun test`, with or without file names (`bun test ./scripts ./packages`).
export const BUN_TEST='bun test';
// The jobs that must not run two at a time on one PC (AGENTS.md, "Keep the loop fast").
export const HEAVY=['ci-gate.ts','test-shards.ts','aio-practice-bench.ts','typecheck-narrow.ts','tsc',BUN_TEST] as const;

// The script files that a command line names, and two programs that name no script file: the TypeScript compiler
// (its bin path has no suffix) and the test runner.
export function scriptsOf(commandLine:string):string[]{
    const out=(commandLine.match(/[\w.-]+\.(?:ts|js)\b/g)??[]).map(s=>s==='tsc.js'?'tsc':s);
    if(/typescript[\\/]bin[\\/]tsc\b/.test(commandLine)&&!out.includes('tsc'))out.push('tsc');
    if(/(?:^|[\\/\s"])bun(?:\.exe)?"?\s+test(?:\s|$)/.test(commandLine))out.push(BUN_TEST);
    return out;
}

function checkoutLine(label:string,c:Checkout,now:number):string{
    const against=c.behind==null?'origin/master not known':`${c.behind} behind, ${c.ahead} ahead of origin/master`;
    const fetched=c.fetchedAt==null?'never fetched':`fetched ${age(now-c.fetchedAt)} ago`;
    return `${label} ${c.branch} @ ${c.head}, ${c.dirty} changed files, ${against} (${fetched}), SDK ${c.sdk}`;
}

export function nowLines(state:DashState|null,local:Local,now:number):string[]{
    const out:string[]=[];
    // One part of the state with a shape that this file does not expect must not hide the other lines.
    const add=(label:string,build:()=>string|string[]|null)=>{
        try{const lines=build();if(lines)out.push(...[lines].flat());}
        catch(e){out.push(`${label.padEnd(7)} not readable: ${e instanceof Error?e.message:String(e)}`);}
    };
    add('host',()=>{
        const c=state?.capacity,up=`up ${age(local.uptimeSec*1000)}`;
        return c?`host    free ${gb(c.freeGB)} GiB = floor ${gb(c.floorGB)} + pending starts ${gb(c.pendingReserveGB)} + headroom ${gb(c.headroomGB)}; cpu ${Math.round(state?.sys?.cpu??0)}%; ${up}`:`host    ${up}`;
    });
    const procs=local.procs;
    add('heavy',()=>procs===null?'heavy   not known: the process scan failed. Do not start a heavy job on this line.'
        :'heavy   '+HEAVY.map(h=>`${h} ${procs.filter(p=>p.scripts.includes(h)).length}`).join(', '));
    add('stop',()=>'stop    '+(local.stops.length?local.stops.map(s=>`${s.file}: "${s.text}"`).join('; '):'no stop-swarm')+((state?.coordination??state?.brain)?.paused?'; side paused':''));
    add('logins',()=>{
        if(local.logins===undefined)return null;
        if(local.logins===null)return 'logins  not known: the status rows could not be read, so every live login fails "release peer state unknown"';
        if(!local.logins.length)return 'logins  no unfinished status row holds live logins';
        return 'logins  REFUSED "release peer state unknown" by '+local.logins.map(b=>{
            const owner=b.ownerPid===null?'no lifecycle owner':`owner pid ${b.ownerPid} ${b.ownerAlive?'alive':'gone'}`;
            const ends=b.ageMs===null||b.ageMs<0?'no valid time, so it holds until its row changes':`closes by silence in ${age(Math.max(0,SILENT_SESSION_DROP_MS-b.ageMs))}`;
            return `${b.name} (row ${b.ageMs===null?'time unknown':age(b.ageMs)+' old'} in ${b.dir.replaceAll('\\','/').replace(/^.*?(\.practice\/)/,'$1')}, ${owner}, ${ends})`;
        }).join('; ');
    });
    add('control',()=>procs===null?'control not known: the process scan failed'
        :'control '+CONTROLLERS.map(name=>{const p=procs.find(x=>x.scripts.includes(name));return p?`${name} up ${age(p.up)}`:`${name} DOWN`;}).join(', '));
    add('leases',()=>{
        if(local.syncedLeases===undefined)return null;
        if(local.syncedLeases===null)return 'leases  not known: synced controller records could not be read';
        if(!local.syncedLeases.length)return 'leases  no synced controller records; current remote process identity and health not checked';
        const rows=[...local.syncedLeases].sort((a,b)=>a.side==='local'?-1:b.side==='local'?1:a.side.localeCompare(b.side));
        return 'leases  synced controller records: '+rows.map(s=>{
            const known=typeof s.at==='number'&&s.at>0&&s.at<=now;
            return `${s.side} pid=${s.pid??'unknown'} renewal=${known?age(now-s.at!)+(now-s.at!>=LEASE_MAX_AGE_MS?' STALE':''):'unknown'}`;
        }).join(', ')+'; current remote process identity and health not checked';
    });
    if(state){
        add('swarm',()=>{
            const sw=state.swarm;
            if(!sw)return 'swarm   no state';
            let startsText:string;
            if(typeof sw.pendingStarts==='number'){
                const reserve=typeof sw.pendingReserveGB==='number'&&sw.pendingReserveGB>0?` (${Number(sw.pendingReserveGB.toFixed(2))} GiB reserve)`:'';
                startsText=`${sw.pendingStarts} pending starts${reserve}`;
            }else{
                const clean=Math.round((sw.pendingStartup??0)*1000)/1000;
                startsText=`${clean} pending starts`;
            }
            return `swarm   ${sw.running} of ${sw.maxBots} bots, ${startsText}, ${sw.jobs} jobs; state ${age(now-sw.at)} old`;
        });
        add('jobs',()=>{
            const jobs=(state.bots??[]).filter(b=>b.job?.enabled).map(b=>({key:b.job!.state??'no state',name:b.name}));
            return jobs.length?'jobs    '+tally(jobs,['running']):null;
        });
        add('brain',()=>{
            const b=state.coordination??state.brain;
            if(!b?.available||b.at==null)return 'brain   no state';
            const lines=[`brain   chains ${b.activeChains??0}, goals ${b.goals??0}, defects ${b.defects??0}${b.infraOpen?', infra OPEN':''}; state ${age(now-b.at)} old${b.fresh===false?' (not fresh)':''}`];
            const chains=Array.isArray(b.chains)?b.chains:[];
            for(const c of chains.slice(0,5)) lines.push(`  chain ${c.account} (${c.goal??'unknown'}${c.step?', '+c.step:''})`);
            if(chains.length>5) lines.push(`  wait  ${chains.length-5} more active chains`);
            return lines;
        });
        add('alerts',()=>{
            const alerts=(state.alerts??[]).filter(a=>!a.practice).map(a=>({key:a.kind,name:a.name}));
            // tools/ironman-stage-audit.ts saves one summary for each account it audits.
            const audit=stageAuditAlert(local.audits??[],now);
            const parts=[alerts.length?tally(alerts):null,audit,...(local.ironman?.alerts??[]),...(local.ironmanBoards?.alerts??[])].filter(Boolean);
            return parts.length?'alerts  '+parts.join('; '):null;
        });
        add('ticks',()=>{
            const th=state.tickHealth;
            if(!th)return null;
            const parts:string[]=[];
            if(th.standingStillNow.length){
                const top=th.standingStillNow.slice(0,4).map(x=>`${x.name} ${x.streak}t${x.why?' '+x.why:''}`).join(', ');
                parts.push(`${th.standingStillNow.length} standing still (${top}${th.standingStillNow.length>4?', ...':''})`);
            }
            if(th.dialogStalls?.length){
                const top=th.dialogStalls.slice(0,3).map(x=>`${x.name} ${x.ticks}t`).join(', ');
                parts.push(`${th.dialogStalls.length} dialog stall (${top}${th.dialogStalls.length>3?', ...':''})`);
            }
            if(th.windowStalls?.length){
                const top=th.windowStalls.slice(0,3).map(x=>`${x.name} ${x.kind} ${x.ticks}t`).join(', ');
                parts.push(`${th.windowStalls.length} window stall (${top}${th.windowStalls.length>3?', ...':''})`);
            }
            if(th.moveStalls?.length){
                const top=th.moveStalls.slice(0,3).map(x=>`${x.name} ${x.ticks}t`).join(', ');
                parts.push(`${th.moveStalls.length} move stall (${top}${th.moveStalls.length>3?', ...':''})`);
            }
            if(th.highWaste.length){
                const top=th.highWaste.slice(0,4).map(x=>`${x.name} ${Math.round(x.combatWastePct??x.windowStandStillPct)}%${x.why?' '+x.why:''}`).join(', ');
                parts.push(`${th.highWaste.length} high-waste (${top}${th.highWaste.length>4?', ...':''})`);
            }
            return parts.length?`ticks   WARN ${parts.join('; ')}`:null;
        });
        add('board',()=>{
            const sb=state.scoreboard;
            if(!sb?.available)return 'board   no state';
            const g=sb.goals;
            if(g?.version===1)return `board   Overall rank ${g.main.rank??'unknown'}; launch gap ${g.main.gapTicks??'unknown'} ticks; specialist wins ${g.specialists.rank1s.length}; quests ${g.quests.complete}/${g.quests.total}; army ${g.army.maxed}/${g.army.roster.length} maxed; collection ${g.collection.scopeKnown?'scoped':'scope unknown'}; ${sb.at==null?'time not known':age(now-sb.at)+' old'}`;
            return `board   99s ${sb.skills99??'?'}; ${(sb.remaining??[]).join('; ')}; ${sb.at==null?'time not known':age(now-sb.at)+' old'}`;
        });
        add('sides',()=>{
            const sides=state.fleetSides?.sides??[];
            return sides.length?'sides   snapshots: '+sides.map(s=>`${s.side} ${typeof s.at==='number'&&s.at>0&&s.at<=now?age(now-s.at)+(s.late?' LATE':''):'unknown'}`).join(', '):null;
        });
        add('prs',()=>{
            const prs=(state.prs??[]).filter(p=>p.state==='OPEN');
            // Any person can choose a branch name, and an agent reads this line as ours.
            return `prs     ${prs.length} open`+(prs.length?': '+prs.map(p=>`${p.number} ${isOwnPr(p)?p.branch:'of another person'}${p.draft?' (draft)':''}`).join(', '):'');
        });
    }else{
        out.push('dashboard: no answer, so the fleet lines are missing. The other lines come from this PC.');
        add('alerts',()=>{const parts=[stageAuditAlert(local.audits??[],now),...(local.ironman?.alerts??[]),...(local.ironmanBoards?.alerts??[])].filter(Boolean);return parts.length?'alerts  '+parts.join('; '):null;});
    }
    add('ironman',()=>local.ironman===undefined?null:local.ironman===null?'ironman not known: the live runs could not be read'
        :local.ironman.lines.length?local.ironman.lines:'ironman no enabled live runner job');
    add('ironman-boards',()=>local.ironmanBoards===undefined?null:local.ironmanBoards===null?'ironman-boards not known: swarm.json or the Iron Man hiscore snapshot could not be read':local.ironmanBoards.lines);
    add('progress',()=>local.progress===undefined?null:local.progress===null?'progress not known: tools/progress.ts did not finish':progressLine(local.progress));
    // One blocker that idles many accounts is a fault of shared code or a fleet-wide hold, not of one account.
    add('idle',()=>{
        const shared=sharedIdleBlockers(local.progress?.work);
        return shared.length?`idle    WARN ${shared.map(([r,n])=>`${n} accounts on ${r}`).join(', ')} (one blocker on ${SHARED_IDLE_MIN} or more accounts; bun tools/progress.ts)`:null;
    });
    add('loops',()=>{
        const loops=local.loops;
        if(loops==null)return null;
        const window=age(LOOP_WINDOW_MS);
        return loops.length?[`loops   ${loops.length} fast-fail loops in ${window} (bun tools/fail-loops.ts):`,...loopLines(loops).map(l=>`  loop  ${l}`)]:`loops   none in ${window}`;
    });
    // One error that ends short runs of many accounts is a defect of shared code, not of one account.
    add('repeats',()=>{
        const repeats=local.repeats;
        if(!repeats?.length)return null;
        return [`repeats ${repeats.length} errors ended short runs of 3 or more accounts in 24 h (bun tools/fail-loops.ts):`,...crossAccountLines(repeats,3).map(l=>`  fault ${l}`)];
    });
    add('stalls',()=>{
        const ls=local.loopStalls;
        if(!ls||ls.count<=0)return null;
        return `stalls  WARN ${ls.count} LOOP_STALL event(s) in 24 h (${ls.accounts.slice(0,6).join(', ')}${ls.accounts.length>6?', ...':''})`;
    });
    add('lag',()=>{
        const ll=local.loopLag;
        if(!ll||ll.count<=0)return null;
        const tiers=Object.entries(ll.tiers).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`${k} ${v}`).join(', ');
        const phases=ll.phases.length?` [${ll.phases.slice(0,3).join(', ')}${ll.phases.length>3?', ...':''}]`:'';
        return `lag     WARN ${ll.count} LOOP_LAG event(s) in 24 h (max ${ll.maxLagMs} ms${tiers?`; ${tiers}`:''})${phases}`;
    });
    // A job that ends ok with no change, again and again, is a login for nothing (packages/core/src/noop-runs.ts).
    add('noops',()=>{
        const lines=noOpLines(local.noops??[]);
        return lines.length?[`noops   ${lines.length} accounts held after ${NOOP_RUN_LIMIT} or more ok runs with no change (.practice/live/noop-runs.json):`,...lines.map(l=>`  noop  ${l}`)]:null;
    });
    add('dead',()=>{
        const d=local.dead;
        if(!d||d.total<=0)return null;
        const prot=d.protectedCount?`, ${d.protectedCount} protected`:'';
        const lum=d.lumbridgeHelpers.length?`: ${d.lumbridgeHelpers.slice(0,6).join(', ')}${d.lumbridgeHelpers.length>6?', ...':''}`:'';
        return `dead    ${d.total} dead account(s) (${d.helpers} helper${prot}; ${d.lumbridgeHelpers.length} helper(s) at Lumbridge${lum}; inspect with bun packages/fleet/src/brain-runtime.ts)`;
    });
    add('here',()=>checkoutLine('here   ',local.here,now));
    add('main',()=>local.main?checkoutLine('main   ',local.main,now):null);
    return out;
}

// A scan of the bun and node processes at this moment. The dashboard also holds a process list, but it scans only
// while a page is open, and /api/state answers from the last scan, of any age: that list can not prove that no
// heavy job runs.
// Returns null when the scan did not run or did not see the processes: the caller must not read that as "none".
async function spawnText(cmd:string[],options:{cwd?:string;timeoutMs?:number}={}):Promise<{exitCode:number|null;stdout:string}>{
    try{
        const proc=Bun.spawn(cmd,{cwd:options.cwd,stdout:'pipe',stderr:'ignore',windowsHide:true});
        let timedOut=false;
        let timer:ReturnType<typeof setTimeout>|undefined;
        const done=options.timeoutMs?Promise.race([
            Promise.all([new Response(proc.stdout).text(),proc.exited]),
            new Promise<null>(r=>{timer=setTimeout(()=>{timedOut=true;proc.kill();r(null);},options.timeoutMs);}),
        ]):Promise.all([new Response(proc.stdout).text(),proc.exited]);
        const res=await done.finally(()=>{if(timer)clearTimeout(timer);});
        if(!res||timedOut)return{exitCode:null,stdout:''};
        return{exitCode:res[1],stdout:res[0]};
    }catch{return{exitCode:null,stdout:''};}
}

async function scanProcsAsync(now:number):Promise<Proc[]|null>{
    const windows=process.platform==='win32';
    // Windows: pid|start time|command line. Other systems: pid, seconds of run time, command line (`ps`).
    const cmd=windows
        ?['powershell','-NoProfile','-Command',"Get-CimInstance Win32_Process -Filter \"Name='bun.exe' OR Name='node.exe'\" | ForEach-Object { '{0}|{1}|{2}' -f $_.ProcessId, $_.CreationDate.ToString('o'), $_.CommandLine }"]
        :['ps','-eo','pid=,etimes=,args='];
    const r=await spawnText(cmd,{timeoutMs:20_000});
    if(r.exitCode!==0)return null;
    const rows=procRows(r.stdout,windows,now);
    // This process is a bun process. A list without it means that the scan did not see the processes.
    return rows.some(row=>row.pid===process.pid)?rows.filter(row=>row.pid!==process.pid).map(({pid:_,...p})=>p):null;
}
// The value of the `--account` argument of a command line, or undefined.
export function accountOf(commandLine:string):string|undefined{
    return /\s--account(?:=|\s+)"?([^\s"]+)/.exec(commandLine)?.[1];
}
const withAccount=(p:Proc&{pid:number},commandLine:string)=>{const account=accountOf(commandLine);return account?{...p,account}:p;};
// The bun and node processes of one scan output, in the format of `scanProcs` for that system.
export function procRows(text:string,windows:boolean,now:number):(Proc&{pid:number})[]{
    const out:(Proc&{pid:number})[]=[];
    for(const line of text.split(/\r?\n/)){
        if(windows){
            const [pid,created,...cmd]=line.trim().split('|');
            const pidNum=Number(pid),startedMs=Date.parse(created??'');
            if(pid&&created&&Number.isSafeInteger(pidNum)&&pidNum>0&&Number.isFinite(startedMs)){
                out.push(withAccount({pid:pidNum,scripts:scriptsOf(cmd.join('|')),up:now-startedMs},cmd.join('|')));
            }
        }else{
            const m=/^\s*(\d+)\s+(\d+)\s+(\S+)(.*)$/.exec(line);
            if(m&&/(?:^|\/)(?:bun|node)$/.test(m[3]!))out.push(withAccount({pid:Number(m[1]),scripts:scriptsOf(m[3]!+m[4]!),up:Number(m[2])*1000},m[3]!+m[4]!));
        }
    }
    return out;
}

async function readCheckoutAsync(path:string):Promise<Checkout>{
    const git=async(...args:string[])=>{
        const r=await spawnText(['git','-C',path,...args]);
        return r.exitCode===0?r.stdout.trim():null;
    };
    const hasVendor=existsSync(join(path,'vendor','rs-sdk','package.json'));
    const [countsRaw,gitPathsRaw,branch,head,dirtyRaw,sdkPin,sdkHead]=await Promise.all([
        git('rev-list','--left-right','--count','HEAD...origin/master'),
        git('rev-parse','--path-format=absolute','--git-common-dir','--git-path','FETCH_HEAD'),
        git('rev-parse','--abbrev-ref','HEAD'),
        git('rev-parse','--short','HEAD'),
        git('status','--porcelain'),
        git('rev-parse','HEAD:vendor/rs-sdk'),
        git('-C','vendor/rs-sdk','rev-parse','HEAD'),
    ]);
    const counts=countsRaw?.split(/\s+/).map(Number);
    // A fetch writes FETCH_HEAD in the git folder of the worktree that ran it. Any of them moves origin/master.
    const [common,worktreeFetch]=gitPathsRaw?gitPathsRaw.split(/\r?\n/):[];
    const fetched=[worktreeFetch,common&&join(common,'FETCH_HEAD')]
        .filter((f):f is string=>!!f&&existsSync(f)).map(f=>statSync(f).mtimeMs);
    return {path,branch:branch??'?',head:head??'?',
        dirty:(dirtyRaw??'').split('\n').filter(Boolean).length,
        ahead:counts?.[0]??null,behind:counts?.[1]??null,
        fetchedAt:fetched.length?Math.max(...fetched):null,sdk:!hasVendor?'missing':sdkHead===sdkPin?'at its pin':'not at its pin'};
}

export function isPortUnbound(port:number):boolean{
    if(!Number.isInteger(port)||port<1||port>65535)return false;
    for(const hostname of ['127.0.0.1','0.0.0.0']){
        try{
            const s=Bun.listen({hostname,port,socket:{data(){}}});
            s.stop(true);
        }catch{
            return false;
        }
    }
    return true;
}

export function readSwarmStops(main:string):{file:string;text:string}[]{
    const stopFile=findStopFile('swarm',main);
    if(!stopFile)return [];
    return [{file:'stop-swarm',text:(readFileSync(stopFile,'utf8').split(/\r?\n/)[0]??'').trim().slice(0,120)}];
}

export function resolveSyncedLeasesDir(main:string):string{
    const syncedFleet=join(resolveFleetDataDir(main),'fleet');
    return join(existsSync(syncedFleet)?syncedFleet:join(main,'fleet'),'leases');
}

const LOOP_LAG_TAIL_BYTES=262_144;
export function readLoopLagSummary(filePath:string,sinceMs:number):LoopLagSummary|null{
    if(!existsSync(filePath))return null;
    try{
        const text=readFileSync(filePath,'utf8').slice(-LOOP_LAG_TAIL_BYTES);
        let count=0,maxLagMs=0;
        const tiers:Record<string,number>={};
        const phases=new Set<string>();
        for(const raw of text.split(/\r?\n/)){
            const line=raw.trim();
            if(!line.startsWith('{'))continue;
            try{
                const row=JSON.parse(line) as {at?:unknown;ts?:unknown;lagMs?:unknown;tier?:unknown;lastPhase?:unknown};
                const at=typeof row.at==='number'?row.at:typeof row.ts==='number'?row.ts:null;
                if(at!==null&&at<sinceMs)continue;
                const lagMs=typeof row.lagMs==='number'&&Number.isFinite(row.lagMs)?Math.round(row.lagMs):0;
                if(lagMs<=0)continue;
                count++;
                if(lagMs>maxLagMs)maxLagMs=lagMs;
                const tier=typeof row.tier==='string'&&row.tier?row.tier:'warn';
                tiers[tier]=(tiers[tier]??0)+1;
                if(typeof row.lastPhase==='string'&&row.lastPhase.trim()&&phases.size<6)phases.add(row.lastPhase.trim().slice(0,80));
            }catch{/* ignore partial tail line */}
        }
        return count>0?{count,maxLagMs,tiers,phases:[...phases]}:null;
    }catch{return null;}
}

export const LUMBRIDGE_BOUNDS={minX:3200,maxX:3240,minZ:3200,maxZ:3260} as const;
export function readDeadSummary(filePath:string):DeadSummary|null{
    if(!existsSync(filePath))return null;
    try{
        const raw=JSON.parse(readFileSync(filePath,'utf8')) as {accounts?:Record<string,{name?:unknown;lifecycle?:unknown;protectedClock?:unknown;pos?:{x?:unknown;z?:unknown;level?:unknown}|null}>};
        const accounts=raw?.accounts;
        if(!accounts||typeof accounts!=='object')return null;
        let total=0,helpers=0,protectedCount=0;
        const lumbridgeHelpers:string[]=[],otherHelpers:string[]=[];
        for(const [key,acct] of Object.entries(accounts)){
            if(!acct||acct.lifecycle!=='dead')continue;
            total++;
            const name=typeof acct.name==='string'&&acct.name?acct.name:key;
            if(acct.protectedClock===true){protectedCount++;continue;}
            helpers++;
            const p=acct.pos;
            const atLumbridge=p!=null&&p.level===0
                &&typeof p.x==='number'&&p.x>=LUMBRIDGE_BOUNDS.minX&&p.x<=LUMBRIDGE_BOUNDS.maxX
                &&typeof p.z==='number'&&p.z>=LUMBRIDGE_BOUNDS.minZ&&p.z<=LUMBRIDGE_BOUNDS.maxZ;
            if(atLumbridge)lumbridgeHelpers.push(name);
            else otherHelpers.push(name);
        }
        if(total===0)return null;
        lumbridgeHelpers.sort();
        otherHelpers.sort();
        return{total,helpers,protectedCount,lumbridgeHelpers,otherHelpers};
    }catch{return null;}
}

const cpuTimes=()=>cpus().reduce((sum,c)=>({idle:sum.idle+c.times.idle,all:sum.all+Object.values(c.times).reduce((a,b)=>a+b,0)}),{idle:0,all:0});
const cpuSince=(from:ReturnType<typeof cpuTimes>)=>{const to=cpuTimes();return to.all>from.all?100*(1-(to.idle-from.idle)/(to.all-from.all)):0;};
// The programs that use most of the CPU, each with its cores. Windows only: Linux sides run no dashboard.
async function topPrograms():Promise<{name:string;cores:number}[]>{
    if(process.platform!=='win32')return [];
    const r=await spawnText(['powershell','-NoProfile','-Command',"Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -notin '_Total','Idle' -and $_.PercentProcessorTime -gt 0 } | ForEach-Object { '{0}|{1}' -f $_.Name, $_.PercentProcessorTime }"],{timeoutMs:10_000});
    return topOf(r.stdout,cpus().length);
}
// Processes of one name count together. The counter gives a new process more than all cores for a moment: such a row is no use.
export function topOf(text:string,cores:number):{name:string;cores:number}[]{
    const by=new Map<string,number>();
    for(const line of text.split(/\r?\n/)){
        const [raw,pct]=line.trim().split('|'),used=Number(pct)/100,name=raw?.replace(/#\d+$/,'');
        if(name&&used>0&&used<=cores)by.set(name,(by.get(name)??0)+used);
    }
    return [...by].map(([name,used])=>({name,cores:used})).filter(x=>x.cores>=0.5).sort((a,b)=>b.cores-a.cores).slice(0,3);
}
const readJson=(file:string):any=>{try{return JSON.parse(readFileSync(file,'utf8'));}catch{return null;}};
const readTail=async(file:string,bytes:number)=>{const f=Bun.file(file);return f.slice(Math.max(0,f.size-bytes)).text().catch(()=>'');};
// What the files say about a run beside its race: the time since it was seen, its runner, its swarm job, its stage log, its idle ticks.
function runFacts(main:string,r:Race['runs'][number],procs:Proc[]|null,jobs:{account:string;state:string}[],now:number):Omit<NeedRun,'account'|'state'|'note'|'open'|'stage'>{
    const status=readJson(join(main,'.practice','live','status',`${r.account}.json`)),me=r.account.toLowerCase(),folder=join('.practice','ironman-live-run','logs',r.account);
    const logs=r.stage&&existsSync(join(main,folder))?readdirSync(join(main,folder)).filter(f=>f.replace(/^plan-\d+-/,'')===`${r.stage!.row}.log`):[];
    const newest=logs.map(f=>({f,at:statSync(join(main,folder,f)).mtimeMs})).sort((a,b)=>b.at-a.at)[0]?.f;
    return{
        ownerHold:ownerHold(r.note),awayMs:typeof status?.at==='number'?now-status.at:null,
        runner:procs===null?null:procs.some(p=>p.scripts.includes('live-runner.ts')&&p.account?.toLowerCase()===me),
        job:jobs.find(j=>j.account.toLowerCase()===me)?.state??null,log:newest?join(folder,newest).replaceAll('\\','/'):null,idle:idleNow(status,now),
    };
}

const USAGE=`Says what needs a hand now, then the state of the runs, the fleet, this PC and the main checkout.
Usage: bun tools/now.ts [--all]
  --all   every need in full, then every detail: each run, the hiscore boards, alerts, leases, fleet sides, loops, ideas`;

if(import.meta.main){
    const args=process.argv.slice(2);
    if(args.some(a=>a==='--help'||a==='-h')){console.log(USAGE);process.exit(0);}
    const all=args.includes('--all'),here=resolve(import.meta.dir,'..'),now=Date.now(),cpuStart=cpuTimes(),asked=performance.now();
    const port=Number(process.env.DASH_PORT??3100);
    let page:NonNullable<NeedFacts['page']>='slow';
    // 127.0.0.1: the dashboard listens on IPv4 (DASH_HOST default), and localhost can resolve to ::1 first.
    // On Windows a closed loopback port stalls fetch for ~2 s on TCP retry; check socket binding first.
    const statePromise:Promise<DashState|null>=isPortUnbound(port)?(page='down',Promise.resolve(null))
        :fetch(`http://127.0.0.1:${port}/api/state`,{signal:AbortSignal.timeout(all?8000:PAGE_WAIT_MS)}).then(r=>{
            if(r.ok&&performance.now()-asked<=PAGE_WAIT_MS)page='up';
            if(!all)void r.body?.cancel();
            return all&&r.ok?r.json() as Promise<DashState>:null;
        }).catch(()=>null);
    const procsPromise=scanProcsAsync(now);
    // Only the main checkout runs the fleet and holds the stop files.
    const main=resolve(mainCheckout(here)),same=main.toLowerCase()===here.toLowerCase();
    const herePromise=readCheckoutAsync(here),mainPromise=same?herePromise:readCheckoutAsync(main);
    const agentLogPromise=readTail(join(main,'.practice','fleet-agent.log'),65_536);
    // The reads below hold the event loop, and a held loop would see the answer of the dashboard too late.
    const state=await statePromise;
    const topPromise=cpuSince(cpuStart)>=CPU_HIGH?topPrograms():Promise.resolve([]);
    // Dynamic imports: tools/ci-gate.ts imports this file, and the race loads the planner.
    const [short,raceRead,readyProof,{IRONMAN_HISCORES_FILE}]=await Promise.all([import('./now-short'),import('./race-read'),import('./ready-proof'),import('../packages/planner/src/ironman-hiscores')]);
    const githubPromise=spawnText(['gh','api','graphql','-F','owner={owner}','-F','name={repo}','-f',`query=${short.GITHUB_QUERY}`],{cwd:main,timeoutMs:8_000});
    const stops=readSwarmStops(main);
    let loops:FailLoop[]|null=null,repeats:CrossAccountFault[]|null=null,loopStalls:LoopStallSummary|null=null;
    let resultRows:ResultRow[]|undefined;
    try{
        // Read the 24 h result window once and share it across fail-loops, repeats, stalls and progress.
        const rows=readResultsSince(join(main,'.practice','results.jsonl'),now-86_400_000);
        resultRows=rows;
        loops=failLoops(rows,now);
        repeats=crossAccountFaults(rows,now);
        const stallAccounts=new Set<string>();
        let stallCount=0;
        for(const r of rows){
            if(typeof r.at==='number'&&r.at>=now-86_400_000&&/\bLOOP_STALL\b|event loop blocked/i.test(r.text??'')){
                stallCount++;
                if(r.name)stallAccounts.add(r.name);
            }
        }
        loopStalls={count:stallCount,accounts:[...stallAccounts].sort()};
    }catch{/* an unreadable results file hides only these lines */}
    let noops:NoOpRecord[]|null=null;
    try{noops=readNoOpRuns(noOpRunsFile(join(main,'.practice','live')));}catch{/* unreadable records hide only this line */}
    const loopLag=readLoopLagSummary(join(main,'.practice','live','loop-lag.jsonl'),now-86_400_000);
    const progressPromise=readProgress(main,24,now,{resultRows}).catch(()=>null);
    let logins:LoginBlocker[]|null=null;
    // A row that its account writes during this read is newer than the clock. The login gate allows for that, so it is no refusal.
    try{logins=loginBlockers(LIVE_SERVER,main,Date.now()).filter(b=>b.ageMs===null||b.ageMs>=0);}catch{/* unreadable rows print as not known */}
    let race:Race|null=null;
    try{race=raceRead.readRace(main,Date.now());}catch{/* the short text then says so */}

    const swarmState=readJson(join(main,'.practice','swarm-state.json')),brainFile=fleetStateFile(main),brainState=readJson(brainFile);
    const jobs=((swarmState?.jobs??[]) as {account?:string;enabled?:boolean;state?:string}[]).filter(j=>j.enabled&&j.account).map(j=>({account:j.account!,state:j.state??'no state'}));
    const boards=(readJson(join(main,'.practice','live','specialist-launch',IRONMAN_HISCORES_FILE))?.boards??[]) as {board:string;rows:{name:string}[]}[];
    const ours=new Map([...race?.finished??[],...race?.runs??[]].map(x=>[x.account.toLowerCase(),x.account]));
    const [procs,hereCheckout,mainCheckoutState,progress,agentLog,answer,top]=await Promise.all([procsPromise,herePromise,mainPromise,progressPromise,agentLogPromise,githubPromise,topPromise]);
    const words=agentWords(agentLog);
    let github:ReturnType<typeof short.githubFacts>=null;
    try{github=short.githubFacts(JSON.parse(answer.stdout),mainCheckoutState.head);}catch{/* no answer: the text says so */}
    const brain=brainState?coordinationView(brainState,Number(brainState.emittedAt),now):null;
    const defect=brainState?.quarantinedDefects?.[0] as {activityId?:string;faultSignature?:string}|undefined;
    const runs=(race?.runs??[]).map(r=>({...r,...runFacts(main,r,procs,jobs,Date.now())}));
    const control=procs&&CONTROLLERS.map(name=>({name,up:procs.find(p=>p.scripts.includes(name))?.up??null}));
    const waiting=github?.waiting??null,since=waiting?.oldestAt??Infinity;
    const facts:NeedFacts={
        deaths:recentDeaths(main,now),
        runs,controllers:control&&control.map(c=>({name:c.name,up:c.up!==null})),saves:words.saves,
        stops:stops.map(s=>({...s,owner:!isAutoStopText(s.text)})),loginsRefusedBy:logins?.map(b=>b.name)??null,
        host:{cpu:cpuSince(cpuStart),cores:cpus().length,top,freeGB:freemem()/2**30,commitGB:freeCommitGB(),floorGB:Math.max(FREE_FLOOR_GB,Number(swarmState?.minFreeGB)||0),drive:driveFact(...liveFolders(main))},
        // A word of the fleet agent from before the merge does not say why this commit waits.
        page,waiting:waiting&&{...waiting,why:words.update&&words.update.at>since?words.update.text:null},
        brain:brain&&{defects:brain.defects,infraOpen:brain.infraOpen,first:defect?`${defect.activityId}: ${defect.faultSignature}`:null},
        loops,repeats,prs:github?.prs??null,
    };
    // The ready gate asks only for the name of a row, so an old proof is said here.
    const proofs:string[]=[];
    for(const r of runs.filter(r=>r.state!=='done'))try{const line=readyProof.proofLine(r.account,await readyProof.nextRowProofs(main,r.account,r.nextRows.slice(0,readyProof.NEXT_ROWS)));if(line)proofs.push(line);}
        catch(e){proofs.push(`proof   ${r.account} not known: ${(e as Error).message.slice(0,120)}`);}
    const noopCount=noOpLines(noops??[]).length;
    let unsaved:string[]|null=null;
    try{unsaved=unsavedLogins(main);}catch{/* an unreadable folder hides only this line */}
    if(!all){
        const lines=short.shortLines({
            facts,race:race&&{...race,runs},proofs,control,up:uptime()*1000,
            firsts:boards.flatMap(b=>{const name=ours.get(b.rows[0]?.name??'');return name?[{board:b.board,name}]:[];}),
            unsaved,heavy:procs&&HEAVY.map(h=>[h,procs.filter(p=>p.scripts.includes(h)).length] as [string,number]).filter(x=>x[1]),
            swarm:swarmState&&{at:swarmState.at,running:swarmState.running,maxBots:swarmState.maxBots,starting:swarmState.pendingStarts??0,jobs},
            brain:brain&&{goals:brain.goals,chains:brain.chains,idle:progress?.work?.idle??[]},
            progress:progress?.runs&&progress.gains?{...progress.runs,xp:progress.gains.xp,levels:progress.gains.levels,quests:progress.gains.questCompletions}:null,
            prs:github?.prs??null,main:{...mainCheckoutState,github:!!waiting,behind:waiting?waiting.commits:mainCheckoutState.behind},here:same?null:hereCheckout,
            more:[noopCount?`${noopCount} jobs that changed nothing`:'',loopLag?`${loopLag.count} loop lags`:'','leases','sides','alerts','ideas'].filter(Boolean),
        },now);
        console.log(lines.join('\n'));
        process.exit(0);
    }
    const list=needs(facts,now);
    console.log([needsTitle(list.length),...list.map((x,i)=>`  ${i+1}  ${x.text}`)].join('\n'));
    let audits:StageAuditSummary[]|null=null;
    try{audits=readStageAudits(stageAuditDir(main));}catch{/* unreadable audits hide only that part of the alerts line */}
    let ironman:{lines:string[];alerts:string[]}|null=null,ironmanBoards:{lines:string[];alerts:string[]}|null=null;
    try{
        const runners=procs===null?null:new Set(procs.filter(p=>p.scripts.includes('live-runner.ts')&&p.account).map(p=>p.account!.toLowerCase()));
        const report=(await import('./ironman-now')).ironmanReport(main,runners,Date.now());
        ({ironman,ironmanBoards}=report);
        // A finished run cannot use a lever, so its stage audit is no alert.
        audits=audits?.filter(a=>!report.finished.has(a.account))??null;
    }catch{/* unreadable runs print as not known */}
    const local:Local={uptimeSec:uptime(),procs,stops,here:hereCheckout,main:same?null:mainCheckoutState,loops,repeats,noops,syncedLeases:readSyncedLeases(resolveSyncedLeasesDir(main)),progress,logins,loopStalls,loopLag,dead:readDeadSummary(brainFile),ironman,ironmanBoards,audits};
    for(const line of [...nowLines(state,local,Date.now()),...proofs,short.unsavedLine(unsaved)])if(line)console.log(line);
    // The capability registry entries with places their code does not serve yet (tools/capability-registry.ts), at most 5 lines.
    try{for(const line of ideaLines(repoReader(here),5))console.log(line);}catch{/* an unreadable registry hides only these lines */}
}
