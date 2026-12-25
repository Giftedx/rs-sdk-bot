import {fresh,gateProblem} from '../core/src/launch-evidence';

export function requestEvidence(text:string,now=Date.now()){
 const historical=/^> Historical request ledger/m.test(text);
 const match=text.match(/last audited (\d{4}-\d{2}-\d{2})|checked (\d{4}-\d{2}-\d{2})/i);
 const auditedAt=match?Date.parse((match[1]??match[2])+'T00:00:00Z'):null;
 return {historical, auditedAt, current:!historical&&fresh(auditedAt,now,86400000),
  note:historical?'Historical request ledger — recorded statuses, not the current work queue':!fresh(auditedAt,now,86400000)?'Request status is undated or stale':'Dated request ledger'};
}
export function gateView(g:any,now=Date.now()){
 const problem=gateProblem(g,now,false);
 const valid=!problem;
 return {at:g?.at??null,go:valid&&g.go===true&&g.gates.every((x:any)=>x.pass===true),valid,
  state:problem?'Unavailable or expired':g.go===true?'Authorized at last check':'Not authorized',
  gates:Array.isArray(g?.gates)?g.gates.filter((x:any)=>x&&typeof x.name==='string').map((x:any)=>({...x,pass:valid&&x.pass===true,detail:problem?problem:String(x.detail??'')})):[]};
}
type StageTimes={startedAt?:string;finishedAt?:string}|null|undefined;
export type StageSpan={id:string;from:number;to:number};
/** The stages of a race run with their times. A stage without an end runs now. */
export const stageSpans=(stages:Readonly<Record<string,StageTimes>>|undefined):StageSpan[]=>
 Object.entries(stages??{}).flatMap(([id,s])=>s?.startedAt?[{id,from:Date.parse(s.startedAt),to:Date.parse(s.finishedAt??'')||Infinity}]:[]);
// The worker writes its last status some seconds after the runner notes the end of the stage.
const LAST_STATUS_MS=15_000;
/** The stage of a race run that gave a result. A result names its worker only, so its time tells the stage. */
export function stageAt(spans:readonly StageSpan[],at:number):string|undefined{
 return (spans.find(r=>r.from<=at&&at<=r.to)??spans.find(r=>r.to<at&&at-r.to<=LAST_STATUS_MS))?.id.replace(/^plan-\d+-/,'');
}
