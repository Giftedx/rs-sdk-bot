// Type-checks the named files, their 1-hop reverse importers, and the files that they import, not the whole project.
// Usage: bun tools/typecheck-narrow.ts [--heap MB] [file ...]
//   No file: the .ts files that differ from the merge base with origin/master, and the untracked .ts files.
//   --heap  memory cap hint in MB (default 2560), bounded by available memory above the floor (tools/heavy-admission.ts).
// The whole-project check stays `bun run typecheck`. Run it on GitHub Actions CI.
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,posix,resolve} from 'node:path';
import {COLLISION_DATA_SUFFIX,runTypecheck} from './fast-tsc.mjs';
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

const RE_REL_SPEC=/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;

function resolveRelImport(fromFile:string,spec:string):string[]{
    const base=posix.normalize(posix.join(posix.dirname(fromFile),spec)).replace(/\.(?:jsx?|tsx?)$/,'');
    if(base.startsWith('../')||base==='..')return [];
    return [base,`${base}.ts`,`${base}.tsx`,`${base}/index.ts`,`${base}/index.tsx`];
}

/** Finds project TypeScript files that directly import any file in `targetFiles` (1-hop reverse dependents). */
export function reverseImporters(targetFiles:readonly string[],root:string,candidateFiles?:readonly string[]):string[]{
    const targets=new Set(targetFiles.map(slash));
    if(!targets.size)return [];
    const candidates=candidateFiles??projectTsFiles(root);
    const out:string[]=[];
    for(const file of candidates){
        const rel=slash(file);
        if(targets.has(rel))continue;
        let text:string;
        try{text=readFileSync(resolve(root,rel),'utf8');}catch{continue;}
        if(!text.includes('from')&&!text.includes('import'))continue;
        RE_REL_SPEC.lastIndex=0;
        let match:RegExpExecArray|null;
        while((match=RE_REL_SPEC.exec(text))!==null){
            const cands=resolveRelImport(rel,match[1]!);
            if(cands.some(c=>targets.has(c))){out.push(rel);break;}
        }
    }
    return out.sort();
}

/** Expands changed/named files with their 1-hop reverse importers. */
export function expandWithReverseImporters(files:readonly string[],root:string,candidateFiles?:readonly string[]):string[]{
    const base=tsFiles([...files]);
    return [...new Set([...base,...reverseImporters(base,root,candidateFiles)])].sort();
}

