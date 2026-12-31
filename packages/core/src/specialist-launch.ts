import { LIVE_BASE, LIVE_SERVER, LIVE_TICK_MS } from './websocket-proxy';
import {existsSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {ownerPlanPath} from './plan-lock';
import {isLocalServer} from './localserver';
import {
    fleetStateFile, hasStopFile, liveRoot, repoRoot, resolveSpecialistHiscoresRel, simStatusDir, specialistHiscoresRelPaths, statusReadDirs,
} from './practice-paths';
import {pidAlive, processMatches} from './proc';
import {fresh, localFile, MAX_LOGOUT_DRAIN_TICKS, readBound, sha, validateRehearsals, validateSupplies, type Binding, type SupplyRequirement} from './launch-evidence';
import {DROPPED_SESSION_REASON, missionSignature} from './session-admission';
import {cutReason, listAttempts, ownerMachine, readLogoutProof, resolveLifecycleRoot, type AttemptReceipt} from './session-lifecycle';

const jobAccounts = (job: any): string[] => (job?.accounts ?? [job?.account]).filter((n: unknown): n is string => typeof n === 'string');

import {BOARD_SKILLS, isActiveSpecialist, recordMargin, SPECIALIST_BOARDS, topLevel} from './specialist-boards';
export {isActiveSpecialist, recordMargin, SPECIALIST_BOARDS, topLevel};
const HOUR = 3_600_000;
const FIRST_LOGIN_MS = 600_000;
export const MAX_SPECIALIST_RUN_MS = 86_400_000;
const evidencePath = (account:string) => `.practice/specialist-launch/${account.toLowerCase()}.json`;
export const specialistTokenPath = (account:string) => `.practice/specialist-launch/${account.toLowerCase()}.go.json`;
const positiveTicks = (n:unknown) => Number.isSafeInteger(n) && Number(n)>0;

export function specialistContext(account:string, source:string, mission:string, requirements:SupplyRequirement[]){
    return sha(JSON.stringify([account.toLowerCase(), source, mission, requirements]));
}

export function evaluateSpecialist(root:string, account:string, runId:string, source:string, mission:string, holders:string[], now=Date.now()){
    const name=account.toLowerCase(), board=SPECIALIST_BOARDS[name];
    const bindings:Binding[]=[];
    const read=(path:string)=>{
        const bytes=readFileSync(localFile(root,path));
        bindings.push({path,sha256:sha(bytes)});
        return JSON.parse(bytes.toString());
    };
    const bound=(ref:Binding,json=true)=>readBound(root,ref,bindings,json);
    const plan=read(evidencePath(name));
    if(!Object.hasOwn(SPECIALIST_BOARDS,name) || !board || plan?.version!==1 || plan.account!==name || plan.board!==board.name
        || !positiveTicks(plan.planTicks) || !Array.isArray(plan.requirements))throw Error('wrong account, board, route or supplies');
    const context=specialistContext(name,source,mission,plan.requirements);
    if(plan.context!==context)throw Error('route or supply requirements changed');
    const snapshot=read(resolveSpecialistHiscoresRel(root)), at=Date.parse(snapshot.takenAt);
    if(snapshot.base!==LIVE_BASE || snapshot.tickMs!==LIVE_TICK_MS || !fresh(at,now,HOUR))
        throw Error(`need a live ${LIVE_TICK_MS} ms hiscore snapshot under one hour old`);
    const boards=snapshot.boards?.filter((b:any)=>b.board===board.name && b.category===board.category);
    const rows=boards?.[0]?.rows;
    const leader=rows?.[0];
    if(boards?.length!==1 || !Array.isArray(rows) || leader?.rank!==1 || !positiveTicks(leader.ticks) || !positiveTicks(leader.level)
        || leader.level>topLevel(board.name) || typeof leader.name!=='string' || !leader.name)
        throw Error('missing or invalid specialist record');
    if(rows.some(row=>typeof row?.name==='string' && row.name.toLowerCase()===name))throw Error('specialist already appears on the board');
    const profiles=Array.isArray(snapshot.profiles)?snapshot.profiles.filter((profile:any)=>profile?.name===name):[];
    const profile=profiles[0];
    if(profiles.length!==1 || profile.status!==404 || !fresh(profile.at,now,HOUR))
        throw Error('need a recent 404 from the exact specialist profile');
    const rehearsal=bound(plan.rehearsal);
    const expiry=validateRehearsals([rehearsal],context,{[board.name]:plan.planTicks},now,bound,
        {count:1,excludedActor:name,externalSupplies:plan.requirements,requireArtifacts:true,maxLogoutTailTicks:MAX_LOGOUT_DRAIN_TICKS});
    const margin=recordMargin(board.name,leader.ticks);
    const boardTicks=rehearsal.boardTicks[board.name];
    if(leader.level===topLevel(board.name) && leader.ticks-Math.max(plan.planTicks,boardTicks)<margin)
        throw Error(`need a ${margin}-tick margin against the record`);
    let expiresAt=Math.min(now+FIRST_LOGIN_MS,at+HOUR,profile.at+HOUR,expiry);
    if(plan.requirements.length){
        expiresAt=Math.min(expiresAt,validateSupplies(bound(plan.staging),context,plan.requirements,
            read('knowledge/items.json'),holders,now,bound,name));
    }else if(plan.staging!==undefined)throw Error('unexpected staging for a route with no supplies');
    return {version:2, account:name, runId, source, at:now, expiresAt, bindings};
}

// A launch that the swarm runs from its plan (tools/specialist-launch.ts --launch) has no run process of its own: its
// owner is the swarm that holds swarm-owner.json for this plan file and still runs. The active plan job with the
// ticket's run and mission stays required, so a disabled job or a stop file still ends the authorization.
function swarmRunsPlan(root:string, ownerMatches:(pid:number, marker:string)=>boolean):boolean{
    try{
        const rec=JSON.parse(readFileSync(join(liveRoot(root),'swarm-owner.json'),'utf8'));
        return Number.isSafeInteger(rec?.pid) && rec.pid>0 && typeof rec.plan==='string'
            && resolve(rec.plan)===resolve(ownerPlanPath(root)) && ownerMatches(rec.pid,'swarm.ts');
    }catch{return false;}
}

/** The most logins of one launch that may follow a lost connection. */
export const MAX_SPECIALIST_RETURNS = 5;

type SessionRow = {server?:string; coordinatorRunId?:string|null; sessionAttemptId?:string|null; sessionCut?:string|null; result?:string;
    skills?:{name?:string; level?:number}[]};

/** The skill names of the boards that the job of this launch trains: the account's own board, then the boards of NEXT_BOARDS. */
function goalBoards(own:string, nextBoards:string|undefined):string[]{
    const known=new Map(Object.values(SPECIALIST_BOARDS).map(b=>[b.name.toLowerCase(),b.name]));
    return [own,...(nextBoards??'').split(',').map(b=>b.trim()).filter(Boolean)].map(b=>{
        const name=known.get(b.toLowerCase());
        if(!name)throw Error('the goal board '+b+' is unknown');
        return name;
    });
}

/**
 * The login that follows a lost connection of the same launch: its number and the attempt that was cut. Null when the
 * latest attempt of the account is not a cut session of this ticket.
 */
export function specialistReturnOf(account:string, server:string, ticket:string, options:{root:string}):{n:number; after:string}|null{
    const attempts=listAttempts(account,server,options), latest=attempts.at(-1);
    const cuts=attempts.filter(a=>a.receipt && cutReason(a.receipt)!==null
        && a.receipt.owner.specialistAuthorization?.ticket===ticket);
    return latest && cuts.at(-1)?.attemptId===latest.attemptId ? {n:cuts.length, after:latest.attemptId} : null;
}

/**
 * Why a held session cannot come back, or null when each condition of a return is a recorded fact: the server connection
 * was lost, nobody asked the session to stop, each session of the account has ended, its worker is this process or is gone,
 * the goal boards are not all at 99, and the launch has a return left.
 */
function returnRefusal(o:{account:string; server:string; ticket:string; runId:string; reason:string; attemptId:string; goals:()=>string[];
    rows:readonly SessionRow[]; options:{root:string}; alive:(pid:number)=>boolean}):string|null{
    if(o.reason!==DROPPED_SESSION_REASON)return 'the session is not a lost connection: '+o.reason;
    const attempts=listAttempts(o.account,o.server,o.options), latest=attempts.at(-1)?.receipt;
    if(!latest || latest.attemptId!==o.attemptId)return 'the lost session is not the latest attempt';
    if(cutReason(latest)===null)return 'the session was told to stop or its script had ended';
    if(attempts.some(a=>!a.receipt?.events.some(e=>e.kind==='ended')))return 'another session of the account has no recorded end';
    if(latest.owner.machine!==ownerMachine() || (latest.owner.pid!==process.pid && o.alive(latest.owner.pid)))
        return 'the worker of the lost session can still run';
    const row=o.rows.find(r=>r?.server===o.server && r.coordinatorRunId===o.runId && r.sessionAttemptId===latest.attemptId);
    if(!row || row.sessionCut!==cutReason(latest))return 'the status row of the lost session is missing';
    const levels=o.goals().flatMap(board=>board==='Overall'
        ? BOARD_SKILLS.map(name=>row.skills?.find(k=>k?.name===name)?.level)
        : [row.skills?.find(k=>k?.name===board)?.level]);
    if(levels.some(level=>!Number.isSafeInteger(level) || level!<1))return 'the level of a goal board is unknown';
    if(levels.every(level=>level!>=99))return 'the goal boards are at 99';
    const back=specialistReturnOf(o.account,o.server,o.ticket,o.options);
    if(!back)return 'the lost session has another ticket';
    return back.n>MAX_SPECIALIST_RETURNS ? `the launch has used its ${MAX_SPECIALIST_RETURNS} returns` : null;
}

export function assertSpecialistLogin(root:string, name:string, now:number, env:Record<string,string|undefined>,
    server=LIVE_SERVER, ownerMatches=processMatches, alive=pidAlive){
    const account=name.toLowerCase();
    // A bench case on a local server can take a generated account through this gate. It writes the launch files in a folder
    // of its own (PRACTICE_GATE_ROOT, haggisgate.ts). A live server never reads this name of a board.
    const practiceBoard=isLocalServer(server) && !isActiveSpecialist(account) ? env.PRACTICE_GATE_BOARD : undefined;
    if(!isActiveSpecialist(account) && !practiceBoard)return;
    try{
        const bytes=readFileSync(join(root,specialistTokenPath(account))), ticket=sha(bytes);
        const token=JSON.parse(bytes.toString());
        const envRunId=env.FLEET_RUN_ID||env.COORDINATOR_RUN_ID;
        if((server!==LIVE_SERVER && !practiceBoard) || token?.version!==2 || token.account!==account
            || typeof token.runId!=='string' || !/^[a-z0-9-]{1,96}$/.test(token.runId) || token.runId!==envRunId
            || !/^[a-f0-9]{64}$/.test(token.source) || token.source!==env.WORKER_RELEASE
            || !/^[a-f0-9]{64}$/.test(token.mission) || token.mission!==env.SWARM_MISSION_HASH
            || !Number.isSafeInteger(token.at) || !fresh(token.at,now,MAX_SPECIALIST_RUN_MS) || !Number.isSafeInteger(token.expiresAt)
            || token.expiresAt<=token.at || token.expiresAt>token.at+FIRST_LOGIN_MS
            || !Number.isSafeInteger(token.runUntil) || token.runUntil<token.expiresAt
            || token.runUntil>token.at+MAX_SPECIALIST_RUN_MS || now>=token.runUntil || !Array.isArray(token.bindings)
            || !token.bindings.some((b:Binding)=>b?.path===evidencePath(account))
            || !specialistHiscoresRelPaths().some(path=>token.bindings.some((b:Binding)=>b?.path===path)))
            throw Error('missing, expired or mismatched authorization');
        const planPath=ownerPlanPath(root);
        const plan=existsSync(planPath)?JSON.parse(readFileSync(planPath,'utf8')):{jobs:[]};
        const jobs=(Array.isArray(plan?.jobs)?plan.jobs:[]).filter((job:any)=>jobAccounts(job).some(n=>n.toLowerCase()===account));
        const job=jobs[0];
        const planJobActive=jobs.length===1 && job.enabled===true && jobAccounts(job).length===1
            && (job.env?.FLEET_RUN_ID||job.env?.COORDINATOR_RUN_ID)===token.runId
            && sha(missionSignature(job))===token.mission;
        const fleetFile=fleetStateFile(root);
        let brainActive=false;
        const runDir=join(liveRoot(root),'fleet-runs',token.runId);
        const owner=JSON.parse(readFileSync(join(runDir,'owner.json'),'utf8'));
        if(!planJobActive && jobs.length===0 && existsSync(fleetFile)){
            const fleet=JSON.parse(readFileSync(fleetFile,'utf8'));
            const campaignRunning=Array.isArray(fleet?.campaigns)&&fleet.campaigns.some((c:any)=>c?.account?.toLowerCase()===account&&c.state==='running');
            const chainEntry=fleet?.activeChains&&typeof fleet.activeChains==='object'
                ?Object.entries(fleet.activeChains as Record<string,any>).find(([k,v])=>k.toLowerCase()===account||v?.account?.toLowerCase()===account)?.[1]
                :null;
            brainActive=campaignRunning && !!chainEntry && owner.mission===token.mission && owner.source===token.source;
        }
        if(!planJobActive && !brainActive)
            throw Error('specialist mission is no longer active');
        const jobAccount=job?jobAccounts(job)[0]:account;
        if(['coordinator','swarm',name,account,jobAccount].some(flag=>hasStopFile(flag,root)||existsSync(join(root,'.practice','stop-'+flag))))
            throw Error('specialist owner paused the run');
        const swarmOwned=owner?.controller==='swarm' && planJobActive && swarmRunsPlan(root,ownerMatches);
        if(existsSync(join(runDir,'receipt.json')) || owner.runId!==token.runId
            || (!swarmOwned && (!Number.isSafeInteger(owner.pid) || owner.pid<=0 || !ownerMatches(owner.pid,token.runId))))
            throw Error('specialist controller run is no longer active');
        const options={root:resolveLifecycleRoot(account,server,practiceBoard?repoRoot:root)}, proof=readLogoutProof(account,server,options);
        if(proof.state==='none'){
            if(now>=token.expiresAt)throw Error('first-login authorization expired');
            for(const ref of token.bindings)readBound(root,ref,[],false);
            return ticket;
        }
        const statusName=`${jobAccount}.json`;
        const rows:SessionRow[]=(practiceBoard?[simStatusDir(repoRoot)]:statusReadDirs(root)).map(dir=>join(dir,statusName))
            .filter(file=>existsSync(file)).map(file=>JSON.parse(readFileSync(file,'utf8')));
        const cut=proof.state==='held';
        if(proof.state==='held'){
            const refusal=returnRefusal({account,server,ticket,runId:token.runId,reason:proof.reason,attemptId:proof.attemptId,rows,options,alive,
                goals:()=>goalBoards(practiceBoard??SPECIALIST_BOARDS[account]!.name,planJobActive?job.env?.NEXT_BOARDS:undefined)});
            if(refusal)throw Error(`specialist continuation needs the same run’s confirmed server logout; no return after a lost connection: ${refusal}`);
        }else if(proof.state!=='confirmed' || proof.ownerRun!==token.runId || proof.loggedOutAt>now)
            throw Error('specialist continuation needs the same run’s confirmed server logout');
        const attempts=listAttempts(account,server,options), first=attempts[0]?.receipt, latest=attempts.at(-1), receipt=latest?.receipt;
        const sameTicket=(r:AttemptReceipt)=>r.account.toLowerCase()===account && r.server===server
            && r.owner.coordinatorRunId===token.runId && r.owner.workerRelease===token.source
            && r.owner.specialistAuthorization?.ticket===ticket && r.owner.specialistAuthorization?.mission===token.mission;
        if(!first || !sameTicket(first) || first.createdAt<token.at || first.createdAt>=token.expiresAt)
            throw Error('specialist continuation has no attempt from the first-login window');
        const ended=receipt?.events.findIndex(e=>e.kind==='ended')??-1, endedAt=receipt?.events[ended]?.at??0;
        if(!receipt || latest?.attemptId!==proof.attemptId || (proof.state==='confirmed' && latest.sha256!==proof.receiptSha256)
            || !sameTicket(receipt) || receipt.createdAt<first.createdAt || ended<1
            || !receipt.events.slice(0,ended).some(e=>e.kind==='ready' && e.at>=receipt.createdAt && e.at<=endedAt))
            throw Error('specialist continuation proof is for another attempt or mission');
        for(const status of rows){
            if(status?.server!==server || status.coordinatorRunId!==token.runId || !status.result)continue;
            // The failed result of the cut session itself says that it was cut (status.ts sessionCut): it is no goal and no stop.
            if(cut && status.sessionAttemptId===proof.attemptId && status.sessionCut && status.result.startsWith('fail'))continue;
            throw Error('specialist run already published a terminal result');
        }
        return ticket;
    }catch(error){
        throw Error(`Specialist login refused for ${name}: ${String(error)}`);
    }
}
