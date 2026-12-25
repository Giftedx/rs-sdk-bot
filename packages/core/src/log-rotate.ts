// The log files of a program that runs for hours: their size cap (rotateLog) and the rule for a write that fails
// (optionalWrite).
// The swarm calls rotateLog before it opens the log for a new run. A log over the cap moves to <log>.1 and replaces the
// earlier .1, so one account keeps at most two parts, the newest part is the .log file and a run starts on a file it owns.
// A rotated log is smaller than an offset that a reader took on the old file: readers that detect an empty start test
// for an equal size, and readJobResultLines starts at 0 for an offset past the end.
import {appendFileSync,existsSync,renameSync,rmSync,statSync} from 'node:fs';

export const SWARM_LOG_MAX_BYTES=8*1024*1024;

export function rotateLog(path:string,maxBytes=SWARM_LOG_MAX_BYTES):boolean{
 try{
  if(!existsSync(path)||statSync(path).size<=maxBytes)return false;
  // The log moves to a temp name first, so a failed move keeps both the log and the earlier .1.
  const old=path+'.1',temp=path+'.rotating';
  rmSync(temp,{force:true});
  renameSync(path,temp);
  try{rmSync(old,{force:true});renameSync(temp,old);}
  catch(error){try{renameSync(temp,path);}catch{/* the .rotating file holds the log */}throw error;}
  return true;
 }catch{return false;/* a reader holds the file open (Windows): keep appending and try at the next start */}
}

// A log, a status view or a trace is for readers. When the disk is full or a reader holds the file, the text is lost and
// the run or the controller goes on. The first lost write of a file prints one LOG_LOST line, and a good write of that
// file ends the row. An error that is not from the file system is a fault of the program and is thrown.
const lostFiles=new Set<string>();
const codeOf=(error:unknown)=>String((error as NodeJS.ErrnoException|null|undefined)?.code??'');

/** Records the end of one optional write of `file`: a good one, or the `error` that lost it. True for a good write. */
export function noteWrite(file:string,error?:unknown):boolean{
 if(error===undefined){lostFiles.delete(file);return true;}
 if(!/^E[A-Z0-9]+$/.test(codeOf(error)))throw error;
 if(!lostFiles.has(file)){lostFiles.add(file);console.error(`LOG_LOST ${file}: ${codeOf(error)}; the program goes on`);}
 return false;
}

/** Runs one write that the program can lose. False when it was lost. */
export function optionalWrite(file:string,write:()=>void):boolean{
 try{write();}catch(error){return noteWrite(file,error);}
 return noteWrite(file);
}

export const appendLog=(file:string,text:string):boolean=>optionalWrite(file,()=>appendFileSync(file,text));

/** The error of a write that a full disk refused. */
export const isDiskFull=(error:unknown):boolean=>/^(?:ENOSPC|EDQUOT)$/.test(codeOf(error));
