// Type-checks the named files and their reverse importers (following re-exporting barrels transitively), not the whole
// project. The compiler also checks each file that these import, so an error there fails the check too. The full type
// check in CI covers the rest. The compiler is native TypeScript 7 (tools/fast-tsc.mjs).
// A pass is kept: the same files with the same content pass again with no compiler.
// Usage: bun tools/typecheck-narrow.ts [--no-cache] [file ...]
//   No file: the changed and untracked files relative to the merge base with origin/master.
// Exit code 0: pass. 1 or 2: fail. 3: not run, because too little memory is free beside the live fleet.
// The whole-project check is `bun run typecheck`. Run it on GitHub Actions CI.
import {createHash,randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,posix,resolve} from 'node:path';
import {releaseLease,takeLease} from '../packages/core/src/controllers';
import {FREE_FLOOR_GB} from '../packages/core/src/memory';
import {collisionStub,runNative} from './fast-tsc.mjs';
import {freeGB,mainCheckout,swarmRuns} from './heavy-admission';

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
export function narrowConfig(root:string,files:string[],typeRoot:string){
    return {
        extends:slash(join(root,'tsconfig.json')),
        compilerOptions:{typeRoots:[slash(typeRoot)]},
        include:[] as string[],
        files:files.map(f=>slash(resolve(root,f))),
    };
}

