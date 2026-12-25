// Archives, then deletes, the scratch entries that tests and proofs left at the top of .practice. Each entry matches
// one exact name rule below; anything else stays. Default is a dry run that prints counts and moves nothing.
//   recovery-permit-*, session-recovery-*, recovery-cli-<word>-*, recovery-stop-*  scratch folders of core tests
//                                                       (6 random characters after the prefix; mkdtemp)
//   stop-<generated fixture account>                    stop files that native proofs retain for a retired identity
// A stop file stays when: its name is not a generated fixture account (fl..x.., fb<n>.., rngex..: all lower case),
// its text does not begin with a proof-generated string (PROOF_STOP_TEXT), a swarm.json or jobs.json job names the account, or fleet/owners.json names it. An entry written in
// the last GRACE_MS stays, because a run may still own it.
// --fleet-orders: the orders and receipts in .practice/fleet-data/fleet that every agent cycle reads whole. An order whose
// window ended more than FLEET_KEEP_DAYS ago, with its receipts (<id>.from.json, <id>.to.json), moves to
// fleet/archive/<YYYY-MM>/{orders,receipts}. An order that is open or ended more recently stays, and so does a receipt whose
// order is not archived. fleet-sync commits the move on the fleet-data branch: run --apply with the fleet-sync owner.
// --generated: the old output of the tools (the rules in GENERATED). An entry moves to an archive when its newest write is
// older than its rule says. It stays when it is one of the newest of its kind, has the name of a fleet account, holds a
// link, is named in a tracked file (the evidence path of a finding), or when a program holds a file or its working folder
// in it. The watchdog runs this once a day (packages/fleet/src/watchdog.ts startHousekeeping).
// Usage: bun tools/practice-hygiene.ts [--root DIR] [--apply --archive-dir DIR]
//        bun tools/practice-hygiene.ts --generated [--root DIR] [--apply --archive-dir DIR]
//        bun tools/practice-hygiene.ts --fleet-orders [--keep-days 7] [--apply]
//        bun tools/practice-hygiene.ts --phase0 [--root DIR] [--apply] [--json] [--grace-ms MS]
//        bun tools/practice-hygiene.ts --prune-worktrees [--root DIR] [--apply] [--json]
import {existsSync,lstatSync,mkdirSync,readdirSync,readFileSync,renameSync,rmSync,statfsSync,statSync,writeFileSync} from 'node:fs';
import {constants,setPriority} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {resolveFleetDataDir} from '../packages/core/src/practice-paths';
import {
 applyPhase0Hygiene,
 scanPhase0Hygiene,
 isProtectedStopEntry,
 PROTECTED_STOP_FLAGS,
 DEFAULT_FIXTURE_GRACE_MS,
} from '../packages/fleet/src/hygiene';
export {
 applyPhase0Hygiene,
 scanPhase0Hygiene,
 isProtectedStopEntry,
 PROTECTED_STOP_FLAGS,
};

export const GRACE_MS=3600_000;
const SCRATCH_DIRS=/^(recovery-permit|session-recovery|recovery-cli-[a-z]+|recovery-stop)-[A-Za-z0-9]{6}$/;
// The first words of the stop files that packages/practice/src/session-recovery-proof.ts writes itself.
// Any other text is an owner's or an agent's note and stays.
export const PROOF_STOP_TEXT=/^(native recovery proof stop |native completed stop )/;
const FIXTURE_STOP=/^stop-(fl[a-z]*x[a-z0-9]+|fb\d[a-z0-9]*|rngex[a-z0-9]+)$/;

export type Kind='scratch-dir'|'fixture-stop';
export type Entry={name:string;kind:Kind};

