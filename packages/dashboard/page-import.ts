// The hosted pages follow the page of this folder. publish.ts calls followPage in each cycle. When the committed page
// files change, the page goes to main of the private repository (its scripts/import-page.ts), and from there to main of
// the public copy (its scripts/sync-public.ts, which ends with the privacy check and the tests of the copy).
// Each of the two steps has its own state in one small file. A failed step puts its clone back, and the cycle logs the
// cause. The step runs once more in the next cycle, then each hour until the page changes again.
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {writeAtomicFile} from '../core/src/atomic-file';

export type Run=(cmd:string[],cwd:string,limitMs?:number)=>Promise<{ok:boolean;out:string}>;
/** `done`: the page that went out last. `failed`, `tries`, `at`: the page that did not, how often, and when. */
type Step={done?:string;failed?:string;tries?:number;at?:number};
export type Follow={
 run:Run;
 /** The checkout that holds this folder. */
 root:string;
 /** The page files and folders, relative to `root`. */
 page:string[];
 /** The clone of the private repository, on main. */
 repo:string;
 /** The clone of the public copy, and its name on GitHub. An empty name: there is no copy. */
 copy:string;copyRepo:string;
 stateFile:string;now:number;
};
const RETRY_MS=3_600_000,CLONE_LIMIT_MS=600_000,SYNC_LIMIT_MS=300_000;
export const stepDue=(step:Step|undefined,key:string,now:number)=>
 step?.done!==key&&(step?.failed!==key||(step.tries??0)<2||now-(step.at??0)>=RETRY_MS);

/** The lines of a failed command that say why: a failed test, a refused file or an error, else its last lines. */
export function causeOf(out:string):string{
 const lines=out.split('\n').map(l=>l.trim()).filter(Boolean),told=lines.filter(l=>/^\(fail\)|error|private|by hand|conflict/i.test(l));
 return (told.length?told.slice(0,3):lines.slice(-3)).join(' | ').slice(0,300);
}

export async function followPage(o:Follow):Promise<string>{
 const must=async(cmd:string[],cwd:string,limitMs?:number)=>{const r=await o.run(cmd,cwd,limitMs);if(!r.ok)throw Error(`${cmd.slice(1,3).join(' ')}: ${causeOf(r.out)}`);return r.out;};
 const key=createHash('sha1').update(await must(['git','ls-tree','HEAD','--',...o.page],o.root)).digest('hex').slice(0,16);
 let state:{private?:Step;copy?:Step}={};
 try{state=JSON.parse(readFileSync(o.stateFile,'utf8'));}catch{/* the first run */}
 let note='';
 const step=async(name:'private'|'copy',clone:string,send:()=>Promise<void>)=>{
  if(!stepDue(state[name],key,o.now))return;
  try{await send();state[name]={done:key};note+=` page-${name}=${key}`;}
  catch(e){
   const last=state[name];
   state[name]={done:last?.done,failed:key,tries:last?.failed===key?(last.tries??0)+1:1,at:o.now};
   // Only the publisher works in these clones, so nothing but the failed step is lost.
   if(existsSync(join(clone,'.git'))){await o.run(['git','reset','-q','--hard','origin/main'],clone);await o.run(['git','clean','-fdq','--','site'],clone);}
   throw Error(`page-${name}: ${e instanceof Error?e.message:String(e)}`);
  }finally{writeAtomicFile(o.stateFile,JSON.stringify(state),{ensureDir:true});}
 };
 const commit=async(clone:string,message:string)=>{
  if((await o.run(['git','diff','--cached','--quiet'],clone)).ok)return;
  await must(['git','commit','-q','-m',message],clone);
  await must(['git','push','-q','origin','HEAD:refs/heads/main'],clone);
 };
 await step('private',o.repo,async()=>{
  // The import reads the files of the checkout, and only a committed page goes out.
  if(!(await o.run(['git','diff','--quiet','HEAD','--',...o.page],o.root)).ok)throw Error('the page has edits that are not committed');
  await must([process.execPath,'scripts/import-page.ts',join(o.root,'packages','dashboard')],o.repo);
  await must(['git','add','--','site'],o.repo);
  await commit(o.repo,`Import the page of rs-sdk-bot ${(await must(['git','rev-parse','--short','HEAD'],o.root)).trim()}`);
 });
 // The copy takes the page from the private repository, so it waits for that step.
 if(o.copyRepo&&state.private?.done===key)await step('copy',o.copy,async()=>{
  if(!existsSync(join(o.copy,'.git')))await must(['gh','repo','clone',o.copyRepo,o.copy,'--','--branch','main'],o.root,CLONE_LIMIT_MS);
  await must(['git','pull','--ff-only','-q','origin','main'],o.copy);
  // The privacy check of the sync takes the account names from the published site too.
  await must(['git','fetch','-q','origin','site'],o.repo);
  await must([process.execPath,'scripts/sync-public.ts',o.copy],o.repo,SYNC_LIMIT_MS);
  await commit(o.copy,'Take the current page');
 });
 return note;
}
