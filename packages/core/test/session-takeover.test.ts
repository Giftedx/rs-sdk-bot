import {test,expect} from 'bun:test';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {beginSessionAttempt} from '../src/session-lifecycle';
import {liveLogoutRef} from '../src/session-admission';
const server='rs-sdk-demo.fly.dev';
const owner=(pid:number)=>({pid,coordinatorRunId:null,workerRelease:null,script:'test',role:null,participants:null});
function fixture(){
 const base=mkdtempSync(join(tmpdir(),'takeover-')),root=join(base,'.practice/session-lifecycle');
 mkdirSync(join(base,'.practice/status'),{recursive:true});
 const attempt=(name:string,pid:number)=>beginSessionAttempt({account:name,server},{root,owner:owner(pid)});
 return{base,root,attempt};
}
const dead=()=>false;

test('a died client with a gone owner stays held: no start by re-login',()=>{
 const f=fixture();f.attempt('Rod',101).record('ended','logged-out');
 const died=f.attempt('Rod',202);died.record('ready');died.record('ended','disconnected');
 expect(()=>liveLogoutRef('Rod',f.base,false,Date.now(),dead)).toThrow('not confirmed');
 const g=fixture();g.attempt('Rod',303).record('ready');
 expect(()=>liveLogoutRef('Rod',g.base,false,Date.now(),dead)).toThrow('not confirmed');
 const h=fixture();h.attempt('Rod',101).record('ended','disconnected');
 expect(()=>liveLogoutRef('Rod',h.base)).toThrow('disconnected');
});

test('a repair needs producer proof',()=>{
 const f=fixture();f.attempt('Rod',101).record('ended','disconnected');
 expect(()=>liveLogoutRef('Rod',f.base,true,Date.now(),dead)).toThrow('not confirmed');
});

test('an unrecorded newer attempt keeps the session held',()=>{
 const f=fixture();const a=f.attempt('Rod',101);a.record('ended','disconnected');
 const latest=join(f.root,'live',server,'rod','latest.json');const pointer=readFileSync(latest,'utf8');
 f.attempt('Rod',202);writeFileSync(latest,pointer);
 expect(()=>liveLogoutRef('Rod',f.base,false,Date.now(),dead)).toThrow('newer attempt');
});

test('a confirmed logout returns producer proof',()=>{
 const f=fixture();const a=f.attempt('Rod',101);a.record('ended','logged-out');
 expect(liveLogoutRef('Rod',f.base,false,Date.now(),dead)).toEqual({kind:'producer',attemptId:a.attemptId});
});

import {savedProcessAlive} from '../src/session-takeover';
import {PID_START_SLACK_MS} from '../src/proc';
test('a live process id is the saved process only when its process started before the record',()=>{
 const savedAt=1_000_000,alive=()=>true,gone=()=>false,starts=(at:number|null)=>()=>at===null?null:new Map([[77,at]]);
 // The process started before the record was written: it is the saved process.
 expect(savedProcessAlive(77,savedAt,starts(savedAt-60_000),alive)).toBe(true);
 expect(savedProcessAlive(77,savedAt,starts(savedAt+PID_START_SLACK_MS),alive)).toBe(true);
 // A later process holds the id: the saved process is gone.
 expect(savedProcessAlive(77,savedAt,starts(savedAt+PID_START_SLACK_MS+1),alive)).toBe(false);
 // A start-time read that failed, or that does not list the id, proves nothing.
 expect(savedProcessAlive(77,savedAt,starts(null),alive)).toBe(true);
 expect(savedProcessAlive(77,savedAt,()=>new Map(),alive)).toBe(true);
 // No process has the id: no start-time read is needed.
 let reads=0;
 expect(savedProcessAlive(77,savedAt,()=>{reads++;return new Map();},gone)).toBe(false);
 expect(reads).toBe(0);
});
