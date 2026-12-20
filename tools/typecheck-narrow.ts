// Type-checks the named files and their reverse importers (following re-exporting barrels transitively), not the
// whole project. Imported files are loaded for types, but their own diagnostics are reported only when they are
// targets; the full CI type check covers the rest. Uses a warm local TypeScript LanguageService daemon (`tools/tsc-daemon.mjs`)
// for sub-second checks across edits, with automatic fallback to `tools/fast-tsc.mjs`.
// Usage: bun tools/typecheck-narrow.ts [--native] [--heap MB] [--no-cache] [--no-daemon] [file ...]
// --native runs TypeScript 7 on the selected files and their imports, without the JS diagnostic cache.
//   No file: the changed and untracked files relative to the merge base with origin/master.
//   --heap  memory cap hint in MB (default 2560), bounded by available memory above the floor (tools/heavy-admission.ts).
// The whole-project check stays `bun run typecheck`. Run it on GitHub Actions CI.
import {createHash,randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,posix,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {COLLISION_DATA_SUFFIX,runTypecheck} from './fast-tsc.mjs';
import {DAEMON_PROTOCOL_VERSION,daemonScriptHash} from './tsc-daemon.mjs';
import {floorGB,freeGB,heapThatFits,sizedNote} from './heavy-admission';

const slash=(p:string)=>p.replace(/\\/g,'/');

// The TypeScript files in a list of git paths. The SDK submodule has its own project, so its files are left out.
export function tsFiles(lines:string[]):string[]{
    return [...new Set(lines.map(l=>slash(l.trim())).filter(l=>/\.tsx?$/.test(l)&&!l.startsWith('vendor/')))].sort();
}

const SCAN_ROOTS=['scripts','tools','packages','research'] as const;
const EXCLUDED_TS=new Set([
    'packages/dashboard/tools/export-item-icons.ts',
    'packages/dashboard/tools/export-world-map.ts',
]);
const SKIP_DIRS=new Set(['node_modules','vendor','.git','.practice','.claude','.superpowers','archive']);

// Changes to compiler config, lockfiles, ambient declarations, or typecheck runner scripts can affect any project file.
const FULL_PROJECT_FILES=new Set([
    'tsconfig.json',
    'package.json',
    'bun.lock',
    'tools/fast-tsc.mjs',
    'tools/fast-tsc.d.mts',
    'tools/tsc-daemon.mjs',
    'tools/tsc-daemon.d.mts',
]);

export function isFullProjectTrigger(relPath:string):boolean{
    const p=slash(relPath.trim());
    if(!p)return false;
    if(FULL_PROJECT_FILES.has(p))return true;
    return /\.d\.[cm]?ts$/i.test(p)&&!p.startsWith('vendor/');
}

/** Lists project TypeScript source files matching root tsconfig coverage. */
export function projectTsFiles(root:string):string[]{
    const out:string[]=[];
    const walk=(absDir:string,relDir:string)=>{
        if(!existsSync(absDir))return;
        for(const e of readdirSync(absDir,{withFileTypes:true})){
            if(SKIP_DIRS.has(e.name))continue;
            const rel=relDir?`${relDir}/${e.name}`:e.name;
            if(e.isDirectory()){
                if(relDir==='research')continue;
                walk(join(absDir,e.name),rel);
            }else if(/\.tsx?$/.test(e.name)&&!EXCLUDED_TS.has(rel)){
                out.push(rel);
            }
        }
    };
    for(const r of SCAN_ROOTS)walk(join(root,r),r);
    return out.sort();
}

// Matches relative ES import/export, dynamic import(), and require() including '.' and '..'.
const RE_REL_SPEC=/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"](\.{1,2}(?:\/[^'"]*)?)['"]/g;
const RE_REEXPORT_SPEC=/\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s*['"](\.{1,2}(?:\/[^'"]*)?)['"]/g;
// Matches `import ... from './rel'` bindings and local `export { ... }` / `export default id` for two-statement barrels.
const RE_IMPORT_BINDINGS=/\bimport\s+(?:type\s+)?([^;'"\n]+?)\s+from\s*['"](\.{1,2}(?:\/[^'"]*)?)['"]/g;
const RE_LOCAL_EXPORT_BRACES=/\bexport\s+(?:type\s+)?\{([^}]*)\}(?!\s*from\b)/g;
const RE_LOCAL_EXPORT_DEFAULT=/\bexport\s+default\s+([A-Za-z_$][\w$]*)\b/g;

