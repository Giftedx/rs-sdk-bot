import {createServer} from 'node:net';

/**
 * Makes this process the only owner of the port until it exits. Bun on Windows lets several processes listen on one port,
 * so a second dashboard start got no EADDRINUSE, stayed, and started its own successor at each reload. A named pipe has one
 * owner, and Windows frees it when the process ends. Elsewhere the bind itself is refused.
 */
export async function claimPort(port:number,platform:NodeJS.Platform=process.platform):Promise<void>{
 if(platform!=='win32')return;
 const pipe=createServer();
 await new Promise<void>((resolve,reject)=>{pipe.once('error',reject);pipe.listen(`\\\\.\\pipe\\rs-sdk-dashboard-${port}`,resolve);});
 pipe.unref();
 claims.push(pipe);
}
const claims:unknown[]=[];

// A reload starts the successor while the old process still closes its socket, so the first bind can fail with
// EADDRINUSE. The successor asks again every waitMs for tries times; any other error, or the last failure, is thrown.
export async function bindRetry<T>(start:()=>T|Promise<T>,opts:{tries?:number;waitMs?:number;sleep?:(ms:number)=>Promise<unknown>;log?:(line:string)=>void}={}):Promise<T>{
 const tries=opts.tries??40,waitMs=opts.waitMs??500,sleep=opts.sleep??((ms:number)=>new Promise(r=>setTimeout(r,ms)));
 for(let attempt=1;;attempt++){
  try{return await start();}
  catch(error){
   const busy=(error as NodeJS.ErrnoException)?.code==='EADDRINUSE';
   if(!busy||attempt>=tries)throw error;
   opts.log?.(`dashboard: port busy, bind attempt ${attempt} of ${tries}`);
   await sleep(waitMs);
  }
 }
}
