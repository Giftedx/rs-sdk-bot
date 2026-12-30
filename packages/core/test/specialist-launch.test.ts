import {expect, test} from 'bun:test';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, relative, resolve} from 'node:path';
import {sha} from '../src/launch-evidence';
import {missionSignature} from '../src/session-admission';
import {watchUnexpectedEnd} from '../src/bot';
import {beginSessionAttempt, ownerMachine, type LifecycleOwner, type SessionAttempt} from '../src/session-lifecycle';
import {assertSpecialistLogin, MAX_SPECIALIST_RETURNS, specialistReturnOf, specialistTokenPath} from '../src/specialist-launch';

const parent=resolve(tmpdir()), account='Rocksolid', server='rs-sdk-demo.fly.dev', runId='task-specialist-proof';
const source='a'.repeat(64), script='scripts/specialist.ts';

function withFixture(check:(f:ReturnType<typeof fixture>)=>void, issuedAt?:number) {
    const f=fixture(issuedAt);
    try{check(f);}finally{if(/^rsbot-specialist-login-[^/\\]+$/.test(relative(parent,f.base)))rmSync(f.base,{recursive:true,force:true});}
}
function fixture(start=Date.now()-10_000){
    const base=mkdtempSync(join(parent,'rsbot-specialist-login-'));
    const file=(path:string,data:unknown)=>{
        const target=join(base,path), bytes=JSON.stringify(data);
        mkdirSync(dirname(target),{recursive:true});
        writeFileSync(target,bytes);
        return{path,sha256:sha(bytes)};
    };
    const job={account,script,enabled:true,env:{FLEET_RUN_ID:runId}};
    const mission=sha(missionSignature(job));
    const savePlan=(enabled:boolean)=>file('swarm.json',{maxBots:17,jobs:[{...job,enabled}]});
    savePlan(true);
    const runDir='.practice/live/fleet-runs/'+runId;
    file(runDir+'/owner.json',{runId,pid:process.pid,mission,source});
    const plan=file('.practice/specialist-launch/rocksolid.json',{requirements:[]});
    const hiscores=file('.practice/specialist-launch/hiscores.json',{takenAt:start});
    const token={version:2,account:account.toLowerCase(),runId,source,mission,at:start,expiresAt:start+600_000,
        runUntil:start+900_000,bindings:[plan,hiscores]};
    const tokenRef=file(specialistTokenPath(account),token);
    const env={FLEET_RUN_ID:runId,WORKER_RELEASE:source,SWARM_MISSION_HASH:mission};
    const active=(pid:number,marker:string)=>pid===process.pid&&marker===runId;
    const authorize=(at=Date.now(),overrides:Partial<typeof env>={},alive=active)=>assertSpecialistLogin(base,account,at,{...env,...overrides},server,alive);
    const attempt=(authorization={ticket:tokenRef.sha256,mission})=>
        beginSessionAttempt({account,server},{root:join(base,'.practice/session-lifecycle'),
            owner:{pid:process.pid,coordinatorRunId:runId,workerRelease:source,script,role:'defence',participants:null,specialistAuthorization:authorization}});
    return{base,file,jobs:savePlan,runDir,token,tokenRef,hiscores,authorize,attempt,start};
}

