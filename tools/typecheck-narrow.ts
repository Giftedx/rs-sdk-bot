// Type-checks the named files, their 1-hop reverse importers, and the files that they import, not the whole project.
// Usage: bun tools/typecheck-narrow.ts [--heap MB] [file ...]
//   No file: the .ts files that differ from the merge base with origin/master, and the untracked .ts files.
//   --heap  memory cap hint in MB (default 2560), bounded by available memory above the floor (tools/heavy-admission.ts).
// The whole-project check stays `bun run typecheck`. Run it on GitHub Actions CI.
import {existsSync,mkdirSync,readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join,posix,resolve} from 'node:path';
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

if(import.meta.main){
    const root=join(import.meta.dir,'..'),argv=process.argv.slice(2);
    if(argv.includes('--help')||argv.includes('-h')){console.log('Usage: bun tools/typecheck-narrow.ts [--heap MB] [file ...]');process.exit(0);}
    const h=argv.indexOf('--heap');
    const heap=h>=0?Number(argv.splice(h,2)[1]):2560;
    if(!Number.isInteger(heap)||heap<256){console.error('typecheck-narrow: --heap needs a number of MB, 256 or more');process.exit(2);}
    // A git command that fails must stop the check. An empty file list from a failed command reads as "nothing to check".
    const git=(...a:string[])=>{
        const r=Bun.spawnSync(['git','-C',root,...a],{stdout:'pipe',stderr:'pipe',windowsHide:true});
        if(r.exitCode!==0){console.error(`typecheck-narrow: git ${a.join(' ')} failed: ${r.stderr.toString().trim()}\nFetch origin/master (git fetch origin master), or name the files to check.`);process.exit(2);}
        return r.stdout.toString();
    };
    const base=argv.length?'':git('merge-base','origin/master','HEAD').trim();
    // --no-renames lists a rename as the deleted old path and the added new path, so importers of the old path are checked.
    const listed=argv.length?argv:[...git('diff','--name-only','--no-renames',base).split('\n'),...git('ls-files','--others','--exclude-standard').split('\n')];
    const {changed:seedFiles,deleted,files}=narrowTargets(listed,root);
    if(!files.length){console.log(`typecheck-narrow: no changed .ts file${deleted.length?` and no importer of ${deleted.length} deleted`:''}, nothing to check`);process.exit(0);}
    // A worktree with no install uses the compiler of the main checkout.
    const modules=compilerModules(root,()=>dirname(resolve(root,git('rev-parse','--git-common-dir').trim())));
    if(!modules){console.error(`typecheck-narrow: node_modules/typescript is missing in ${root} and its main checkout. Run bun install.`);process.exit(2);}
    const dir=join(root,'.practice','typecheck-narrow'),config=join(dir,'tsconfig.json');
    mkdirSync(dir,{recursive:true});
    writeFileSync(config,JSON.stringify(narrowConfig(root,files,join(modules,'@types'),join(dir,'tsconfig.tsbuildinfo')),null,1));
    // Check memory headroom against the floor (tools/heavy-admission.ts) before launching tsc under Bun.
    const free=freeGB(),floor=floorGB(root),limit=heapThatFits(heap,free,floor);
    if(limit<heap)console.log(sizedNote('typecheck-narrow',`a ${limit} MB heap`,`${heap} MB`,free,floor));
    const start=Date.now();
    const run=Bun.spawnSync([process.execPath,join(modules,'typescript','lib','tsc.js'),'-p',config,'--pretty','false'],{stdout:'inherit',stderr:'inherit',windowsHide:true});
    console.log(`typecheck-narrow: ${seedFiles.length} changed + ${deleted.length?`${deleted.length} deleted + `:''}${files.length-seedFiles.length} reverse importers (${files.length} total), exit ${run.exitCode}, ${Math.round((Date.now()-start)/1000)} s`);
    process.exit(run.exitCode??1);
}
