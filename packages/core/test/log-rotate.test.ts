import {test,expect,spyOn} from 'bun:test';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {appendLog,isDiskFull,optionalWrite,rotateLog,SWARM_LOG_MAX_BYTES} from '../src/log-rotate';

test('a log over the cap moves to .1 and the next run starts a new file',()=>{
 const dir=mkdtempSync(join(tmpdir(),'log-rotate-')),log=join(dir,'Acct.log');
 try{
  expect(rotateLog(log,10)).toBe(false);
  writeFileSync(log,'x'.repeat(10));expect(rotateLog(log,10)).toBe(false);expect(statSync(log).size).toBe(10);
  writeFileSync(log,'y'.repeat(11));expect(rotateLog(log,10)).toBe(true);
  expect(existsSync(log)).toBe(false);expect(readFileSync(log+'.1','utf8')).toBe('y'.repeat(11));
  writeFileSync(log,'z'.repeat(12));expect(rotateLog(log,10)).toBe(true);
  expect(readFileSync(log+'.1','utf8')).toBe('z'.repeat(12));
  expect(existsSync(log+'.2')).toBe(false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('the cap is one constant of 8 MiB',()=>{expect(SWARM_LOG_MAX_BYTES).toBe(8*1024*1024);});

test('a failed move keeps the log and the earlier .1',()=>{
 const dir=mkdtempSync(join(tmpdir(),'log-rotate-')),log=join(dir,'Acct.log');
 try{
  writeFileSync(log+'.1','older');writeFileSync(log,'y'.repeat(20));
  // A directory where the .1 must go makes the second move fail.
  rmSync(log+'.1');mkdirSync(log+'.1');writeFileSync(join(log+'.1','keep'),'older');
  rotateLog(log,10);
  expect(existsSync(log)).toBe(true);expect(existsSync(join(log+'.1','keep'))).toBe(true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('a lost log line never throws, prints one LOG_LOST line a row, and a program fault still throws',()=>{
 const dir=mkdtempSync(join(tmpdir(),'log-lost-')),log=join(dir,'stage.log'),said:string[]=[];
 const spy=spyOn(console,'error').mockImplementation((line:string)=>{said.push(line);});
 try{
  mkdirSync(log);// a folder at the path refuses every write
  expect([appendLog(log,'a'),appendLog(log,'b')]).toEqual([false,false]);
  expect(said).toEqual([expect.stringMatching(/^LOG_LOST .*stage\.log: E[A-Z]+; the program goes on$/)]);
  rmSync(log,{recursive:true});
  expect(appendLog(log,'c')).toBe(true);expect(readFileSync(log,'utf8')).toBe('c');
  rmSync(log);mkdirSync(log);
  expect(appendLog(log,'d')).toBe(false);expect(said.length).toBe(2);
  expect(()=>optionalWrite(log,()=>{throw new TypeError('undefined is not a function');})).toThrow('undefined is not a function');
 }finally{spy.mockRestore();rmSync(dir,{recursive:true,force:true});}
});

test('only the errors of a full disk count as a full disk',()=>{
 const err=(code:string)=>Object.assign(Error(code),{code});
 expect([err('ENOSPC'),err('EDQUOT'),err('EPIPE'),err('EPERM'),Error('ENOSPC'),null].map(isDiskFull)).toEqual([true,true,false,false,false,false]);
});