// The account names that a job of swarm.json or jobs.json names, lower case. A job counts when it names the account,
// enabled or not: a name in a plan is a real account, never a fixture.
export function namedAccounts(root:string):Set<string>{
 const names=new Set<string>();
 const add=(v:unknown)=>{if(typeof v==='string')names.add(v.toLowerCase());};
 const walk=(v:any,depth=0)=>{if(depth>6||!v||typeof v!=='object')return;
  if(Array.isArray(v)){for(const x of v)walk(x,depth+1);return;}
  add(v.account);if(Array.isArray(v.accounts))v.accounts.forEach(add);for(const k of Object.keys(v))walk(v[k],depth+1);};
 for(const file of [join(root,'swarm.json'),join(root,'.practice','coordinator','jobs.json'),join(root,'fleet','owners.json')])
  try{walk(JSON.parse(readFileSync(file,'utf8')));}catch{/* a missing plan names nobody */}
 return names;
}

export function classify(name:string,isFile:boolean,text:string|undefined,mtimeMs:number,now:number,named:ReadonlySet<string>):Kind|null{
 if(now-mtimeMs<GRACE_MS)return null;
 if(!isFile&&SCRATCH_DIRS.test(name))return 'scratch-dir';
 if(isFile&&FIXTURE_STOP.test(name)){
  if(text===undefined||!PROOF_STOP_TEXT.test(text))return null;
  if(named.has(name.slice('stop-'.length).toLowerCase()))return null;
  return 'fixture-stop';
 }
 return null;
}

export function scan(root:string,now=Date.now()):Entry[]{
 const prac=join(root,'.practice'),named=namedAccounts(root),out:Entry[]=[];
 for(const name of readdirSync(prac)){
  if(!/^(recovery-|session-recovery-|stop-)/.test(name))continue;
  const path=join(prac,name);
  try{
   const info=lstatSync(path);if(info.isSymbolicLink())continue;
   const isFile=info.isFile();
   const kind=classify(name,isFile,isFile&&info.size<4096?readFileSync(path,'utf8'):undefined,info.mtimeMs,now,named);
   if(kind)out.push({name,kind});
  }catch{/* an entry that cannot be read stays */}
 }
 return out;
}

export function counts(entries:Entry[]){
 const by:Record<string,number>={};
 for(const e of entries){const k=e.kind==='fixture-stop'?'stop-fixture':e.name.replace(/-[A-Za-z0-9]{6}$/,'-*');by[k]=(by[k]??0)+1;}
 return by;
}

// The names are paths below .practice. With `files`, the archive must also hold that number of files of the entry.
export function archiveThenDelete(root:string,entries:readonly {name:string;files?:number}[],archiveDir:string,stamp=new Date().toISOString().replace(/[:.]/g,'-'),run:typeof spawnSync=spawnSync,exists:(path:string)=>boolean=existsSync){
 // The parent of the archive folder must exist and be a folder; only the archive folder itself is made, never its parents.
 // A Windows drive path on Linux is a relative path whose parent does not exist, so it stops here on both systems.
 const parent=dirname(resolve(archiveDir));
 if(!exists(parent))throw Error('archive parent is missing: '+archiveDir);
 if(!statSync(parent).isDirectory())throw Error('archive parent is not a directory: '+archiveDir);
 try{mkdirSync(archiveDir);}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}

 const prac=join(root,'.practice'),archive=join(archiveDir,`practice-hygiene-${stamp}.tar.gz`),list=join(archiveDir,`practice-hygiene-${stamp}.list`);
 const refuse=(why:string)=>{for(const file of [archive,list])rmSync(file,{force:true});return Error(why);};
 writeFileSync(list,entries.map(e=>e.name).join('\n')+'\n');
 const base=`practice-hygiene-${stamp}.tar.gz`,made=run('tar',['-czf',base,'-C',prac,'-T',`practice-hygiene-${stamp}.list`],{cwd:archiveDir,encoding:'utf8',windowsHide:true,maxBuffer:1<<28});
 if(made.status!==0)throw refuse('archive failed: '+(made.stderr||made.error));
 // Read the archive back: every entry must be a member before anything is deleted.
 const listing=run('tar',['-tzf',base],{cwd:archiveDir,encoding:'utf8',windowsHide:true,maxBuffer:1<<28});
 if(listing.status!==0)throw refuse('archive read-back failed: '+listing.stderr);
 const names=new Set(entries.map(e=>e.name)),held=new Map<string,number>();
 for(const line of listing.stdout.split(/\r?\n/))for(let i=line.indexOf('/');line;i=line.indexOf('/',i+1)){
  const name=i<0?line:line.slice(0,i);
  if(names.has(name)){held.set(name,(held.get(name)??0)+(line.endsWith('/')?0:1));break;}
  if(i<0)break;
 }
 const missing=entries.filter(e=>!held.has(e.name)||e.files!==undefined&&held.get(e.name)!==e.files);
 if(missing.length)throw refuse(`archive misses ${missing.length} entries, first ${missing[0]!.name}; nothing deleted`);
 let deleted=0;
 for(const e of entries){const path=join(prac,e.name);try{if(lstatSync(path).isSymbolicLink())continue;rmSync(path,{recursive:true,force:true,maxRetries:3});deleted++;}catch{/* kept */}}
 return {archive,deleted,bytes:statSync(archive).size};
}

