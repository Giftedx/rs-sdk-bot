import {afterAll,expect,spyOn,test} from 'bun:test';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hookSwitchText,moveSdk,runWorktreeSetup,sdkEdits} from './worktree-setup';

test('a failed SDK switch leaves the previous checkout and its local edits alone',async()=>{
    const root=mkdtempSync(join(tmpdir(),'sdk-switch-'));
    const vendor=join(root,'vendor','rs-sdk');
    const git=(cwd:string,...args:string[])=>{
        const r=Bun.spawnSync(['git','-c','user.name=Fixture','-c','user.email=test@example.com',...args],{cwd,windowsHide:true});
        if(r.exitCode!==0)throw Error(r.stderr.toString());
    };
    try{
        mkdirSync(vendor,{recursive:true});
        git(root,'init','--quiet');
        git(vendor,'init','--quiet');
        const file=join(vendor,'package.json');
        writeFileSync(file,'{}');
        git(vendor,'add','--','package.json');
        git(vendor,'commit','--quiet','-m','SDK');
        writeFileSync(file,'{"local":true}');
        // The requested object is missing and there is no remote to fetch it from.
        git(root,'update-index','--add','--cacheinfo','160000,'+'1'.repeat(40)+',vendor/rs-sdk');
        git(root,'commit','--quiet','-m','bot');
        expect(await runWorktreeSetup(['--reset-vendor'],root)).toBe(1);
        expect(readFileSync(file,'utf8')).toBe('{"local":true}');
    }finally{rmSync(root,{recursive:true,force:true});}
},20_000);

test('hookSwitchText carries only disableAllHooks from the main checkout and keeps the keys of the worktree',()=>{
    const main=JSON.stringify({disableAllHooks:true,permissions:{allow:['Bash(bun *)']},enabledPlugins:{x:true}});
    // No local file in the worktree: a file with the switch alone, no permissions or plugins of the main checkout.
    expect(JSON.parse(hookSwitchText(main,null)!)).toEqual({disableAllHooks:true});
    // A local file with other keys: the keys stay, the switch is added.
    expect(JSON.parse(hookSwitchText(main,JSON.stringify({permissions:{allow:['Read']}}))!)).toEqual({permissions:{allow:['Read']},disableAllHooks:true});
    // Nothing to do: the switch is there, the main checkout has no switch, no file, or a file that is not JSON.
    expect(hookSwitchText(main,JSON.stringify({disableAllHooks:true}))).toBeNull();
    expect(hookSwitchText(JSON.stringify({disableAllHooks:false}),null)).toBeNull();
    expect(hookSwitchText(JSON.stringify({permissions:{}}),null)).toBeNull();
    expect(hookSwitchText(null,null)).toBeNull();
    expect(hookSwitchText('{not json',null)).toBeNull();
    // A worktree file that is not a JSON object is reported, never overwritten.
    expect(()=>hookSwitchText(main,'{not json')).toThrow('not JSON');
    expect(()=>hookSwitchText(main,'[1]')).toThrow('not a JSON object');
});

// Git in a fixture folder. `must` stops the test when git fails.
function gitOf(cwd:string){
    const git=(...args:string[])=>{
        const r=Bun.spawnSync(['git','-c','user.name=t','-c','user.email=t@t','-c','commit.gpgsign=false',...args],{cwd,stdout:'pipe',stderr:'pipe',windowsHide:true});
        return {ok:r.exitCode===0,out:(r.exitCode===0?r.stdout:r.stderr).toString().trim()};
    };
    return {git,must:(...args:string[])=>{const r=git(...args);if(!r.ok)throw Error(args.join(' ')+': '+r.out);return r.out;}};
}
// An SDK repository at commit `a`. Commit `b` changes session.ts, removes gone.txt and adds added.ts. Each test gets a
// copy of one repository.
const template=mkdtempSync(join(tmpdir(),'sdk-template-'));
afterAll(()=>rmSync(template,{recursive:true,force:true}));
let commits:{a:string;b:string}|undefined;
function sdkRepo(dir:string){
    if(!commits){
        const {must}=gitOf(template),write=(name:string,text:string)=>writeFileSync(join(template,name),text);
        must('init','--quiet','--initial-branch=master');must('config','core.autocrlf','false');
        write('package.json','{}');write('session.ts','old\n');write('other.ts','other\n');write('gone.txt','gone\n');
        must('add','.');must('commit','--quiet','-m','a');const a=must('rev-parse','HEAD');
        write('session.ts','new\n');write('added.ts','added\n');rmSync(join(template,'gone.txt'));
        must('add','-A');must('commit','--quiet','-m','b');commits={a,b:must('rev-parse','HEAD')};
        must('checkout','--quiet','--detach',a);
    }
    cpSync(template,dir,{recursive:true});
    return {...gitOf(dir),...commits,write:(name:string,text:string)=>writeFileSync(join(dir,name),text),read:(name:string)=>readFileSync(join(dir,name),'utf8')};
}
const scratch=async(name:string,body:(dir:string)=>unknown)=>{const dir=mkdtempSync(join(tmpdir(),name));try{await body(dir);}finally{rmSync(dir,{recursive:true,force:true});}};