function resolveRelImport(fromFile:string,spec:string):string[]{
    const joined=posix.normalize(posix.join(posix.dirname(fromFile),spec));
    if(joined.startsWith('../')||joined==='..')return [];
    const out=new Set<string>([joined]);
    const stem=joined.replace(/\.(?:[cm]?js|tsx?)$/,'');
    for(const c of [stem,`${stem}.ts`,`${stem}.tsx`,`${stem}.mjs`,`${stem}.cjs`,`${stem}.js`,`${stem}.json`,`${stem}/index.ts`,`${stem}/index.tsx`]){
        out.add(c);
    }
    return [...out];
}

type ImportGraphEntry={mtimeMs:number;size:number;specs:string[];reExportSpecs:string[]};
type ImportGraphCache={version:2;files:Record<string,ImportGraphEntry>};

function parseImportedIdentifiers(clause:string):string[]{
    const names:string[]=[];
    const cleaned=clause.replace(/\/\*[\s\S]*?\*\//g,'').trim();
    const braceStart=cleaned.indexOf('{');
    const braceEnd=cleaned.lastIndexOf('}');
    const outer=braceStart>=0&&braceEnd>braceStart
        ?`${cleaned.slice(0,braceStart)},${cleaned.slice(braceEnd+1)}`
        :cleaned;
    for(const part of outer.split(',')){
        const t=part.trim();
        if(!t)continue;
        const star=/^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(t);
        if(star){names.push(star[1]!);continue;}
        if(/^[A-Za-z_$][\w$]*$/.test(t))names.push(t);
    }
    if(braceStart>=0&&braceEnd>braceStart){
        const inner=cleaned.slice(braceStart+1,braceEnd);
        for(const part of inner.split(',')){
            const t=part.replace(/^\s*type\s+/,'').trim();
            if(!t)continue;
            const asMatch=/^[A-Za-z_$][\w$]*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(t);
            if(asMatch){names.push(asMatch[1]!);continue;}
            if(/^[A-Za-z_$][\w$]*$/.test(t))names.push(t);
        }
    }
    return names;
}

function extractSpecs(text:string):{specs:string[];reExportSpecs:string[]}{
    const specs:string[]=[];
    const reExportSet=new Set<string>();
    if(text.includes('from')||text.includes('import')||text.includes('require')){
        RE_REL_SPEC.lastIndex=0;
        let match:RegExpExecArray|null;
        while((match=RE_REL_SPEC.exec(text))!==null)specs.push(match[1]!);
    }
    if(text.includes('export')){
        if(text.includes('from')){
            RE_REEXPORT_SPEC.lastIndex=0;
            let match:RegExpExecArray|null;
            while((match=RE_REEXPORT_SPEC.exec(text))!==null)reExportSet.add(match[1]!);
        }
        // Detect two-statement re-exports (`import { x } from './leaf'; export { x };` or `export default x`).
        const localExports=new Set<string>();
        RE_LOCAL_EXPORT_BRACES.lastIndex=0;
        let m:RegExpExecArray|null;
        while((m=RE_LOCAL_EXPORT_BRACES.exec(text))!==null){
            for(const part of m[1]!.split(',')){
                const cleaned=part.replace(/^\s*type\s+/,'').trim();
                const id=/^([A-Za-z_$][\w$]*)/.exec(cleaned)?.[1];
                if(id)localExports.add(id);
            }
        }
        RE_LOCAL_EXPORT_DEFAULT.lastIndex=0;
        while((m=RE_LOCAL_EXPORT_DEFAULT.exec(text))!==null)localExports.add(m[1]!);
        if(localExports.size&&text.includes('from')){
            RE_IMPORT_BINDINGS.lastIndex=0;
            while((m=RE_IMPORT_BINDINGS.exec(text))!==null){
                const importedIds=parseImportedIdentifiers(m[1]!);
                if(importedIds.some(id=>localExports.has(id)))reExportSet.add(m[2]!);
            }
        }
    }
    return {specs,reExportSpecs:[...reExportSet]};
}

function readImportSpecs(
    root:string,
    candidates:readonly string[],
    graphCachePath?:string,
):Map<string,{specs:string[];reExportSpecs:string[]}>{
    let disk:ImportGraphCache={version:2,files:{}};
    if(graphCachePath&&existsSync(graphCachePath)){
        try{
            const parsed=JSON.parse(readFileSync(graphCachePath,'utf8')) as ImportGraphCache;
            if(parsed?.version===2&&parsed.files&&typeof parsed.files==='object')disk=parsed;
        }catch{/* cold graph cache */}
    }
    const result=new Map<string,{specs:string[];reExportSpecs:string[]}>();
    let dirty=false;
    for(const file of candidates){
        const rel=slash(file);
        const abs=resolve(root,rel);
        let st;
        try{st=statSync(abs);}catch{continue;}
        const cached=disk.files[rel];
        if(cached&&cached.mtimeMs===st.mtimeMs&&cached.size===st.size){
            result.set(rel,{specs:cached.specs,reExportSpecs:cached.reExportSpecs});
            continue;
        }
        let text:string;
        try{text=readFileSync(abs,'utf8');}catch{continue;}
        const extracted=extractSpecs(text);
        result.set(rel,extracted);
        disk.files[rel]={mtimeMs:st.mtimeMs,size:st.size,...extracted};
        dirty=true;
    }
    if(dirty&&graphCachePath){
        try{writeAtomicJson(graphCachePath,disk);}catch{/* optional cache */}
    }
    return result;
}

/** Finds project TypeScript files that directly import any file in `targetFiles` (1-hop reverse dependents). */
export function reverseImporters(
    targetFiles:readonly string[],
    root:string,
    candidateFiles?:readonly string[],
    graphCachePath?:string,
):string[]{
    const targets=new Set(targetFiles.map(slash));
    if(!targets.size)return [];
    const candidates=candidateFiles??projectTsFiles(root);
    const specMap=readImportSpecs(root,candidates,graphCachePath);
    const out:string[]=[];
    for(const [rel,{specs}] of specMap){
        if(targets.has(rel))continue;
        if(specs.some(s=>resolveRelImport(rel,s).some(c=>targets.has(c))))out.push(rel);
    }
    return out.sort();
}

/**
 * Expands changed/named files with their reverse importers, following re-exporting barrel modules transitively
 * so breaking an exported type behind a barrel (`leaf -> barrel -> caller`) checks every downstream caller.
 */
export function expandWithReverseImporters(
    files:readonly string[],
    root:string,
    candidateFiles?:readonly string[],
    graphCachePath?:string,
):string[]{
    const base=[...new Set(files.map(f=>slash(f.trim())).filter(Boolean))].sort();
    if(!base.length)return [];
    const candidates=candidateFiles??projectTsFiles(root);
    const specMap=readImportSpecs(root,candidates,graphCachePath);

    // The queue only visits changed paths and files with re-exports. Don't allocate
    // adjacency sets for every possible extension of every other import.
    const reachable=new Set(base);
    for(const [rel,entry] of specMap)if(entry.reExportSpecs.length)reachable.add(rel);
    const revAll=new Map<string,Set<string>>();
    const revReExport=new Map<string,Set<string>>();
    const addEdge=(map:Map<string,Set<string>>,target:string,importer:string)=>{
        if(!reachable.has(target))return;
        let s=map.get(target);
        if(!s){s=new Set();map.set(target,s);}
        s.add(importer);
    };
    for(const [rel,{specs,reExportSpecs}] of specMap){
        for(const s of specs)for(const c of resolveRelImport(rel,s))addEdge(revAll,c,rel);
        for(const s of reExportSpecs)for(const c of resolveRelImport(rel,s))addEdge(revReExport,c,rel);
    }

    const result=new Set<string>(base.filter(f=>/\.tsx?$/.test(f)&&!f.startsWith('vendor/')));
    // Seed queue with all changed files (including deleted, json, vendor) whose direct importers must be checked.
    const queue:string[]=[...base];
    const expandedBarrels=new Set<string>(base);
    while(queue.length){
        const cur=queue.shift()!;
        const direct=revAll.get(cur);
        if(direct){
            for(const imp of direct)result.add(imp);
        }
        // Any module that re-exports `cur` is a barrel: keep expanding its own importers transitively.
        const barrels=revReExport.get(cur);
        if(barrels){
            for(const b of barrels){
                result.add(b);
                if(!expandedBarrels.has(b)){
                    expandedBarrels.add(b);
                    queue.push(b);
                }
            }
        }
    }
    return [...result].sort();
}

// The files to check for a list of changed paths. A deleted or renamed-away path stays a reverse-import target, so the
// files that still import it are checked; config/declaration changes trigger a full-project check; only paths on disk
// go to the compiler.
export function narrowTargets(
    listed:readonly string[],
    root:string,
    candidateFiles?:readonly string[],
    graphCachePath?:string,
):{changed:string[];deleted:string[];files:string[];fullProject?:boolean}{
    const onDisk=(f:string)=>existsSync(resolve(root,f));
    const cleaned=[...new Set(listed.map(l=>slash(l.trim())).filter(Boolean))].sort();
    const candidates=candidateFiles??projectTsFiles(root);
    const allTs=tsFiles(cleaned).filter(f=>!EXCLUDED_TS.has(f));

    if(cleaned.some(isFullProjectTrigger)){
        return {
            changed:allTs.filter(onDisk),
            deleted:allTs.filter(f=>!onDisk(f)),
            files:candidates.filter(onDisk).sort(),
            fullProject:true,
        };
    }

    // Include imported non-TS assets (.json) and vendor/rs-sdk edits as reverse-import seeds without adding them as TS targets.
    const importSeeds=cleaned.filter(p=>
        (!EXCLUDED_TS.has(p)&&/\.tsx?$/.test(p)&&!p.startsWith('vendor/'))
        ||/\.json$/i.test(p)
        ||(p.startsWith('vendor/')&&/\.(?:tsx?|[cm]?js|json)$/i.test(p)),
    );
    const expanded=expandWithReverseImporters(importSeeds,root,candidates,graphCachePath)
        .filter(f=>!EXCLUDED_TS.has(f)&&onDisk(f));
    return {
        changed:allTs.filter(onDisk),
        deleted:allTs.filter(f=>!onDisk(f)),
        files:expanded,
    };
}

// A project file that takes the compiler options of the root project and checks only `files`. The paths are absolute,
// because `.practice` can be a link to the folder of a different checkout.
export function narrowConfig(root:string,files:string[],typeRoot:string,buildInfoFile?:string){
    return {
        extends:slash(join(root,'tsconfig.json')),
        compilerOptions:{
            typeRoots:[slash(typeRoot)],
            ...(buildInfoFile?{incremental:true,tsBuildInfoFile:slash(buildInfoFile)}:{}),
        },
        include:[] as string[],
        files:files.map(f=>slash(resolve(root,f))),
    };
}

export async function compilerModules(root:string,mainRoot:()=>string|Promise<string>):Promise<string|undefined>{
    const local=join(root,'node_modules');
    if(existsSync(join(local,'typescript','lib','tsc.js')))return local;
    const main=join(await mainRoot(),'node_modules');
    return existsSync(join(main,'typescript','lib','tsc.js'))?main:undefined;
}

type PassCacheEntry={files:string[];deps:string[];digest:string;at:number};
type PassCacheFile={version:1;entries:Record<string,PassCacheEntry>};
const PASS_CACHE_MAX=16;

function writeAtomicJson(filePath:string,value:unknown):void{
    mkdirSync(dirname(filePath),{recursive:true});
    const tmp=`${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tmp,JSON.stringify(value,null,1));
    renameSync(tmp,filePath);
}

function hashBytes(h:ReturnType<typeof createHash>,absPath:string):boolean{
    try{
        const bytes=readFileSync(absPath);
        h.update(slash(absPath));
        h.update('\0');
        h.update(bytes);
        h.update('\0');
        return true;
    }catch{
        return false;
    }
}

export function computeNarrowDigest(
    root:string,
    files:readonly string[],
    deps:readonly string[],
    modules:string,
    candidateFiles:readonly string[]=projectTsFiles(root),
):string|null{
    const h=createHash('sha256');
    h.update('v3\0');
    h.update(slash(resolve(root)));
    h.update('\0');
    h.update(slash(resolve(modules)));
    h.update('\0');
    for(const f of files){h.update(slash(f));h.update('\0');}
    h.update('|candidates|\0');
    for(const f of candidateFiles){h.update(slash(f));h.update('\0');}
    h.update('|meta|\0');
    for(const meta of ['tsconfig.json','package.json','bun.lock','tools/fast-tsc.mjs','tools/fast-tsc.d.mts','tools/tsc-daemon.mjs','tools/tsc-daemon.d.mts']){
        const p=join(root,meta);
        if(existsSync(p)){if(!hashBytes(h,p))return null;}
        else{h.update(meta);h.update(':missing\0');}
    }
    h.update('|deps|\0');
    const sortedDeps=[...new Set(deps.map(d=>slash(resolve(root,d))))].filter(d=>!d.endsWith(COLLISION_DATA_SUFFIX)).sort();
    for(const dep of sortedDeps){
        if(!hashBytes(h,dep))return null;
    }
    return h.digest('hex');
}

function readPassCache(cachePath:string):PassCacheFile{
    try{
        const parsed=JSON.parse(readFileSync(cachePath,'utf8')) as PassCacheFile;
        if(parsed?.version===1&&parsed.entries&&typeof parsed.entries==='object')return parsed;
    }catch{/* cold cache */}
    return {version:1,entries:{}};
}

function writePassCache(cachePath:string,cache:PassCacheFile):void{
    const sorted=Object.entries(cache.entries).sort((a,b)=>b[1].at-a[1].at).slice(0,PASS_CACHE_MAX);
    writeAtomicJson(cachePath,{version:1,entries:Object.fromEntries(sorted)});
}

type DaemonState={version:number;scriptHash?:string;pid:number;port:number;token:string;root:string;tsconfigPath:string;modulesDir:string};

function readDaemonState(statePath:string,root:string,modules:string,expectedScriptHash:string):{state:DaemonState|null;stale:DaemonState|null}{
    try{
        const s=JSON.parse(readFileSync(statePath,'utf8')) as DaemonState;
        if(!s||!Number.isInteger(s.port)||s.port<=0||typeof s.token!=='string')return {state:null,stale:null};
        if(
            s.version===DAEMON_PROTOCOL_VERSION
            &&s.scriptHash===expectedScriptHash
            &&s.root===slash(resolve(root))
            &&s.modulesDir===slash(resolve(modules))
        )return {state:s,stale:null};
        return {state:null,stale:s};
    }catch{/* no daemon */}
    return {state:null,stale:null};
}

async function queryWarmDaemon(opts:{
    root:string;
    modules:string;
    cacheDir:string;
    heapLimit:number;
    targetFiles:string[];
    allFiles:string[];
    spawnIfMissing:boolean;
}):Promise<{exitCode:number;diagnosticsText:string;loadedFiles:string[];warm:boolean}|null>{
    const statePath=join(opts.cacheDir,'daemon.json');
    const expectedScriptHash=daemonScriptHash();
    const postCheck=async (state:DaemonState)=>{
        const res=await fetch(`http://127.0.0.1:${state.port}/check`,{
            method:'POST',
            headers:{'content-type':'application/json','x-tsc-token':state.token},
            body:JSON.stringify({targetFiles:opts.targetFiles,allFiles:opts.allFiles,pretty:false}),
            signal:AbortSignal.timeout(120_000),
        });
        if(!res.ok)return null;
        return (await res.json()) as {exitCode:number;diagnosticsText:string;loadedFiles:string[]};
    };

    const {state:existing,stale}=readDaemonState(statePath,opts.root,opts.modules,expectedScriptHash);
    if(existing){
        try{
            const hit=await postCheck(existing);
            if(hit)return {...hit,warm:true};
        }catch{/* dead daemon, respawn below */}
    }else if(stale){
        // Script hash or protocol version changed: stop stale daemon before starting a fresh one.
        await fetch(`http://127.0.0.1:${stale.port}/shutdown`,{
            method:'POST',
            headers:{'x-tsc-token':stale.token},
            signal:AbortSignal.timeout(1_500),
        }).catch(()=>{});
    }
    if(!opts.spawnIfMissing)return null;

    mkdirSync(opts.cacheDir,{recursive:true});
    try{rmSync(statePath,{force:true});}catch{/* ignore */}
    try{
        const child=Bun.spawn(
            [
                'node',
                join(import.meta.dir,'tsc-daemon.mjs'),
                '--root',opts.root,
                '--tsconfig',join(opts.root,'tsconfig.json'),
                '--modules',opts.modules,
                '--state',statePath,
            ],
            {
                env:{...process.env,NODE_OPTIONS:`--max-old-space-size=${opts.heapLimit}`},
                stdout:'ignore',
                stderr:'ignore',
                stdin:'ignore',
                windowsHide:true,
            },
        );
        child.unref();
    }catch{
        return null;
    }

    const deadline=Date.now()+4_000;
    while(Date.now()<deadline){
        const {state:started}=readDaemonState(statePath,opts.root,opts.modules,expectedScriptHash);
        if(started){
            try{
                const hit=await postCheck(started);
                if(hit)return {...hit,warm:false};
            }catch{/* retry until listening */}
        }
        await Bun.sleep(40);
    }
    return null;
}