const DAY=86_400_000;
export type GeneratedRule={folder:string;entry:RegExp;days:number;newest?:number};
// Each pattern is the exact name that the writer of the folder gives, so an entry that a person or an agent made never matches.
export const GENERATED:readonly GeneratedRule[]=[
 // Proofs of the session recovery and of the order workers: <kind>-<time>[-<mkdtemp>]. The recovery pass reads the newest
 // proof of the present recovery code (session-recovery.ts), which can be older than the rule.
 {folder:'deliveries',entry:/^([a-z][a-z-]*)-\d{13}(?:-[A-Za-z0-9]{6})?$/,days:14,newest:5},
 // Plans, tasks and model answers of the coordinator that the fleet brain replaced.
 {folder:'coordinator/runs',entry:/^(?:plan|task)-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,days:30},
 {folder:'coordinator/models',entry:/^codex-[A-Za-z0-9]{6}$/,days:30},
 // Downloads of hosted runs (tools/route-runs.ts, tools/hosted-bench.ts) and the route tables of a commit (tools/route-table-at.ts).
 {folder:'route-runs',entry:/^\d{9,}$/,days:30},
 {folder:'hosted-bench',entry:/^\d{9,}$/,days:30},
 {folder:'route-impact',entry:/^[0-9a-f]{40}$/,days:14},
 // Rows of practice accounts (packages/fleet/src/status-prune.ts).
 ...['status-archive','live/status-archive','sim/status-archive'].map(folder=>({folder,entry:/^[\w ]+\.json$/,days:30})),
];

export type GeneratedEntry={name:string;files:number;bytes:number};
export type GeneratedScan={folder:string;days:number;go:GeneratedEntry[];stay:Record<string,number>};

/** The size and the newest write of an entry. The walk stops at the first link and never follows one. */
export function measureEntry(path:string):{files:number;bytes:number;newest:number;link:boolean}{
 const sum={files:0,bytes:0,newest:0,link:false};
 const visit=(at:string)=>{
  const info=lstatSync(at);
  if(info.isSymbolicLink()){sum.link=true;return;}
  sum.newest=Math.max(sum.newest,info.mtimeMs);
  if(!info.isDirectory()){sum.files++;sum.bytes+=info.size;return;}
  for(const name of readdirSync(at)){visit(join(at,name));if(sum.link)return;}
 };
 visit(path);
 return sum;
}

/** The generated entries that a tracked file names, as paths below .practice. */
export function citedEntries(root:string,git:GitRunner=defaultGitRunner):Set<string>{
 const found=git(['-C',root,'grep','-hoE',`\\.practice/(${GENERATED.map(r=>r.folder).join('|')})/[A-Za-z0-9_.-]+`]);
 // 1 is the answer of git grep for no match. Without an answer nothing may go.
 if(found.status!==0&&found.status!==1)throw Error('git grep failed: '+found.stderr.trim());
 return new Set(found.stdout.split(/\r?\n/).filter(Boolean).map(l=>l.slice('.practice/'.length)));
}