test('a move of the SDK takes a file along that already has the new text, and keeps local files',()=>scratch('sdk-move-',dir=>{
    const {git,must,write,read,b}=sdkRepo(dir);
    write('session.ts','new\n');write('mine.txt','mine\n');
    expect(sdkEdits(git,b)).toBeNull();
    expect(moveSdk(git,b)).toEqual({ok:true,detail:''});
    expect(must('rev-parse','HEAD')).toBe(b);
    expect(must('status','--porcelain')).toBe('?? mine.txt');
    expect([read('session.ts'),read('added.ts'),existsSync(join(dir,'gone.txt'))]).toEqual(['new\n','added\n',false]);
}),20_000);

test('an edit stops the move of the SDK before anything changes',()=>scratch('sdk-edit-',dir=>{
    const {git,must,write,read,a,b}=sdkRepo(dir);
    write('session.ts','new\n');write('other.ts','edit\n');
    const index=must('ls-files','--stage'),move=moveSdk(git,b);
    expect(move.ok).toBe(false);
    expect(move.detail).toBe(`vendor/rs-sdk differs from commit ${b.slice(0,9)} in other.ts. Save the edits that you need. Then run bun tools/worktree-setup.ts --reset-vendor, which discards them`);
    expect([must('rev-parse','HEAD'),must('ls-files','--stage'),read('session.ts'),read('other.ts')]).toEqual([a,index,'new\n','edit\n']);
}),20_000);

test('a move that git refuses leaves the old commit and the text of each file',()=>scratch('sdk-refused-',dir=>{
    const {git,must,write,read,a,b}=sdkRepo(dir);
    // A local file that git does not track is in the way of the new commit.
    write('session.ts','new\n');write('added.ts','mine\n');
    const index=must('ls-files','--stage'),move=moveSdk(git,b);
    expect(move.ok).toBe(false);
    expect(move.detail).toStartWith(`git does not move vendor/rs-sdk to ${b.slice(0,9)}: `);
    expect(move.detail).toContain('added.ts');
    expect([must('rev-parse','HEAD'),must('ls-files','--stage'),read('session.ts'),read('added.ts')]).toEqual([a,index,'new\n','mine\n']);
}),20_000);

test('the setup moves an SDK of an older commit, names an edit, and discards it only with --reset-vendor',()=>scratch('sdk-setup-',async root=>{
    const vendor=join(root,'vendor','rs-sdk');
    for(const made of ['node_modules/typescript','vendor/rs-sdk/node_modules','vendor/rs-sdk/server/webclient/node_modules'])mkdirSync(join(root,made),{recursive:true});
    const {must,write,read,a,b}=sdkRepo(vendor),bot=gitOf(root).must;
    write('server/webclient/package.json','{}');
    bot('init','--quiet');bot('update-index','--add','--cacheinfo',`160000,${b},vendor/rs-sdk`);bot('commit','--quiet','-m','bot');
    const said:string[]=[],log=spyOn(console,'log').mockImplementation((line:string)=>{said.push(line);});
    const setup=async(...flags:string[])=>{said.length=0;const code=await runWorktreeSetup(flags,root);return {code,submodule:said.find(line=>line.startsWith('worktree-setup: submodule: '))?.slice(27)};};
    try{
        // The text of the new commit is no edit, so the move needs no flag.
        write('session.ts','new\n');
        expect(await setup('--check')).toEqual({code:0,submodule:`would move from ${a.slice(0,9)} to ${b.slice(0,9)}`});
        expect(must('rev-parse','HEAD')).toBe(a);
        expect(await setup()).toEqual({code:0,submodule:`moved from ${a.slice(0,9)} to ${b.slice(0,9)}`});
        expect(await setup()).toEqual({code:0,submodule:'present'});
        must('checkout','--quiet','--detach',a);
        write('other.ts','edit\n');write('mine.txt','staged\n');must('add','--','mine.txt');
        const named=await setup();
        expect(named.code).toBe(1);
        expect(named.submodule).toStartWith(`MISMATCH: vendor/rs-sdk differs from commit ${b.slice(0,9)} in `);
        expect([must('rev-parse','HEAD'),read('other.ts')]).toEqual([a,'edit\n']);
        expect(await setup('--reset-vendor')).toEqual({code:0,submodule:`moved from ${a.slice(0,9)} to ${b.slice(0,9)}`});
        // The edit is gone. A file that no commit holds stays.
        expect([must('rev-parse','HEAD'),read('other.ts'),read('session.ts'),read('mine.txt')]).toEqual([b,'other\n','new\n','staged\n']);
    }finally{log.mockRestore();}
}),60_000);