test('first login expires on schedule, but a proved relog uses the same finite original ticket',()=>withFixture(f=>{
    const {start}=f;
    expect(f.authorize()).toBe(f.tokenRef.sha256);
    // A recycled specialist (it has logged in) is a normal fleet account: no specialist ticket gates its login.
    expect(assertSpecialistLogin(f.base,'Shaftshooter',Date.now(),{},server)).toBeUndefined();
    expect(()=>f.authorize(undefined,{},()=>false)).toThrow('no longer active');
    expect(()=>f.authorize(start+600_000)).toThrow('first-login authorization expired');
    const first=f.attempt();
    first.record('connected');
    first.record('ready');
    first.record('ended','logged-out');
    expect(f.authorize(start+700_000)).toBe(f.tokenRef.sha256);
    f.file(f.hiscores.path,{takenAt:start+700_000});
    expect(f.authorize(start+700_001)).toBe(f.tokenRef.sha256);
    expect(()=>f.authorize(start+900_000)).toThrow('expired');
    expect(()=>f.authorize(start+700_000,{WORKER_RELEASE:'b'.repeat(64)})).toThrow('mismatched');
    expect(()=>f.authorize(start+700_000,{SWARM_MISSION_HASH:'b'.repeat(64)})).toThrow('mismatched');
    expect(()=>f.authorize(start+700_000,{FLEET_RUN_ID:'other-run'})).toThrow('mismatched');
    expect(()=>f.authorize(start+700_000,{},()=>false)).toThrow('no longer active');
    f.file(f.runDir+'/receipt.json',{runId});
    expect(()=>f.authorize(start+700_000)).toThrow('no longer active');
}));

test('a late older logout cannot clear a newer attempt or a lost connection',()=>withFixture(f=>{
    const {start}=f;
    const first=f.attempt();
    first.record('ready');
    first.record('ended','logged-out');
    const newer=f.attempt();
    first.record('closed');
    expect(()=>f.authorize(start+710_000)).toThrow('confirmed server logout');
    newer.record('ready');
    newer.record('ended','disconnected');
    newer.record('closed');
    expect(()=>f.authorize(start+710_000)).toThrow('confirmed server logout');
}));

test('a logout needs the exact original ticket and proof of readiness',()=>withFixture(f=>{
    const {start}=f;
    const attempt=f.attempt();
    attempt.record('ended','logged-out');
    attempt.record('ready');
    expect(()=>f.authorize(start+710_000)).toThrow('another attempt or mission');
    const changed=f.attempt({ticket:'c'.repeat(64),mission:f.token.mission});
    changed.record('ready');
    changed.record('ended','logged-out');
    expect(()=>f.authorize(start+710_000)).toThrow('another attempt or mission');
}));

test('owner pause, disabled job and terminal result refuse an otherwise valid relog',()=>withFixture(f=>{
    const {start}=f;
    const first=f.attempt();
    first.record('ready');
    first.record('ended','logged-out');
    const resume=()=>f.authorize(start+710_000);
    expect(resume()).toBe(f.tokenRef.sha256);
    f.jobs(false);
    expect(resume).toThrow('mission is no longer active');
    f.jobs(true);
    f.file('.practice/status/Rocksolid.json',{server,coordinatorRunId:runId,result:'ok 99'});
    expect(resume).toThrow('terminal result');
    f.file('.practice/stop-Rocksolid','owner pause');
    expect(resume).toThrow('owner paused');
}));

test('active brain fleet-state campaign authorizes specialist login using FLEET_RUN_ID',()=>withFixture(f=>{
    const runId='task-specialist-proof';
    f.file('swarm.json',{maxBots:17,jobs:[]});
    f.file('.practice/live/fleet-state.json',{schemaVersion:1,emittedAt:Date.now(),side:'local',server,maxBots:17,accounts:{},activeChains:{rocksolid:{account:'Rocksolid',steps:[]}},idleReasons:{},goals:[],campaigns:[{id:'c1',account:'Rocksolid',protectedClock:true,board:'Defence',requiredSupplies:[],stagingHolder:null,rehearsalProof:null,hiscoreMargin:null,state:'running'}],missions:[],pendingTransfers:[],quarantinedDefects:[]});
    expect(f.authorize(undefined,{FLEET_RUN_ID:runId})).toBe(f.tokenRef.sha256);
}));

test('a first attempt outside the ten-minute ticket cannot create continuation authority',()=>withFixture(f=>{
    const late=f.attempt();
    late.record('ready');
    late.record('ended','logged-out');
    expect(()=>f.authorize(f.start+710_000)).toThrow('no attempt from the first-login window');
},Date.now()-700_000));

