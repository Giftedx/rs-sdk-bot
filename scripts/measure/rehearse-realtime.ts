// A rehearsal of a specialist in real time: the practice server plays a tick each 400 ms and does not wait for a program.
// Usage: bun scripts/measure/rehearse-realtime.ts <LOAD=n> [NAME=value ...] <account> --seeds <n>. LOAD busy threads take CPU time beside it.
import { Worker } from 'node:worker_threads';
import { runHostedRehearsal } from './rehearse-specialist-cli';

const sets = process.argv.slice(2).filter(a => /^[A-Z_]+=/.test(a)), rest = process.argv.slice(2).filter(a => !sets.includes(a));
for (const a of sets) process.env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
process.env.REHEARSE_REALTIME = '1';
const busy = Array.from({ length: Number(process.env.LOAD ?? 0) }, () => new Worker('for (;;) Math.sqrt(Math.random());', { eval: true }));
const res = await runHostedRehearsal(rest);
for (const w of busy) await w.terminate();
process.exit(res.exitCode);