export function scanGenerated(root:string,now=Date.now(),cited:ReadonlySet<string>=citedEntries(root)):GeneratedScan[]{
 const prac=join(root,'.practice'),named=namedAccounts(root);
 return GENERATED.map(({folder,entry,days,newest=0})=>{
  const go:GeneratedEntry[]=[],stay:Record<string,number>={},limit=now-days*DAY,dir=join(prac,folder);
  const linked=folder.split('/').some((_,i,parts)=>lstatSync(join(prac,...parts.slice(0,i+1)),{throwIfNoEntry:false})?.isSymbolicLink());
  const names=linked||!existsSync(dir)?[]:readdirSync(dir).sort(),kinds=new Map<string,string[]>();
  if(newest)for(const name of names){const kind=entry.exec(name)?.[1];if(kind)kinds.set(kind,[...kinds.get(kind)??[],name].slice(-newest));}
  const last=new Set([...kinds.values()].flat());
  const why=(name:string):string|null=>{
   if(!entry.test(name))return 'other name';
   if(last.has(name))return 'newest of its kind';
   if(named.has(name.replace(/\.json$/,'').toLowerCase()))return 'fleet account';
   if(cited.has(`${folder}/${name}`))return 'named in a tracked file';
   try{
    if(lstatSync(join(dir,name)).mtimeMs>limit)return 'recent';
    const m=measureEntry(join(dir,name));
    if(m.link)return 'holds a link';
    if(m.newest>limit)return 'recent';
    go.push({name:`${folder}/${name}`,files:m.files,bytes:m.bytes});return null;
   }catch{return 'not readable';}
  };
  for(const name of names){const reason=why(name);if(reason)stay[reason]=(stay[reason]??0)+1;}
  return {folder,days,go,stay};
 });
}

/** True when a program holds a file or its working folder in `path`: Windows then refuses to rename the folder. */
export function inUse(path:string):boolean{
 const probe=path+'.probe';
 try{renameSync(path,probe);}catch{return true;}
 // A virus scanner can open a file of the moved folder for a moment.
 for(let tries=0;;tries++)try{renameSync(probe,path);return false;}catch(error){if(tries>=50)throw error;Bun.sleepSync(100);}
}

// An archive of this size is read back in one piece, and a failure costs one of them.
const BATCH={bytes:2**30,entries:2_000};
export const ARCHIVE_DRIVE_MIN_GB=50;
/** Moves the entries into archives of at most one batch each. A batch that fails stays in place. */
export function archiveGenerated(root:string,entries:readonly GeneratedEntry[],archiveDir:string,stamp=new Date().toISOString().replace(/[:.]/g,'-'),batch=BATCH,run:typeof spawnSync=spawnSync){
 const done={entries:0,bytes:0,archives:0,archiveBytes:0,inUse:0,errors:[] as string[]};
 let part:GeneratedEntry[]=[],bytes=0;
 const flush=()=>{
  if(!part.length)return;
  try{
   const r=archiveThenDelete(root,part,archiveDir,`${stamp}-${done.archives+done.errors.length+1}`,run),left=part.filter(e=>existsSync(join(root,'.practice',e.name)));
   done.archives++;done.archiveBytes+=r.bytes;done.entries+=part.length-left.length;done.bytes+=bytes-left.reduce((sum,e)=>sum+e.bytes,0);
   if(left.length)done.errors.push(`${left.length} entries not deleted, first ${left[0]!.name}`);
  }catch(error){done.errors.push(String(error).slice(0,300));}
  part=[];bytes=0;
 };
 for(const e of entries){
  if(inUse(join(root,'.practice',e.name))){done.inUse++;continue;}
  part.push(e);bytes+=e.bytes;
  if(bytes>=batch.bytes||part.length>=batch.entries)flush();
 }
 flush();
 return done;
}

