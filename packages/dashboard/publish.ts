// Publishes this PC's dashboard state for the hosted dashboard (the rs-fleet-command repository) and applies the
// owner's commands from it. Usage: bun packages/dashboard/publish.ts [--once] [--daemon]
// It lives in the dashboard package, a tooling root outside the worker release hash, so it never rolls the fleet.
// Env: FLEET_COMMAND_REPO  owner/name of the dashboard repository (unset: write the files only, publish nothing)
//      CYCLE_S  seconds between cycles (60)   PUBLIC_EVERY_S  least seconds between public pushes (600)
//      FLEET_COMMAND_DIR  clone folder (.practice/fleet-command)   DASH_PORT  the local dashboard's port (3100)
//      FLEET_COPY_REPO  owner/name of the public copy of the page (empty: none)
// Each cycle: make sure the local dashboard server (packages/dashboard/server.ts) runs, read its /api/state,
// /api/control and, once, /api/map; write <dir>/out/control.json and public.json (packages/dashboard/publish-relay.ts).
// With a repository: force-push control.json to its `data` branch (one commit, no history); take a changed page of this
// folder into its main branch and into the public copy (page-import.ts); copy site/ from its main
// branch plus public.json and map.bin to its `site` branch (GitHub Pages) at most every PUBLIC_EVERY_S, when that folder
// passes verifyStaticBundle, and read the Pages build of each push PAGES_CHECK_MS later (checkPages); apply the
// commands the owner committed under commands/ on main (packages/dashboard/publish-commands.ts): the local
// console's own actions replay into the dashboard's /api/control, the fleet actions go through the stop files.
import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync,rmSync,openSync,closeSync,appendFileSync,statSync} from 'node:fs';
import {syncSiteFiles} from './site-files';
import {followPage} from './page-import';
import {createHash} from 'node:crypto';
import {join,posix,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {writeAtomicFile} from '../core/src/atomic-file';
import {rotateLog} from '../core/src/log-rotate';
import {pidStartedAfter} from '../core/src/proc';
import {ensureLiveProcessPriority} from '../core/src/process-priority';
import {expandQuests} from './quest-pack';
import {startLiveStream} from './live-stream';
import {controlView,publicView,stateWarm,withSides,MAIN_ACCOUNT,pushDue,withoutClocksHashValue} from './publish-relay';
import {expectedLootPrices} from './item-prices';
import {FLEET_WORKTREE,loadOwners} from '../core/src/fleet';
import {leanBunEnv} from '../core/src/lean-bun-env';
import {reloadDue,respawnDaemon} from '../core/src/live-reload';
import {validateCommand,authorizeCommand,applyCommand,receiptPath,writeReceipt,ACTIONS,ID_RE,MAX_AGE_MS} from './publish-commands';

const root=resolve(import.meta.dir,'..','..'),prac=join(root,'.practice'),startedAt=Date.now();
let expectedDropsCache: ReturnType<typeof expectedLootPrices> | undefined;
const getExpectedDrops = () => (expectedDropsCache ??= expectedLootPrices(JSON.parse(readFileSync(join(import.meta.dir,'client-assets','npc-loot.json'),'utf8'))));
const REPO=process.env.FLEET_COMMAND_REPO??'';
const COPY_REPO=process.env.FLEET_COPY_REPO??(REPO.toLowerCase()==='giftedx/rs-fleet-command'?'Giftedx/rs-fleet-dashboard':'');
const DIR=resolve(process.env.FLEET_COMMAND_DIR??join(prac,'fleet-command'));
const CYCLE_MS=Math.max(15,Number(process.env.CYCLE_S)||60)*1000,PUBLIC_MS=Math.max(60,Number(process.env.PUBLIC_EVERY_S)||600)*1000;
const DASH=`http://127.0.0.1:${Number(process.env.DASH_PORT??3100)}`;

// The daemon writes each line to its log file itself: output inherited through a detached child's stdout can stop
// reaching the file when a watchdog pass started the daemon.
const LOG=join(prac,'dashboard-publish.log'),LOG_MAX_BYTES=2*1024*1024,LOG_DIRECT=process.env.PUBLISH_LOG_DIRECT==='1';
const log=(line:string)=>{if(LOG_DIRECT){try{appendFileSync(LOG,line+'\n');return;}catch{/* stdout below */}}console.log(line);};
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
const writeAtomic=(f:string,data:string|Uint8Array)=>writeAtomicFile(f,data,{ensureDir:true});
// A git push on a dead socket can hold for ten minutes or more, and every later publication waits behind it. A normal
// push takes about 15 s. The kill takes the whole tree: git's transport helpers hold the output pipes open.
const RUN_LIMIT_MS=120_000,CLONE_LIMIT_MS=600_000;
const killTree=(pid:number)=>{if(process.platform==='win32')Bun.spawnSync(['taskkill','/PID',String(pid),'/T','/F'],{stdout:'ignore',stderr:'ignore',windowsHide:true});else{try{process.kill(-pid,'SIGKILL');}catch{/* gone */}}};
// After a commit, a fetch or a pull, git cleans the whole clone: it drops old log entries, deletes old states and packs the
// rest. On Windows the command waits for that. A cleaning that the time limit stops leaves its lock file, and the lock stops
// each later one. So no command of the publisher starts it, and packLooseObjects packs instead. The scripts of the page call
// git too, so the setting goes to each child.
const NO_GIT_CLEANING={GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'maintenance.auto',GIT_CONFIG_VALUE_0:'false'};
export async function run(cmd:string[],cwd=root,limitMs=RUN_LIMIT_MS):Promise<{ok:boolean;out:string}>{
 // Off Windows the child leads its own process group, so one signal reaches its descendants.
 // A background publish must report an expired login without opening a credential dialog on every retry.
 const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GH_PROMPT_DISABLED:'1',...NO_GIT_CLEANING};
 const p=Bun.spawn(cmd,{cwd,env,stdout:'pipe',stderr:'pipe',windowsHide:true,detached:process.platform!=='win32'});
 let timer:ReturnType<typeof setTimeout>|undefined;
 const deadline=new Promise<null>(done=>{timer=setTimeout(()=>{killTree(p.pid);done(null);},limitMs);});
 // The race returns at the limit even if a surviving descendant still holds the pipes.
 const result=await Promise.race([Promise.all([new Response(p.stdout).text(),new Response(p.stderr).text(),p.exited]),deadline]);
 clearTimeout(timer);
 if(!result)return {ok:false,out:`${cmd.slice(0,2).join(' ')} stopped after ${Math.round(limitMs/1000)} s`};
 const [stdout,stderr,code]=result;
 return {ok:code===0,out:`${stdout}${code===0?'':stderr}`.trim()};
}
const gh=(...args:string[])=>run(['gh',...args]);
const ghJson=async(...args:string[])=>{const r=await gh(...args);if(!r.ok)throw Error(r.out.slice(0,300));return JSON.parse(r.out);};
// The pull request list comes from the local server's state (server.ts refreshPrs, one gh call pair every 5 minutes).
const ownedNames=()=>{const d=join(root,'vendor','rs-sdk','bots');return existsSync(d)?readdirSync(d,{withFileTypes:true}).filter(n=>n.isDirectory()&&/^[A-Za-z0-9]{1,12}$/.test(n.name)).map(n=>n.name):[];};

