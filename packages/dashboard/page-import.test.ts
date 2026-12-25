import {afterAll,expect,test} from 'bun:test';
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {causeOf,followPage,type Follow} from './page-import';

const work=mkdtempSync(join(tmpdir(),'page-import-'));
afterAll(()=>rmSync(work,{recursive:true,force:true}));

// A PC with the two clones. `broken` names the commands that fail, `page` is the committed page.
function pc(name:string){
 const dir=join(work,name),repo=join(dir,'repo'),copy=join(dir,'copy'),ran:string[]=[];
 const it={page:'one',broken:[] as string[],changed:true,ran,now:1_000_000,follow:async()=>{
  ran.length=0;
  const o:Follow={root:'root',page:['packages/dashboard/index.html'],repo,copy,copyRepo:'owner/copy',stateFile:join(dir,'state.json'),now:it.now,run:async(cmd,cwd)=>{
   const line=`${cwd===repo?'private':cwd===copy?'copy':cwd}: ${cmd.map(c=>c===process.execPath?'bun':c===copy?'COPY':c).join(' ')}`;
   ran.push(line);
   if(cmd[1]==='ls-tree')return {ok:true,out:it.page};
   if(cmd.includes('--cached'))return {ok:!it.changed,out:''};
   if(cmd[0]==='gh')mkdirSync(join(copy,'.git'),{recursive:true});
   return it.broken.some(b=>line.includes(b))?{ok:false,out:'the cause'}:{ok:true,out:cmd[1]==='rev-parse'?'abc1234\n':''};
  }};
  return followPage(o);
 }};
 mkdirSync(join(repo,'.git'),{recursive:true});
 return it;
}
const pushes=(ran:string[])=>ran.filter(l=>/ push | commit /.test(l));

test('a changed page goes to the private repository, then to the public copy behind its privacy check, one time',async()=>{
 const p=pc('good');
 expect(await p.follow()).toMatch(/^ page-private=[0-9a-f]{16} page-copy=[0-9a-f]{16}$/);
 expect(p.ran.map(l=>l.replaceAll('\\','/'))).toEqual([
  'root: git ls-tree HEAD -- packages/dashboard/index.html',
  'root: git diff --quiet HEAD -- packages/dashboard/index.html',
  'private: bun scripts/import-page.ts root/packages/dashboard',
  'private: git add -- site',
  'root: git rev-parse --short HEAD',
  'private: git diff --cached --quiet',
  'private: git commit -q -m Import the page of rs-sdk-bot abc1234',
  'private: git push -q origin HEAD:refs/heads/main',
  'root: gh repo clone owner/copy COPY -- --branch main',
  'copy: git pull --ff-only -q origin main',
  'private: git fetch -q origin site',
  'private: bun scripts/sync-public.ts COPY',
  'copy: git diff --cached --quiet',
  'copy: git commit -q -m Take the current page',
  'copy: git push -q origin HEAD:refs/heads/main',
 ]);
 expect(await p.follow()).toBe('');
 expect(p.ran).toHaveLength(1);
 // An import that changes no file makes no commit.
 p.page='two';p.changed=false;
 expect(await p.follow()).toContain('page-copy=');
 expect(pushes(p.ran)).toEqual([]);
});

test('a failed privacy check keeps the page out of the public copy: one more try, then each hour, and a new page at once',async()=>{
 const p=pc('private-name');
 p.broken=['sync-public'];
 await expect(p.follow()).rejects.toThrow('page-copy: ');
 expect(pushes(p.ran).filter(l=>l.startsWith('copy'))).toEqual([]);
 expect(p.ran.slice(-2)).toEqual(['copy: git reset -q --hard origin/main','copy: git clean -fdq -- site']);
 // The private page stays out, so the second try does not import it again.
 await expect(p.follow()).rejects.toThrow('the cause');
 expect(p.ran.some(l=>l.includes('import-page'))).toBe(false);
 expect(await p.follow()).toBe('');
 expect(p.ran).toHaveLength(1);
 p.now+=3_600_000;
 await expect(p.follow()).rejects.toThrow('the cause');
 p.page='two';p.broken=[];
 expect(await p.follow()).toContain('page-copy=');
 expect(JSON.parse(readFileSync(join(work,'private-name','state.json'),'utf8')).copy).toEqual({done:expect.any(String)});
});

test('a push that the private repository refuses puts the clone back, and the public copy waits',async()=>{
 const p=pc('refused');
 p.broken=['private: git push'];
 await expect(p.follow()).rejects.toThrow('page-private: push -q: the cause');
 expect(p.ran.at(-2)).toBe('private: git reset -q --hard origin/main');
 expect(p.ran.some(l=>l.includes('sync-public'))).toBe(false);
 p.broken=[];
 expect(await p.follow()).toContain('page-copy=');
});

test('the log line has the reason of a failed command, not its last words',()=>{
 expect(causeOf('site/race.js: private name\nPrivacy check failed in the copy\n')).toBe('site/race.js: private name');
 expect(causeOf('(pass) one\n(fail) the status [2ms]\n\n 81 pass\n 1 fail\nRan 82 tests')).toBe('(fail) the status [2ms]');
 expect(causeOf('one\ntwo\nthree\nfour')).toBe('two | three | four');
});

test('a page with edits that are not committed does not go out',async()=>{
 const p=pc('edited');
 p.broken=['git diff --quiet HEAD'];
 await expect(p.follow()).rejects.toThrow('the page has edits that are not committed');
 expect(pushes(p.ran)).toEqual([]);
});