export async function shutdownWarmDaemon(cacheDir:string):Promise<void>{
    const statePath=join(cacheDir,'daemon.json');
    try{
        const s=JSON.parse(readFileSync(statePath,'utf8')) as DaemonState;
        if(s?.port&&s?.token){
            await fetch(`http://127.0.0.1:${s.port}/shutdown`,{
                method:'POST',
                headers:{'x-tsc-token':s.token},
                signal:AbortSignal.timeout(2_000),
            }).catch(()=>{});
        }
    }catch{/* already stopped */}
}

function runColdFastTsc(opts:{
    inProcess?:boolean;
    root:string;
    dir:string;
    files:string[];
    modules:string;
    limit:number;
}):{exitCode:number;diagText:string;loadedFiles:string[]}{
    mkdirSync(opts.dir,{recursive:true});
    const nonce=`${process.pid}-${randomBytes(4).toString('hex')}`;
    const config=join(opts.dir,`tsconfig-${nonce}.json`);
    const targetsPath=join(opts.dir,`targets-${nonce}.json`);
    const loadedPath=join(opts.dir,`loaded-${nonce}.json`);
    const targetFiles=opts.files.map(f=>resolve(opts.root,f));

    try{
        writeFileSync(config,JSON.stringify(narrowConfig(opts.root,opts.files,join(opts.modules,'@types'),join(opts.dir,'tsconfig.tsbuildinfo')),null,1));
        if(opts.inProcess){
            const res=runTypecheck({tsconfigPath:config,targetFiles,modulesDir:opts.modules});
            return {exitCode:res.exitCode,diagText:res.diagnosticsText,loadedFiles:res.loadedFiles};
        }
        writeFileSync(targetsPath,JSON.stringify(targetFiles));

        let exitCode:number|null=null;
        let diagText='';
        let loadedFiles:string[]=[];
        try{
            const run=Bun.spawnSync(
                ['node',join(import.meta.dir,'fast-tsc.mjs'),'-p',config,'--modules',opts.modules,'--targets',targetsPath,'--loaded-out',loadedPath,'--pretty','false'],
                {env:{...process.env,NODE_OPTIONS:`--max-old-space-size=${opts.limit}`},stdout:'pipe',stderr:'pipe',windowsHide:true},
            );
            if(run.exitCode!==null&&run.exitCode!==undefined){
                exitCode=run.exitCode;
                const out=run.stdout?.toString()??'';
                const err=run.stderr?.toString()??'';
                diagText=out&&err?`${out}\n${err}`:out||err;
                if(exitCode===0){
                    try{
                        const parsed=JSON.parse(readFileSync(loadedPath,'utf8'));
                        if(Array.isArray(parsed))loadedFiles=parsed.map(String);
                    }catch{/* missing loaded-out skips cache */}
                }
            }
        }catch{/* node spawn unavailable, fall back to in-process runTypecheck */}

        if(exitCode===null){
            const res=runTypecheck({tsconfigPath:config,targetFiles,modulesDir:opts.modules});
            exitCode=res.exitCode;
            diagText=res.diagnosticsText;
            loadedFiles=res.loadedFiles;
        }
        return {exitCode,diagText,loadedFiles};
    }finally{
        for(const p of [config,targetsPath,loadedPath])try{rmSync(p,{force:true});}catch{/* ignore */}
    }
}

