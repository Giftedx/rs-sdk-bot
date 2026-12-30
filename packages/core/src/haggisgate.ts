import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {isLocalServer} from './localserver';
import {assertSpecialistLogin} from './specialist-launch';
import {gateProblem,launchContext,readBound,fresh} from './launch-evidence';

import { MAIN_ACCOUNT } from './specialist-boards';

// Haggis is the main account: every second it is logged in counts on the one playtime clock all 24 boards share
// It needs explicit, unexpired, source-bound authorization plus HAGGIS_RUN=1. Every login path checks this.
const root=resolve(import.meta.dir,'../../..');
export const GATE_FILE = join(root, '.practice', 'haggis-go.json');
const MAIN = MAIN_ACCOUNT;
export { MAIN_ACCOUNT };

/** The folder of a practice case that takes its accounts through the specialist gate. Only a local server can have one. */
export const practiceGateRoot = (server: string | undefined, env: Record<string, string | undefined> = process.env): string | undefined =>
    server !== undefined && isLocalServer(server) && env.PRACTICE_GATE_BOARD ? env.PRACTICE_GATE_ROOT || undefined : undefined;

export function assertLoginAllowed(name: string, now = Date.now(), env = process.env, server?: string): string | undefined {
    // The practice case of the specialist return: the same gate reads launch files that the case wrote in a folder of its own.
    if (name.toLowerCase() !== MAIN && practiceGateRoot(server, env)) return assertSpecialistLogin(practiceGateRoot(server, env)!, name, now, env, server);
    if (name.toLowerCase() !== MAIN) return assertSpecialistLogin(root,name,now,env,server);
    if (env.HAGGIS_RUN !== '1') throw new Error('Haggis login refused: HAGGIS_RUN=1 is not set (the main account runs only the final route)');
    if (!existsSync(GATE_FILE)) throw new Error('Haggis login refused: no gate file; run bun scripts/haggis-gate.ts');
    let g: any;
    try { g = JSON.parse(readFileSync(GATE_FILE, 'utf8')); }
    catch (e) { throw new Error(`Haggis login refused: gate file unreadable (${String(e).slice(0, 120)}); run bun scripts/haggis-gate.ts`); }
    if (!g || typeof g !== 'object') throw new Error('Haggis login refused: gate file is not an object; run bun scripts/haggis-gate.ts');
    const problem=gateProblem(g,now);
    if(problem)throw new Error('Haggis login refused: '+problem);
    try {
        if(launchContext(root,g.snapshot).context!==g.context)throw Error('Source, route or targets changed');
        for(const ref of g.bindings)readBound(root,ref,[],false);
        const m=JSON.parse(readFileSync(join(root,'.practice/monitor.json'),'utf8'));
        if(!fresh(m.at,now,120000)||!Number.isFinite(m.freeGB)||m.freeGB<8||!Array.isArray(m.alerts)||m.alerts.some((a:any)=>a.level!=='fixed'))throw Error('Machine check no longer clear');
    }catch(e){throw new Error('Haggis login refused: '+String(e))}
}