// A specialist whose connection was lost: the attempt as the client and openBot record it, and the status row that the
// session leaves (status.ts). `asked` is a stop or a finish that began before the connection went.
type Fixture=ReturnType<typeof fixture>;
function lostSession(f:Fixture,over:{reason?:string; asked?:boolean; owner?:Partial<LifecycleOwner>; row?:Record<string,unknown>|null; ticket?:string}={}):SessionAttempt{
    const attempt=beginSessionAttempt({account,server},{root:join(f.base,'.practice/session-lifecycle'),
        owner:{pid:process.pid,machine:ownerMachine(),coordinatorRunId:runId,workerRelease:source,script,role:'defence',participants:null,
            specialistAuthorization:{ticket:over.ticket??f.tokenRef.sha256,mission:f.token.mission},...over.owner}});
    attempt.record('connected');
    attempt.record('ready');
    const reason=over.reason??'disconnected';
    attempt.record('ended',reason);
    // openBot's own watch writes the cut. Its callback runs on the next microtask, so the test calls the same rule here.
    if(!over.asked && reason!=='logged-out')attempt.record('cut',reason);
    if(over.row!==null)f.file(`.practice/status/${account}.json`,{server,coordinatorRunId:runId,sessionAttemptId:attempt.attemptId,
        sessionCut:attempt.cut,result:'',skills:[{name:'Defence',level:80}],...over.row});
    return attempt;
}
const back=(f:Fixture,overrides={},pids:(pid:number)=>boolean=()=>false)=>assertSpecialistLogin(f.base,account,f.start+700_000,
    {FLEET_RUN_ID:runId,WORKER_RELEASE:source,SWARM_MISSION_HASH:f.token.mission,...overrides},server,(pid,marker)=>pid===process.pid&&marker===runId,pids);

test('openBot records a cut only for a session that nobody asked to end',async()=>{
    for(const [reason,settling,stopping,cut] of [['disconnected',false,false,'disconnected'],['logged-out',false,false,null],
        ['disconnected',true,false,null],['disconnected',false,true,null]] as const){
        const written:string[]=[];
        watchUnexpectedEnd({ended:Promise.resolve({reason}),lifecycle:{record:(kind:string,detail?:string)=>{written.push(`${kind} ${detail}`);return true;}}} as never,
            ()=>settling,()=>stopping,async()=>{});
        await Bun.sleep(0);
        expect(written).toEqual(cut?[`cut ${cut}`]:[]);
    }
});

test('a session that lost its connection returns with the same ticket, also after its own failed result',()=>withFixture(f=>{
    const lost=lostSession(f);
    expect(lost.cut).toBe('disconnected');
    expect(back(f)).toBe(f.tokenRef.sha256);
    expect(specialistReturnOf(account,server,f.tokenRef.sha256,{root:join(f.base,'.practice/session-lifecycle')})).toEqual({n:1,after:lost.attemptId});
    // relogLogout and finish write these events after the end. They change nothing.
    lost.record('logout','disconnected');
    lost.record('closed');
    expect(back(f)).toBe(f.tokenRef.sha256);
    f.file(`.practice/status/${account}.json`,{server,coordinatorRunId:runId,sessionAttemptId:lost.attemptId,sessionCut:'disconnected',
        result:'fail session ended: disconnected',skills:[{name:'Defence',level:80}]});
    expect(back(f)).toBe(f.tokenRef.sha256);
}));

