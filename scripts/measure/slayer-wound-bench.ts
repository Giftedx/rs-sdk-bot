// Practice only. One account trains Slayer while helpers in the same process wound its monsters (slayer-escort.ts).
// Usage: bun scripts/measure/slayer-wound-bench.ts <bot> <helper,helper,...|none> <target level> [CAP=ticks] [STAGES=1] [MAXHIT=n] [RISK=0..1]
import { finish, openBot } from '../../packages/core/src/bot';
import { runSlayerTraining } from '../../packages/workers/src/combat/slayer-training';
import { runWoundHelper, setWoundBoard, WoundBoard } from '../../packages/workers/src/combat/slayer-escort';

const [bot = '', list = 'none', target = '', ...rest] = process.argv.slice(2);
const opt = (key: string, fallback: number) => Number(rest.find(a => a.startsWith(key + '='))?.slice(key.length + 1) ?? fallback);
if (process.env.SIM_LOCKSTEP !== '1') throw Error('requires a lockstep practice world');
const names = list === 'none' ? [] : list.split(',');
const stall = process.env.STALL_TICKS;
process.env.STALL_TICKS = '0';
const helpers = await Promise.all(names.map(name => openBot(name, { log: line => console.log(`MILESTONE helper ${line}`), onStop: async () => {} })));
if (stall === undefined) delete process.env.STALL_TICKS;
else process.env.STALL_TICKS = stall;
const s = await openBot(bot);
let ok = false, detail = '', board: WoundBoard | undefined;
const loops: Promise<void>[] = [];
if (helpers.length) {
    board = new WoundBoard(s, names, opt('STAGES', 1));
    setWoundBoard(s, board);
    for (const h of helpers) loops.push(runWoundHelper(h, board, { maxHit: opt('MAXHIT', 24), risk: opt('RISK', 0.4), log: line => console.log(line) })
        .catch(e => console.log('WOUND_HELPER_ERROR ' + h.name + ' ' + String(e?.stack ?? e).slice(0, 400))));
}
try {
    const r = await runSlayerTraining(s, Number(target), opt('CAP', 3000), () => false);
    ok = true;
    detail = JSON.stringify(r);
} catch (e) { detail = String(e).slice(0, 300); }
if (board) { board.ended = true; console.log('WOUND_BOARD ' + JSON.stringify(board.stats)); }
await Promise.all(loops);
await finish([s, ...helpers], ok, 'Slayer wound ' + detail);