export const FLEET_KEEP_DAYS=7;
export type FleetMove={id:string;month:string;files:{dir:'orders'|'receipts';name:string}[]};
export function scanFleetOrders(fleetDir:string,now=Date.now(),keepDays=FLEET_KEEP_DAYS):{moves:FleetMove[];kept:number;orphanReceipts:number;receiptsMoved:number}{
 const list=(d:string)=>existsSync(join(fleetDir,d))?readdirSync(join(fleetDir,d)).filter(f=>f.endsWith('.json')):[];
 const receipts=list('receipts'),moves:FleetMove[]=[];let kept=0;
 const claimed=new Set<string>();
 for(const name of list('orders')){
  let order:any;try{order=JSON.parse(readFileSync(join(fleetDir,'orders',name),'utf8'));}catch{kept++;continue;}
  const id=typeof order?.id==='string'?order.id:null,end=Number(order?.end);
  if(!id||name!==id+'.json'||!Number.isFinite(end)||now-end<keepDays*86_400_000){kept++;continue;}
  const month=new Date(end).toISOString().slice(0,7),files:FleetMove['files']=[{dir:'orders',name}];
  for(const r of receipts)if(r===id+'.json'||r.startsWith(id+'.')){files.push({dir:'receipts',name:r});claimed.add(r);}
  moves.push({id,month,files});
 }
 return {moves,kept,orphanReceipts:receipts.filter(r=>!claimed.has(r)).length,receiptsMoved:claimed.size};
}
export function applyFleetMoves(fleetDir:string,moves:FleetMove[]){
 let moved=0;
 for(const m of moves)for(const f of m.files){
  const to=join(fleetDir,'archive',m.month,f.dir);mkdirSync(to,{recursive:true});
  if(existsSync(join(to,f.name)))continue;
  renameSync(join(fleetDir,f.dir,f.name),join(to,f.name));moved++;
 }
 return moved;
}

export const fleetOrdersDir=(root:string)=>join(resolveFleetDataDir(root),'fleet');

export type WorktreeEntry={path:string;head:string;branch?:string;detached:boolean;locked:boolean;prunable:boolean};
export type WorktreeDecision={path:string;branch?:string;detached:boolean;action:'remove'|'prune-missing'|'keep';reason:string};
export type GitRunner=(args:string[])=>{status:number|null;stdout:string;stderr:string};

const defaultGitRunner:GitRunner=(args)=>{
 const r=spawnSync('git',args,{encoding:'utf8',windowsHide:true});
 return {status:r.status,stdout:r.stdout??'',stderr:r.stderr??''};
};

export function parseWorktreeList(porcelain:string):WorktreeEntry[]{
 const entries:WorktreeEntry[]=[];
 let cur:WorktreeEntry|null=null;
 const flush=()=>{if(cur){entries.push(cur);cur=null;}};
 for(const raw of porcelain.split(/\r?\n/)){
  const line=raw.trim();
  if(!line){flush();continue;}
  if(line.startsWith('worktree ')){flush();cur={path:line.slice('worktree '.length),head:'',detached:false,locked:false,prunable:false};continue;}
  if(!cur)continue;
  if(line.startsWith('HEAD '))cur.head=line.slice('HEAD '.length).trim();
  else if(line.startsWith('branch '))cur.branch=line.slice('branch '.length).replace(/^refs\/heads\//,'').trim();
  else if(line==='detached')cur.detached=true;
  else if(line==='locked'||line.startsWith('locked '))cur.locked=true;
  else if(line==='prunable'||line.startsWith('prunable '))cur.prunable=true;
 }
 flush();
 return entries;
}

export function scanPrunableWorktrees(root:string,git:GitRunner=defaultGitRunner,targetRef='master'):WorktreeDecision[]{
 const listed=git(['-C',root,'worktree','list','--porcelain']);
 if(listed.status!==0)throw Error('git worktree list failed: '+listed.stderr.trim());
 const entries=parseWorktreeList(listed.stdout),curNorm=resolve(root).toLowerCase();
 return entries.map((e,idx)=>{
  const norm=resolve(e.path).toLowerCase();
  if(idx===0)return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'main'};
  if(norm===curNorm)return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'current'};
  if(e.locked)return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'locked'};
  if(e.prunable||!existsSync(e.path))return {path:e.path,branch:e.branch,detached:e.detached,action:'prune-missing',reason:'missing-dir'};
  const dirty=git(['-C',e.path,'status','--porcelain','--ignore-submodules=dirty']);
  if(dirty.status!==0||dirty.stdout.trim()!=='')return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'dirty'};
  if(!e.head)return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'no-head'};
  const merged=git(['-C',root,'merge-base','--is-ancestor',e.head,targetRef]);
  if(merged.status!==0)return {path:e.path,branch:e.branch,detached:e.detached,action:'keep',reason:'unmerged'};
  return {path:e.path,branch:e.branch,detached:e.detached,action:'remove',reason:e.detached?'detached-merged':'merged'};
 });
}