// ---------- the local dashboard: the collector ----------
async function dash(path:string,init?:RequestInit,timeoutMs=30_000){return fetch(DASH+path,{...init,signal:AbortSignal.timeout(timeoutMs)});}
const isConnectRefused=(e:unknown)=>/ECONNREFUSED|Unable to connect|connection refused/i.test(String(e instanceof Error?`${e.message} ${(e as any).code??''}`:e));
export async function ensureDashboardWith(opts:{
 probe:(timeoutMs:number)=>Promise<boolean>;
 start:()=>{pid?:number};
 sleep:(ms:number)=>Promise<unknown>;
 log:(line:string)=>void;
 waitTries?:number;
}){
 const check=async(ms:number)=>{try{return {ok:await opts.probe(ms),refused:false};}catch(e){return {ok:false,refused:isConnectRefused(e)};}};
 const first=await check(5_000);
 if(first.ok)return;
 // A busy server can miss one 5 s probe; retry once before spawning a duplicate that hits EADDRINUSE.
 if(!first.refused){
  await opts.sleep(2_000);
  if((await check(10_000)).ok)return;
 }
 const child=opts.start();
 opts.log(`PUBLISH started the local dashboard pid ${child.pid}`);
 const tries=opts.waitTries??30;
 for(let i=0;i<tries;i++){await opts.sleep(1_000);if((await check(3_000)).ok)return;}
 throw Error('the local dashboard did not answer within 30 s');
}
async function ensureDashboard(){
 return ensureDashboardWith({
  probe:async(ms)=>(await dash('/api/viewer-health',undefined,ms)).ok,
  start:()=>{
   const out=openSync(join(prac,'dashboard.out.log'),'a'),err=openSync(join(prac,'dashboard.err.log'),'a');
   const child=spawn(process.execPath,['--smol',join(root,'packages','dashboard','server.ts')],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',out,err],env:leanBunEnv(process.env)});
   closeSync(out);closeSync(err);child.unref();
   return child;
  },
  sleep:ms=>Bun.sleep(ms),
  log,
 });
}
let mapWritten=false;
function readOwners(){
 const ownersFile=[join(FLEET_WORKTREE,'fleet','owners.json'),join(root,'fleet','owners.json')].find(existsSync);
 try{return ownersFile?loadOwners(ownersFile):new Map();}catch{return new Map();}
}
let streamOwners:ReturnType<typeof readOwners>|undefined;
async function collect(){
 await ensureDashboard();
 const owners=streamOwners=readOwners();
 const state={...withSides(await (await dash('/api/state')).json(),owners)};
 const meta=await (async()=>{try{const r=await dash('/api/control',undefined,10_000);return r.ok?await r.json():null;}catch{return null;}})();
 let map:Uint8Array|null=null;
 if(!mapWritten&&state?.map?.ready){try{const r=await dash('/api/map');if(r.ok)map=new Uint8Array(await r.arrayBuffer());}catch{/* next cycle */}}
 return {state,meta,map};
}

// ---------- the dashboard repository: main (code, commands), data (control.json), site (GitHub Pages) ----------
export const STALE_INDEX_LOCK_MS = 5 * 60_000;
export function resolveGitDir(repoDir:string):string|null{
 const dotGit=join(repoDir,'.git');
 if(!existsSync(dotGit))return null;
 try{
  const st=statSync(dotGit);
  if(st.isDirectory())return dotGit;
  const text=readFileSync(dotGit,'utf8');
  const m=/^gitdir:\s*(.+)$/mi.exec(text);
  return m?resolve(repoDir,m[1]!.trim()):null;
 }catch{return null;}
}
function defaultIsGitProcessRunning():boolean{
 try{
  if(process.platform==='win32'){
   const r=Bun.spawnSync(['tasklist','/FI','IMAGENAME eq git.exe','/FO','CSV','/NH'],{stdout:'pipe',stderr:'ignore',windowsHide:true,timeout:5_000});
   if(r.exitCode!==0)return true;
   return /git\.exe/i.test(r.stdout.toString());
  }
  const r=Bun.spawnSync(['pgrep','-x','git'],{stdout:'ignore',stderr:'ignore',timeout:5_000});
  return r.exitCode===0;
 }catch{return true;}
}
export function clearStaleGitIndexLock(
 repoDir:string,
 opts?:{now?:number;maxAgeMs?:number;isGitRunning?:()=>boolean;log?:(line:string)=>void},
):boolean{
 const gitDir=resolveGitDir(repoDir);
 if(!gitDir)return false;
 const lockPath=join(gitDir,'index.lock');
 let st;
 try{st=statSync(lockPath);}catch{return false;}
 const now=opts?.now??Date.now();
 const maxAgeMs=opts?.maxAgeMs??STALE_INDEX_LOCK_MS;
 const ageMs=now-st.mtimeMs;
 if(st.size>0&&ageMs<maxAgeMs)return false;
 if((opts?.isGitRunning??defaultIsGitProcessRunning)())return false;
 try{rmSync(lockPath,{force:true});}catch{return false;}
 (opts?.log??log)(`PUBLISH removed stale git index.lock (${lockPath}, size=${st.size}, ageMs=${Math.round(Math.max(0,ageMs))})`);
 return true;
}
const git=(cwd:string,...args:string[])=>run(['git',...args],cwd);

// `git maintenance run` ends with exit code 0 and packs nothing while this empty file exists. A run that was killed leaves
// the file. Windows refuses to delete it while a live run holds it open.
export const MAINTENANCE_LOCK_MS=3600_000;
export function clearDeadMaintenanceLock(repoDir:string,opts?:{now?:number;maxAgeMs?:number;log?:(line:string)=>void}):boolean{
 const gitDir=resolveGitDir(repoDir);
 if(!gitDir)return true;
 const lockPath=join(gitDir,'objects','maintenance.lock');
 const st=statSync(lockPath,{throwIfNoEntry:false});
 if(!st)return true;
 const ageMs=Math.max(0,(opts?.now??Date.now())-st.mtimeMs);
 if(ageMs<(opts?.maxAgeMs??MAINTENANCE_LOCK_MS))return false;
 try{rmSync(lockPath,{force:true});}catch{return false;}
 (opts?.log??log)(`PUBLISH removed a dead git maintenance.lock (${lockPath}, ageMs=${Math.round(ageMs)})`);
 return true;
}

// Each amended private snapshot leaves loose objects in the shared clone. One call drops the loose copies of packed objects
// and packs one batch, with no history expiry. The batch ends well inside the limit on a loaded PC.
// Returns why nothing was packed: `blocked` by a lock, or `stopped` by an error or the limit. An empty text is success.
export const PACK_BATCH=256,PACK_LIMIT_MS=30_000;
export async function packLooseObjects(main:string,limitMs=PACK_LIMIT_MS,start=run):Promise<''|'blocked'|'stopped'>{
 if(!clearDeadMaintenanceLock(main))return 'blocked';
 const pack=await start(['git','-c',`maintenance.loose-objects.auto=${PACK_BATCH}`,'-c',`maintenance.loose-objects.batchSize=${PACK_BATCH}`,
  '-c','pack.threads=1','maintenance','run','--no-detach','--auto','--task=loose-objects'],main,limitMs);
 if(pack.ok)return '';
 // The run is dead now, and so is its lock. Windows needs a moment to close the file.
 for(let i=0;i<4&&!clearDeadMaintenanceLock(main,{maxAgeMs:0,log:()=>{}});i++)await Bun.sleep(500);
 return 'stopped';
}
async function ensureClone(){
 const main=join(DIR,'repo');
 if(!existsSync(join(main,'.git'))){mkdirSync(DIR,{recursive:true});const c=await run(['gh','repo','clone',REPO,main,'--','--branch','main'],root,CLONE_LIMIT_MS);if(!c.ok)throw Error(`clone: ${c.out}`);}
 for(const branch of ['data','site']){
  const dir=join(DIR,branch);if(existsSync(join(dir,'.git')))continue;
  const remote=(await git(main,'ls-remote','--exit-code','--heads','origin',branch)).ok;
  if(remote)await run(['git','fetch','-q','origin',branch],main,CLONE_LIMIT_MS);
  const add=await (remote?git(main,'worktree','add','-B',branch,dir,`origin/${branch}`):git(main,'worktree','add','--orphan','-b',branch,dir));
  if(!add.ok)throw Error(`worktree ${branch}: ${add.out}`);
 }
 return main;
}
export async function isRepoPrivate(repo:string,api:Api=gh):Promise<boolean>{
 if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))return false;
 try{
  const r=await api('api',`repos/${repo}`);
  if(!r.ok)return false;
  const parsed=JSON.parse(r.out) as {private?:unknown};
  return parsed?.private===true;
 }catch{
  return false;
 }
}
// Keep the private control branch at one commit so old control snapshots leave its history.
export async function pushSingleCommit(dir:string,branch:string,message:string,opts?:{repo?:string;api?:Api}):Promise<string>{
 if(branch==='data'){
  if(!opts?.repo||!(await isRepoPrivate(opts.repo,opts.api??gh))){
   throw Error(`refusing to push private control branch "${branch}" without verified private repository metadata`);
  }
 }
 clearStaleGitIndexLock(dir);
 await git(dir,'add','-A');
 const hasHead=(await git(dir,'rev-parse','--verify','HEAD')).ok;
 if(hasHead&&(await git(dir,'diff','--cached','--quiet')).ok)return 'unchanged';
 const c=await (hasHead?git(dir,'commit','--amend','--date=now','-q','-m',message):git(dir,'commit','-q','-m',message));
 if(!c.ok)throw Error(`commit ${branch}: ${c.out}`);
 const p=await git(dir,'push','--force','-q','origin',`HEAD:refs/heads/${branch}`);
 if(!p.ok)throw Error(`push ${branch}: ${p.out}`);
 return 'pushed';
}
// Keep the published tree as the parent so Git can leave its assets out of the next push.
// Use the remote tip as the parent even after a manual Pages deploy or a failed local push.
export async function pushPublicCommit(dir:string):Promise<string>{
 clearStaleGitIndexLock(dir);
 const ref='refs/heads/site';
 const checked=async(...args:string[])=>{
  const result=await git(dir,...args);
  if(!result.ok)throw Error(`site git ${args[0]}: ${result.out}`);
  return result.out;
 };
 let parent=(await checked('ls-remote','--refs','origin',ref)).split(/\s+/)[0]!;
 let parentTree='';
 if(parent){
  const treeCheck=await git(dir,'rev-parse','--verify','-q',parent+'^{tree}');
  if(treeCheck.ok)parentTree=treeCheck.out;
  else{
   await checked('fetch','--no-tags','origin',ref);
   parent=await checked('rev-parse','--verify','FETCH_HEAD');
   parentTree=await checked('rev-parse',parent+'^{tree}');
  }
 }
 await checked('add','-A');
 const tree=await checked('write-tree');
 if(parent&&tree===parentTree){
  await checked('update-ref','HEAD',parent);
  return 'unchanged';
 }
 const parents=parent?['-p',parent]:[];
 const commit=await checked('commit-tree',tree,...parents,'-m','fleet public state');
 await checked('push','-q','origin',`${commit}:${ref}`);
 await checked('update-ref','HEAD',commit);
 return 'pushed';
}
async function pullMain(main:string){clearStaleGitIndexLock(main);const r=await git(main,'pull','--ff-only','-q','origin','main');if(!r.ok)log(`PUBLISH pull main: ${r.out.slice(0,160)}`);}

