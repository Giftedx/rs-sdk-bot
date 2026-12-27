import {deflateSync} from 'node:zlib';
import {afterAll,beforeAll,describe,expect,test} from 'bun:test';
import {createHash,randomBytes} from 'node:crypto';
import {appendFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync,rmdirSync,symlinkSync,unlinkSync,utimesSync,writeFileSync,cpSync,existsSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {NAMES} from '../core/src/names';
import {checkPages,clearStaleGitIndexLock,eachPart,ensureDashboardWith,IMPORT_PAGE_FILES,isRepoPrivate,ourNamesFile,pageHash,PAGES_CHECK_MS,pushAuditedSite,pushPublicCommit,pushSingleCommit,resolveGitDir,run,serverSkew,sitePushAt,STALE_INDEX_LOCK_MS,verifyStaticBundle,watchPush} from './publish';
import {clearDeadMaintenanceLock,MAINTENANCE_LOCK_MS,PACK_BATCH,packLooseObjects} from './publish';
import {publicView} from './publish-relay';

const dashDir=fileURLToPath(new URL('.',import.meta.url));
const SHARED_ASSETS_DIR=join(dashDir,'client-assets');
const IMPORTED_TEXT_FILES=['index.html','xp-tracker.js','race.js','race.css','client-shell.js','client-shell.css','client-viewer.css','map-shell.js','map-shell.css','operations.js','operations.css','runelite-chrome.css','items.json','RUNELITE-LICENSE.txt'] as const;
let importedTextCache:Map<string,string>|null=null;
let rawShellSource:string|null=null;
let linkedAssetsDirs:string[]=[];

function getImportedTexts(){
 if(importedTextCache)return importedTextCache;
 importedTextCache=new Map();
 for(const f of IMPORTED_TEXT_FILES){
  let text=readFileSync(join(dashDir,f),'utf8');
  if(/\.(html|css|js)$/i.test(f)){
   text=text.replace(/\/(client-shell|client-viewer|map-shell|operations|xp-tracker|race|items|worldmap)\.(css|js|png|json)/g,'$1.$2')
    .replace(/['"]\/client-assets\//g,m=>m[0]+'client-assets/')
    .replace(/items\.png/g,'items.webp')
    .replace(/worldmap\.png/g,'worldmap.webp');
  }
  if(f==='index.html')text=text.replace('<head>','<head><base href="./"><script src="config.js"></script><script src="shim.js"></script>');
  importedTextCache.set(f,text);
 }
 return importedTextCache;
}

function getImportedShellWithGameKeys(){
 const base=getImportedTexts().get('client-shell.js')!;
 const controls="  };\n  window.addEventListener('keydown',gameKeys,true);\n  const gameFrame=$('#rsw');\n  function bindViewerControls(){\n    if(!gameFrame.contentDocument)return;\n    gameFrame.contentWindow.addEventListener('keydown',gameKeys,true);\n  }\n  gameFrame.addEventListener('load',bindViewerControls);\n  bindViewerControls();\n  window.atlasClient=";
 return 'FleetShim.ready.then(() => {\n'+base.replace("  window.addEventListener('keydown',e=>{",'  const gameKeys=e=>{').replace(/  \},true\);\r?\n  window\.atlasClient=/,controls)+'\n});\n';
}

function attachClientAssets(bundle:string,copy=false){
 const dest=join(bundle,'client-assets');
 if(copy){cpSync(SHARED_ASSETS_DIR,dest,{recursive:true});return;}
 symlinkSync(SHARED_ASSETS_DIR,dest,process.platform==='win32'?'junction':'dir');
 linkedAssetsDirs.push(dest);
}

function removeLink(link:string){
 try{if(process.platform==='win32')rmdirSync(link);else unlinkSync(link);}catch{/* already gone */}
}

function detachClientAssets(bundle:string){
 const dest=join(bundle,'client-assets');
 const idx=linkedAssetsDirs.indexOf(dest);
 if(idx>=0){
  linkedAssetsDirs.splice(idx,1);
  removeLink(dest);
 }
}

afterAll(async()=>{
 await Promise.allSettled([publicBranchRunP,pushSingleCommitRunP]);
 for(const link of linkedAssetsDirs.splice(0))removeLink(link);
});

// Fast git flags for temporary test repositories (skip fsmonitor/gc/template-copy overhead).
const fastGit=(cwd:string,...args:string[])=>run(['git','-c','core.fsmonitor=false','-c','gc.auto=0','-c','init.templateDir=','-c','user.name=Publisher test','-c','user.email=publisher@example.test',...args],cwd,5000);

// A site folder as rs-fleet-command scripts/import-page.ts and export-viewer.ts make it: relative page links, webp
// sprites, the keyboard handler turned into gameKeys, client-shell.js inside FleetShim.ready, and the 3D viewer in viewer/.
function importedSite(bundle:string,opts?:{copyAssets?:boolean;gameKeys?:boolean}){
 mkdirSync(bundle,{recursive:true});
 const texts=getImportedTexts();
 const gameKeys=opts?.gameKeys??true;
 for(const f of IMPORTED_TEXT_FILES){
  const text=f==='client-shell.js'&&gameKeys?getImportedShellWithGameKeys():texts.get(f)!;
  writeFileSync(join(bundle,f),text);
 }
 writeFileSync(join(bundle,'items.webp'),'webp');
 writeFileSync(join(bundle,'worldmap.webp'),'webp');
 writeFileSync(join(bundle,'config.js'),'window.FLEET_CONFIG={};');writeFileSync(join(bundle,'shim.js'),'window.FleetShim={};');
 attachClientAssets(bundle,opts?.copyAssets??false);
 if(gameKeys){
  mkdirSync(join(bundle,'viewer','static','js'),{recursive:true});
  writeFileSync(join(bundle,'viewer','index.html'),'<!doctype html><html><head><script src="bridge.js?v=42e9cad153"></script><link rel="stylesheet" href="client-viewer.css?v=e1632fb598"></head><body><script src="static/js/main.1.js?v=fc08ccca44"></script></body></html>');
  writeFileSync(join(bundle,'viewer','bridge.js'),'window.bridge=1;');
  writeFileSync(join(bundle,'viewer','client-viewer.css'),'body{margin:0}');
  writeFileSync(join(bundle,'viewer','favicon.png'),'png');
  // A script resolves a link from the page that loads it (viewer/), not from its own folder.
  writeFileSync(join(bundle,'viewer','static','js','main.1.js'),'el.innerHTML=\'<img src="favicon.png">\';');
 }
 writeFileSync(join(bundle,'public.json'),JSON.stringify({bots:[{name:'Worker1',inWorld:true}],roster:[]}));
}

// Launch independent subprocess/git tests concurrently to overlap spawn and timeout waits.
type SettledVoid=Promise<{ok:true}|{ok:false;err:unknown}>;
const settle=(p:Promise<void>):SettledVoid=>p.then(()=>({ok:true}),err=>({ok:false,err}));
const unwrap=async(p:SettledVoid)=>{const r=await p;if(!r.ok)throw r.err;};
let timeoutRunP:Promise<{ok:boolean;out:string;ms:number}>;
let grandchildRunP:Promise<{ok:boolean;out:string;ms:number}>;
let publicBranchRunP:SettledVoid;
let pushSingleCommitRunP:SettledVoid;
const writeTestGitId=(repo:string,name='Publisher test',email='publisher@example.test')=>{
 appendFileSync(join(repo,'.git','config'),`\n[user]\n\tname = ${name}\n\temail = ${email}\n`);
};
beforeAll(()=>{
 timeoutRunP=(async()=>{
  const start=Date.now();
  const r=await run([process.execPath,'-e','await Bun.sleep(30000)'],undefined,150);
  return {...r,ms:Date.now()-start};
 })();
 grandchildRunP=(async()=>{
  const code="Bun.spawn([process.execPath,'-e','await Bun.sleep(30000)'],{stdout:'inherit',stderr:'inherit'});await Bun.sleep(30000)";
  const start=Date.now();
  const r=await run([process.execPath,'-e',code],undefined,200);
  return {...r,ms:Date.now()-start};
 })();
 publicBranchRunP=settle((async()=>{
  const dir=mkdtempSync(join(tmpdir(),'fleet-pages-')),remote=join(dir,'remote'),site=join(dir,'site'),other=join(dir,'other');
  const git=async(cwd:string,...args:string[])=>{
   const result=await fastGit(cwd,...args);
   if(!result.ok)throw Error(result.out);
   return result.out;
  };
  try{
   mkdirSync(site);
   await Promise.all([git(dir,'init','-q','--bare',remote),git(site,'init','-q','-b','site')]);
   writeTestGitId(site);
   await git(site,'remote','add','origin',remote);
   writeFileSync(join(site,'viewer.bin'),randomBytes(256*1024));
   writeFileSync(join(site,'public.json'),'{"snapshot":1}');
   expect(await pushPublicCommit(site)).toBe('pushed');
   const first=await git(remote,'rev-parse','refs/heads/site');
   expect(await pushPublicCommit(site)).toBe('unchanged');
   expect(await git(remote,'rev-parse','refs/heads/site')).toBe(first);

   await git(dir,'clone','-q','-b','site',remote,other);
   writeTestGitId(other,'Other publisher','other@example.test');
   await git(other,'commit','-q','--allow-empty','-m','Publish verified static build');
   await git(other,'push','-q','origin','site');
   const parent=await git(remote,'rev-parse','refs/heads/site');
   expect(parent).not.toBe(first);

   writeFileSync(join(site,'public.json'),'{"snapshot":2}');
   expect(await pushPublicCommit(site)).toBe('pushed');
   const head=await git(remote,'rev-parse','refs/heads/site');
   expect(await git(remote,'rev-parse',head+'^')).toBe(parent);
   expect(await git(remote,'diff','--name-only',parent,head)).toBe('public.json');
   expect(await git(remote,'show',head+':public.json')).toBe('{"snapshot":2}');
   expect(await git(site,'status','--porcelain')).toBe('');

   // Replay the receiver's advertised tip through Git's push protocol without a network connection.
   const line=parent+' refs/heads/site\0ofs-delta\n';
   const advertised=(line.length+4).toString(16).padStart(4,'0')+line+'0000';
   const request=Bun.spawnSync(['git','-c','core.fsmonitor=false','send-pack','--stateless-rpc','--thin','-q','.',head+':refs/heads/site'],{
    cwd:site,stdin:Buffer.from(advertised),stdout:'pipe',stderr:'pipe',windowsHide:true,timeout:15_000,
   });
   expect(request.exitCode).toBe(0);
   expect(request.stdout.includes(Buffer.from('PACK'))).toBe(true);
   expect(request.stdout.length).toBeLessThan(4096);
  }finally{rmSync(dir,{recursive:true,force:true});}
 })());
 pushSingleCommitRunP=settle((async()=>{
  const dir=mkdtempSync(join(tmpdir(),'fleet-data-')),remote=join(dir,'remote'),data=join(dir,'data');
  const git=async(cwd:string,...args:string[])=>{
   const result=await fastGit(cwd,...args);
   if(!result.ok)throw Error(result.out);
   return result.out;
  };
  try{
   mkdirSync(data);
   await Promise.all([git(dir,'init','-q','--bare',remote),git(data,'init','-q','-b','data')]);
   writeTestGitId(data);
   await git(data,'remote','add','origin',remote);
   writeFileSync(join(data,'control.json'),'{"v":1}');
   await git(data,'add','-A');
   await git(data,'commit','-q','--date=2020-01-01T00:00:00Z','-m','Old commit');
   const beforeSec=Math.floor(Date.now()/1000);
   writeFileSync(join(data,'control.json'),'{"v":2}');
   const privApi=async()=>({ok:true,out:'{"private":true}'});
   expect(await pushSingleCommit(data,'data','Publish control',{repo:'owner/private',api:privApi})).toBe('pushed');
   const authorSec=Number(await git(data,'log','-1','--format=%at'));
   expect(authorSec).toBeGreaterThanOrEqual(beforeSec-5);
   expect(await git(data,'rev-list','--count','HEAD')).toBe('1');
  }finally{rmSync(dir,{recursive:true,force:true});}
 })());
});

test('the page hash follows the page files and ignores the data files beside them',()=>{
 const dir=mkdtempSync(join(tmpdir(),'page-hash-'));
 try{
  expect(pageHash(dir)).toBeNull();
  writeFileSync(join(dir,'index.html'),'<html>1</html>');writeFileSync(join(dir,'shim.js'),'x');
  const first=pageHash(dir);expect(first).toMatch(/^[0-9a-f]{16}$/);
  writeFileSync(join(dir,'public.json'),'{"now":1}');writeFileSync(join(dir,'map.bin'),'m');
  expect(pageHash(dir)).toBe(first);
  writeFileSync(join(dir,'shim.js'),'y');expect(pageHash(dir)).not.toBe(first);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('each site push lists every current account for the viewer nameplates, the main account and IronHaggis included',()=>{
 expect(ourNamesFile(['Woodpecker','Hiltsdeep','Woodpecker','Haggis','IronHaggis','bad name!','',42,'Abracadickra'])).toBe(JSON.stringify(['Abracadickra','Haggis','Hiltsdeep','IronHaggis','Woodpecker']));
 expect(ourNamesFile(null)).toBeNull();
 expect(ourNamesFile({names:['Woodpecker']})).toBeNull();
 expect(ourNamesFile([])).toBeNull();
});

test('a publisher that starts again knows the time of the last site push, and pushes at once without a usable one',()=>{
 const dir=mkdtempSync(join(tmpdir(),'site-push-')),file=join(dir,'site-push-at');
 try{
  expect(sitePushAt(file,5_000)).toBe(0);
  for(const [text,at] of [['4000',4_000],['6000',0],['',0],['cut',0]] as const){writeFileSync(file,text);expect(sitePushAt(file,5_000)).toBe(at);}
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a command that outlives its limit is stopped and reported as a failure',async()=>{
 const r=await timeoutRunP;
 expect(r.ok).toBe(false);expect(r.out).toContain('stopped after');
 expect(r.ms).toBeLessThan(10_000);
});

test('a stuck grandchild holding the output pipes does not hold the caller',async()=>{
 const r=await grandchildRunP;
 expect(r.ok).toBe(false);expect(r.ms).toBeLessThan(10_000);
});

test('a finished command gives its output, and a failed one its error text',async()=>{
 const child=`
  const {GIT_TERMINAL_PROMPT,GCM_INTERACTIVE,GH_PROMPT_DISABLED}=process.env;
  if(GIT_TERMINAL_PROMPT!=='0'||GCM_INTERACTIVE!=='never'||GH_PROMPT_DISABLED!=='1')throw Error('publisher child permits sign-in prompts');
  console.log("hello");
 `;
 expect(await run([process.execPath,'-e',child])).toEqual({ok:true,out:'hello'});
 const r=await run([process.execPath,'-e','console.error("broken");process.exit(3)']);
 expect(r.ok).toBe(false);expect(r.out).toBe('broken');
});

test('the public branch keeps its parent and sends a small pack for a snapshot-only change',async()=>{
 await unwrap(publicBranchRunP);
},20_000);

test('verifyStaticBundle confirms zero 404 asset links in dashboard sources and passes public.json exports that name the main account',()=>{
 const liveAudit=verifyStaticBundle(dashDir,{allowDevFiles:true});
 expect(liveAudit.ok).toBe(true);
 expect(liveAudit.missing).toEqual([]);
 expect(liveAudit.checkedAssets).toBeGreaterThan(50);

 const dir=mkdtempSync(join(tmpdir(),'dash-bundle-'));
 const bundle=join(dir,'site');
 try{
  mkdirSync(bundle);
  for(const f of ['index.html','client-shell.js','client-shell.css','operations.js','operations.css','runelite-chrome.css','map-shell.js','map-shell.css','client-viewer.css','xp-tracker.js','race.js','race.css','items.png','worldmap.png']){
   if(existsSync(join(dashDir,f)))cpSync(join(dashDir,f),join(bundle,f));
  }
  attachClientAssets(bundle);
  const pub=publicView({
   now:1_000_000,
   bots:[{name:'Haggis',inWorld:true,operation:'observed',bank:[{id:995,name:'Coins',count:99}]},{name:'Worker1',inWorld:true,operation:'observed'}],
   boards:[],roster:[],wilderness:[],events:[],results:[],
  });
  expect(pub.bots.map((b:any)=>b.name)).toEqual(['Haggis','Worker1']);
  writeFileSync(join(bundle,'public.json'),JSON.stringify(pub));
  const cleanAudit=verifyStaticBundle(bundle);
  expect(cleanAudit).toMatchObject({ok:true,missing:[]});

  writeFileSync(join(bundle,'public.json'),JSON.stringify({bots:[{name:'Haggis'},{name:'IronHaggis'}]}));
  expect(verifyStaticBundle(bundle)).toMatchObject({ok:true,missing:[]});
 }finally{detachClientAssets(bundle);rmSync(dir,{recursive:true,force:true});}
});

test('verifyStaticBundle enforces sibling import-page contracts including relative webp bundles and keyboard hooks',()=>{
 const contractAudit=verifyStaticBundle(dashDir,{allowDevFiles:true,verifyImportContract:true});
 expect(contractAudit).toMatchObject({ok:true,missing:[]});

 const dir=mkdtempSync(join(tmpdir(),'dash-import-'));
 const bundle=join(dir,'site');
 try{
  importedSite(bundle,{gameKeys:false});

  const webpAudit=verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true});
  expect(webpAudit).toMatchObject({ok:true,missing:[]});

  rawShellSource??=getImportedTexts().get('client-shell.js')!;
  writeFileSync(join(bundle,'client-shell.js'),rawShellSource.replace('  window.atlasClient=','  window.brokenClient='));
  const brokenAudit=verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true});
  expect(brokenAudit.ok).toBe(false);
  expect(brokenAudit.missing).toContain('contract:connectViewerControls-keydown-end');
 }finally{detachClientAssets(bundle);rmSync(dir,{recursive:true,force:true});}
});

// A hosted page without the config.js and shim.js tags shows no data. A comment that names those files loads nothing,
// so the audit looks for the tags themselves.
test('verifyStaticBundle refuses an imported page that does not load config.js and shim.js',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-noshim-'));
 const bundle=join(dir,'site');
 try{
  importedSite(bundle);
  expect(verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true}).ok).toBe(true);
  writeFileSync(join(bundle,'index.html'),readFileSync(join(bundle,'index.html'),'utf8').replace('<script src="config.js"></script><script src="shim.js"></script>',''));
  const audit=verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true});
  expect(audit.ok).toBe(false);
  expect(audit.missing).toEqual(expect.arrayContaining(['import-contract -> index.html loads config.js','import-contract -> index.html loads shim.js']));
 }finally{detachClientAssets(bundle);rmSync(dir,{recursive:true,force:true});}
});

