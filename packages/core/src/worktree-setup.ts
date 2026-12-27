// Makes a new git worktree of this repository ready for tests, the type check and the local gate, as the CI setup
// steps do (.github/workflows/ci.yml): the SDK submodule at its pinned commit and the installs. It also carries the
// owner's hook switch (disableAllHooks) of the main checkout's local settings into the worktree.
import {copyFileSync,existsSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {Database} from 'bun:sqlite';
import {dirname,join,resolve} from 'node:path';
import {fleet} from './heavy-admission';

// Git in vendor/rs-sdk. `out` is the output, or the reason when `ok` is false.
export type SdkGit=(...args:string[])=>{ok:boolean;out:string};
const paths=(out:string)=>out.split('\0').filter(Boolean),reason=(out:string)=>out.replace(/\s+/g,' ').slice(0,300);
// The files of the checked-out commit whose text on the disk is different. A file that this commit does not hold is not
// in the list.
const changedFiles=(git:SdkGit)=>git('diff','--name-only','-z','--diff-filter=MDT','HEAD');
// What a move of vendor/rs-sdk to the commit `to` would lose: the changed files that do not have the text of `to`
// either. The answer says what a person does about them. Null: nothing is lost.
export function sdkEdits(git:SdkGit,to:string):string|null{
    const changed=changedFiles(git);
    const edits=changed.ok&&changed.out?git('diff','--name-only','-z',to,'--',...paths(changed.out)):changed;
    if(!edits.ok)return `git cannot compare vendor/rs-sdk with commit ${to.slice(0,9)}: ${reason(edits.out)}`;
    const files=paths(edits.out);
    return files.length?`vendor/rs-sdk differs from commit ${to.slice(0,9)} in ${files.slice(0,3).join(', ')}${files.length>3?` and ${files.length-3} more`:''}. `
        +'Save the edits that you need. Then run bun tools/worktree-setup.ts --reset-vendor, which discards them':null;
}

// Moves vendor/rs-sdk to the commit `to`, which its repository holds. An edit stops the move before anything changes.
// A changed file that already has the text of `to` is staged, because git keeps a staged file that equals the new
// commit. Its text on the disk then never changes: when git refuses the move, the old commit still has that file.
export function moveSdk(git:SdkGit,to:string):{ok:boolean;detail:string}{
    const edits=sdkEdits(git,to);
    if(edits)return {ok:false,detail:edits};
    const same=paths(changedFiles(git).out);
    const staged=same.length?git('add','--',...same):null,moved=staged?.ok===false?staged:git('checkout','--quiet','--detach',to);
    if(!moved.ok){
        if(same.length)git('reset','--quiet','--',...same);
        return {ok:false,detail:`git does not move vendor/rs-sdk to ${to.slice(0,9)}: ${reason(moved.out)}`};
    }
    // On Windows git goes on when a program holds a file open, and that file keeps its old text. A second try loses nothing.
    if(sdkEdits(git,to))git('restore','--source=HEAD','--worktree','--','.');
    const left=sdkEdits(git,to);
    return {ok:!left,detail:left??''};
}

// The new text of the worktree's .claude/settings.local.json, or null when it needs no change. On Windows a worktree
// session does not read the main checkout's local settings file, so the owner's `disableAllHooks` stays behind and
// the user hooks run in the worktree. Only that one key is carried over; the main checkout's permissions are not.
export function hookSwitchText(mainLocal:string|null,worktreeLocal:string|null):string|null{
    let main:unknown;
    try{main=mainLocal===null?null:JSON.parse(mainLocal);}catch{return null;}
    if(!main||typeof main!=='object'||(main as Record<string,unknown>).disableAllHooks!==true)return null;
    if(worktreeLocal===null)return JSON.stringify({disableAllHooks:true},null,2)+'\n';
    let mine:unknown;
    try{mine=JSON.parse(worktreeLocal);}catch{throw Error('the .claude/settings.local.json of this worktree is not JSON');}
    if(!mine||typeof mine!=='object'||Array.isArray(mine))throw Error('the .claude/settings.local.json of this worktree is not a JSON object');
    if((mine as Record<string,unknown>).disableAllHooks===true)return null;
    return JSON.stringify({...mine as Record<string,unknown>,disableAllHooks:true},null,2)+'\n';
}

// Copies the route caches that `to` does not hold from `from`. The walk lengths are an SQLite file that other
// processes write: VACUUM INTO gives a whole copy of it. A failed copy leaves no file and is not a setup failure,
// because every cache is optional. Returns one line for each cache.
export const ROUTE_CACHES=['rsmod-pathfinding.snap','route-areas.bin','route-legs-v3.sqlite'] as const;
// `live`: a swarm runs from the main checkout. Its bots write the walk lengths, and a whole copy of that file reads
// every page of it, so the copy waits for a run with no fleet. The two other files are written once and are copied.
export function seedRouteCaches(from:string,to:string,dry=false,live=false):[string,string][]{
    return ROUTE_CACHES.map(name=>{
        if(live&&name.endsWith('.sqlite')&&!existsSync(join(to,name)))return [name,'not copied: the live fleet writes it; run the setup again when no swarm runs'];
        const source=join(from,name),target=join(to,name);
        if(existsSync(target))return [name,'present'];
        if(!existsSync(source))return [name,'not in the main checkout'];
        if(dry)return [name,'would copy from the main checkout'];
        const part=target+'.'+process.pid+'.part';
        try{
            mkdirSync(to,{recursive:true});rmSync(part,{force:true});
            if(name.endsWith('.sqlite')){
                const db=new Database(source,{readonly:true});
                try{db.query('VACUUM INTO ?').run(part);}finally{db.close();}
            }else copyFileSync(source,part);
            renameSync(part,target);
            return [name,'copied from the main checkout'];
        }catch(e){rmSync(part,{force:true});return [name,'not copied: '+String((e as Error).message).split('\n')[0]];}
    });
}

// The SDK checkout writes 14,680 files. With workers=0 git writes them with one worker for each CPU core, as in CI.
export const SDK_CHECKOUT=['git','-c','checkout.workers=0','submodule','update','--init'] as const;

/** Runs the worktree setup CLI steps and returns the process exit code (0 ready, 1 failed, 2 bad options). */
export async function runWorktreeSetup(argv:readonly string[]=process.argv.slice(2),root=resolve(import.meta.dir,'../../..')):Promise<number>{
    const flags=new Set(argv),dry=flags.has('--check');
    const unknown=[...flags].filter(f=>!['--bench','--reset-vendor','--check'].includes(f));
    if(unknown.length){console.error('worktree-setup: unknown option '+unknown.join(' '));return 2;}
    const run=(cwd:string,cmd:string[])=>Bun.spawnSync(cmd,{cwd,stdout:'pipe',stderr:'pipe',windowsHide:true});
    const ok=(cwd:string,cmd:string[])=>run(cwd,cmd).exitCode===0;
    let failed=false;
    const step=(name:string,state:string)=>console.log(`worktree-setup: ${name}: ${state}`);
    const report=(name:string,cmd:string[],exitCode:number|null,stderr:string)=>{
        if(exitCode===0){step(name,'done');return true;}
        step(name,'FAILED: '+cmd.join(' ')+'\n'+stderr.trim().split('\n').slice(-6).join('\n'));failed=true;return false;
    };
    const act=(name:string,cwd:string,cmd:string[])=>{
        if(dry){step(name,'would run '+cmd.join(' '));return true;}
        const r=run(cwd,cmd);
        return report(name,cmd,r.exitCode,r.stderr.toString());
    };
    const vendor=join(root,'vendor','rs-sdk');
    const sdkGit:SdkGit=(...args)=>{const r=run(vendor,['git',...args]);return {ok:r.exitCode===0,out:(r.exitCode===0?r.stdout:r.stderr).toString().trim()};};
    const main=dirname(resolve(root,run(root,['git','rev-parse','--git-common-dir']).stdout.toString().trim()));

    const pinnedTree=run(root,['git','ls-tree','HEAD','vendor/rs-sdk']);
    const pinnedSha=pinnedTree.exitCode===0?pinnedTree.stdout.toString().trim().split(/\s+/)[2]??null:null;

    // 1. The SDK submodule at its pinned commit. The main checkout's copy is a local source of the objects, when it is a
    // full clone.
    let moved=false;
    if(existsSync(join(vendor,'package.json'))){
        const head=sdkGit('rev-parse','HEAD').out,to=pinnedSha??head,held=()=>sdkGit('cat-file','-e',to+'^{commit}').ok;
        // An older clone can name another repository, so it takes the URL of this commit before the fetch.
        if(!dry&&!held()&&!(act('SDK URL',root,['git','submodule','sync','--','vendor/rs-sdk'])&&act('SDK commit',vendor,['git','fetch','--quiet','--no-tags','origin',to])))return 1;
        const edits=held()?sdkEdits(sdkGit,to):null;
        if(edits&&!flags.has('--reset-vendor')){step('submodule','MISMATCH: '+edits);return 1;}
        // The restore reads the commit, not the index, and leaves a file alone that the commit does not hold.
        if(edits&&!act('SDK edits',vendor,['git','restore','--overlay','--source=HEAD','--staged','--worktree','--','.']))return 1;
        if(head===to)step('submodule','present');
        else if(dry)step('submodule',`would move from ${head.slice(0,9)} to ${to.slice(0,9)}`);
        else{
            const move=moveSdk(sdkGit,to);
            step('submodule',move.ok?`moved from ${head.slice(0,9)} to ${to.slice(0,9)}`:'FAILED: '+move.detail);
            if(!move.ok)return 1;
            moved=true;
        }
    }
    else{
        const reference=join(main,'vendor','rs-sdk');
        const withReference=resolve(main)!==resolve(root)&&existsSync(join(reference,'package.json'))&&!dry&&ok(root,[...SDK_CHECKOUT,'--reference',reference,'vendor/rs-sdk']);
        if(withReference)step('submodule','done, from the main checkout');
        else act('submodule',root,[...SDK_CHECKOUT,'--depth','1','vendor/rs-sdk']);
    }
    if(failed)return 1;

    // 2. The installs, all at once. The root packages go in this worktree itself: a worktree under the main checkout can
    // resolve the packages of the main checkout, but the gate needs node_modules in the checkout that it tests
    // (scripts/ci-gate.ts). An SDK that moved gets the packages of its new lock files.
    const installs:[string,string,string[],string][]=[
        ['root packages',root,['bun','install','--frozen-lockfile'],'node_modules/typescript'],
        ['SDK packages',vendor,['bun','install','--frozen-lockfile','--production'],'node_modules'],
        ['web client packages',join(vendor,'server','webclient'),['bun','install','--frozen-lockfile'],'node_modules'],
        ...(flags.has('--bench')||existsSync(join(vendor,'server','engine','node_modules'))?[['engine packages',join(vendor,'server','engine'),['bun','install','--frozen-lockfile'],'node_modules'] as [string,string,string[],string]]:[]),
    ];
    await Promise.all(installs.map(async([name,cwd,cmd,made])=>{
        if(existsSync(join(cwd,made))&&(cwd===root||!moved))step(name,'present');
        else if(!existsSync(cwd)){step(name,dry?'would install after the submodule step':'FAILED: '+cwd+' is missing');if(!dry)failed=true;}
        else if(dry)step(name,'would run '+cmd.join(' '));
        else{
            const p=Bun.spawn(cmd,{cwd,stdout:'ignore',stderr:'pipe',windowsHide:true}),stderr=await new Response(p.stderr).text();
            report(name,cmd,await p.exited,stderr);
        }
    }));

    // 3. The owner's hook switch (disableAllHooks) of the main checkout's .claude/settings.local.json.
    if(resolve(main)===resolve(root))step('hook switch','main checkout, nothing to copy');
    else{
        const local=(dir:string)=>join(dir,'.claude','settings.local.json');
        const read=(dir:string)=>existsSync(local(dir))?readFileSync(local(dir),'utf8'):null;
        try{
            const text=hookSwitchText(read(main),read(root));
            if(text===null)step('hook switch','present, or not set in the main checkout');
            else if(dry)step('hook switch','would set disableAllHooks in .claude/settings.local.json');
            else{mkdirSync(join(root,'.claude'),{recursive:true});writeFileSync(local(root),text);step('hook switch','done');}
        }catch(e){step('hook switch','FAILED: '+(e as Error).message);failed=true;}
    }
    // 4. With --bench, the route caches of the main checkout (.practice/cache): the pathfinder snapshot, the area labels
    // and the measured walk lengths. Without them the first route search of each trip in a new worktree measures every
    // leg again (minutes for one search). Each cache is bound to its source data and is checked on read, so a copy from
    // an older checkout is ignored, not trusted. A file that is here already is kept.
    if(flags.has('--bench')){
        if(resolve(main)===resolve(root))step('route caches','main checkout, nothing to copy');
        else for(const [name,result] of seedRouteCaches(join(main,'.practice','cache'),join(root,'.practice','cache'),dry,fleet(root)!==null))step('route cache '+name,result);
    }
    console.log('worktree-setup: '+(failed?'NOT ready':dry?'check only, nothing changed':'ready'));
    return failed?1:0;
}