export type NarrowCheckResult={
    exitCode:number;
    cached:boolean;
    daemon?:boolean;
    changed:string[];
    deleted:string[];
    files:string[];
    elapsedMs:number;
    admissionNote?:string;
};

export function runNarrowCheck(opts:{
    /** For bounded fixtures. The CLI keeps its heap-limited compiler process. */
    inProcess?:boolean;
    root:string;
    listed:readonly string[];
    modules:string;
    cacheDir?:string;
    heap?:number;
    noCache?:boolean;
    onDiagnosticText?:(text:string)=>void;
}):NarrowCheckResult{
    const t0=performance.now();
    const dir=opts.cacheDir??join(opts.root,'.practice','typecheck-narrow');
    const graphCachePath=opts.noCache?undefined:join(dir,'import-graph.json');
    const candidates=projectTsFiles(opts.root);
    const {changed,deleted,files}=narrowTargets(opts.listed,opts.root,candidates,graphCachePath);
    if(!files.length){
        return {exitCode:0,cached:false,changed,deleted,files,elapsedMs:performance.now()-t0};
    }
    const passCachePath=join(dir,'pass-cache.json');
    const targetKey=createHash('sha256').update(files.join('\0')).digest('hex').slice(0,24);

    if(!opts.noCache){
        const cache=readPassCache(passCachePath);
        const hit=cache.entries[targetKey];
        if(hit){
            const digest=computeNarrowDigest(opts.root,files,hit.deps,opts.modules,candidates);
            if(digest!==null&&digest===hit.digest){
                hit.at=Date.now();
                try{writePassCache(passCachePath,cache);}catch{/* cache write is optional */}
                return {exitCode:0,cached:true,changed,deleted,files,elapsedMs:performance.now()-t0};
            }
        }
    }

    const heap=opts.heap??2560,free=freeGB(),floor=floorGB(opts.root),limit=heapThatFits(heap,free,floor);
    const admissionNote=limit<heap?sizedNote('typecheck-narrow',`a ${limit} MB heap`,`${heap} MB`,free,floor):undefined;
    const {exitCode,diagText,loadedFiles}=runColdFastTsc({root:opts.root,dir,files,modules:opts.modules,limit,inProcess:opts.inProcess});

    if(diagText)opts.onDiagnosticText?.(diagText);
    if(exitCode===0&&!opts.noCache&&loadedFiles.length){
        const deps=loadedFiles.filter(f=>!f.endsWith(COLLISION_DATA_SUFFIX));
        const digest=computeNarrowDigest(opts.root,files,deps,opts.modules,candidates);
        if(digest!==null){
            const cache=readPassCache(passCachePath);
            cache.entries[targetKey]={files,deps,digest,at:Date.now()};
            try{writePassCache(passCachePath,cache);}catch{/* cache write is optional */}
        }
    }
    return {exitCode,cached:false,changed,deleted,files,elapsedMs:performance.now()-t0,admissionNote};
}