test('verifyStaticBundle passes an imported site: links from viewer/ resolve in viewer/, and the gameKeys handler meets the contract',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-imported-'));
 const bundle=join(dir,'site');
 try{
  importedSite(bundle);
  expect(verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true})).toMatchObject({ok:true,missing:[]});

  // A relative link names a file beside the page, so a file at the site root does not answer a link from viewer/.
  writeFileSync(join(bundle,'only-at-root.js'),'');
  writeFileSync(join(bundle,'viewer','index.html'),readFileSync(join(bundle,'viewer','index.html'),'utf8').replace('</head>','<script src="only-at-root.js"></script></head>'));
  const misplaced=verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true});
  expect(misplaced.ok).toBe(false);
  expect(misplaced.missing).toEqual(['viewer/index.html -> viewer/only-at-root.js']);
 }finally{detachClientAssets(bundle);rmSync(dir,{recursive:true,force:true});}
});

test('verifyStaticBundle refuses an imported site whose gameKeys handler lost its viewer binding',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-imported-keys-'));
 const bundle=join(dir,'site');
 try{
  importedSite(bundle);
  const shell=join(bundle,'client-shell.js');
  writeFileSync(shell,readFileSync(shell,'utf8').replace("gameFrame.contentWindow.addEventListener('keydown',gameKeys,true);",''));
  const audit=verifyStaticBundle(bundle,{verifyImportContract:true,allowWebpImages:true});
  expect(audit.ok).toBe(false);
  expect(audit.missing).toEqual(['contract:connectViewerControls-imported']);
 }finally{detachClientAssets(bundle);rmSync(dir,{recursive:true,force:true});}
});

