import {laterProcessHolds,pidAlive,processStartTimes,processStartTimesAsync} from './proc';

// Process liveness for saved owner records. A held live session recovers only through the authenticated recovery
// path (docs/script-contract.md "Recover a session"); no admission starts a held session by re-login.
export {pidAlive};
// Whether the process that a record of `savedAt` names still runs. The system gives the id of an ended process to a
// later one, so a live id that a later process holds is not that process (laterProcessHolds). A start-time read that
// fails proves nothing, and the id then counts as alive. The read starts PowerShell, and it runs only for a live id.
export type ProcessStarts=(pids:readonly number[])=>ReadonlyMap<number,number>|null;
export type ProcessStartsAsync=(pids:readonly number[])=>Promise<ReadonlyMap<number,number>|null>;
export function savedProcessAlive(pid:number,savedAt:number,starts:ProcessStarts=processStartTimes,alive:(pid:number)=>boolean=pidAlive):boolean{
    return alive(pid)&&!laterProcessHolds(pid,savedAt,starts([pid]));
}
export async function savedProcessAliveAsync(pid:number,savedAt:number,starts:ProcessStartsAsync=processStartTimesAsync,alive:(pid:number)=>boolean=pidAlive):Promise<boolean>{
    if(!alive(pid))return false;
    return !laterProcessHolds(pid,savedAt,await starts([pid]));
}