export function applyWorktreePrune(root:string,decisions:readonly WorktreeDecision[],git:GitRunner=defaultGitRunner):{removed:number;prunedMissing:boolean;errors:string[]}{
 let removed=0;
 const errors:string[]=[];
 for(const d of decisions){
  if(d.action!=='remove')continue;
  const r=git(['-C',root,'worktree','remove',d.path]);
  if(r.status===0)removed++;
  else errors.push(`${d.path}: ${r.stderr.trim()||`exit ${r.status}`}`);
 }
 let prunedMissing=false;
 if(decisions.some(d=>d.action==='prune-missing')||removed>0){
  const p=git(['-C',root,'worktree','prune']);
  if(p.status===0)prunedMissing=true;
  else errors.push(`worktree prune: ${p.stderr.trim()||`exit ${p.status}`}`);
 }
 return {removed,prunedMissing,errors};
}

if(import.meta.main){
 const args=process.argv.slice(2),arg=(k:string)=>{const i=args.indexOf(k);return i>=0?args[i+1]:undefined;};
 if(args.includes('--help')||args.includes('-h')){
  console.log('Usage: bun tools/practice-hygiene.ts [--root DIR] [--apply --archive-dir DIR]\n       bun tools/practice-hygiene.ts --generated [--root DIR] [--apply --archive-dir DIR]\n       bun tools/practice-hygiene.ts --fleet-orders [--keep-days 7] [--apply]\n       bun tools/practice-hygiene.ts --phase0 [--root DIR] [--apply] [--json] [--grace-ms MS]\n       bun tools/practice-hygiene.ts --prune-worktrees [--root DIR] [--apply] [--json]');
  process.exit(0);
 }
 const root=resolve(arg('--root')??join(import.meta.dir,'..')),apply=args.includes('--apply');
 if(args.includes('--prune-worktrees')){
  const decisions=scanPrunableWorktrees(root);
  const removable=decisions.filter(d=>d.action==='remove'),missing=decisions.filter(d=>d.action==='prune-missing'),kept=decisions.filter(d=>d.action==='keep');
  const applied=apply?applyWorktreePrune(root,decisions):null;
  if(args.includes('--json'))console.log(JSON.stringify({root,dry:!apply,remove:removable.length,pruneMissing:missing.length,kept:kept.length,decisions,applied},null,2));
  else{
   console.log(JSON.stringify({root,dry:!apply,remove:removable.length,pruneMissing:missing.length,kept:kept.length,errors:applied?.errors.length??0}));
   console.log(`RESULT ${applied?.errors.length?'fail':'ok'} practice-hygiene prune-worktrees ${apply?`removed ${applied!.removed}`:`would remove ${removable.length} (+${missing.length} missing)`}, kept ${kept.length}`);
  }
  process.exit(applied?.errors.length?1:0);
 }
 if(args.includes('--phase0')){
  const graceRaw=arg('--grace-ms'),fixtureGraceMs=graceRaw!==undefined&&Number.isFinite(Number(graceRaw))?Number(graceRaw):DEFAULT_FIXTURE_GRACE_MS;
  const r=applyPhase0Hygiene(root,{dry:!apply,fixtureGraceMs});
  if(args.includes('--json'))console.log(JSON.stringify(r,null,2));
  else{
   console.log(JSON.stringify({root:r.root,dry:r.dry,totalFindings:r.findings.length,counts:r.counts,applied:r.applied,preserved:r.preserved.length,errors:r.errors.length}));
   console.log(`RESULT ${r.errors.length?'fail':'ok'} practice-hygiene phase0 ${r.dry?'would clear':'cleared'} ${r.dry?r.findings.length:r.applied} items (preserved ${r.preserved.length})`);
  }
  if(r.errors.length>0)process.exit(1);
  process.exit(0);
 }
 if(args.includes('--fleet-orders')){
  const fleetDir=fleetOrdersDir(root),r=scanFleetOrders(fleetDir,Date.now(),Number(arg('--keep-days')??FLEET_KEEP_DAYS));
  const months:Record<string,number>={};for(const m of r.moves)months[m.month]=(months[m.month]??0)+1;
  console.log(JSON.stringify({fleetDir,ordersToArchive:r.moves.length,receiptsToArchive:r.receiptsMoved,ordersKept:r.kept,receiptsWithoutArchivedOrder:r.orphanReceipts,byMonth:months}));
  if(!apply)console.log(`RESULT ok practice-hygiene fleet-orders would move ${r.moves.length} orders (dry run)`);
  else console.log(`RESULT ok practice-hygiene fleet-orders moved ${applyFleetMoves(fleetDir,r.moves)} files`);
  process.exit(0);
 }
 if(args.includes('--generated')){
  const archiveDir=arg('--archive-dir'),gb=(bytes:number)=>`${(bytes/1e9).toFixed(2)} GB`;
  if(apply&&!archiveDir){console.error('practice-hygiene: --generated --apply requires --archive-dir <path>');process.exit(2);}
  // The bots play on this PC, so the walk and tar (a child takes the class of its parent) run below them. The idle class
  // is too low: at full load the walk got 2.4 s of CPU time in 7 minutes.
  try{setPriority(constants.priority.PRIORITY_BELOW_NORMAL);}catch{/* the class stays */}
  const scans=scanGenerated(root),go=scans.flatMap(s=>s.go),bytes=go.reduce((sum,e)=>sum+e.bytes,0);
  for(const s of scans)console.log(JSON.stringify({folder:s.folder,days:s.days,go:s.go.length,mb:Math.round(s.go.reduce((sum,e)=>sum+e.bytes,0)/1e6),files:s.go.reduce((sum,e)=>sum+e.files,0),stay:s.stay}));
  if(!apply){console.log(`RESULT ok practice-hygiene generated would archive ${go.length} entries, ${gb(bytes)} (dry run)`);process.exit(0);}
  const parent=dirname(resolve(archiveDir!)),fs=existsSync(parent)?statfsSync(parent):null,freeGB=fs?fs.bavail*fs.bsize/2**30:0;
  if(freeGB<ARCHIVE_DRIVE_MIN_GB){
   console.log(`RESULT fail practice-hygiene generated moved nothing: ${fs?`${parent} has ${freeGB.toFixed(0)} GB free, the limit is ${ARCHIVE_DRIVE_MIN_GB}`:`the folder ${parent} is missing`}`);
   process.exit(1);
  }
  const r=archiveGenerated(root,go,archiveDir!);
  for(const error of r.errors)console.log('ERROR '+error);
  console.log(`RESULT ${r.errors.length?'fail':'ok'} practice-hygiene generated moved ${r.entries} entries, ${gb(r.bytes)}, to ${r.archives} archives, ${gb(r.archiveBytes)}, in ${archiveDir}; ${r.inUse} in use, ${r.errors.length} errors at ${new Date().toISOString()}`);
  process.exit(r.errors.length?1:0);
 }
 const entries=scan(root);
 console.log(JSON.stringify({root,total:entries.length,byRule:counts(entries),graceMs:GRACE_MS}));
 if(!apply)console.log(`RESULT ok practice-hygiene would archive then delete ${entries.length} entries (dry run)`);
 else{
  const archiveDir=arg('--archive-dir');
  if(!archiveDir){console.error('practice-hygiene: --apply requires --archive-dir <path>');process.exit(2);}
  const r=archiveThenDelete(root,entries,archiveDir);
  console.log(`RESULT ok practice-hygiene archived ${entries.length} to ${r.archive} (${r.bytes} bytes), deleted ${r.deleted}`);
 }
}
