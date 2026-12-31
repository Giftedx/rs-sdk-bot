// A rehearsal of a specialist in real time: the practice server plays a tick each 400 ms and does not wait for a program. A lockstep
// rehearsal waits, so it cannot show clicks that go out too late in the tick.
// Usage: bun scripts/measure/rehearse-realtime.ts [NAME=value ...] <account> --seeds <n>
//   LOAD=<n>           n busy threads take CPU time beside the run
//   BEAT_ORES=<n>      a Mining run stops after n ores of the beat: 250 ores take 13 minutes, and the job has a limit of 20
//   STATE_LATE_MS=<n>  the iron beat sees each tick n ms late, so 400 - n ms are left for its clicks
import { Worker } from 'node:worker_threads';
import { runHostedRehearsal } from './rehearse-specialist-cli';

const sets = process.argv.slice(2).filter(a => /^[A-Z_]+=/.test(a)), rest = process.argv.slice(2).filter(a => !sets.includes(a));
for (const a of sets) process.env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
process.env.REHEARSE_REALTIME = '1';
const busy = Array.from({ length: Number(process.env.LOAD ?? 0) }, () => new Worker('for (;;) Math.sqrt(Math.random());', { eval: true }));
const res = await runHostedRehearsal(rest);
for (const w of busy) await w.terminate();
process.exit(res.exitCode);