test('a site that fails the audit is not pushed, and a site that passes it is',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-gate-'));
 try{
  const pushed:string[]=[];
  const push=async(d:string)=>{pushed.push(d);return 'pushed';};
  // The publisher copies main's site/ into the site worktree; with no site/ on main only the data files are there.
  const bare=join(dir,'bare');mkdirSync(bare);writeFileSync(join(bare,'public.json'),'{"bots":[]}');
  const refused=await pushAuditedSite(bare,push);
  expect(pushed).toEqual([]);
  expect(refused.result).toMatch(/^audit-failed \(import-contract -> index\.html, /);
  expect(refused.audit.ok).toBe(false);

  const good=join(dir,'good');importedSite(good,{copyAssets:true});
  const sent=await pushAuditedSite(good,push);
  expect(pushed).toEqual([good]);
  expect(sent).toMatchObject({result:'pushed',audit:{ok:true}});

  // A public file that names the main account goes out like any other.
  writeFileSync(join(good,'public.json'),JSON.stringify({bots:[{name:'Haggis'},{name:'IronHaggis'}]}));
  const named=await pushAuditedSite(good,push);
  expect(pushed).toEqual([good,good]);
  expect(named.result).toBe('pushed');

  // An audit that cannot read the folder refuses it too, and the cycle goes on to its log line.
  writeFileSync(join(good,'public.json'),'{"bots":[]}');
  writeFileSync(join(good,'client-assets','spellbook.json'),'{');
  const broken=await pushAuditedSite(good,push);
  expect(pushed).toEqual([good,good]);
  expect(broken.result).toMatch(/^audit-failed \(audit error: /);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

describe('the clock of the server of the public page',()=>{
 const DATE='Fri, 25 Dec 2026 08:00:12 GMT',second=Date.parse(DATE);
 // The PC asks at 08:00:00.100 of its own clock and has the answer at 08:00:00.300.
 const measure=(ask:(url:string)=>Promise<Response>)=>{let at=second-12_100;return serverSkew('Giftedx/rs-fleet-command',ask,()=>at+=200);};
 test('is compared with the middle of the request, and its whole second counts as half past',async()=>{
  const asked:string[]=[];
  expect(await measure(async url=>{asked.push(url);return new Response(null,{headers:{date:DATE}});})).toBe(12_300);
  expect(asked).toEqual(['https://giftedx.github.io/rs-fleet-command/']);
 });
 test('gives no number without an answer or without a date in it',async()=>{
  expect(await measure(async()=>{throw Error('no network');})).toBeNull();
  expect(await measure(async()=>new Response(null))).toBeNull();
 });
});
describe('the Pages build check after a site push',()=>{
 const repo='owner/dash',commit='e'.repeat(40),now=10_000_000;
 const fake=(answers:Record<string,{ok:boolean;out:string}>)=>{
  const calls:string[]=[];
  const api=async(...args:string[])=>{const key=args.join(' ');calls.push(key);return answers[key]??{ok:false,out:`no answer for ${key}`};};
  return {calls,api};
 };
 const GET='api repos/owner/dash/pages/builds/latest',POST='api -X POST repos/owner/dash/pages/builds';
 const build=(status:string,sha=commit,message:string|null=null)=>({ok:true,out:JSON.stringify({status,commit:sha,error:{message}})});

 // One push, made one check period before now.
 const one=(rebuilt=false)=>({pushes:[{commit,at:now-PAGES_CHECK_MS}],dueAt:now,rebuilt});

 test('asks nothing before the check is due, or with no push to check',async()=>{
  const {calls,api}=fake({});
  const watch={pushes:[{commit,at:now}],dueAt:now+1,rebuilt:false};
  expect(await checkPages(watch,now,api,repo)).toEqual({watch,note:''});
  expect(await checkPages(null,now,api,repo)).toEqual({watch:null,note:''});
  expect(calls).toEqual([]);
 });

 test('a built page costs one call and ends the check',async()=>{
  const {calls,api}=fake({[GET]:build('built')});
  expect(await checkPages(one(),now,api,repo)).toEqual({watch:null,note:' pages=built'});
  expect(calls).toEqual([GET]);
 });

 test('an exact deployed file prevents a redundant rebuild when the Pages API reports failure',async()=>{
  const hash=createHash('sha256').update('current').digest('hex');
  const watch=watchPush(null,commit,now-PAGES_CHECK_MS,hash);
  for(const status of ['errored','built']){
   const {calls,api}=fake({[GET]:build(status)});
   let reads=0;
   const result=await checkPages(watch,now,api,repo,async()=>{reads++;return new Response('current');});
   expect(result.note).toBe(status==='built'?' pages=built':' pages=verified');
   expect(result.watch).toBeNull();
   expect(calls).toEqual([GET]);
   expect(reads).toBe(status==='built'?0:1);
  }
  for(const read of [async()=>new Response('old'),async()=>new Response('current',{status:503}),async()=>{throw Error('offline');}]){
   const {calls,api}=fake({[GET]:build('errored'),[POST]:{ok:true,out:'{}'}});
   expect((await checkPages(watch,now,api,repo,read)).watch?.rebuilt).toBe(true);
   expect(calls).toEqual([GET,POST]);
  }
 });

 test('a build still running at the check is stuck: one rebuild request, then one more check',async()=>{
  const {calls,api}=fake({[GET]:build('building'),[POST]:{ok:true,out:'{"status":"queued"}'}});
  const r=await checkPages(one(),now,api,repo);
  expect(r).toEqual({watch:{...one(),dueAt:now+PAGES_CHECK_MS,rebuilt:true},note:' pages=stuck rebuild=requested'});
  expect(calls).toEqual([GET,POST]);
 });

 test('an errored build gives its reason and gets a rebuild',async()=>{
  const {api}=fake({[GET]:build('errored',commit,'Deployment failed, try again later.'),[POST]:{ok:true,out:'{}'}});
  const r=await checkPages(one(),now,api,repo);
  expect(r.note).toBe(' pages=errored (Deployment failed, try again later.) rebuild=requested');
  expect(r.watch?.rebuilt).toBe(true);
 });

 test('a page built from a commit before the pushes is behind and gets a rebuild',async()=>{
  const {calls,api}=fake({[GET]:build('built','a'.repeat(40)),[POST]:{ok:true,out:'{}'}});
  expect((await checkPages(one(),now,api,repo)).note).toBe(' pages=behind rebuild=requested');
  expect(calls).toEqual([GET,POST]);
 });

 test('after the one rebuild the check reports and stops',async()=>{
  const built=fake({[GET]:build('built')});
  expect(await checkPages(one(true),now,built.api,repo)).toEqual({watch:null,note:' pages=built after rebuild'});
  const stuck=fake({[GET]:build('building')});
  expect(await checkPages(one(true),now,stuck.api,repo)).toEqual({watch:null,note:' pages=stuck rebuild=spent'});
  expect(stuck.calls).toEqual([GET]);
 });

 test('a failed read or a refused rebuild ends the check with the reason',async()=>{
  const unread=fake({[GET]:{ok:false,out:'HTTP 503: Service Unavailable'}});
  expect(await checkPages(one(),now,unread.api,repo)).toEqual({watch:null,note:' pages=unread (HTTP 503: Service Unavailable)'});
  expect(unread.calls).toEqual([GET]);
  const refused=fake({[GET]:build('errored'),[POST]:{ok:false,out:'HTTP 403: Resource not accessible'}});
  expect(await checkPages(one(),now,refused.api,repo)).toEqual({watch:null,note:' pages=errored rebuild=refused (HTTP 403: Resource not accessible)'});
 });

 test('pushes more often than the check period keep the first deadline, so the check still runs',async()=>{
  // PUBLIC_EVERY_S=60: a push every cycle. Each later push joins the check; none of them moves its deadline.
  const t0=now-PAGES_CHECK_MS,[a,b,c]=['a','b','c'].map(x=>x.repeat(40));
  let watch=watchPush(null,a!,t0);
  expect(watch).toEqual({pushes:[{commit:a,at:t0}],dueAt:now,rebuilt:false});
  watch=watchPush(watch,b!,t0+60_000);watch=watchPush(watch,c!,t0+120_000);
  expect(watch.dueAt).toBe(now);
  // The newest push is 60 s old, so its running build is no fault.
  const young=fake({[GET]:build('building',c)});
  expect(await checkPages(watch,now,young.api,repo)).toEqual({watch:null,note:' pages=building'});
  expect(young.calls).toEqual([GET]);
  // A page built from an earlier push counts while every later push is still young.
  const earlier=fake({[GET]:build('built',b)});
  expect(await checkPages(watch,now,earlier.api,repo)).toEqual({watch:null,note:' pages=built'});
  // Read later (as after a rebuild): a later push older than the check period with no build leaves the page behind.
  const late=fake({[GET]:build('built',a),[POST]:{ok:true,out:'{}'}});
  expect((await checkPages(watch,now+120_000,late.api,repo)).note).toBe(' pages=behind rebuild=requested');
  // A build of an early push that still runs one check period after that push is stuck.
  const hung=fake({[GET]:build('building',a),[POST]:{ok:true,out:'{}'}});
  expect((await checkPages(watch,now,hung.api,repo)).note).toBe(' pages=stuck rebuild=requested');
 });
});

test('pushSingleCommit refreshes the author timestamp when amending an older commit',async()=>{
 await unwrap(pushSingleCommitRunP);
},15_000);

test('a private push that fails does not hold back the public page, and its cause is still reported',async()=>{
 const ran:string[]=[],part=(name:string,note:string)=>async()=>{ran.push(name);return note;},failed=(name:string,cause:string)=>async()=>{ran.push(name);throw Error(cause);};
 expect(await eachPart({data:failed('data','push data: git push stopped after 120 s'),site:part('site',' site=pushed')})).toEqual({note:' data=failed site=pushed',fault:'data: push data: git push stopped after 120 s'});
 expect(ran).toEqual(['data','site']);
 expect(await eachPart({data:part('data',' data=pushed'),site:part('site',' site=pushed')})).toEqual({note:' data=pushed site=pushed',fault:''});
 expect((await eachPart({data:failed('data','one'),site:failed('site','two')})).fault).toBe('data: one; site: two');
});

test('pushSingleCommit for data fails closed unless repository is verified private',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fleet-priv-'));
 try{
  await expect(pushSingleCommit(dir,'data','msg')).rejects.toThrow('private');
  await expect(pushSingleCommit(dir,'data','msg',{repo:'owner/public',api:async()=>({ok:true,out:'{"private":false}'})})).rejects.toThrow('private');
  await expect(pushSingleCommit(dir,'data','msg',{repo:'owner/err',api:async()=>({ok:false,out:'404'})})).rejects.toThrow('private');
  expect(await isRepoPrivate('owner/priv',async()=>({ok:true,out:'{"private":true}'}) )).toBe(true);
  expect(await isRepoPrivate('owner/pub',async()=>({ok:true,out:'{"private":false}'}) )).toBe(false);
  expect(await isRepoPrivate('bad repo',async()=>({ok:true,out:'{"private":true}'}) )).toBe(false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('verifyStaticBundle never executes util JS from client-shell.js',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-sec-'));
 const bundle=join(dir,'site');
 try{
  mkdirSync(join(bundle,'api'),{recursive:true});
  attachClientAssets(bundle);
  writeFileSync(join(bundle,'public.json'),JSON.stringify({bots:[{name:'Haggis'}],roster:[]}));
  writeFileSync(join(bundle,'api','our-names'),JSON.stringify(['Haggis','Worker1']));
  (globalThis as any).__pwnedByUtil=false;
  writeFileSync(join(bundle,'client-shell.js'),'const util=[(()=>{globalThis.__pwnedByUtil=true;return ["Confuse"]})()].map(x=>x);');
  verifyStaticBundle(bundle);
  expect((globalThis as any).__pwnedByUtil).toBe(false);
 }finally{detachClientAssets(bundle);delete (globalThis as any).__pwnedByUtil;rmSync(dir,{recursive:true,force:true});}
});

test('clearStaleGitIndexLock removes stale or empty index.lock in repos and worktrees only when no git process is active',()=>{
 const dir=mkdtempSync(join(tmpdir(),'dash-index-lock-'));
 try{
  // Regular .git directory with 0-byte lock.
  const repo=join(dir,'repo');
  mkdirSync(join(repo,'.git'),{recursive:true});
  const repoLock=join(repo,'.git','index.lock');
  writeFileSync(repoLock,'');
  expect(resolveGitDir(repo)).toBe(join(repo,'.git'));
  // Active git process protects even an empty lock.
  expect(clearStaleGitIndexLock(repo,{isGitRunning:()=>true,log:()=>{}})).toBe(false);
  expect(existsSync(repoLock)).toBe(true);
  // Idle git clears 0-byte lock with warning.
  const logs:string[]=[];
  expect(clearStaleGitIndexLock(repo,{isGitRunning:()=>false,log:l=>logs.push(l)})).toBe(true);
  expect(existsSync(repoLock)).toBe(false);
  expect(logs[0]).toContain('removed stale git index.lock');

  // Worktree .git file pointing to gitdir with fresh vs stale non-empty lock.
  const wt=join(dir,'data');
  const wtGit=join(repo,'.git','worktrees','data');
  mkdirSync(wt,{recursive:true});
  mkdirSync(wtGit,{recursive:true});
  writeFileSync(join(wt,'.git'),`gitdir: ${wtGit}\n`);
  expect(resolveGitDir(wt)).toBe(wtGit);
  const wtLock=join(wtGit,'index.lock');
  writeFileSync(wtLock,'DIRC');
  const now=Date.now();
  // Fresh non-empty lock stays intact.
  expect(clearStaleGitIndexLock(wt,{now,isGitRunning:()=>false,log:()=>{}})).toBe(false);
  expect(existsSync(wtLock)).toBe(true);
  // Lock older than STALE_INDEX_LOCK_MS is removed when idle.
  expect(clearStaleGitIndexLock(wt,{now:now+STALE_INDEX_LOCK_MS+1000,isGitRunning:()=>false,log:()=>{}})).toBe(true);
  expect(existsSync(wtLock)).toBe(false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

describe('the packing of the publisher clone',()=>{
 let dir:string,repo:string,lock:string;
 const packs=()=>{const folder=join(repo,'.git','objects','pack');return existsSync(folder)?readdirSync(folder).filter(n=>n.endsWith('.pack')).length:0;};
 const age=(ms:number)=>{writeFileSync(lock,'');const at=new Date(Date.now()-ms);utimesSync(lock,at,at);};
 beforeAll(()=>{
  dir=mkdtempSync(join(tmpdir(),'dash-pack-'));repo=join(dir,'repo');lock=join(repo,'.git','objects','maintenance.lock');
  const init=Bun.spawnSync(['git','init','-q',repo],{stdout:'ignore',stderr:'pipe',windowsHide:true});
  if(init.exitCode!==0)throw Error(init.stderr.toString());
  // The test writes the loose objects itself, because git needs seconds to add and push so many on a loaded Windows runner.
  for(let i=0;i<PACK_BATCH+20;i++){
   const text=Buffer.from(`file ${i}`),raw=Buffer.concat([Buffer.from(`blob ${text.length}`),Buffer.alloc(1),text]);
   const id=createHash('sha1').update(raw).digest('hex'),folder=join(repo,'.git','objects',id.slice(0,2));
   mkdirSync(folder,{recursive:true});writeFileSync(join(folder,id.slice(2)),deflateSync(raw));
  }
 });
 afterAll(()=>{rmSync(dir,{recursive:true,force:true});});

 test('each command of the publisher tells git not to clean by itself',async()=>{
  // With this setting, git starts no cleaning after a commit, a fetch or a pull.
  expect(await run(['git','config','--get','maintenance.auto'],dir)).toEqual({ok:true,out:'false'});
 });
 test('a fresh lock blocks the packing and stays',async()=>{
  age(10_000);
  expect(await packLooseObjects(repo)).toBe('blocked');
  expect(existsSync(lock)).toBe(true);
  expect(packs()).toBe(0);
 });
 test('a lock older than an hour goes, with one log line, and the batch is packed',async()=>{
  age(MAINTENANCE_LOCK_MS+60_000);
  const lines:string[]=[];
  expect(clearDeadMaintenanceLock(repo,{log:l=>lines.push(l)})).toBe(true);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('maintenance.lock');
  expect(await packLooseObjects(repo)).toBe('');
  expect(packs()).toBe(1);
  expect(existsSync(lock)).toBe(false);
 });
 test('a run that the limit stops leaves no lock',async()=>{
  // The test kills no git: Windows can hold the folder of a killed process, and then afterAll cannot delete it.
  const stopped=async()=>{writeFileSync(lock,'');return {ok:false,out:'git maintenance stopped'};};
  expect(await packLooseObjects(repo,undefined,stopped)).toBe('stopped');
  expect(existsSync(lock)).toBe(false);
 });
});

test('ensureDashboardWith retries once after a timeout before spawning and spawns immediately on ECONNREFUSED',async()=>{
 const timeouts:number[]=[],sleeps:number[]=[];
 let spawned=0,attempt=0;
 await ensureDashboardWith({
  probe:async(ms)=>{timeouts.push(ms);if(++attempt===1){const err:any=new Error('The operation timed out.');err.name='TimeoutError';throw err;}return true;},
  sleep:async(ms)=>{sleeps.push(ms);},
  start:()=>{spawned++;return {pid:12345};},
  log:()=>{},
  waitTries:2,
 });
 expect(timeouts).toEqual([5000,10000]);
 expect(sleeps).toEqual([2000]);
 expect(spawned).toBe(0);

 // Non-timeout error (such as ECONNREFUSED) skips the retry wait and starts the server once.
 let refusedCalls=0,refusedSpawns=0;
 const refusedSleeps:number[]=[];
 await ensureDashboardWith({
  probe:async()=>{refusedCalls++;if(refusedCalls===1)throw new Error('Unable to connect (ECONNREFUSED)');return true;},
  sleep:async(ms)=>{refusedSleeps.push(ms);},
  start:()=>{refusedSpawns++;return {pid:54321};},
  log:()=>{},
  waitTries:2,
 });
 expect(refusedSpawns).toBe(1);
 expect(refusedSleeps).toEqual([1000]);
});

// The page files go to a public copy of the dashboard, and its privacy check refuses a file that names one of our accounts.
// A hit shows its file and line only, so the output of a failed run holds no name.
test('no file of the page names one of our accounts, not in a comment either',()=>{
 const owned=Object.keys(JSON.parse(readFileSync(join(dashDir,'../../fleet/owners.json'),'utf8')).accounts),names=[...new Set([...owned,...Object.values(NAMES).flat(),'IronKilt','AFKnight'])];
 expect(owned.length).toBeGreaterThan(10);
 const account=new RegExp('(?<![A-Za-z0-9])(?:'+names.map(n=>n.replace(/[^A-Za-z0-9]/g,c=>'\\'+c)).join('|')+'|\\w+haggis\\w*|haggis\\w+)(?![A-Za-z0-9])','i');
 const files=[...IMPORT_PAGE_FILES,'runelite-chrome.css',...readdirSync(SHARED_ASSETS_DIR).filter(f=>/\.(json|txt|css|js)$/.test(f)).map(f=>'client-assets/'+f)];
 const hits=files.flatMap(f=>readFileSync(join(dashDir,f),'utf8').split('\n').flatMap((line,i)=>account.test(line)?[f+':'+(i+1)]:[]));
 expect(account.test('4,356 ahead of '+owned[0]+'.')).toBe(true);
 expect(hits).toEqual([]);
});