// ---------- commands: files under commands/ on main; the GitHub API names the login that committed each ----------
const COMMAND_FILE=/^[a-f0-9-]{36}\.json$/;
async function pollCommands(now:number,_nonce:string|null):Promise<number>{
 // Command files arrive with the pull of main, so the API (one rate limit shared with the signed-in page) is asked only
 // when the clone holds one. An empty commands/ folder is not in Git: most cycles ask nothing.
 const pulled=join(DIR,'repo','commands');
 if(!existsSync(pulled)||!readdirSync(pulled).some(n=>COMMAND_FILE.test(n)))return 0;
 let list:any[];
 try{list=await ghJson('api',`repos/${REPO}/contents/commands?ref=main`);}catch(e){if(!/404|Not Found/.test(String(e)))log(`PUBLISH commands list: ${String(e).slice(0,160)}`);return 0;}
 if(!Array.isArray(list))return 0;
 let applied=0;const owned=ownedNames(),owner=REPO.split('/')[0]!;
 for(const entry of list){
  if(entry?.type!=='file'||!COMMAND_FILE.test(String(entry.name)))continue;
  const path=`commands/${entry.name}`;
  let outcome:{status:string;note:string|null};
  // A read that fails is not the command's fault: the file stays for the next cycle, and its age limit ends the retries.
  let file:any,commits:any;
  try{file=await ghJson('api',`repos/${REPO}/contents/${path}?ref=main`);commits=await ghJson('api',`repos/${REPO}/commits?path=${path}&sha=main&per_page=1`);}
  catch(e){log(`PUBLISH command ${entry.name} not read: ${String(e instanceof Error?e.message:e).slice(0,160)}`);continue;}
  let accepted:{id:string;action:string;account:string|null;at:number;login:string|null}|null=null,raw:any=null;
  try{
   raw=JSON.parse(Buffer.from(String(file.content??''),'base64').toString('utf8'));
   if(typeof raw?.id!=='string'||!ID_RE.test(raw.id)||raw.id!==entry.name.slice(0,-5))throw Error('file name and command id differ');
   if(typeof raw.at!=='number')throw Error('command carries no time');
   const login:string|null=commits?.[0]?.committer?.login??commits?.[0]?.author?.login??null;
   // The commit time is GitHub's clock; the time in the file is the phone's clock, which can be wrong.
   const committedAt=Date.parse(commits?.[0]?.commit?.committer?.date??'');
   if(existsSync(receiptPath(root,raw.id)))outcome={status:'already-applied',note:null};
   else{
    if(!(ACTIONS as readonly string[]).includes(raw.action))throw Error(`unknown action ${String(raw.action).slice(0,40)}`);
    const cmd=validateCommand(raw);
    const gate=authorizeCommand({...cmd,at:Number.isFinite(committedAt)?committedAt:cmd.at} as any,{via:'github-commit',login},{owner,now:Date.now(),owned,main:MAIN_ACCOUNT,applied:id=>existsSync(receiptPath(root,id)),maxAgeMs:MAX_AGE_MS});
    accepted={id:raw.id,action:raw.action,account:cmd.account??null,at:raw.at,login};
    if(!gate.ok)outcome={status:'refused',note:gate.reason};
    else outcome=await applyCommand(cmd,{root,now});
    if(!existsSync(receiptPath(root,raw.id)))writeReceipt(root,{id:raw.id,action:raw.action,account:cmd.account??null,at:now,requestedAt:raw.at,by:login,status:outcome.status,note:outcome.note,source:'remote'});
    applied++;log(`PUBLISH command ${raw.action} ${cmd.account??''} by ${login}: ${outcome.status}${outcome.note?' ('+outcome.note+')':''}`);
   }
  }catch(e){
   outcome={status:accepted?'failed':'invalid',note:String(e instanceof Error?e.message:e).slice(0,160)};log(`PUBLISH command ${entry.name} ${outcome.status}: ${outcome.note}`);
   // A valid command that failed while it ran still gets its answer on the page. So does a refused one whose file names
   // its own id (an action this PC does not know, a bad field): the page shows why instead of waiting 30 minutes.
   const named=!accepted&&typeof raw?.id==='string'&&ID_RE.test(raw.id)&&raw.id===entry.name.slice(0,-5)?raw:null;
   const answer=accepted??(named?{id:named.id,action:String(named.action??'unknown').slice(0,40),account:typeof named.account==='string'?named.account:null,at:typeof named.at==='number'?named.at:now,login:null}:null);
   if(answer&&!existsSync(receiptPath(root,answer.id)))try{writeReceipt(root,{id:answer.id,action:answer.action,account:answer.account,at:now,requestedAt:answer.at,by:answer.login,status:outcome.status,note:outcome.note,source:'remote'});}catch{/* the log line stands */}
  }
  // Remove the command file whatever happened: the receipt in control.json is the answer.
  const del=await gh('api','-X','DELETE',`repos/${REPO}/contents/${path}`,'-f',`message=fleet command ${entry.name.slice(0,8)}: ${outcome.status}`,'-f',`sha=${file.sha??entry.sha}`,'-f','branch=main');
  if(!del.ok)log(`PUBLISH command delete ${entry.name}: ${del.out.slice(0,160)}`);
 }
 return applied;
}