const refused:[string,(f:Fixture)=>unknown,string][]=[
    ['a session of another ticket',f=>lostSession(f,{ticket:'c'.repeat(64)}),'another ticket'],
    ['a goal board at 99',f=>lostSession(f,{row:{skills:[{name:'Defence',level:99}]}}),'goal boards are at 99'],
    ['a goal board with no known level',f=>lostSession(f,{row:{skills:[]}}),'level of a goal board is unknown'],
    ['a stop or a finish that began before the end',f=>lostSession(f,{asked:true}),'told to stop'],
    ['a stream error',f=>lostSession(f,{reason:'error'}),'not a lost connection: ended error'],
    ['a client that closed its own socket',f=>lostSession(f,{reason:'stopped'}),'not a lost connection: ended stopped'],
    ['a worker that ended with no recorded end',f=>{const a=f.attempt();a.record('ready');},'not a lost connection: session active'],
    ['no status row of the lost session',f=>lostSession(f,{row:null}),'status row of the lost session is missing'],
    ['a status row of another session',f=>lostSession(f,{row:{sessionAttemptId:'other'}}),'status row of the lost session is missing'],
    ['a status row that does not say that it was cut',f=>lostSession(f,{row:{sessionCut:null}}),'status row of the lost session is missing'],
    ['a worker on another machine',f=>lostSession(f,{owner:{machine:'other/linux'}}),'can still run'],
    ['another session with no recorded end',f=>{const a=f.attempt();a.record('ready');lostSession(f);},'no recorded end'],
    ['a result of finished work',f=>lostSession(f,{row:{result:'ok defence=98'}}),'terminal result'],
    ['a sixth return',f=>{for(let i=0;i<=MAX_SPECIALIST_RETURNS;i++)lostSession(f);},`used its ${MAX_SPECIALIST_RETURNS} returns`],
];
for(const [what,prepare,error] of refused)test(`a return is refused after ${what}`,()=>withFixture(f=>{
    prepare(f);
    expect(()=>back(f)).toThrow(error);
}));

test('the fifth return passes and a live worker of the lost session keeps the account',()=>withFixture(f=>{
    for(let i=0;i<MAX_SPECIALIST_RETURNS;i++)lostSession(f);
    expect(back(f)).toBe(f.tokenRef.sha256);
    lostSession(f,{owner:{pid:4_000_000}});
    expect(()=>back(f,{},pid=>pid===4_000_000)).toThrow('can still run');
}));

test('a return needs every other condition of the ticket',()=>withFixture(f=>{
    lostSession(f);
    expect(()=>back(f,{FLEET_RUN_ID:'other-run'})).toThrow('mismatched');
    expect(()=>back(f,{WORKER_RELEASE:'b'.repeat(64)})).toThrow('mismatched');
    expect(()=>assertSpecialistLogin(f.base,account,f.start+900_000,{FLEET_RUN_ID:runId,WORKER_RELEASE:source,SWARM_MISSION_HASH:f.token.mission},
        server,()=>true)).toThrow('expired');
    f.jobs(false);
    expect(()=>back(f)).toThrow('mission is no longer active');
    f.jobs(true);
    f.file(`.practice/stop-${account}`,'owner pause');
    expect(()=>back(f)).toThrow('owner paused');
}));

test('the boards of NEXT_BOARDS are goals too, and an unknown board refuses the return',()=>{
    const at=(levels:Record<string,number>,next:string)=>{
        let error='';
        withFixture(f=>{
            const job={account,script,enabled:true,env:{FLEET_RUN_ID:runId,NEXT_BOARDS:next}}, mission=sha(missionSignature(job));
            f.file('swarm.json',{maxBots:17,jobs:[job]});
            f.token.mission=mission;
            f.tokenRef.sha256=f.file(specialistTokenPath(account),f.token).sha256;
            lostSession(f,{row:{skills:Object.entries(levels).map(([name,level])=>({name,level}))}});
            try{back(f);}catch(e){error=String(e);}
        });
        return error;
    };
    expect(at({Defence:99,Hitpoints:80},'hitpoints')).toBe('');
    expect(at({Defence:99,Hitpoints:99},'hitpoints')).toContain('goal boards are at 99');
    expect(at({Defence:99,Hitpoints:80},'hitpoint')).toContain('is unknown');
});
