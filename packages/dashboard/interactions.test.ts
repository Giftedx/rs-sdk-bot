import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('./operations.js',import.meta.url),'utf8');

const commandSource=source.slice(source.indexOf(' async function command('),source.indexOf(' function draftFromForm()'));
function commandHarness(rotates=true){
 const calls:any[]=[];const fetch=async(_url:string,input:any)=>{calls.push(input);return calls.length===1?Response.json({error:'Reload the local dashboard'},{status:403}):Response.json({status:'plan-requested'});};
 const command=new Function('fetch','rotates','crypto',`let meta={nonce:'old-session'},message='';const toast=()=>{};const loadMeta=async()=>{if(rotates)meta={nonce:'new-session'};};${commandSource};return command;`)(fetch,rotates,crypto);
 return{calls,command};
}
test('session renewal retries the same command identity and body exactly once',async()=>{
 const h=commandHarness();await h.command('plan');expect(h.calls).toHaveLength(2);
 expect(h.calls[0].body).toBe(h.calls[1].body);expect(h.calls[0].headers['x-atlas-control']).toBe('old-session');expect(h.calls[1].headers['x-atlas-control']).toBe('new-session');
});
test('an unrelated403 is not retried when the command session did not change',async()=>{
 const h=commandHarness(false);await expect(h.command('plan')).rejects.toThrow('Reload the local dashboard');expect(h.calls).toHaveLength(1);
});
const prepareSource=source.slice(source.indexOf(' function prepareDraft('),source.indexOf(' function enhanceRows('));
function prepare(context:any){const open:string[]=[];return new Function('context','open',`let draft={kind:'override-account',activityId:'unrelated',account:'OldWorker',durationMin:30,reason:'old intent'},sel='Selected';const tasks=()=>context.tasks||[],caps=()=>context.caps||[],draftFromForm=()=>{},save=()=>{},api={openPlugin:id=>open.push(id)};${prepareSource};prepareDraft(context.input);return draft;`)(context,open);}
test('failed defect entries prepare clear-defect and keep activity and detail',()=>{
 const result=prepare({input:{task:{id:'def-1',capability:'woodcutting_oak',goal:'defect',status:'failed',detail:'bank settlement failed'}}});
 expect(result.kind).toBe('clear-defect');expect(result.activityId).toBe('woodcutting_oak');expect(result.reason).toContain('bank settlement failed');
});
test('account and activity preparation populate Brain operator override fields cleanly',()=>{
 const account=prepare({input:{account:'NewWorker',kind:'override-account'}});expect(account.activityId).toBe('');expect(account.account).toBe('NewWorker');
 const activity=prepare({input:{capability:'woodcutting_oak'}});expect(activity.kind).toBe('override-account');expect(activity.activityId).toBe('woodcutting_oak');
});

test('the activity journal badges a public result by its ok flag, not its text',()=>{
 const code=source.slice(source.indexOf(' function activity(){'),source.indexOf(' function dispatch(){'));
 const run=new Function('S','window',`const activityFilter='live',page=x=>x,title=()=>'',E=String,safeName=String,age=()=>'1m',nf=String,button=()=>'',count=String,span=String,gained=String,outcome=r=>({ok:r.ok??/^ok/.test(r.text),what:r.text,why:'',gains:[],facts:[],rest:[]}),badge=(_c,t)=>'['+t+']';${code};return activity();`);
 const html=run({results:[{at:1,name:'A',ok:true,text:'Train Mining'},{at:2,name:'B',ok:false,text:'Train Fishing'}]},{atlasOperator:()=>false});
 expect(html).toContain('[Done]');expect(html).toContain('[Stopped]');
 expect(run({results:[{at:1,name:'A',text:'ok mode=x'}]},{})).toContain('[Done]');
});