// The time of the last site push stays on disk, so a publisher that starts again waits out the period of that push.
const SITE_PUSH_FILE=join(DIR,'site-push-at');
export function sitePushAt(file:string,now=Date.now()):number{
 try{const at=Number(readFileSync(file,'utf8'));return at>0&&at<=now?at:0;}catch{return 0;}
}
let lastSitePush=sitePushAt(SITE_PUSH_FILE),lastPublic:{stable:string;at:number}|null=null,lastControl:{stable:string;at:number}|null=null,coldSince=0,skew=0;
let pagesWatch:PagesWatch|null=null;
export type BundleAudit={ok:boolean;checkedFiles:number;checkedAssets:number;missing:string[]};
const STATIC_TEXT_EXT=/\.(html|css|js)$/i;
const ASSET_PREFIX_PLACEHOLDERS=new Set(['rl-','skill-','spell-','prayer-']);
/** The files that scripts/import-page.ts of the hosted repositories copies out of this folder, with client-assets/. */
export const IMPORT_PAGE_FILES=['index.html','xp-tracker.js','client-shell.js','client-shell.css','client-viewer.css','map-shell.js','map-shell.css','operations.js','operations.css','race.js','race.css','items.json','RUNELITE-LICENSE.txt'];

export function verifyStaticBundle(
 dir:string,
 options:{allowDevFiles?:boolean;verifyImportContract?:boolean;allowWebpImages?:boolean}={}
):BundleAudit{
 const missing:string[]=[],assets=new Set<string>();
 const existCache=new Map<string,boolean>();
 const hasFile=(rel:string)=>{
  let ok=existCache.get(rel);
  if(ok===undefined){ok=existsSync(join(dir,rel));existCache.set(rel,ok);}
  return ok;
 };
 let checkedFiles=0;
 // A link that starts with / names a file from the site root (the local server serves the page there). Any other link
 // is relative to `base`: the folder of an HTML or CSS file, or for a script the folder of the page that loads it.
 const checkFile=(rel:string,source:string,base='')=>{
  const link=rel.split(/[?#]/)[0]!;
  if(!link||link.startsWith('http://')||link.startsWith('https://'))return;
  const clean=link.startsWith('/')?link.replace(/^\/+/,''):posix.normalize(base?`${base}/${link}`:link);
  if(clean.startsWith('../')){missing.push(`${source} -> ${link} (outside the site)`);return;}
  const tail=clean.split('/').pop()||'';
  if(ASSET_PREFIX_PLACEHOLDERS.has(tail)||clean.endsWith('item-sources.json.'))return;
  const webpClean=options.allowWebpImages&&/\.png$/i.test(clean)?clean.replace(/\.png$/i,'.webp'):null;
  const hasPng=hasFile(clean),hasWebp=webpClean!=null&&hasFile(webpClean);
  if(!hasPng&&!hasWebp)missing.push(`${source} -> ${clean}`);
  assets.add(webpClean&&!hasPng&&hasWebp?webpClean:clean);
 };
 const walk=(sub:string)=>{
  const full=join(dir,sub);
  if(!existsSync(full))return;
  for(const ent of readdirSync(full,{withFileTypes:true})){
   const rel=sub?`${sub}/${ent.name}`:ent.name;
   if(ent.isDirectory()){if(ent.name!=='.git'&&ent.name!=='map-squares'&&ent.name!=='tools')walk(rel);continue;}
   if(!STATIC_TEXT_EXT.test(ent.name))continue;
   checkedFiles++;
   const text=readFileSync(join(dir,rel),'utf8');
   let base=sub;
   if(/\.js$/i.test(ent.name))while(base&&!hasFile(`${base}/index.html`))base=posix.dirname(base)==='.'?'':posix.dirname(base);
   for(const m of text.matchAll(/['"(](\/?)client-assets\/([a-zA-Z0-9_.-]+)/g)){
    const tail=m[2]!;
    if(!ASSET_PREFIX_PLACEHOLDERS.has(tail)&&!tail.endsWith('.'))checkFile(`${m[1]}client-assets/${tail}`,rel,base);
   }
   const linkRe=options.allowWebpImages||options.verifyImportContract
    ?/(?:href|src)=["'](\/?[a-zA-Z0-9_.-]+\.(?:css|js|png|webp|json))(?:\?[^"']*)?["']/g
    :/(?:href|src)=["'](\/[a-zA-Z0-9_.-]+\.(?:css|js|png|json))(?:\?[^"']*)?["']/g;
   for(const m of text.matchAll(linkRe))checkFile(m[1]!,rel,base);
   const urlRe=options.allowWebpImages||options.verifyImportContract
    ?/url\(["']?(\/?[a-zA-Z0-9_.-]+\.(?:png|webp|ttf|css))(?:\?[^"']*)?["']?\)/g
    :/url\(["']?(\/[a-zA-Z0-9_.-]+\.(?:png|ttf|css))(?:\?[^"']*)?["']?\)/g;
   for(const m of text.matchAll(urlRe))checkFile(m[1]!,rel,base);
  }
 };
 walk('');
 if(options.verifyImportContract){
  for(const req of IMPORT_PAGE_FILES)if(!existsSync(join(dir,req)))missing.push(`import-contract -> ${req}`);
  const hasItemsSprite=existsSync(join(dir,'items.png'))||(options.allowWebpImages&&existsSync(join(dir,'items.webp')));
  if(!hasItemsSprite)missing.push('import-contract -> items.png');
  if(!existsSync(join(dir,'client-assets')))missing.push('import-contract -> client-assets');
  // A hosted site (it holds shim.js) reads its data through shim.js, with config.js before it (import-page.ts puts both
  // first). A page without either tag shows no data, so the folder does not go out. The source page has no shim.
  if(existsSync(join(dir,'shim.js'))){
   const page=existsSync(join(dir,'index.html'))?readFileSync(join(dir,'index.html'),'utf8'):'';
   for(const f of ['config.js','shim.js'])if(!page.includes('<script src="'+f))missing.push(`import-contract -> index.html loads ${f}`);
  }
 }
 if(existsSync(join(dir,'client-shell.js'))){
  const shell=readFileSync(join(dir,'client-shell.js'),'utf8');
  if(options.verifyImportContract){
   // The import (rs-fleet-command scripts/import-page.ts connectViewerControls) needs the source handler once, and
   // turns it into gameKeys, which it binds to the page and to the 3D viewer frame. A site folder holds that result.
   const count=(s:string)=>shell.split(s).length-1;
   if(count("  window.addEventListener('keydown',e=>{")===0&&count('  const gameKeys=e=>{')>0){
    const bound=count('  const gameKeys=e=>{')===1&&count("  window.addEventListener('keydown',gameKeys,true);")===1
     &&count("gameFrame.contentWindow.addEventListener('keydown',gameKeys,true);")===1&&(shell.match(/\n  window\.atlasClient=/g)||[]).length===1;
    if(!bound)missing.push('contract:connectViewerControls-imported');
   }else{
    if(count("  window.addEventListener('keydown',e=>{")!==1)missing.push('contract:connectViewerControls-keydown-start');
    if((shell.match(/  \},true\);\r?\n  window\.atlasClient=/g)||[]).length!==1)missing.push('contract:connectViewerControls-keydown-end');
   }
  }
  if(existsSync(join(dir,'client-assets/spellbook.json'))){
   const sb=JSON.parse(readFileSync(join(dir,'client-assets/spellbook.json'),'utf8'));
   const utilMatch=shell.match(/const util=\[([\s\S]*?)\]\.map\(/);
   const util:string[]=utilMatch?[...utilMatch[1]!.matchAll(/\[\s*(['"])([^'"\\\r\n]+)\1\s*,\s*\d+\s*,/g)].map(m=>m[2]!):[];
   const slug=(n:string)=>n.toLowerCase().replace(/\blvl-(\d+)\b/g,'level-$1').replace(/\bjewelry\b/g,'jewellery').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
   const spriteOnly=new Set(['charge-air-orb','fire-wave','vulnerability','enfeeble','stun']);
   for(const sp of [...(sb.combat||[]).map((x:any)=>x[0]),...util,...(sb.spells||[]).map((x:any)=>x[0])]){
    const s=slug(sp);
    if(spriteOnly.has(s)){checkFile('client-assets/magicon.png','spell:'+sp);checkFile('client-assets/magicoff.png','spell:'+sp);}
    else if(s==='entangle'){checkFile('client-assets/magicon2.png','spell:'+sp);checkFile('client-assets/magicoff2.png','spell:'+sp);}
    else checkFile(`client-assets/spell-${s}.png`,'spell:'+sp);
   }
  }
 }
 return {ok:missing.length===0,checkedFiles,checkedAssets:assets.size,missing:[...new Set(missing)]};
}

// The hash of the page files in a site folder (null when it holds none): it changes when, and only when, the page does.
const PAGE_HASH_FILES=['index.html','shim.js','config.js','client-shell.js','client-shell.css','client-viewer.css','map-shell.js','map-shell.css','operations.js','operations.css','xp-tracker.js','race.js','race.css','runelite-chrome.css'];
let deployedPage:string|null|undefined;
export function pageHash(dir:string):string|null{
 const h=createHash('sha1');let any=false;
 for(const f of PAGE_HASH_FILES){try{h.update(f+'\0');h.update(readFileSync(join(dir,f)));any=true;}catch{/* not in this site */}}
 return any?h.digest('hex').slice(0,16):null;
}

// The 3D viewer reads api/our-names beside the page for the gold nameplates of our accounts. export-viewer.ts writes that
// file at a viewer import only, so each site push writes it again from the local server's /api/our-names (every live
// account on this PC and every account another side publishes): an account made after the import still gets its
// nameplate. Null keeps the imported file: no list, an empty one, or a list that is not names.
export function ourNamesFile(names:unknown):string|null{
 if(!Array.isArray(names))return null;
 const keep=[...new Set(names.filter((n):n is string=>typeof n==='string'&&/^[A-Za-z0-9 _-]{1,12}$/.test(n)))].sort();
 return keep.length?JSON.stringify(keep):null;
}

// The site folder goes out only when its page links resolve and the import contract holds. A refused folder stays
// unpushed: the live page keeps the last good push.
export async function pushAuditedSite(site:string,push:(dir:string)=>Promise<string>=pushPublicCommit):Promise<{result:string;audit:BundleAudit}>{
 let audit:BundleAudit;
 try{audit=verifyStaticBundle(site,{verifyImportContract:true,allowWebpImages:true});}
 catch(e){audit={ok:false,checkedFiles:0,checkedAssets:0,missing:[`audit error: ${String(e instanceof Error?e.message:e).slice(0,120)}`]};}
 if(!audit.ok)return {result:`audit-failed (${audit.missing.slice(0,3).join(', ')})`,audit};
 return {result:await push(site),audit};
}

// GitHub Pages deploys the site branch with a build that takes 20 to 50 s, and a build can fail or hang at `building`
// (the live page then stays one push behind). One read of the latest build, PAGES_CHECK_MS after a push, tells. A push
// made before that read joins it and leaves its deadline, so pushes more often than PAGES_CHECK_MS cannot put the read
// off. An errored, hung or missing build gets one rebuild request and one more read. The publisher and the signed-in
// page share one API rate limit, so a push whose page builds costs at most one call.
export const PAGES_CHECK_MS=180_000;
export type PagesWatch={pushes:{commit:string;at:number;publicHash?:string}[];dueAt:number;rebuilt:boolean};
export function watchPush(watch:PagesWatch|null,commit:string,now:number,publicHash?:string):PagesWatch{
 const push={commit,at:now,...(publicHash?{publicHash}:{})};
 return watch?{...watch,pushes:[...watch.pushes,push]}:{pushes:[push],dueAt:now+PAGES_CHECK_MS,rebuilt:false};
}
// What the clock of this PC is short of the clock of the server that serves the page, in ms, or null without an answer.
// A Date header holds whole seconds, so its time counts as the middle of that second.
const askHead=(url:string)=>fetch(url,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(5000)});
export async function serverSkew(repo:string,ask:(url:string)=>Promise<Response>=askHead,clock=Date.now):Promise<number|null>{
 const [owner='',name='']=repo.split('/'),asked=clock();
 try{
  const at=Date.parse((await ask(`https://${owner.toLowerCase()}.github.io/${name}/`)).headers.get('date')??'');
  return Number.isFinite(at)?Math.round(at+500-(asked+clock())/2):null;
 }catch{return null;}
}
type Api=(...args:string[])=>Promise<{ok:boolean;out:string}>;
const readPublished=(commit:string)=>fetch('https://ha.ggis.xyz/runelite/public.json?verify='+encodeURIComponent(commit),{redirect:'error',signal:AbortSignal.timeout(6000)});
export async function checkPages(watch:PagesWatch|null,now:number,api:Api,repo:string,readSite=readPublished):Promise<{watch:PagesWatch|null;note:string}>{
 if(!watch||now<watch.dueAt)return {watch,note:''};
 const read=await api('api',`repos/${repo}/pages/builds/latest`);
 let build:{status?:string;commit?:string;error?:{message?:string|null}|null}|null=null;
 if(read.ok)try{build=JSON.parse(read.out);}catch{/* reported below */}
 if(!build)return {watch:null,note:` pages=unread (${read.out.slice(0,120)})`};
 // A push younger than PAGES_CHECK_MS may still be waiting for its build. The page is sound when the build is of one
 // of these pushes, every later push is young, and a running build belongs to a young push.
 const young=(p:{at:number}|undefined)=>!p||now-p.at<PAGES_CHECK_MS;
 const i=watch.pushes.findIndex(p=>p.commit===build!.commit),later=watch.pushes[i+1];
 const state=build.status==='errored'?'errored'
  :build.status==='built'?(i>=0&&young(later)?'built':'behind')
  :i>=0&&young(watch.pushes[i])?'building':'stuck';
 if(state==='built'||state==='building')return {watch:null,note:` pages=${state}${watch.rebuilt?' after rebuild':''}`};
 // The build API can report a failure after the latest snapshot reaches the public URL.
 const latest=watch.pushes.at(-1);
 if(latest?.publicHash){
  try{
   const res=await readSite(latest.commit);
   if(res.ok&&createHash('sha256').update(new Uint8Array(await res.arrayBuffer())).digest('hex')===latest.publicHash)
    return {watch:null,note:' pages=verified'};
  }catch{/* Keep the bounded rebuild when the site cannot confirm the push. */}
 }
 const reason=build.error?.message?` (${String(build.error.message).slice(0,120)})`:'';
 if(watch.rebuilt)return {watch:null,note:` pages=${state}${reason} rebuild=spent`};
 const rebuild=await api('api','-X','POST',`repos/${repo}/pages/builds`);
 if(!rebuild.ok)return {watch:null,note:` pages=${state}${reason} rebuild=refused (${rebuild.out.slice(0,120)})`};
 return {watch:{...watch,dueAt:now+PAGES_CHECK_MS,rebuilt:true},note:` pages=${state}${reason} rebuild=requested`};
}

// True when the hosted page's index.html holds the expandQuests function of the packed quest state (quest-pack.ts).
export function hostedPageExpandsQuests(main:string):boolean{
 try{return readFileSync(join(main,'site','index.html'),'utf8').includes('function expandQuests(');}catch{return false;}
}

/** Runs the parts of a cycle and joins their notes. A part that fails does not hold back the next one: `fault` has the
 *  cause of each, for the caller to throw at the end. */
export async function eachPart(parts:Record<string,()=>Promise<string>>):Promise<{note:string;fault:string}>{
 let note='';const faults:string[]=[];
 for(const [name,part] of Object.entries(parts))
  try{note+=await part();}
  catch(e){note+=` ${name}=failed`;faults.push(`${name}: ${e instanceof Error?e.message:String(e)}`);}
 return {note,fault:faults.join('; ')};
}

async function sendControl(state:any,meta:any,now:number):Promise<string>{
 const view:any=controlView(state,meta),control=JSON.stringify(view),size=` control=${Math.round(control.length/1024)}K`;
 writeAtomic(join(DIR,'out','control.json'),control);
 if(!REPO)return size;
 const stable=withoutClocksHashValue(view);
 if(!pushDue(control,lastControl,now,stable))return ' data=unchanged'+size;
 writeAtomic(join(DIR,'data','control.json'),control);
 // This push asks GitHub first whether the repository is private.
 const result=await pushSingleCommit(join(DIR,'data'),'data','fleet control state',{repo:REPO});
 lastControl={stable,at:now};
 return ` data=${result}`+size;
}

async function cycle(){
 const now=Date.now();
 let {state,meta,map}=await collect();
 let note=`bots=${state.bots?.length??0} tasks=${state.coordination?.tasks?.length??0}`;
 if(map){writeAtomic(join(DIR,'out','map.bin'),map);mapWritten=true;note+=' map=written';}
 if(REPO){
  const main=await ensureClone();await pullMain(main);
  const applied=await pollCommands(now,meta?.nonce??null);
  if(applied){({state,meta}=await collect());note+=` commands=${applied}`;}
 }
 // The hosted page lives in the dashboard repository (main/site), deployed apart from this publisher. Packed quests go out
 // only when that page can expand them; otherwise the data keeps the old quest shape, so an old page never shows empty quests.
 if(!(REPO&&hostedPageExpandsQuests(join(DIR,'repo'))))state=expandQuests(state),delete state.questList;
 // A hosted tab reloads when pageVersion changes. The local server's value is the mtime of this PC's page files, which
 // change at every checkout update; the hosted tab runs the page deployed on the site branch, so that page's hash goes out.
 if(REPO){deployedPage??=pageHash(join(DIR,'site'));state={...state,pageVersion:deployedPage};}
 // One after the other, so that both multi-MB views are not pinned together.
 const sent=await eachPart({data:()=>sendControl(state,meta,now),page:()=>takePage(now),site:()=>sendPublic(state,now)});
 log(`PUBLISH ${sent.fault?'part':'ok'} ${new Date(now).toISOString()} ${note}${sent.note}`);
 if(sent.fault)throw Error(sent.fault);
}

const takePage=async(now:number)=>REPO?followPage({run,root,page:[...IMPORT_PAGE_FILES,'client-assets'].map(f=>'packages/dashboard/'+f),
 repo:join(DIR,'repo'),copy:join(DIR,'copy'),copyRepo:COPY_REPO,stateFile:join(DIR,'page-import.json'),now}):'';

async function sendPublic(state:any,now:number):Promise<string>{
 let note='';
 Bun.gc(true);
 // Only a file that is pushed needs the clock of the server. Without an answer the last measure stays.
 if(REPO&&now-lastSitePush>=PUBLIC_MS){skew=await serverSkew(REPO)??skew;if(Math.abs(skew)>=2000)note+=` pc-clock=${(-skew/1000).toFixed(1)}s`;}
 // The public view refuses a state that still names the main account.
 let pubObj:any=null,pub:string|null=null,pubError:unknown=null;
 try{pubObj=publicView(state,getExpectedDrops(),skew);pub=JSON.stringify(pubObj);}catch(e){pubError=e;}
 const pubLen=pub?.length??0;
 if(pub!==null)writeAtomic(join(DIR,'out','public.json'),pub);
 if(REPO){
  const main=join(DIR,'repo');
  const pages=await checkPages(pagesWatch,now,gh,REPO);pagesWatch=pages.watch;note+=pages.note;
  // A server that has just started has no market prices or board tops yet; that thin file would stay live for a
  // whole push period, so the push waits for a warm state, at most three periods from the first cold cycle.
  const warm=stateWarm(state);if(warm)coldSince=0;else if(!coldSince)coldSince=now;
  const eligible=pub!==null&&now-lastSitePush>=PUBLIC_MS&&(warm||now-coldSince>=3*PUBLIC_MS);
  const pubStable=eligible?withoutClocksHashValue(pubObj):undefined;
  if(eligible&&pub!==null&&pushDue(pub,lastPublic,now,pubStable)){
   const site=join(DIR,'site');
   const source=join(main,'site'),page=pageHash(source);
   if(!page)throw Error('No dashboard page in the publisher checkout');
   if(page!==pubObj.pageVersion){pubObj.pageVersion=page;pub=JSON.stringify(pubObj);}
   const generated=new Map([['public.json',Buffer.from(pub)],['.nojekyll',Buffer.alloc(0)]]);
   if(existsSync(join(DIR,'out','map.bin')))generated.set('map.bin',readFileSync(join(DIR,'out','map.bin')));
   const names=ourNamesFile(await dash('/api/our-names',undefined,10_000).then(r=>r.ok?r.json():null).catch(()=>null));
   if(names)generated.set('api/our-names',Buffer.from(names));
   const sync=syncSiteFiles(source,site,generated);
   note+=` written=${sync.written} removed=${sync.removed}`;
   const {result}=await pushAuditedSite(site);note+=` site=${result}`;lastSitePush=now;writeAtomic(SITE_PUSH_FILE,String(now));
   if(result==='pushed'||result==='unchanged'){lastPublic={stable:withoutClocksHashValue(pubObj),at:now};deployedPage=page;}
   if(result==='pushed'){
    const head=await git(site,'rev-parse','HEAD');
    const publicHash=REPO.toLowerCase()==='giftedx/rs-fleet-command'?createHash('sha256').update(pub).digest('hex'):undefined;
    if(head.ok)pagesWatch=watchPush(pagesWatch,head.out,now,publicHash);
    const packing=await packLooseObjects(main);
    if(packing)note+=` packing=${packing}`;
   }
  }
 }
 if(pubError!==null)throw pubError;
 return `${note} public=${Math.round(pubLen/1024)}K`;
}

if(import.meta.main){
 const lock=join(prac,'dashboard-publish.lock');
 if(process.argv.includes('--daemon')){
  rotateLog(LOG,LOG_MAX_BYTES);
  const out=openSync(LOG,'a');
  const child=spawn(process.execPath,['--smol',join(root,'packages','dashboard','publish.ts')],{cwd:root,detached:true,windowsHide:true,stdio:['ignore',out,out],env:leanBunEnv({...process.env,PUBLISH_LOG_DIRECT:'1'})});
  closeSync(out);child.unref();console.log(`PUBLISH started pid ${child.pid} (log .practice/dashboard-publish.log)`);process.exit(0);
 }
 ensureLiveProcessPriority(log);
 if(existsSync(lock)){const pid=Number(readFileSync(lock,'utf8'));if(pid>0&&pid!==process.pid&&alive(pid)&&!pidStartedAfter(pid,statSync(lock).mtimeMs)){log(`PUBLISH already running pid ${pid}`);process.exit(0);}}
 mkdirSync(prac,{recursive:true});writeFileSync(lock,String(process.pid));
 const release=()=>{try{if(readFileSync(lock,'utf8')===String(process.pid))rmSync(lock);}catch{/* gone */}};
 process.on('exit',release);process.on('SIGINT',()=>process.exit(0));process.on('SIGTERM',()=>process.exit(0));
 const once=process.argv.includes('--once');
 const keyFile=join(prac,'dashboard-live.json');
 if(!once&&REPO&&existsSync(keyFile)){
  try{
   const {FLEET_LIVE_KEY:key}=JSON.parse(readFileSync(keyFile,'utf8'));
   if(typeof key!=='string'||!/^[0-9a-f]{64}$/.test(key))throw Error();
   startLiveStream(key,async()=>{
    const r=await dash('/api/state',undefined,5000);
    if(!r.ok)throw Error('State unavailable');
    const state=withSides(await r.json(),streamOwners??=readOwners());
    deployedPage??=pageHash(join(DIR,'site'));
    if(!deployedPage||Date.now()-state.now>10_000)throw Error('No fresh dashboard');
    return {...state,pageVersion:deployedPage};
   },undefined,getExpectedDrops,log);
  }catch{log('PUBLISH live stream configuration unavailable');}
 }
 for(;;){
  if(!once&&reloadDue(root,'dashboard-publish',startedAt)){
   release();
   // respawnDaemon passes process.env on, so a successor of a foreground run writes its own lines too.
   process.env.PUBLISH_LOG_DIRECT='1';
   rotateLog(LOG,LOG_MAX_BYTES);
   const pid=respawnDaemon(root,[join(root,'packages/dashboard/publish.ts'),...process.argv.slice(2)],LOG);
   log(`PUBLISH reload after a live update: successor pid ${pid}`);
   process.exit(0);
  }
  try{await cycle();}catch(e){log(`PUBLISH fail ${String(e).slice(0,300)}`);if(once)process.exit(1);}
  if(once)break;
  Bun.gc(true);
  await Bun.sleep(CYCLE_MS);
 }
}