// The files to check for a list of changed paths. A deleted or renamed-away path stays a reverse-import target, so the
// files that still import it are checked; only paths on disk go to the compiler.
export function narrowTargets(listed:readonly string[],root:string,candidateFiles?:readonly string[]):{changed:string[];deleted:string[];files:string[]}{
    const onDisk=(f:string)=>existsSync(resolve(root,f));
    const all=tsFiles([...listed]).filter(f=>!EXCLUDED_TS.has(f));
    return {
        changed:all.filter(onDisk),
        deleted:all.filter(f=>!onDisk(f)),
        files:expandWithReverseImporters(all,root,candidateFiles).filter(onDisk),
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

export function compilerModules(root:string,mainRoot:()=>string):string|undefined{
    const local=join(root,'node_modules');
    if(existsSync(join(local,'typescript','lib','tsc.js')))return local;
    const main=join(mainRoot(),'node_modules');
    return existsSync(join(main,'typescript','lib','tsc.js'))?main:undefined;
}

type PassCacheEntry={files:string[];deps:string[];digest:string;at:number};
type PassCacheFile={version:1;entries:Record<string,PassCacheEntry>};
const PASS_CACHE_MAX=16;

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
    h.update('v1\0');
    h.update(slash(resolve(root)));
    h.update('\0');
    h.update(slash(resolve(modules)));
    h.update('\0');
    for(const f of files){h.update(slash(f));h.update('\0');}
    h.update('|candidates|\0');
    for(const f of candidateFiles){h.update(slash(f));h.update('\0');}
    h.update('|meta|\0');
    for(const meta of ['tsconfig.json','package.json','bun.lock','tools/fast-tsc.mjs','tools/fast-tsc.d.mts']){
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
    writeFileSync(cachePath,JSON.stringify({version:1,entries:Object.fromEntries(sorted)},null,1));
}

export function runNarrowCheck(opts:{
    root:string;
    listed:readonly string[];
    modules:string;
    cacheDir?:string;
    heap?:number;
    noCache?:boolean;
    onDiagnosticText?:(text:string)=>void;
}):{exitCode:number;cached:boolean;changed:string[];deleted:string[];files:string[];elapsedMs:number;admissionNote?:string}{
    const t0=performance.now();
    const candidates=projectTsFiles(opts.root);
    const {changed,deleted,files}=narrowTargets(opts.listed,opts.root,candidates);
    if(!files.length){
        return {exitCode:0,cached:false,changed,deleted,files,elapsedMs:performance.now()-t0};
    }
    const dir=opts.cacheDir??join(opts.root,'.practice','typecheck-narrow');
    const config=join(dir,'tsconfig.json');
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

    mkdirSync(dir,{recursive:true});
    writeFileSync(config,JSON.stringify(narrowConfig(opts.root,files,join(opts.modules,'@types'),join(dir,'tsconfig.tsbuildinfo')),null,1));
    const heap=opts.heap??2560,free=freeGB(),floor=floorGB(opts.root),limit=heapThatFits(heap,free,floor);
    const admissionNote=limit<heap?sizedNote('typecheck-narrow',`a ${limit} MB heap`,`${heap} MB`,free,floor):undefined;

    const targetFiles=files.map(f=>resolve(opts.root,f));
    const targetsPath=join(dir,'targets.json');
    const loadedPath=join(dir,'loaded.json');
    writeFileSync(targetsPath,JSON.stringify(targetFiles));

    let exitCode:number|null=null;
    let diagText='';
    let loadedFiles:string[]=[];
    try{
        const run=Bun.spawnSync(
            ['node',join(import.meta.dir,'fast-tsc.mjs'),'-p',config,'--modules',opts.modules,'--targets',targetsPath,'--loaded-out',loadedPath,'--pretty','false'],
            {env:{...process.env,NODE_OPTIONS:`--max-old-space-size=${limit}`},stdout:'pipe',stderr:'pipe',windowsHide:true},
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

if(import.meta.main){
    const root=join(import.meta.dir,'..'),argv=process.argv.slice(2);
    if(argv.includes('--help')||argv.includes('-h')){console.log('Usage: bun tools/typecheck-narrow.ts [--heap MB] [--no-cache] [file ...]');process.exit(0);}
    const h=argv.indexOf('--heap');
    const heap=h>=0?Number(argv.splice(h,2)[1]):2560;
    if(!Number.isInteger(heap)||heap<256){console.error('typecheck-narrow: --heap needs a number of MB, 256 or more');process.exit(2);}
    const noCacheIdx=argv.indexOf('--no-cache');
    const noCache=noCacheIdx>=0?(argv.splice(noCacheIdx,1),true):false;
    // A git command that fails must stop the check. An empty file list from a failed command reads as "nothing to check".
    const git=(...a:string[])=>{
        const r=Bun.spawnSync(['git','-C',root,...a],{stdout:'pipe',stderr:'pipe',windowsHide:true});
        if(r.exitCode!==0){console.error(`typecheck-narrow: git ${a.join(' ')} failed: ${r.stderr.toString().trim()}\nFetch origin/master (git fetch origin master), or name the files to check.`);process.exit(2);}
        return r.stdout.toString();
    };
    const base=argv.length?'':git('merge-base','origin/master','HEAD').trim();
    // --no-renames lists a rename as the deleted old path and the added new path, so importers of the old path are checked.
    const listed=argv.length?argv:[...git('diff','--name-only','--no-renames',base).split('\n'),...git('ls-files','--others','--exclude-standard').split('\n')];
    // A worktree with no install uses the compiler of the main checkout.
    const modules=compilerModules(root,()=>dirname(resolve(root,git('rev-parse','--git-common-dir').trim())));
    if(!modules){console.error(`typecheck-narrow: node_modules/typescript is missing in ${root} and its main checkout. Run bun install.`);process.exit(2);}
    const out=runNarrowCheck({
        root,
        listed,
        modules,
        heap,
        noCache,
        onDiagnosticText:text=>process.stdout.write(text),
    });
    if(!out.files.length){console.log(`typecheck-narrow: no changed .ts file${out.deleted.length?` and no importer of ${out.deleted.length} deleted`:''}, nothing to check`);process.exit(0);}
    if(out.admissionNote)console.log(out.admissionNote);
    const secs=out.cached?'0':String(Math.round(out.elapsedMs/1000));
    console.log(`typecheck-narrow: ${out.changed.length} changed + ${out.deleted.length?`${out.deleted.length} deleted + `:''}${out.files.length-out.changed.length} reverse importers (${out.files.length} total${out.cached?', cached':''}), exit ${out.exitCode}, ${secs} s`);
    process.exit(out.exitCode);
}