import {Database} from 'bun:sqlite';
import {ROUTE_CACHES,seedRouteCaches} from './worktree-setup';
test('seedRouteCaches copies the caches a worktree lacks, keeps the ones it holds and takes a whole copy of the walk lengths',()=>{
    const dir=mkdtempSync(join(tmpdir(),'seed-')),from=join(dir,'main'),to=join(dir,'tree');
    try{
        mkdirSync(from);
        writeFileSync(join(from,'rsmod-pathfinding.snap'),'snapshot');
        const db=new Database(join(from,'route-legs-v3.sqlite'));
        db.exec("PRAGMA journal_mode=WAL; CREATE TABLE legs (source TEXT, key TEXT, value INTEGER, PRIMARY KEY (source, key)) WITHOUT ROWID; INSERT INTO legs VALUES ('s','a>b',12)");
        // The source stays open with a write in its WAL file: the copy must still hold the row.
        expect(seedRouteCaches(from,to,true).map(r=>r[1])).toEqual(['would copy from the main checkout','not in the main checkout','would copy from the main checkout']);
        expect(existsSync(to)).toBe(false);
        expect(seedRouteCaches(from,to)).toEqual([['rsmod-pathfinding.snap','copied from the main checkout'],['route-areas.bin','not in the main checkout'],['route-legs-v3.sqlite','copied from the main checkout']]);
        db.close();
        const copy=new Database(join(to,'route-legs-v3.sqlite'),{readonly:true});
        expect(copy.query('SELECT value FROM legs WHERE key = ?').get('a>b')).toEqual({value:12});
        copy.close();
        writeFileSync(join(to,'rsmod-pathfinding.snap'),'mine');
        expect(seedRouteCaches(from,to).map(r=>r[1])).toEqual(['present','not in the main checkout','present']);
        expect(readFileSync(join(to,'rsmod-pathfinding.snap'),'utf8')).toBe('mine');
        expect(ROUTE_CACHES).toHaveLength(3);
    }finally{rmSync(dir,{recursive:true,force:true});}
});

test('seedRouteCaches does not read the walk lengths of a main checkout whose fleet runs, and still copies the files written once',()=>{
    const dir=mkdtempSync(join(tmpdir(),'seed-live-')),from=join(dir,'main'),to=join(dir,'tree');
    try{
        mkdirSync(from);
        writeFileSync(join(from,'rsmod-pathfinding.snap'),'snapshot');
        writeFileSync(join(from,'route-legs-v3.sqlite'),'not opened');
        expect(seedRouteCaches(from,to,false,true)).toEqual([['rsmod-pathfinding.snap','copied from the main checkout'],['route-areas.bin','not in the main checkout'],
            ['route-legs-v3.sqlite','not copied: the live fleet writes it; run the setup again when no swarm runs']]);
        expect(existsSync(join(to,'route-legs-v3.sqlite'))).toBe(false);
        // A worktree that holds the file keeps it, with or without a fleet.
        writeFileSync(join(to,'route-legs-v3.sqlite'),'mine');
        expect(seedRouteCaches(from,to,false,true).map(r=>r[1])).toEqual(['present','not in the main checkout','present']);
    }finally{rmSync(dir,{recursive:true,force:true});}
});