export async function compilerModules(root:string,mainRoot:()=>string|Promise<string>):Promise<string|undefined>{
    const installed=(modules:string)=>existsSync(join(modules,'typescript-native','package.json'));
    const local=join(root,'node_modules');
    if(installed(local))return local;
    const main=join(await mainRoot(),'node_modules');
    return installed(main)?main:undefined;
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
    for(const meta of FULL_PROJECT_FILES){
        const p=join(root,meta);
        if(existsSync(p)){if(!hashBytes(h,p))return null;}
        else{h.update(meta);h.update(':missing\0');}
    }
    h.update('|deps|\0');
    const sortedDeps=[...new Set(deps.map(d=>slash(resolve(root,d))))].sort();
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

// The memory that the compiler holds for some seconds: for a list of files, and for the whole project.
const CHECK_GB=1.5,PROJECT_GB=4;
// On the PC of the fleet one check runs at a time, and it leaves free what the live run needs at a stage edge
// (FREE_FLOOR_GB + 0.5, scripts/ironman-live-run/live-runner.ts). Returns the end of the turn, or why there is no turn.
export async function takeTurn(root:string,gb:number,deps:{swarm?:boolean;free?:()=>number;waitMs?:number}={}):Promise<(()=>void)|string>{
    const main=mainCheckout(root);
    if(!(deps.swarm??swarmRuns(main)))return ()=>{};
    const lock=join(main,'.practice','typecheck-narrow.lock'),until=Date.now()+(deps.waitMs??60_000);
    for(const need=FREE_FLOOR_GB+0.5+gb;;await Bun.sleep(500)){
        const free=(deps.free??freeGB)();
        if(free>=need&&takeLease(lock,process.pid,{staleMs:120_000}))return ()=>releaseLease(lock);
        if(Date.now()>=until)return free<need?`${free.toFixed(1)} GiB is free, and beside the live fleet the check needs ${need} GiB`:'a different check runs';
    }
}

export type NarrowCheckResult={
    exitCode:number;
    cached:boolean;
    refused?:string;
    changed:string[];
    deleted:string[];
    files:string[];
};

export async function runNarrowCheck(opts:{
    root:string;
    listed:readonly string[];
    modules:string;
    cacheDir?:string;
    noCache?:boolean;
    onDiagnosticText?:(text:string)=>void;
}):Promise<NarrowCheckResult>{
    const dir=opts.cacheDir??join(opts.root,'.practice','typecheck-narrow');
    const candidates=projectTsFiles(opts.root);
    const {changed,deleted,files,fullProject}=narrowTargets(opts.listed,opts.root,candidates,opts.noCache?undefined:join(dir,'import-graph.json'));
    const result=(exitCode:number,more:{cached?:boolean;refused?:string}={})=>({cached:false,...more,exitCode,changed,deleted,files});
    if(!files.length)return result(0);

    const passCachePath=join(dir,'pass-cache.json');
    const targetKey=createHash('sha256').update(files.join('\0')).digest('hex').slice(0,24);
    const keep=(entry:PassCacheEntry)=>{
        const cache=readPassCache(passCachePath);
        cache.entries[targetKey]=entry;
        try{writePassCache(passCachePath,cache);}catch{/* cache write is optional */}
    };
    const digestOf=(deps:readonly string[])=>computeNarrowDigest(opts.root,files,deps,opts.modules,candidates);
    if(!opts.noCache){
        const hit=readPassCache(passCachePath).entries[targetKey];
        if(hit&&digestOf(hit.deps)===hit.digest){
            keep({...hit,at:Date.now()});
            return result(0,{cached:true});
        }
    }

    const turn=await takeTurn(opts.root,fullProject?PROJECT_GB:CHECK_GB);
    if(typeof turn==='string')return result(3,{refused:turn});
    const run=await runNative({root:opts.root,project:narrowConfig(opts.root,files,join(opts.modules,'@types')),modulesDir:opts.modules,listFiles:!opts.noCache}).finally(turn);
    if(run.diagnosticsText)opts.onDiagnosticText?.(run.diagnosticsText);
    if(run.exitCode===0&&run.files.length){
        const stub=slash(collisionStub(resolve(opts.root))),deps=run.files.filter(f=>f!==stub),digest=digestOf(deps);
        if(digest!==null)keep({files,deps,digest,at:Date.now()});
    }
    return result(run.exitCode);
}

if(import.meta.main){
    const started=performance.now(),usage='Usage: bun tools/typecheck-narrow.ts [--no-cache] [file ...]';
    const root=join(import.meta.dir,'..'),argv=process.argv.slice(2);
    if(argv.includes('--help')||argv.includes('-h')){console.log(usage);process.exit(0);}
    const noCache=argv.includes('--no-cache'),named=argv.filter(a=>a!=='--no-cache'),unknown=named.find(a=>a.startsWith('-'));
    // An unknown option must stop the check: as a file name it would read as "nothing to check".
    if(unknown){console.error(`typecheck-narrow: unknown option ${unknown}\n${usage}`);process.exit(2);}
    // A git command that fails must stop the check. An empty file list from a failed command reads as "nothing to check".
    const git=async(...a:string[])=>{
        const r=Bun.spawn(['git','-C',root,...a],{stdout:'pipe',stderr:'pipe',windowsHide:true});
        const [stdout,stderr,code]=await Promise.all([new Response(r.stdout).text(),new Response(r.stderr).text(),r.exited]);
        if(code!==0){console.error(`typecheck-narrow: git ${a.join(' ')} failed: ${stderr.trim()}\nFetch origin/master (git fetch origin master), or name the files to check.`);process.exit(2);}
        return stdout;
    };
    // --no-renames lists a rename as the deleted old path and the added new path, so importers of the old path are checked.
    const listed=named.length?named:(await Promise.all([
        git('diff','-z','--name-only','--no-renames','--ignore-submodules=all','--merge-base','origin/master'),
        git('ls-files','-z','--others','--exclude-standard'),
    ])).flatMap(paths=>paths.split('\0'));
    // A worktree with no install uses the compiler of the main checkout.
    const modules=await compilerModules(root,async()=>dirname(resolve(root,(await git('rev-parse','--git-common-dir')).trim())));
    if(!modules){console.error(`typecheck-narrow: node_modules/typescript-native is missing in ${root} and its main checkout. Run bun install.`);process.exit(2);}
    const out=await runNarrowCheck({root,listed,modules,noCache,onDiagnosticText:text=>process.stdout.write(text)});
    if(!out.files.length){console.log(`typecheck-narrow: no changed .ts file${out.deleted.length?` and no importer of ${out.deleted.length} deleted`:''}, nothing to check`);process.exit(0);}
    if(out.refused){console.error(`typecheck-narrow: not run: ${out.refused}. Push the branch: the type check of CI covers it.`);process.exit(out.exitCode);}
    console.log(`typecheck-narrow: ${out.changed.length} changed + ${out.deleted.length?`${out.deleted.length} deleted + `:''}${out.files.length-out.changed.length} reverse importers (${out.files.length} total${out.cached?', cached':''}), exit ${out.exitCode}, ${((performance.now()-started)/1000).toFixed(2)} s`);
    process.exit(out.exitCode);
}