/** Async narrow check that uses the warm persistent TypeScript daemon when available, falling back cleanly to fast-tsc. */
export async function runNarrowCheckAsync(opts:{
    root:string;
    listed:readonly string[];
    modules:string;
    native?:boolean;
    cacheDir?:string;
    heap?:number;
    noCache?:boolean;
    daemon?:boolean;
    onDiagnosticText?:(text:string)=>void;
}):Promise<NarrowCheckResult>{
    const t0=performance.now();
    const dir=opts.cacheDir??join(opts.root,'.practice','typecheck-narrow');
    const graphCachePath=opts.noCache?undefined:join(dir,'import-graph.json');
    const candidates=projectTsFiles(opts.root);
    const {changed,deleted,files}=narrowTargets(opts.listed,opts.root,candidates,graphCachePath);
    if(!files.length){
        return {exitCode:0,cached:false,changed,deleted,files,elapsedMs:performance.now()-t0};
    }
    const heap=opts.heap??2560,free=freeGB(),floor=floorGB(opts.root),limit=heapThatFits(heap,free,floor);
    const admissionNote=limit<heap?sizedNote('typecheck-narrow',`a ${limit} MB heap`,`${heap} MB`,free,floor):undefined;
    if(opts.native){
        const config=join(dir,`native-${randomBytes(8).toString('hex')}.json`);
        mkdirSync(dir,{recursive:true});
        try{
            const project=narrowConfig(opts.root,files,join(opts.modules,'@types'));
            writeFileSync(config,JSON.stringify(project));
            // Resolve the same binary as the package launcher without a second runtime.
            const pkg=join(opts.modules,'typescript-native');
            let compiler=['node',join(pkg,'bin','tsc')];
            try{
                const {default:getExePath}=await import(pathToFileURL(join(pkg,'lib','getExePath.js')).href);
                compiler=[getExePath()];
            }catch{/* Fall back to the package launcher for other layouts. */}
            const result=Bun.spawnSync([...compiler,'-p',config,'--pretty','false'],{
                cwd:opts.root,windowsHide:true,stdout:'pipe',stderr:'pipe',
                env:{...process.env,GOMEMLIMIT:`${limit}MiB`},
            });
            opts.onDiagnosticText?.(result.stdout.toString()+result.stderr.toString());
            return {exitCode:result.exitCode??1,cached:false,changed,deleted,files,elapsedMs:performance.now()-t0,admissionNote};
        }finally{rmSync(config,{force:true});}
    }
    const passCachePath=join(dir,'pass-cache.json');
    const targetKey=createHash('sha256').update(files.join('\0')).digest('hex').slice(0,24);

    if(!opts.noCache){
        const cache=readPassCache(passCachePath);
        const hit=cache.entries[targetKey];
        if(hit){
            const digest=computeNarrowDigest(opts.root,files,hit.deps,opts.modules,candidates);
            if(digest!==null&&digest===hit.digest){
                hit.at=Date.now();
                try{writePassCache(passCachePath,cache);}catch{/* cache write is optional */}
                return {exitCode:0,cached:true,changed,deleted,files,elapsedMs:performance.now()-t0};
            }
        }
    }

    let exitCode:number;
    let diagText:string;
    let loadedFiles:string[];
    let usedDaemon=false;

    const wantDaemon=opts.daemon??(process.env.TSC_DAEMON!=='0'&&!process.env.CI);
    const daemonRes=wantDaemon
        ?await queryWarmDaemon({
            root:opts.root,
            modules:opts.modules,
            cacheDir:dir,
            heapLimit:limit,
            targetFiles:files,
            allFiles:candidates,
            spawnIfMissing:true,
        })
        :null;

    if(daemonRes){
        exitCode=daemonRes.exitCode;
        diagText=daemonRes.diagnosticsText;
        loadedFiles=daemonRes.loadedFiles;
        usedDaemon=true;
    }else{
        const cold=runColdFastTsc({root:opts.root,dir,files,modules:opts.modules,limit});
        exitCode=cold.exitCode;
        diagText=cold.diagText;
        loadedFiles=cold.loadedFiles;
    }

    if(diagText)opts.onDiagnosticText?.(diagText);
    if(exitCode===0&&!opts.noCache&&loadedFiles.length){
        const deps=loadedFiles.filter(f=>!f.endsWith(COLLISION_DATA_SUFFIX));
        const digest=computeNarrowDigest(opts.root,files,deps,opts.modules,candidates);
        if(digest!==null){
            const cache=readPassCache(passCachePath);
            cache.entries[targetKey]={files,deps,digest,at:Date.now()};
            try{writePassCache(passCachePath,cache);}catch{/* cache write is optional */}
        }
    }
    return {exitCode,cached:false,daemon:usedDaemon,changed,deleted,files,elapsedMs:performance.now()-t0,admissionNote};
}

if(import.meta.main){
    const started=performance.now();
    const root=join(import.meta.dir,'..'),argv=process.argv.slice(2);
    if(argv.includes('--help')||argv.includes('-h')){console.log('Usage: bun tools/typecheck-narrow.ts [--native] [--heap MB] [--no-cache] [--no-daemon] [file ...]');process.exit(0);}
    const nativeIdx=argv.indexOf('--native');
    const native=nativeIdx>=0?(argv.splice(nativeIdx,1),true):false;
    const h=argv.indexOf('--heap');
    const heap=h>=0?Number(argv.splice(h,2)[1]):2560;
    if(!Number.isInteger(heap)||heap<256){console.error('typecheck-narrow: --heap needs a number of MB, 256 or more');process.exit(2);}
    const noCacheIdx=argv.indexOf('--no-cache');
    const noCache=noCacheIdx>=0?(argv.splice(noCacheIdx,1),true):false;
    const noDaemonIdx=argv.indexOf('--no-daemon');
    const noDaemon=noDaemonIdx>=0?(argv.splice(noDaemonIdx,1),true):false;
    // A git command that fails must stop the check. An empty file list from a failed command reads as "nothing to check".
    const git=async(...a:string[])=>{
        const r=Bun.spawn(['git','-C',root,...a],{stdout:'pipe',stderr:'pipe',windowsHide:true});
        const [stdout,stderr,code]=await Promise.all([new Response(r.stdout).text(),new Response(r.stderr).text(),r.exited]);
        if(code!==0){console.error(`typecheck-narrow: git ${a.join(' ')} failed: ${stderr.trim()}\nFetch origin/master (git fetch origin master), or name the files to check.`);process.exit(2);}
        return stdout;
    };
    // --no-renames lists a rename as the deleted old path and the added new path, so importers of the old path are checked.
    const listed=argv.length?argv:(await Promise.all([
        git('diff','-z','--name-only','--no-renames','--merge-base','origin/master'),
        git('ls-files','-z','--others','--exclude-standard'),
    ])).flatMap(paths=>paths.split('\0'));
    // A worktree with no install uses the compiler of the main checkout.
    const modules=await compilerModules(root,async()=>dirname(resolve(root,(await git('rev-parse','--git-common-dir')).trim())));
    if(!modules){console.error(`typecheck-narrow: node_modules/typescript is missing in ${root} and its main checkout. Run bun install.`);process.exit(2);}
    const out=await runNarrowCheckAsync({
        root,
        listed,
        modules,
        native,
        heap,
        noCache,
        daemon:noDaemon?false:undefined,
        onDiagnosticText:text=>process.stdout.write(text),
    });
    if(!out.files.length){console.log(`typecheck-narrow: no changed .ts file${out.deleted.length?` and no importer of ${out.deleted.length} deleted`:''}, nothing to check`);process.exit(0);}
    if(out.admissionNote)console.log(out.admissionNote);
    const elapsed=performance.now()-started;
    const secs=elapsed<1000?`${Math.round(elapsed)} ms`:`${(elapsed/1000).toFixed(2)} s`;
    const tag=out.cached?', cached':out.daemon?', warm-daemon':'';
    console.log(`typecheck-narrow: ${out.changed.length} changed + ${out.deleted.length?`${out.deleted.length} deleted + `:''}${out.files.length-out.changed.length} reverse importers (${out.files.length} total${tag}), exit ${out.exitCode}, ${secs}`);
    process.exit(out.exitCode);
}

